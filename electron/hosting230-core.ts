import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {readdir,lstat,mkdir,writeFile,unlink,utimes} from 'node:fs/promises';
import {gzip,gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import type {AppState} from './types.js';
import {plainPath} from './removal-safety.js';
import {readBounded,component} from './capsule-format.js';
import {collectProject} from './delivery.js';
import {account,digest,maxFile,type Remote,type Account} from './hosting230-sftp.js';

const zip=promisify(gzip),unzip=promisify(gunzip);
const ID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const different=()=>new Error('Gegevens gewijzigd. Vergelijk opnieuw / Data changed. Compare again.');
const limit=64*1024*1024;
type Entry={name:string;before:string|null;after:string|null;bytes:number;mtime?:number};
export type Plan={
 kind:'publish'|'clean'|'rollback'|'restore';files:Entry[];skipped:number;unchanged:number;
 target?:Account;projectId?:string;root?:string;recovery?:string;conflicts:string[];
};
type Checkpoint=Pick<Plan,'target'|'projectId'|'files'|'kind'>&{id:string;when:string};
export type Codec={encryptString:(s:string)=>Buffer;decryptString:(b:Buffer)=>string};
const hashOrNull=(value:Buffer|null)=>value===null?null:digest(value);
const within=(dir:string,file:string)=>{
 const rel=path.relative(dir,file);
 return !!rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
};
const overlap=(a:string,b:string)=>!path.relative(a,b)||within(a,b)||within(b,a);
function projectRoot(state:AppState,id:string){
 const project=state.projects.find(p=>p.id===id);
 if(!project||!id)throw Error('Kies een bestaande website / Select a website.');
 const source=plainPath(project.path),root=plainPath(project.documentRoot||source);
 if(!within(plainPath(state.settings.projectsDirectory),source)||path.relative(source,root)&&!within(source,root))
  throw Error('Alleen websites in de beheerde websitemap / Managed sites only.');
 return root;
}
function privateDir(state:AppState,name:string){
 const dir=plainPath(path.join(state.settings.dataDirectory,name));
 if([state.settings.projectsDirectory,...state.projects.flatMap(p=>[p.path,p.documentRoot||p.path,p.siteDataDirectory||p.path])].some(p=>overlap(dir,p)))
  throw Error('Overlap met websitegegevens / Overlap with project data.');
 return dir;
}
const publicType=/\.(?:php|html?|css|js|mjs|svg|webp|png|jpe?g|gif|ico|avif|woff2?|ttf|webmanifest)$/i;
export function publicName(file:string){
 return publicType.test(file)&&file.split('/').every(part=>
  component(part)&&/^[a-z0-9_][a-z0-9_.-]*$/i.test(part)&&
  !/(?:^|[_\-.])(?:config(?:uration)?|settings|secret\w*|passw\w*|credentials?|private|database|backup|dump|key|vendor|uploads?|sessions?|storage|runtime|cache|logs?|node_modules|localdeck|archive|temp|tmp|env|db|local)(?:$|[_\-.])/i.test(part)
 );
}
export function sensitiveBody(content:Buffer){
 // Also scan binary metadata. This is a conservative filter, not a proof of absence.
 return /(?:-----BEGIN [^\n-]*PRIVATE KEY|(?:password|passwd|secret|private[_-]?key|api[_-]?key|token|db[_-]?(?:user|pass|name)|database_url)['"\s]*[:=,]\s*['"][^'"\r\n]{1,2048}['"]|(?:mysql|postgres(?:ql)?|https?):\/\/[^/:\s]+:[^/\s]+@|Authorization:\s*(?:Basic|Bearer)\s+\S+|(?:\bmysqli_connect|new\s+(?:mysqli|PDO))\s*\(\s*['"]|(?:sk-[a-zA-Z0-9_-]{20,}|gh[pours]_[a-zA-Z0-9]{24,}|AKIA[A-Z0-9]{16}))/i.test(content.toString('latin1'));
}
async function localBody(root:string,file:string){
 if(!publicName(file))throw different();
 const data=await readBounded(path.join(root,file),maxFile);
 if(sensitiveBody(data))throw different();
 return data;
}
export async function planPublish(state:AppState,projectId:string,config:Account,remote:Remote):Promise<Plan>{
 const root=projectRoot(state,projectId),target=account(config),local=await collectProject(root);
 const plan:Plan={kind:'publish',target,projectId,root,files:[],unchanged:0,skipped:local.skipped,conflicts:[]};
 let total=0,received=0;
 for(const item of local.files){
  if(item.bytes>maxFile||!publicName(item.name)){plan.skipped++;continue}
  const bytes=await readBounded(path.join(root,item.name),maxFile);
  if(sensitiveBody(bytes)){plan.skipped++;continue}
  if(digest(bytes)!==item.sha256)throw different();
  total+=bytes.length;
  if(total>limit||plan.unchanged+plan.files.length>=1000)throw Error('Maximum: 1000 bestanden en 64 MiB.');
  const old=await remote.read(item.name);
  received+=old?.length||0;
  if(received>limit)throw Error('Serverbestanden groter dan 64 MiB.');
  if(old&&sensitiveBody(old)){plan.skipped++;continue}
  const before=hashOrNull(old);
  if(before===item.sha256)plan.unchanged++;
  else plan.files.push({name:item.name,before,after:item.sha256,bytes:item.bytes});
 }
 return plan;
}

const age=30*24*3600*1000;
const logName=/^(?:runtime-install-\d{8}-\d{6}\.log|vc-redist-install\.log|[a-f0-9-]{36}-(?:access|error)\.log\.\d{1,8}(?:\.gz)?)$/i;
const tempName=/^LocalDeck-[\d.]{3,30}-Windows-x64\.zip\.(?:part|tmp)$/i;
const staging=/^staging\/(php(?:-8\.[2-6])?|apache|mysql|redis|mailpit|phpmyadmin)\/([a-z0-9_-][a-z0-9_.-]*\.(?:dll|exe|so|css|js|txt))$/i;
function cleanPath(state:AppState,name:string){
 const [dir,file,...rest]=name.split('/');
 const known=!rest.length&&((dir==='logs'&&logName.test(file))||(dir==='downloads'&&tempName.test(file)))||staging.test(name);
 if(!known||!name.split('/').every(component))throw different();
 return plainPath(path.join(privateDir(state,dir),file,...rest));
}
async function cleanBody(state:AppState,item:Entry){
 const file=cleanPath(state,item.name),info=await lstat(file);
 if(info.mtimeMs!==item.mtime||Date.now()-info.mtimeMs<age)throw different();
 const data=await readBounded(file,maxFile);
 if(digest(data)!==item.before)throw different();
 const staged=staging.exec(item.name);
 if(staged){
  const copy=path.join(privateDir(state,staged[1]),staged[2]);
  if(digest(await readBounded(copy,maxFile))!==item.before)throw different();
 }
 return data;
}
export async function planClean(state:AppState):Promise<Plan>{
 const plan:Plan={kind:'clean',files:[],skipped:0,unchanged:0,conflicts:[]};
 let total=0;
 const dirs=['logs','downloads',...['php','php-8.2','php-8.3','php-8.4','php-8.6','apache','mysql','mailpit','redis','phpmyadmin'].map(key=>'staging/'+key)];
 for(const name of dirs){
  const dir=privateDir(state,name);
  const items=await readdir(dir,{withFileTypes:true}).catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return [];throw e});
  for(const entry of items){
   if(!entry.isFile())continue;
   const file=name+'/'+entry.name;
   if(!staging.test(file)&&!(name==='logs'&&logName.test(entry.name))&&!(name==='downloads'&&tempName.test(entry.name)))continue;
   try{
    const full=cleanPath(state,file),info=await lstat(full);
    if(Date.now()-info.mtimeMs<age||!info.size||info.size>maxFile||total+info.size>limit||plan.files.length>=500){plan.skipped++;continue}
    const data=await readBounded(full,maxFile);
    const candidate={name:file,before:digest(data),after:null,mtime:info.mtimeMs,bytes:info.size};
    if(staging.test(file))await cleanBody(state,candidate);
    plan.files.push(candidate);total+=data.length;
   }catch{plan.skipped++}
  }
 }
 return plan;
}

// Store recovery information outside all websites. The Windows user's protected
// storage wraps both the manifest and compressed file contents, never credentials.
const base=(state:AppState)=>privateDir(state,'localdeck-recovery-230');
const folder=(state:AppState,id:string)=>{
 if(!ID.test(id))throw different();
 return plainPath(path.join(base(state),id));
};
async function persist(codec:Codec,file:string,content:string){
 const data=codec.encryptString(content);
 await writeFile(plainPath(file),data,{flag:'wx',mode:0o600,flush:true});
 if(codec.decryptString(await readBounded(file,16*1024*1024))!==content)throw different();
 return data.length;
}
async function load(state:AppState,codec:Codec,id:string){
 const file=path.join(folder(state,id),'checkpoint');
 const entry:Checkpoint=JSON.parse(codec.decryptString(await readBounded(file,3*1024*1024)));
 if(entry.id!==id||!['publish','clean'].includes(entry.kind)||!Array.isArray(entry.files)||entry.files.length>1000)throw different();
 if(entry.kind==='publish')account(entry.target!);
 for(const item of entry.files){
  if(entry.kind==='publish'){if(!publicName(item.name)||!item.after)throw different()}
  else cleanPath(state,item.name);
  for(const value of [item.before,item.after])if(value!==null&&!/^[a-f0-9]{64}$/.test(value))throw different();
 }
 return entry;
}
export async function history(state:AppState,codec:Codec){
 const entries=await readdir(base(state),{withFileTypes:true}).catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return [];throw e});
 const results=[];
 for(const item of entries){
  if(!item.isDirectory()||!ID.test(item.name))continue;
  try{
   const {id,when,target,kind,files}=await load(state,codec,item.name);
   results.push({id,when,target,kind,count:files.length});
  }catch{ /* Ignore incomplete checkpoints; they cannot be restored. */ }
 }
 return results.sort((a,b)=>b.when.localeCompare(a.when));
}
async function readOriginal(state:AppState,codec:Codec,id:string,hash:string){
 const packed=await readBounded(path.join(folder(state,id),hash),16*1024*1024);
 const data=await unzip(Buffer.from(codec.decryptString(packed),'base64'),{maxOutputLength:maxFile});
 if(digest(data)!==hash)throw different();
 return data;
}
async function localPrevious(state:AppState,name:string){
 try{return await readBounded(cleanPath(state,name),maxFile)}
 catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;return null}
}
export async function recoveryPlan(state:AppState,codec:Codec,id:string,open:Open):Promise<Plan>{
 const entry=await load(state,codec,id);
 const plan:Plan={kind:entry.kind==='publish'?'rollback':'restore',target:entry.target,recovery:id,files:[],unchanged:0,skipped:0,conflicts:[]};
 const inspect=async(remote?:Remote)=>{
  for(const old of entry.files){
   const current=hashOrNull(remote?await remote.read(old.name):await localPrevious(state,old.name));
   if(current===old.before){plan.unchanged++;continue}
   if(current!==old.after){plan.conflicts.push(old.name);continue}
   const data=old.before?await readOriginal(state,codec,id,old.before):null;
   plan.files.push({...old,before:old.after,after:old.before,bytes:data?.length??0});
  }
  return plan;
 };
 return entry.target?open(entry.target,inspect):inspect();
}

