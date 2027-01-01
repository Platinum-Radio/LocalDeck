import {closeSync,constants,existsSync,fstatSync,fsyncSync,ftruncateSync,lstatSync,openSync,readSync,writeFileSync,writeSync} from 'node:fs';
import path from 'node:path';
import type {AppState} from './types.js';
import {requiresHostsEntry,validProjectDomain} from './project-domain.js';
import {plainPath} from './removal-safety.js';

// Only our own block is managed. Latin-1 is used as a lossless byte mapping,
// not as an assumption about the encoding of other Windows hosts entries.
export function planLocalHosts(text:string,domains:string[],hostsMode:boolean){
 const issue=()=>Error('Controleer het LocalDeck-blok in het Windows-hostsbestand.');
 const block=/^# LocalDeck BEGIN[ \t]*\r?\n[\s\S]*?^# LocalDeck END[ \t]*(?=\r?$)/gm;
 const found=text.match(block)??[];
 if(text.includes('\0')||text.length>4194304||found.length>1||(text.match(/^# LocalDeck (?:BEGIN|END)\b/gm)??[]).length!==2*found.length)throw issue();
 if(found[0])for(const entry of found[0].split(/\r?\n/).slice(1,-1)){
  const [addr,name,more]=entry.trim().split(/\s+/);
  if(!['127.0.0.1','::1'].includes(addr)||!validProjectDomain(name)||more)throw issue();
 }
 const external=new Map<string,boolean>();
 for(const line of text.replace(block,'').split(/\r?\n/)){
  const [ip,...names]=line.split('#')[0].trim().toLowerCase().split(/\s+/);
  for(const name of names)external.set(name,external.get(name)!==false&&['127.0.0.1','::1'].includes(ip));
 }
 const lines=['# LocalDeck BEGIN'];
 for(const domain of new Set(domains)){
  if(!validProjectDomain(domain))throw issue();
  const name=domain.toLowerCase();
  if(!requiresHostsEntry(name,hostsMode))continue;
  if(external.get(name)===false)throw Error('Controleer het Windows-adres van '+name+'. Dit verwijst niet alleen naar deze computer.');
  if(!external.has(name))lines.push('127.0.0.1 '+name,'::1 '+name);
 }
 lines.push('# LocalDeck END');
 const next=lines.join('\r\n');
 if(found.length)return text.replace(block,next);
 if(lines.length===2)return text;
 return text+(text&&!text.endsWith('\n')?'\r\n':'')+next+'\r\n';
}

// Keep the actual file and ACLs in place. If it is protected, leave the
// existing, user-confirmed Windows workflow in charge of the hosts step.
export function syncManagedFile(file:string,domains:string[],hostsMode:boolean){
 const changed=()=>Error('Windows-hostsbestand gewijzigd. Controleer het bestand en probeer opnieuw.');
 const flags=(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0);
 let fd:number,writable=true;
 try{fd=openSync(plainPath(file),constants.O_RDWR|flags)}catch(err){
  if(!['EACCES','EPERM'].includes((err as NodeJS.ErrnoException).code||''))throw err;
  fd=openSync(plainPath(file),constants.O_RDONLY|flags);
  writable=false;
 }
 try{
  // Read, update and verify one pinned descriptor. The pathname only verifies
  // that this handle still refers to the intended regular, single-link file.
  const verify=()=>{
   const open=fstatSync(fd,{bigint:true}),named=lstatSync(plainPath(file),{bigint:true});
   if(!open.isFile()||!named.isFile()||open.nlink!==1n||named.nlink!==1n||
    open.ino!==named.ino||open.dev!==named.dev||open.size>4194304n)throw changed();
   return open;
  };
  const read=()=>{
   const before=verify(),buf=Buffer.alloc(Number(before.size));
   for(let offset=0;offset<buf.length;){
    const n=readSync(fd,buf,offset,buf.length-offset,offset);
    if(!n)throw changed();
    offset+=n;
   }
   const after=verify();
   if(before.size!==after.size||before.mtimeNs!==after.mtimeNs||before.ctimeNs!==after.ctimeNs)throw changed();
   return buf;
  };
  const original=read();
  const next=Buffer.from(planLocalHosts(original.toString('latin1'),domains,hostsMode),'latin1');
  if(original.equals(next))return true;
  if(next.length>4194304)throw changed();
  if(!writable)return false;
  const backup=file+'.localdeck.bak';
  try{writeFileSync(backup,original,{flag:'wx'})}
  catch(err){if((err as NodeJS.ErrnoException).code!=='EEXIST')throw err}
  const write=(buf:Buffer)=>{
   verify();
   for(let offset=0;offset<buf.length;){
    const n=writeSync(fd,buf,offset,buf.length-offset,offset);
    if(!n)throw changed();
    offset+=n;
   }
   ftruncateSync(fd,buf.length);
   fsyncSync(fd);
   if(!buf.equals(read()))throw changed();
  };
  if(!original.equals(read()))throw changed();
  try{write(next)}catch(err){write(original);throw err}
  return true;
 }finally{closeSync(fd)}
}

export async function syncSiteHosts(state:Pick<AppState,'settings'|'projects'>,protectedWrite:()=>Promise<unknown>){
 if(state.settings.simulationMode||existsSync(path.join(state.settings.dataDirectory,'..','localdeck-test.json')))return;
 const file=path.join(process.env.SystemRoot||'C:\\Windows','System32','drivers','etc','hosts');
 if(!syncManagedFile(file,state.projects.map(p=>p.domain),state.settings.dnsMode==='hosts'))await protectedWrite();
}
