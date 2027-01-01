import {createHash,randomUUID} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,renameSync,rmSync,rmdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import type {RuntimeManager} from './runtime.js';
import type {AppState,Project} from './types.js';
import {plainPath,projectDatabases,siteTargets,treeIdentity,privateSitesRoot} from './removal-safety.js';
import {readBounded} from './capsule-format.js';
import {projectDomainConflict,validProjectDomain} from './project-domain.js';

type Saved=Parameters<RuntimeManager['commitRecycle']>[0];
type Record20=Saved & {
 id:string;created:string;identity:string;
 folders:{key:string;identity:string}[];
 database?:{name:string;id:string};
};
const idPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const sha=(text:string)=>createHash('sha256').update(text).digest('hex');
const eq=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
const same=(a:string,b:string)=>eq(path.resolve(a),path.resolve(b));
const identity=(dir:string)=>treeIdentity(dir,false).slice(1).join(':');
const choices=[7,14,30,60,90,0];
const stop=(detail:string):never=>{throw Error(detail)};
function checkRecyclable(project?:Project){
 if(project?.installedApps?.some(app=>app.kind==='nextcloud'||app.nextcloud))
  stop('De prullenbak kan de gekoppelde Nextcloud-opslag in Docker niet bewaren. / The recycle bin cannot preserve linked Nextcloud storage in Docker.');
}
const readDir=(dir:string)=>existsSync(plainPath(dir))?readdirSync(dir):[];
const root=(state:AppState)=>plainPath(path.join(state.settings.dataDirectory,'recycle-bin'));
function retention(bin:string){
 const file=plainPath(path.join(bin,'retention.txt'));
 const value=existsSync(file)?Number(readFileSync(file,'utf8')):30;
 return choices.includes(value)?value:30;
}
function entryPath(bin:string,id:string){
 if(typeof id!=='string'||!idPattern.test(id))stop('Ongeldige prullenbak-ID.');
 return plainPath(path.join(bin,id));
}

// Only these locations can be restored. In particular a path in an edited
// recycle record must never become an arbitrary move destination.
function targets(state:AppState,p:Project){
 const {dataDirectory:runtime,projectsDirectory:sites}=state.settings;
 const dataRoot=privateSitesRoot(runtime,sites,state.settings.folderMode);
 if(!same(path.dirname(p.path),sites)||p.parentProjectId||p.path.includes('"'))
  stop('De prullenbak ondersteunt alleen zelfstandige websites direct in de beheerde websitemap.');
 const out:Record<string,string>={
  website:p.path,ssl:path.join(runtime,'certs','projects',p.id),workbench:path.join(runtime,'workbench',sha(p.id).slice(0,24)),
  debug:path.join(runtime,'xdebug',p.id),dev:path.join(runtime,'dev-pages',p.id)
 };
 for(const name of ['SFTP','FTPS','Plesk','DirectAdmin','GitHub'])out[name]=path.join(runtime,'delivery',sha(p.id+':'+name));
 if(p.siteDataDirectory)out.private=path.join(dataRoot,p.siteDataDirectory);
 return out;
}

function readEntry(bin:string,id:string){
 const dir=entryPath(bin,id),names=readDir(dir);
 const file=names.find(n=>/^record-[a-f0-9]{64}\.json$/.test(n));
 if(!file)throw Error('Onderbroken verplaatsing. Controleer '+dir);
 const json=readFileSync(plainPath(path.join(dir,file)),'utf8');
 if(file!=='record-'+sha(json)+'.json')stop('Het prullenbakrecord is gewijzigd: '+dir);
 const item:Record20=JSON.parse(json);
 const namesAllowed=[file,...item.folders.map(f=>f.key),...(item.database?['database.sql']:[])];
 if(item.id!==id||item.identity!==identity(dir)||names.length!==namesAllowed.length||names.some(n=>!namesAllowed.includes(n))||
   !item.folders.some(f=>f.key==='website')||item.folders.some(f=>!/^(website|private|ssl|workbench|debug|dev|SFTP|FTPS|Plesk|GitHub|DirectAdmin)$/.test(f.key)||identity(path.join(dir,f.key))!==f.identity))
  stop('De inhoud van de prullenbak is gewijzigd. Controleer '+dir);
 if(item.database&&!lstatSync(plainPath(path.join(dir,'database.sql'))).isFile())stop('Ongeldige databasekopie.');
 return {dir,file,item};
}