export type Open=<T>(target:Account,work:(remote:Remote)=>Promise<T>)=>Promise<T>;
export async function applySelected(state:AppState,codec:Codec,plan:Plan,selected:string[],open:Open){
 if(!Array.isArray(selected)||selected.length===0||selected.length>1000)throw different();
 const names=new Set(selected),files=plan.files.filter(item=>names.has(item.name));
 if(files.length!==selected.length)throw different();
 if(plan.kind==='publish'&&projectRoot(state,plan.projectId!)!==plan.root)throw different();
 const execute=async(remote?:Remote)=>{
  if(remote&&!remote.atomic&&files.some(f=>f.before!==null&&f.after!==null))
   throw Error('SFTP-server mist posix-rename. Alleen nieuwe bestanden kunnen worden geplaatst.');
  const id=randomUUID(),dir=folder(state,id);
  const backup=!plan.recovery;
  if(backup)await mkdir(dir,{recursive:true});
  const saved=new Set<string>();
  let archived=0;
  // No changes until all inputs have been rechecked and the checkpoint has
  // been written, re-read and verified. Interruption leaves a usable recovery.
  for(const item of files){
   if(plan.kind==='publish'&&digest(await localBody(plan.root!,item.name))!==item.after)throw different();
   const original=remote?await remote.read(item.name):backup?await cleanBody(state,item):await localPrevious(state,item.name);
   if(hashOrNull(original)!==item.before)throw different();
   if(plan.recovery&&item.after)await readOriginal(state,codec,plan.recovery,item.after);
   if(backup&&original&&item.before&&!saved.has(item.before)){
    archived+=await persist(codec,path.join(dir,item.before),(await zip(original)).toString('base64'));
    await readOriginal(state,codec,id,item.before);
    saved.add(item.before);
   }
  }
  if(backup){
   const entry:Checkpoint={id,when:new Date().toISOString(),target:plan.target,projectId:plan.projectId,kind:plan.kind,files};
   archived+=await persist(codec,path.join(dir,'checkpoint'),JSON.stringify(entry));
   await load(state,codec,id);
  }
  let changed=0;
  for(const item of files){
   if(remote){
    if(item.after){
     const data=plan.recovery?await readOriginal(state,codec,plan.recovery,item.after):await localBody(plan.root!,item.name);
     if(digest(data)!==item.after)throw different();
     await remote.write(item.name,data,item.before);
    }else if(plan.kind==='rollback'&&item.before)await remote.remove(item.name,item.before);
    else throw different();
   }else if(plan.kind==='clean'){
    await cleanBody(state,item);
    await unlink(cleanPath(state,item.name));
   }else if(plan.kind==='restore'&&item.after&&plan.recovery){
    const data=await readOriginal(state,codec,plan.recovery,item.after);
    const dest=cleanPath(state,item.name);
    await mkdir(path.dirname(dest),{recursive:true});
    await writeFile(plainPath(dest),data,{flag:'wx',flush:true});
    if(item.mtime)await utimes(dest,new Date(),new Date(item.mtime));
   }else throw different();
   changed++;
  }
  return {changed,archived,checkpoint:backup?id:undefined};
 };
 return plan.target?open(plan.target,execute):execute();
}
