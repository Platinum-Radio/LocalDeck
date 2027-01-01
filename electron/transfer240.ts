import {randomUUID} from 'node:crypto';
import {existsSync,renameSync} from 'node:fs';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {capture} from './capsules.js';
import {freshDatabase} from './capsule-db.js';
import type {Archive} from './capsule-format.js';
import {newProjectFolder} from './project-folder.js';
import {plainPath,privateSitesRoot,projectDatabases,siteTargets,treeIdentity} from './removal-safety.js';
import {importTables,tableBatch} from './transfer240-sql.js';
import {configureTransfer,readSource,readSql} from './transfer240-files.js';
import type {RuntimeManager} from './runtime.js';
import type {AppState,Project} from './types.js';

type Selection={token:string;archive:Archive;embedded?:Buffer;sql?:Buffer};
type Actions={ensureMysql:()=>Promise<unknown>;route:(domain:string)=>Promise<unknown>};
export type TransferResult={
 selection?:{name:string;token:string;template:string;root:string;count:number;embedded:boolean;sqlName?:string};
 next?:AppState;projectId?:string;routingPending?:boolean;cancelled?:boolean;
};
const picks=new WeakMap<RuntimeManager,Selection>();
const jobs=new WeakSet<RuntimeManager>();
const conflict=()=>Error('De projectnaam, map of het .local-adres is al in gebruik. Kies een andere naam.');
const expired=()=>Error('Selecteer de bron opnieuw / Select the source again');
function remember(runtime:RuntimeManager,pick:Selection,sqlName?:string):TransferResult{
 const {archive:{info,files},token}=pick;
 picks.set(runtime,pick);
 // Keep only the token in the timer; cancelling must release imported files immediately.
 setTimeout(()=>{if(picks.get(runtime)?.token===token)picks.delete(runtime)},600000).unref();
 return {selection:{token:pick.token,name:info.name,root:info.root,count:files.size,template:info.template,embedded:!!pick.embedded,sqlName}};
}

function target(state:AppState,name:string,archive:Archive,priv:boolean){
 const {dataDirectory:data,projectsDirectory:sites,folderMode}=state.settings;
 const {slug,taken,valid}=newProjectFolder(name,sites,state.projects);
 if(!valid||!/^[a-z][a-z0-9-]{0,60}[a-z0-9]$/.test(slug))throw Error('Kies 2–62 tekens, beginnend met een letter.');
 const folder=plainPath(path.join(sites,slug)),domain=slug+'.local';
 const privateDir=priv?plainPath(path.join(privateSitesRoot(data,sites,folderMode),slug)):undefined;
 if(taken||existsSync(folder)||privateDir&&existsSync(privateDir)||state.projects.some(p=>
  p.domain.toLowerCase()===domain||p.localAliases?.some(a=>a.domain.toLowerCase()===domain)))throw conflict();
 if(!state.phpVersions.some(v=>v.installed&&v.version===archive.info.php))throw Error('Installeer eerst PHP '+archive.info.php+'.');
 const project:Project={id:randomUUID(),name,path:folder,domain,documentRoot:path.join(folder,archive.info.root),
  phpVersion:archive.info.php,template:archive.info.template,secure:true,createdAt:new Date().toISOString(),siteDataDirectory:priv?slug:undefined};
 siteTargets({...state,projects:[...state.projects,project]},[project],new Set([project.id]),data,sites,sites,folderMode);
 return {folder,domain,privateDir,project};
}

async function duplicate(runtime:RuntimeManager,state:AppState,project:Project,actions:Actions){
 const installed=project.installedApps||[];
 if(installed.some(a=>a.nextcloud||!['wordpress','portfolio','knowledge','board'].includes(a.kind)))throw Error('Gebruik voor deze toepassing de kloonfunctie bij Toepassingen.');
 const dbs=installed.filter(a=>a.database).map(a=>a.database!);
 if(dbs.some(link=>!state.databases.some(d=>d.name===link.name&&d.id===link.id)))throw Error('Controleer de databasekoppeling.');
 const clean:Project={...project,installedApps:undefined,linkedDatabases:[...(project.linkedDatabases||[]),...dbs]};
 const selected={...state,projects:state.projects.map(p=>p.id===project.id?clean:p)};
 const {databaseNames}=projectDatabases(selected,[clean],new Set([project.id]));
 if(databaseNames.length){
  await actions.ensureMysql();
  await runtime.syncDatabases();
  selected.services=runtime.snapshot().services;
 }
 const site=await capture(runtime,selected,project.id);
 return site;
}

