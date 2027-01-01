import {BrowserWindow,session} from 'electron';
import {trackPreview} from './preview-sessions.js';
import {inspectSpace} from './workspace-insights.js';
let space:ReturnType<typeof inspectSpace>|undefined;
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {availableParallelism} from 'node:os';
import {statfs} from 'node:fs/promises';
import {lookup} from 'node:dns/promises';
import type {RuntimeManager} from './runtime.js';

const run=promisify(execFile);
let currentMetrics:Promise<unknown>|undefined;
let activePreview=false;

async function metrics(runtime:RuntimeManager){
 const {services,settings}=runtime.snapshot();
 const ids=services.map(s=>s.pid).filter((n):n is number=>!!n&&Number.isSafeInteger(n)&&n>0);
 const free=await statfs(settings.dataDirectory);
 const readings:Record<number,{cpu:number;ram:number;io:number}>={};
 if(ids.length && process.platform==='win32'){
  // PIDs originate from the verified runtime. The command itself is constant.
  const result=await run('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',
   "$ids=$env:LOCALDECK_MEASURE.Split(',') -as [int[]]; Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $ids -contains $_.IDProcess } | Select-Object IDProcess,PercentProcessorTime,WorkingSetPrivate,IOReadBytesPersec,IOWriteBytesPersec | ConvertTo-Json -Compress"],
   {windowsHide:true,timeout:6500,env:{...process.env,LOCALDECK_MEASURE:ids.join(',')}});
  for(const sample of [JSON.parse(result.stdout.trim()||'[]')].flat()){
   if(!ids.includes(sample.IDProcess))continue;
   readings[sample.IDProcess]={cpu:Math.min(100,Number(sample.PercentProcessorTime)/availableParallelism()),ram:Number(sample.WorkingSetPrivate)/1048576,io:(Number(sample.IOReadBytesPersec)+Number(sample.IOWriteBytesPersec))/1024};
  }
 }
 return {readings,freeGB:Math.floor(free.bavail*free.bsize/1073741824)};
}

export async function overview(runtime:RuntimeManager,req:Record<string,unknown>,closing=()=>false){
 if(req.action==='space'){
  space??=inspectSpace(runtime.snapshot().settings.dataDirectory).finally(()=>{space=undefined});
  return space;
 }
 if(req.action==='metrics'){
  currentMetrics??=metrics(runtime).finally(()=>{currentMetrics=undefined});
  return currentMetrics;
 }
 if(req.action!=='preview'||activePreview)throw Error('Eén voorbeeld tegelijk.');
 const {projects,services,settings}=runtime.snapshot(),project=projects.find(p=>p.id===req.projectId);
 const apache=services.find(s=>s.id==='apache');
 if(!project || settings.privacyMode || apache?.status!=='running' || !apache.pid || !/^[\w.-]+$/.test(project.domain))throw Error('Start eerst Apache voor een voorbeeld en controleer de privacymodus.');
 const port=project.profile?.isolated?project.profile.httpPort:apache.port;
 if(!port||!Number.isInteger(port))throw Error('Controleer de projectpoort.');
 const origin=new URL('http://127.0.0.1:'+port).origin;
 const safeLocal=new Set([origin]);
 for(const {domain} of [{domain:project.domain},...(project.localAliases??[])]){
  if(!/^[a-z0-9-]+\.(?:local|test)$/.test(domain))continue;
  const found=await lookup(domain,{all:true}).catch(()=>[]);
  if(found.length&&found.every(i=>i.address==='127.0.0.1'||i.address==='::1'))safeLocal.add('https://'+domain)
 }
 const sandbox=session.fromPartition('preview-'+randomUUID(),{cache:false});
 sandbox.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
 sandbox.setPermissionCheckHandler(()=>false);
 await sandbox.setProxy({mode:'direct'});
 if(closing()||activePreview)throw Error('Geen voorbeeld beschikbaar');
 const interactive=req.interactive===true;
 const allowed=interactive?['mainFrame','stylesheet','image','font','script','xhr']:['mainFrame','stylesheet','image','font'];
 const permitted=(url:string)=>[...safeLocal].some(site=>url.startsWith(site+'/'));
 sandbox.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!permitted(d.url)||d.method!=='GET'||!allowed.includes(d.resourceType)}));
 if(interactive)sandbox.webRequest.onHeadersReceived((d,cb)=>{
  const headers=d.responseHeaders??{};
  const name=Object.keys(headers).find(k=>k.toLowerCase()==='content-security-policy')??'Content-Security-Policy';
  const extra="default-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'self'";
  cb({responseHeaders:{...headers,[name]:[...(headers[name]??[]),extra]}});
 });
 sandbox.webRequest.onBeforeSendHeaders((d,cb)=>cb({requestHeaders:d.url.startsWith(origin+'/')?{...d.requestHeaders,Host:project.domain+':'+port}:d.requestHeaders}));
 sandbox.on('will-download',event=>event.preventDefault());
 const [width,height]=req.viewport==='mobile'?[390,844]:req.viewport==='tablet'?[820,1180]:req.viewport==='desktop'?[1440,960]:[1040,650];
 const w=new BrowserWindow({show:false,useContentSize:true,width,height,webPreferences:{session:sandbox,sandbox:true,contextIsolation:true,javascript:interactive,nodeIntegration:false,webSecurity:true,offscreen:true,disableDialogs:true}});
 w.webContents.setAudioMuted(true);
 w.webContents.on('will-navigate',event=>event.preventDefault());
 const released=trackPreview(w,sandbox);
 w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 w.webContents.on('will-redirect',event=>{if(!permitted(event.url))event.preventDefault()});
 activePreview=true;
 const timeout=setTimeout(()=>{if(!w.isDestroyed())w.destroy()},9000);
 try{
  await w.loadURL(origin+'/');
  await new Promise(resolve=>setTimeout(resolve,interactive?1400:300));
  const image=await w.webContents.capturePage();
  if(image.isEmpty())throw Error('Geen voorbeeld beschikbaar');
  return image.resize({width:Math.min(width,req.viewport?900:540)}).toDataURL();
 }finally{clearTimeout(timeout);if(!w.isDestroyed())w.destroy();await released;activePreview=false}
}
