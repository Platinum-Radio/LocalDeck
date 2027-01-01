import {closeSync,existsSync,fstatSync,fsyncSync,ftruncateSync,lstatSync,openSync,readFileSync,writeFileSync,writeSync} from 'node:fs';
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
 const item=lstatSync(plainPath(file));
 const changed=()=>Error('Windows-hostsbestand gewijzigd. Controleer het bestand en probeer opnieuw.');
 if(!item.isFile()||item.size>4194304||item.nlink!==1)throw changed();
 const original=readFileSync(file);
 const next=Buffer.from(planLocalHosts(original.toString('latin1'),domains,hostsMode),'latin1');
 if(original.equals(next))return true;
 let fd:number;
 try{fd=openSync(file,'r+')}catch(err){
  if(['EACCES','EPERM'].includes((err as NodeJS.ErrnoException).code||''))return false;
  throw err;
 }
 try{
  const open=fstatSync(fd);
  if(open.dev!==item.dev||open.ino!==item.ino||open.nlink!==1||!original.equals(readFileSync(fd)))throw changed();
  const backup=file+'.localdeck.bak';
  if(!existsSync(backup))writeFileSync(backup,original,{flag:'wx'});
  const write=(buf:Buffer)=>{
   if(writeSync(fd,buf,0,buf.length,0)!==buf.length)throw changed();
   ftruncateSync(fd,buf.length);
   fsyncSync(fd);
   if(!buf.equals(readFileSync(file)))throw changed();
  };
  if(!original.equals(readFileSync(file)))throw changed();
  try{write(next)}catch(err){write(original);throw err}
  return true;
 }finally{closeSync(fd)}
}

export async function syncSiteHosts(state:Pick<AppState,'settings'|'projects'>,protectedWrite:()=>Promise<unknown>){
 if(state.settings.simulationMode||existsSync(path.join(state.settings.dataDirectory,'..','localdeck-test.json')))return;
 const file=path.join(process.env.SystemRoot||'C:\\Windows','System32','drivers','etc','hosts');
 if(!syncManagedFile(file,state.projects.map(p=>p.domain),state.settings.dnsMode==='hosts'))await protectedWrite();
}
