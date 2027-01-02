import {closeSync,constants,existsSync,fstatSync,fsyncSync,ftruncateSync,futimesSync,lstatSync,openSync,readSync,writeFileSync,writeSync,type BigIntStats} from 'node:fs';
import {lookup} from 'node:dns/promises';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import type {AppState} from './types.js';
import {requiresHostsEntry,validProjectDomain} from './project-domain.js';
import {plainPath} from './removal-safety.js';
import {readCheckedFile} from './safe-fs.js';

type SiteState=Pick<AppState,'settings'|'projects'>;
type FileIdentity=Pick<BigIntStats,'dev'|'ino'>;
export interface SiteHostsSnapshot extends FileIdentity {original:Buffer;expected:Buffer}
const limit=4*1024*1024;
const changed=()=>Error('Windows-hostsbestand gewijzigd. Controleer het bestand en probeer opnieuw.');
const sameFile=(a:FileIdentity,b:FileIdentity)=>a.dev===b.dev&&a.ino===b.ino;
const loopback=(ip:string)=>ip==='127.0.0.1'||ip==='::1';

function hostEntries(text:string){
 const entries=new Map<string,boolean>();
 for(const line of text.split(/\r?\n/)){
  const [ip,...names]=line.split('#')[0].trim().toLowerCase().split(/\s+/);
  for(const name of names)entries.set(name,entries.get(name)!==false&&loopback(ip));
 }
 return entries;
}

// An assigned legacy alias can be managed separately. Never register a new
// alias here or use an absent alias as a reason to block the primary site.
function siteDomains(state:SiteState,entries:Map<string,boolean>,projectId?:string){
 const projects=state.projects.filter(p=>projectId===undefined||p.id===projectId);
 const domains=new Set(projects.map(p=>p.domain.toLowerCase()));
 for(const project of projects)for(const {domain} of project.localAliases??[]){
  if(validProjectDomain(domain)&&domain.toLowerCase().endsWith('.local')&&entries.has(domain.toLowerCase()))
   domains.add(domain.toLowerCase());
 }
 return [...domains];
}

