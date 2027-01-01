import {dialog,ipcMain,safeStorage} from 'electron';
import {move230,runData230} from './data230-core.js';
import type {RuntimeManager,SecretCodec} from './runtime.js';

const windows:SecretCodec={
 name:'windows-dpapi',
 available:()=>safeStorage.isEncryptionAvailable(),
 encrypt:text=>safeStorage.encryptString(text).toString('base64'),
 decrypt:data=>safeStorage.decryptString(Buffer.from(data,'base64'))
};

// Shutdown waits for temporary schema/account cleanup even if the renderer has closed.
const tasks=new Set<Promise<unknown>>();
export async function finishData230(){
 await Promise.allSettled([...tasks]);
}
async function track<T>(task:Promise<T>){
 tasks.add(task);
 try{return await task}finally{tasks.delete(task)}
}

export function registerData230(runtime:RuntimeManager,trusted:(event:Electron.IpcMainInvokeEvent)=>void){
 ipcMain.handle('data230:run',async(event,request)=>{
  trusted(event);
  if(request?.action==='move'){
   if(request.confirm!==true)throw new Error('Bevestiging vereist / Confirmation required');
   const chosen=await dialog.showSaveDialog({
    defaultPath:'LocalDeck-'+new Date().toISOString().slice(0,10)+'.localdeck',
    filters:[{name:'LocalDeck',extensions:['localdeck']}]
   });
   trusted(event);
   if(chosen.canceled||!chosen.filePath)return {cancelled:true};
   return track(move230(runtime,request,chosen.filePath));
  }
  return track(runData230(runtime,request,windows));
 });
}
