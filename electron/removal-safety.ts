import {createHash} from 'node:crypto';
import {existsSync, lstatSync, readFileSync, readdirSync, realpathSync} from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import type {AppState, Project} from './types.js';

const key=(value:string)=>path.resolve(value).toLowerCase();
const same=(a:string,b:string)=>key(a)===key(b);
const inside=(base:string,target:string)=>{
 const relative=path.relative(key(base),key(target));
 return relative!==''&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);
};
const overlaps=(a:string,b:string)=>same(a,b)||inside(a,b)||inside(b,a);
const stop=(detail:string):never=>{throw new Error('Veiligheidsstop: '+detail)};
const validId=(id:string)=>typeof id==='string'&&/^[a-z0-9][a-z0-9_-]{0,99}$/i.test(id);
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');

// Never follow a junction, even if it is in an intermediate path (e.g. data or certs).
export function plainPath(target:string){
 const resolved=path.resolve(target);
 if(!path.isAbsolute(target)||/^[/\\]{2}/.test(target))stop('Gebruik een lokaal, absoluut pad.');
 for(let file=resolved;file!==path.parse(file).root;file=path.dirname(file)){
  const stat=lstatSync(file,{throwIfNoEntry:false});
  if(stat&&(stat.isSymbolicLink()||!same(file,realpathSync.native(file))))stop('Koppeling of omleiding in '+file);
 }
 return resolved;
}

function safeDirectory(target:string){
 const resolved=plainPath(target),stat=lstatSync(resolved,{throwIfNoEntry:false});
 if(stat&&!stat.isDirectory())stop('Geen map: '+resolved);
 return resolved;
}

export function treeIdentity(target:string,scan=true){
 const dir=safeDirectory(target);
 const info=lstatSync(dir,{throwIfNoEntry:false,bigint:true});
 if(!info)return [dir,'absent'];
 const todo=scan?[dir]:[];
 while(todo.length){
  const current=todo.pop()!;
  for(const entry of readdirSync(current,{withFileTypes:true})){
   if(entry.isSymbolicLink())stop('Verwijder eerst de koppeling in '+current);
   if(entry.isDirectory())todo.push(path.join(current,entry.name));
  }
 }
 return [dir,String(info.dev),String(info.ino),String(info.birthtimeNs)];
}

// Electron uses data/ as its user profile in folder mode. A matching name alone
// never establishes ownership; require a separate explicit migration mapping.
const reserved=new Set([
 'blob_storage','cache','code cache','crashpad','dawngraphitecache','dawnwebgpucache','databases','dictionary','dictionaries',
 'extension state','extensions','file system','gpucache','gpupersistentcache','grshadercache','indexeddb','local storage',
 'local state','logs','network','partitions','persistentstate','preferences','service worker','session storage','sessions',
 'shadercache','shared dictionary','sharedstorage','storage','sync data','webstorage','pcw-taal','pcvdwiel-tests'
]);
export function privateSitesRoot(runtime:string,sites:string,folderMode:boolean){
 const expected=folderMode?path.join(path.dirname(runtime),'websites'):path.join(runtime,'www');
 if(!same(expected,sites))stop('Geen beheerde websitemap.');
 return plainPath(folderMode?path.join(path.dirname(runtime),'data'):path.join(runtime,'site-data'));
}
export function siteTargets(state:AppState,projects:Project[],ids:Set<string>,runtime:string,webRoot:string,sites:string,folderMode:boolean){
 const branches=path.join(runtime,'branches');
 const roots=[sites,webRoot,branches];
 const rootFolders=[runtime,...roots,process.env.USERPROFILE,process.env.HOME].filter((s):s is string=>!!s);
 const system=[process.env.SystemRoot,process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.ProgramData].filter((s):s is string=>!!s);
 const paths:string[]=[],dataPaths:string[]=[];
 const others=state.projects.filter(p=>!ids.has(p.id));
 const remaining=others.flatMap(p=>[p.path,p.documentRoot||p.path]);
 const check=(dir:string)=>{
  if(remaining.some(p=>overlaps(dir,p)))stop('Deze map wordt ook door een ander project gebruikt: '+dir);
  if([...paths,...dataPaths].some(p=>overlaps(dir,p)))stop('Overlappende projectmappen: '+dir);
 };
 for(const project of projects){
  if(!validId(project.id)||state.projects.filter(p=>p.id===project.id).length!==1)stop('Ongeldige of dubbele project-ID.');
  const dir=safeDirectory(project.path);
  const managed=roots.some(root=>inside(root,dir));
  if(same(dir,path.parse(dir).root)||rootFolders.some(root=>same(dir,root)||inside(dir,root))||
    system.some(root=>overlaps(dir,root))||inside(runtime,dir)&&!managed)
   stop('De projectmap is te breed om te verwijderen ('+dir+').');
  const temporary=!folderMode&&state.settings.simulationMode&&inside(realpathSync.native(tmpdir()),dir)&&inside(realpathSync.native(tmpdir()),runtime);
  if(!managed&&!temporary)stop('Externe projectmap: LocalDeck wist geen bestanden buiten de beheerde websitemap.');
  if(!existsSync(dir)&&!lstatSync(path.dirname(dir),{throwIfNoEntry:false})?.isDirectory())stop('De bovenliggende map is niet bereikbaar.');
  if(project.documentRoot&&!same(dir,project.documentRoot)&&!inside(dir,project.documentRoot))stop('Documentroot ligt buiten de projectmap.');
  if(inside(branches,dir)){
   const relative=path.relative(branches,dir).split(path.sep);
   const timeCopy=relative[0]==='time-machine'&&/^ldtest[a-f0-9]{14}$/.test(relative[1])&&project.profile?.databaseName===relative[1];
   if(relative.length!==2||(!timeCopy&&(!project.parentProjectId||relative[0]!==project.parentProjectId)))stop('Onbekende branchmap.');
  }
  check(dir);
  paths.push(dir);
  const name=project.siteDataDirectory;
  if(name===undefined)continue;
  const dataRoot=privateSitesRoot(runtime,sites,folderMode);
  if(!same(path.dirname(dir),sites)||
    typeof name!=='string'||!/^[a-z0-9][a-z0-9_.-]{0,126}[a-z0-9_-]$|^[a-z0-9]$/i.test(name)||
    name!==path.basename(dir)||reserved.has(name.toLowerCase())||/^(con|aux|nul|prn|com[0-9]|lpt[0-9])(\.|$)/i.test(name))
   stop('Ongeldige koppeling van de privégegevensmap.');
  if(others.some(p=>p.siteDataDirectory?.toLowerCase()===name.toLowerCase()))stop('De privégegevensmap wordt gedeeld met een ander project.');
  const data=safeDirectory(path.join(dataRoot,name));
  check(data);
  if(existsSync(data))dataPaths.push(data);
 }
 return {paths,dataPaths};
}