// Only our own block is managed. Latin-1 is used as a lossless byte mapping,
// not as an assumption about the encoding of other Windows hosts entries.
export function planLocalHosts(text:string,domains:string[],hostsMode:boolean){
 const issue=()=>Error('Controleer het LocalDeck-blok in het Windows-hostsbestand.');
 const block=/^# LocalDeck BEGIN[ \t]*\r?\n[\s\S]*?^# LocalDeck END[ \t]*(?=\r?$)/gm;
 const found=text.match(block)??[];
 if(text.includes('\0')||text.length>limit||found.length>1||(text.match(/^# LocalDeck (?:BEGIN|END)\b/gm)??[]).length!==2*found.length)throw issue();
 if(found[0])for(const entry of found[0].split(/\r?\n/).slice(1,-1)){
  const [addr,name,more]=entry.trim().split(/\s+/);
  if(!['127.0.0.1','::1'].includes(addr)||!validProjectDomain(name)||more)throw issue();
 }
 const external=hostEntries(text.replace(block,''));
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
 return editHosts(file,original=>Buffer.from(planLocalHosts(original.toString('latin1'),domains,hostsMode),'latin1'));
}

function editHosts(file:string,plan:(original:Buffer,info:BigIntStats)=>Buffer,notify=false){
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
    !sameFile(open,named)||open.size>limit)throw changed();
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
  const next=plan(original,verify());
  if(notify){
   if(!writable)return false;
   const stat=verify();
   // A previous write may have signalled Dnscache while its file handle was
   // still busy. Trigger another notification without replacing or rewriting it.
   const mtime=Date.now();
   futimesSync(fd,Number(stat.atimeNs)/1e9,(mtime===Number(stat.mtimeMs)?mtime+1:mtime)/1000);
   return true;
  }
  if(original.equals(next))return true;
  if(next.length>limit)throw changed();
  if(!writable)return false;
  const backup=file+'.localdeck.bak';
  try{writeFileSync(backup,original,{flag:'wx'})}
  catch(err){if((err as NodeJS.ErrnoException).code!=='EEXIST')throw err}
  let written=0;
  const write=(buf:Buffer)=>{
   verify();
   for(let offset=0;offset<buf.length;){
    const n=writeSync(fd,buf,offset,buf.length-offset,offset);
    if(!n)throw changed();
    offset+=n;
    written=offset;
   }
   ftruncateSync(fd,buf.length);
   fsyncSync(fd);
   if(!buf.equals(read()))throw changed();
  };
  if(!original.equals(read()))throw changed();
  try{write(next)}catch(err){
   // A concurrent edit can also fail verification. Recover a partial write
   // only if the bytes still match exactly what this descriptor wrote.
   const partial=Buffer.concat([next.subarray(0,written),original.subarray(written)]);
   const current=read();
   if(written&&(current.equals(partial)||written===next.length&&current.equals(next)))write(original);
   throw err;
  }
  return true;
 }finally{closeSync(fd)}
}

type Resolver=(name:string)=>Promise<readonly {address:string}[]>;
const windowsLookup:Resolver=name=>lookup(name,{all:true,verbatim:true});
const skip=(state:SiteState)=>state.settings.simulationMode||existsSync(path.join(state.settings.dataDirectory,'..','localdeck-test.json'));

// Use the OS resolver, not dns.resolve(), which would bypass the hosts file.
// Bound both concurrency and the time a stalled resolver can hold up the UI.
async function unresolved(names:string[],resolve:Resolver){
 const remaining=new Set(names);
 let index=0,stopped=false,timer:ReturnType<typeof setTimeout>|undefined;
 const worker=async()=>{
  while(!stopped&&index<names.length){
   const name=names[index++];
   try{
    const addresses=await resolve(name);
    if(addresses.length&&addresses.every(a=>loopback(a.address)))remaining.delete(name);
   }catch{/* Retry transient Windows resolver failures below. */}
  }
 };
 try{
  await Promise.race([
   Promise.all(Array.from({length:Math.min(names.length,8)},worker)),
   new Promise<void>(done=>{timer=setTimeout(done,1500)})
  ]);
 }finally{stopped=true;clearTimeout(timer)}
 return [...remaining];
}

// Tests inject a private fixture path and a fake resolver. No IPC caller can
// supply the filename, resolver, expected contents or a rollback snapshot.
export function siteHostsManager(file:string,resolve:Resolver,wait:(ms:number)=>Promise<void>=delay){
 const capture=()=>{
  const info=lstatSync(plainPath(file),{bigint:true});
  const original=readCheckedFile(file,limit,info);
  return {dev:info.dev,ino:info.ino,original};
 };
 const notify=(target:FileIdentity,bytes:Buffer)=>{
  editHosts(file,(current,info)=>{
   if(!sameFile(info,target)||!current.equals(bytes))throw changed();
   return current;
  },true);
 };
 function readSiteHostsSnapshot(state:SiteState):SiteHostsSnapshot|undefined{
  if(skip(state))return;
  const snapshot=capture(),text=snapshot.original.toString('latin1');
  const desired=planLocalHosts(text,siteDomains(state,hostEntries(text)),state.settings.dnsMode==='hosts');
  return {...snapshot,expected:Buffer.from(desired,'latin1')};
 }
 async function restoreSiteHostsSnapshot(snapshot:SiteHostsSnapshot|undefined){
  if(!snapshot||snapshot.original.equals(snapshot.expected))return;
  let restored=false;
  const ok=editHosts(file,(current,info)=>{
   if(!sameFile(info,snapshot))throw changed();
   if(current.equals(snapshot.original))return current;
   // Never replay a stale backup over a manual edit or a second registration.
   if(!current.equals(snapshot.expected))throw changed();
   restored=true;
   return snapshot.original;
  });
  if(!ok)throw Error('Windows kan de lokale domeinen niet terugzetten. Controleer het hostsbestand.');
  if(restored)notify(snapshot,snapshot.original);
 }
 async function ensureSiteDns(state:SiteState,projectId?:string){
  if(skip(state))return;
  const projects=state.projects.filter(p=>projectId===undefined||p.id===projectId);
  const hostsMode=state.settings.dnsMode==='hosts';
  if(!projects.some(p=>requiresHostsEntry(p.domain,hostsMode)||p.localAliases?.length))return;
  const source=capture(),entries=hostEntries(source.original.toString('latin1'));
  const names=siteDomains(state,entries,projectId).filter(name=>requiresHostsEntry(name,hostsMode));
  if(!names.length)return;
  for(const name of names)if(!validProjectDomain(name)||entries.get(name)!==true)
   throw Error('Controleer de lokale vermelding in het Windows-hostsbestand: '+name);
  let missing:string[]=[];
  // The writer is closed before the first lookup. Give Windows a chance to
  // finish its normal reload before touching only the last-write timestamp.
  for(const ms of [0,150,300,700]){
   if(ms===300)notify(source,source.original);
   if(ms)await wait(ms);
   missing=await unresolved(names,resolve);
   if(!missing.length)return;
  }
  throw Error('Windows kan deze lokale domeinen nog niet op deze computer vinden: '+missing.join(', ')+'.');
 }
 async function syncSiteHosts(state:SiteState,protectedWrite:()=>Promise<unknown>){
  const snapshot=readSiteHostsSnapshot(state);
  if(!snapshot)return;
  try{
   if(!snapshot.original.equals(snapshot.expected)){
    const written=editHosts(file,(current,info)=>{
     if(!sameFile(info,snapshot)||!current.equals(snapshot.original))throw changed();
     return snapshot.expected;
    });
    if(!written)await protectedWrite();
   }
   await ensureSiteDns(state);
  }catch(error){
   await restoreSiteHostsSnapshot(snapshot);
   throw error;
  }
 }
 return {readSiteHostsSnapshot,restoreSiteHostsSnapshot,ensureSiteDns,syncSiteHosts};
}

export const {readSiteHostsSnapshot,restoreSiteHostsSnapshot,ensureSiteDns,syncSiteHosts}=siteHostsManager(
 path.join(process.env.SystemRoot||'C:\\Windows','System32','drivers','etc','hosts'),windowsLookup
);
