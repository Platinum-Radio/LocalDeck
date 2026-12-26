import type {RuntimeManager} from './runtime.js';
import type {AppState,ServiceId} from './types.js';
import {open} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readWindowsListeners,matchesServiceOwner} from './service-monitor.js';
import {plainPath} from './removal-safety.js';
import {systemTool} from './workbench-files.js';
import {tools} from './workbench-servers.js';

const run=promisify(execFile);
const prog=process.env.ProgramFiles||'C:\\Program Files';
const docker=()=>systemTool([path.join(prog,'Docker','Docker','resources','bin','docker.exe')]);

async function tail(file:string){
 if(!existsSync(plainPath(file)))return '';
 const handle=await open(file,'r');
 try{
  const {size,nlink}=await handle.stat();
  if(nlink!==1)return '';
  const count=Math.min(size,262144),buffer=Buffer.alloc(count);
  const {bytesRead}=await handle.read(buffer,0,count,size-count);
  const text=buffer.subarray(0,bytesRead).toString('utf8');
  return size>count?text.slice(text.indexOf('\n')+1):text;
 }finally{await handle.close()}
}

export function parseTraffic(access:string,errors:string,privacy:boolean){
 // No raw log lines, client addresses, cookies, parameters or request bodies go to the renderer.
 const events=[];
 for(const raw of access.split(/\r?\n/).slice(-2001)){
  if(raw.length>8192)continue;
  const item=raw.match(/^\S+ \S+ \S+ \[([^\]]{1,48})\] "([A-Z]{2,12}) ([^\s"]+) HTTP\/[\d.]+" (\d{3}) (\d+|-) (\d+)$/);
  if(!item)continue;
  const [,at,method,url,status,bytes,us]=item;
  const route=privacy?'/…':url.split(/[?#;]/,1)[0].replace(/[a-zA-Z0-9_-]{24,}/g,'…').slice(0,150);
  events.push({at:at.slice(0,20),method,route,status:+status,bytes:+bytes||0,ms:Math.round(+us/100)/10});
 }
 const times=events.map(i=>i.ms).sort((a,b)=>a-b);
 const codes=errors.split(/\r?\n/).slice(-500).flatMap(line=>{
  const code=line.match(/\b(AH\d{5}|PHP (?:Parse error|Fatal error|Warning|Notice|Deprecated))\b/i)?.[1];
  return code?[code]:[];
 });
 return {count:events.length,faults:events.filter(i=>i.status>=400).length,bytes:events.reduce((a,r)=>a+r.bytes,0),
  p95:times[Math.ceil(times.length*.95)-1]??null,events:events.reverse().slice(0,80),codes:codes.slice(-20).reverse()};
}

const cache=new WeakMap<RuntimeManager,{time:number;pid:number;list:unknown[]}>();
async function queries(runtime:RuntimeManager,state:AppState){
 const mysql=state.services.find(s=>s.id==='mysql');
 if(!mysql?.pid||mysql.status!=='running'||state.settings.simulationMode)return null;
 const old=cache.get(runtime);
 if(old?.pid===mysql.pid&&Date.now()-old.time<20000)return old.list;
 const data=state.settings.dataDirectory;
 const listener=(await readWindowsListeners()).get(mysql.port);
 if(!matchesServiceOwner(listener,path.join(data,'mysql','bin','mysqld.exe'),mysql.pid))return null;
 const sql="SELECT EVENT_NAME,COUNT_STAR,ROUND(AVG_TIMER_WAIT/1000000000,2),ROUND(MAX_TIMER_WAIT/1000000000,2) FROM performance_schema.events_statements_summary_global_by_event_name WHERE EVENT_NAME LIKE 'statement/sql/%' AND COUNT_STAR>0 ORDER BY SUM_TIMER_WAIT DESC LIMIT 10";
 const {stdout}=await run(plainPath(path.join(data,'mysql','bin','mysql.exe')),['--no-defaults','--no-login-paths','--protocol=TCP','-h','127.0.0.1','-P',String(mysql.port),'-u','root','-B','-N','-e',sql],
  {windowsHide:true,timeout:4800,maxBuffer:16384,env:{...process.env,MYSQL_PWD:runtime.getDatabasePassword()}});
 const list=stdout.trim().split(/\r?\n/).filter(Boolean).map(row=>{
  const [event,count,avg,max]=row.split('\t');return {event:event.split('/').pop(),count:+count,avg:+avg,max:+max}
 });
 cache.set(runtime,{time:Date.now(),pid:mysql.pid,list});return list;
}
async function traffic(runtime:RuntimeManager,id:unknown){
 const state=runtime.snapshot(),project=state.projects.find(s=>s.id===id);
 const logs=state.settings.dataDirectory;
 if(project&&!/^[a-z0-9_-]{1,100}$/i.test(project.id))throw Error('Invalid project');
 const prefix=project?path.join(logs,'logs',project.id):path.join(logs,'apache');
 const [access,errors,sql]=await Promise.all([tail(prefix+'-access.log'),tail(prefix+'-error.log'),queries(runtime,state).catch(()=>null)]);
 return {...parseTraffic(access,errors,state.settings.privacyMode),sql};
}

