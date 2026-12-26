import type {RuntimeManager} from './runtime.js';
import {app,dialog,shell} from 'electron';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createReadStream,existsSync} from 'node:fs';
import {copyFile,mkdir,readFile,readdir,writeFile,stat} from 'node:fs/promises';
import releaseInfo from './release-info.json';

const sha=async(file:string)=>{
 const h=createHash('sha256');for await(const chunk of createReadStream(file))h.update(chunk);return h.digest('hex')
};
export async function inspectFolder(root:string){
 const marker=path.join(root,'resources','installer','app-integrity.json');
 if(!existsSync(marker))return [];
 const table=JSON.parse(await readFile(marker,'utf8')) as Record<string,string>;
 const results=[];
 for(const file of ['LocalDeck.exe','resources/app.asar','resources/installer/apply-folder-update.ps1']){
  const target=path.join(root,file);
  results.push({file,ok:existsSync(target)&&await sha(target)===table[file]?.toLowerCase()});
 }
 return results;
}
export async function maintenance(runtime:RuntimeManager,req:Record<string,unknown>,root?:string){
 const folder=runtime.snapshot().settings.dataDirectory, reports=path.join(folder,'updates','reports');
 if(req.action==='reports'){
  if(existsSync(reports))await shell.openPath(reports);
  return;
 }
 if(req.action!=='check'&&req.action!=='export')throw Error('No publication actions are available in the test build.');
 await runtime.refreshServiceStates();
 await runtime.runDiagnostics();
 runtime.refreshRuntimePackages(true);
 const current=runtime.assessReleaseReadiness(true);
 const trials=path.join(folder,'updates','trials');
 const checks=root?await inspectFolder(root):[];
 const history=existsSync(trials)?await Promise.all((await readdir(trials)).filter(i=>/^[0-9a-f-]{36}$/.test(i)).slice(-10).map(async id=>{
  const dir=path.join(trials,id);
  return {id,status:existsSync(path.join(dir,'healthy'))?'ok':existsSync(path.join(dir,'failure.txt'))?'failed':'pending',modified:(await stat(dir)).mtime.toISOString()};
 })):[];
 const report={version:app.getVersion(),localOnly:!!releaseInfo.localOnly,checkedAt:new Date().toISOString(),
  notes:releaseInfo.release,checks,history,score:current.releaseReadiness.score,
  readiness:current.releaseReadiness.checks.map(({label,status})=>({label,status})),
  packages:current.runtimePackages.map(({name,version,bytes,verified})=>({name,version,bytes,verified})),
  services:current.services.map(({name,status,health})=>({name,status,health}))};
 if(req.action==='export'){
  await mkdir(reports,{recursive:true});
  const file=path.join(reports,'LocalDeck-'+report.version+'-'+Date.now()+'.json');
  await writeFile(file,JSON.stringify(report,null,2),{flag:'wx'});
  shell.showItemInFolder(file);
 }
 return report;
}

// Start this helper only after a normal, confirmed shutdown. It waits for the parent to release app.asar.
export async function prepareFolderUpdate(runtime:RuntimeManager,root:string,zip:string,sha256:string,version:string,delta:boolean){
 const {settings,services}=runtime.snapshot();
 const localOnly=!!releaseInfo.localOnly||existsSync(path.join(root,'localdeck-test.json'));
 if(localOnly||settings.runtimeMode!=='application'||settings.requireSignedUpdates||!settings.atomicUpdates){shell.showItemInFolder(zip);return undefined}
 const integrity=await inspectFolder(root);
 if(integrity.length!==3||integrity.some(i=>!i.ok)){
  shell.showItemInFolder(zip);
  throw Error('De huidige programmabestanden zijn niet aantoonbaar ongewijzigd. De update is alleen gedownload.');
 }
 const en=settings.language==='en';
 const answer=await dialog.showMessageBox({type:'question',title:'LocalDeck '+version,defaultId:1,cancelId:1,
  message:en?'Update this LocalDeck folder and restart?':'Deze LocalDeck-map bijwerken en opnieuw starten?',
  detail:en?'Local services will stop. Only verified application files will change. Server data and websites stay in place. The archive is not digitally signed.':'Lokale services stoppen. Alleen gecontroleerde programmabestanden wijzigen. Je websites en servergegevens blijven staan. Het archief is niet digitaal ondertekend.',
  buttons:en?['Update and restart','Show download only']:['Bijwerken en herstarten','Alleen download tonen']});
 if(answer.response!==0){shell.showItemInFolder(zip);return undefined}
 const ticket=randomUUID(),dir=path.join(root,'runtime','updates','helpers',ticket);
 await mkdir(dir,{recursive:true});
 const script=path.join(dir,'apply.ps1');
 await copyFile(path.join(root,'resources','installer','apply-folder-update.ps1'),script);
 await writeFile(path.join(dir,'intent.json'),JSON.stringify({version,services:services.filter(s=>s.status==='running').map(s=>s.id)}),{flag:'wx'});
 const args=['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',script,'-Root',root,'-Package',zip,'-Sha256',sha256,'-Version',version,'-Ticket',ticket,'-ParentId',String(process.pid),'-Apply',...(delta?['-Delta']:[])];
 return async()=>new Promise<void>((ok,fail)=>{
  const child=spawn('powershell.exe',args,{windowsHide:true,detached:true,shell:false,stdio:'ignore'});
  child.once('error',fail);child.once('spawn',()=>{child.unref();ok()});
 });
}
