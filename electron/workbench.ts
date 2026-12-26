import type {RuntimeManager} from './runtime.js';
import path from 'node:path';
import {execFile,spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {checked,fileLimit,listFiles,rootOf,readText,saveText,searchFiles,gitDifference} from './workbench-files.js';
import {serverStatus,startServer,stopServer,sqlite,externalDatabases,activeRun} from './workbench-servers.js';
export {stopWorkbench} from './workbench-servers.js';

// Check the unsaved buffer via stdin. Never write a temporary web file or run project code.
export async function checkBuffer(file:unknown,text:unknown,base:string,version:string){
 if(typeof file!=='string'||typeof text!=='string'||text.includes('\0')||Buffer.byteLength(text)>fileLimit)throw Error('Invalid buffer / Ongeldige tekst.');
 if(/\.json$/i.test(file)){
  try{JSON.parse(text);return {ok:true,engine:'JSON'}}
  catch(e){return {ok:false,engine:'JSON',message:e instanceof Error?e.message:'JSON'}}
 }
 if(!/\.(?:phtml|php[34578]?)$/i.test(file)||!/^\d+\.\d+$/.test(version))throw Error('PHP / JSON only.');
 const engine='PHP '+version;
 const current=path.join(base,'php'),dir=version==='8.5'&&existsSync(path.join(current,'php-cgi.exe'))?current:path.join(base,'php-'+version);
 const exe=path.join(dir,'php.exe');
 if(!existsSync(exe))throw Error(engine+' ontbreekt / not installed');
 return new Promise<{ok:boolean;engine:string;message?:string}>((resolve,reject)=>{
  const child=execFile(exe,['-n','-l'],{cwd:dir,windowsHide:true,timeout:4500,maxBuffer:16384},(err,out,stderr)=>{
   if(!err)return resolve({ok:true,engine});
   const detail=(out+'\n'+stderr).split(/\r?\n/).find(line=>/error:/i.test(line));
   if(!detail)return reject(Error('PHP-controle mislukt / PHP validation failed'));
   resolve({ok:false,engine,message:detail.trim().slice(0,350)});
  });
  child.stdin?.on('error',()=>{}).end(text);
 });
}

export async function workbench(runtime:RuntimeManager, request:Record<string,unknown>):Promise<unknown>{
 const state=runtime.snapshot(),project=state.projects.find(item=>item.id===request.projectId);
 if(!project)throw Error('Project not found / Project niet gevonden.');
 if(request.action==='stop')return stopServer(project.id);
 if(state.settings.privacyMode)throw Error('Privacy mode is on / Privacymodus is actief.');
 const root=rootOf(project),file=request.file;
 switch(request.action){
  case 'list':return listFiles(root,request.dir);
  case 'search':return searchFiles(root,request.query);
  case 'read':return readText(root,file);
  case 'lint':checked(root,file);return checkBuffer(file,request.text,state.settings.dataDirectory,project.phpVersion);
  case 'write':return saveText(root,file,request.text,request.rev);
  case 'create':return saveText(root,file,request.text,null,true);
  case 'git':return gitDifference(root,file);
  case 'status':return serverStatus(state,project);
  case 'start':return startServer(state,project,request);
  case 'sqlite':return sqlite(state,project,request);
  case 'databases':return externalDatabases(state,request);
  case 'terminal':{
   // Use a trusted absolute binary, not a project-supplied wt.exe or command interpreter.
   const terminal=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
   await new Promise<void>((ok,fail)=>{
    const child=spawn(terminal,['-NoLogo','-NoProfile','-NoExit'],{cwd:root,windowsHide:false,detached:true,shell:false,stdio:'ignore'});
    child.once('error',fail);child.once('spawn',()=>{child.unref();ok()});
   });
   return;
  }
  case 'open':{
   const r=activeRun(project.id);
   if(!r)throw Error('Server offline.');
   const {shell}=await import('electron');
   await shell.openExternal('http://127.0.0.1:'+r.port+'/');return;
  }
  default:throw Error('Unknown workbench command / Onbekende opdracht.');
 }
}
