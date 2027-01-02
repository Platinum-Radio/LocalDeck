import {app,BrowserWindow,dialog,session} from 'electron';
import {watch,existsSync} from 'node:fs';
import {lstat,realpath} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {lookup} from 'node:dns/promises';
import {getCACertificates} from 'node:tls';
import http from 'node:http';
import https from 'node:https';
import {localOrigins,validOrigin,comparePhp,score,zipVersion} from './check230.js';
import {technicalSiteUrl} from './site-address.js';
import {validProjectDomain} from './project-domain.js';
import type {RuntimeManager} from './runtime.js';
import type {Project} from './types.js';
import {prepareFolderUpdate} from './maintenance.js';
import {inspectInstallation} from './trust-scan.js';
import releaseInfo from './release-info.json';
import {trackPreview} from './preview-sessions.js';
import {errorCount,inspectStack,linkedSchemas,validGeneratorStatus,type Stack} from './site-insights.js';
import {companionAction,companionInfo} from './project-companions.js';

const active=new Map<string,BrowserWindow>();
const probes=new Set<string>();
let checking=false;
let upgrading=false;
export function stopPreviews(id?:string){for(const [key,w] of active)if((!id||id===key)&&!w.isDestroyed())w.destroy()}
async function loopback(hostname:string){
 if(!validProjectDomain(hostname))throw Error('Onbekend lokaal adres.');
 if(hostname.endsWith('.localhost'))return;
 const ips=await lookup(hostname,{all:true});
 if(!ips.length||ips.some(i=>i.address!=='::1'&&i.address!=='127.0.0.1'))throw Error('Geen lokale DNS-verwijzing voor '+hostname);
}
async function request(url:URL,passive=false,checkGenerator=false){
 await loopback(url.hostname);
 const ssl=url.protocol==='https:';
 return new Promise<{status:number;location?:string;online?:boolean;siteWelcome?:boolean}>((resolve,reject)=>{
  const req=(ssl?https:http).get({hostname:'127.0.0.1',port:Number(url.port)||(ssl?443:80),path:url.pathname+url.search,
   method:passive?'HEAD':'GET',headers:{Host:url.host,Accept:checkGenerator?'application/json':'text/html','User-Agent':'LocalDeck/'+releaseInfo.release.version},agent:false,
   ...(ssl?{servername:url.hostname,ca:getCACertificates('system'),rejectUnauthorized:true}:{})},res=>{
    if(checkGenerator&&res.statusCode===200){
     let raw='';
     res.setEncoding('utf8');
     res.on('data',chunk=>{
      if(raw.length+chunk.length>16384){res.destroy();resolve({status:200,online:false});return}
      raw+=chunk;
     });
     res.on('end',()=>resolve({status:200,online:validGeneratorStatus(raw)}));
     res.on('error',reject);res.on('aborted',()=>reject(Error('Status unavailable')));
     return;
    }
    resolve({status:res.statusCode||0,location:res.headers.location,
     siteWelcome:res.statusCode===200&&url.pathname==='/'&&res.headers['x-localdeck-welcome']==='1'});res.destroy()
   });
  const timer=setTimeout(()=>req.destroy(Error('Time-out')),checkGenerator?2800:8000);
  req.on('close',()=>clearTimeout(timer));req.on('error',reject);
 });
}
async function measure(runtime:RuntimeManager,p:Project,address:string,origins:Set<string>,passive=false){
 let url=new URL(address),ok=false,error='',status=0,siteWelcome=false;
 const stackPromise=inspectStack(p).catch(():Stack=>({labels:[],imageGenerator:false,recipes:[]}));
 const pathTaken:string[]=[],start=performance.now();
 try{
  for(let i=0;i<5;i++){
   if(!validOrigin(url.href,origins))throw Error('Verwijzing naar een ander adres gestopt.');
   pathTaken.push(url.origin);
   const result=await request(url,passive);
   status=result.status;
   siteWelcome=result.siteWelcome===true;
   if([301,302,303,307,308].includes(status)&&result.location){
    url=new URL(result.location,url);continue
   }
   ok=status>=200&&status<300;
   if(!ok)error='HTTP '+status;
   break;
  }
  if(!ok&&!error)error='Te veel verwijzingen.';
 }catch(e){error=e instanceof Error?e.message:'Geen verbinding'}
 const ms=Math.round(performance.now()-start);
 const stack=await stackPromise;
 // Only use a local, recognized application's fixed status endpoint. The
 // bridge launches Studio via POST; this read-only check never does so.
 const backend=stack.imageGenerator?ok&&await request(new URL('/api/status',address),false,true)
  .then(result=>result.online===true).catch(()=>false):undefined;
 // Passive checks reuse the regularly verified, process-owned FastCGI pools.
 // A manual check also refreshes live pool status and executes a fresh SELECT
 // of schema names through LocalDeck's verified local MySQL client.
 const state=passive?runtime.snapshot():await runtime.refreshServiceStates();
 const names=linkedSchemas(p);
 const db=names[0];
 let database=!db;
 if(db&&state.services.some(s=>s.id==='mysql'&&s.health==='healthy')){
  const age=Date.now()-Date.parse(state.databaseSync?.checkedAt||'');
  const fresh=passive&&age>=0&&age<12000&&!state.databaseSync?.failed;
  const verified=fresh?state:await runtime.syncDatabases().catch(()=>undefined);
  database=!!verified?.databaseSync?.checkedAt&&!verified.databaseSync.failed&&names.every(name=>verified.databases.some(d=>d.name===name));
 }
 const [criticalErrors,version]=await Promise.all([
  // Only passive dashboard checks for app-managed servers are session-bound.
  // Explicit diagnostics and Windows services include the entire recent log.
  errorCount(state.settings.dataDirectory,p,passive&&state.settings.runtimeMode==='application'?Math.floor(Date.now()/1000-process.uptime())*1000:0),
  passive?true:/^8\.[2-6]$/.test(p.phpVersion)&&await promisify(execFile)(runtime.applicationPhp(p.phpVersion),['-n','-v'],
   {cwd:state.settings.dataDirectory,windowsHide:true,timeout:3500,maxBuffer:16384,encoding:'utf8'}).then(x=>x.stdout.startsWith('PHP '+p.phpVersion+'.')).catch(()=>false)
 ]);
 const details={ok,https:ok&&url.protocol==='https:',ms,
  folder:existsSync(p.documentRoot||p.path),
  database,php:version&&state.phpVersions.some(v=>v.version===p.phpVersion&&v.installed)&&state.services.some(s=>s.id==='php'&&s.health==='healthy')};
 const healthy=ok&&details.folder&&details.php&&database&&(!p.secure||details.https)&&backend!==false&&!criticalErrors;
 const rating=Math.max(0,score(details)-(backend===false?20:0)-(criticalErrors?10:0));
 return {...details,status,siteWelcome,score:rating,error,pathTaken,databaseName:db,backend,criticalErrors,healthy,stack:stack.labels};
}
async function preview(p:Project,address:string,origins:Set<string>,closing:()=>boolean){
 const existing=active.get(p.id);
 if(existing&&!existing.isDestroyed()){existing.show();existing.focus();return}
 if(active.size>=3)throw Error('Sluit eerst een ander voorbeeld.');
 if((await lstat(p.path)).isSymbolicLink()||path.resolve(await realpath(p.path)).toLowerCase()!==path.resolve(p.path).toLowerCase())throw Error('Geen mapkoppelingen.');
 const ses=session.fromPartition('preview-'+randomUUID(),{cache:false});
 await ses.setProxy({mode:'direct'});
 if(closing())throw Error('LocalDeck wordt afgesloten.');
 ses.setPermissionRequestHandler((_w,_p,reply)=>reply(false));
 ses.setPermissionCheckHandler(()=>false);
 ses.on('will-download',event=>event.preventDefault());
 ses.webRequest.onBeforeRequest((d,cb)=>{
  if(!validOrigin(d.url,origins)){cb({cancel:true});return}
  void loopback(new URL(d.url).hostname).then(()=>cb({}),()=>cb({cancel:true}));
 });
 const w=new BrowserWindow({width:1060,height:750,autoHideMenuBar:true,title:'Live · '+p.name,
  webPreferences:{session:ses,contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
 trackPreview(w,ses);
 w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 w.on('page-title-updated',e=>e.preventDefault());
 let timer:NodeJS.Timeout|undefined;
 try{
  const watcher=watch(p.path,{recursive:true,persistent:false},(_,name)=>{
   if(!name||!/\.(?:css|html?|php|js|mjs|svg|phtml)$/i.test(name)||/(?:^|[\\/])(?:node_modules|\.git|vendor|storage|cache)[\\/]/.test(name))return;
   clearTimeout(timer);
   timer=setTimeout(()=>{if(!w.isDestroyed()&&validOrigin(w.webContents.getURL(),origins))w.webContents.reloadIgnoringCache()},350);
  });
  active.set(p.id,w);
  watcher.on('error',()=>{if(!w.isDestroyed())w.destroy()});
  w.once('closed',()=>{clearTimeout(timer);watcher.close();active.delete(p.id);ses.webRequest.onBeforeRequest(null)});
  await w.loadURL(address);
 }catch(e){if(!w.isDestroyed())w.destroy();throw e}
}
export async function smartAction(runtime:RuntimeManager,req:any,p:Project,address:string,closing:()=>boolean){
 const state=runtime.snapshot();
 if(req.kind==='insights'||req.kind==='companion'){
  if(state.settings.privacyMode||state.settings.simulationMode||closing())throw Error('LocalDeck · Niet beschikbaar / Unavailable.');
  if(req.kind==='companion')await companionAction(runtime,p,req,closing);
  return companionInfo(runtime,p);
 }
 const internal=technicalSiteUrl(p,state.services.find(s=>s.id==='apache')?.port,runtime.sharedHttpsPort);
 const origins=localOrigins(internal,p.localAliases?.map(a=>a.domain)||[]);
 if(!validOrigin(address,origins))throw Error('Geen geldig lokaal projectadres.');
 if(req.kind==='probe'||req.kind==='preview'||req.kind==='health240'){
  if(req.kind==='health240'&&(state.settings.privacyMode||state.settings.simulationMode||!state.services.some(s=>s.id==='apache'&&s.health==='healthy')))throw Error('Geen actieve lokale webserver.');
  if(probes.has(p.id))throw Error('Controle loopt al.');
  probes.add(p.id);
  try{
   if(req.kind==='preview'){await preview(p,address,origins,closing);return true}
   return await measure(runtime,p,address,origins,req.kind==='health240')
  }finally{probes.delete(p.id)}
 }
 if(req.kind==='php'){
  if(checking)throw Error('PHP-controle loopt al.');
  checking=true;
  const state=runtime.snapshot();
  try{return await comparePhp(p.path,state.settings.dataDirectory,state.phpVersions.map(v=>v.version),closing)}
  finally{checking=false}
 }
 throw Error('Onbekende actie.');
}

export async function checkLocalZip(runtime:RuntimeManager,root:string|undefined,hash:string,quit:()=>void){
 if(!root||runtime.snapshot().settings.runtimeMode!=='application')throw Error('Gebruik de uitgepakte ZIP in app-modus.');
 if(upgrading)throw Error('Er loopt al een pakketcontrole.');
 upgrading=true;
 try{
  const result=await dialog.showOpenDialog({title:'LocalDeck ZIP',properties:['openFile'],filters:[{name:'LocalDeck ZIP',extensions:['zip']}]});
  if(result.canceled)return null;
  const zip=result.filePaths[0],version=zipVersion(zip,hash,app.getVersion());
  if(!/^[a-z]:\\/i.test(zip)||(await lstat(zip)).isSymbolicLink())throw Error('Selecteer een lokaal bestand.');
  const report=await inspectInstallation(root);
  if(!report.checked||report.issues.length)throw Error('Herstel eerst de huidige installatie.');
  const ticket=randomUUID();
  await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-File',path.join(root,'resources','installer','apply-folder-update.ps1'),'-Root',root,'-Package',zip,'-Sha256',hash,'-Version',version,'-Ticket',ticket],{timeout:180000,windowsHide:true});
  if(releaseInfo.manualOnly||releaseInfo.localOnly)return {version,checkedOnly:true};
  const apply=await prepareFolderUpdate(runtime,root,zip,hash,version,false);
  if(apply){await apply();quit()}
  return {version,checkedOnly:!apply}
 }finally{upgrading=false}
}
