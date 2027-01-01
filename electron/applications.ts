import path from 'node:path';
import {existsSync,mkdirSync,lstatSync,renameSync,mkdtempSync,statfsSync} from 'node:fs';
import {rm} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import type {RuntimeManager} from './runtime.js';
import type {ApplicationRequest,ApplicationPhase,AppKind,AppState,InstalledApplication} from './types.js';
import {plainPath,treeIdentity,siteTargets} from './removal-safety.js';
import {addressForProject,projectAlias} from './site-address.js';
import {unpackWordPress,wordpressVersion} from './application-package.js';
import {setupWordPress,validateWordPressSettings} from './application-wordpress.js';
import {writeBuiltin} from './application-builtins.js';

import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {newLeaf} from './rename-routes.js';
import {type ArchiveKind,releases,unpackApplication,wordpressDutch} from './application-archives.js';
import {setupNextcloud,nextcloudVersion} from './application-nextcloud.js';
import {setupJoomla} from './application-joomla.js';
import {setupDrupal} from './application-drupal.js';
import {setupPhpBB} from './application-phpbb.js';
import {setupKanboard} from './application-kanboard.js';
import {setupPrestaShop} from './application-prestashop.js';
import type {Project} from './types.js';
import type {Setup} from './application-setup.js';

import {cmsInstallers} from './application-cms.js';
import {devInstallers} from './application-dev.js';
import {bizInstallers} from './application-biz.js';
import {appKinds,needsLogin,phpFor,requiredSpaceMiB,routed,sqlApp,wpApp} from './catalog-options.js';
import {packageArchive} from './catalog-package.js';
import {verifySelection,rememberEvent} from './catalog-store.js';
const installers={...cmsInstallers,...devInstallers,...bizInstallers,wordpress:setupWordPress,joomla:setupJoomla,drupal:setupDrupal,phpbb:setupPhpBB,kanboard:setupKanboard,prestashop:setupPrestaShop};
export const usesDatabase=sqlApp;
const kinds:AppKind[]=[...appKinds,'package'];
const validSlug=(s:string)=>/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(s)&&!/^(?:nul|prn|aux|con|com\d|lpt\d|phpmyadmin|cgi-bin|wp-admin|wp-includes|wp-content|server-status)$/i.test(s);
function text(value:unknown,limit:number):value is string{
 return typeof value==='string'&&value.length<=limit&&!!value&&value.trim()===value&&!/[\x00-\x1f\x7f<>]/.test(value);
}
export function applicationInput(input:ApplicationRequest){
 if(!input||!kinds.includes(input.kind)||!text(input.projectId,100)||!text(input.title,120)||!text(input.slug,40)||!validSlug(input.slug))
  throw Error('Vul de sitenaam in en gebruik een nieuwe map met kleine letters, cijfers en streepjes.');
 if(input.newProject!==undefined&&!text(input.newProject,70))throw Error('Vul de nieuwe projectnaam in.');
 if(input.kind==='package'&&(!/^pkg-[a-z0-9-]{1,40}$/.test(input.catalogId||'')||!/^[a-f0-9]{64}$/.test(input.packageSha||'')))throw Error('Bevestig het installatiepakket en controleer de bron.');
 if(input.locale&&!['nl','en'].includes(input.locale))throw Error('Ongeldige taal.');
 if(input.kind==='moodle'&&input.licenseAccepted!==true)throw Error('Bevestig de Moodle-licentie.');
 if(needsLogin(input.kind)){
  const {username,password,email}=input;
  if(input.kind==='osticket'&&(!/^[a-z0-9._-]{2,32}$/i.test(username||'')||/^(admin|admins|username|osticket|\d+)$/i.test(username!)))throw Error('osTicket: kies een persoonlijke beheerdersnaam.');
  if(input.kind==='grav'&&!/^[a-z0-9_-]{3,16}$/.test(username||''))throw Error('Grav: gebruik 3–16 kleine letters, cijfers, - of _.');
  if(['moodle','dokuwiki'].includes(input.kind)&&!/^[a-z0-9][a-z0-9._-]*$/.test(username||''))throw Error('Gebruik kleine letters, cijfers, punten of streepjes voor de gebruikersnaam.');
  validateWordPressSettings({title:input.title,username:username!,password:password!,email:email!});
  if(input.kind==='prestashop'&&(input.title.length>64||/[{}=|\x60]/.test(input.title)))throw Error('Gebruik een winkelnaam van maximaal 64 tekens zonder speciale tekens.');
  if(input.kind==='phpbb'&&(username!.length<3||username!.length>20||password!.length>30))throw Error('phpBB: gebruikersnaam 3–20 tekens en wachtwoord 12–30 tekens.');
  if(input.kind==='joomla'&&username!.length<2)throw Error('Joomla: minimaal 2 tekens voor de gebruikersnaam.');
  if(input.kind!=='wordpress'&&Buffer.byteLength(password!,'utf8')>72)throw Error('Gebruik maximaal 72 bytes voor het wachtwoord.');
 }
}
export function appTarget(s:AppState,id:string,slug:string,securePort:number,existing=false){
 const project=s.projects.find(p=>p.id===id);
 if(!project||project.parentProjectId||s.settings.privacyMode||s.settings.simulationMode||!validSlug(slug))throw Error('Kies een lokaal project in de normale weergave.');
 const {dataDirectory:runtime,projectsDirectory:sites,folderMode}=s.settings;
 siteTargets(s,[project],new Set([id]),runtime,sites,sites,folderMode);
 const root=plainPath(project.documentRoot||project.path);
 if(path.relative(sites,path.dirname(project.path))!==''||!lstatSync(root,{throwIfNoEntry:false})?.isDirectory())throw Error('De websitemap ontbreekt of is niet lokaal beheerd.');
 let dest=plainPath(path.join(root,slug));
 const record=project.installedApps?.find(a=>a.slug===slug);
 if(existing){
  if(record?.root)dest=root;
  if(!record||!lstatSync(dest,{throwIfNoEntry:false})?.isDirectory())throw Error('De toepassingsmap ontbreekt.');
 }else if(record||existsSync(dest))throw Error('Deze map is al in gebruik. Kies een andere map; er wordt niets overschreven.');
 const httpPort=s.services.find(x=>x.id==='apache')?.port;
 const base=project.siteUrl;
 if(!base||!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:local|test|localhost)$/i.test(project.domain)||
   ![undefined,projectAlias(project)].some(a=>addressForProject(project,a,httpPort,securePort)===base))
  throw Error('Controleer eerst het lokale websiteadres.');
 const url=existing&&record?.root?base:new URL(slug+'/',base).href;
 return {root,dest,url,record,project,runtime,signature:JSON.stringify([treeIdentity(root,false),project.phpVersion,url])};
}
export function newTarget(s:AppState,input:ApplicationRequest,id:string,tls:boolean,securePort:number){
 const {settings}=s,{slug}=input;
 const domain=slug+(settings.localDomainSuffix==='local'?'.local':'.localhost'),name=input.newProject!.trim();
 if(settings.privacyMode||settings.simulationMode||!validSlug(slug)||!text(name,70)||
    /^(localhost|localdeck|www|mysql|sys|admin|webmail|mailpit)$/i.test(slug))throw Error('Kies een geldige nieuwe projectnaam.');
 const root=plainPath(settings.projectsDirectory),dest=plainPath(path.join(root,slug));
 const expected=settings.folderMode?path.join(path.dirname(settings.dataDirectory),'websites'):path.join(settings.dataDirectory,'www');
 if(path.relative(expected,root)!=='')throw Error('Kies de beheerde websitemap.');
 if(existsSync(dest)||s.projects.some(p=>p.name.toLowerCase()===name.toLowerCase()||p.domain.toLowerCase()===domain||
  p.path.toLowerCase()===dest.toLowerCase()||p.localAliases?.some(a=>a.domain.toLowerCase()===slug+'.local')))
  throw Error('Deze website of map bestaat al. Kies een andere naam.');
 const project:Project={id,name,domain,path:dest,documentRoot:dest,createdAt:new Date().toISOString(),
  secure:true,phpVersion:phpFor(input.kind,settings.defaultPhpVersion,s.phpVersions.filter(v=>v.installed).map(v=>v.version),input.version||(input.kind==='drupal'?releases.drupal.version:undefined))||settings.defaultPhpVersion,certificate:{status:tls?'active':'missing'}};
 const url=addressForProject(project,undefined,s.services.find(s=>s.id==='apache')?.port,securePort);
 return {project,root,dest,runtime:settings.dataDirectory,url,signature:JSON.stringify([treeIdentity(root,false),project.phpVersion,url])};
}
export function applicationAdmin(item:InstalledApplication){
 if(item.kind!=='prestashop'&&item.adminPath&&/^[a-zA-Z0-9_][a-zA-Z0-9_.\/-]*(?:\?[a-zA-Z0-9_=&.-]+)?$/.test(item.adminPath)&&!item.adminPath.includes('..'))return item.adminPath;

 switch(item.kind){
  case 'mediawiki':return 'index.php?title=Special:UserLogin';
  case 'wordpress':return 'wp-admin/';
  case 'joomla':return 'administrator/';
  case 'drupal':return 'user/login';
  case 'phpbb':return 'ucp.php?mode=login';
  case 'prestashop':if(item.adminPath&&/^[a-zA-Z0-9_-]+$/.test(item.adminPath))return item.adminPath+'/';break;
  case 'kanboard':return '?controller=AuthController&action=login';
  case 'nextcloud':return 'login';
 }
 throw Error('Geen beheerpagina beschikbaar.');
}
function database(runtime:RuntimeManager,slug:string,wordpress:boolean){
 const mysql=runtime.snapshot().services.find(s=>s.id==='mysql');
 if(mysql?.status!=='running'||mysql.health!=='healthy'||!mysql.pid)throw Error('Start eerst de lokale MySQL-service.');
 const nonce=randomBytes(8).toString('hex'),dbUser=(wordpress?'ldwp':'ldsa')+nonce,account="'"+dbUser+"'@'127.0.0.1'";
 const name=(wordpress?'wp':'ld')+slug.replaceAll('-','').slice(0,16)+nonce,dbPassword=randomBytes(32).toString('hex')+'aA1!';
 const connection=()=>runtime.recycleDatabases();
 if(connection().some(d=>d.name===name))throw Error('De databasenaam is al in gebruik.');
 const db=runtime.createDatabase(name).databases.find(d=>d.name===name)!;
 let created=false;
 function rollback(){
  const current=runtime.snapshot().services.find(s=>s.id==='mysql');
  if(!current||current.pid!==mysql!.pid||current.port!==mysql!.port||!connection().some(d=>d.id===db.id&&d.name===name))
   throw Error('Controleer de tijdelijke database '+name+'.');
  if(created)runtime.deleteDatabaseUser(dbUser);
  runtime.deleteDatabase(db.id,false);
 }
 try{
  runtime.mysqlInput("CREATE USER "+account+" IDENTIFIED BY '"+dbPassword+"' ATTRIBUTE '"+JSON.stringify({localdeckApp:db.id})+"';");
  created=true;
  runtime.mysqlInput("GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, INDEX, ALTER, LOCK TABLES, REFERENCES, CREATE TEMPORARY TABLES ON "+name+".* TO "+account+";");
  return {link:{id:db.id,name},options:{database:name,dbUser,dbPassword,port:mysql.port},rollback};
 }catch{
  try{rollback()}catch{throw Error('Controleer de tijdelijke database '+name+'.')}
  throw Error('Een afzonderlijke MySQL-gebruiker voor deze toepassing kon niet worden aangemaakt.');
 }
}
import {cp,readdir} from 'node:fs/promises';
import {configuration} from './application-wordpress.js';
type CloneSource={app:InstalledApplication;source:string};
async function cloneFiles(runtime:RuntimeManager,copy:CloneSource,stage:string,options:Setup){
 const source=plainPath(copy.source);
 const before=treeIdentity(source);
 if(before[1]==='absent')throw Error('Bronmap ontbreekt.');
 if((await readdir(stage)).length)throw Error('De tijdelijke doelmap moet leeg zijn.');
 for(const name of await readdir(source))await cp(path.join(source,name),path.join(stage,name),{recursive:true,errorOnExist:true,force:false,filter:file=>{
  const relative=path.relative(source,file).toLowerCase();
  if(['.localdeck.json','.localdeck.yaml','.localdeck.yml','.git','wp-config.php'].includes(relative))return false;
  const stat=lstatSync(plainPath(file));
  if(stat.isFile()&&stat.nlink!==1||relative.endsWith('.env')||relative.endsWith('wp-config.php'))throw Error('Controleer de bron op aanvullende configuraties.');
  return true;
 }});
 if(JSON.stringify(before)!==JSON.stringify(treeIdentity(source,false)))throw Error('De bron is gewijzigd.');
 if(copy.app.kind!=='wordpress')return;
 const src=copy.app.database!.name,dst=options.database;
 if(!/^wp[a-z0-9]{1,16}[0-9a-f]{16}$/.test(src)||!/^wp[a-z0-9]+$/.test(dst))throw Error('Ongeldige database.');
 const tables=runtime.mysqlInput("SELECT TABLE_NAME FROM information_schema.tables WHERE TABLE_SCHEMA='"+src+"' AND TABLE_TYPE='BASE TABLE';").trim().split(/\r?\n/).slice(1);
 if(!tables.includes('wp_options')||!tables.includes('wp_users')||tables.some(n=>!/^wp_[a-z0-9_]+$/i.test(n)))throw Error('Alleen een standaard WordPress-database kan worden gekloond.');
 const statements=tables.map(t=>'CREATE TABLE '+dst+'.'+t+' LIKE '+src+'.'+t+'; INSERT INTO '+dst+'.'+t+' SELECT * FROM '+src+'.'+t+';');
 const origin=options.url.replace(/\/$/,'');
 if(!/^https?:\/\/[a-z0-9-]+\.(?:local|localhost)(?::\d+)?$/.test(origin))throw Error('Ongeldig nieuw adres.');
 // WordPress stores zero dates. Limit compatibility mode to this clone's DB session.
 runtime.mysqlInput("SET SESSION sql_mode='NO_ENGINE_SUBSTITUTION';\n"+statements.join('\n')+"\nUPDATE "+dst+".wp_options SET option_value='"+origin+"' WHERE option_name IN ('home','siteurl'); DELETE FROM "+dst+".wp_usermeta WHERE meta_key='session_tokens';");
 writeFileSync(plainPath(path.join(stage,'wp-config.php')),configuration(options,origin),{mode:0o600,flag:'wx'});
}