async function writeStage(archive:Archive,stage:string,priv:boolean){
 await mkdir(path.join(stage,'site'));
 if(priv)await mkdir(path.join(stage,'data'));
 for(const [name,bytes] of archive.files){
  if(name==='mysql.sql')continue;
  const file=plainPath(path.join(stage,name));
  if(!file.startsWith(stage+path.sep)||!/^site\/|^data\//.test(name))throw Error('Ongeldig bronpad.');
  await mkdir(bytes?path.dirname(file):file,{recursive:true});
  if(bytes)await writeFile(file,bytes,{flag:'wx',mode:0o600});
 }
}

// Only process a source picked via the trusted native dialog, never a renderer path.
export async function transfer240(runtime:RuntimeManager,req:Record<string,unknown>,actions:Actions):Promise<TransferResult>{
 if(jobs.has(runtime))throw Error('Er loopt al een overdracht.');
 jobs.add(runtime);
 try{
  const state=runtime.snapshot();
  if(state.settings.privacyMode||state.settings.simulationMode)throw Error('Schakel de privémodus uit en gebruik de lokale Windows-runtime.');
  if(req.action==='cancel'){picks.delete(runtime);return {cancelled:true}}
  if(req.action==='choose'){
   const kind=req.kind,dir=kind==='folder',sql=kind==='sql';
   if(!dir&&!sql&&kind!=='zip')throw expired();
   const {dialog}=await import('electron');
   const pick=await dialog.showOpenDialog(dir?{properties:['openDirectory']}:{properties:['openFile'],filters:[sql?{name:'MySQL',extensions:['sql']}:{name:'ZIP',extensions:['zip']}]});
   if(pick.canceled||!pick.filePaths.length)return {cancelled:true};
   const file=pick.filePaths[0];
   if(sql){
    const value=picks.get(runtime);
    if(!value||value.token!==req.token)throw expired();
    return remember(runtime,{...value,token:randomUUID(),sql:await readSql(file,state)},path.basename(file));
   }
   return remember(runtime,{token:randomUUID(),...await readSource(file,dir,state)});
  }
  if(req.action!=='create'||req.confirmed!==true||typeof req.name!=='string'||!req.name.trim()||req.name.length>150||/[\0-\x1f]/.test(req.name))throw expired();
  const name=req.name.trim();
  const source=req.projectId===undefined?undefined:state.projects.find(p=>p.id===req.projectId);
  let archive:Archive,batch:string|undefined;
  if(source){
   archive=await duplicate(runtime,state,source,actions);
  }else{
   const pick=picks.get(runtime);
   if(req.projectId!==undefined||!pick||pick.token!==req.token||typeof req.php!=='string')throw expired();
   archive={info:{...pick.archive.info,php:req.php},files:new Map(pick.archive.files)};
   const sql=pick.sql||(req.includeSql===true?pick.embedded:undefined);
   if(sql)batch=tableBatch(sql);
  }
  const priv=!!(archive.info.privateName||archive.info.database||batch);
  const original=target(state,name,archive,priv);
  const {folder,domain,privateDir,project}=original;
  const data=plainPath(state.settings.dataDirectory);
  const stage=await mkdtemp(plainPath(path.join(data,'transfer-')));
  const identity=treeIdentity(stage,false);
  let login:Awaited<ReturnType<typeof freshDatabase>>|undefined;
  let siteMoved=false,privateMoved=false,id='';
  try{
   if(batch){await actions.ensureMysql();login=await importTables(runtime,batch)}
   else if(archive.info.database)login=await freshDatabase(runtime,runtime.snapshot(),archive);
   const http=state.services.find(s=>s.id==='apache')?.port||80;
   const tls=runtime.localHttpsConfigured;
   const port=tls?runtime.sharedHttpsPort:http;
   const url=(tls?'https://':'http://')+domain+(port===(tls?443:80)?'':':'+port);
   configureTransfer(archive,project,source,login,url,state.settings.smtpPort);
   await writeStage(archive,stage,priv);
   if(privateDir)await mkdir(path.dirname(privateDir),{recursive:true});
   const latest=target(runtime.snapshot(),name,archive,priv);
   if(latest.folder!==folder||latest.privateDir!==privateDir||latest.domain!==domain)throw conflict();
   // No await from target recheck to registration. Discovery never sees a partial copy.
   if(privateDir){renameSync(path.join(stage,'data'),privateDir);privateMoved=true}
   renameSync(path.join(stage,'site'),folder);siteMoved=true;
   const saved=runtime.addProject({...project,profile:{
    webServer:'apache',phpExtensions:archive.info.extensions.length?archive.info.extensions:['mysqli','pdo_mysql','mbstring','openssl','curl','zip'],
    environment:'development',databaseName:login?.name,databaseEngine:'mysql',databaseVersion:'8.4',mailMode:'capture',debugToolbar:false,
    isolated:false,runtimeLocked:true,xdebugMode:'off',schedulerEnabled:false,env:{APP_ENV:'local',APP_URL:url,...(login?{DB_DATABASE:login.name,DB_HOST:'127.0.0.1',DB_PORT:String(login.port)}:{})}
   }},priv);
   id=saved.projects.find(p=>p.domain===domain)!.id;
   picks.delete(runtime);
  }finally{
   try{
    if(!id){
     try{
      if(siteMoved)renameSync(folder,path.join(stage,'site'));
      if(privateMoved&&privateDir)renameSync(privateDir,path.join(stage,'data'));
     }finally{login?.rollback()}
    }
   }finally{
    if(path.dirname(stage)===data&&/^transfer-[a-zA-Z0-9]{6}$/.test(path.basename(stage))&&JSON.stringify(treeIdentity(stage))===JSON.stringify(identity))
     await rm(stage,{recursive:true,maxRetries:3});
   }
  }
  let routingPending=false;
  try{await actions.route(domain)}catch{routingPending=true}
  return {next:runtime.snapshot(),projectId:id,routingPending};
 }finally{jobs.delete(runtime)}
}