export function projectDatabases(state:AppState,projects:Project[],ids:Set<string>){
 const branches=state.branchEnvironments.filter(b=>ids.has(b.projectId)||ids.has(b.childProjectId));
 for(const branch of branches){
  const child=projects.find(p=>p.id===branch.childProjectId);
  if(!child||child.parentProjectId!==branch.projectId||!same(branch.path,child.path))stop('De branch hoort niet bij deze projectmap.');
 }
 const names=new Map<string,string>();
 for(const project of projects){
  const profile=project.profile,env=profile?.env||{};
  if(!profile||profile.databaseEngine!=='mysql')continue;
  const branch=branches.find(b=>b.childProjectId===project.id);
  const name=profile.databaseName||env.DB_DATABASE;
  if(!name)continue;
  // A branch whose clone was skipped or failed only has a proposed schema name.
  if(branch&&branch.databaseCloned!==true&&name===branch.databaseName)continue;
  if(typeof name!=='string'||!/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,63}$/.test(name)||/^(mysql|sys|information_schema|performance_schema)$/i.test(name))
   stop('Ongeldige of gereserveerde databasenaam.');
  if(env.DB_DATABASE&&env.DB_DATABASE.toLowerCase()!==name.toLowerCase())stop('Het projectprofiel en DB_DATABASE verwijzen naar verschillende databases.');
  const local=['127.0.0.1','localhost','::1','[::1]'],port=state.services.find(s=>s.id==='mysql')?.port;
  if((env.DB_HOST&&!local.includes(env.DB_HOST.toLowerCase()))||
    (env.DB_PORT&&Number(env.DB_PORT)!==port))stop('De database hoort niet bij de lokale MySQL-service.');
  if(env.DATABASE_URL){
   let matches=false;
   try{
    const url=new URL(env.DATABASE_URL);
    matches=url.protocol==='mysql:'&&local.includes(url.hostname.toLowerCase())&&Number(url.port||3306)===port&&
     decodeURIComponent(url.pathname.slice(1)).toLowerCase()===name.toLowerCase();
   }catch{/* A broken or ambiguous connection string cannot establish ownership. */}
   if(!matches)stop('Controleer DATABASE_URL: de koppeling met de lokale MySQL-database komt niet overeen.');
  }
  names.set(name.toLowerCase(),name);
 }
 // Secondary databases are explicitly linked during migration, never inferred
 // from a site's name or supplied by its source files. Reject a replacement.
 for(const project of projects)for(const link of project.linkedDatabases??[]){
  if(!validId(link.id)||!/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,63}$/.test(link.name)||/^(mysql|sys|information_schema|performance_schema)$/i.test(link.name))
   stop('Ongeldige extra databasekoppeling.');
  const key=link.name.toLowerCase();
  const current=state.databases.find(db=>db.name.toLowerCase()===key||db.id===link.id);
  if(current&&(current.id!==link.id||current.name.toLowerCase()!==key))stop('De extra database is vervangen. Controleer de koppeling: '+link.name);
  names.set(key,link.name);
 }
 const databaseNames=[...names.values()];
 const sharedDatabases=databaseNames.filter(name=>{
  const isMatch=(s?:string)=>!!s&&s.toLowerCase()===name.toLowerCase();
  return state.projects.some(p=>{
   if(ids.has(p.id))return false;
   if(isMatch(p.profile?.databaseName)||isMatch(p.profile?.env?.DB_DATABASE)||p.linkedDatabases?.some(link=>isMatch(link.name)))return true;
   try{return isMatch(decodeURIComponent(new URL(p.profile?.env?.DATABASE_URL||'').pathname.slice(1)))}catch{return false}
  })||state.branchEnvironments.some(b=>!ids.has(b.childProjectId)&&isMatch(b.databaseName));
 });
 return {branches,databaseNames,sharedDatabases};
}

