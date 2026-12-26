import type {RuntimeManager} from './runtime.js';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream,constants} from 'node:fs';
import {mkdir,readFile,writeFile,readdir,lstat,copyFile,rename,realpath} from 'node:fs/promises';
import path from 'node:path';
import {plainPath} from './removal-safety.js';
import {component,readBounded} from './capsule-format.js';

type Item={name:string;sha256:string;bytes:number};
type History={id:string;when:string;target:string;files:Item[];folder?:string};
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const excluded=/^(?:\..*|node_modules|\.?git|logs?|backups?|cache|sessions?|private|secrets?|runtime|coverage|tests?|localdeck-runtime\.json|wp-config\.php|config\.local\.php|auth\.json|credentials(?:\..*)?|id_(?:rsa|ed25519)|.*\.(?:sql|sql\.gz|key|pem|pfx|p12|crt|bak|sqlite3?|db|log|zip|7z|dump|env|old|tmp))$/i;
const digest=async(file:string)=>{
 const h=createHash('sha256');
 for await(const part of createReadStream(file))h.update(part);
 return h.digest('hex');
};
const privateFile=/^(?:localdeck-connection\.json|\.?env(?:\..*)?|wp-config(?:\..*)?|.*(?:secret|password|credentials?|private[-_]?key|access[-_]?token).*|.*\.(?:localdeck|tar|gz|bz2|rar|sqlite-wal|sqlite-shm|jks|keystore|kdbx|ovpn|asc|ppk|p8))$/i;
const permitted=(name:string)=>component(name)&&!excluded.test(name)&&!privateFile.test(name);
export async function collectProject(root:string){
 const files:Item[]=[];let skipped=0,total=0,nodes=0;
 const source=await realpath(plainPath(root));
 if(source===path.parse(source).root||(await lstat(root)).isSymbolicLink())throw Error('Invalid project root.');
 async function visit(dir:string,relative:string,depth:number){
  if(depth>32)throw Error('Project nesting limit reached.');
  for(const entry of await readdir(dir,{withFileTypes:true})){
   if(++nodes>25000)throw Error('Project limit: 25,000 entries.');
   if(!permitted(entry.name)||entry.isSymbolicLink()){skipped++;continue}
   const file=path.join(dir,entry.name),name=relative+entry.name;
   const stat=await lstat(file);
   if(stat.isSymbolicLink()||!(await realpath(file)).startsWith(source+path.sep))throw Error('Invalid path in project.');
   if(stat.isDirectory()){await visit(file,name+'/',depth+1);continue}
   if(!stat.isFile()||stat.nlink!==1){skipped++;continue}
   total+=stat.size;
   if(total>2*1024**3)throw Error('Project size limit: 2 GB.');
   files.push({name,bytes:stat.size,sha256:await digest(file)});
  }
 }
 await visit(source,'',0);
 files.sort((a,b)=>a.name.localeCompare(b.name,'en'));
 return {source,files,skipped,total};
}
export function compareFiles(local:Item[],prior:Item[]){
 const previous=new Map(prior.map(i=>[i.name,i.sha256]));
 const changes=local.filter(i=>i.sha256!==previous.get(i.name)).map(i=>({...i,kind:previous.has(i.name)?'replace':'new'}));
 const localNames=new Set(local.map(i=>i.name));
 return {changes,untouched:prior.filter(i=>!localNames.has(i.name)).map(i=>i.name),bytes:changes.reduce((n,f)=>n+f.bytes,0)};
}
async function safeDir(base:string,...names:string[]){
 let current=await realpath(plainPath(base));
 for(const part of names){
  if(!component(part)||!/^[a-z0-9][a-z0-9_.-]*$/i.test(part))throw Error('Invalid directory.');
  current=path.join(current,part);
  await mkdir(current,{recursive:true});
  if((await lstat(current)).isSymbolicLink()||await realpath(current)!==current)throw Error('Invalid staging path.');
 }
 return current;
}
async function history(dir:string,target:string):Promise<History[]>{
 const file=path.join(dir,'history.json');
 let text:string;
 try{const info=await lstat(file);if(info.isSymbolicLink()||!info.isFile()||info.size>64*1024**2)throw Error('Invalid history.');text=await readFile(file,'utf8')}
 catch(err){if((err as NodeJS.ErrnoException).code==='ENOENT')return [];throw err}
 const entries=JSON.parse(text) as History[];
 if(!Array.isArray(entries)||entries.some(e=>e.target!==target||!/^[a-f0-9-]{36}$/.test(e.id)||!Array.isArray(e.files)||
   (e.folder!==undefined&&!/^(?:www|public_html|httpdocs|repository|domains\/[a-z0-9.-]+\/public_html)$/.test(e.folder))||
   (e.folder&&!e.folder.split('/').every(component))||
   e.files.some((f:Item)=>typeof f.name!=='string'||!f.name.split('/').every(component)||!Number.isSafeInteger(f.bytes)||f.bytes<0||!/^[a-f0-9]{64}$/.test(f.sha256))))throw Error('Invalid delivery history.');
 return entries;
}
// Every checkpoint is a delta. Resolve each file to the checkpoint that wrote
// its current bytes, including files untouched for several revisions.
function baseline(dir:string,entries:History[]){
 let current=new Map<string,Item&{file:string}>();
 for(const entry of [...entries].reverse()){
  const next=new Map<string,Item&{file:string}>();
  for(const item of entry.files){
   const last=current.get(item.name);
   const file=last?.sha256===item.sha256?last.file:path.join(dir,entry.id,entry.folder||'',item.name);
   next.set(item.name,{...item,file});
  }
  current=next;
 }
 return current;
}
async function verifyBaseline(dir:string,entries:History[]){
 for(const {file,sha256,bytes} of baseline(dir,entries).values()){
  const stat=await lstat(plainPath(file));
  if(!stat.isFile()||stat.nlink!==1||stat.size!==bytes||await digest(file)!==sha256)
   throw Error('Terugkeerpunt gewijzigd / Checkpoint changed. Rollback stopped.');
 }
}
const sensitive=/(?:pass(?:word|wd|phrase)?\b|pwd\b|secret|(?:api|access|client)[_-]?key|token|authorization|basic\s+|bearer\s+|cookie|private key|database_url|mysql:|db[_-]?(?:user|pass)|\w+:\/\/[^\s/]+@|[\w.+-]+@[\w.-]+\.[a-z]+|[a-z0-9+/_=-]{32,})/i;
async function textLines(item:Item&{file:string}){
 if(item.bytes>16*1024||!item.name.split('/').every(permitted)||!/\.(?:html?|css|js|ts|jsx|tsx|php|md|txt)$/i.test(item.name)||/(?:config|settings|auth|login|admin|database|user|client|account|custom(er)?s?)\b/i.test(item.name))return;
 const body=await readBounded(item.file,16*1024);
 if(createHash('sha256').update(body).digest('hex')!==item.sha256)throw Error('Vergelijk opnieuw / Compare again');
 const text=body.toString('utf8');
 if(sensitive.test(text)||/[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069\ufffd]/.test(text))return;
 const lines=text.split(/\r?\n/);
 if(lines.some(line=>line.length>240))return;
 return lines;
}
async function previews(dir:string,entries:History[],source:string,changes:Item[]){
 const previous=baseline(dir,entries),results=[];
 for(const item of changes.slice(0,40)){
  if(results.length>=8)break;
  const before=previous.get(item.name);
  if(!before)continue;
  const a=await textLines(before),b=await textLines({...item,file:path.join(source,item.name)});
  if(!a||!b)continue;
  let start=0,end=0;
  while(start<a.length&&a[start]===b[start])start++;
  while(end<Math.min(a.length,b.length)-start&&a.at(-1-end)===b.at(-1-end))end++;
  const removed=a.slice(start,a.length-end),added=b.slice(start,b.length-end);
  if(removed.length||added.length)results.push({name:item.name,line:start+1,removed:removed.slice(0,10),added:added.slice(0,10),limited:removed.length>10||added.length>10});
 }
 return results;
}
const profiles={
 SFTP:{folder:'www',nl:'Publieke webmap voor overdracht via SSH. Controleer het pad van de hostingaccount.',en:'Public SSH transfer directory. Check the hosting account path.'},
 FTPS:{folder:'public_html',nl:'Publieke webmap voor FTP met TLS. Controleer het TLS-certificaat bij overdracht.',en:'Public FTP over TLS directory. Check the TLS certificate before transferring.'},
 Plesk:{folder:'httpdocs',nl:'Alleen de documentroot. Controleer PHP en de documentroot in Plesk.',en:'Document root only. Verify PHP and the document root in Plesk.'},
 DirectAdmin:{folder:'public_html',nl:'Domeinmap met public_html. Controleer de echte domeinnaam en de PHP-selector.',en:'Per-domain public_html. Verify the actual domain and PHP selector.'},
 GitHub:{folder:'repository',nl:'Projectbron zonder verborgen bestanden, Git-geschiedenis of workflows. Geen commit of push.',en:'Project source without hidden files, Git history or workflows. No commit or push.'}
};
const locks=new Set<string>();
export async function delivery(runtime:RuntimeManager,request:Record<string,unknown>){
 const state=runtime.snapshot(),project=state.projects.find(p=>p.id===request.projectId);
 if(!project || state.settings.privacyMode)throw Error('Selecteer een project en controleer de privacymodus.');
 const target=String(request.target) as keyof typeof profiles;
 if(!Object.hasOwn(profiles,target))throw Error('Unknown deployment profile.');
 const profile=profiles[target],github=target==='GitHub';
 const domain=/^[a-z0-9][a-z0-9.-]{0,180}[a-z0-9]$/i.test(project.domain||'')&&component(project.domain)?project.domain:'example.localhost';
 const folder=target==='DirectAdmin'?'domains/'+domain+'/public_html':profile.folder;
 const en=state.settings.language==='en';
 const key=hash(project.id+':'+target);
 if(locks.has(key))throw Error('Deze actie is nog bezig.');
 locks.add(key);
 try{
  const dir=await safeDir(state.settings.dataDirectory,'delivery',key);
  const old=await history(dir,target);
  const record=async (next:History[])=>{
   const tmp=path.join(dir,randomUUID()+'.json');
   const serialized=JSON.stringify(next);
   if(Buffer.byteLength(serialized)>64*1024**2)throw Error('Limiet lokale geschiedenis / Local history limit.');
   await writeFile(tmp,serialized,{flag:'wx'});
   await rename(tmp,path.join(dir,'history.json'));
  };
  if(request.action==='open'){
   if(!old.length)throw Error('Geen lokale proefversie.');
   const {shell}=await import('electron');
   const location=plainPath(path.join(dir,old[0].id,old[0].folder||''));
   if(!(await lstat(location)).isDirectory())throw Error('Map ontbreekt / Missing rehearsal directory.');
   const result=await shell.openPath(location);
   if(result)throw Error(result);return {ok:true};
  }
  if(request.action==='database'){
   const db=state.databases.find(d=>d.name===project.profile?.databaseName);
   if(!db||state.settings.simulationMode||!state.services.some(s=>s.id==='mysql'&&s.status==='running'))throw Error('Koppel de database en start MySQL.');
   runtime.backupDatabase(db.id);
   return {ok:true};
  }
  if(typeof request.action!=='string'||!['plan','stage','rollback'].includes(request.action))throw Error('Local rehearsal only.');
  const site=plainPath(project.path),source=github?site:plainPath(project.documentRoot||site);
  const relative=path.relative(site,source);
  if(path.isAbsolute(relative)||relative.split(path.sep)[0]==='..')throw Error('Documentroot buiten project / Document root outside project.');
  const local=await collectProject(source);
  const token=hash(JSON.stringify([key,folder,source,hash(JSON.stringify(old)),local.files]));
  if(request.action==='rollback'){
   if(old.length<2||old[0].id!==request.previous||old[1].id!==request.confirm||request.token!==token)
    throw Error('Vergelijk opnieuw en bevestig het terugkeerpunt / Review and confirm the checkpoint.');
   await verifyBaseline(dir,old.slice(1));
   // Preserve the displaced baseline and every reference to earlier deltas.
   await writeFile(path.join(dir,'before-rollback-'+randomUUID()+'.json'),JSON.stringify(old),{flag:'wx'});
   await record(old.slice(1));return {ok:true};
  }
  const result=compareFiles(local.files,old[0]?.files||[]);
  const blocked=github&&local.files.some(f=>f.bytes>=100*1024**2);
  const checks=github?[
   {ok:!blocked,label:en?'Local policy: each file below 100 MiB':'Lokale regel: elk bestand kleiner dan 100 MiB'},
   {ok:local.files.some(f=>/^readme(?:\.md)?$/i.test(f.name)),label:'README'},
   {ok:!local.files.some(f=>f.name.startsWith('vendor/')),label:en?'No vendor directory':'Geen vendor-map'}
  ]:[
   {ok:local.files.some(f=>/^index\.(php|html?)$/i.test(f.name)),label:en?'Entry file in public root':'Startbestand in publieke map'},
   {ok:!local.files.some(f=>/^(?:artisan|composer\.json|package\.json)$/i.test(f.name)),label:en?'Public files only: check framework root':'Alleen publieke bestanden: controleer frameworkmap'},
   {ok:target==='DirectAdmin'?!/\.(?:test|localhost)$/i.test(domain):!!state.phpVersions?.some(p=>p.installed&&p.version===project.phpVersion),label:target==='DirectAdmin'?(en?'Check local domain placeholder':'Controleer lokaal voorbeelddomein'):'PHP '+(project.phpVersion||'—')}
  ];
  if(request.action==='plan')return {...result,folder,source:relative||'.',summary:en?profile.en:profile.nl,checks,blocked,
    diffs:await previews(dir,old,local.source,result.changes),count:local.files.length,skipped:local.skipped,total:local.total,token,
    previous:old[0]?.id,when:old[0]?.when,rollback:old[1]?.id,rollbackWhen:old[1]?.when};
  if(blocked)throw Error('Bestand te groot / File too large.');
  if(request.token!==token||!result.changes.length)throw Error('Het project is gewijzigd of al gelijk. Vergelijk opnieuw.');
  // Each checkpoint contains only its changes. Never copy or replace a live server tree.
  const id=randomUUID(),destination=await safeDir(dir,id,...folder.split('/'));
  for(const item of result.changes){
   const src=path.join(local.source,item.name),dest=path.join(destination,item.name);
   if(!(await realpath(plainPath(src))).startsWith(local.source+path.sep)||(await lstat(src)).nlink!==1)throw Error('Bronpad gewijzigd.');
   await mkdir(plainPath(path.dirname(dest)),{recursive:true});
   await copyFile(src,plainPath(dest),constants.COPYFILE_EXCL);
   if(await digest(dest)!==item.sha256)throw Error('Project is tijdens kopiëren gewijzigd.');
  }
  await record([{id,files:local.files,when:new Date().toISOString(),target,folder},...old]);
  return {ok:true};
 }finally{locks.delete(key)}
}