function measure(dir:string){
 const dirs=[dir],fingerprint=createHash('sha256');
 let bytes=0;
 while(dirs.length){
  const current=dirs.pop()!;
  for(const entry of readdirSync(current,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
   const file=path.join(current,entry.name),stat=lstatSync(file);
   if(stat.isSymbolicLink()||(!stat.isDirectory()&&!stat.isFile()))stop('De prullenbak bevat een koppeling: '+file);
   if(stat.isDirectory())dirs.push(file);
   else bytes+=stat.size;
   fingerprint.update(JSON.stringify([file,stat.ino,stat.size,stat.mtimeMs]));
  }
 }
 return {bytes,signature:fingerprint.digest('hex')};
}

function moveFiles(pairs:string[][],commit:()=>void,runtime:RuntimeManager){
 const done:string[][]=[];
 try{
  for(const [from,to] of pairs){
   if(existsSync(plainPath(to)))stop('De doelmap is niet leeg: '+to);
   mkdirSync(plainPath(path.dirname(to)),{recursive:true});
   renameSync(plainPath(from),to);
   done.push([from,to]);
  }
  commit();
 }catch(error){
  for(const [from,to] of done.reverse()){
   if(existsSync(plainPath(from)))stop('Niet alle bestanden konden terug: controleer '+to);
   renameSync(plainPath(to),from);
  }
  try{runtime.refreshProjectConfiguration()}catch{/* Keep the original error. */}
  throw error;
 }
}

function move(runtime:RuntimeManager,state:AppState,request:any){
 const bin=root(state),id=randomUUID(),dir=entryPath(bin,id);
 const {project:p,projects,branches,databaseNames,sharedDatabases}=runtime.projectRemovalPlan(request.id);
 projects.forEach(checkRecyclable);
 if(sharedDatabases.length||projects.length!==1||branches.length)stop('Controleer eerst gekoppelde branches en gedeelde databases.');
 const workers=state.workers.filter(w=>w.projectId===p.id);
 if(workers.some(w=>w.status==='running'||w.status==='starting'))stop('Stop eerst de actieve achtergrondtaken.');
 const locations=targets(state,p);
 const folders=Object.entries(locations).filter(([,target])=>existsSync(plainPath(target)))
  .map(([key,target])=>({key,identity:identity(target)}));
 if(!folders.some(f=>f.key==='website'))stop('De map ontbreekt. Controleer de website opnieuw.');
 const database=databaseNames.length?runtime.recycleDatabases().find(d=>eq(d.name,databaseNames[0])):undefined;
 if(request.signature!==runtime.projectRemovalPreview(p.id).signature)stop('Het verwijderoverzicht is gewijzigd. Controleer de website opnieuw.');
 mkdirSync(bin,{recursive:true});mkdirSync(dir);
 const item:Record20={id,identity:identity(dir),created:new Date().toISOString(),project:p,folders,
  workers:workers.map(w=>({...w,pid:undefined,status:'stopped'})),tasks:state.tasks.filter(t=>t.projectId===p.id),
  mail:state.mailAddresses.filter(m=>m.projectId===p.id),profiles:state.startProfiles.filter(s=>s.projectIds.includes(p.id)).map(s=>s.id),
  database:database?{name:database.name,id:database.id}:undefined};
 const json=JSON.stringify(item),record=path.join(dir,'record-'+sha(json)+'.json'),dump=path.join(dir,'database.sql');
 try{
  writeFileSync(record,json,{flag:'wx',flush:true});
  if(database){
   runtime.exportDatabase(database.id,plainPath(dump));
   if(!lstatSync(dump).size)stop('Geen bruikbare databasekopie ontvangen.');
  }
  if(request.signature!==runtime.projectRemovalPreview(p.id).signature)stop('De website is gewijzigd. Controleer de gegevens opnieuw.');
  moveFiles(folders.map(f=>[locations[f.key],path.join(dir,f.key)]),()=>runtime.commitRecycle(item,false),runtime);
 }catch(error){
  // If rollback failed, leave the record and files intact for manual recovery.
  if(identity(dir)===item.identity&&!folders.some(f=>existsSync(path.join(dir,f.key)))){
   for(const file of [record,dump])if(existsSync(file))rmSync(plainPath(file));
   rmdirSync(dir);
  }
  throw error;
 }
 return {id};
}

function restore(runtime:RuntimeManager,state:AppState,id:string){
 const {dir,file,item}=readEntry(root(state),id),p=item.project;
 if(!validProjectDomain(p.domain)||state.projects.some(other=>other.id===p.id)||projectDomainConflict(p,state.projects))
  stop('Het domein is ongeldig of de website bestaat al.');
 const linked={...state,projects:[...state.projects,p]},ids=new Set([p.id]);
 const {dataDirectory:runtimeDir,projectsDirectory:sites}=state.settings;
 siteTargets(linked,[p],ids,runtimeDir,sites,sites,state.settings.folderMode);
 const {sharedDatabases,databaseNames}=projectDatabases(linked,[p],ids);
 if(sharedDatabases.length)stop('De database is aan een andere website gekoppeld.');
 const locations=targets(state,p);
 for(const target of Object.values(locations))if(existsSync(plainPath(target)))stop('Bestaande map wordt niet overschreven: '+target);
 if(item.mail.some(saved=>state.mailAddresses.some(m=>eq(m.address,saved.address))))stop('Een e-mailadres is inmiddels in gebruik.');
 if(p.profile?.isolated){
  const used=state.projects.flatMap(q=>[q.profile?.httpPort,q.profile?.httpsPort]).concat(state.services.map(s=>s.port));
  if([p.profile.httpPort,p.profile.httpsPort].some(port=>port&&used.includes(port)))stop('De geïsoleerde poort is inmiddels in gebruik.');
 }
 if(databaseNames.length){
  const live=runtime.recycleDatabases().find(d=>eq(d.name,databaseNames[0]));
  if(live?.id!==item.database?.id)stop('De gekoppelde database ontbreekt of is vervangen. Controleer MySQL en de kopie in '+dir);
 }
 treeIdentity(dir);
 const pairs=item.folders.map(f=>[path.join(dir,f.key),locations[f.key]]);
 // The live schema is never overwritten. Preserve the SQL copy as a regular
 // backup so any differences can still be recovered after restoring the site.
 if(item.database){
  if(!databaseNames.length||!eq(item.database.name,databaseNames[0]))stop('Onbekende databasekopie.');
  const stamp=new Date().toISOString().replace(/[:.]/g,'-');
  pairs.push([path.join(dir,'database.sql'),path.join(runtimeDir,'backups',databaseNames[0]+'-'+stamp+'.sql')]);
 }
 moveFiles(pairs,()=>runtime.commitRecycle(item,true),runtime);
 rmSync(plainPath(path.join(dir,file)));
 rmdirSync(dir);
 if(item.database)runtime.refreshBackups();
 return {projectId:p.id};
}

async function scan(state:AppState,archived:Project[]){
 const sites=plainPath(state.settings.projectsDirectory);
 const known=[...state.projects,...archived],used=new Set<string>();
 for(const project of known){
  const profile=project.profile;
  for(const name of [profile?.databaseName,profile?.env?.DB_DATABASE,...(project.linkedDatabases??[]).map(link=>link.name)])if(name)used.add(name.toLowerCase());
  if(profile?.env?.DATABASE_URL)try{used.add(decodeURIComponent(new URL(profile.env.DATABASE_URL).pathname.slice(1)).toLowerCase())}catch{}
 }
 for(const b of state.branchEnvironments)if(b.databaseName)used.add(b.databaseName.toLowerCase());
 const databases=state.databases.filter(d=>!used.has(d.name.toLowerCase())).map(d=>d.name);
 const folders:string[]=[],matches:string[]=[],origins=new Map<string,string>();
 for(const name of readDir(sites)){
  if(name.startsWith('.'))continue;
  const dir=path.join(sites,name);
  if(!lstatSync(dir).isDirectory())continue;
  const active=state.projects.find(p=>same(p.path,dir));
  if(!active)folders.push(name);
  // Compare only explicit LocalDeck manifests, not arbitrary site content.
  try{
   const manifest=plainPath(path.join(dir,'.localdeck.yml'));
   const content=(await readBounded(manifest,256*1024)).toString('utf8');
   if(!/^kind:\s*LocalDeckProjectCapsule\s*$/m.test(content))continue;
   const fingerprint=sha(content),first=origins.get(fingerprint);
   if(first)matches.push(first+' ↔ '+name);
   origins.set(fingerprint,name);
   const domain=/^domain:\s*([a-z0-9.-]+)\s*$/im.exec(content)?.[1];
   const earlier=domain&&known.find(p=>eq(p.domain,domain)&&!same(p.path,dir));
   if(earlier)matches.push(path.basename(earlier.path)+' ↔ '+name);
  }catch{/* An unreadable manifest is not evidence of a match. */}
 }
 return {databases,folders,matches:[...new Set(matches)]};
}

async function list(state:AppState){
 const bin=root(state),days=retention(bin),problems:string[]=[],archived:Project[]=[];
 const items=readDir(bin).filter(id=>idPattern.test(id)).flatMap(id=>{
  try{
   const {dir,item}=readEntry(bin,id);
   archived.push(item.project);
   return [{id,name:item.project.name,domain:item.project.domain,created:item.created,dir,
    database:item.database?.name,due:days?Date.parse(item.created)+days*86400000:null,...measure(dir)}];
  }catch(error){problems.push((error as Error).message);return []}
 }).sort((a,b)=>b.created.localeCompare(a.created));
 return {days,items,problems,...await scan(state,archived)};
}

function purge(state:AppState,request:any){
 const bin=root(state),ids=request.ids;
 if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||request.confirmation!=='DELETE')
  stop('Bevestig het legen met DELETE.');
 const check=(id:string)=>{
  const {dir,item}=readEntry(bin,id);
  if(state.projects.some(p=>p.id===item.project.id)||request.signatures?.[id]!==measure(dir).signature)
   stop('De inhoud is gewijzigd. Vernieuw de prullenbak.');
  return dir;
 };
 ids.forEach(check);
 // Do not touch the live schema, any original source path, or older backups.
 for(const id of ids)rmSync(check(id),{recursive:true,maxRetries:3});
}

