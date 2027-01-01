import {lstat,opendir} from 'node:fs/promises';
import path from 'node:path';
import type {AppState} from './types.js';

// Do not include any logs, project identifiers, paths or free-form strings.
export function privateReport(state:AppState,version:string){
 const count=(status:'ok'|'warning'|'error')=>state.diagnostics.filter(d=>d.status===status).length;
 return {version,platform:process.platform,arch:process.arch,
  mode:state.settings.runtimeMode==='windows-service'?'windows-service':'application',
  projects:state.projects.length,databases:state.databases.length,
  checks:{ok:count('ok'),warning:count('warning'),error:count('error')},
  services:['apache','php','mysql','phpmyadmin','mail','redis'].map(id=>{
   const s=state.services.find(service=>service.id===id);
   return {id,installed:!!s?.installed,running:s?.status==='running',healthy:s?.health==='healthy',
    error:!!s?.error,port:Number.isInteger(s?.port)?s?.port:undefined};
  })};
}
export async function inspectSpace(dir:string){
 const result={mysql:0,backups:0,logs:0,temp:0,partial:false};
 const categories={mysql:['mysql-data'],backups:['backups','snapshots'],logs:['logs','apache-error.log'],temp:['tmp','temp','cache']};
 const deadline=Date.now()+10000;
 let remaining=40000;
 async function visit(file:string,depth:number):Promise<number>{
  if(--remaining<0||depth>32||Date.now()>deadline){result.partial=true;return 0}
  let bytes=0;
  try{
   const info=await lstat(file);
   if(info.isSymbolicLink()){result.partial=true;return 0}
   if(info.isFile())return info.size;
   if(!info.isDirectory())return 0;
   for await (const entry of await opendir(file)){
    bytes+=await visit(path.join(file,entry.name),depth+1);
    if(remaining<=0||Date.now()>deadline){result.partial=true;break}
   }
  }catch(error){if(depth>0||(error as NodeJS.ErrnoException).code!=='ENOENT')result.partial=true}
  return bytes;
 }
 const root=await lstat(dir);
 if(!root.isDirectory()||root.isSymbolicLink())throw Error('LocalDeck: invalid runtime folder');
 for(const key of Object.keys(categories) as (keyof typeof categories)[]){
  for(const name of categories[key])result[key]+=await visit(path.join(dir,name),0);
 }
 return result;
}
