import path from 'node:path';
import {cp} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {mkdirSync,existsSync,writeFileSync,lstatSync,renameSync} from 'node:fs';
import {readCheckedFile} from './safe-fs.js';
import type {RuntimeManager} from './runtime.js';
import {applicationAdmin,appTarget,installApplication} from './applications.js';
import {releases,joomlaLts,language,fetchArchive,type ArchiveKind} from './application-archives.js';
import {wordpressVersion,wordpressSize,wordpressSha,verifiedZip} from './application-package.js';
import {plainPath,treeIdentity} from './removal-safety.js';
import {sqlApp,wpApp,applicationUpgrade} from './catalog-options.js';
import {sealApplicationCopy} from './application-checkpoint.js';
import {observedVersion} from './application-inspection.js';
import {rememberEvent,catalogView,catalogChange} from './catalog-store.js';
import {packageArchive} from './catalog-package.js';
import {unpackRecipe} from './catalog-recipe.js';
import type {AppState} from './types.js';
import {checkNextcloudRemoval,removeNextcloud} from './application-nextcloud.js';
import type {AppKind} from './types.js';
export interface CatalogTask{op:'import'|'cache'|'clone'|'backup'|'remove'|'update';kind?:AppKind;id?:string;slug?:string;target?:string;consent?:string;current?:string}
export function assertCatalogConsent(state:AppState,req:CatalogTask){
 if(req.op!=='update')return;
 const project=state.projects.find(p=>p.id===req.id);
 const item=project?.installedApps?.find(a=>a.slug===req.slug);
 const current=project&&item&&(observedVersion(state,project,item)||item.version);
 const card=item&&catalogView(state).cards.find(c=>c.id===(item.catalogId||item.kind)&&c.kind===item.kind);
 const plan=card&&current?applicationUpgrade(card,current):undefined;
 if(!plan||req.current!==current||req.target!==plan.target||req.consent!=='backup-and-review'||item?.nextcloud)
  throw Error(state.settings.language==='en'?'Check the current and target versions again and confirm the backup.':'Controleer de huidige en de nieuwe versie opnieuw en bevestig de back-up.');
 return plan;
}
export function importArchive(state:AppState,file:string){
 const base=state.settings.dataDirectory;
 // Hash, unpack and cache the same snapshot, never a reopened source path.
 const data=readCheckedFile(plainPath(file),200000000);
 const known=[...Object.entries(releases),['joomla',joomlaLts] as const,['wordpress-nl',language] as const,
  ['wordpress',{version:wordpressVersion,size:wordpressSize,sha:wordpressSha}] as const];
 const hash=createHash('sha256').update(data).digest('hex');
 const hit=known.find(([,def])=>def.size===data.length&&def.sha===hash);
 if(!hit&&data.length<=1000022){
  const entry=unpackRecipe(data),view=catalogView(state);
  if(view.cards.some(c=>c.name.toLowerCase()===entry.name.toLowerCase()))throw Error('Deze naam bestaat al. Kies een unieke naam in Webbeheer.');
  catalogChange(state,{entry,revision:view.revision,operation:'add'});
  return entry.name+' toegevoegd aan de catalogus. Er is niets geïnstalleerd.';
 }
 if(!hit)throw Error('Onbekende ZIP of afwijkende SHA-256. Kies een officiële versie uit de catalogus.');
 const [kind,pkg]=hit;
 const dir=plainPath(path.join(base,'applications','cache'));
 mkdirSync(dir,{recursive:true});
 const to=plainPath(path.join(dir,kind+'-'+pkg.version+'.zip'));
 try{writeFileSync(to,data,{flag:'wx',mode:0o600})}
 catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error}
 if(!readCheckedFile(to,data.length).equals(data))throw Error('De cache bevat een afwijkend pakket.');
 return kind+' '+pkg.version+' · gecontroleerd en lokaal beschikbaar.';
}
export async function cacheApplication(base:string,kind:AppKind,state?:AppState,id?:string){
 const dir=plainPath(path.join(base,'applications','cache'));
 if(kind==='package'&&state){
  const card=catalogView(state).cards.find(c=>c.id===id&&!c.hidden);
  if(!card?.package)throw Error('Toepassing niet beschikbaar.');
  await packageArchive(card.package,dir);
  return 'Het installatiepakket is gecontroleerd en lokaal opgeslagen.';
 }
 if(!Object.hasOwn(releases,kind)&&kind!=='wordpress')throw Error('Geen los ZIP-pakket beschikbaar.');
 if(wpApp(kind)){await verifiedZip(dir);await fetchArchive('wordpress-nl',dir)}
 if(kind!=='wordpress')await fetchArchive(kind as ArchiveKind,dir);
 if(kind==='joomla')await fetchArchive('joomla',dir,joomlaLts.version);
 return 'Het installatiepakket is gecontroleerd en lokaal opgeslagen.';
}

