import path from 'node:path';
import {request} from 'node:http';
import {readFileSync,existsSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import type {RuntimeManager} from './runtime.js';
import type {Project} from './types.js';
import type {PhpConfig,PhpRequest,PhpResult} from './php-manager-types.js';
import {managerDir,phpKey} from './php-routing.js';
import {validProjectDomain} from './project-domain.js';
import {plainPath} from './removal-safety.js';
import {validateConfig,buildPhpIni} from './php-ini.js';
import {checkPhp} from './php-check.js';
const execute=promisify(execFile);

export function originalPhp(project:Project|undefined,version:string,dir:string):PhpConfig{
 if(project?.phpConfig)return structuredClone(project.phpConfig);
 let ini='';
 try{ini=readFileSync(plainPath(path.join(dir,'php.ini')),'utf8')}catch{}
 const value=(key:string)=>ini.match(new RegExp('^\\s*'+key+'\\s*=\\s*([^;\\s]+)','im'))?.[1]||'';
 const number=(key:string,fallback:number,min:number,max:number)=>{
  const raw=value(key),num=parseInt(raw,10)*(/g$/i.test(raw)?1024:1);
  return Number.isInteger(num)&&num>=min&&num<=max?num:fallback;
 };
 return {version,follow:!!project?.phpFollow,memory:number('memory_limit',256,32,4096),
  upload:number('upload_max_filesize',64,1,1024),timeout:number('max_execution_time',120,1,1800),
  errors:/^(?:on|yes|1|true)$/i.test(value('display_errors')),extensions:{},ini:'',xdebug:false};
}
function requestLocal(domain:string,port:number,probe:boolean){
 if(!validProjectDomain(domain)||!Number.isInteger(port)||port<1||port>65535)throw Error('PHP Manager: site address.');
 return new Promise<{status:number;body:string}>((resolve,reject)=>{
  const req=request({hostname:'127.0.0.1',port,path:probe?'/__ld_runtime.php':'/',method:'GET',agent:false,
   headers:{Host:domain+(port===80?'':':'+port),Connection:'close','User-Agent':'LocalDeck-PHP-check/2.0'},signal:AbortSignal.timeout(probe?5000:12000)},res=>{
   let body='';
   res.on('data',chunk=>{if(body.length<16384)body+=chunk.toString().slice(0,16384-body.length)});
   res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode||0,body}));
  });
  req.on('error',reject);req.end();
 });
}
export async function verifyPhpResponse(p:Project,c:PhpConfig,sharedPort:number,en:boolean){
 const port=p.profile?.isolated?p.profile.httpPort??sharedPort:sharedPort;
 const response=await requestLocal(p.domain,port,true);
 const [app,version,memory]=response.body.trim().split(':');
 if(response.status!==200||app!=='LocalDeck'||!(version===c.version||version?.startsWith(c.version+'.'))||memory!==c.memory+'M')
  throw Error(en?'Apache did not confirm the requested PHP configuration.':'Apache heeft de gevraagde PHP-instellingen niet bevestigd.');
 const page=await requestLocal(p.domain,port,false);
 if(page.status>=500||page.status<200||/(?:Fatal error:|Uncaught (?:TypeError|Error)|Parse error: syntax error)/i.test(page.body))
  throw Error((en?'Website check failed':'Websitecontrole mislukt')+' (HTTP '+page.status+').');
}
type Trial={until:number;timer:NodeJS.Timeout;previous:PhpConfig};
export class PhpManager{
 private trials=new Map<string,Trial>();
 private labels=new Map<string,string>();
 private busy=false;
 constructor(private runtime:RuntimeManager,private snapshot:(id:string,reason:string)=>Promise<void>,
  private install:(hash:string)=>Promise<string|undefined>){}
 get switching(){return this.busy}
 private dir(version:string){
  if(!phpKey(version)||!this.runtime.snapshot().phpVersions.some(v=>v.installed&&v.version===version))throw Error('PHP '+version+' niet beschikbaar / unavailable.');
  return path.dirname(plainPath(this.runtime.applicationPhp(version)));
 }
 private async label(version:string){
  if(this.labels.has(version))return this.labels.get(version)!;
  try{
   const output=await execute(plainPath(this.runtime.applicationPhp(version)),['-n','-r','echo PHP_VERSION;'],{windowsHide:true,timeout:4500});
   const label=output.stdout.trim();
   if(phpKey(label)&&(label===version||label.startsWith(version+'.')))this.labels.set(version,label);
  }catch{}
  return this.labels.get(version)??version;
 }
 private cancel(id:string){
  const t=this.trials.get(id);
  if(!t)return;
  if(this.runtime.snapshot().projects.some(p=>p.id===id))this.runtime.setPhpTrial(id);
  clearTimeout(t.timer);
  this.trials.delete(id);
 }
 finish(){
  if(this.busy)throw Error('Wacht tot de PHP-wijziging klaar is / Wait for PHP Manager.');
  for(const id of this.trials.keys())this.cancel(id);
  this.runtime.cancelPhpTrials();
 }
 private startTrial(id:string,previous:PhpConfig){
  const until=Date.now()+300000;
  const expire=()=>{
   if(!this.trials.has(id))return;
   if(this.busy){const retry=setTimeout(expire,500);retry.unref();return}
   try{this.cancel(id)}catch{
    const retry=setTimeout(expire,2500);retry.unref();
   }
  };
  const timer=setTimeout(expire,300000);timer.unref();
  this.trials.set(id,{until,timer,previous});
 }
 private async info(id:string,message?:string):Promise<PhpResult>{
  const s=this.runtime.snapshot(),p=s.projects.find(p=>p.id===id);
  if(id&&!p)throw Error('Project niet gevonden / Project not found.');
  const available=s.phpVersions.filter(v=>v.installed).map(v=>v.version);
  const versions=await Promise.all(available.map(async version=>({version,label:await this.label(version)})));
  const selected=p?.phpVersion||s.settings.defaultPhpVersion;
  const current=originalPhp(p,selected,available.includes(selected)?this.dir(selected):'');
  const trial=this.trials.get(id);
  return {current,versions,history:p?.phpHistory??[],defaultVersion:s.settings.defaultPhpVersion,
   trialUntil:trial?new Date(trial.until).toISOString():undefined,message};
 }
 async handle(req:PhpRequest):Promise<PhpResult>{
  const en=this.runtime.interfaceLanguage==='en';
  const t=(nl:string,eng:string)=>en?eng:nl;
  if(!req||typeof req.id!=='string')throw Error('PHP Manager: request.');
  const {id,op}=req;
  if(op==='info')return this.info(id);
  if(op==='scan'){
   const info=await this.info(id),p=this.runtime.snapshot().projects.find(p=>p.id===id);
   if(!p)throw Error('Project?');
   const config=req.config??info.current;
   validateConfig(config);
   if(config.follow)config.version=info.defaultVersion;
   info.scan=await checkPhp(this.dir(config.version),p,config,info.versions.map(v=>v.version),req.deep===true,en);
   return info;
  }
  if(this.busy)throw Error(t('PHP Manager is bezig.','PHP Manager is busy.'));
  this.busy=true;
  try{
   if(op==='install'){
    const version=await this.install(String(req.hash||'').trim());
    if(!version)return this.info(id,t('Geannuleerd.','Cancelled.'));
    return this.info(id,'PHP '+version+t(' toegevoegd.',' added.'));
   }
   if(op==='undo'){this.cancel(id);return this.info(id,t('Eerdere instellingen hersteld.','Previous settings restored.'))}
   if(!['apply','restore','trial'].includes(op))throw Error('PHP Manager: action.');
   const info=await this.info(id);
   const s=this.runtime.snapshot(),p=s.projects.find(p=>p.id===id);
   if(!p||s.settings.simulationMode)throw Error(t('Installeer eerst de lokale runtime.','Install the local runtime first.'));
   const cfg=structuredClone(op==='restore'?info.history.find(v=>v.at===req.at)?.config:req.config);
   if(!cfg)throw Error(t('Kies een PHP-profiel.','Choose a PHP profile.'));
   validateConfig(cfg);
   if(cfg.follow)cfg.version=info.defaultVersion;
   const dir=this.dir(cfg.version);
   const scan=await checkPhp(dir,p,cfg,info.versions.map(v=>v.version),false,en);
   if(scan.blocked.length)throw Error(scan.blocked.join('\n'));
   buildPhpIni(dir,cfg);
   const running=s.services.find(x=>x.id==='apache')?.status==='running';
   if(!running&&op==='trial')throw Error(t('Start Apache voor een live proef.','Start Apache for a live trial.'));
   for(const a of p.localAliases??[]){
    if(!/^[a-z0-9][a-z0-9-]{0,62}\.local$/.test(a.domain))throw Error('PHP Manager: alias.');
    const conf=plainPath(path.join(s.settings.dataDirectory,'apache','conf',a.domain+'.conf'));
    if(existsSync(conf)&&!readFileSync(conf,'utf8').toLowerCase().includes(managerDir(s.settings.dataDirectory,id).replaceAll('\\','/').toLowerCase()+'/handlers.conf'))
     throw Error(t('Controleer de eigen Apache-configuratie van ','Check the custom Apache configuration for ')+a.domain);
   }
   const previous=this.trials.get(id)?.previous??info.current;
   if(op!=='trial')await this.snapshot(id,'PHP Manager · '+cfg.version);
   const now=this.runtime.snapshot().projects.find(x=>x.id===id);
   if(!now||now.path!==p.path||now.domain!==p.domain||now.phpVersion!==p.phpVersion)throw Error('Project gewijzigd / project changed.');
   this.cancel(id);
   try{
    this.runtime.setPhpTrial(id,cfg);
    if(running)await verifyPhpResponse(p,cfg,s.services.find(x=>x.id==='apache')!.port,en);
    if(op==='trial')this.startTrial(id,previous);
    else this.runtime.commitPhp(id,cfg,previous);
   }catch(error){
    this.runtime.setPhpTrial(id);
    throw Error(t('Oude instellingen hersteld. ','Previous settings restored. ')+(error instanceof Error?error.message:'PHP'));
   }
   return this.info(id,op==='trial'?t('Proef actief: 5 minuten.','Trial active: 5 minutes.'):
    running?t('PHP gecontroleerd en opgeslagen.','PHP verified and saved.'):t('Opgeslagen. Start Apache voor een live controle.','Saved. Start Apache for a live check.'));
  }finally{this.busy=false}
 }
}