type Edit={id:ServiceId;from:number;to:number};
type Plan={changes:Edit[];token:string};
const plans=new WeakMap<RuntimeManager,Plan>(),undo=new WeakMap<RuntimeManager,Plan>(),locks=new WeakSet<RuntimeManager>();
const defaults:Record<ServiceId,number>={apache:80,php:9000,mysql:3306,phpmyadmin:8080,mail:8025,redis:6379};
async function diagnose(runtime:RuntimeManager,standard=false){
 runtime.invalidatePortInspection();
 await runtime.runDiagnostics();
 const state=runtime.snapshot(),changes:Edit[]=[],blocked:string[]=[];
 for(const s of state.services){
  const info=state.portConflicts.find(i=>i.serviceId===s.id&&i.port===s.port);
  if(!standard&&info?.status!=='occupied')continue;
  const first=standard?defaults[s.id]:info?.suggestedPort;
  if(!first||first===s.port)continue;
  let found=false;
  for(let port=first;port<=Math.min(first+(standard?0:20),65535);port++){
   if(changes.some(c=>c.to===port))continue;
   try{await runtime.validateServicePort(s.id,port)}catch{continue}
   changes.push({id:s.id,from:s.port,to:port});found=true;break;
  }
  if(!found)blocked.push(s.name+' :'+first);
 }
 if(standard&&changes.some(c=>c.id==='apache')&&(await readWindowsListeners()).has(443))blocked.push('HTTPS :443');
 const plan={changes:blocked.length&&standard?[]:changes,token:randomUUID()};
 plans.set(runtime,plan);return {...plan,blocked,undo:undo.get(runtime)?.changes||[]};
}
async function apply(runtime:RuntimeManager,req:Record<string,unknown>){
 const reverting=req.action==='undo';
 const plan=(reverting?undo:plans).get(runtime),state=runtime.snapshot();
 if(!plan?.changes.length||(!reverting&&req.token!==plan.token)||req.confirmed!==true)throw Error('Controleer eerst opnieuw / Review changes again');
 if(state.settings.runtimeMode!=='application'||state.services.some(s=>s.status==='running'||s.status==='starting'))throw Error('Stop eerst alle services / Stop all services first');
 const edits=reverting?plan.changes.map(e=>({...e,to:e.from,from:e.to})):plan.changes;
 for(const edit of edits){
  if(state.services.find(s=>s.id===edit.id)?.port!==edit.from)throw Error('Instellingen gewijzigd / Settings changed');
  if(!reverting)await runtime.validateServicePort(edit.id,edit.to);
 }
 const done:Edit[]=[];
 try{
  for(const edit of edits){
   runtime.updateServicePort(edit.id,edit.to);
   done.push(edit);
  }
  runtime.refreshProjectConfiguration();
 }catch(error){
  for(const edit of done.reverse())runtime.updateServicePort(edit.id,edit.from);
  throw error;
 }
 if(reverting)undo.delete(runtime);else undo.set(runtime,plan);
 plans.delete(runtime);
 return diagnose(runtime);
}
async function advice(runtime:RuntimeManager,request:Record<string,unknown>){
 const state=runtime.snapshot();
 const local=path.join(process.env.LOCALAPPDATA||'','Programs','Ollama','ollama.exe');
 const binary=systemTool([local,path.join(prog,'Ollama','ollama.exe')]);
 const owner=(await readWindowsListeners()).get(11434);
 if(!binary||!owner?.path||path.resolve(owner.path).toLowerCase()!==path.resolve(binary).toLowerCase())throw Error('Start eerst Ollama voor Windows met een lokaal model. / Start Ollama for Windows with a local model.');
 const fetchLocal=async(url:string,body?:object)=>{
  const response=await fetch('http://127.0.0.1:11434/api/'+url,{redirect:'error',signal:AbortSignal.timeout(body?60000:5000),...(body?{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{})});
  if(!response.ok)throw Error('Ollama: '+response.status);
  return response.json() as Promise<any>;
 };
 const models=(await fetchLocal('tags')).models.filter((m:any)=>m.size>0&&!m.remote_model&&!m.remote_host&&!/cloud|remote/i.test(m.name)&&/^[a-zA-Z0-9._:/-]{1,120}$/.test(m.name)).map((m:any)=>m.name);
 if(request.action==='models')return models;
 if(!models.includes(request.model)||request.confirmed!==true)throw Error('Kies een lokaal model / Choose a local model');
 const events=await traffic(runtime,request.projectId);
 const facts={services:state.services.map(s=>[s.id,s.port,s.status]),errors:events.codes,failed:events.faults,total:events.count};
 const prompt=(state.settings.language==='en'?'Explain these local web server diagnostics in English.':'Leg deze lokale webserverdiagnose uit in het Nederlands.')+' Give 3 concise non-destructive checks only. No shell commands, links or code. '+JSON.stringify(facts);
 const reply=await fetchLocal('generate',{model:request.model,prompt,stream:false,options:{num_predict:320,temperature:0.1}});
 return String(reply.response||'').slice(0,3200);
}
export async function hub20(runtime:RuntimeManager,req:Record<string,unknown>,root?:string){
 const {settings}=runtime.snapshot();
 switch(req.action){
  case 'traffic':return traffic(runtime,req.projectId);
  case 'models':case 'advice':return advice(runtime,req);
  case 'inventory':return {docker:!!docker(),folder:!!root,tools:Object.entries(tools(settings.dataDirectory)).filter(([,v])=>v).map(([k])=>k)};
  case 'containers':{
   const cli=docker();
   if(!cli)throw Error('Docker Desktop ontbreekt / Docker Desktop is not installed');
   try{
    const {stdout}=await run(cli,['--host','npipe:////./pipe/docker_engine','ps','-a','--format','{{.Names}}\t{{.State}}\t{{.Status}}'],{windowsHide:true,timeout:6000,maxBuffer:64000});
    return stdout.trim().split(/\r?\n/).filter(Boolean).slice(0,80).map((s,i)=>settings.privacyMode?'#'+(i+1)+' · '+s.split('\t')[1]:s.replace(/\t/g,' · '));
   }catch{throw Error('Start Docker Desktop en controleer de lokale engine. / Start Docker Desktop and check the local engine.')}
  }
  case 'diagnose':case 'apply':case 'undo':{
   if(locks.has(runtime))throw Error('Bezig / Busy');
   locks.add(runtime);
   try{return await (req.action==='diagnose'?diagnose(runtime,req.standard===true):apply(runtime,req))}finally{locks.delete(runtime)}
  }
  default:throw Error('Unknown action');
 }
}
