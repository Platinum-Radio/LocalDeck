import {ipcMain,dialog,safeStorage,BrowserWindow} from 'electron';
import {randomUUID} from 'node:crypto';
import type {RuntimeManager} from './runtime.js';
import {account,connectSftp} from './hosting230-sftp.js';
import {applySelected,history,planClean,planPublish,recoveryPlan,type Open,type Plan} from './hosting230-core.js';

let busyHosting=false;
export function checkHostingIdle(){
 if(busyHosting)throw Error('Wacht tot de publicatie of opschoning klaar is.');
}
export function registerHosting230(runtime:RuntimeManager,trusted:(event:Electron.IpcMainInvokeEvent)=>void){
 let pending:{plan:Plan;token:string;expires:number;sender:number}|undefined;
 let active=false,abort:AbortController|undefined;
 ipcMain.handle('hosting230:run',async(event,request)=>{
  trusted(event);
  if(!request||typeof request!=='object'||Array.isArray(request))throw Error('Ongeldige opdracht.');
  if(request.action==='cancel'){
   abort?.abort();
   return;
  }
  if(active)throw Error('Bezig / Busy');
  const state=runtime.snapshot();
  if(!safeStorage.isEncryptionAvailable())throw Error('Windows DPAPI niet beschikbaar / Windows DPAPI unavailable.');
  if(request.action==='history')return history(state,safeStorage);
  active=true;busyHosting=true;
  const last=pending;
  pending=undefined;
  try{
   if(request.action==='apply'){
    if(!last||last.sender!==event.sender.id||last.expires<Date.now()||last.token!==request.token||
       request.confirmed!==true||!Array.isArray(request.files)||!request.files.length||request.files.length>1000)
      throw Error('Bevestig een nieuwe voorvertoning / Confirm a fresh preview.');
    const {plan}=last;
    const en=state.settings.language==='en';
    const button={
     clean:en?'Archive and clean':'Archiveren en opruimen',
     restore:en?'Restore local files':'Lokaal herstellen',
     rollback:en?'Roll back server files':'Serverbestanden terugzetten',
     publish:en?'Publish to server':'Publiceren op de server'
    }[plan.kind];
    const target=plan.target;
    const location=target?target.login+'@'+target.host+':'+target.port+target.folder:state.settings.dataDirectory;
    const names=new Set(request.files);
    const files=plan.files.filter(file=>names.has(file.name));
    if(files.length!==request.files.length)throw Error('Ongeldige selectie.');
    const removals=files.filter(f=>f.after===null).length;
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner)throw Error('Open LocalDeck.');
    const confirm=await dialog.showMessageBox(owner,{
     title:'LocalDeck · '+(target?'Hosting Connect':'Smart Cleaner'),
     type:'warning',message:button+'?',buttons:[en?'Cancel':'Annuleren',button],defaultId:0,cancelId:0,
     noLink:true,detail:[location,'',files.length+(en?' selected files':' geselecteerde bestanden'),
       removals?(en?'Files to remove: ':'Te verwijderen bestanden: ')+removals:'',
       ...files.slice(0,6).map(item=>item.name),files.length>6?'…':''].join('\n')
    });
    if(confirm.response!==1)return {cancelled:true};
    trusted(event);
    if(last.expires<Date.now())throw Error('Vergelijk opnieuw / Compare again.');
    return await applySelected(runtime.snapshot(),safeStorage,plan,request.files,connectSftp);
   }
   const control=new AbortController();
   abort=control;
   const open:Open=(target,work)=>connectSftp(target,work,control.signal);
   let plan:Plan;
   switch(request.action){
    case 'inspect':{
     if(request.connect!==true||typeof request.projectId!=='string'||!state.projects.some(p=>p.id===request.projectId))
      throw Error('Kies een website en bevestig de verbinding / Select a site and confirm.');
     const config=account(request.target);
     plan=await open(config,remote=>planPublish(state,request.projectId,config,remote));
     break;
    }
    case 'scan':plan=await planClean(state);break;
    case 'preview-recovery':{
     if(typeof request.id!=='string')throw Error('Ongeldig herstelpunt.');
     const entry=(await history(state,safeStorage)).find(row=>row.id===request.id);
     if(!entry||!!entry.target!==(request.connect===true))throw Error('Controleer het herstelpunt.');
     plan=await recoveryPlan(state,safeStorage,entry.id,open);
     break;
    }
    default:throw Error('Onbekende actie.');
   }
   if(control.signal.aborted)throw Error('Geannuleerd / Cancelled');
   const token=randomUUID();
   pending={plan,token,expires:Date.now()+15*60*1000,sender:event.sender.id};
   return {token,kind:plan.kind,skipped:plan.skipped,unchanged:plan.unchanged,conflicts:plan.conflicts,
    target:plan.target,files:plan.files.map(({name,before,after,bytes})=>({name,bytes,kind:after===null?'remove':before===null?'add':'replace'}))};
  }catch(err){
   if(abort?.signal.aborted)throw Error('Geannuleerd / Cancelled');
   throw err;
  }finally{active=false;busyHosting=false;abort=undefined}
 });
}