export async function installApplication(runtime:RuntimeManager,input:ApplicationRequest,phase:(p:ApplicationPhase)=>void=()=>{},clone?:CloneSource,access?:(details:import('./types.js').PackageAccess)=>void){
 if(clone){
  if(clone.app.kind!==input.kind||!input.newProject||!['wordpress','portfolio','knowledge','board'].includes(input.kind))throw Error('Ongeldige kloon.');
  applicationInput({...input,kind:'portfolio'});
 }else applicationInput(input);
 const {kind,slug,title,projectId}=input;
 const card=verifySelection(runtime.snapshot(),input);
 const fresh=input.newProject!==undefined,internalId=fresh?randomUUID():projectId;
 const tls=!!runtime.localHttpsConfigured;
 const check=()=>fresh?newTarget(runtime.snapshot(),input,internalId,tls,runtime.sharedHttpsPort):appTarget(runtime.snapshot(),projectId,slug,runtime.sharedHttpsPort);
 const {runtime:base,project,dest,url,signature,root}=check();
 if(kind==='drupal'&&Buffer.byteLength(dest)>(releases.drupal.version.startsWith('12.')?95:99))throw Error('Drupal vereist een korter Windows-pad. Kies een kortere mapnaam.');
 if(routed(kind)&&!existsSync(plainPath(path.join(base,'apache','modules','mod_rewrite.so'))))
  throw Error('De Apache-module mod_rewrite ontbreekt. Herstel Apache via Services.');
 const checkAgain=()=>{
  const latest=check();
  if(latest.signature!==signature||latest.dest!==dest)throw Error('Het project is gewijzigd. Controleer het doel opnieuw.');
 };
 const privateBase=plainPath(path.join(base,'applications'));
 for(const p of runtime.snapshot().projects){
  const rel=path.relative(p.path,privateBase);
  if(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep))throw Error('Geen afgeschermde installatiemap beschikbaar.');
 }
 const stageRoot=plainPath(path.join(privateBase,'work'));
 mkdirSync(stageRoot,{recursive:true});
 const stage=mkdtempSync(path.join(stageRoot,'install-'));
 const identity=JSON.stringify(treeIdentity(stage,false).slice(1));
 let db:ReturnType<typeof database>|undefined;
 let cloud:Awaited<ReturnType<typeof setupNextcloud>>|undefined;
 let published=false,certificate='',version='1.0',adminPath:string|undefined;
 const login={title,username:input.username!,password:input.password!,email:input.email!};
 try{
  if(fresh&&tls){
   const parent=plainPath(path.join(base,'certs','projects'));
   mkdirSync(parent,{recursive:true});
   const file=plainPath(path.join(parent,internalId));
   if(existsSync(file))throw Error('Het certificaat bestaat al.');
   certificate=file;
   await newLeaf(base,file,project.domain,internalId);
  }
  if(clone){
   version=clone.app.version;
   if(kind==='wordpress')db=database(runtime,slug,true);
   await cloneFiles(runtime,clone,stage,{...login,...(db?.options??{database:'',dbUser:'',dbPassword:'',port:0}),
    url,php:runtime.applicationPhp(project.phpVersion),directory:stage,destination:dest,privateDirectory:privateBase});
  }else if(kind==='package'){
   const pkg=card.package;
   if(!pkg||!input.packageSha||pkg.sha!==input.packageSha)throw Error('Controleer de bron van dit pakket.');
   const disk=statfsSync(base);
   if(disk.bsize*disk.bavail<requiredSpaceMiB(kind)*1024**2)throw Error('Houd ten minste 1 GB vrij om het pakket uit te pakken.');
   phase('unpack');
   await packageArchive(pkg,plainPath(path.join(privateBase,'cache')),stage);
   checkAgain();
   if(pkg.mode==='mysql'){phase('database');db=database(runtime,slug,false)}
   phase('configure');
   version=pkg.version;adminPath=pkg.adminPath||undefined;
  }else if(kind in installers){
   const disk=statfsSync(base),minimum=requiredSpaceMiB(kind);
   if(disk.bsize*disk.bavail<minimum*1024**2)throw Error('Onvoldoende vrije schijfruimte voor deze toepassing.');
   const php=plainPath(runtime.applicationPhp(project.phpVersion));
   if(!existsSync(php))throw Error('De gekozen PHP-versie ontbreekt.');
   phase('unpack');
   const cache=plainPath(path.join(privateBase,'cache'));
   const installer=kind as keyof typeof installers;
   version=input.version||(installer==='wordpress'?wordpressVersion:releases[installer].version);
   if(wpApp(kind)){
    await unpackWordPress(cache,stage);
    if(input.locale==='nl')await wordpressDutch(cache,stage);
    if(kind==='woocommerce'){
     const plugin=plainPath(path.join(stage,'wp-content','plugins','woocommerce'));
     mkdirSync(plugin);
     await unpackApplication(kind,cache,plugin);
    }
   }else await unpackApplication(kind as ArchiveKind,cache,stage,version);
   checkAgain();
   if(usesDatabase(kind)){phase('database');db=database(runtime,slug,wpApp(kind))}
   phase('configure');
   const payload:Setup={php,directory:stage,destination:dest,privateDirectory:privateBase,url,...login,locale:input.locale,...(db?.options??{database:'',dbUser:'',dbPassword:'',port:0})};
   const admin=await installers[installer](payload);
   if(typeof admin==='string')adminPath=admin;
  }else if(kind==='nextcloud'){
   phase('configure');
   cloud=await setupNextcloud({...login,projectId:internalId});
   version=nextcloudVersion;
   writeFileSync(path.join(stage,'index.html'),'<!doctype html><meta charset="utf-8"><title>Nextcloud</title><p>Open Nextcloud via LocalDeck → Toepassingen / Applications.</p>',{flag:'wx'});
  }else{
   phase('configure');
   writeBuiltin(stage,kind as 'board'|'knowledge'|'portfolio',title);
  }
  const item:InstalledApplication={kind,catalogId:card.id,packageName:card.package?card.name:undefined,packageMode:card.package?.mode,locale:input.locale,title,slug,version,installedAt:new Date().toISOString(),database:db?.link,root:fresh,adminPath,nextcloud:cloud?.binding};
  phase('publish');
  checkAgain();
  if(JSON.stringify(treeIdentity(stage,false).slice(1))!==identity)throw Error('De tijdelijke map is gewijzigd.');
  renameSync(stage,dest);published=true;
  if(fresh){
   const profile={isolated:false,env:db?{DB_DATABASE:db.link.name}:{},databaseEngine:'mysql',databaseName:db?.link.name||''} as NonNullable<Project['profile']>;
   runtime.addProject({name:project.name,path:dest,domain:project.domain,secure:true,phpVersion:project.phpVersion,
     documentRoot:dest,profile,template:wpApp(kind)?'wordpress':kind==='drupal'?'drupal':'custom'},false,{id:internalId,item});
  }else runtime.registerApplication(projectId,root,item);
  rememberEvent(base,{action:'Installatie',date:item.installedAt,name:card.name,title,version});
 }catch(error){
  if(published){
   if(JSON.stringify(treeIdentity(dest,false).slice(1))!==identity||existsSync(stage))throw Error('Controleer de nieuwe toepassingsmap en database.');
   renameSync(dest,stage);published=false;
  }
  if(certificate&&path.basename(certificate)===internalId)await rm(plainPath(certificate),{recursive:true,force:true});
  if(cloud)await cloud.rollback();
  if(db)try{db.rollback()}catch{throw Error('Controleer de tijdelijke database '+db.link.name+'.')}
  throw error;
 }finally{
  if(!published&&existsSync(stage)&&JSON.stringify(treeIdentity(stage,false).slice(1))===identity)
   await rm(stage,{recursive:true,maxRetries:3,retryDelay:200});
 }
 if(kind==='package'&&db)access?.({...db.options,host:'127.0.0.1'});
 return runtime.snapshot();
}
