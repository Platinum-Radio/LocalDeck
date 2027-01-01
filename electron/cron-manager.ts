import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {lstatSync,readFileSync,readdirSync} from 'node:fs';
import {spawn} from 'node:child_process';
import type {RuntimeManager} from './runtime.js';
import type {Project} from './types.js';
import type {CronJob,CronPlan,CronInput,CronRequest,CronResult,CronRun} from './cron-types.js';
import {plainPath} from './removal-safety.js';
import {rootOf,checked,segments,hash} from './workbench-files.js';
import {atomicText} from './php-routing.js';
export type {CronJob,CronPlan,CronInput,CronRequest,CronResult,CronRun} from './cron-types.js';

const invalid=():never=>{throw Error('Controleer de taak en planning. / Check the job and schedule.')};
const int=(n:number,min:number,max:number)=>Number.isInteger(n)&&n>=min&&n<=max;
function field(text:string,min:number,max:number){
 const result=new Set<number>();
 for(const item of text.split(',')){
  const found=/^(\*|\d{1,2})(?:-(\d{1,2}))?(?:\/(\d{1,2}))?$/.exec(item);
  if(!found)return invalid();
  const [,first,last,step]=found;
  if(first==='*'&&last||first!=='*'&&!last&&step)invalid();
  const lo=first==='*'?min:Number(first),hi=first==='*'?max:last?Number(last):lo,n=step?Number(step):1;
  if(!int(lo,min,max)||!int(hi,lo,max)||!int(n,1,max-min+1))invalid();
  for(let i=lo;i<=hi;i+=n)result.add(i);
 }
 return [...result].sort((a,b)=>a-b);
}

// Local time: skip nonexistent clock times during DST changes, and use only
// the first occurrence of repeated wall-clock times. Never replay a backlog.
export function nextCron(plan:CronPlan,after=new Date()):Date{
 if(!plan||!(after instanceof Date)||!Number.isFinite(+after))invalid();
 if(plan.kind==='interval'){
  if(!int(plan.minutes,1,10080))invalid();
  return new Date(+after+plan.minutes*60000);
 }
 let expr=plan.expression;
 if(plan.kind==='daily'||plan.kind==='weekly'){
  if(typeof plan.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.time)||plan.kind==='weekly'&&!int(plan.weekday,0,6))invalid();
  const [h,m]=plan.time.split(':');
  expr=m+' '+h+' * * '+(plan.kind==='weekly'?plan.weekday:'*');
 }else if(plan.kind!=='cron')invalid();
 if(typeof expr!=='string'||expr.length>100||!/^[\d*/, \-]+$/.test(expr))invalid();
 const parts=expr.trim().split(/ +/);
 if(parts.length!==5)invalid();
 const mins=field(parts[0],0,59),hours=field(parts[1],0,23),days=field(parts[2],1,31),months=field(parts[3],1,12),week=field(parts[4],0,7).map(w=>w%7);
 const either=!parts[2].startsWith('*')&&!parts[4].startsWith('*');
 const date=new Date(after);
 date.setHours(12,0,0,0);
 for(let i=0;i<8*366;i++,date.setDate(date.getDate()+1)){
  if(!months.includes(date.getMonth()+1))continue;
  const dom=days.includes(date.getDate()),dow=week.includes(date.getDay());
  if(!(either?dom||dow:dom&&dow))continue;
  for(const h of hours){
   if(i===0&&h<after.getHours())continue;
   for(const m of mins){
    const target=new Date(date);
    target.setHours(h,m,0,0);
    if(target>after&&target.getHours()===h&&target.getMinutes()===m)return target;
   }
  }
 }
 return invalid();
}

