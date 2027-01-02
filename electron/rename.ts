import path from 'node:path';
import {copyFileSync,constants,existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import type {RuntimeManager} from './runtime.js';
import {addressForProject} from './site-address.js';
import {projectDomainConflict,validProjectDomain} from './project-domain.js';
import {plainPath,privateSitesRoot,siteTargets,treeIdentity} from './removal-safety.js';
import {inspectRenameConfig,applyRenameConfig,renameProfileEnv} from './rename-config.js';
import {inspectRenameDb,moveRenameDb} from './rename-db.js';
import {ensureSiteDns} from './site-hosts.js';
import {inspectRoutes,applyRoutes,keepMove,testApache,type HostRunner,type RenameUndo} from './rename-routes.js';

export interface RenameHooks{
 lock:(value:boolean)=>void;
 stop:(id:string)=>Promise<void>;
 start:()=>Promise<void>;
 hosts:HostRunner;
}
const equal=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
function checkMove(from:string,to:string){
 if(!existsSync(plainPath(from)))throw Error('Projectmap ontbreekt: '+from);
 if(from!==to&&existsSync(plainPath(to)))throw Error('De map '+to+' bestaat al. Kies een andere naam.');
 return treeIdentity(from);
}
export async function planRename(runtime:RuntimeManager,id:string,value:string){
 const state=runtime.snapshot(),{settings}=state,root=settings.dataDirectory,sites=settings.projectsDirectory;
 const before=state.projects.find(p=>p.id===id);
 if(!before||settings.privacyMode)throw Error('Project niet beschikbaar.');
 if(settings.runtimeMode!=='application'||settings.simulationMode)throw Error('Gebruik de lokale programmamodus voor hernoemen.');
 const name=value.trim(),slug=name.split('.')[0].toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
 if(!/^[a-z0-9][a-z0-9 _-]*(?:\.[a-z0-9][a-z0-9-]*)*$/i.test(name)||name.length>80||!slug||slug.length>50||
   /^(con|aux|nul|prn|com[0-9]|lpt[0-9]|localhost|localdeck|phpmyadmin|www|mysql|sys|information-schema|performance-schema)$/.test(slug))
  throw Error('Kies een geldige projectnaam met letters, cijfers, spaties of streepjes, bijvoorbeeld MijnSite.nl.');
 if(name===before.name)throw Error('Kies een andere naam.');
 const current=runtime.projectRemovalPlan(id);
 if(before.parentProjectId||current.projects.length!==1||current.branches.length)throw Error('Koppel eerst de branches los.');
 if(current.sharedDatabases.length)throw Error('Een database wordt met een ander project gedeeld.');
 if(!equal(path.dirname(before.path),sites))throw Error('Alleen projecten direct in de websitemap kunnen worden hernoemd.');
 if(state.workers.some(w=>w.projectId===id&&['running','starting'].includes(w.status))||
    state.shares.some(s=>s.projectId===id&&s.status==='active'))throw Error('Stop eerst de workers en gedeelde links van dit project.');
 const after=structuredClone(before);
 after.name=name;
 const dataRoot=privateSitesRoot(root,sites,settings.folderMode);
 after.path=path.join(sites,slug);
 if(equal(after.path,before.path))after.path=before.path;
 if(before.documentRoot)after.documentRoot=path.join(after.path,path.relative(before.path,before.documentRoot));
 if(before.siteDataDirectory)after.siteDataDirectory=path.basename(after.path);
 if(!validProjectDomain(before.domain))throw Error('Controleer eerst het lokale projectdomein.');
 after.domain=slug+before.domain.slice(before.domain.lastIndexOf('.')).toLowerCase();
 const alias=slug+'.local';
 if(before.localAliases?.length){
  if(before.localAliases.some(a=>a.domain===alias)){
   if(before.path!==after.path||before.domain!==after.domain)throw Error('Deze lokale domeinnaam is al in gebruik. Kies een andere naam.');
  }else after.localAliases=[{domain:alias,configHash:''}];
 }
 const others=state.projects.filter(p=>p.id!==id);
 if(projectDomainConflict(after,others)||others.some(p=>equal(p.name,name)||p.localAliases?.some(a=>equal(a.domain,alias))))
  throw Error('Deze projectnaam of domeinnaam is al in gebruik.');
 siteTargets(state,[after],new Set([id]),root,sites,sites,settings.folderMode);
 const source=checkMove(before.path,after.path);
 const dataFrom=before.siteDataDirectory&&path.join(dataRoot,before.siteDataDirectory);
 const dataTo=after.siteDataDirectory&&path.join(dataRoot,after.siteDataDirectory);
 const data=dataFrom&&dataTo&&checkMove(dataFrom,dataTo);
 const from=before.profile?.databaseEngine==='mysql'?before.profile.databaseName:undefined;
 if(!from&&before.profile?.databaseEngine==='mysql'&&before.profile.env?.DB_DATABASE)throw Error('Koppel eerst de database in het projectprofiel.');
 const to=slug.replaceAll('-','_');
 const db=from&&!equal(from,to)?{from,to,...await inspectRenameDb(runtime,from,to)}:undefined;
 if(db&&after.profile){
  after.profile.databaseName=db.to;
  for(const entry of after.linkedDatabases||[])if(equal(entry.name,db.from))entry.name=db.to;
 }
 const routes=inspectRoutes(root,before,after,settings.dnsMode==='hosts');
 const apache=state.services.find(s=>s.id==='apache');
 if(!apache||!['running','stopped'].includes(apache.status))throw Error('Controleer eerst de status van Apache.');
 after.siteUrl=addressForProject(after,after.localAliases?.[0]?.domain,apache.port,runtime.sharedHttpsPort);
 if(after.profile)after.profile.env=renameProfileEnv(before,after,dataRoot);
 const config=await inspectRenameConfig(before,after,dataRoot);
 const warnings=[...config.warnings],changes:{label:string;from:string;to:string}[]=[];
 const add=(label:string,from?:string,to?:string)=>{if(from!==to)changes.push({label,from:from||'—',to:to||'—'})};
 add('Projectnaam',before.name,name);
 add('Websiteadres',before.siteUrl,after.siteUrl);
 add('Websitemap',before.path,after.path);
 add('Datamap',dataFrom,dataTo);
 if(db)add('Database',db.from,db.to);
 add('Intern domein',before.domain,after.domain);
 add('Lokale domeinen',before.localAliases?.map(a=>a.domain).join(', '),after.localAliases?.map(a=>a.domain).join(', '));
 if(routes.issue||routes.nextConf)add('SSL-certificaat',routes.nextConf?before.localAliases?.map(a=>a.domain).join(', '):before.domain,routes.nextConf?alias:after.domain);
 if(config.files.length)add('Configuratie','—',config.files.join('\n'));
 if(routes.modified)warnings.push('Aangepaste Apache-regels aangetroffen. De hoofdkoppeling wordt aangepast en de oorspronkelijke bestanden worden bewaard.');
 if(routes.hostChanges.length)warnings.push('Windows vraagt toestemming om alleen de genoemde lokale hostsregels te wijzigen.');
 if(before.linkedDatabases?.some(d=>d.name!==from))warnings.push('Extra databases behouden hun eigen naam en blijven gekoppeld.');
 if(apache.status==='running')warnings.push('Apache stopt kort voor alle websites en wordt daarna opnieuw gestart.');
 warnings.push('Controleer na afloop eigen code, externe koppelingen en inhoud in de database. Deze worden niet blind vervangen.');
 const fingerprint=createHash('sha256').update(JSON.stringify({source,data,after,before,db,routes,digest:config.digest,apache:apache.status})).digest('hex');
 return {before,after,root,dataRoot,dataFrom,dataTo,db,routes,config,active:apache.status==='running',
  fingerprint,preview:{name,changes,warnings,blockers:[] as string[]}};
}

export async function executeRename(runtime:RuntimeManager,id:string,name:string,fingerprint:string,hooks:RenameHooks){
 await runtime.beginRename();
 try{
  const plan=await planRename(runtime,id,name);
  if(plan.fingerprint!==fingerprint)throw Error('Het project is gewijzigd. Bekijk de wijzigingen opnieuw.');
  const {before,after,root,active,db,dataFrom,dataTo}=plan;
  const dir=plainPath(path.join(root,'rename-history',randomUUID()));
  for(const p of runtime.snapshot().projects){
   const relative=path.relative(p.path,dir);
   if(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep))throw Error('Geen afgeschermde herstelmap beschikbaar.');
  }
  mkdirSync(dir,{recursive:true,mode:0o700});
  copyFileSync(plainPath(path.join(root,'state.json')),path.join(dir,'state.json'),constants.COPYFILE_EXCL);
  const mark=(phase:string)=>writeFileSync(plainPath(path.join(dir,phase+'.json')),
    JSON.stringify({id,from:before.path,to:after.path,fromDb:db?.from,toDb:db?.to,date:new Date().toISOString()}),{mode:0o600,flag:'wx'});
  mark('prepared');
  const undo:RenameUndo[]=[];
  let started=false,stopped=false,changed=false;
  try{
   await hooks.stop(id);stopped=true;
   if(runtime.snapshot().services.some(s=>s.id==='apache'&&s.status!=='stopped'))throw Error('Stop eerst Apache.');
   await applyRoutes(root,plan.routes,after,dir,undo,hooks.hosts);
   const config=await applyRenameConfig(before,after,dir,plan.config.digest,plan.dataRoot);
   undo.push(config.rollback);
   const moved=db&&await moveRenameDb(runtime,db.from,db.to,dir);
   if(moved)undo.push(moved.rollback);
   keepMove(before.path,after.path,undo);
   if(dataFrom&&dataTo)keepMove(dataFrom,dataTo,undo);
   changed=true;
   undo.push(runtime.commitRename(before,after));
   await testApache(root);
   await ensureSiteDns(runtime.snapshot(),after.id);
   if(active){
    started=true;await hooks.start();
    if(!runtime.snapshot().services.some(s=>s.id==='apache'&&s.status==='running'&&s.health==='healthy'))throw Error('Apache kon niet gezond starten.');
   }
   mark('verified');
   await moved?.finish();
  }catch(error){
   let failed=false;
   const restore=async(fn:RenameUndo)=>{try{await fn()}catch{failed=true}};
   if(started)await restore(()=>hooks.stop(id));
   for(const revert of undo.reverse())await restore(revert);
   if(changed)await restore(()=>{runtime.refreshProjectConfiguration()});
   if(stopped&&active&&!failed)await restore(hooks.start);
   await restore(()=>mark(failed?'check-recovery':'rolled-back'));
   if(failed)throw Error('Controleer het herstel voordat je verdergaat. Herstelmap: '+dir);
   throw error;
  }
  try{mark('completed')}catch{/* The transaction is committed; never roll back a completed database move. */}
  return runtime.snapshot();
 }finally{runtime.endRename()}
}
