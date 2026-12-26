import {BrowserWindow,session} from 'electron';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {availableParallelism} from 'node:os';
import {statfs} from 'node:fs/promises';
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

export async function overview(runtime:RuntimeManager,req:Record<string,unknown>){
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
 const sandbox=session.fromPartition('preview-'+randomUUID(),{cache:false});
 sandbox.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
 sandbox.setPermissionCheckHandler(()=>false);
 sandbox.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!d.url.startsWith(origin+'/')||d.method!=='GET'||!['mainFrame','stylesheet','image','font'].includes(d.resourceType)}));
 sandbox.webRequest.onBeforeSendHeaders((d,cb)=>cb({requestHeaders:{...d.requestHeaders,Host:project.domain+':'+port}}));
 sandbox.on('will-download',event=>event.preventDefault());
 const [width,height]=req.viewport==='mobile'?[390,844]:req.viewport==='tablet'?[820,1180]:req.viewport==='desktop'?[1440,960]:[1040,650];
 const w=new BrowserWindow({show:false,useContentSize:true,width,height,webPreferences:{session:sandbox,sandbox:true,contextIsolation:true,javascript:false,nodeIntegration:false,webSecurity:true,offscreen:true}});
 w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 w.webContents.on('will-redirect',event=>event.preventDefault());
 activePreview=true;
 const timeout=setTimeout(()=>{if(!w.isDestroyed())w.destroy()},9000);
 try{
  await w.loadURL(origin+'/');
  await new Promise(resolve=>setTimeout(resolve,300));
  const image=await w.webContents.capturePage();
  if(image.isEmpty())throw Error('Geen voorbeeld beschikbaar');
  return image.resize({width:Math.min(width,req.viewport?900:540)}).toDataURL();
 }finally{clearTimeout(timeout);if(!w.isDestroyed())w.destroy();activePreview=false}
}
