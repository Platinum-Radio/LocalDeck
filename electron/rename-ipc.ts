import {ipcMain} from 'electron';
import {randomUUID} from 'node:crypto';
import type {RuntimeManager} from './runtime.js';
import {planRename,executeRename,type RenameHooks} from './rename.js';

let pending:Promise<unknown>|undefined;
export async function waitForRename(){await pending?.catch(()=>{})}
export function registerRename(runtime:RuntimeManager,trusted:(event:Electron.IpcMainInvokeEvent)=>void,hooks:RenameHooks){
 let ticket:{id:string;name:string;token:string;fingerprint:string;expires:number;sender:number}|undefined;
 ipcMain.handle('project:rename',async(event,req)=>{
  trusted(event);
  if(pending||typeof req?.id!=='string'||typeof req.name!=='string'||req.name.length>96)throw Error('Ongeldige of gelijktijdige aanvraag.');
  const {id,name}=req;
  const current=ticket;ticket=undefined;
  if(req.action==='preview'){
   const {preview,fingerprint}=await planRename(runtime,id,name);
   const token=randomUUID();
   ticket={id,name:preview.name,token,fingerprint,sender:event.sender.id,expires:Date.now()+300000};
   return {...preview,token};
  }
  if(req.action!=='apply'||!current||current.id!==id||current.sender!==event.sender.id||
     current.name!==name.trim()||current.token!==req.token||current.expires<Date.now())
   throw Error('Bekijk de wijzigingen opnieuw.');
  hooks.lock(true);
  try{
   pending=executeRename(runtime,id,current.name,current.fingerprint,hooks);
   return await pending;
  }finally{pending=undefined;hooks.lock(false)}
 });
}