// Standalone legacy vhosts are not part of localdeck-vhosts.conf. Only
// consider explicitly registered, unchanged, single-site configurations.
export function aliasArtifacts(runtime:string,state:AppState,projects:Project[]){
 const domains:string[]=[],files:string[]=[],folders:string[]=[];
 for(const project of projects)for(const link of project.localAliases??[]){
  const {domain,configHash}=link;
  if(!/^[a-z0-9][a-z0-9-]{0,62}\.local$/.test(domain)||domains.includes(domain)||
     state.projects.some(p=>p.domain.toLowerCase()===domain||p.id!==project.id&&p.localAliases?.some(a=>a.domain===domain)))
   stop('Ongeldige of gedeelde lokale domeinkoppeling.');
  const conf=plainPath(path.join(runtime,'apache','conf',domain+'.conf'));
  const config=readFileSync(conf,'utf8');
  const roots=[...config.matchAll(/^\s*DocumentRoot\s+"([^"]+)"/gmi)];
  const names=[...config.matchAll(/^\s*ServerName\s+(\S+)/gmi)];
  if(hash(config)!==configHash||roots.length!==1||!same(roots[0][1],project.documentRoot||project.path)||
     !names.length||names.some(m=>m[1]!==domain)||/^\s*ServerAlias\s/im.test(config))
   stop('De lokale domeinkoppeling is gewijzigd. Controleer '+domain);
  domains.push(domain);
  files.push(conf);
  const cert=safeDirectory(path.join(runtime,'certs',domain));
  if(existsSync(cert)){
   if(readdirSync(cert,{withFileTypes:true}).some(f=>!f.isFile()||!['certificate.pem','private-key.pem'].includes(f.name)))
    stop('Onbekende bestanden in de certificaatmap van '+domain);
   folders.push(cert);
  }
  const logs=safeDirectory(path.join(runtime,'logs'));
  if(existsSync(logs))for(const file of readdirSync(logs)){
   if(file.startsWith(domain+'-')&&/^(access|error)(-\d{8})?\.log$/.test(file.slice(domain.length+1)))
    files.push(artifactPath(logs,path.join(logs,file)));
  }
 }
 return {domains,files,folders};
}

export function projectStorage(runtime:string,projects:Project[],ids:Set<string>){
 const dirs:string[]=[];
 for(const p of projects){
  dirs.push(path.join(runtime,'certs','projects',p.id),path.join(runtime,'dev-pages',p.id),path.join(runtime,'xdebug',p.id),
   path.join(runtime,'workbench',hash(p.id).slice(0,24)));
  for(const target of ['SFTP','FTPS','Plesk','DirectAdmin','GitHub'])dirs.push(path.join(runtime,'delivery',hash(p.id+':'+target)));
 }
 const time=safeDirectory(path.join(runtime,'time-machine'));
 if(existsSync(time))for(const entry of readdirSync(time,{withFileTypes:true})){
  if(!entry.isDirectory()||!/^before-[a-zA-Z0-9]{6}$/.test(entry.name))continue;
  const dir=path.join(time,entry.name),marker=plainPath(path.join(dir,'restore.json'));
  if(!existsSync(marker))continue;
  let owner;try{owner=JSON.parse(readFileSync(marker,'utf8')).projectId}catch{continue}
  if(ids.has(owner))dirs.push(dir);
 }
 return dirs.filter(dir=>existsSync(safeDirectory(dir)));
}

export function artifactPath(base:string,file:string){
 if(!inside(base,file))stop('Een gekoppeld bestand ligt buiten de beheerde opslag.');
 return plainPath(file);
}