const changing=new WeakSet<RuntimeManager>();
export async function trash(runtime:RuntimeManager,request:any){
 const state=runtime.snapshot(),action=request?.action;
 if(changing.has(runtime))throw Error('De prullenbak is bezig. Probeer het opnieuw.');
 if(action==='list')return list(state);
 if(action==='retention'){
  if(!choices.includes(request.days))stop('Ongeldige bewaartermijn.');
  const bin=root(state),file=plainPath(path.join(bin,'retention.txt'));
  mkdirSync(bin,{recursive:true});
  const temp=path.join(bin,randomUUID()+'.tmp');
  writeFileSync(temp,String(request.days),{flag:'wx'});
  renameSync(temp,file);
  return list(state);
 }
 if(action==='purge'){purge(state,request);return list(state)}
 if(action!=='move'&&action!=='restore')throw Error('Onbekende prullenbakactie.');
 // Reject before stopping Apache. Recheck the live plan inside move after any await.
 if(action==='move')checkRecyclable(state.projects.find(p=>p.id===request.id));
 const running=state.services.find(s=>s.id==='apache')?.status==='running';
 if(running&&state.settings.runtimeMode==='windows-service'&&!state.settings.simulationMode)stop('Stop eerst de Windows-service Apache.');
 changing.add(runtime);
 try{
  if(running)await runtime.toggleService('apache');
  const current=runtime.snapshot();
  if(current.services.find(s=>s.id==='apache')?.status==='running')stop('Stop eerst Apache.');
  const result=action==='move'?move(runtime,current,request):restore(runtime,current,request.id);
  runtime.refreshProjectConfiguration();
  return result;
 }finally{
  try{if(running&&runtime.snapshot().services.find(s=>s.id==='apache')?.status==='stopped')await runtime.toggleService('apache')}
  finally{changing.delete(runtime)}
 }
}