function normalized(input:CronInput):CronInput{
 if(!input||typeof input.name!=='string'||!input.name.trim()||input.name.length>80||/[\r\n\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(input.name)||
  typeof input.file!=='string'||!input.file.toLowerCase().endsWith('.php')||/[\u202a-\u202e\u2066-\u2069]/.test(input.file)||
  !int(input.timeout,5,3600)||typeof input.enabled!=='boolean')invalid();
 const file=segments(input.file).join('/');
 const p=input.plan;
 nextCron(p);
 const plan:CronPlan={kind:p.kind,minutes:p.kind==='interval'?p.minutes:15,time:['daily','weekly'].includes(p.kind)?p.time:'09:00',
  weekday:p.kind==='weekly'?p.weekday:1,expression:p.kind==='cron'?p.expression.trim():'*/15 * * * *'};
 return {name:input.name.trim(),file,plan,enabled:input.enabled,timeout:input.timeout};
}

function target(project:Project,file:string){
 const cwd=plainPath(rootOf(project)),script=checked(cwd,file);
 const folder=lstatSync(cwd,{bigint:true});
 // Bind approval to the actual directory and exact entry point. Merely
 // importing a site with the same project ID cannot transfer permission.
 const mark=hash([project.id,folder.dev,folder.ino,folder.birthtimeNs,file,hash(readFileSync(script))].join(':'));
 return {cwd,script,mark};
}

function candidates(project:Project){
 const files:string[]=[];
 let root:string;
 try{root=plainPath(rootOf(project))}catch{return {files,truncated:false}}
 const pending=[''];
 let remaining=4000;
 while(pending.length){
  const folder=pending.shift()!;
  try{
   const dir=checked(root,folder,'dir');
   for(const entry of readdirSync(dir,{withFileTypes:true})){
    if(--remaining<0||files.length>=240)return {files,truncated:true};
    if(entry.isSymbolicLink())continue;
    const relative=folder?folder+'/'+entry.name:entry.name;
    try{
     segments(relative);
     if(entry.isDirectory())pending.push(relative);
     else if(entry.isFile()&&/\.php$/i.test(entry.name)&&checked(root,relative))files.push(relative);
    }catch{/* Not eligible for scheduling. */}
   }
  }catch{/* Skip inaccessible directories. */}
 }
 return {files,truncated:false};
}

type Saved=CronInput&{id:string;projectId:string;mark:string;runs:CronRun[];nextAt?:string};
type Running={projectId:string;file:string;done:Promise<void>;cancel:()=>void};

export class CronManager {
 private readonly jobs=new Map<string,Saved>();
 private readonly active=new Map<string,Running>();
 private readonly registry:string;
 private timer?:NodeJS.Timeout;
 private generation=0;
 private loaded=false;
 private fault=false;
 private asking=false;
 constructor(private runtime:RuntimeManager,private confirm:(message:string)=>Promise<boolean>){
  this.registry=path.join(runtime.snapshot().settings.dataDirectory,'cron-jobs.json');
 }
 private t(nl:string,en:string){return this.runtime.interfaceLanguage==='en'?en:nl}
 private read(){
  const stat=lstatSync(plainPath(this.registry),{throwIfNoEntry:false});
  if(!stat)return;
  if(!stat.isFile()||stat.nlink!==1||stat.size>4194304)invalid();
  const data=JSON.parse(readFileSync(this.registry,'utf8'));
  if(data.schema!==1||!Array.isArray(data.jobs)||data.jobs.length>200)invalid();
  for(const entry of data.jobs){
   const input=normalized(entry);
   if(!/^[a-f0-9-]{36}$/.test(entry.id)||typeof entry.projectId!=='string'||this.jobs.has(entry.id)||
      !/^[a-f0-9]{64}$/.test(entry.mark)||!Array.isArray(entry.runs)||entry.runs.length>10)invalid();
   const runs:CronRun[]=entry.runs.map((r:CronRun)=>{
    if(!['success','timeout','cancelled','failed','skipped'].includes(r.status)||typeof r.message!=='string'||r.message.length>260||
     !Number.isFinite(Date.parse(r.startedAt))||!Number.isFinite(Date.parse(r.finishedAt)))invalid();
    return {startedAt:r.startedAt,finishedAt:r.finishedAt,status:r.status,message:r.message,code:Number.isInteger(r.code)?r.code:undefined};
   });
   this.jobs.set(entry.id,{...input,id:entry.id,projectId:entry.projectId,mark:entry.mark,runs,nextAt:entry.nextAt});
  }
 }
 private persist(){
  if(this.fault)return;
  try{atomicText(this.registry,JSON.stringify({schema:1,jobs:[...this.jobs.values()]}))}
  catch{this.fault=true}
 }
 private check(){
  if(this.fault||!this.timer)throw Error(this.t('Taakplanner niet beschikbaar. Controleer cron-jobs.json.','Scheduler unavailable. Check cron-jobs.json.'));
 }
 start(){
  if(this.timer||this.fault)return;
  try{
   if(!this.loaded){this.read();this.loaded=true}
   const now=new Date();
   for(const job of this.jobs.values()){
    const keep=job.plan.kind==='interval'&&job.nextAt&&Date.parse(job.nextAt)>+now&&Date.parse(job.nextAt)<=+now+job.plan.minutes*60000;
    job.nextAt=job.enabled?(keep?job.nextAt:nextCron(job.plan,now).toISOString()):undefined;
   }
   this.timer=setInterval(()=>this.tick(),2000);
   this.timer.unref();
  }catch{this.fault=true}
 }
 async stop(){
  this.generation++;
  if(this.timer)clearInterval(this.timer);
  this.timer=undefined;
  const all=[...this.active.values()];
  for(const child of all)child.cancel();
  await Promise.all(all.map(child=>child.done));
 }
 async cancelProject(id:string){
  const all=[...this.active.values()].filter(child=>child.projectId===id);
  for(const child of all)child.cancel();
  await Promise.all(all.map(child=>child.done));
 }
 async prune(){
  const existing=new Set(this.runtime.snapshot().projects.map(p=>p.id));
  const pending=new Set<string>();
  for(const job of this.jobs.values())if(!existing.has(job.projectId)){
   this.jobs.delete(job.id);pending.add(job.projectId);
  }
  if(pending.size){
   this.persist();
   await Promise.all([...pending].map(id=>this.cancelProject(id)));
  }
 }
 private project(id:string){
  const project=this.runtime.snapshot().projects.find(p=>p.id===id);
  if(!project)throw Error(this.t('Website niet gevonden.','Website not found.'));
  return project;
 }
 private record(job:Saved,startedAt:string,status:CronRun['status'],message:string,code?:number){
  if(this.jobs.get(job.id)!==job)return;
  job.runs.unshift({startedAt,finishedAt:new Date().toISOString(),status,message,code});
  job.runs.length=Math.min(10,job.runs.length);
  this.persist();
 }
 private tick(){
  if(!this.timer||this.fault)return;
  const now=new Date();
  for(const job of this.jobs.values()){
   if(!job.enabled||!job.nextAt||Date.parse(job.nextAt)>+now)continue;
   const late=+now-Date.parse(job.nextAt)>60000;
   job.nextAt=nextCron(job.plan,now).toISOString();
   this.persist();
   if(this.fault)return;
   if(late)continue;
   try{this.launch(job)}
   catch{
    job.enabled=false;job.nextAt=undefined;
    this.record(job,now.toISOString(),'failed',this.t('Gepauzeerd: controleer PHP en het bestand. Sla de taak opnieuw op.','Paused: check PHP and the file. Save the job again.'));
   }
  }
 }
 private launch(job:Saved){
  this.check();
  if(this.active.size>=4||[...this.active.values()].some(child=>child.projectId===job.projectId&&child.file.toLowerCase()===job.file.toLowerCase())){
   this.record(job,new Date().toISOString(),'skipped',this.t('Overgeslagen: taak loopt nog of de planner is bezet.','Skipped: job still running or scheduler busy.'));
   return false;
  }
  const p=this.project(job.projectId);
  if(this.runtime.snapshot().settings.simulationMode)invalid();
  const current=target(p,job.file);
  if(current.mark!==job.mark)throw Error(this.t('Het bestand is gewijzigd. Sla de taak opnieuw op.','File changed. Save the job again.'));
  const php=plainPath(this.runtime.applicationPhp(p.phpVersion)),bin=path.dirname(php);
  if(!lstatSync(php).isFile()||lstatSync(php).nlink!==1||path.basename(php).toLowerCase()!=='php.exe')invalid();
  const env=this.runtime.projectPhpEnv(p.id);
  const profile=plainPath(env.PHPRC||bin);
  const ini=lstatSync(profile).isDirectory()?plainPath(path.join(profile,'php.ini')):profile;
  if(!lstatSync(ini).isFile()||lstatSync(ini).nlink!==1)invalid();
  const {SystemRoot,WINDIR,TEMP,TMP}=process.env;
  const startedAt=new Date().toISOString();
  const processPhp=spawn(php,['-c',ini,'-d','extension_dir='+path.join(bin,'ext'),'-d','auto_prepend_file=','-d','auto_append_file=','-d','display_errors=0','-d','enable_dl=0','-f',current.script],{
   cwd:current.cwd,windowsHide:true,shell:false,stdio:'ignore',
   env:{SystemRoot,WINDIR,TEMP,TMP,...env,PHPRC:ini,PHP_INI_SCAN_DIR:''}
  });
  let reason:'cancelled'|'timeout'|undefined;
  let error=false;
  const abort=(status:typeof reason)=>{
   if(reason||processPhp.exitCode!==null||processPhp.signalCode!==null)return;
   reason=status;
   processPhp.kill();
  };
  const timer=setTimeout(()=>abort('timeout'),job.timeout*1000);
  const done=new Promise<void>(resolve=>{
   processPhp.once('error',()=>{error=true});
   processPhp.once('close',code=>{
    clearTimeout(timer);
    this.active.delete(job.id);
    const status=reason??(code===0&&!error?'success':'failed');
    const message={success:this.t('Geslaagd','Succeeded'),failed:this.t('PHP-fout','PHP failure'),
     timeout:this.t('Tijdslimiet bereikt','Timed out'),cancelled:this.t('Gestopt','Stopped')}[status];
    this.record(job,startedAt,status,message,code??undefined);
    resolve();
   });
  });
  this.active.set(job.id,{projectId:p.id,file:job.file,cancel:()=>abort('cancelled'),done});
  return true;
 }
 private view(project:Project,message?:string,cancelled=false):CronResult{
  this.check();
  const jobs:CronJob[]=[];
  for(const entry of this.jobs.values())if(entry.projectId===project.id){
   const {mark,...current}=entry;
   jobs.push({...current,running:this.active.has(entry.id)});
  }
  return {...candidates(project),jobs:structuredClone(jobs),message,cancelled};
 }
 private detail(project:Project,input:CronInput,op:CronRequest['op']){
  const p=input.plan;
  const schedule=p.kind==='cron'?p.expression:p.kind==='interval'?this.t('Elke ','Every ')+p.minutes+' min':
   p.kind==='daily'?this.t('Dagelijks ','Daily ')+p.time:this.t('Wekelijks ','Weekly ')+this.t('zo ma di wo do vr za','Sun Mon Tue Wed Thu Fri Sat').split(' ')[p.weekday]+' '+p.time;
  return [
   op==='remove'?this.t('Taak verwijderen? Het PHP-bestand blijft staan.','Remove the job? The PHP file will be kept.'):
   op==='run'?this.t('Deze taak nu één keer uitvoeren?','Run this job once now?'):
   input.enabled?this.t('Taak inschakelen zolang LocalDeck draait?','Enable this job while LocalDeck is running?'):
   this.t('Gepauzeerde taak opslaan?','Save this paused job?'),
   '',input.name,project.name+' · PHP '+project.phpVersion,path.join(project.path,input.file),
   this.t('Tijdslimiet: ','Timeout: ')+input.timeout+' s',op==='run'?'':schedule,
   op==='remove'?'':this.t('Sta alleen vertrouwde code toe. Het script en de geladen bestanden draaien met je Windows-account.',
    'Allow trusted code only. The script and its dependencies run as your Windows account.')
  ].join('\n');
 }
 async handle(req:CronRequest):Promise<CronResult>{
  this.check();
  if(!req||typeof req!=='object'||typeof req.projectId!=='string')invalid();
  const p=this.project(req.projectId);
  if(req.op==='list')return this.view(p);
  if(this.asking||!['toggle','save','run','remove'].includes(req.op))invalid();
  if(this.runtime.snapshot().settings.simulationMode)throw Error(this.t('Niet beschikbaar in simulatiemodus.','Unavailable in simulation mode.'));
  const old=req.id?this.jobs.get(req.id):undefined;
  if((req.id||req.op!=='save')&&(!old||old.projectId!==p.id))invalid();
  if(old&&this.active.has(old.id))throw Error(this.t('De taak draait al.','Job is already running.'));
  if(!old&&this.jobs.size>=200)throw Error(this.t('Maximaal 200 taken.','Maximum 200 jobs.'));
  if(req.op==='toggle'&&typeof req.enabled!=='boolean')invalid();
  const input=normalized(req.op==='save'?req.input!:old!);
  if(req.op==='toggle')input.enabled=req.enabled!;
  if(req.op==='toggle'&&!input.enabled&&old){
   old.enabled=false;old.nextAt=undefined;this.persist();
   return this.view(p,this.t('Taak gepauzeerd.','Job paused.'));
  }
  const needsFile=req.op!=='remove';
  const mark=needsFile?target(p,input.file).mark:'';
  const generation=this.generation;
  const details=this.detail(p,input,req.op);
  this.asking=true;
  let accepted=false;
  try{accepted=await this.confirm(details)}finally{this.asking=false}
  this.check();
  if(generation!==this.generation||old&&(old!==this.jobs.get(old.id)||this.active.has(old.id)))invalid();
  if(!accepted)return this.view(p,this.t('Geannuleerd.','Cancelled.'),true);
  const latest=this.project(p.id);
  if(this.detail(latest,input,req.op)!==details||needsFile&&target(latest,input.file).mark!==mark)
   throw Error(this.t('Website of bestand is gewijzigd. Controleer de taak opnieuw.','Site or file changed. Check the job again.'));
  if(req.op==='run'){
   const launched=this.launch(old!);
   return this.view(latest,launched?this.t('Taak gestart.','Job started.'):this.t('Taak overgeslagen.','Job skipped.'));
  }
  if(req.op==='remove'&&old)this.jobs.delete(old.id);
  else{
   const job:Saved={...input,projectId:p.id,id:old?.id??randomUUID(),mark,
    nextAt:input.enabled?nextCron(input.plan).toISOString():undefined,runs:old?.runs??[]};
   this.jobs.set(job.id,job);
  }
  this.persist();
  return this.view(latest,req.op==='remove'?this.t('Taak verwijderd.','Job removed.'):this.t('Taak opgeslagen.','Job saved.'));
 }
}