export async function handleApplicationTask(runtime:RuntimeManager,req:CatalogTask){
 const {id,slug,op}=req;
 if(!id||!slug||!['backup','remove','update','clone'].includes(op))throw Error('Onbekende taak.');
 const current=()=>appTarget(runtime.snapshot(),id,slug,runtime.sharedHttpsPort,true);
 const {record:app,project,dest,runtime:base,url}=current();
 if(!app)throw Error('Toepassing niet gevonden.');
 if(op==='remove'&&app.root)throw Error('Gebruik Website verwijderen voor dit hoofdproject.');
 if(sqlApp(app.kind,app.packageMode)!==!!app.database||app.database&&!runtime.checkApplicationOwner(project.id,slug))
  throw Error('De database wordt gedeeld of de eigenaar kon niet worden vastgesteld.');
 const state=runtime.snapshot();
 const plan=assertCatalogConsent(state,req);
 const inside=(file:string)=>{const rel=path.relative(dest,path.resolve(file));return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)};
 if(state.projects.some(p=>p.id!==id&&inside(p.path))||inside(base)||state.shares.some(s=>s.projectId===id&&s.status==='active'))
  throw Error('Gedeelde of overlappende projectmap. Stop de deelkoppeling en controleer de projectmap.');
 const time=new Date().toISOString();
 const log=(action:string)=>rememberEvent(base,{date:time,action,name:app.kind,title:app.title,version:app.version});
 if(op==='clone'){
  if(!['portfolio','board','knowledge','wordpress'].includes(app.kind)||app.root&&project.installedApps!.length!==1||!req.target)
   throw Error('Alleen een losse WordPress-site of ingebouwde toepassing kan worden gekloond.');
  await installApplication(runtime,{kind:app.kind,newProject:req.target,projectId:'$new',slug:req.target,title:app.title,locale:app.locale},undefined,{app,source:dest});
  log('Kloon');
  return {message:'Kloon toegevoegd: '+req.target};
 }
 if(app.nextcloud){
  if(op!=='remove')throw Error('Maak een afzonderlijke back-up van het Docker-volume.');
  await checkNextcloudRemoval(id,app.nextcloud);
 }
 const vault=plainPath(path.join(base,'applications','backups',randomUUID()));
 mkdirSync(vault,{recursive:true});
 const tree=path.join(vault,'website');
 const identity=JSON.stringify(treeIdentity(dest));
 const verify=()=>{
  const latest=current();
  if(latest.dest!==dest||JSON.stringify(latest.record)!==JSON.stringify(app)||identity!==JSON.stringify(treeIdentity(dest,false))||
    app.database&&!runtime.checkApplicationOwner(id,slug))throw Error('De toepassing is intussen gewijzigd.');
 };
 if(app.database)runtime.exportDatabase(app.database.id,path.join(vault,'database.sql'));
 writeFileSync(path.join(vault,'application.json'),JSON.stringify({app,url,projectId:project.id,date:time}),{flag:'wx'});
 if(op==='remove'){
  verify();
  renameSync(dest,tree);
  try{
   if(app.nextcloud)await removeNextcloud(id,app.nextcloud);
   runtime.detachApplication(id,slug);
  }catch(e){
   if(!existsSync(dest)&&runtime.snapshot().projects.find(p=>p.id===id)?.installedApps?.some(a=>a.slug===slug))renameSync(tree,dest);
   throw e;
  }
  log('Verwijderd');
  return {message:'Toepassing verwijderd. Bestandskopie: '+vault};
 }
 await cp(dest,tree,{recursive:true,force:false,errorOnExist:true,filter:f=>{const s=lstatSync(plainPath(f));if(s.isFile()&&s.nlink!==1)throw Error('Bestandskoppeling aangetroffen.');return true}});
 verify();
 if(plan){
  const en=state.settings.language==='en';
  try{await sealApplicationCopy(dest,vault,!!app.database)}catch{
   throw Error(en?'The backup could not be verified. No update was started.':'De back-up kon niet worden gecontroleerd. De update is niet gestart.');
  }
  verify();
  assertCatalogConsent(runtime.snapshot(),req);
  log('Back-up');
  const page=plan.admin?(wpApp(app.kind)?'wp-admin/update-core.php':applicationAdmin(app)):undefined;
  const message=en?(page?'Finish the update in the application and recheck here. ':'Use the official upgrade guide. No files have been changed. '):
   page?'Rond de update af in de toepassing en controleer daarna opnieuw. ':'Volg de officiële upgradehandleiding. Er zijn geen bestanden gewijzigd. ';
  return {message:message+(en?'Verified backup: ':'Gecontroleerde back-up: ')+vault,admin:page?url+page:undefined};
 }
 log('Back-up');
 return {message:'Back-up: '+vault,admin:undefined};
}
