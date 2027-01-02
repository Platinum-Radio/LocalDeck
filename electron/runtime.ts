import {RuntimeStateStore} from './runtime-state.js';
import {listExtraPhp} from './php-packages.js';
import type {PhpConfig} from './php-manager-types.js';
import {siteIni,activatePhp,installSiteHandlers,phpKey} from './php-routing.js';
import {LocalRoutes,projectDomainConfigured} from './alias-route.js';
import {privateReport} from './workspace-insights.js';
import {localMysqlProfile} from './service240.js';
import {validProjectDomain} from './project-domain.js';
import {additionalListeners,apacheListenPorts} from './apache-listeners.js';
import {addressForProject} from './site-address.js';
import {welcomeConfig,projectBoundary} from './site-welcome.js';
import {ApacheRoutes,routeMarker} from './apache-routes.js';
import {routed} from './catalog-options.js';
import{EventEmitter}from'node:events';
import{execFile,spawn,spawnSync,type ChildProcess}from'node:child_process';
import{promisify}from'node:util';
import{catalogArgs,readCatalog,reconcileCatalog}from'./database-sync.js';
import{createHash,randomBytes}from'node:crypto';
import{createConnection}from'node:net';
import{accessSync,constants,existsSync,mkdirSync,readFileSync,renameSync,writeFileSync,copyFileSync,cpSync,readdirSync,statSync,statfsSync,unlinkSync,rmSync}from'node:fs';
import path from'node:path';
import{parse as parseYaml,stringify as stringifyYaml}from'yaml';
import type{ProjectRemovalPreview,ApiRun,ApiWorkspace,AppState,BackupInfo,BranchEnvironment,ComponentPack,DatabaseInfo,DatabaseQueryResult,DatabaseSchemaDiff,DatabaseTable,DatabaseUser,Diagnostic,EngineeringCheck,EngineeringReport,FrameworkAction,InspectorEvent,LogEntry,MailAddress,OperationRecord,PluginInfo,PortBindingInfo,PortConflictInfo,PreflightReport,ProductionParityReport,Project,ProjectBlueprint,ProjectHealthCheck,ProjectHealthReport,ProjectProfile,ProjectTask,ReleaseReadiness,RepairAction,ReplayCapture,ResourceUsage,RuntimeComponent,RuntimeMode,RuntimePackageInfo,SafeChangeRecord,SecurityFinding,SecretMetadata,ServiceDependency,ServiceId,ServiceState,ShareSession,SnapshotInfo,StartProfile,TestLabReport,UpdateRelease,UpdateState,WebhookEndpoint,WebhookEvent,WorkerProcessInfo}from'./types.js';

import releaseInfo from './release-info.json';
import {readWindowsListeners, matchesServiceOwner, probeService, stopMysqlGracefully, type WindowsPortOwner} from './service-monitor.js';
import {canResumeMysql,matchesMysqlSession,mysqlPidMatches,readMysqlSession,saveMysqlSession,type MysqlSession} from './mysql-session.js';
import {cacheServiceProfile,idleTargets,matchesReceipt,previousService,restoreMissingProfile,serviceIdentity,signalApacheReload,stopResumedServices,writeServiceReceipt,type ResumedService,type ServiceEndpoint} from './service240.js';
import {aliasArtifacts, artifactPath, plainPath, projectDatabases, projectStorage, siteTargets, treeIdentity} from './removal-safety.js';
// Windows OPcache otherwise shares one mapping between unrelated installations using the same account.
function phpCacheId(directory:string){
 return 'LocalDeck-'+createHash('sha256').update(path.win32.resolve(directory).toLowerCase()).digest('hex').slice(0,24);
}
export function phpPoolArgs(directory:string,port:number):string[]{
 return ['-d','opcache.cache_id='+phpCacheId(directory),'-b','127.0.0.1:'+port];
}
export function phpMyAdminArgs(directory:string,port:number,webroot:string):string[]{
 return ['-d','opcache.cache_id='+phpCacheId(directory)+'-pma','-S','127.0.0.1:'+port,'-t',webroot];
}
export function phpMyAdminUrl(port:number,databases:ReadonlyArray<Pick<DatabaseInfo,'id'|'name'>>,databaseId?:string){
 if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Ongeldige phpMyAdmin-poort.');
 const url=new URL('http://127.0.0.1:'+port);
 if(databaseId!==undefined){
  const database=databases.find(item=>item.id===databaseId);
  if(!database)throw new Error('Deze database is niet meer beschikbaar. Synchroniseer de databaselijst opnieuw.');
  url.pathname='/index.php';
  url.searchParams.set('route','/database/structure');
  url.searchParams.set('db',database.name);
 }
 return url.href;
}
const APP_VERSION=releaseInfo.release.version;
const OFFICIAL_STABLE_UPDATE_FEED='https://localdeck.nl/downloads/windows.json';
const OFFICIAL_BETA_UPDATE_FEED='https://localdeck.nl/downloads/beta.json';
const defaultUpdateFeedUrl=()=>APP_VERSION.includes('-')?OFFICIAL_BETA_UPDATE_FEED:OFFICIAL_STABLE_UPDATE_FEED;
const detectedLanguage=():AppState['settings']['language']=>{const locale=Intl.DateTimeFormat().resolvedOptions().locale||process.env.LANG||'';return locale.toLowerCase().startsWith('nl')?'nl':'en'};
const readTextIfPresent=(file:string)=>{try{return readFileSync(file,'utf8')}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error}};
const loopbackListeners=(port:number)=>'Listen 127.0.0.1:'+port+'\nListen [::1]:'+port;
// Only rewrite our marked pair or a single unambiguous managed port.
const reconcileApacheListen=(configuration:string,port:number)=>{
 if(!Number.isInteger(port)||port<1||port>65535)return configuration;
 const marker='# LocalDeck HTTP loopback';
 const pair=/^# LocalDeck HTTP loopback\r?\nListen 127\.0\.0\.1:(\d+)\r?\nListen \[::1\]:\1(?=\r?$)/m;
 const local=marker+'\n'+loopbackListeners(port);
 if(pair.test(configuration))return configuration.replace(pair,local);
 const listeners=[...configuration.matchAll(/^([ \t]*Listen[ \t]+)(\S+)(?:[ \t]+(\S+))?([ \t]*)(?=\r?$)/gim)];
 const managed=listeners.filter(listener=>/^\d+$/.test(listener[2])&&!listener[3]);
 if(managed.length!==1)return configuration;
 const [directive]=managed,offset=directive.index!;
 if(listeners.some(listener=>listener!==directive&&Number(listener[2].split(':').at(-1))===port))return configuration;
 return configuration.slice(0,offset)+local+configuration.slice(offset+directive[0].length);


};
const BUILT_IN_UPDATE_HISTORY:UpdateRelease[]=[{version:'1.1.0',title:'LocalDeck 1.1.0',titleEn:'LocalDeck 1.1.0',notes:'De officiële release met PHP 8.6 en volledig bijgewerkte runtimes.',notesEn:'The official release with PHP 8.6 and fully refreshed runtimes.',changes:['Apache 2.4.71, MySQL 8.4.13 LTS, Mailpit 1.34.0 en Composer 2.11.2.','PHP 8.2–8.6 naast elkaar met PHP 8.5 als compatibiliteitsstandaard.','Redis for Windows 8.10.3 vervangt de verouderde Redis 5-build.','Alle 14 offline pakketten opnieuw gevalideerd met exacte SHA-256-controles.'],changesEn:['Apache 2.4.71, MySQL 8.4.13 LTS, Mailpit 1.34.0, and Composer 2.11.2.','PHP 8.2–8.6 side by side with PHP 8.5 as the compatibility default.','Redis for Windows 8.10.3 replaces the outdated Redis 5 build.','All 14 offline packages revalidated with exact SHA-256 checks.'],publishedAt:'2026-11-21T00:00:00+01:00',channel:'stable'},{version:'1.1.0-test.1',title:'LocalDeck 1.1.0-test.1',titleEn:'LocalDeck 1.1.0-test.1',notes:'Een uitgebreidere, rustigere en compactere Windows-testversie.',notesEn:'A more complete, streamlined, and compact Windows test release.',changes:['Nieuw Updatecentrum met versiegeschiedenis en veilige acties.','Eenvoudige en geavanceerde interface met schaalbare schermindeling.','Automatisch project-HTTPS, herstelpunten en complete projectverwijdering.','Compactere volledig ingebouwde offline runtime.'],changesEn:['New Update Center with version history and safe actions.','Simple and advanced interfaces with responsive layouts.','Automatic project HTTPS, restore points, and complete project removal.','A smaller fully bundled offline runtime.'],publishedAt:'2026-08-18T17:02:29+02:00',channel:'beta'},{version:'1.0.0',title:'LocalDeck 1.0.0',titleEn:'LocalDeck 1.0.0',notes:'De eerste publieke Windows-release van LocalDeck.',notesEn:'The first public Windows release of LocalDeck.',changes:['Apache, PHP 8.2–8.5, MySQL, phpMyAdmin, Mailpit en Redis volledig ingebouwd.','App-modus en Windows-servicemodus.','Lokale projecten, databases, HTTPS, mail en poortbeheer.'],changesEn:['Apache, PHP 8.2–8.5, MySQL, phpMyAdmin, Mailpit, and Redis fully bundled.','App mode and Windows service mode.','Local projects, databases, HTTPS, mail, and port management.'],publishedAt:'2026-08-16T13:33:52+02:00',channel:'stable'}];
BUILT_IN_UPDATE_HISTORY.unshift({version:'1.2.0',title:'LocalDeck 1.2.0',titleEn:'LocalDeck 1.2.0',notes:'De moderne Windows-release met een vernieuwde app-shell, componentbewuste updates en extra beveiligingscontroles.',notesEn:'The modern Windows release with a refreshed app shell, component-aware updates, and additional security checks.',changes:['Electron 45, React 19, Vite 8 en TypeScript 7 voor een moderne, snellere basis.','Het Updatecentrum toont pakketgrootte, runtime-impact en bijgewerkte onderdelen.','Beveiligde afhankelijkheden, automatische audit en CodeQL-controle op GitHub.','Alle 14 ingebouwde serverpakketten blijven offline beschikbaar en actueel.'],changesEn:['Electron 45, React 19, Vite 8, and TypeScript 7 provide a modern, faster foundation.','The Update Center shows package size, runtime impact, and changed components.','Hardened dependencies, automated audits, and CodeQL checks on GitHub.','All 14 bundled server packages remain available offline and up to date.'],publishedAt:'2026-11-21T00:00:00+01:00',channel:'stable'});
const bundledRelease:UpdateRelease={...releaseInfo.release,channel:releaseInfo.release.channel==='beta'?'beta':'stable'};
if(APP_VERSION!=='1.2.1')BUILT_IN_UPDATE_HISTORY.unshift({version:'1.2.1',title:'LocalDeck 1.2.1',titleEn:'LocalDeck 1.2.1',notes:'Apache gebruikt de ingestelde poort en updates kunnen via GitHub worden gecontroleerd.',notesEn:'Apache uses the configured port and updates can be checked through GitHub.',changes:['Herstel van de Apache-luisterpoort en geïsoleerde PHP-opcodecaches.','GitHub als reservebron; de mapversie ontvangt gecontroleerde ZIP-updates.'],changesEn:['Repaired the managed Apache port and isolated PHP opcode caches.','GitHub fallback and verified ZIP updates for folder installations.'],publishedAt:'2026-12-02T00:00:00+01:00',channel:'stable'});
BUILT_IN_UPDATE_HISTORY.unshift(bundledRelease);
const normalizeWebhookEndpoint=(endpoint:WebhookEndpoint):WebhookEndpoint=>({...endpoint,secret:endpoint.secret&&!endpoint.secret.startsWith('[')?endpoint.secret:randomBytes(24).toString('base64url')});
export interface SecretCodec{available():boolean;encrypt(value:string):string;decrypt(value:string):string;name:'windows-dpapi'|'test-codec'}
interface VaultRecord extends SecretMetadata{encryptedValue:string}
const PHP_EXTENSIONS=[
 {id:'mysqli',label:'MySQLi',description:'MySQL-databaseverbindingen'},
 {id:'pdo_mysql',label:'PDO MySQL',description:'PDO-driver voor MySQL'},
 {id:'mbstring',label:'Mbstring',description:'Unicode- en multibyte-tekst'},
 {id:'openssl',label:'OpenSSL',description:'TLS en cryptografie'},
 {id:'curl',label:'cURL',description:'HTTP- en API-verzoeken'},
 {id:'zip',label:'ZIP',description:'ZIP-archieven'},
 {id:'gd',label:'GD',description:'Afbeeldingsbewerking'},
 {id:'intl',label:'Intl',description:'Internationalisatie'},
 {id:'xdebug',label:'Xdebug',description:'Debuggen en code coverage'}
];

const SERVICES:ServiceState[]=[
 {id:'apache',name:'Apache',description:'HTTP-webserver',status:'stopped',port:80,version:'2.4.71',installed:false,health:'unknown'},
 {id:'php',name:'PHP',description:'FastCGI runtime per project',status:'stopped',port:9000,version:'8.5',installed:false,health:'unknown'},
 {id:'mysql',name:'MySQL',description:'Relationele database',status:'stopped',port:3306,version:'8.4.13',installed:false,health:'unknown'},
 {id:'phpmyadmin',name:'phpMyAdmin',description:'Databasebeheer in de browser',status:'stopped',port:8080,version:'5.2.3',installed:false,health:'unknown'},
 {id:'mail',name:'Mailpit',description:'Lokale e-mail inbox',status:'stopped',port:8025,version:'1.34.0',installed:false,health:'unknown'},
 {id:'redis',name:'Redis',description:'Cache & queues',status:'stopped',port:6379,version:'8.10.3',installed:false,health:'unknown'}
];

const DEFAULT_PROFILE:ProjectProfile={webServer:'apache',phpExtensions:['mysqli','pdo_mysql','mbstring','openssl','curl','zip'],environment:'development',databaseEngine:'mysql',databaseVersion:'8.4',mailMode:'capture',debugToolbar:true,isolated:true,runtimeLocked:true,xdebugMode:'off',schedulerEnabled:false,env:{APP_ENV:'local',APP_DEBUG:'true'}};
const BUILT_IN_PLUGINS:PluginInfo[]=[
 {id:'wordpress',name:'WordPress',description:'WordPress-projecten met database en lokale mail.',category:'template',version:'latest',enabled:true,installed:true,builtIn:true},
 {id:'laravel',name:'Laravel',description:'Laravel, Artisan, queues en Composer-taken.',category:'template',version:'latest',enabled:true,installed:true,builtIn:true},
 {id:'symfony',name:'Symfony',description:'Symfony CLI-workflow en Composer-taken.',category:'template',version:'latest',enabled:true,installed:true,builtIn:true},
 {id:'drupal',name:'Drupal',description:'Drupal-projecttemplate via Composer.',category:'template',version:'latest',enabled:true,installed:true,builtIn:true},
 {id:'nginx',name:'Nginx-profielen',description:'Projectprofielen voorbereiden voor een optionele Nginx-runtime.',category:'service',version:'1',enabled:false,installed:false,builtIn:true},
 {id:'caddy',name:'Caddy-profielen',description:'Automatische HTTPS-profielen met een optionele Caddy-runtime.',category:'service',version:'1',enabled:false,installed:false,builtIn:true},
 {id:'real-mail',name:'SMTP/IMAP-server',description:'Koppeling voor een externe of optionele lokale mailserver.',category:'service',version:'1',enabled:false,installed:false,builtIn:true}
];
const COMPONENT_PACKS:ComponentPack[]=[
 {id:'mariadb',name:'MariaDB',description:'Alternatieve relationele database als afzonderlijk, controleerbaar offline pakket.',category:'database',status:'planned',requiresAdmin:false,license:'GPL-2.0'},
 {id:'postgresql',name:'PostgreSQL',description:'PostgreSQL-runtime en beheerprofiel als afzonderlijk offline pakket.',category:'database',status:'planned',requiresAdmin:false,license:'PostgreSQL'},
 {id:'nginx',name:'Nginx',description:'Alternatieve webserver voor projecten die Apache niet gebruiken.',category:'webserver',status:'planned',requiresAdmin:false,license:'BSD-2-Clause'},
 {id:'caddy',name:'Caddy',description:'Moderne webserver met lokaal HTTPS-profiel.',category:'webserver',status:'planned',requiresAdmin:false,license:'Apache-2.0'},
 {id:'mail-server',name:'Lokale SMTP/IMAP-server',description:'Volwaardige ontwikkelmailserver naast de veilige Mailpit-opvangmodus.',category:'mail',status:'planned',requiresAdmin:false,license:'Nog vast te leggen'}
];
const SERVICE_DEPENDENCIES:ServiceDependency[]=[
 {serviceId:'mysql',requires:[],usedBy:['phpmyadmin'],reason:'Databaseserver voor phpMyAdmin en projecten.'},
 {serviceId:'php',requires:[],usedBy:['apache','phpmyadmin'],reason:'FastCGI-runtime voor websites en phpMyAdmin.'},
 {serviceId:'apache',requires:['php'],usedBy:[],reason:'Webserver gebruikt de actieve PHP-pools.'},
 {serviceId:'phpmyadmin',requires:['mysql','php'],usedBy:[],reason:'Databasebeheer vereist MySQL en PHP.'},
 {serviceId:'mail',requires:[],usedBy:[],reason:'Zelfstandige SMTP-opvang en webinbox.'},
 {serviceId:'redis',requires:[],usedBy:[],reason:'Zelfstandige cache- en queue-service.'}
];
const defaultStartProfiles=():StartProfile[]=>{const updatedAt=new Date().toISOString();return[
 {id:'full-stack',name:'Volledige stack',description:'Alle lokale services voor dagelijks ontwikkelwerk.',services:['mysql','php','apache','phpmyadmin','redis','mail'],projectIds:[],builtIn:true,active:true,updatedAt},
 {id:'web',name:'Webontwikkeling',description:'Apache, PHP, database en mail zonder Redis of phpMyAdmin.',services:['mysql','php','apache','mail'],projectIds:[],builtIn:true,active:false,updatedAt},
 {id:'api',name:'API & queues',description:'PHP, MySQL, Redis en mail voor API- en workerwerk.',services:['mysql','php','redis','mail'],projectIds:[],builtIn:true,active:false,updatedAt},
 {id:'minimal',name:'Minimaal',description:'Alleen Apache en de vereiste PHP-runtime.',services:['php','apache'],projectIds:[],builtIn:true,active:false,updatedAt}
]};
const DEFAULT_TASKS:ProjectTask[]=[
 {id:'composer-install',name:'Composer install',command:'composer',args:['install','--no-interaction'],category:'composer',safe:true},
 {id:'composer-audit',name:'Composer audit',command:'composer',args:['audit','--format=plain'],category:'composer',safe:true},
 {id:'npm-install',name:'npm install',command:'npm',args:['install'],category:'node',safe:true},
 {id:'npm-test',name:'npm test',command:'npm',args:['test','--','--run'],category:'test',safe:true},
 {id:'phpunit',name:'PHPUnit',command:'php',args:['vendor/bin/phpunit'],category:'test',safe:true},
 {id:'artisan-migrate',name:'Artisan migrate',command:'php',args:['artisan','migrate','--force'],category:'framework',safe:false}
];
const SAFE_PROJECT_COMMANDS=new Set(['composer','php','npm','git','node']);
const validateProcessArguments=(args:string[])=>{if(!Array.isArray(args)||args.length>100||args.some(argument=>typeof argument!=='string'||argument.length>2048||/[\u0000\r\n]/.test(argument)))throw new Error('Gebruik maximaal 100 veilige argumenten zonder regeleinden.');return args};
const normalizeProject=(project:Project):Project=>({...project,secure:true,profile:{...DEFAULT_PROFILE,...project.profile,env:{...DEFAULT_PROFILE.env,...project.profile?.env}}});

import {ServiceRequests} from './service-requests.js';
export class RuntimeManager extends EventEmitter{
 private state:AppState;private processes=new Map<ServiceId,ChildProcess>();private phpProcesses=new Map<string,ChildProcess>();private workerProcesses=new Map<string,ChildProcess>();private cancelledOperations=new Set<string>();private dataDirectory:string;private stateFile:string;private vaultFile:string;private sessionFile:string;private allowSimulation:boolean;private bundledPackagesDirectory?:string;private projectsDirectory:string;private webRootDirectory:string;private folderMode:boolean;private secretCodec?:SecretCodec;private vaultRecords:VaultRecord[]=[];private serviceIntent:Partial<Record<ServiceId,boolean>>={};private componentPacksLoaded=false;private diagnosticsQueue:Promise<void>=Promise.resolve();
 private windowsPortSnapshot?:{checkedAt:number;owners:Promise<Map<number,WindowsPortOwner>>};
 private runningPorts=new Map<ServiceId,number>();
 private resumedMysql?:MysqlSession;
 private resumedServices=new Map<ServiceId,ResumedService[]>();
 private hasProcess(id:ServiceId){
  return this.processes.has(id)||(id==='mysql'&&!!this.resumedMysql)||this.resumedServices.has(id)||(id==='php'&&this.phpProcesses.size>0);
 }
 private workspaceTouchedAt=Date.now();
 noteWorkspaceActivity(){this.workspaceTouchedAt=Date.now()}
 private ecoInProgress=false;
 readonly commands=new ServiceRequests(()=>this.snapshot(),()=>this.emit('change',this.snapshot()));
 private changesInFlight=new Set<ServiceId>();
 private serviceRefresh?:Promise<AppState>;
 private catalogRefresh?:Promise<void>;
 private renaming=false;
 async beginRename(){
  if(this.renaming||this.closing||this.changesInFlight.size)throw Error('Wacht tot de lopende actie is afgerond.');
  this.renaming=true;
  await this.catalogRefresh?.catch(()=>{});
 }
 endRename(){this.renaming=false;this.lastCatalogAttempt=0}
 commitRename(before:Project,after:Project){
  if(!this.renaming)throw Error('Geen hernoemactie actief.');
  const index=this.state.projects.findIndex(p=>p.id===before.id&&p.path===before.path&&p.domain===before.domain);
  if(index<0)throw Error('Project is gewijzigd.');
  const previous=structuredClone({projects:this.state.projects,databases:this.state.databases,mailAddresses:this.state.mailAddresses,
   tasks:this.state.tasks,workers:this.state.workers,apiWorkspaces:this.state.apiWorkspaces,snapshots:this.state.snapshots});
  const refresh=()=>{
   this.routes=undefined;
   this.refreshProjectCertificates();this.writeVhosts();this.refreshBlueprints();
   this.persist();this.runProjectDoctor();this.emit('change',this.snapshot())
  };
  const undo=()=>{Object.assign(this.state,previous);refresh()};
  const next=structuredClone(after);delete next.siteUrl;delete next.certificate;
  const renamePath=(value:string)=>value===before.path||value.startsWith(before.path+path.sep)?next.path+value.slice(before.path.length):value;
  const mapping=new Map([[before.domain,next.domain],...(before.localAliases||[]).map(a=>[a.domain,next.localAliases?.[0]?.domain||next.domain] as [string,string])]);
  const updated=(value:string)=>{
   try{const u=new URL(value);const host=mapping.get(u.hostname);if(host){u.hostname=host;return u.href}}catch{}
   return renamePath(value)
  };
  try{
   this.state.projects[index]=next;
   if(before.profile?.databaseName&&next.profile?.databaseName){
    const db=this.state.databases.find(d=>d.name===before.profile!.databaseName);
    if(db)db.name=next.profile.databaseName;
   }
   for(const item of this.state.snapshots)if(item.projectId===next.id)item.projectName=next.name;
   for(const item of [...this.state.tasks,...this.state.workers])if(item.projectId===next.id)item.args=item.args.map(updated);
   for(const api of this.state.apiWorkspaces)if(api.projectId===next.id){
    api.baseUrl=updated(api.baseUrl);if(api.sourceFile)api.sourceFile=renamePath(api.sourceFile);
   }
   for(const mail of this.state.mailAddresses)if(mail.projectId===next.id){
    const [user,host]=mail.address.split('@');if(mapping.has(host))mail.address=user+'@'+mapping.get(host);
   }
   if(new Set(this.state.mailAddresses.map(m=>m.address.toLowerCase())).size!==this.state.mailAddresses.length)throw Error('E-mailadres bestaat al.');
   refresh();return undo;
  }catch(error){Object.assign(this.state,previous);this.persist();throw error}
 }
 private lastCatalogAttempt=0;
 private closing=false;
 private stopping=new Set<ServiceId>();
 private restartTimers=new Map<ServiceId,NodeJS.Timeout>();
 constructor(dataDirectory:string,options:{allowSimulation?:boolean;bundledPackagesDirectory?:string;projectsDirectory?:string;webRootDirectory?:string;folderMode?:boolean;secretCodec?:SecretCodec}={}){super();this.dataDirectory=path.resolve(dataDirectory);this.stateFile=path.join(this.dataDirectory,'state.json');this.vaultFile=path.join(this.dataDirectory,'vault.json');this.sessionFile=path.join(this.dataDirectory,'session.json');this.allowSimulation=options.allowSimulation??true;this.secretCodec=options.secretCodec;this.bundledPackagesDirectory=options.bundledPackagesDirectory;this.folderMode=options.folderMode??false;this.projectsDirectory=path.resolve(options.projectsDirectory??path.join(this.dataDirectory,'www'));this.webRootDirectory=path.resolve(options.webRootDirectory??path.join(this.dataDirectory,'www'));mkdirSync(this.dataDirectory,{recursive:true});mkdirSync(this.projectsDirectory,{recursive:true});mkdirSync(this.webRootDirectory,{recursive:true});const native=this.runtimeComplete();const marker=existsSync(path.join(this.dataDirectory,'runtime.json')),saved=this.loadSaved(),savedProjectsDirectory=typeof saved?.settings?.projectsDirectory==='string'?saved.settings.projectsDirectory:undefined;this.serviceIntent=saved?.serviceIntent??{};this.vaultRecords=this.loadVault();const previousSession=this.loadSession(),unclean=Boolean(previousSession&&!previousSession.cleanExit);
  this.state={services:SERVICES.map(s=>({...s,...saved?.services?.find((x:ServiceState)=>x.id===s.id),status:'stopped',health:'unknown',installed:this.binaryExists(s.id)})),projects:(saved?.projects??[]).map((project:Project,index:number)=>normalizeProject({...this.relocateFolderProject(project,savedProjectsDirectory),profile:{...DEFAULT_PROFILE,...project.profile,httpPort:project.profile?.httpPort??10080+index*2,httpsPort:project.profile?.httpsPort??10081+index*2}})),blueprints:[],branchEnvironments:saved?.branchEnvironments??[],components:[],componentPacks:COMPONENT_PACKS,runtimePackages:[],projectHealth:[],productionParity:[],preflightReports:[],testLabReports:[],secretVault:this.vaultMetadata(),portConflicts:[],portBindings:[],serviceDependencies:SERVICE_DEPENDENCIES,startProfiles:saved?.startProfiles??defaultStartProfiles(),actionOperations:(saved?.actionOperations??[]).map((item:OperationRecord)=>item.status==='running'||item.status==='queued'?{...item,status:'failed',progress:Math.min(item.progress,99),message:'Onderbroken doordat LocalDeck werd afgesloten.',updatedAt:new Date().toISOString(),finishedAt:new Date().toISOString(),canCancel:false}:item),safeChanges:saved?.safeChanges??[],runtimeLifecycle:[],engineeringReports:saved?.engineeringReports??[],apiWorkspaces:saved?.apiWorkspaces??[],apiRuns:saved?.apiRuns??[],webhookEndpoints:(saved?.webhookEndpoints??[]).map(normalizeWebhookEndpoint),webhookEvents:saved?.webhookEvents??[],workers:(saved?.workers??[]).map((item:WorkerProcessInfo)=>({...item,status:'stopped',pid:undefined,stoppedAt:new Date().toISOString()})),replayCaptures:saved?.replayCaptures??[],devDrive:{supported:false,drive:path.parse(this.projectsDirectory).root,isDevDrive:false,status:'unsupported',detail:'Nog niet gecontroleerd.',securityMode:'Windows Defender standaardbeleid',checkedAt:new Date().toISOString()},crashRecovery:{sessionId:crypto.randomUUID(),uncleanShutdownDetected:unclean,recoveredServices:[],status:unclean?'detected':'clean',detail:unclean?'De vorige LocalDeck-sessie is niet netjes afgesloten.':'Vorige sessie is netjes afgesloten.',checkedAt:new Date().toISOString()},atomicUpdate:{status:'idle',lastKnownGoodVersion:saved?.atomicUpdate?.lastKnownGoodVersion??APP_VERSION,checkedAt:new Date().toISOString(),detail:'Geen update in behandeling.',...saved?.atomicUpdate,currentVersion:APP_VERSION},releaseReadiness:{score:0,status:'warning',checkedAt:new Date().toISOString(),checks:[]},inspectorEvents:[],resourceUsage:{capturedAt:new Date().toISOString(),appMemoryMb:0,serviceMemoryMb:0,totalMemoryMb:0,processes:[]},shares:[],databases:saved?.databases??[],mailAddresses:saved?.mailAddresses??[],backups:[],snapshots:saved?.snapshots??[],tasks:(saved?.tasks??DEFAULT_TASKS).map((task:ProjectTask)=>task.id==='npm-dev'?{...task,id:'npm-test',name:'npm test',args:['test','--','--run'],category:'test'}:task),securityFindings:[],plugins:saved?.plugins??BUILT_IN_PLUGINS,repairActions:[],offlineRuntime:{status:'not-prepared',packages:0,requiredPackages:14},phpVersions:[],phpExtensions:[],installation:{status:native?'installed':'not-installed',progress:native?100:0,message:native?'Windows-runtime gereed':marker?'Runtime-installatie is onvolledig. Klik op Nu installeren om te herstellen.':'Runtime nog niet geïnstalleerd'},diagnostics:[],update:{status:'idle',...(saved?.update??{}),currentVersion:APP_VERSION,history:saved?.update?.history?.length?saved.update.history:BUILT_IN_UPDATE_HISTORY},settings:{startWithWindows:false,minimizeToTray:true,telemetry:false,privacyMode:false,language:detectedLanguage(),defaultPhpVersion:'8.5',localDomainSuffix:native&&!this.localTest?'local':'localhost',autoBackup:true,backupRetention:7,runtimeMode:'application',serviceAutoStart:true,autoRestart:true,restoreServicesAfterCrash:true,atomicUpdates:true,autoUpdateCheck:false,autoCatalogSync:false,updateChannel:APP_VERSION.includes('-')?'beta':'stable',updateFeedUrl:defaultUpdateFeedUrl(),firstRunComplete:false,backupSchedule:'daily',webControlEnabled:true,webControlPort:7331,dnsMode:'hosts',mailMode:'capture',mailMaxMessages:1000,mailMaxAgeDays:30,smtpHost:'127.0.0.1',smtpPort:1025,smtpUsername:'',requireSignedUpdates:false,trustedUpdatePublisher:'',trustedPackPublisher:'',combinedLogs:true,securityScanOnStart:true,resourceSaver:false,idleStopMinutes:0,lanSharingEnabled:false,mcpEnabled:true,offlineFirst:true,...saved?.settings,simulationMode:this.allowSimulation&&!native,dataDirectory:this.dataDirectory,projectsDirectory:this.projectsDirectory,folderMode:this.folderMode},logs:[]};
  if([OFFICIAL_STABLE_UPDATE_FEED,OFFICIAL_BETA_UPDATE_FEED].includes(this.state.settings.updateFeedUrl))this.state.settings.updateFeedUrl=this.state.settings.updateChannel==='beta'?OFFICIAL_BETA_UPDATE_FEED:OFFICIAL_STABLE_UPDATE_FEED;
  // A manual check belongs to this session. Never reuse download state or links from older versions.
  this.state.settings.autoUpdateCheck=false;
  const prior=this.state.update;
  const sameVersion=saved?.update?.currentVersion===APP_VERSION;
  this.state.update={
   status:'idle',currentVersion:APP_VERSION,showPopup:false,
   history:sameVersion?prior.history:[bundledRelease,...prior.history.filter(item=>item.version!==APP_VERSION)].slice(0,25),
   ...(sameVersion?{latestVersion:prior.latestVersion,checkedAt:prior.checkedAt}:{})
  };
  this.state.settings.interfaceMode=this.state.settings.interfaceMode??'simple';
  this.refreshPhpPackages();
  this.state.services.find(service=>service.id==='php')!.version=this.state.settings.defaultPhpVersion;
  this.relocateNativeConfiguration();const projectsChanged=this.syncFolderProjects();this.configurePhpMyAdminAutoLogin();this.refreshPhpExtensions();this.refreshBackups();this.refreshSnapshots();this.refreshOfflineRuntime();this.refreshComponents();this.refreshComponentPacks();this.refreshBlueprints();this.refreshRuntimeLifecycle();this.refreshResources();this.writeLandingMetadata();if(this.managedSites&&native||this.folderMode){this.writeVhosts();this.persist()}else if(projectsChanged)this.persist();this.runProjectDoctor();this.assessReleaseReadiness();
  this.log('info','Systeem',native?'Native Windows-runtime gevonden.':this.state.settings.simulationMode?'Veilige simulatiemodus actief.':this.state.installation.message);void this.runDiagnostics();
 }
 private runtimeComplete(){const r=this.dataDirectory;return[path.join(r,'runtime.json'),path.join(r,'apache','bin','httpd.exe'),path.join(r,'php','php.exe'),path.join(r,'php','php-cgi.exe'),path.join(r,'mysql','bin','mysqld.exe'),path.join(r,'phpmyadmin','index.php'),path.join(r,'mailpit','mailpit.exe'),path.join(r,'redis','redis-server.exe')].every(existsSync)}
 private get localTest(){return existsSync(path.join(this.dataDirectory,'..','localdeck-test.json'))}
 private get sharedProjectPorts(){return this.folderMode&&this.state.services.some(s=>s.id==='apache'&&s.port===80)}
 get sharedHttpsPort(){return this.localTest&&this.state.services.find(s=>s.id==='apache')?.port===18080?18443:443}
 get localHttpsConfigured(){return existsSync(path.join(this.dataDirectory,'certs','local-ca-trusted.json'))}
 private homeCertificate(){
  const certificate=path.join(this.dataDirectory,'certs','localdeck.pem'),key=path.join(this.dataDirectory,'certs','localdeck-key.pem');
  return (this.sharedHttpsPort===18443||this.state.services.some(s=>s.id==='apache'&&s.port===80))&&existsSync(certificate)&&existsSync(key)
   ?{certificate:certificate.replace(/\\/g,'/'),key:key.replace(/\\/g,'/')}:undefined;
 }
 private sharedHttps(){
  return !!this.homeCertificate()||this.state.projects.some(project=>{
   if(!project.secure||project.profile?.isolated)return false;
   const files=this.certificatePaths(project);
   return existsSync(files.certificateFile)&&existsSync(files.keyFile);
  });
 }
 get interfaceLanguage(){return this.state.settings.language}
 private relocateNativeConfiguration(){
  const slash=(value:string)=>path.resolve(value).replace(/\\/g,'/'),apacheConfig=path.join(this.dataDirectory,'apache','conf','httpd-localdeck.conf');
  const apacheCurrent=readTextIfPresent(apacheConfig);
  if(apacheCurrent!==undefined){
   const serverRoot=slash(path.join(this.dataDirectory,'apache')),documentRoot=slash(this.webRootDirectory),errorLog=slash(path.join(this.dataDirectory,'apache-error.log')),sslCache=slash(path.join(this.dataDirectory,'sslcache'));
   const relocated=reconcileApacheListen(apacheCurrent,this.state.services.find(service=>service.id==='apache')?.port??80)
    .replace(/^ServerRoot\s+"[^"]*"\s*$/m,`ServerRoot "${serverRoot}"`)
    .replace(/^DocumentRoot\s+"[^"]*"\s*$/m,`DocumentRoot "${documentRoot}"`)
    .replace(/^<Directory\s+"[^"]*">\s*$/m,`<Directory "${documentRoot}">`)
    .replace(/^ErrorLog\s+"[^"]*"\s*$/m,`ErrorLog "${errorLog}"`)
    .replace(/^SSLSessionCache\s+"shmcb:[^"]*"\s*$/m,`SSLSessionCache "shmcb:${sslCache}(512000)"`);
   if(relocated!==apacheCurrent)writeFileSync(apacheConfig,relocated);
  }
  const mysqlConfig=path.join(this.dataDirectory,'my.ini');
  const mysqlCurrent=readTextIfPresent(mysqlConfig);
  if(mysqlCurrent!==undefined){
   const relocated=localMysqlProfile(mysqlCurrent)
    .replace(/^basedir=.*$/m,`basedir=${slash(path.join(this.dataDirectory,'mysql'))}`)
    .replace(/^datadir=.*$/m,`datadir=${slash(path.join(this.dataDirectory,'mysql-data'))}`);
   if(relocated!==mysqlCurrent)writeFileSync(mysqlConfig,relocated);
  }
 }
 private stateStore?:RuntimeStateStore;
 private stateMirrorWarning=false;
 private loadSaved():any{
  this.stateStore??=new RuntimeStateStore(this.stateFile);
  return this.stateStore.load();
 }
 private loadVault():VaultRecord[]{try{const value=JSON.parse(readFileSync(this.vaultFile,'utf8').replace(/^\uFEFF/,''));return Array.isArray(value)?value.filter(item=>item&&typeof item.key==='string'&&typeof item.encryptedValue==='string'):[]}catch{return[]}}
 private loadSession():any{try{return JSON.parse(readFileSync(this.sessionFile,'utf8').replace(/^\uFEFF/,''))}catch{return null}}
 private vaultMetadata():SecretMetadata[]{return this.vaultRecords.map(({encryptedValue,...item})=>item)}
 private saveVault(){const tmp=`${this.vaultFile}.tmp`;writeFileSync(tmp,JSON.stringify(this.vaultRecords,null,2),{encoding:'utf8',mode:0o600});renameSync(tmp,this.vaultFile);this.state.secretVault=this.vaultMetadata()}
 private publicEnvironment(environment:Record<string,string>={}){return Object.fromEntries(Object.entries(environment).filter(([key])=>!/password|passwd|secret|token|api[_-]?key|private[_-]?key/i.test(key)))}
 private runtimeEnvironment(projectId?:string){const values:Record<string,string>={};if(!this.secretCodec?.available())return values;for(const item of this.vaultRecords)if(!item.projectId||item.projectId===projectId)try{values[item.key]=this.secretCodec.decrypt(item.encryptedValue)}catch{this.log('warning','Secret Vault',`${item.key} kon niet voor het proces worden ontsleuteld.`)}return values}
 private relocateFolderProject(project:Project,savedProjectsDirectory?:string){if(!this.folderMode||!savedProjectsDirectory)return project;const relative=path.relative(path.resolve(savedProjectsDirectory),path.resolve(project.path));if(!relative||relative.startsWith('..')||path.isAbsolute(relative))return project;const projectPath=path.join(this.projectsDirectory,relative);if(!existsSync(projectPath))return project;const oldRoot=path.resolve(project.path),oldDocumentRoot=path.resolve(project.documentRoot||project.path),documentRelative=path.relative(oldRoot,oldDocumentRoot),documentRoot=!documentRelative.startsWith('..')&&!path.isAbsolute(documentRelative)?path.join(projectPath,documentRelative):projectPath;return{...project,path:projectPath,documentRoot}}
 private localDomain(slug:string){return`${slug}.${this.state.settings.localDomainSuffix}`}
 private certificatePaths(project:Project){const directory=path.join(this.dataDirectory,'certs','projects',project.id);return{directory,certificateFile:path.join(directory,'certificate.pem'),keyFile:path.join(directory,'private-key.pem')}}
 private refreshProjectCertificates(){for(const project of this.state.projects){const files=this.certificatePaths(project),active=project.secure&&existsSync(files.certificateFile)&&existsSync(files.keyFile);project.certificate={status:project.secure?active?'active':'missing':'disabled',...(active?{certificateFile:files.certificateFile,keyFile:files.keyFile}:{})}}}
 refreshProjectConfiguration(){this.refreshProjectCertificates();this.writeVhosts();this.runProjectDoctor();this.persist();this.emit('change',this.snapshot());return this.snapshot()}
 private get managedSites(){return this.folderMode||this.projectsDirectory===path.join(this.dataDirectory,'www')&&this.webRootDirectory===this.projectsDirectory&&!this.state.settings.simulationMode}
 private syncFolderProjects(){if(this.renaming||!this.managedSites||!existsSync(this.projectsDirectory))return false;try{plainPath(this.projectsDirectory)}catch{return false}let changed=false;for(const entry of readdirSync(this.projectsDirectory,{withFileTypes:true})){if(!entry.isDirectory()||entry.isSymbolicLink()||entry.name.startsWith('.'))continue;const projectPath=path.join(this.projectsDirectory,entry.name),key=path.resolve(projectPath).toLowerCase();if(this.state.projects.some(project=>path.resolve(project.path).toLowerCase()===key))continue;try{plainPath(projectPath);plainPath(path.join(projectPath,'public'))}catch{continue}const detected=this.detectProject(projectPath),hasEntry=['index.php','index.html','composer.json','wp-config.php'].some(file=>existsSync(path.join(projectPath,file)))||existsSync(path.join(projectPath,'public','index.php'));if(!hasEntry)continue;const baseSlug=entry.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'website';let slug=baseSlug,suffix=2;while(this.state.projects.some(project=>project.domain===this.localDomain(slug)||project.localAliases?.some(a=>a.domain===this.localDomain(slug))))slug=`${baseSlug}-${suffix++}`;let httpPort=this.localTest&&!this.sharedProjectPorts?14080:10080;const used=new Set([...this.state.services.map(service=>service.port),...this.state.projects.flatMap(project=>[project.profile?.httpPort,project.profile?.httpsPort])].filter((port):port is number=>Boolean(port)));while(used.has(httpPort)||used.has(httpPort+1))httpPort+=2;this.state.projects.push(normalizeProject({id:crypto.randomUUID(),name:entry.name,path:projectPath,documentRoot:detected.documentRoot,domain:this.localDomain(slug),phpVersion:this.state.settings.defaultPhpVersion,secure:this.state.settings.localDomainSuffix==='local'&&this.localHttpsConfigured,createdAt:new Date().toISOString(),template:detected.template,profile:{...DEFAULT_PROFILE,isolated:this.localTest&&!this.sharedProjectPorts,httpPort,httpsPort:httpPort+1}}));changed=true}return changed}
 private persist(){const clean={services:this.state.services.map(({status,health,pid,error,...s})=>s),serviceIntent:this.serviceIntent,projects:this.state.projects,branchEnvironments:this.state.branchEnvironments,databases:this.state.databases,mailAddresses:this.state.mailAddresses,snapshots:this.state.snapshots,tasks:this.state.tasks,plugins:this.state.plugins,atomicUpdate:this.state.atomicUpdate,update:{...this.state.update,showPopup:false},startProfiles:this.state.startProfiles,actionOperations:this.state.actionOperations.slice(0,100),safeChanges:this.state.safeChanges.slice(0,100),engineeringReports:this.state.engineeringReports.slice(0,100),apiWorkspaces:this.state.apiWorkspaces,apiRuns:this.state.apiRuns.slice(0,100),webhookEndpoints:this.state.webhookEndpoints,webhookEvents:this.state.webhookEvents.slice(0,200),workers:this.state.workers.map(({pid,...worker})=>({...worker,status:'stopped' as const})),replayCaptures:this.state.replayCaptures.slice(0,100),settings:this.state.settings};
  const mirrored=this.stateStore!.save(clean);
  if(!mirrored&&!this.stateMirrorWarning){
   this.log('warning','LocalDeck',this.interfaceLanguage==='en'
    ?'Workspace saved, but updating state.recovery.json failed. Check free space and permissions.'
    :'Werkruimte opgeslagen, maar state.recovery.json bijwerken is mislukt. Controleer vrije ruimte en schrijfrechten.');
  }
  this.stateMirrorWarning=!mirrored;
 }
 private routes?:LocalRoutes;
 // Background service timers only need three flags, not a deep copy of the
 // workspace, new certificate stats and a route lookup for every project.
 get serviceObservation(){
  const {runtimeMode:mode,simulationMode:simulation,resourceSaver:saver}=this.state.settings;
  return {mode,simulation,saver};
 }
 snapshot():AppState{
  this.refreshProjectCertificates();
  const copy=structuredClone(this.state);
  copy.projects=copy.projects.map(p=>structuredClone(this.effectiveProject(p)));
  this.routes??=new LocalRoutes(this.dataDirectory);
  const port=copy.services.find(s=>s.id==='apache')?.port;
  for(const p of copy.projects)p.siteUrl=addressForProject(p,this.routes.verified(p),port,this.sharedHttpsPort);
  for(const service of copy.services){
   const pending=this.commands.pending(service.id);
   if(pending)service.pending=pending;
   else delete service.pending;
  }
  return copy;
 }
 reloadPersistedState(){const saved=this.loadSaved();if(!saved)return this.snapshot();for(const service of this.state.services){const persisted=saved.services?.find((item:ServiceState)=>item.id===service.id);if(persisted)Object.assign(service,{port:persisted.port,version:persisted.version,installed:this.binaryExists(service.id)})}this.serviceIntent=saved.serviceIntent??this.serviceIntent;this.state.projects=(saved.projects??this.state.projects).map((project:Project,index:number)=>normalizeProject({...this.relocateFolderProject(project,saved.settings?.projectsDirectory),profile:{...DEFAULT_PROFILE,...project.profile,httpPort:project.profile?.httpPort??10080+index*2,httpsPort:project.profile?.httpsPort??10081+index*2}}));this.state.branchEnvironments=saved.branchEnvironments??this.state.branchEnvironments;this.state.databases=saved.databases??this.state.databases;this.state.mailAddresses=saved.mailAddresses??this.state.mailAddresses;this.state.snapshots=saved.snapshots??this.state.snapshots;this.state.tasks=saved.tasks??this.state.tasks;this.state.plugins=saved.plugins??this.state.plugins;this.state.startProfiles=saved.startProfiles??this.state.startProfiles;this.state.actionOperations=saved.actionOperations??this.state.actionOperations;this.state.safeChanges=saved.safeChanges??this.state.safeChanges;this.state.engineeringReports=saved.engineeringReports??this.state.engineeringReports;this.state.apiWorkspaces=saved.apiWorkspaces??this.state.apiWorkspaces;this.state.apiRuns=saved.apiRuns??this.state.apiRuns;this.state.webhookEndpoints=(saved.webhookEndpoints??this.state.webhookEndpoints).map(normalizeWebhookEndpoint);this.state.webhookEvents=saved.webhookEvents??this.state.webhookEvents;this.state.replayCaptures=saved.replayCaptures??this.state.replayCaptures;this.state.atomicUpdate={...this.state.atomicUpdate,...saved.atomicUpdate,currentVersion:APP_VERSION};this.vaultRecords=this.loadVault();this.state.secretVault=this.vaultMetadata();const native=this.runtimeComplete();this.state.settings={...this.state.settings,...saved.settings,simulationMode:this.allowSimulation&&!native,dataDirectory:this.dataDirectory,projectsDirectory:this.projectsDirectory,folderMode:this.folderMode};const projectsChanged=this.syncFolderProjects(),phpService=this.state.services.find(service=>service.id==='php');if(phpService)phpService.version=this.state.settings.defaultPhpVersion;if(this.state.installation.status!=='installing')this.state.installation={status:native?'installed':'not-installed',progress:native?100:0,message:native?'Windows-runtime gereed':'Runtime ontbreekt of is onvolledig. Klik op Nu installeren.'};this.state.phpVersions.forEach(version=>version.active=version.version===this.state.settings.defaultPhpVersion);this.refreshPhpExtensions();this.refreshBackups();this.refreshSnapshots();this.refreshOfflineRuntime();this.refreshComponents();this.refreshComponentPacks();this.refreshBlueprints();this.refreshRuntimeLifecycle();this.refreshResources();this.runProjectDoctor();this.assessReleaseReadiness();if(projectsChanged){this.writeVhosts();this.persist()}this.emit('change',this.snapshot());return this.snapshot()}
 private log(level:LogEntry['level'],source:string,message:string){if(!message)return;this.state.logs.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),level,source,message:message.slice(0,3000)});this.state.logs=this.state.logs.slice(0,500);this.emit('change',this.snapshot())}
 private binaryPath(id:ServiceId){const r=this.dataDirectory,selectedPhp=this.state?.settings?.defaultPhpVersion??'8.5',phpDir=existsSync(path.join(r,`php-${selectedPhp}`))?path.join(r,`php-${selectedPhp}`):path.join(r,'php');return id==='apache'?path.join(r,'apache','bin','httpd.exe'):id==='php'?path.join(phpDir,'php-cgi.exe'):id==='mysql'?path.join(r,'mysql','bin','mysqld.exe'):id==='phpmyadmin'?path.join(phpDir,'php.exe'):id==='mail'?path.join(r,'mailpit','mailpit.exe'):path.join(r,'redis','redis-server.exe')}
 private phpTrials=new Map<string,PhpConfig>();
 private extraPhp=new Map<string,string>();
 refreshPhpPackages(){
  const extras=listExtraPhp(this.dataDirectory);
  this.extraPhp=new Map(extras.map(x=>[x.version,x.dir]));
  // The installer can add bundled binaries after the dashboard has opened.
  this.state.phpVersions=['8.2','8.3','8.4','8.5','8.6'].map(version=>({
   version,active:version===this.state.settings.defaultPhpVersion,
   installed:existsSync(path.join(this.dataDirectory,`php-${version}`,'php.exe'))||
    version==='8.5'&&existsSync(path.join(this.dataDirectory,'php','php.exe'))
  }));
  for(const {version} of extras)this.state.phpVersions.push({version,installed:true,active:false});
 }
 private effectiveProject(p:Project):Project{
  const c=this.phpTrials.get(p.id);
  return c?{...p,phpVersion:c.version,phpFollow:c.follow,phpConfig:c}:p;
 }
 projectPhpEnv(id:string):Record<string,string>{
  const base=this.state.projects.find(p=>p.id===id);
  if(!base)throw Error('Project niet gevonden.');
  const p=this.effectiveProject(base);
  return {PHPRC:p.phpConfig?siteIni(this.dataDirectory,id,p.phpVersion):this.phpDirectory(p.phpVersion),PHP_INI_SCAN_DIR:'',XDEBUG_CONFIG:'',XDEBUG_MODE:p.phpConfig?.xdebug?'debug':'off'};
 }
 setPhpTrial(id:string,config?:PhpConfig){
  const p=this.state.projects.find(item=>item.id===id);
  if(!p)throw Error('Project niet gevonden.');
  const selected=config?.version??p.phpVersion;
  if(!this.state.phpVersions.some(v=>v.version===selected&&v.installed))throw Error('PHP niet beschikbaar.');
  if(!this.state.settings.simulationMode)activatePhp(this.dataDirectory,id,selected,this.phpDirectory(selected),config??p.phpConfig);
  if(config)this.phpTrials.set(id,config);else this.phpTrials.delete(id);
  this.emit('change',this.snapshot());
 }
 cancelPhpTrials(){for(const id of this.phpTrials.keys()){
  if(this.state.projects.some(p=>p.id===id))this.setPhpTrial(id);
  else this.phpTrials.delete(id);
 }}
 commitPhp(id:string,config:PhpConfig,previous:PhpConfig){
  const p=this.state.projects.find(item=>item.id===id);
  if(!p||!this.phpTrials.has(id))throw Error('PHP-wijziging niet actief.');
  const old=structuredClone(p);
  this.phpTrials.delete(id);
  p.phpHistory=[{at:new Date().toISOString(),config:previous},...p.phpHistory??[]].slice(0,12);
  p.phpVersion=config.version;p.phpFollow=config.follow;p.phpConfig=config;
  try{
   this.writeProjectManifest(id);
   this.writeVhosts();this.refreshComponents();this.refreshRuntimeLifecycle();this.refreshBlueprints();
   this.persist();
  }catch(e){
   this.state.projects[this.state.projects.indexOf(p)]=old;
   this.setPhpTrial(id);
   throw e;
  }
  this.log('success','PHP Manager',p.name+' · PHP '+config.version);
  this.emit('change',this.snapshot());
 }
 private phpDirectory(version:string){const extra=this.extraPhp.get(version);if(extra)return extra;if(!phpKey(version))throw Error('PHP-versie ongeldig.');const current=path.join(this.dataDirectory,'php'),versioned=path.join(this.dataDirectory,`php-${version}`);if(version==='8.5'&&existsSync(path.join(current,'php-cgi.exe')))return current;return existsSync(path.join(versioned,'php-cgi.exe'))?versioned:versioned}
 private phpPort(version:string){const base=this.state.services.find(service=>service.id==='php')?.port??9000;if(version===this.state.settings.defaultPhpVersion)return base;const versions=this.state.phpVersions.map(v=>v.version);return base+10+Math.max(0,versions.indexOf(version))}
 private binaryExists(id:ServiceId){if(id==='phpmyadmin')return existsSync(this.binaryPath(id))&&existsSync(path.join(this.dataDirectory,'phpmyadmin','index.php'));return existsSync(this.binaryPath(id))}
 invalidatePortInspection(){this.windowsPortSnapshot=undefined}
 private listenerSnapshot(){
  if(process.platform!=='win32'||this.state.settings.simulationMode)return Promise.resolve(new Map<number,WindowsPortOwner>());
  if(!this.windowsPortSnapshot||Date.now()-this.windowsPortSnapshot.checkedAt>2500){
   const owners=readWindowsListeners().catch(()=>new Map<number,WindowsPortOwner>());
   this.windowsPortSnapshot={checkedAt:Date.now(),owners};
  }
  return this.windowsPortSnapshot.owners;
 }
 private ownedListener(id:ServiceId,owner?:WindowsPortOwner,version=this.state.settings.defaultPhpVersion){
  const child=id==='php'?this.phpProcesses.get(version):this.processes.get(id);
  const winService=this.state.settings.runtimeMode==='windows-service',pool=id==='php'&&version!==this.state.settings.defaultPhpVersion?'php'+version.replace('.',''):id;
  const wrapper=winService?path.join(this.dataDirectory,'services','LocalDeck-'+pool+'.exe'):undefined;
  if(!winService&&id==='mysql'&&this.resumedMysql)return matchesMysqlSession(this.dataDirectory,this.resumedMysql,owner);
  const resumed=this.resumedServices.get(id)?.find(item=>id!=='php'||item.version===version);
  if(!winService&&resumed)return matchesReceipt(resumed,owner);
  const exe=id==='php'?path.join(this.phpDirectory(version),'php-cgi.exe'):this.binaryPath(id);
  return matchesServiceOwner(owner,exe,child?.exitCode===null?child.pid:undefined,wrapper);
 }
 private async assertHealthy(service:ServiceState,child:ChildProcess,port:number,version?:string){
  const id=service.id,label=version?'PHP '+version:service.name;
  if(child.exitCode!==null||!await this.waitForPort(port,32,child))throw new Error(label+' reageert niet op poort '+port+'. Controleer het logboek en de poorteigenaar.');
  this.invalidatePortInspection();
  const owner=(await this.listenerSnapshot()).get(port);
  if(!this.ownedListener(id,owner,version))throw new Error(label+': de eigenaar van poort '+port+' is niet het verwachte LocalDeck-proces. Controleer de poort.');
  for(let attempt=0;attempt<3;attempt++){
   if(child.exitCode!==null)break;
   if(await probeService(id,port)){
    if(id==='mysql'&&child.pid&&child.exitCode===null&&this.processes.get(id)===child){
     try{saveMysqlSession(this.dataDirectory,port,child.pid,owner!)}
     catch{this.log('warning','MySQL','Procesgegevens voor sessieherstel konden niet worden bewaard.')}
    }else if(id!=='mysql'&&child.pid&&child.exitCode===null){
     const endpoint=this.endpoints(service).find(item=>item.port===port&&item.version===version);
     if(endpoint)try{writeServiceReceipt(this.dataDirectory,endpoint,child.pid,owner!)}
     catch{this.log('warning',service.name,'Procesgegevens voor sessieherstel konden niet worden bewaard.')}
    }
    return owner!.pid;
   }
   await new Promise(resolve=>setTimeout(resolve,200));
  }
  throw new Error(label+' luistert op '+port+' maar de protocolcontrole is mislukt. Controleer het logboek.');
 }
 private async portOccupancy(port:number){const owner=this.state.settings.simulationMode?undefined:(await this.listenerSnapshot()).get(port);return{occupied:Boolean(owner)||await this.portReachable(port),owner}}
 private async portFree(port:number){return!(await this.portOccupancy(port)).occupied}
 private async portReachable(port:number){return new Promise<boolean>(resolve=>{let finished=false;const socket=createConnection({host:'127.0.0.1',port}),finish=(reachable:boolean)=>{if(finished)return;finished=true;socket.destroy();resolve(reachable)};socket.setTimeout(1200,()=>finish(false));socket.once('connect',()=>finish(true));socket.once('error',()=>finish(false))})}
 private async waitForPort(port:number,attempts=32,child?:ChildProcess){for(let attempt=0;attempt<attempts;attempt++){if(child&&(!child.pid||child.exitCode!==null||child.signalCode!==null))return false;if(await this.portReachable(port))return true;await new Promise(resolve=>setTimeout(resolve,250))}return false}
 private storageSafety(){const resolved=path.resolve(this.dataDirectory),cloud=/(?:^|[\\/])(onedrive|dropbox|google drive)(?:[\\/]|$)/i.test(resolved),network=resolved.startsWith('\\\\'),root=path.parse(resolved).root.toLowerCase()===resolved.toLowerCase();let writable=true,freeBytes=0;try{accessSync(resolved,constants.W_OK)}catch{writable=false}try{const storage=statfsSync(resolved);freeBytes=Number(storage.bavail)*Number(storage.bsize)}catch{}return{resolved,writable,freeBytes,risky:cloud||network||root,reason:cloud?'De gegevensmap staat in een synchronisatiemap; databasebestanden kunnen conflicteren.':network?'De gegevensmap staat op een netwerkpad; lokale databases horen op een lokale schijf.':root?'Gebruik geen volledige schijf als gegevensmap.':'Lokale map zonder bekende synchronisatie- of netwerkrisico’s.'}}
 runDiagnostics(){const run=async()=>{this.invalidatePortInspection();const checks:Diagnostic[]=[],storage=this.storageSafety(),freeGb=storage.freeBytes/1024/1024/1024;checks.push({id:'platform',label:'Windows x64',status:process.platform==='win32'&&process.arch==='x64'?'ok':'error',detail:`${process.platform} ${process.arch}`,fixable:false});checks.push({id:'runtime',label:'Native runtime',status:existsSync(path.join(this.dataDirectory,'runtime.json'))?'ok':'warning',detail:existsSync(path.join(this.dataDirectory,'runtime.json'))?'Geïnstalleerd':'Nog niet geïnstalleerd',fixable:true});checks.push({id:'write-access',label:'Schrijfrechten gegevensmap',status:storage.writable?'ok':'error',detail:storage.writable?'LocalDeck kan veilig naar de gegevensmap schrijven.':'De gegevensmap is alleen-lezen of niet toegankelijk.',fixable:false});checks.push({id:'data-path',label:'Veilige gegevenslocatie',status:storage.risky?'warning':'ok',detail:storage.reason,fixable:false});checks.push({id:'disk-space',label:'Vrije schijfruimte',status:freeGb>=5?'ok':freeGb>=1?'warning':'error',detail:storage.freeBytes?`${freeGb.toFixed(1)} GB beschikbaar; minimaal 1 GB en aanbevolen 5 GB.`:'Vrije ruimte kon niet worden vastgesteld.',fixable:false});for(const service of this.state.services){const info=await this.inspectPort(service.id),owner=[info.ownerName,info.ownerPid?`PID ${info.ownerPid}`:''].filter(Boolean).join(' · ');checks.push({id:`port-${service.id}`,label:`Poort ${info.port} (${service.name})`,status:info.status==='occupied'?'warning':'ok',detail:info.status==='free'?'Beschikbaar':info.status==='localdeck'?'In gebruik door LocalDeck':`Extern in gebruik${owner?` door ${owner}`:''}`,fixable:info.status==='occupied'})}this.state.diagnostics=checks;this.emit('change',this.snapshot());return this.snapshot()};const result=this.diagnosticsQueue.then(run,run);this.diagnosticsQueue=result.then(()=>undefined,()=>undefined);return result}
 async installRuntime(scriptPath:string,packageDirectory?:string){
  if(this.state.installation.status==='installing')throw new Error('Installatie is al bezig.');
  this.state.installation={status:'installing',progress:2,message:'Installer voorbereiden',startedAt:new Date().toISOString()};this.emit('change',this.snapshot());
  const args=['-NoLogo','-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',scriptPath,'-InstallDir',this.dataDirectory];if(packageDirectory)args.push('-PackageDir',packageDirectory);
  const child=spawn('powershell.exe',args,{windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']});let step=5,lastMessage='';
  const consume=(d:unknown)=>{const lines=String(d).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);for(const line of lines){lastMessage=line;step=Math.min(94,step+4);this.state.installation.progress=step;this.state.installation.message=line;this.log('info','Installer',line)}};
  child.stdout.on('data',consume);child.stderr.on('data',consume);
  return new Promise<AppState>((resolve,reject)=>{child.once('error',error=>{this.state.installation={status:'failed',progress:0,message:`Installer kon niet starten: ${error.message}`,finishedAt:new Date().toISOString()};reject(new Error(this.state.installation.message))});child.on('exit',async code=>{if(code===0&&this.runtimeComplete()){this.state.installation={status:'installed',progress:100,message:'Runtime geïnstalleerd',finishedAt:new Date().toISOString()};this.state.settings.simulationMode=false;this.state.services.forEach(s=>s.installed=this.binaryExists(s.id));this.refreshPhpPackages();this.refreshPhpExtensions();this.refreshComponents();this.refreshRuntimeLifecycle();this.configurePhpMyAdminAutoLogin();this.writeVhosts();this.writeLandingMetadata();this.persist();await this.runDiagnostics();this.log('success','Installer','Native Windows-runtime is gereed.');resolve(this.snapshot())}else{const detail=lastMessage?`: ${lastMessage}`:'';this.state.installation={status:'failed',progress:0,message:`Installatie afgebroken (code ${code??'onbekend'})${detail}`,finishedAt:new Date().toISOString()};this.log('error','Installer',this.state.installation.message);reject(new Error(this.state.installation.message))}})})
  }
 async setRenameApache(active:boolean){
  if(!this.renaming)throw Error('Geen hernoemactie actief.');
  const apache=this.state.services.find(s=>s.id==='apache');
  if(!apache)throw Error('Apache ontbreekt.');
  if((apache.status==='running')!==active)await this.toggleService('apache',true);
 }
 // No credentials until the prior launch, executable, listener, MySQL greeting
 // and PID file in our data directory have all been confirmed, including a
 // fresh process snapshot after probing. Never adopt based on an exe alone.
 private async reconnectMysql(service:ServiceState){
  if(this.closing||this.hasProcess('mysql')||this.state.settings.runtimeMode!=='application'||this.state.settings.simulationMode)return false;
  const session=readMysqlSession(this.dataDirectory);
  if(!session||session.port!==service.port)return false;
  // Only the foreground session that holds the single-instance lock can
  // resume a database. CLI and MCP managers never call beginSession().
  if(this.loadSession()?.sessionId!==this.state.crashRecovery.sessionId)return false;
  const matches=async()=>{
   const owner=(await this.listenerSnapshot()).get(session.port);
   return !this.closing&&!this.hasProcess('mysql')&&this.state.settings.runtimeMode==='application'&&
    this.loadSession()?.sessionId===this.state.crashRecovery.sessionId&&
    canResumeMysql(this.dataDirectory,session,service.port,owner);
  };
  if(!await matches()||!await probeService('mysql',session.port))return false;
  this.invalidatePortInspection();
  if(!await matches())return false;
  this.resumedMysql=session;
  this.runningPorts.set('mysql',session.port);
  service.pid=session.pid;service.status='running';service.health='healthy';delete service.error;
  this.log('success','MySQL','Opnieuw verbonden met de eigen MySQL-server op poort '+session.port+' · PID '+session.pid+'.');
  return true;
 }
 private endpoints(service:ServiceState):ServiceEndpoint[]{
  const {id,port}=service;
  if(id==='mysql')return [];
  if(id!=='php')return [{id,port,exe:this.binaryPath(id)}];
  return [...new Set([this.state.settings.defaultPhpVersion,...this.state.projects.map(p=>p.phpVersion)])].map(version=>({
   id,version,exe:path.join(this.phpDirectory(version),'php-cgi.exe'),port:this.phpPort(version)
  }));
 }
 private async reconnectService(service:ServiceState){
  const {id,port}=service;
  if(id==='mysql')return this.reconnectMysql(service);
  const current=()=>!this.closing&&!this.hasProcess(id)&&this.state.settings.runtimeMode==='application'&&
   !this.state.settings.simulationMode&&service.port===port&&this.loadSession()?.sessionId===this.state.crashRecovery.sessionId;
  if(!current())return false;
  const endpoints=this.endpoints(service);
  const owners=await this.listenerSnapshot();
  const verified:ResumedService[]=[];
  for(const endpoint of endpoints){
   const session=previousService(this.dataDirectory,endpoint,owners.get(endpoint.port));
   if(!session)return false;
   verified.push(session);
  }
  if(!(await Promise.all(verified.map(item=>probeService(id,item.port)))).every(Boolean))return false;
  this.invalidatePortInspection();
  const fresh=await this.listenerSnapshot();
  if(!current()||JSON.stringify(endpoints)!==JSON.stringify(this.endpoints(service))||
   !verified.every(item=>matchesReceipt(item,fresh.get(item.port))&&fresh.get(item.port)?.address==='127.0.0.1'))return false;
  this.resumedServices.set(id,verified);
  this.runningPorts.set(id,port);
  service.pid=verified[0].pid;service.status='running';service.health='healthy';delete service.error;
  this.log('success',service.name,'Opnieuw verbonden met de eigen service op poort '+port+' · PID '+service.pid+'.');
  return true;
 }
 // An identical executable without verified ownership is never sufficient.
 private async separateProcess(id:ServiceId){
  if((id!=='apache'&&id!=='mysql')||this.state.settings.simulationMode)return;
  const expected=path.win32.normalize(this.binaryPath(id)).toLowerCase();
  for(const [port,owner] of await this.listenerSnapshot()){
   if(!owner.path||path.win32.normalize(owner.path).toLowerCase()!==expected||this.ownedListener(id,owner))continue;
   return (id==='apache'?'Apache':'MySQL')+' uit deze LocalDeck-map draait al los op poort '+port+' (PID '+owner.pid+'). Sluit die instantie eerst normaal af. De poort is niet gewijzigd.';
  }
 }
 // Unlike normal startup, a route check must never regenerate the files being tested.
 async checkApacheRoutes():Promise<void>{
  if(this.state.settings.simulationMode)return;
  const exe=plainPath(this.binaryPath('apache'));
  const config=plainPath(path.join(this.dataDirectory,'apache','conf','httpd-localdeck.conf'));
  try{
   await promisify(execFile)(exe,['-f',config,'-DFOREGROUND','-t'],{cwd:path.dirname(exe),windowsHide:true,timeout:15000});
  }catch(error){
   const detail=(error as {stderr?:string}).stderr?.trim().slice(0,1000);
   throw Error('Apache-configuratie kon niet worden gevalideerd.'+(detail?' '+detail:''));
  }
 }

 async reloadApacheRoutes():Promise<void>{
  if(this.state.settings.simulationMode)return;
  if(this.state.settings.runtimeMode!=='application')throw Error('Gebruik Windows-servicebeheer voor Apache.');
  const service=this.state.services.find(s=>s.id==='apache');
  if(!service||this.closing||this.renaming||this.stopping.has('apache')||this.changesInFlight.has('apache')||this.commands.pending('apache'))
   throw Error('Wacht tot de lopende Apache-wijziging is afgerond.');
  const {port}=service,child=this.processes.get('apache'),resumed=this.resumedServices.get('apache')?.[0];
  const current=()=>!this.closing&&!this.stopping.has('apache')&&service.status==='running'&&service.port===port&&
   this.runningPorts.get('apache')===port&&this.state.settings.runtimeMode==='application'&&!this.state.settings.simulationMode&&
   (child?this.processes.get('apache')===child&&child.exitCode===null&&child.signalCode===null:
    !!resumed&&this.resumedServices.get('apache')?.[0]===resumed);
  const fresh=()=>{this.invalidatePortInspection();return this.listenerSnapshot()};
  this.changesInFlight.add('apache');
  try{
   await this.checkApacheRoutes();
   if(service.status==='stopped'&&!this.hasProcess('apache'))return;
   const endpoint=this.endpoints(service)[0],rootPid=child?.pid??resumed?.rootPid;
   const owners=await fresh(),owner=owners.get(port);
   const before=owner&&rootPid?serviceIdentity(endpoint,rootPid,owner):undefined;
   if(!current()||!owner||!before||(resumed&&!matchesReceipt(resumed,owner))||!await probeService('apache',port))
    throw Error('Apache is niet aantoonbaar de actieve webserver van deze LocalDeck-installatie.');

   // A syntax test alone does not detect a new Listen port held by another process.
   const dir=path.join(this.dataDirectory,'apache','conf');
   const read=(name:string)=>readTextIfPresent(plainPath(path.join(dir,name)))??'';
   const ports=apacheListenPorts(read('httpd-localdeck.conf'),dir,read('localdeck-vhosts.conf'));
   if(!ports.includes(port))throw Error('Wijzig de actieve Apache-poort via servicebeheer.');
   for(const extra of ports){
    if(extra===port)continue;
    const binding=owners.get(extra);
    if(!binding&&!await this.portReachable(extra))continue;
    if(!binding||serviceIdentity(endpoint,before.rootPid,binding)?.rootTicks!==before.rootTicks)
     throw Error('Apache kan niet herladen: poort '+extra+' is bezet.');
   }
   if(!current())throw Error('Apache is tijdens de controle gewijzigd.');
   const worker=await signalApacheReload(before,owner);
   for(let attempt=0;attempt<4&&current();attempt++){
    const listener=(await fresh()).get(port);
    const next=listener&&serviceIdentity(endpoint,before.rootPid,listener);
    if(listener&&next&&next.rootTicks===before.rootTicks&&(next.pid===before.rootPid||next.pid===worker)&&
       await probeService('apache',port)&&current()){
     if(resumed)this.resumedServices.set('apache',[next]);
     service.pid=next.pid;service.health='healthy';delete service.error;
     try{writeServiceReceipt(this.dataDirectory,endpoint,before.rootPid,listener)}
     catch{this.log('warning','Apache','Procesgegevens voor sessieherstel konden niet worden bewaard.')}
     this.log('success','Apache','Routes herladen zonder de webserver te stoppen.');return;
    }
    await new Promise(resolve=>setTimeout(resolve,250));
   }
   throw Error('De Apache-webserver kon na het herladen niet worden bevestigd. Controleer het logboek.');
  }finally{
   this.changesInFlight.delete('apache');this.invalidatePortInspection();
   // The normal child-exit handler defers recovery during a change. Only a
   // real parent exit may re-enable that watchdog, never a slow worker probe.
   if(child&&!this.hasProcess('apache')&&(child.exitCode!==null||child.signalCode!==null))this.scheduleRestart(service);
  }
 }

 private async checkApachePorts(primary:number){
  const dir=path.join(this.dataDirectory,'apache','conf');
  const read=(name:string)=>readTextIfPresent(path.join(dir,name))??'';
  const ports=apacheListenPorts(read('httpd-localdeck.conf'),dir,read('localdeck-vhosts.conf'));
  const owners=await this.listenerSnapshot();
  for(const port of new Set([primary,...ports])){
   const owner=owners.get(port);
   if(!owner&&!await this.portReachable(port))continue;
   const project=this.state.projects.find(p=>p.profile?.isolated&&[p.profile.httpPort,p.profile.httpsPort].includes(port));
   const label=project?'projectpoort '+port+' ('+project.name+')':(port===this.sharedHttpsPort?'HTTPS-poort ':'poort ')+port;
   throw Error('Apache kan niet starten: '+label+' is bezet'+(owner?' door '+(owner.name||'proces')+' (PID '+owner.pid+')':'')+'.');
  }
 }
 async toggleService(id:ServiceId,renameApache=false){const service=this.state.services.find(s=>s.id===id);if(!service)throw new Error('Onbekende service');if(!service.installed&&!this.state.settings.simulationMode)throw new Error(`${service.name} ontbreekt. Installeer eerst de Windows-runtime via Installatie → Nu installeren.`);if(this.state.settings.runtimeMode==='windows-service'&&!this.state.settings.simulationMode)throw new Error('Gebruik Windows-servicebeheer voor deze service.');
  if(this.closing||this.changesInFlight.has(id))throw new Error(service.name+' wordt al gestart of gestopt. Probeer het zo opnieuw.');
  if(this.renaming&&!(renameApache&&id==='apache'))throw Error('Wacht tot het project is hernoemd.');
  if(!this.state.settings.simulationMode){
   this.changesInFlight.add(id);
   clearTimeout(this.restartTimers.get(id));this.restartTimers.delete(id);
   try{
    await this.toggleNative(service);
    this.serviceIntent[id]=service.status==='running';
    this.persist();return this.snapshot();
   }catch(error){
    const detail=error instanceof Error?error.message:String(error);
    service.error=detail;
    if(service.status!=='running'){service.status='error';service.health='unreachable'}
    this.log('error',service.name,detail);throw error;
   }finally{
    this.changesInFlight.delete(id);this.invalidatePortInspection();
    if(id==='mysql'&&service.status==='running')void this.pollDatabases(true);
   }
  }
  if(service.status==='running'){service.status='stopped';delete service.pid;this.log('warning',service.name,`${service.name} is gestopt.`)}else{service.status='starting';this.emit('change',this.snapshot());await new Promise(r=>setTimeout(r,350));service.status='running';service.health='healthy';service.pid=Math.floor(2000+Math.random()*20000);this.log('success',service.name,`${service.name} luistert op poort ${service.port}.`)}this.serviceIntent[id]=service.status==='running';this.persist();return this.snapshot()}
 private terminateProcess(child:ChildProcess){if(child.exitCode!==null)return;try{if(child.pid)spawnSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})}catch{}try{child.kill()}catch{}}
 private async stopNativeProcess(service:ServiceState,child?:ChildProcess,stopWeb?:()=>Promise<void>){
  this.stopping.add(service.id);
  try{
   if(service.id==='mysql'&&(child?.exitCode===null||this.resumedMysql)){
    const resumed=this.resumedMysql;
    await this.catalogRefresh?.catch(()=>{});
    // Use the port used at spawn, not a later edit to state.json or the X Protocol port.
    const port=this.runningPorts.get('mysql')??service.port;
    const verifiedPid=async()=>{
     this.invalidatePortInspection();
     const owner=(await this.listenerSnapshot()).get(port);
     const active=resumed?canResumeMysql(this.dataDirectory,resumed,port,owner):child?.exitCode===null;
     if(!owner||!active||!this.ownedListener('mysql',owner))
      throw new Error('MySQL niet geforceerd gestopt: de server op poort '+port+' is niet bevestigd als het eigen LocalDeck-proces. Controleer het logboek.');
     return owner.pid;
    };
    const pid=await verifiedPid();
    await stopMysqlGracefully(this.dataDirectory,port,pid,this.getDatabasePassword(),async()=>{
     if(await verifiedPid()!==pid)throw new Error('De MySQL-server is tijdens het afsluiten gewijzigd. Controleer de status.');
    },stopWeb);
    const deadline=Date.now()+10000;
    const stillRunning=async()=>child?child.exitCode===null&&child.signalCode===null:
     mysqlPidMatches(this.dataDirectory,pid)||await this.portReachable(port);
    while(await stillRunning()&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,125));
    if(await stillRunning())throw new Error('MySQL sluit nog af. Wacht en probeer het opnieuw; het proces is niet geforceerd gestopt.');
    this.resumedMysql=undefined;
   }else if(service.id==='apache'&&child){
    const port=this.runningPorts.get('apache')??service.port;
    this.invalidatePortInspection();
    const owners=await this.listenerSnapshot(),owner=owners.get(port);
    const identity=owner&&child.pid&&serviceIdentity({id:'apache',port,exe:this.binaryPath('apache')},child.pid,owner);
    if(!identity||child.exitCode!==null||child.signalCode!==null||this.processes.get('apache')!==child)
     throw Error('Apache niet gestopt: de eigenaar van poort '+port+' is niet bevestigd als het eigen LocalDeck-proces.');
    await stopResumedServices([identity],owners);
   }else if(service.id!=='mysql'&&child)this.terminateProcess(child);
   else if(service.id!=='mysql'){
    const sessions=this.resumedServices.get(service.id);
    if(!sessions||this.loadSession()?.sessionId!==this.state.crashRecovery.sessionId)throw Error('Onbekende servicesessie.');
    this.invalidatePortInspection();
    await stopResumedServices(sessions,await this.listenerSnapshot());
    this.resumedServices.delete(service.id);
   }
   this.processes.delete(service.id);this.runningPorts.delete(service.id);
   service.status='stopped';service.health='unknown';delete service.pid;delete service.error;
   this.log('info',service.name,service.name+' is gestopt.');
  }finally{this.stopping.delete(service.id);this.invalidatePortInspection()}
 }
 private scheduleRestart(service:ServiceState){
  if(this.closing||this.changesInFlight.has(service.id)||!this.serviceIntent[service.id]||!this.state.settings.autoRestart||this.state.settings.runtimeMode!=='application'||(service.restartCount??0)>=3||this.restartTimers.has(service.id))return;
  service.restartCount=(service.restartCount??0)+1;
  this.log('warning',service.name,'Onverwacht gestopt; herstelpoging '+service.restartCount+'/3.');
  const timer=setTimeout(()=>{
   this.restartTimers.delete(service.id);
   if(this.closing||!this.serviceIntent[service.id]||!this.state.settings.autoRestart||this.hasProcess(service.id)||this.changesInFlight.has(service.id))return;
   void this.toggleService(service.id).catch(()=>this.scheduleRestart(service));
  },1500*service.restartCount);
  timer.unref();this.restartTimers.set(service.id,timer);
 }
 private async toggleNative(service:ServiceState){
  this.noteWorkspaceActivity();
  const current=this.processes.get(service.id);
  if(current&&current.exitCode===null){await this.stopNativeProcess(service,current);return this.snapshot()}
  if(service.id==='mysql'&&this.resumedMysql||this.resumedServices.has(service.id)){await this.stopNativeProcess(service);return this.snapshot()}
  if(service.id==='php'&&this.phpProcesses.size)return this.togglePhpPools(service);
  this.invalidatePortInspection();
  if(await this.reconnectService(service))return this.snapshot();
  if(service.id==='php')return this.togglePhpPools(service);
  const separate=await this.separateProcess(service.id);
  if(separate)throw Error(separate);
  if(service.id==='mysql'||service.id==='apache'){
   const file=service.id==='mysql'?'my.ini':'apache/conf/httpd-localdeck.conf';
   if(!existsSync(path.join(this.dataDirectory,file))){
    if(!restoreMissingProfile(this.dataDirectory,service.id,service.port))throw Error(file+' ontbreekt. Er is geen gecontroleerde configuratie voor deze installatie en poort. Herstel het bestand uit een back-up.');
    this.log('success',service.name,file+' ontbrak en is met de laatst werkende configuratie hersteld.');
   }
  }
  if(service.id==='mysql')this.syncMysqlPort(service.port);
  const exe=this.binaryPath(service.id);if(!existsSync(exe))throw new Error(`${service.name} is niet geïnstalleerd.`);if(service.id!=='apache'&&!(await this.portFree(service.port)))throw new Error(`Poort ${service.port} is al in gebruik. Kies een andere poort of gebruik Automatisch zoeken.`);this.validateServiceConfig(service);
  if(service.id==='apache')await this.checkApachePorts(service.port);
  let args:string[]=[];const env:NodeJS.ProcessEnv={...process.env};if(service.id==='apache')args=['-f',path.join(this.dataDirectory,'apache','conf','httpd-localdeck.conf'),'-DFOREGROUND'];if(service.id==='mysql')args=[`--defaults-file=${path.join(this.dataDirectory,'my.ini')}`,`--port=${service.port}`,'--bind-address=127.0.0.1','--mysqlx-bind-address=127.0.0.1','--console'];if(service.id==='phpmyadmin'){const password=this.mysqlPassword();if(!password)throw new Error('Het MySQL-wachtwoord voor phpMyAdmin kon niet veilig worden gelezen.');env.LOCALDECK_MYSQL_PASSWORD=password;args=phpMyAdminArgs(path.dirname(exe),service.port,path.join(this.dataDirectory,'phpmyadmin'))}if(service.id==='mail'){args=['--listen',`127.0.0.1:${service.port}`,'--smtp',`127.0.0.1:${this.state.settings.smtpPort}`,'--database',path.join(this.dataDirectory,'mailpit.db'),'--disable-version-check','--max',String(this.state.settings.mailMaxMessages)];if(this.state.settings.mailMaxAgeDays>0)args.push('--max-age',`${this.state.settings.mailMaxAgeDays}d`)}if(service.id==='redis')args=['--bind','127.0.0.1','--port',String(service.port)];const child=spawn(exe,args,{cwd:path.dirname(exe),env,windowsHide:true,stdio:['ignore','pipe','pipe']});this.processes.set(service.id,child);service.status='starting';service.error=undefined;this.emit('change',this.snapshot());child.stdout?.on('data',d=>this.log('info',service.name,String(d).trim()));child.stderr?.on('data',d=>this.log('info',service.name,String(d).trim()));
  this.runningPorts.set(service.id,service.port);
  child.once('error',error=>this.log('error',service.name,'Procesfout: '+error.message));
  child.once('exit',code=>{
   if(this.processes.get(service.id)!==child)return;
   this.processes.delete(service.id);this.runningPorts.delete(service.id);this.invalidatePortInspection();
   if(this.stopping.has(service.id))return;
   service.status='error';service.health='unreachable';delete service.pid;
   service.error='Proces onverwacht gestopt'+(code===null?'.':' (code '+code+').');
   this.log('error',service.name,service.error);
   this.scheduleRestart(service);
  });
  try{
   service.pid=await this.assertHealthy(service,child,service.port);
   if(service.id==='apache')this.apacheRoutes.checkpoint().commit();
   if(child.exitCode!==null||this.processes.get(service.id)!==child)throw new Error(service.name+' stopte tijdens de startcontrole.');
   if(service.id==='mysql'||service.id==='apache'){
    try{cacheServiceProfile(this.dataDirectory,service.id)}
    catch{this.log('warning',service.name,'De lokale herstelkopie van de configuratie kon niet worden gemaakt.')}
   }
  }catch(error){
   if(service.id!=='mysql'){
    this.processes.delete(service.id);this.runningPorts.delete(service.id);this.terminateProcess(child);
   }else if(!child.pid||child.exitCode!==null){this.processes.delete(service.id);this.runningPorts.delete(service.id)}
   // Never taskkill a still-starting database. Retain its handle for verification and safe shutdown.
   throw error;
  }
  service.status='running';service.health='healthy';
  const reset=setTimeout(()=>{if(this.processes.get(service.id)===child)service.restartCount=0},60000);reset.unref();
  this.log('success',service.name,service.name+' reageert op poort '+service.port+' · PID '+service.pid+'.');
  return this.snapshot();
 }
 private async togglePhpPools(service:ServiceState){if(this.phpProcesses.size){const pools=[...this.phpProcesses.values()];this.phpProcesses.clear();service.status='stopped';for(const child of pools)this.terminateProcess(child);await new Promise(resolve=>setTimeout(resolve,250));service.health='unknown';delete service.pid;this.log('warning','PHP','Alle PHP-versiepools zijn gestopt.');return this.snapshot()}const versions=[...new Set([this.state.settings.defaultPhpVersion,...this.state.projects.map(project=>project.phpVersion)])].sort(),missing=versions.filter(version=>!existsSync(path.join(this.phpDirectory(version),'php-cgi.exe')));if(missing.length)throw new Error(`PHP ${missing.join(', ')} ontbreekt. Installeer deze versie(s) eerst.`);for(const version of versions){const port=this.phpPort(version);if(!(await this.portFree(port)))throw new Error(`PHP ${version} kan niet starten: poort ${port} is bezet.`)}service.status='starting';delete service.error;this.emit('change',this.snapshot());for(const version of versions){const directory=this.phpDirectory(version),exe=path.join(directory,'php-cgi.exe'),port=this.phpPort(version),child=spawn(exe,phpPoolArgs(directory,port),{cwd:directory,env:{...process.env,PHPRC:directory,PHP_FCGI_CHILDREN:'2'},windowsHide:true,stdio:['ignore','pipe','pipe']});this.phpProcesses.set(version,child);child.stdout?.on('data',data=>this.log('info',`PHP ${version}`,String(data).trim()));child.stderr?.on('data',data=>this.log('warning',`PHP ${version}`,String(data).trim()));
   child.once('error',error=>this.log('error','PHP '+version,error.message));
   child.once('exit',code=>{
    if(this.phpProcesses.get(version)!==child)return;
    this.phpProcesses.delete(version);this.invalidatePortInspection();
    if(service.status==='running'){
     service.status='error';service.health='unreachable';delete service.pid;
     service.error='PHP '+version+' stopte onverwacht (code '+code+').';
     const pools=[...this.phpProcesses.values()];this.phpProcesses.clear();
     for(const pool of pools)this.terminateProcess(pool);
     this.log('error','PHP',service.error);this.scheduleRestart(service);
    }
   });
  }
  try{
   const pids=await Promise.all(versions.map(version=>this.assertHealthy(service,this.phpProcesses.get(version)!,this.phpPort(version),version)));
   if(versions.some(version=>this.phpProcesses.get(version)?.exitCode!==null))throw new Error('Een PHP-pool stopte tijdens de startcontrole.');
   service.pid=pids[versions.indexOf(this.state.settings.defaultPhpVersion)];
   const defaultProcess=this.phpProcesses.get(this.state.settings.defaultPhpVersion);
   const reset=setTimeout(()=>{if(defaultProcess&&this.phpProcesses.get(this.state.settings.defaultPhpVersion)===defaultProcess)service.restartCount=0},60000);reset.unref();
  }catch(error){
   const pools=[...this.phpProcesses.values()];this.phpProcesses.clear();
   for(const pool of pools)this.terminateProcess(pool);
   throw error;
  }
  service.status='running';service.health='healthy';
  this.log('success','PHP',`${versions.length} geïsoleerde PHP-pool${versions.length===1?'':'s'} actief: ${versions.map(version=>`${version}:${this.phpPort(version)}`).join(', ')}.`);return this.snapshot()}
 private syncMysqlPort(port:number){
  if(this.state.settings.simulationMode)return;
  const file=path.join(this.dataDirectory,'my.ini'),content=readTextIfPresent(file);
  if(content===undefined)return;
  let section='';
  const next=localMysqlProfile(content).replace(/^(?:[ \t]*\[([^\]\r\n]+)\][^\r\n]*|([ \t]*port[ \t]*=[ \t]*)\d+)(?=[ \t]*(?:[#;].*)?\r?$)/gim,(line,name,prefix)=>{
   if(name){section=name.toLowerCase();return line}
   return ['client','mysqld'].includes(section)?prefix+port:line;
  });
  if(content!==next){
   const temporary=file+'.localdeck.tmp';
   writeFileSync(temporary,next);renameSync(temporary,file);
   this.log('info','MySQL','Beheerde MySQL-poort in my.ini hersteld naar '+port+'.');
  }
 }
 private validateServiceConfig(service:ServiceState){if(service.id!=='apache')return;const configuration=path.join(this.dataDirectory,'apache','conf','httpd-localdeck.conf'),content=readTextIfPresent(configuration);if(content!==undefined&&reconcileApacheListen(content,service.port)!==content)this.writeVhosts();const r=spawnSync(this.binaryPath('apache'),['-t','-f',configuration],{encoding:'utf8',windowsHide:true});if(r.status!==0)throw new Error(`Apache-configuratie is ongeldig: ${(r.stderr||r.stdout).trim()}`)}
 async toggleAll(start:boolean){const startOrder:ServiceId[]=['mysql','php','apache','phpmyadmin','redis','mail'],order=start?startOrder:[...startOrder].reverse();if(start&&!this.state.settings.simulationMode&&order.some(id=>!this.state.services.find(service=>service.id===id)?.installed))throw new Error('De Windows-runtime ontbreekt of is onvolledig. Open Installatie en klik op Nu installeren.');for(const id of order){const s=this.state.services.find(x=>x.id===id)!;if(s.installed||this.state.settings.simulationMode){const active=this.state.settings.simulationMode?s.status==='running':this.hasProcess(id);if(active!==start)await this.toggleService(id);if(!start){clearTimeout(this.restartTimers.get(id));this.restartTimers.delete(id)}this.serviceIntent[id]=start}}this.persist();return this.snapshot()}
 async resumeWorkspace(){
  if(!this.state.settings.resumeLastServices||this.state.settings.runtimeMode!=='application'||this.state.crashRecovery.uncleanShutdownDetected||this.state.settings.simulationMode)return;
  const desired=this.state.settings.resumeSitesOnly
    ?new Set(this.state.projects.flatMap(project=>this.servicesForProject(project.id)))
    :undefined;
  for(const id of ['mysql','php','apache','phpmyadmin','mail','redis'] as const){
   if(this.closing)break;
   const service=this.state.services.find(s=>s.id===id);
   if(service&&service.installed&&(service.status==='stopped'||service.status==='error'&&!this.hasProcess(id))&&(desired?desired.has(id):this.serviceIntent[id])){
    try{await this.commands.run(id,true,async()=>service.status==='running'?this.snapshot():this.toggleService(id))}
    catch(error){this.log('error','Werkruimte',String(error))}
   }
  }
 }
 setLocalDomain(id:string,domain:string){
  const project=this.state.projects.find(p=>p.id===id);
  if(!project||!validProjectDomain(domain))throw Error('Ongeldig project of domein.');
  if(domain.endsWith('.local')&&project.localAliases?.length)throw Error('Dit project gebruikt al een eigen .local-koppeling. Gebruik Project hernoemen.');
  if(this.state.projects.some(p=>(p.id!==id&&p.domain===domain)||p.localAliases?.some(a=>a.domain===domain)))throw Error('Dit domein bestaat al.');
  project.domain=domain;
  this.persist();
 }
  setServiceIntent(id:ServiceId,running:boolean){this.serviceIntent[id]=running;this.persist();return this.snapshot()}
 setAllServiceIntent(running:boolean){for(const service of this.state.services)this.serviceIntent[service.id]=running;this.persist();return this.snapshot()}
 beginSession(){writeFileSync(this.sessionFile,JSON.stringify({sessionId:this.state.crashRecovery.sessionId,startedAt:new Date().toISOString(),cleanExit:false,desiredServices:this.serviceIntent},null,2));return this.snapshot()}
 async recoverFromCrash(){
  const {uncleanShutdownDetected}=this.state.crashRecovery;
  if(!uncleanShutdownDetected||!this.state.settings.restoreServicesAfterCrash||!this.state.settings.autoRestart){
   this.state.crashRecovery={...this.state.crashRecovery,status:'clean',detail:uncleanShutdownDetected?'Automatisch herstel is uitgeschakeld.':'Geen crashherstel nodig.',checkedAt:new Date().toISOString()};
   return this.snapshot();
  }
  this.state.crashRecovery={...this.state.crashRecovery,status:'recovering',detail:'Eerdere servicestatus wordt veilig hersteld.',checkedAt:new Date().toISOString()};
  const recovered:ServiceId[]=[];
  try{
   const failures:string[]=[];
   this.invalidatePortInspection();
   // Reuse the same serialized start path as manual actions. Verify the prior
   // process before the first status scan, and isolate unrelated conflicts.
   for(const id of ['mysql','php','apache','phpmyadmin','mail','redis'] as const){
    if(this.closing)break;
    const service=this.state.services.find(item=>item.id===id);
    if(!service||!this.serviceIntent[id]||service.status==='running'||!service.installed&&!this.state.settings.simulationMode)continue;
    if(this.state.settings.runtimeMode==='application'||this.state.settings.simulationMode){
     try{
      await this.commands.run(id,true,async()=>{
       if(this.closing||!this.serviceIntent[id]||service.status==='running'||this.hasProcess(id))return this.snapshot();
       return this.toggleService(id);
      });
      if(this.state.services.some(item=>item.id===id&&item.status==='running'))recovered.push(id);
     }catch(error){failures.push(error instanceof Error?error.message:String(error))}
    }
   }
   await this.refreshServiceStates();
   if(failures.length)throw Error(failures.join(' · '));
   this.state.crashRecovery={...this.state.crashRecovery,status:'recovered',recoveredServices:recovered,detail:recovered.length?recovered.length+' service(s) na de onverwachte afsluiting hersteld.':'Alle gewenste services draaiden al.',checkedAt:new Date().toISOString()};
  }catch(error){
   this.state.crashRecovery={...this.state.crashRecovery,status:'failed',recoveredServices:recovered,detail:error instanceof Error?error.message:String(error),checkedAt:new Date().toISOString()};
   this.log('error','Crashherstel',this.state.crashRecovery.detail);
  }
  this.emit('change',this.snapshot());return this.snapshot();
 }
 async shutdown(progress?:(stage:string)=>void){
  if(this.changesInFlight.size)throw new Error('Wacht tot de lopende servicewijziging is afgerond en sluit LocalDeck opnieuw af.');
  this.closing=true;
  let drainedWeb=false;
  try{
   for(const timer of this.restartTimers.values())clearTimeout(timer);
   this.restartTimers.clear();
   // Check MySQL first so a refused shutdown leaves the running website intact.
   const services=new Map(this.state.services.map(service=>[service.id,service]));
   const stopWeb=async()=>{
    if(!this.hasProcess('apache'))return;
    progress?.('Apache');
    await this.stopNativeProcess(services.get('apache')!,this.processes.get('apache'));
    drainedWeb=true;
    progress?.('MySQL');
   };
   for(const id of ['mysql','apache','phpmyadmin','mail','redis'] as const){
    const child=this.processes.get(id);
    if(this.hasProcess(id)){
     progress?.(services.get(id)!.name);
     await this.stopNativeProcess(services.get(id)!,child,id==='mysql'&&this.hasProcess('apache')?stopWeb:undefined);
    }
   }
   if(this.phpProcesses.size||this.resumedServices.has('php'))progress?.('PHP');
   if(this.resumedServices.has('php'))await this.stopNativeProcess(services.get('php')!);
   const phpService=services.get('php');if(phpService){phpService.status='stopped';phpService.health='unknown';delete phpService.pid}const pools=[...this.phpProcesses.values()];this.phpProcesses.clear();for(const child of pools)this.terminateProcess(child);for(const child of this.workerProcesses.values())this.terminateProcess(child);this.workerProcesses.clear();for(const worker of this.state.workers){worker.status='stopped';delete worker.pid;worker.stoppedAt=new Date().toISOString()}writeFileSync(this.sessionFile,JSON.stringify({sessionId:this.state.crashRecovery.sessionId,cleanExit:true,closedAt:new Date().toISOString(),desiredServices:this.serviceIntent},null,2));this.persist()
  }catch(error){
   this.closing=false;
   if(drainedWeb&&this.hasProcess('mysql')&&!this.hasProcess('apache')&&this.state.settings.runtimeMode==='application'){
    try{await this.toggleService('apache')}catch{this.log('warning','Apache','Controleer de webserver na de onderbroken afsluiting.')}
   }
   this.log('error','Afsluiten',error instanceof Error?error.message:String(error));
   throw error;
  }
 }
 setRuntimeMode(mode:RuntimeMode){this.state.settings.runtimeMode=mode;this.persist();this.log('success','Services',mode==='windows-service'?'Windows-servicemodus is geactiveerd.':'App-modus is geactiveerd; services stoppen met LocalDeck.');return this.snapshot()}
 async refreshServiceStates(){
  if(this.state.settings.simulationMode||this.closing)return this.snapshot();
  if(!this.serviceRefresh)this.serviceRefresh=this.observeServices().finally(()=>{this.serviceRefresh=undefined});
  return this.serviceRefresh;
 }
 private async observeServices(){
  this.invalidatePortInspection();
  let owners=await this.listenerSnapshot();
  if([...this.runningPorts].some(([id,port])=>!this.changesInFlight.has(id)&&!this.ownedListener(id,owners.get(port)))){
   // CIM can be temporarily unavailable while Windows is starting. Retry
   // once before reporting a conflict or retiring a recovered process.
   this.invalidatePortInspection();
   owners=await this.listenerSnapshot();
  }
  await Promise.all(this.state.services.map(async service=>{
   const id=service.id,port=service.port,launchPort=this.runningPorts.get(id)??port;
   if(this.closing||this.changesInFlight.has(id)||this.stopping.has(id))return;
   const child=id==='php'?this.phpProcesses.get(this.state.settings.defaultPhpVersion):this.processes.get(id);
   const owner=owners.get(launchPort);
   const mine=this.ownedListener(id,owner);
   const resumed=id==='mysql'?this.resumedMysql:this.resumedServices.get(id)?.[0];
   if(mine&&(id==='phpmyadmin'||id==='php'&&!this.hasProcess('apache'))&&owner?.connected)this.noteWorkspaceActivity();
   const before=service.status;
   let detail:string|undefined;
   let status:ServiceState['status']='stopped';
   if(mine){
    const healthy=await probeService(id,launchPort);
    status='running';
    if(launchPort!==port)detail=service.name+' draait op poort '+launchPort+', ingesteld is '+port+'. Stop en start de service om de nieuwe poort toe te passen.';
    else if(!healthy)detail=service.name+' reageert niet correct op poort '+port+'. Controleer het logboek en herstart de service.';
    if(healthy&&id==='php')for(const version of this.resumedServices.get(id)?.map(x=>x.version!)??this.phpProcesses.keys()){
     if(version===this.state.settings.defaultPhpVersion)continue;
     const poolPort=this.phpPort(version);
     if(!this.ownedListener('php',owners.get(poolPort),version)||!await probeService('php',poolPort)){
      detail='PHP '+version+' reageert niet op poort '+poolPort+'. Herstart PHP.';break;
     }
    }
   }else if(owner||await this.portReachable(port)){
    status='error';detail=service.name+': poort '+port+' is bezet door '+(owner?.name||'een niet-geverifieerd proces')+(owner?.pid?' (PID '+owner.pid+')':'')+'. Gebruik Poorten controleren.';
   }else if(child?.exitCode===null){
    status='error';detail=service.name+' draait, maar luistert niet op poort '+port+'. Controleer het logboek.';
   }
   if(this.closing||this.changesInFlight.has(id)||this.stopping.has(id)||service.port!==port||before!==service.status)return;
   if(resumed&&resumed===(id==='mysql'?this.resumedMysql:this.resumedServices.get(id)?.[0])&&!mine){
    // A reconnected process has no ChildProcess exit event.
    const replaced=owner&&(owner.pid!==resumed.pid||owner.creationTicks&&owner.creationTicks!==resumed.creationTicks);
    if(replaced||status==='stopped'){
     if(id==='mysql')this.resumedMysql=undefined;
     else this.resumedServices.delete(id);
     this.runningPorts.delete(id);
     if(status==='stopped'){
      status='error';detail='Proces onverwacht gestopt.';
      this.scheduleRestart(service);
     }
    }
   }
   if(status==='stopped'&&before==='error'&&this.serviceIntent[id])return;
   if(detail&&detail!==service.error)this.log('warning',service.name,detail);
   service.status=status;service.health=detail?'unreachable':status==='running'?'healthy':'unknown';
   if(mine)service.pid=owner!.pid;else delete service.pid;
   if(detail)service.error=detail;else delete service.error;
  }));
  await this.pollDatabases();
  const snapshot=this.snapshot();
  this.emit('change',snapshot);return snapshot;
 }
 async validateServicePort(id:ServiceId,port:number){if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Een poort moet tussen 1 en 65535 liggen.');const service=this.state.services.find(item=>item.id===id);if(!service)throw new Error('Onbekende service');const separate=await this.separateProcess(id);if(separate)throw Error(separate);const reserved=[{port:443,label:'Apache HTTPS'},{port:this.sharedHttpsPort,label:'Apache HTTPS'}, ...this.state.services.filter(item=>item.id!==id).map(item=>({port:item.port,label:item.name})),{port:this.state.settings.webControlPort,label:'Webbeheer'},{port:this.state.settings.smtpPort,label:'Mailpit SMTP'},...this.state.projects.flatMap(project=>[{port:project.profile?.httpPort,label:`${project.name} HTTP`},{port:project.profile?.httpsPort,label:`${project.name} HTTPS`}])].find(item=>item.port===port);if(reserved)throw new Error(`Poort ${port} is gereserveerd voor ${reserved.label}.`);if(port!==service.port&&!await this.portFree(port))throw new Error(`Poort ${port} is al in gebruik door een ander programma. Kies een andere poort of gebruik Port Autopilot.`);return true}
 updateServicePort(id:ServiceId,port:number,allowObservedExternal=false){if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Een poort moet tussen 1 en 65535 liggen.');const s=this.state.services.find(x=>x.id===id);if(!s)throw new Error('Onbekende service');if(port===443||port===this.sharedHttpsPort)throw new Error('Poort '+port+' is gereserveerd voor Apache HTTPS.');const conflict=this.state.services.find(x=>x.id!==id&&x.port===port);if(conflict)throw new Error(`Poort ${port} wordt al gebruikt door ${conflict.name}.`);if(this.changesInFlight.has(id)||this.hasProcess(id)||id==='php'&&this.phpProcesses.size||s.status==='running'&&!allowObservedExternal)throw new Error(`Stop ${s.name} voordat je de poort wijzigt.`);const old=s.port;if(old===port)return this.snapshot();s.port=port;s.status='stopped';s.health='unknown';s.error=undefined;delete s.pid;this.invalidatePortInspection();if(id==='apache'||id==='phpmyadmin')this.writeVhosts();if(!this.state.settings.simulationMode&&id==='php')this.replaceConfig(path.join(this.dataDirectory,'apache','conf','httpd-localdeck.conf'),/proxy:fcgi:\/\/127\.0\.0\.1:\d+\/?/g,`proxy:fcgi://127.0.0.1:${port}/`);if(id==='mysql')this.syncMysqlPort(port);this.writeLandingMetadata();this.persist();this.log('success',s.name,`Poort gewijzigd van ${old} naar ${port}.`);return this.snapshot()}
 async autoPort(id:ServiceId){const service=this.state.services.find(s=>s.id===id);if(!service)throw new Error('Onbekende service');if(service.status==='running')throw new Error(`Stop ${service.name} voordat je de poort wijzigt.`);const separate=await this.separateProcess(id);if(separate)throw Error(separate);for(let candidate=service.port;candidate<Math.min(65535,service.port+1000);candidate++){try{await this.validateServicePort(id,candidate);return this.updateServicePort(id,candidate)}catch{}}throw new Error('Er is geen vrije, ongereserveerde poort gevonden.')}
 async inspectPort(id:ServiceId){const service=this.state.services.find(item=>item.id===id);if(!service)throw new Error('Onbekende service');const inspectedPort=service.port,occupancy=await this.portOccupancy(inspectedPort),occupied=occupancy.occupied,ownerPid=occupancy.owner?.pid,ownerName=occupancy.owner?.name,ownerPath=occupancy.owner?.path;
  const owned=occupied&&this.ownedListener(id,occupancy.owner);
  let suggested=inspectedPort;for(let candidate=occupied?Math.min(65535,inspectedPort+1):Math.max(1,inspectedPort);candidate<Math.min(65536,inspectedPort+1000);candidate++)if(!this.state.services.some(item=>item.id!==id&&item.port===candidate)&&await this.portFree(candidate)){suggested=candidate;break}const info:PortConflictInfo={serviceId:id,serviceName:service.name,port:inspectedPort,status:owned?'localdeck':occupied?'occupied':'free',ownerPid,ownerName,ownerPath,suggestedPort:suggested,checkedAt:new Date().toISOString()};if(service.port===inspectedPort)this.state.portConflicts=[...this.state.portConflicts.filter(item=>item.serviceId!==id),info];this.emit('change',this.snapshot());return info}
 private replaceConfig(file:string,pattern:RegExp,value:string){const content=readTextIfPresent(file);if(content!==undefined)writeFileSync(file,content.replace(pattern,value))}
 private configurePhpMyAdminAutoLogin(){const directory=path.join(this.dataDirectory,'phpmyadmin'),index=path.join(directory,'index.php');if(readTextIfPresent(index)===undefined)return;const file=path.join(directory,'config.inc.php'),existing=readTextIfPresent(file)??'',savedSecret=existing.match(/\$cfg\['blowfish_secret'\]\s*=\s*'([^']+)'/)?.[1],secret=savedSecret&&savedSecret.length>=32?savedSecret:createHash('sha256').update(`LocalDeck:${this.dataDirectory}`).digest('hex');writeFileSync(file,`<?php\n$cfg['blowfish_secret']='${secret.replace(/\\/g,'\\\\').replace(/'/g,"\\'")}';\n$localDeckState=json_decode((string) @file_get_contents(dirname(__DIR__).'/state.json'),true);\n$localDeckMySqlPort='3306';\nforeach(($localDeckState['services']??[]) as $localDeckService){if(($localDeckService['id']??'')==='mysql'){$localDeckMySqlPort=(string)($localDeckService['port']??3306);break;}}\n$i=1;\n$cfg['Servers'][$i]['auth_type']='config';\n$cfg['Servers'][$i]['user']='root';\n$cfg['Servers'][$i]['password']=(string)(getenv('LOCALDECK_MYSQL_PASSWORD')?:'');\n$cfg['Servers'][$i]['host']='127.0.0.1';\n$cfg['Servers'][$i]['port']=$localDeckMySqlPort;\n$cfg['Servers'][$i]['connect_type']='tcp';\n$cfg['Servers'][$i]['AllowNoPassword']=false;\n`)}
 private applyCatalog(raw:string,port:number){
  const before=this.state.databases;
  const next=reconcileCatalog(raw,this.dataDirectory,port,before);
  if(JSON.stringify(next)!==JSON.stringify(before)){
   this.state.databases=next;
   try{this.persist()}catch(error){this.state.databases=before;throw error}
  }
  this.state.databaseSync={checkedAt:new Date().toISOString(),failed:false};
 }
 // Synchronous callers (e.g. removal previews) require a fresh snapshot before continuing.
 applicationPhp(version:string){return path.join(this.phpDirectory(version),'php.exe')}
 refreshDatabases(){
  if(!this.state.settings.simulationMode){
   const port=this.state.services.find(s=>s.id==='mysql')!.port;
   this.applyCatalog(this.mysql(catalogArgs),port);
  }
  return this.snapshot();
 }
 private catalogReady(){
  const mysql=this.state.services.find(s=>s.id==='mysql');
  return !this.renaming&&!this.closing&&!this.state.settings.simulationMode&&!this.stopping.has('mysql')&&!this.changesInFlight.has('mysql')
   &&mysql?.status==='running'&&mysql.health==='healthy'&&mysql.pid?mysql:undefined;
 }
 private async pollDatabases(force=false){
  if(!this.catalogReady()){this.lastCatalogAttempt=0;return}
  if(!force&&Date.now()-this.lastCatalogAttempt<9000)return;
  try{await this.syncDatabases()}catch{/* Last known list and retry status are retained. */}
 }
 async syncDatabases(){
  const mysql=this.catalogReady();
  if(!mysql)throw new Error('Start eerst de lokale MySQL-service.');
  if(!this.catalogRefresh){
   this.lastCatalogAttempt=Date.now();
   const {pid,port}=mysql;
   const before=JSON.stringify(this.state.databases);
   const current=()=>this.catalogReady()===mysql&&mysql.pid===pid&&mysql.port===port;
   this.catalogRefresh=(async()=>{
    try{
     const password=await this.catalogPassword();
     const owner=(await this.listenerSnapshot()).get(port);
     if(!current()||!owner||owner.pid!==pid||!this.ownedListener('mysql',owner))throw new Error();
     const raw=await readCatalog(this.dataDirectory,port,password);
     // A newer manual change or a service restart always takes priority.
     if(!current()||before!==JSON.stringify(this.state.databases))throw new Error();
     this.applyCatalog(raw,port);
    }catch{
     if(current())this.state.databaseSync={checkedAt:this.state.databaseSync?.checkedAt,failed:true};
     throw new Error('MySQL-synchronisatie niet gelukt. De laatst bekende lijst blijft zichtbaar.');
    }finally{
     this.catalogRefresh=undefined;
     if(!this.closing)this.emit('change',this.snapshot());
    }
   })();
  }
  await this.catalogRefresh;
  return this.snapshot();
 }
 private mysqlCredential(){
  const secrets=path.join(this.dataDirectory,'secrets.json');
  const saved=JSON.parse(readFileSync(secrets,'utf8').replace(/^\uFEFF/,''));
  if(saved.mysqlRoot)return {password:String(saved.mysqlRoot)};
  const script=path.join(this.dataDirectory,'automation','get-secret.ps1');
  return {args:['-NoLogo','-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',script,'-SecretsFile',secrets]};
 }
 private mysqlPassword(){
  try{
   const credential=this.mysqlCredential();
   if(credential.args===undefined)return credential.password;
   const result=spawnSync('powershell.exe',credential.args,{encoding:'utf8',windowsHide:true});
   return result.status===0?result.stdout.trim():'';
  }catch{return ''}
 }
 private async catalogPassword(){
  const credential=this.mysqlCredential();
  if(credential.args===undefined)return credential.password;
  const {stdout}=await promisify(execFile)('powershell.exe',credential.args,{encoding:'utf8',windowsHide:true,timeout:6000,maxBuffer:16384});
  return stdout.trim();
 }
 getDatabasePassword(){const password=this.mysqlPassword();if(!password)throw new Error('Het MySQL-wachtwoord kon niet veilig worden gelezen.');return password}
 private mysql(args:string[]){const cli=path.join(this.dataDirectory,'mysql','bin','mysql.exe');const port=String(this.state.services.find(s=>s.id==='mysql')?.port??3306);const env={...process.env,MYSQL_PWD:this.mysqlPassword()};const r=spawnSync(cli,[`--defaults-file=${path.join(this.dataDirectory,'my.ini')}`,'-u','root','-h','127.0.0.1','-P',port,...args],{encoding:'utf8',windowsHide:true,maxBuffer:64*1024*1024,env});if(r.status!==0)throw new Error(r.stderr||'MySQL-opdracht mislukt. Start MySQL eerst.');return r.stdout}
 mysqlInput(sql:string){const cli=path.join(this.dataDirectory,'mysql','bin','mysql.exe'),port=String(this.state.services.find(service=>service.id==='mysql')?.port??3306),env={...process.env,MYSQL_PWD:this.mysqlPassword()},result=spawnSync(cli,[`--defaults-file=${path.join(this.dataDirectory,'my.ini')}`,'-u','root','-h','127.0.0.1','-P',port,'--batch'],{input:sql,encoding:'utf8',windowsHide:true,maxBuffer:64*1024*1024,env});if(result.status!==0)throw new Error(result.stderr||'MySQL-opdracht mislukt. Start MySQL eerst.');return result.stdout}
 createDatabase(name:string,charset='utf8mb4',collation='utf8mb4_unicode_ci'){const clean=name.trim();if(!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(clean))throw new Error('Gebruik letters, cijfers en underscores.');if(this.state.databases.some(d=>d.name.toLowerCase()===clean.toLowerCase()))throw new Error('Deze database bestaat al.');if(!this.state.settings.simulationMode)this.mysql(['-e',`CREATE DATABASE \`${clean}\` CHARACTER SET ${charset} COLLATE ${collation}`]);this.state.databases.push({id:crypto.randomUUID(),name:clean,charset,collation,tables:0,size:'0 B',createdAt:new Date().toISOString()});this.persist();this.log('success','MySQL',`Database ${clean} aangemaakt.`);return this.snapshot()}
 deleteDatabase(id:string,backup=this.state.settings.autoBackup){const db=this.state.databases.find(d=>d.id===id);if(db&&!this.state.settings.simulationMode){if(backup)this.exportDatabase(id,path.join(this.dataDirectory,'backups',`${db.name}-${Date.now()}.sql`));this.mysql(['-e',`DROP DATABASE \`${db.name}\``])}this.state.databases=this.state.databases.filter(d=>d.id!==id);this.persist();if(db)this.log('warning','MySQL',`Database ${db.name} verwijderd.`);return this.snapshot()}
 importDatabase(id:string,file:string){const db=this.state.databases.find(d=>d.id===id);if(!db)throw new Error('Database niet gevonden.');if(this.state.settings.simulationMode){this.log('success','MySQL',`${path.basename(file)} gesimuleerd geïmporteerd in ${db.name}.`);return this.snapshot()}const cli=path.join(this.dataDirectory,'mysql','bin','mysql.exe');const input=readFileSync(file),env={...process.env,MYSQL_PWD:this.mysqlPassword()};const r=spawnSync(cli,[`--defaults-file=${path.join(this.dataDirectory,'my.ini')}`,'-u','root','-h','127.0.0.1','-P',String(this.state.services.find(s=>s.id==='mysql')?.port??3306),db.name],{input,encoding:'buffer',windowsHide:true,maxBuffer:64*1024*1024,env});if(r.status!==0)throw new Error(String(r.stderr));this.log('success','MySQL',`${path.basename(file)} geïmporteerd in ${db.name}.`);return this.snapshot()}
 importDatabaseSanitized(id:string,file:string){const database=this.state.databases.find(item=>item.id===id);if(!database)throw new Error('Database niet gevonden.');this.backupDatabase(id);this.importDatabase(id,file);this.anonymizeDatabase(id,false);this.log('success','Privacy-import',`${path.basename(file)} geïmporteerd en direct geanonimiseerd in ${database.name}.`);return this.snapshot()}
 exportDatabase(id:string,file:string){const db=this.state.databases.find(d=>d.id===id);if(!db)throw new Error('Database niet gevonden.');mkdirSync(path.dirname(file),{recursive:true});if(this.state.settings.simulationMode)writeFileSync(file,`-- LocalDeck simulatieback-up voor ${db.name}\n`);else{const dump=path.join(this.dataDirectory,'mysql','bin','mysqldump.exe'),env={...process.env,MYSQL_PWD:this.mysqlPassword()};const r=spawnSync(dump,[`--defaults-file=${path.join(this.dataDirectory,'my.ini')}`,'-u','root','-h','127.0.0.1','-P',String(this.state.services.find(s=>s.id==='mysql')?.port??3306),'--single-transaction','--routines','--events',db.name],{encoding:'buffer',windowsHide:true,maxBuffer:256*1024*1024,env});if(r.status!==0)throw new Error(String(r.stderr));writeFileSync(file,r.stdout)}this.log('success','MySQL',`${db.name} geëxporteerd naar ${file}.`);return this.snapshot()}
 backupDatabase(id:string){const db=this.state.databases.find(d=>d.id===id);if(!db)throw new Error('Database niet gevonden.');const dir=path.join(this.dataDirectory,'backups');mkdirSync(dir,{recursive:true});const stamp=new Date().toISOString().replace(/[:.]/g,'-');this.exportDatabase(id,path.join(dir,`${db.name}-${stamp}.sql`));this.refreshBackups();this.pruneBackups();return this.snapshot()}
 restoreBackup(id:string){const backup=this.state.backups.find(b=>b.id===id);if(!backup)throw new Error('Back-up niet gevonden.');let db=this.state.databases.find(d=>d.name===backup.database);if(!db){this.createDatabase(backup.database);db=this.state.databases.find(d=>d.name===backup.database)!}this.importDatabase(db.id,backup.file);this.log('success','Back-up',`${backup.database} is hersteld.`);return this.snapshot()}
 refreshBackups(){const dir=path.join(this.dataDirectory,'backups');if(!existsSync(dir)){this.state.backups=[];return this.snapshot()}this.state.backups=readdirSync(dir).filter(f=>f.toLowerCase().endsWith('.sql')).map(file=>{const full=path.join(dir,file),stats=statSync(full),match=file.match(/^(.*?)-(?:\d{4}-\d{2}-\d{2}T|\d{13}\.sql$)/);return{id:file,database:match?.[1]??path.basename(file,'.sql'),file:full,size:this.formatBytes(stats.size),createdAt:stats.mtime.toISOString()} satisfies BackupInfo}).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));return this.snapshot()}
 private pruneBackups(){const keep=Math.max(1,this.state.settings.backupRetention);const grouped=new Map<string,BackupInfo[]>();for(const backup of this.state.backups){const list=grouped.get(backup.database)??[];list.push(backup);grouped.set(backup.database,list)}for(const list of grouped.values())for(const backup of list.slice(keep)){try{unlinkSync(backup.file)}catch{}}this.refreshBackups()}
 private formatBytes(bytes:number){if(bytes<1024)return`${bytes} B`;if(bytes<1024*1024)return`${(bytes/1024).toFixed(1)} KB`;return`${(bytes/1024/1024).toFixed(1)} MB`}
 addMailAddress(address:string,description:string,projectId?:string){const clean=address.trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean))throw new Error('Vul een geldig lokaal e-mailadres in.');if(this.state.mailAddresses.some(m=>m.address===clean))throw new Error('Dit e-mailadres bestaat al.');const item:MailAddress={id:crypto.randomUUID(),address:clean,description:description.trim(),projectId:projectId||undefined,createdAt:new Date().toISOString()};this.state.mailAddresses.push(item);this.persist();this.log('success','Mailpit',`${clean} toegevoegd. Mailpit vangt alle lokale berichten voor dit adres op.`);return this.snapshot()}
 deleteMailAddress(id:string){const item=this.state.mailAddresses.find(m=>m.id===id);this.state.mailAddresses=this.state.mailAddresses.filter(m=>m.id!==id);this.persist();if(item)this.log('warning','Mailpit',`${item.address} verwijderd uit het adresboek.`);return this.snapshot()}
 private refreshPhpExtensions(){const phpDir=existsSync(path.join(this.dataDirectory,`php-${this.state.settings.defaultPhpVersion}`))?path.join(this.dataDirectory,`php-${this.state.settings.defaultPhpVersion}`):path.join(this.dataDirectory,'php');const ini=path.join(phpDir,'php.ini'),content=existsSync(ini)?readFileSync(ini,'utf8'):'';this.state.phpExtensions=PHP_EXTENSIONS.map(ext=>{const dll=path.join(phpDir,'ext',`php_${ext.id}.dll`);const available=existsSync(dll)||['mysqli','pdo_mysql','mbstring','openssl','curl','zip'].includes(ext.id);const enabled=new RegExp(`^\\s*extension\\s*=\\s*(?:php_)?${ext.id}(?:\\.dll)?\\s*$`,'mi').test(content)||ext.id==='xdebug'&&/^\s*zend_extension\s*=.*xdebug/mi.test(content);return{...ext,available,enabled}})}
 togglePhpExtension(id:string){const extension=PHP_EXTENSIONS.find(e=>e.id===id);if(!extension)throw new Error('PHP-extensie niet gevonden.');const versionDirectory=path.join(this.dataDirectory,`php-${this.state.settings.defaultPhpVersion}`),phpDir=existsSync(versionDirectory)?versionDirectory:path.join(this.dataDirectory,'php'),ini=path.join(phpDir,'php.ini');let content=readTextIfPresent(ini);if(content===undefined)throw new Error('Installeer eerst de PHP-runtime.');const dll=path.join(phpDir,'ext',`php_${id}.dll`);if(!existsSync(dll)&&id==='xdebug')throw new Error('De Xdebug-DLL ontbreekt voor deze PHP-versie. Installeer eerst een passende Xdebug-build.');const line=id==='xdebug'?`zend_extension="${dll.replace(/\\/g,'/')}"`:`extension=${id}`,active=id==='xdebug'?/^\s*zend_extension\s*=.*xdebug.*$/mi:new RegExp(`^\\s*extension\\s*=\\s*(?:php_)?${id}(?:\\.dll)?\\s*$`,'mi');if(active.test(content))content=content.replace(active,match=>`;${match}`);else{const disabled=id==='xdebug'?/^\s*;\s*zend_extension\s*=.*xdebug.*$/mi:new RegExp(`^\\s*;\\s*extension\\s*=\\s*(?:php_)?${id}(?:\\.dll)?\\s*$`,'mi');content=disabled.test(content)?content.replace(disabled,line):`${content.trimEnd()}\r\n${line}\r\n`}writeFileSync(ini,content);this.refreshPhpExtensions();this.log('success','PHP',`${extension.label} is ${this.state.phpExtensions.find(e=>e.id===id)?.enabled?'ingeschakeld':'uitgeschakeld'}.`);return this.snapshot()}
 async runComposer(projectId:string,command:'install'|'update'|'audit'){const project=this.state.projects.find(p=>p.id===projectId);if(!project)throw new Error('Project niet gevonden.');const php=path.join(this.phpDirectory(project.phpVersion),'php.exe'),composer=path.join(this.dataDirectory,'composer.phar');if(!existsSync(php)||!existsSync(composer))throw new Error(`PHP ${project.phpVersion} of Composer ontbreekt.`);this.log('info','Composer',`${command} gestart voor ${project.name} met PHP ${project.phpVersion}.`);const args=[composer,command,'--no-interaction'];if(command==='audit')args.push('--format=plain');return new Promise<AppState>((resolve,reject)=>{const child=spawn(php,args,{cwd:project.path,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],env:{...process.env,...project.profile?.env,...this.projectPhpEnv(project.id),LOCALDECK_PHP_VERSION:project.phpVersion}});child.stdout.on('data',d=>this.log('info','Composer',String(d).trim()));child.stderr.on('data',d=>this.log('warning','Composer',String(d).trim()));child.once('error',reject);child.on('exit',code=>{if(code===0){this.log('success','Composer',`${command} voor ${project.name} is voltooid.`);resolve(this.snapshot())}else reject(new Error(`Composer ${command} stopte met code ${code}.`))})})}
 addProject(input:Omit<Project,'id'|'createdAt'>,managedSiteData=false,installation?:{id:string;item:import('./types.js').InstalledApplication}){const domain=input.domain.trim().toLowerCase(),projectPath=path.resolve(input.path),documentRoot=path.resolve(input.documentRoot||projectPath);if(!validProjectDomain(domain))throw new Error('Gebruik een geldig .local-, .localhost- of .test-domein.');if(!existsSync(projectPath)||!existsSync(documentRoot))throw new Error('De projectmap of document root bestaat niet.');if(!this.state.phpVersions.some(item=>item.version===input.phpVersion))throw new Error('Deze PHP-versie wordt niet ondersteund.');if(this.state.projects.some(p=>p.domain===domain||p.localAliases?.some(a=>a.domain===domain)))throw new Error('Dit domein bestaat al');let httpPort=this.localTest&&!this.sharedProjectPorts?14080:10080;const used=new Set([...this.state.services.map(service=>service.port),...this.state.projects.flatMap(project=>[project.profile?.httpPort,project.profile?.httpsPort])].filter((port):port is number=>Boolean(port)));while(used.has(httpPort)||used.has(httpPort+1))httpPort+=2;const requestedHttp=input.profile?.httpPort??httpPort,requestedHttps=input.profile?.httpsPort??httpPort+1;for(const port of[requestedHttp,requestedHttps])if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Geïsoleerde projectpoorten moeten tussen 1024 en 65535 liggen.');if(requestedHttp===requestedHttps||used.has(requestedHttp)||used.has(requestedHttps))throw new Error('Kies twee vrije, verschillende projectpoorten.');const p=normalizeProject({...input,phpConfig:undefined,phpHistory:undefined,phpFollow:input.phpFollow===true,phpVersion:input.phpFollow===true?this.state.settings.defaultPhpVersion:input.phpVersion,installedApps:installation?[installation.item]:undefined,linkedDatabases:undefined,localAliases:undefined,siteDataDirectory:managedSiteData===true?input.siteDataDirectory:undefined,path:projectPath,domain,documentRoot,id:installation?.id??crypto.randomUUID(),createdAt:new Date().toISOString(),lastOpenedAt:new Date().toISOString(),profile:{isolated:!this.sharedProjectPorts,...input.profile,httpPort:requestedHttp,httpsPort:requestedHttps}as ProjectProfile});this.state.projects.push(p);try{this.writeProjectManifest(p.id);this.writeVhosts();this.refreshBlueprints();this.refreshComponents();this.runProjectDoctor(p.id);this.persist()}catch(error){this.state.projects=this.state.projects.filter(item=>item.id!==p.id);throw error}this.log('success','Projecten',`${p.name} toegevoegd op ${p.certificate?.status==='active'?'https':'http'}://${domain}.`);return this.snapshot()}
 discoverFolderProjects(){
  if(!this.syncFolderProjects())return false;
  this.writeVhosts();this.persist();this.runProjectDoctor();this.emit('change',this.snapshot());return true;
 }
 projectRemovalPlan(id:string){
  const project=this.state.projects.find(item=>item.id===id);if(!project)throw new Error('Project niet gevonden.');const projectIds=new Set<string>([id]);let changed=true;while(changed){changed=false;for(const candidate of this.state.projects)if(candidate.parentProjectId&&projectIds.has(candidate.parentProjectId)&&!projectIds.has(candidate.id)){projectIds.add(candidate.id);changed=true}}
  const projects=this.state.projects.filter(item=>projectIds.has(item.id));
  const {branches,databaseNames,sharedDatabases}=projectDatabases(this.state,projects,projectIds);
  const {paths,dataPaths}=siteTargets(this.state,projects,projectIds,this.dataDirectory,this.webRootDirectory,this.projectsDirectory,this.folderMode);
  return{project,projectIds,projects,branches,paths,dataPaths,databaseNames,sharedDatabases,snapshotCount:this.state.snapshots.filter(item=>projectIds.has(item.projectId)).length,mailAddressCount:this.state.mailAddresses.filter(item=>item.projectId&&projectIds.has(item.projectId)).length,workerCount:this.state.workers.filter(item=>projectIds.has(item.projectId)).length,certificateCount:projects.filter(item=>existsSync(this.certificatePaths(item).certificateFile)).length}
 }
 private inside(base:string,target:string){const relative=path.relative(path.resolve(base),path.resolve(target));return relative!==''&&!relative.startsWith('..')&&!path.isAbsolute(relative)}
 private removalDetails(id:string){
  const plan=this.projectRemovalPlan(id),{project,projects,projectIds,paths,dataPaths,databaseNames,sharedDatabases}=plan;
  const root=this.dataDirectory;
  const stored=projectStorage(root,projects,projectIds);
  const aliases=aliasArtifacts(root,this.state,projects);
  const folders=[...paths,...dataPaths,...stored,...aliases.folders];
  const identities=folders.map(dir=>treeIdentity(dir));
  const snapshotsRoot=plainPath(path.join(root,'snapshots')),backupsRoot=plainPath(path.join(root,'backups'));
  this.refreshSnapshots();this.refreshBackups();
  const snapshots=this.state.snapshots.filter(item=>projectIds.has(item.projectId));
  const backups=this.state.backups.filter(item=>databaseNames.some(name=>name.toLowerCase()===item.database.toLowerCase()));
  const files=new Set<string>(aliases.files);
  for(const snapshot of snapshots){
   if(!/^[a-zA-Z0-9-]{1,80}$/.test(snapshot.id)||
     ![snapshot.id+'.localdeck-snapshot.zip',snapshot.id+'.zip'].includes(path.basename(snapshot.file)))
    throw new Error('Controleer de gekoppelde snapshot voordat je deze website verwijdert.');
   files.add(artifactPath(snapshotsRoot,snapshot.file));
   files.add(artifactPath(snapshotsRoot,path.join(snapshotsRoot,snapshot.id+'.snapshot.json')));
  }
  for(const backup of backups)files.add(artifactPath(backupsRoot,backup.file));
  for(const p of projects)for(const suffix of ['-access.log','-error.log']){
   const base=path.join(root,'logs');files.add(artifactPath(base,path.join(base,p.id+suffix)));
  }
  for(const report of this.state.testLabReports){
   const base=path.join(root,'testlab');
   if(report.screenshot&&projectIds.has(report.projectId)&&this.inside(base,report.screenshot))files.add(artifactPath(base,report.screenshot));
  }
  const reports=path.join(root,'reports');
  // The dashboard retains only recent reports. Older generated files have a
  // strict project-ID + timestamp format; leave unrelated files untouched.
  for(const [base,pattern] of [
   [path.join(root,'testlab'),/^(.+)-\d{13}\.png$/],
   [path.join(reports,'browser-matrix'),/^(.+)-(desktop|tablet|mobile)-\d{13}\.png$/],
   [path.join(reports,'sbom'),/^(.+)-\d{13}\.cdx\.json$/]
  ] as const){
   if(!existsSync(plainPath(base)))continue;
   for(const name of readdirSync(base)){
    const match=pattern.exec(name);
    if(match&&projectIds.has(match[1]))files.add(artifactPath(base,path.join(base,name)));
   }
  }
  for(const report of this.state.engineeringReports){
   if(!report.projectId||!projectIds.has(report.projectId))continue;
   for(const file of report.artifacts){
    // Reports may reference project source or external inputs; only owned report files are disposable.
    if(!this.inside(reports,file)||!existsSync(file)||!statSync(file).isFile())continue;
    if(this.state.engineeringReports.some(r=>!projectIds.has(r.projectId||'')&&r.artifacts.includes(file)))continue;
    files.add(artifactPath(reports,file));
   }
  }
  const preview={projectId:id,name:project.name,paths,dataPaths,databases:databaseNames,sharedDatabases,
    domains:[...projects.map(p=>p.domain),...aliases.domains],sites:projects.map(p=>p.name),snapshotCount:snapshots.length,backupCount:backups.length};
  const databaseIds=databaseNames.map(name=>this.state.databases.find(db=>db.name.toLowerCase()===name.toLowerCase())?.id);
  const signature=createHash('sha256').update(JSON.stringify([preview,[...projectIds],databaseIds,identities,[...files].sort()])).digest('hex');
  return {plan,preview:{...preview,signature},folders,identities,files};
 }
 projectRemovalPreview(id:string):ProjectRemovalPreview{return this.removalDetails(id).preview}
 // Used only by the desktop recycle bin, after its filesystem preflight. Never
 // accept these records from the renderer, or start archived jobs on restore.
 commitRecycle(records:{project:Project;tasks:AppState['tasks'];workers:AppState['workers'];mail:AppState['mailAddresses'];profiles:string[]},restore:boolean){
  const original=this.state,id=records.project.id;
  const links=<T extends {projectId?:string}>(active:T[],saved:T[])=>restore?[...active,...saved]:active.filter(item=>item.projectId!==id);
  this.state={...original,projects:restore?[...original.projects,records.project]:original.projects.filter(p=>p.id!==id),
   tasks:links(original.tasks,records.tasks),workers:links(original.workers,records.workers),mailAddresses:links(original.mailAddresses,records.mail),
   shares:original.shares.filter(s=>s.projectId!==id),projectHealth:original.projectHealth.filter(s=>s.projectId!==id),
   startProfiles:original.startProfiles.map(p=>({...p,projectIds:restore&&records.profiles.includes(p.id)?[...new Set([...p.projectIds,id])]:p.projectIds.filter(value=>value!==id)}))};
  try{this.writeVhosts();this.refreshBlueprints();this.refreshComponents();this.persist()}
  catch(error){this.state=original;throw error}
 }
 recycleDatabases(){
  if(!this.state.settings.simulationMode){
   const actual=this.mysql(['-N','-e','SELECT REPLACE(@@datadir,CHAR(92),CHAR(47))']).trim();
   if(!actual||path.resolve(actual).toLowerCase()!==plainPath(path.join(this.dataDirectory,'mysql-data')).toLowerCase())
    throw Error('De actieve MySQL-database hoort niet bij deze LocalDeck-installatie.');
  }
  return this.refreshDatabases().databases;
 }
 forgetMissingProject(id:string,signature:string){
  const {plan,preview}=this.removalDetails(id);
  if(!signature||preview.signature!==signature||existsSync(plan.project.path))
   throw new Error('De website is gewijzigd of staat weer op schijf. Vernieuw het overzicht.');
  if(plan.projects.length!==1||plan.branches.length||plan.project.parentProjectId)
   throw new Error('Controleer de gekoppelde branches voordat je de website uit het overzicht haalt.');
  this.state.projects=this.state.projects.filter(p=>p.id!==id);
  this.state.projectHealth=this.state.projectHealth.filter(r=>r.projectId!==id);
  this.state.startProfiles=this.state.startProfiles.map(item=>({...item,projectIds:item.projectIds.filter(value=>value!==id)}));
  this.writeVhosts();this.refreshBlueprints();this.refreshComponents();this.persist();
  this.log('info','Projecten',plan.project.name+' uit het overzicht gehaald. Databases en bestanden zijn bewaard.');
  return this.snapshot();
 }
 // A test copy owns exactly one generated, schema-only account. Never alter an existing
 // principal, even in the event of a name collision. The server-side attribute survives
 // folder moves and disappears if somebody replaces the account.
 createTimeMachineUser(databaseId:string,username:string,password:string){
  const db=this.state.databases.find(database=>database.id===databaseId);
  const suffix=db?.name.match(/^ldtest([a-f0-9]{14})$/)?.[1];
  if(this.state.settings.simulationMode||!db||!suffix||username!=='ldu'+suffix||!/^[a-f0-9]{64}aA1!$/.test(password))throw new Error('Invalid Time Machine account.');
  const account="'"+username+"'@'127.0.0.1'";
  const attribute=JSON.stringify({localdeckTimeMachine:db.name});
  this.mysqlInput("CREATE USER "+account+" IDENTIFIED BY '"+password+"' ATTRIBUTE '"+attribute+"';");
  try{
   this.mysqlInput("GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, INDEX, ALTER, LOCK TABLES, REFERENCES, CREATE TEMPORARY TABLES ON "+db.name+".* TO "+account+";");
  }catch(error){this.deleteDatabaseUser(username);throw error}
 }
 private ownedTimeMachineUser(project:Project){
  const db=project.profile?.databaseName,suffix=db?.match(/^ldtest([a-f0-9]{14})$/)?.[1];
  if(this.state.settings.simulationMode||!db||!suffix)return;
  const leaf=path.basename(project.path),absolute=path.resolve(project.path).toLowerCase();
  const isolated=project.template==='wordpress'&&project.domain==='test-'+suffix+'.localhost'&&absolute===path.join(this.dataDirectory,'branches','time-machine',db).toLowerCase();
  const managed=/^[a-z][a-z0-9-]{0,60}[a-z0-9]$/.test(leaf)&&[leaf+'.localhost',leaf+'.local'].includes(project.domain)&&absolute===path.resolve(this.state.settings.projectsDirectory,leaf).toLowerCase();
  if(!isolated&&!managed)return;
  const username='ldu'+suffix;
  const ownership=this.mysql(['-N','-e',"SELECT JSON_UNQUOTE(JSON_EXTRACT(ATTRIBUTE,'$.localdeckTimeMachine')) FROM information_schema.USER_ATTRIBUTES WHERE USER='"+username+"' AND HOST='127.0.0.1'"]).trim();
  if(ownership!==db)return;
  const grants=this.mysql(['-N','-e',"SHOW GRANTS FOR '"+username+"'@'127.0.0.1'"]).trim().split(/\r?\n/);
  if(grants.some(line=>!line.startsWith('GRANT USAGE ON *.* TO ')&&!line.includes(' ON `'+db+'`.* TO ')))return;
  return username;
 }
 registerApplication(projectId:string,expectedRoot:string,item:import('./types.js').InstalledApplication){
  const p=this.state.projects.find(p=>p.id===projectId);
  if(!p||path.resolve(p.documentRoot||p.path)!==expectedRoot||p.installedApps?.some(a=>a.slug===item.slug))
    throw Error('Het project is gewijzigd. Controleer de installatie.');
  const db=item.database;
  if(db&&!this.state.databases.some(d=>d.id===db.id&&d.name===db.name))throw Error('Databasekoppeling ontbreekt.');
  const apps=p.installedApps,links=p.linkedDatabases;
  p.installedApps=[item,...(apps||[])];
  if(db)p.linkedDatabases=[...(links||[]),db];
  const routes=routed(item.kind);
  try{if(routes)this.writeVhosts();this.persist()}catch(e){
   p.installedApps=apps;p.linkedDatabases=links;
   if(routes)this.writeVhosts();
   throw e;
  }
 }
 checkApplicationOwner(projectId:string,slug:string){
  const project=this.state.projects.find(p=>p.id===projectId),entry=project?.installedApps?.find(a=>a.slug===slug),db=entry?.database;
  if(!project||!entry||!db||this.state.services.find(s=>s.id==='mysql')?.health!=='healthy')return false;
  for(const p of this.state.projects){
   if(p.profile?.databaseName===db.name&&(p!==project||!entry.root))return false;
   if(p!==project&&p.linkedDatabases?.some(d=>d.name===db.name))return false;
   if(p.installedApps?.some(other=>other!==entry&&other.database?.name===db.name))return false;
  }
  return this.ownedApplicationUsers({...project,installedApps:[entry]}).length===1;
 }
 detachApplication(id:string,slug:string){
  const project=this.state.projects.find(p=>p.id===id),app=project?.installedApps?.find(a=>a.slug===slug);
  if(!project||!app||app.root)throw Error('Geen zelfstandige toepassing.');
  const db=app.database;
  if(db&&!this.checkApplicationOwner(id,slug))throw Error('De database wordt gedeeld of niet beheerd door deze toepassing.');
  const users=db?this.ownedApplicationUsers({...project,installedApps:[app]}):[];
  if(db)this.deleteDatabase(db.id,false);
  project.installedApps=project.installedApps?.filter(a=>a!==app);
  if(db)project.linkedDatabases=project.linkedDatabases?.filter(d=>d.id!==db.id);
  this.persist();this.writeVhosts();
  for(const user of users)this.deleteDatabaseUser(user);
 }
 private ownedApplicationUsers(p:Project){
  if(this.state.settings.simulationMode)return [];
  const users:string[]=[];
  for(const entry of p.installedApps||[]){
   const db=entry.database;
   if(!db||!/^(?:wp|ld)[a-z0-9]{1,16}[0-9a-f]{16}$/.test(db.name)||!/^[a-f0-9-]{36}$/.test(db.id)||
      p.profile?.databaseName!==db.name&&!p.linkedDatabases?.some(x=>x.id===db.id&&x.name===db.name)||
      !this.state.databases.some(x=>x.id===db.id&&x.name===db.name))continue;
   const user=(db.name.startsWith('wp')?'ldwp':'ldsa')+db.name.slice(-16);
   const marker=this.mysql(['-N','-e',"SELECT JSON_UNQUOTE(JSON_EXTRACT(ATTRIBUTE,'$.localdeckApp')) FROM information_schema.USER_ATTRIBUTES WHERE USER='"+user+"' AND HOST='127.0.0.1'"]).trim();
   if(marker!==db.id)continue;
   const grants=this.mysql(['-N','-e',"SHOW GRANTS FOR '"+user+"'@'127.0.0.1'"]).trim().split(/\r?\n/);
   if(grants.every(g=>g.startsWith('GRANT USAGE ON *.* TO ')||g.includes(' ON '+String.fromCharCode(96)+db.name+String.fromCharCode(96)+'.* TO ')))users.push(user);
  }
  return users;
 }
 removeProject(id:string,confirmation:string,signature?:string){
  const {plan,preview,folders,identities,files}=this.removalDetails(id);
  if(confirmation!==plan.project.name)throw new Error('Typ exact "'+plan.project.name+'" om volledige verwijdering te bevestigen.');
  if(signature!==undefined&&signature!==preview.signature)throw new Error('Het verwijderoverzicht is gewijzigd. Controleer de website opnieuw.');
  if(plan.sharedDatabases.length)throw new Error('Verwijderen gestopt: database '+plan.sharedDatabases.join(', ')+' is ook aan een ander project gekoppeld.');
  if(plan.databaseNames.length&&!this.state.settings.simulationMode){
   const datadir=this.mysql(['-N','-e','SELECT REPLACE(@@datadir,CHAR(92),CHAR(47))']).trim();
   const expected=plainPath(path.join(this.dataDirectory,'mysql-data'));
   if(!datadir||path.resolve(datadir).toLowerCase()!==expected.toLowerCase())throw new Error('De actieve MySQL-database hoort niet bij deze LocalDeck-installatie.');
   this.refreshDatabases();
  }
  const copyAccounts=plan.projects.map(project=>this.ownedTimeMachineUser(project)).filter((user):user is string=>!!user);
  copyAccounts.push(...plan.projects.flatMap(project=>this.ownedApplicationUsers(project)));
  // Never delete a replacement directory after a user confirmed a missing site.
  const targets=folders.filter(file=>existsSync(file));
  if(this.projectRemovalPreview(id).signature!==preview.signature)throw new Error('De website is gewijzigd. Open het verwijderoverzicht opnieuw.');
  for(const worker of this.state.workers.filter(item=>plan.projectIds.has(item.projectId)))if(worker.status==='running')this.stopWorker(worker.id);
  for(const environment of plan.branches){
   const parent=this.state.projects.find(item=>item.id===environment.projectId);
   if(!this.state.settings.simulationMode&&parent&&!plan.projectIds.has(parent.id)&&targets.includes(environment.path)){
    const git=spawnSync('where.exe',['git.exe'],{encoding:'utf8',windowsHide:true});
    if(git.status===0)spawnSync(git.stdout.trim().split(/\r?\n/)[0],['-C',parent.path,'worktree','remove','--force',environment.path],{encoding:'utf8',windowsHide:true});
   }
  }
  const databases=this.state.databases.filter(db=>plan.databaseNames.some(name=>name.toLowerCase()===db.name.toLowerCase()));
  // Prepare all rescue copies before dropping any schema. If a later export
  // fails, every live database is still available.
  if(!this.state.settings.simulationMode&&this.state.settings.autoBackup){
   for(const db of databases){
    const file=plainPath(path.join(this.dataDirectory,'backups',db.name+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'.sql'));
    if(existsSync(file))throw new Error('Er wordt al een back-up gemaakt. Probeer het opnieuw.');
    this.exportDatabase(db.id,file);files.add(file);
   }
  }
  for(const db of databases)this.deleteDatabase(db.id,false);
  for(const username of copyAccounts)this.deleteDatabaseUser(username);
  for(const target of targets){
   if(!existsSync(target))continue; // Git may already have removed this worktree.
   if(JSON.stringify(treeIdentity(target,false))!==JSON.stringify(identities[folders.indexOf(target)]))
    throw new Error('De verwijdermap is vervangen. De nieuwe gegevens zijn niet gewist.');
   rmSync(plainPath(target),{recursive:true,force:true,maxRetries:4,retryDelay:150});
  }
  for(const file of files)rmSync(plainPath(file),{force:true});
  this.state.securityFindings=this.state.securityFindings.filter(item=>!item.projectId||!plan.projectIds.has(item.projectId));this.state.portBindings=this.state.portBindings.filter(item=>![...plan.projectIds].some(projectId=>item.id.startsWith(`project-${projectId}-`)));
  this.state.projects=this.state.projects.filter(item=>!plan.projectIds.has(item.id));this.state.branchEnvironments=this.state.branchEnvironments.filter(item=>!plan.projectIds.has(item.projectId)&&!plan.projectIds.has(item.childProjectId));this.state.projectHealth=this.state.projectHealth.filter(item=>!plan.projectIds.has(item.projectId));this.state.productionParity=this.state.productionParity.filter(item=>!plan.projectIds.has(item.projectId));this.state.preflightReports=this.state.preflightReports.filter(item=>!plan.projectIds.has(item.projectId));this.state.testLabReports=this.state.testLabReports.filter(item=>!plan.projectIds.has(item.projectId));this.state.engineeringReports=this.state.engineeringReports.filter(item=>!item.projectId||!plan.projectIds.has(item.projectId));this.state.inspectorEvents=this.state.inspectorEvents.filter(item=>!item.projectId||!plan.projectIds.has(item.projectId));this.state.mailAddresses=this.state.mailAddresses.filter(item=>!item.projectId||!plan.projectIds.has(item.projectId));this.state.tasks=this.state.tasks.filter(item=>!item.projectId||!plan.projectIds.has(item.projectId));this.state.workers=this.state.workers.filter(item=>!plan.projectIds.has(item.projectId));this.state.shares=this.state.shares.filter(item=>!plan.projectIds.has(item.projectId));this.state.replayCaptures=this.state.replayCaptures.filter(item=>!item.projectId||!plan.projectIds.has(item.projectId));const workspaces=this.state.apiWorkspaces.filter(item=>item.projectId&&plan.projectIds.has(item.projectId)).map(item=>item.id);this.state.apiWorkspaces=this.state.apiWorkspaces.filter(item=>!item.projectId||!plan.projectIds.has(item.projectId));this.state.apiRuns=this.state.apiRuns.filter(item=>!workspaces.includes(item.workspaceId));this.state.startProfiles=this.state.startProfiles.map(item=>({...item,projectIds:item.projectIds.filter(projectId=>!plan.projectIds.has(projectId))}));this.state.actionOperations=this.state.actionOperations.filter(item=>!item.projectId||!plan.projectIds.has(item.projectId));this.state.safeChanges=this.state.safeChanges.filter(item=>!plan.projectIds.has(item.targetId));this.state.snapshots=this.state.snapshots.filter(item=>!plan.projectIds.has(item.projectId));this.vaultRecords=this.vaultRecords.filter(item=>!item.projectId||!plan.projectIds.has(item.projectId));this.saveVault();this.refreshBackups();this.writeVhosts();this.refreshBlueprints();this.refreshComponents();this.refreshRuntimeLifecycle();this.persist();this.log('warning','Projecten',`${plan.project.name} volledig verwijderd: ${plan.projects.length} projectmap(pen), ${plan.databaseNames.length} database(s), SSL, snapshots en gekoppelde LocalDeck-gegevens.`);return this.snapshot()
 }
 importXampp(xamppDirectory:string){const root=path.resolve(xamppDirectory),htdocs=path.join(root,'htdocs');if(!existsSync(htdocs)||!existsSync(path.join(root,'xampp-control.exe')))throw new Error('Dit lijkt geen geldige XAMPP-map te zijn.');const reserved=new Set(['dashboard','xampp','webalizer','img']);let added=0;for(const name of readdirSync(htdocs)){const projectPath=path.join(htdocs,name);if(reserved.has(name.toLowerCase())||!statSync(projectPath).isDirectory())continue;const files=readdirSync(projectPath);if(!files.some(file=>['index.php','composer.json','wp-config.php'].includes(file.toLowerCase())))continue;let slug=name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||`xampp-${added+1}`,domain=this.localDomain(slug),suffix=2;while(this.state.projects.some(project=>project.domain===domain||project.localAliases?.some(a=>a.domain===domain)))domain=this.localDomain(`${slug}-${suffix++}`);const isFramework=existsSync(path.join(projectPath,'public','index.php'));this.state.projects.push({id:crypto.randomUUID(),name,domain,path:projectPath,documentRoot:isFramework?path.join(projectPath,'public'):projectPath,phpVersion:this.state.settings.defaultPhpVersion,secure:true,createdAt:new Date().toISOString(),template:existsSync(path.join(projectPath,'wp-config.php'))?'wordpress':existsSync(path.join(projectPath,'artisan'))?'laravel':existsSync(path.join(projectPath,'bin','console'))?'symfony':'custom'});added++}this.writeVhosts();this.runProjectDoctor();this.persist();this.log(added?'success':'warning','XAMPP',added?`${added} projecten uit XAMPP geïmporteerd. Exporteer databases als SQL en importeer ze via Databases.`:'Geen geschikte projecten in XAMPP\\htdocs gevonden.');return this.snapshot()}
 readonly apacheRoutes=new ApacheRoutes();
 private writeVhosts(){
  const defaultPort=this.state.services.find(service=>service.id==='apache')?.port??80,file=path.join(this.dataDirectory,'apache','conf','localdeck-vhosts.conf'),baseConfig=path.join(this.dataDirectory,'apache','conf','httpd-localdeck.conf');mkdirSync(path.dirname(file),{recursive:true});const content=readTextIfPresent(baseConfig);if(content!==undefined){let updated=reconcileApacheListen(content,defaultPort);if(!/^LogFormat\s+.*\scombined\s*$/m.test(updated))updated=updated.replace(/^ServerName\s+/m,'LogFormat "%h %l %u %t \\"%r\\" %>s %b" combined\r\nServerName ');if(!/^LogFormat\s+.*\slocaldeck\s*$/m.test(updated))updated=updated.replace(/^ServerName\s+/m,'LogFormat "%h %l %u %t \\"%r\\" %>s %b %D" localdeck\r\nServerName ');if(!/^LoadModule env_module /m.test(updated)&&!updated.includes('!env_module')&&existsSync(path.join(this.dataDirectory,'apache','modules','mod_env.so')))updated=updated.replace(/^LoadModule dir_module/m,'<IfModule !env_module>\r\n LoadModule env_module modules/mod_env.so\r\n</IfModule>\r\nLoadModule dir_module');if(!/^LoadModule actions_module /m.test(updated))updated=updated.replace(/^LoadModule dir_module/m,'LoadModule actions_module modules/mod_actions.so\r\nLoadModule cgi_module modules/mod_cgi.so\r\nLoadModule dir_module');updated=updated.replace(/\r?\n<FilesMatch "\\\.php\$">[\s\S]*?<\/FilesMatch>/,'');if(updated!==content)writeFileSync(baseConfig,updated)}
  const www=this.webRootDirectory.replace(/\\/g,'/'),logs=path.join(this.dataDirectory,'logs').replace(/\\/g,'/'),extraPorts=new Set<number>();mkdirSync(path.join(this.dataDirectory,'logs'),{recursive:true});
  const phpHandler=(version:string)=>{const directory=this.phpDirectory(version).replace(/\\/g,'/'),handler=`localdeck-php-${version.replace(/\./g,'-')}`;return`ScriptAlias /__localdeck_php__/ "${directory}/"\n <Directory "${directory}">\n  Options ExecCGI\n  Require all granted\n </Directory>\n AddHandler ${handler} .php\n Action ${handler} "/__localdeck_php__/php-cgi.exe"`};
  const homeTls=this.homeCertificate();
  if(homeTls)extraPorts.add(this.sharedHttpsPort);
  const adminPort=this.state.services.find(service=>service.id==='phpmyadmin')?.port;
  const adminLink=adminPort&&Number.isInteger(adminPort)&&adminPort>0&&adminPort<=65535&&!existsSync(path.join(this.webRootDirectory,'phpmyadmin'))
   ?`RedirectMatch 302 "(?i)^/phpmyadmin/?$" "http://127.0.0.1:${adminPort}/"`:'';
  const homeConfig=`ServerName localhost\n ${routeMarker('localhost')}\n ServerAlias 127.0.0.1 ::1\n ${adminLink}\n DocumentRoot "${www}"\n DirectoryIndex index.html index.php\n ${projectBoundary(www,www)}\n <Directory "${www}">\n  AllowOverride All\n  Require all granted\n  <FilesMatch "^\\.">\n   Require all denied\n  </FilesMatch>\n </Directory>\n <LocationMatch "(?i)(?:^|/)\\.(?!well-known(?:/|$))">\n  Require all denied\n </LocationMatch>\n ${phpHandler(this.state.settings.defaultPhpVersion)}`;
  const home=`<VirtualHost *:${defaultPort}>\n ${homeConfig}\n</VirtualHost>`;
  // Put the loopback host first, including for IP requests without TLS SNI.
  const secureHome=homeTls?`<VirtualHost *:${this.sharedHttpsPort}>\n ${homeConfig}\n SSLEngine on\n SSLCertificateFile "${homeTls.certificate}"\n SSLCertificateKeyFile "${homeTls.key}"\n</VirtualHost>`:'';
  const phpTargets=this.state.phpVersions.filter(v=>v.installed).map(v=>({version:v.version,dir:this.phpDirectory(v.version)}));
  const dynamic=!this.state.settings.simulationMode&&phpTargets.length>0;
  let hasWelcome=false;
  const projects=this.state.projects.filter(project=>{if(!this.managedSites||this.state.settings.simulationMode)return true;try{return !!statSync(plainPath(project.path),{throwIfNoEntry:false})?.isDirectory()&&!!statSync(plainPath(project.documentRoot||project.path),{throwIfNoEntry:false})?.isDirectory()}catch{return false}}).map(project=>{const root=(project.documentRoot||project.path).replace(/\\/g,'/'),profile={...DEFAULT_PROFILE,...project.profile},httpPort=profile.isolated&&profile.httpPort?profile.httpPort:defaultPort,httpsPort=profile.isolated&&profile.httpsPort?profile.httpsPort:this.sharedHttpsPort,phpPort=this.phpPort(project.phpVersion),certificate=this.certificatePaths(project),cert=certificate.certificateFile.replace(/\\/g,'/'),key=certificate.keyFile.replace(/\\/g,'/'),httpsReady=project.secure&&existsSync(certificate.certificateFile)&&existsSync(certificate.keyFile);if(httpPort!==defaultPort)extraPorts.add(httpPort);if(httpsReady&&httpsPort!==defaultPort)extraPorts.add(httpsPort);const devDirectory=path.join(this.dataDirectory,'dev-pages',project.id);mkdirSync(devDirectory,{recursive:true});const devPath=devDirectory.replace(/\\/g,'/'),payload=JSON.stringify({project:project.name,domain:project.domain,php:project.phpVersion,phpPort,database:profile.databaseName||null,databaseEngine:profile.databaseEngine,environment:profile.environment,mail:profile.mailMode,branch:project.branch||null},null,2).replace(/</g,'\\u003c');writeFileSync(path.join(devDirectory,'index.php'),`<?php header('Content-Type: text/html; charset=utf-8'); $data = json_decode(<<<'JSON'\n${payload}\nJSON, true); ?><!doctype html><meta charset="utf-8"><title>LocalDeck · <?=htmlspecialchars($data['project'])?></title><style>body{font:15px system-ui;background:#0b0d12;color:#e9ecf3;padding:40px}main{max-width:720px;margin:auto;background:#151923;border:1px solid #34305b;border-radius:18px;padding:30px}b{color:#8f83ff}pre{background:#090b10;padding:18px;border-radius:10px;overflow:auto}a{color:#69dbca}</style><main><b>LOCALDECK DEVELOPER PAGE</b><h1><?=htmlspecialchars($data['project'])?></h1><p>Geïsoleerd projectprofiel en actuele ontwikkelgegevens.</p><pre><?=htmlspecialchars(json_encode($data, JSON_PRETTY_PRINT|JSON_UNESCAPED_SLASHES))?></pre><a href="/">Terug naar project</a></main>`);
   const welcome=welcomeConfig(project,devDirectory,this.interfaceLanguage);
   if(welcome)hasWelcome=true;
   const common=`ServerName ${project.domain}\n ${routeMarker(project.domain)}\n DocumentRoot "${root}"\n DirectoryIndex index.php index.html\n ${welcome}\n ${projectBoundary(root,www)}\n <Directory "${root}">\n  Options -Indexes\n  AllowOverride All\n  Require all granted\n  <FilesMatch "^\\.">\n   Require all denied\n  </FilesMatch>\n </Directory>\n <LocationMatch "(?i)(?:^|/)\\.(?!well-known(?:/|$))">\n  Require all denied\n </LocationMatch>\n ${dynamic?installSiteHandlers(this.dataDirectory,this.effectiveProject(project),phpTargets):phpHandler(project.phpVersion)}\n ErrorLog "${logs}/${project.id}-error.log"\n CustomLog "${logs}/${project.id}-access.log" localdeck${profile.debugToolbar?`\n Alias "/__localdeck" "${devPath}"\n <Directory "${devPath}">\n  AllowOverride None\n  Require all granted\n </Directory>`:''}`;const http=`<VirtualHost *:${httpPort}>\n ${common}\n</VirtualHost>`,https=httpsReady?`<VirtualHost *:${httpsPort}>\n ${common}\n SSLEngine on\n SSLCertificateFile "${cert}"\n SSLCertificateKeyFile "${key}"\n</VirtualHost>`:'';return`${http}\n${https}`});

  const listens=additionalListeners(readTextIfPresent(baseConfig)??'',path.dirname(file),extraPorts);
  // Drupal's fallback /index.php points outside a nested installation.
  const rewrite=this.state.projects.some(p=>p.installedApps?.some(a=>routed(a.kind)))
   ?'<IfModule !rewrite_module>\n LoadModule rewrite_module modules/mod_rewrite.so\n</IfModule>\n<IfModule !access_compat_module>\n LoadModule access_compat_module modules/mod_access_compat.so\n</IfModule>':'';
  const headers=hasWelcome&&existsSync(path.join(this.dataDirectory,'apache','modules','mod_headers.so'))
   ?'<IfModule !headers_module>\n LoadModule headers_module modules/mod_headers.so\n</IfModule>':'';
  this.apacheRoutes.write(file,[rewrite,headers,listens,home,secureHome,...projects].filter(Boolean).join('\n\n'))
 }
 private writeLandingMetadata(){if(!existsSync(this.webRootDirectory))return;const port=(id:ServiceId,fallback:number)=>this.state.services.find(s=>s.id===id)?.port??fallback;writeFileSync(path.join(this.webRootDirectory,'localdeck-runtime.json'),JSON.stringify({language:this.state.settings.language,apache:port('apache',80),php:port('php',9000),mysql:port('mysql',3306),phpmyadmin:port('phpmyadmin',8080)},null,2))}
 async repairRuntime(){mkdirSync(this.webRootDirectory,{recursive:true});mkdirSync(this.projectsDirectory,{recursive:true});mkdirSync(path.join(this.dataDirectory,'backups'),{recursive:true});this.syncFolderProjects();this.configurePhpMyAdminAutoLogin();this.writeVhosts();this.writeLandingMetadata();this.refreshPhpExtensions();this.refreshBackups();await this.runDiagnostics();this.persist();this.log('success','Herstel','Configuraties, startpagina en statusgegevens zijn opnieuw opgebouwd.');return this.snapshot()}
 exportDiagnostics(file:string){
  writeFileSync(file,JSON.stringify(privateReport(this.state,APP_VERSION),null,2));
  this.log('success','Diagnose','Diagnoserapport opgeslagen.');
  return this.snapshot()
 }

 private snapshotDirectory(){const directory=path.join(this.dataDirectory,'snapshots');mkdirSync(directory,{recursive:true});return directory}
 refreshSnapshots(){const directory=this.snapshotDirectory(),items:SnapshotInfo[]=[];for(const file of readdirSync(directory).filter(name=>name.endsWith('.snapshot.json'))){try{const item=JSON.parse(readFileSync(path.join(directory,file),'utf8'))as SnapshotInfo;if(existsSync(item.file))items.push(item)}catch{}}this.state.snapshots=items.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));return this.snapshot()}
 deleteSnapshot(id:string){const item=this.state.snapshots.find(snapshot=>snapshot.id===id);if(!item)throw new Error('Snapshot niet gevonden.');for(const file of[item.file,path.join(this.snapshotDirectory(),`${item.id}.snapshot.json`)])if(existsSync(file))unlinkSync(file);this.refreshSnapshots();this.persist();this.log('warning','Snapshots',`Snapshot van ${item.projectName} verwijderd.`);return this.snapshot()}
 registerSnapshot(metadataFile:string){if(!existsSync(metadataFile))throw new Error('Snapshotmetadata ontbreekt.');const item=JSON.parse(readFileSync(metadataFile,'utf8'))as SnapshotInfo;if(!existsSync(item.file))throw new Error('Snapshotarchief ontbreekt.');this.refreshSnapshots();this.persist();this.log('success','Snapshots',`Snapshot voor ${item.projectName} gemaakt.`);return this.snapshot()}

 private projectManifest(project:Project){const profile={...DEFAULT_PROFILE,...project.profile,env:this.publicEnvironment(project.profile?.env)},secretKeys=this.vaultRecords.filter(item=>item.projectId===project.id).map(item=>item.key).sort(),production=project.production??{php:project.phpVersion,database:`${profile.databaseEngine}:${profile.databaseVersion}`,webServer:profile.webServer,requiredEnv:[...new Set([...Object.keys(profile.env),...secretKeys])].sort()};return{schemaVersion:3,kind:'LocalDeckProjectCapsule',exportedBy:`LocalDeck ${APP_VERSION}`,name:project.name,domain:project.domain,documentRoot:path.relative(project.path,project.documentRoot||project.path)||'.',php:{version:project.phpVersion,extensions:profile.phpExtensions,xdebug:profile.xdebugMode},web:{server:profile.webServer,https:project.secure,httpPort:profile.httpPort,httpsPort:profile.httpsPort},database:{engine:profile.databaseEngine,version:profile.databaseVersion,name:profile.databaseName,branching:true},services:{mail:profile.mailMode,scheduler:profile.schedulerEnabled,redis:true},production,environment:profile.environment,env:profile.env,secrets:secretKeys,template:project.template??'custom',repository:{url:project.repositoryUrl,branch:project.branch},profile,tasks:this.state.tasks.filter(task=>!task.projectId||task.projectId===project.id).map(({lastRunAt,lastExitCode,...task})=>task)}}
 writeProjectManifest(projectId:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const manifest=this.projectManifest(project),serialized=JSON.stringify(manifest,null,2),yaml=`# LocalDeck Project Capsule — veilig deelbaar, zonder geheime waarden\n${stringifyYaml(manifest,{indent:2,lineWidth:110})}`,hash=createHash('sha256').update(yaml).digest('hex');writeFileSync(path.join(project.path,'.localdeck.json'),serialized);writeFileSync(path.join(project.path,'.localdeck.yml'),yaml);writeFileSync(path.join(project.path,'.localdeck.lock.json'),JSON.stringify({schemaVersion:3,capsuleSchemaVersion:3,blueprintHash:hash,localDeckVersion:APP_VERSION,lockedAt:new Date().toISOString(),runtime:{php:project.phpVersion,webServer:project.profile?.webServer,database:`${project.profile?.databaseEngine}:${project.profile?.databaseVersion}`}},null,2));this.refreshBlueprints();this.log('success','Project Capsule',`.localdeck.yml en controleerbare lockfile bijgewerkt voor ${project.name}.`);return this.snapshot()}
 updateProjectProfile(projectId:string,patch:Partial<ProjectProfile>){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');for(const port of[patch.httpPort,patch.httpsPort])if(port!==undefined&&(!Number.isInteger(port)||port<1024||port>65535))throw new Error('Geïsoleerde projectpoorten moeten tussen 1024 en 65535 liggen.');const nextHttp=patch.httpPort??project.profile?.httpPort,nextHttps=patch.httpsPort??project.profile?.httpsPort;if(nextHttp!==undefined&&nextHttp===nextHttps)throw new Error('HTTP en HTTPS moeten verschillende poorten gebruiken.');for(const[protocol,port]of[['HTTP',patch.httpPort],['HTTPS',patch.httpsPort]]as const)if(port!==undefined){if(this.state.services.some(service=>service.port===port))throw new Error(`Deze geïsoleerde ${protocol}-poort wordt al door ${this.state.services.find(service=>service.port===port)?.name} gebruikt.`);if(this.state.projects.some(other=>other.id!==projectId&&(other.profile?.httpPort===port||other.profile?.httpsPort===port)))throw new Error(`Deze geïsoleerde ${protocol}-poort wordt al door een ander project gebruikt.`)}project.profile={...DEFAULT_PROFILE,...project.profile,...patch,env:{...DEFAULT_PROFILE.env,...project.profile?.env,...patch.env}};this.writeProjectManifest(projectId);this.writeVhosts();this.persist();this.log('success','Projectprofiel',`Profiel van ${project.name} bijgewerkt.`);return this.snapshot()}
 setProjectPhpVersion(projectId:string,version:string){const project=this.state.projects.find(item=>item.id===projectId),php=this.state.services.find(item=>item.id==='php');if(!project)throw new Error('Project niet gevonden.');if(!this.state.phpVersions.some(item=>item.version===version))throw new Error('Deze PHP-versie wordt niet ondersteund.');if(php?.status==='running')throw new Error('Stop PHP eerst voordat je de projectversie wijzigt.');if(!this.state.settings.simulationMode&&!existsSync(path.join(this.phpDirectory(version),'php-cgi.exe')))throw new Error(`PHP ${version} is nog niet geïnstalleerd.`);project.phpVersion=version;this.writeProjectManifest(projectId);this.writeVhosts();this.refreshComponents();this.persist();this.log('success','Projectruntime',`${project.name} gebruikt nu PHP ${version}.`);return this.snapshot()}
 importProjectManifest(file:string){const source=readFileSync(file,'utf8').replace(/^\uFEFF/,''),manifest=/\.ya?ml$/i.test(file)?parseYaml(source):JSON.parse(source),root=path.dirname(file),schema=Number(manifest.schemaVersion);if(![1,2,3].includes(schema))throw new Error('Deze LocalDeck-capsuleversie wordt niet ondersteund.');if(schema===3&&manifest.kind!=='LocalDeckProjectCapsule')throw new Error('Dit is geen geldige LocalDeck Project Capsule.');const phpVersion=String(manifest.php?.version||manifest.phpVersion||this.state.settings.defaultPhpVersion),documentRoot=manifest.documentRoot?path.resolve(root,String(manifest.documentRoot)):root,profile={...DEFAULT_PROFILE,...manifest.profile,databaseEngine:manifest.database?.engine||manifest.profile?.databaseEngine||'mysql',databaseVersion:manifest.database?.version||manifest.profile?.databaseVersion||'8.4',databaseName:manifest.database?.name||manifest.profile?.databaseName,xdebugMode:manifest.php?.xdebug||manifest.profile?.xdebugMode||'off',env:{...DEFAULT_PROFILE.env,...this.publicEnvironment(manifest.env),...this.publicEnvironment(manifest.profile?.env)}},production=manifest.production?{php:String(manifest.production.php||phpVersion),database:String(manifest.production.database||`${profile.databaseEngine}:${profile.databaseVersion}`),webServer:String(manifest.production.webServer||profile.webServer)as ProjectProfile['webServer'],requiredEnv:Array.isArray(manifest.production.requiredEnv)?manifest.production.requiredEnv.map(String):Object.keys(profile.env)}:undefined;return this.addProject({name:String(manifest.name||path.basename(root)),path:root,documentRoot,domain:String(manifest.domain||this.localDomain(path.basename(root).toLowerCase())),phpVersion,secure:manifest.web?.https??manifest.secure!==false,template:manifest.template,repositoryUrl:manifest.repository?.url,branch:manifest.repository?.branch,profile,production})}

 getDatabaseTables(id:string):DatabaseTable[]{const database=this.state.databases.find(item=>item.id===id);if(!database)throw new Error('Database niet gevonden.');if(this.state.settings.simulationMode)return[];const sql=`SELECT TABLE_NAME,TABLE_ROWS,ENGINE,ROUND((DATA_LENGTH+INDEX_LENGTH)/1024/1024,2),TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA='${database.name.replace(/'/g,"''")}' ORDER BY TABLE_NAME`;const output=this.mysql(['-N','-e',sql]);return output.trim()?output.trim().split(/\r?\n/).map(line=>{const[name,rows,engine,size,collation]=line.split('\t');return{name,rows:Number(rows||0),engine:engine||'—',size:`${size||0} MB`,collation:collation||'—'}}):[]}
 queryDatabase(id:string,query:string):DatabaseQueryResult{const database=this.state.databases.find(item=>item.id===id);if(!database)throw new Error('Database niet gevonden.');if(query.length>20_000)throw new Error('De SQL-opdracht is te lang.');const clean=query.trim().replace(/;\s*$/,'');if(!/^(SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i.test(clean)||/;|\b(INTO\s+(OUTFILE|DUMPFILE)|FOR\s+UPDATE|LOCK\s+IN\s+SHARE\s+MODE|SLEEP\s*\()\b/i.test(clean))throw new Error('De ingebouwde editor staat alleen veilige leesopdrachten toe. Gebruik phpMyAdmin voor wijzigingen.');const limited=/^SELECT\b/i.test(clean)&&!/\bLIMIT\s+\d+/i.test(clean),sql=limited?`${clean} LIMIT 200`:clean,start=Date.now();if(this.state.settings.simulationMode)return{columns:['status'],rows:[{status:'Simulatiemodus'}],durationMs:Date.now()-start,limited};const output=this.mysql(['-D',database.name,'--batch','--raw','-e',sql]),lines=output.replace(/\r/g,'').trimEnd().split('\n'),durationMs=Date.now()-start;if(!lines[0])return{columns:[],rows:[],durationMs,limited};const columns=lines[0].split('\t'),rows=lines.slice(1).map(line=>Object.fromEntries(columns.map((column,index)=>[column,line.split('\t')[index]??null])));this.log('info','Database',`Leesopdracht uitgevoerd op ${database.name}: ${rows.length} rijen in ${durationMs} ms.`);return{columns,rows,durationMs,limited}}
 getDatabaseUsers():DatabaseUser[]{if(this.state.settings.simulationMode)return[{user:'localdeck_demo',host:'127.0.0.1',plugin:'caching_sha2_password',locked:false}];const output=this.mysql(['-N','-e',"SELECT User,Host,plugin,account_locked FROM mysql.user WHERE User <> 'mysql.infoschema' AND User <> 'mysql.session' AND User <> 'mysql.sys' ORDER BY User,Host"]);return output.trim()?output.trim().split(/\r?\n/).map(line=>{const[user,host,plugin,locked]=line.split('\t');return{user,host,plugin,locked:locked==='Y'}}):[]}
 createDatabaseUser(databaseId:string,username:string,password:string){const database=this.state.databases.find(item=>item.id===databaseId),user=username.trim();if(!database)throw new Error('Database niet gevonden.');if(!/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(user))throw new Error('Gebruik 1–32 letters, cijfers of underscores voor de gebruiker.');if(password.length<12)throw new Error('Gebruik een wachtwoord van minimaal 12 tekens.');if(!this.state.settings.simulationMode){const escaped=password.replace(/'/g,"''");this.mysqlInput(`CREATE USER IF NOT EXISTS '${user}'@'127.0.0.1' IDENTIFIED BY '${escaped}'; ALTER USER '${user}'@'127.0.0.1' IDENTIFIED BY '${escaped}'; GRANT ALL PRIVILEGES ON \`${database.name}\`.* TO '${user}'@'127.0.0.1'; FLUSH PRIVILEGES;`)}this.log('success','Databasegebruikers',`${user}@127.0.0.1 heeft alleen rechten op ${database.name}.`);return this.snapshot()}
 deleteDatabaseUser(username:string,host='127.0.0.1'){const user=username.trim(),cleanHost=host.trim();if(user==='root')throw new Error('De ingebouwde rootgebruiker kan niet via LocalDeck worden verwijderd.');if(!/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(user)||!['127.0.0.1','localhost'].includes(cleanHost))throw new Error('Ongeldige lokale databasegebruiker.');if(!this.state.settings.simulationMode)this.mysql(['-e',`DROP USER IF EXISTS '${user}'@'${cleanHost}'`]);this.log('warning','Databasegebruikers',`${user}@${cleanHost} verwijderd.`);return this.snapshot()}

 saveSecret(key:string,value:string,projectId?:string){const clean=key.trim().toUpperCase();if(!/^[A-Z][A-Z0-9_]{1,63}$/.test(clean))throw new Error('Gebruik 2–64 hoofdletters, cijfers of underscores voor de sleutelnaam.');if(!value||value.length>16_384)throw new Error('De geheime waarde is leeg of te lang.');if(projectId&&!this.state.projects.some(project=>project.id===projectId))throw new Error('Project niet gevonden.');if(!this.secretCodec?.available())throw new Error('Windows-versleuteling is op dit systeem nog niet beschikbaar.');const existing=this.vaultRecords.find(item=>item.key===clean&&item.projectId===projectId),record:VaultRecord={id:existing?.id??crypto.randomUUID(),key:clean,projectId,scope:projectId?'project':'global',updatedAt:new Date().toISOString(),encryption:this.secretCodec.name,encryptedValue:this.secretCodec.encrypt(value)};this.vaultRecords=this.vaultRecords.filter(item=>item.id!==record.id);this.vaultRecords.push(record);this.saveVault();if(projectId)this.writeProjectManifest(projectId);this.log('success','Secret Vault',`${clean} versleuteld opgeslagen${projectId?' voor het project':' als globale sleutel'}.`);return this.snapshot()}
 deleteSecret(id:string){const record=this.vaultRecords.find(item=>item.id===id);if(!record)throw new Error('Geheime sleutel niet gevonden.');this.vaultRecords=this.vaultRecords.filter(item=>item.id!==id);this.saveVault();if(record.projectId&&this.state.projects.some(project=>project.id===record.projectId))this.writeProjectManifest(record.projectId);this.log('warning','Secret Vault',`${record.key} uit de kluis verwijderd.`);return this.snapshot()}

 addTask(task:Omit<ProjectTask,'id'|'lastRunAt'|'lastExitCode'>){if(!SAFE_PROJECT_COMMANDS.has(task.command))throw new Error('Kies composer, php, npm, git of node als uitvoerbaar programma.');validateProcessArguments(task.args);const item:ProjectTask={...task,args:[...task.args],id:crypto.randomUUID()};this.state.tasks.push(item);this.persist();return this.snapshot()}
 deleteTask(id:string){if(DEFAULT_TASKS.some(task=>task.id===id))throw new Error('Ingebouwde taken kunnen niet worden verwijderd.');this.state.tasks=this.state.tasks.filter(task=>task.id!==id);this.persist();return this.snapshot()}
 async runTask(projectId:string,taskId:string){const project=this.state.projects.find(item=>item.id===projectId),task=this.state.tasks.find(item=>item.id===taskId&&(!item.projectId||item.projectId===projectId));if(!project||!task)throw new Error('Project of taak niet gevonden.');if(!SAFE_PROJECT_COMMANDS.has(task.command))throw new Error('Deze taak gebruikt geen toegestaan programma.');let executable:string,args=validateProcessArguments([...task.args]);const php=path.join(this.phpDirectory(project.phpVersion),'php.exe');if(task.command==='composer'){executable=php;args=[path.join(this.dataDirectory,'composer.phar'),...args]}else if(task.command==='php')executable=php;else if(task.command==='npm'){const found=spawnSync('where.exe',['npm.cmd'],{encoding:'utf8',windowsHide:true});if(found.status!==0)throw new Error('npm is niet geïnstalleerd.');const npmDirectory=path.dirname(found.stdout.trim().split(/\r?\n/)[0]),node=path.join(npmDirectory,'node.exe'),cli=path.join(npmDirectory,'node_modules','npm','bin','npm-cli.js');if(!existsSync(node)||!existsSync(cli))throw new Error('npm is niet veilig uitvoerbaar: node.exe of npm-cli.js ontbreekt.');executable=node;args=[cli,...args]}else{const known=task.command==='git'?'git.exe':'node.exe',found=spawnSync('where.exe',[known],{encoding:'utf8',windowsHide:true});if(found.status!==0)throw new Error(`${task.command} is niet geïnstalleerd.`);executable=found.stdout.trim().split(/\r?\n/)[0]}if(!existsSync(executable))throw new Error(`${task.command} is niet geïnstalleerd.`);this.log('info','Taken',`${task.name} gestart voor ${project.name} met PHP ${project.phpVersion}.`);return new Promise<AppState>((resolve,reject)=>{const child=spawn(executable,args,{cwd:project.path,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],env:{...process.env,...this.publicEnvironment(project.profile?.env),...this.runtimeEnvironment(project.id),LOCALDECK_PHP_VERSION:project.phpVersion}});child.stdout?.on('data',data=>this.log('info',task.name,String(data).trim()));child.stderr?.on('data',data=>this.log('warning',task.name,String(data).trim()));child.once('error',reject);child.on('exit',code=>{task.lastRunAt=new Date().toISOString();task.lastExitCode=code??-1;this.persist();if(code===0){this.log('success','Taken',`${task.name} voltooid.`);resolve(this.snapshot())}else reject(new Error(`${task.name} stopte met code ${code}.`))})})}

 scanSecurity(){const findings:SecurityFinding[]=[];const add=(finding:Omit<SecurityFinding,'id'|'resolved'>)=>findings.push({...finding,id:crypto.randomUUID(),resolved:false});if(!this.runtimeComplete())add({severity:'critical',category:'Runtime',title:'Runtime ontbreekt of is onvolledig',detail:'Installeer of herstel de onderdelen via de pagina Installatie.',fixable:false});if(!this.state.settings.requireSignedUpdates)add({severity:'warning',category:'Updates',title:'Ondertekende updates zijn nog niet verplicht',detail:'Schakel dit in zodra een officieel LocalDeck-codecertificaat beschikbaar is.',fixable:true});if(this.state.settings.webControlEnabled)add({severity:'info',category:'Netwerk',title:'Webbeheer is alleen lokaal bereikbaar',detail:`127.0.0.1:${this.state.settings.webControlPort}`,fixable:false});for(const project of this.state.projects){const certificate=this.certificatePaths(project),certificateReady=existsSync(certificate.certificateFile)&&existsSync(certificate.keyFile);if(!certificateReady&&!this.localHttpsConfigured)add({severity:'info',category:'HTTPS',title:project.name+': lokaal HTTP',detail:'HTTPS is optioneel via Websites → Lokaal HTTPS.',fixable:false,projectId:project.id});else if(!project.secure||!certificateReady)add({severity:'warning',category:'HTTPS',title:!project.secure?`${project.name} gebruikt geen HTTPS`:`Eigen SSL-certificaat ontbreekt voor ${project.name}`,detail:project.domain,fixable:true,projectId:project.id});if(existsSync(path.join(project.documentRoot||project.path,'.env')))add({severity:'info',category:'Project',title:`Bescherm .env voor ${project.name}`,detail:'LocalDeck blokkeert dotfiles in de gegenereerde Apache-vhost.',fixable:false,projectId:project.id});if(!existsSync(path.join(project.path,'composer.lock'))&&existsSync(path.join(project.path,'composer.json')))add({severity:'warning',category:'Dependencies',title:`Composer-lock ontbreekt voor ${project.name}`,detail:'Reproduceerbare dependencyversies zijn niet vastgelegd.',fixable:false,projectId:project.id})}this.state.securityFindings=findings;this.emit('change',this.snapshot());this.log(findings.some(item=>item.severity==='critical')?'warning':'success','Beveiliging',`${findings.length} beveiligingscontroles afgerond.`);return this.snapshot()}
 fixSecurity(id:string){const finding=this.state.securityFindings.find(item=>item.id===id);if(!finding||!finding.fixable)throw new Error('Deze bevinding kan niet automatisch worden hersteld.');if(finding.category==='Updates')this.state.settings.requireSignedUpdates=true;else if(finding.category==='HTTPS'&&finding.projectId){const project=this.state.projects.find(item=>item.id===finding.projectId);if(project)project.secure=true}else if(finding.category==='Runtime')throw new Error('Gebruik Runtime installeren om ontbrekende onderdelen veilig te herstellen.');finding.resolved=true;this.writeVhosts();this.persist();return this.scanSecurity()}

 async repairAll(){this.invalidatePortInspection();const actions:RepairAction[]=[];const record=(label:string,status:RepairAction['status'],detail:string)=>actions.push({id:crypto.randomUUID(),label,status,detail});for(const directory of['www','backups','snapshots','downloads']){mkdirSync(path.join(this.dataDirectory,directory),{recursive:true});record(`Map ${directory}`,'ok','Aanwezig')}for(const service of this.state.services){if(!service.installed){record(service.name,'warning','Onderdeel ontbreekt');continue}const separate=await this.separateProcess(service.id);if(separate){record(service.name,'warning',separate);continue}const info=await this.inspectPort(service.id);if(this.runningPorts.has(service.id)&&this.runningPorts.get(service.id)!==service.port){record(service.name,'warning','Actief op '+this.runningPorts.get(service.id)+', ingesteld op '+service.port+'. Stop en start de service om de instelling toe te passen.');continue}if(info.status==='occupied'){try{const old=service.port;this.updateServicePort(service.id,info.suggestedPort,true);record(`${service.name}-poort`,'fixed',`${old} → ${service.port}; extern conflict omzeild`)}catch(error){record(`${service.name}-poort`,'failed',error instanceof Error?error.message:String(error))}}else record(`${service.name}-poort`,'ok',info.status==='localdeck'?`${service.port} · actief via LocalDeck`:String(service.port))}try{if(!this.hasProcess('mysql')&&!await this.separateProcess('mysql'))this.syncMysqlPort(this.state.services.find(service=>service.id==='mysql')!.port);this.configurePhpMyAdminAutoLogin();this.writeVhosts();this.writeLandingMetadata();for(const project of this.state.projects)this.writeProjectManifest(project.id);record('Configuraties','fixed','Vhosts, phpMyAdmin, metadata en projectprofielen opnieuw opgebouwd')}catch(error){record('Configuraties','failed',error instanceof Error?error.message:String(error))}this.refreshPhpExtensions();this.refreshBackups();this.refreshSnapshots();await this.runDiagnostics();this.scanSecurity();this.state.repairActions=actions;this.persist();this.log('success','Automatisch herstel',`${actions.filter(item=>item.status==='fixed').length} onderdelen hersteld.`);return this.snapshot()}

 runProjectDoctor(projectId?:string){const selected=projectId?this.state.projects.filter(project=>project.id===projectId):this.state.projects,reports:ProjectHealthReport[]=selected.map(project=>{const checks:ProjectHealthCheck[]=[],add=(id:string,label:string,status:ProjectHealthCheck['status'],detail:string,fixable=false)=>checks.push({id,label,status,detail,fixable}),root=project.path,documentRoot=project.documentRoot||root,vhosts=path.join(this.dataDirectory,'apache','conf','localdeck-vhosts.conf');add('root','Projectmap',existsSync(root)?'ok':'error',existsSync(root)?root:'De projectmap bestaat niet.');add('document-root','Document root',existsSync(documentRoot)?'ok':'error',existsSync(documentRoot)?documentRoot:'De ingestelde document root ontbreekt.',true);const entry=['index.php','index.html'].some(file=>existsSync(path.join(documentRoot,file)));add('entrypoint','Startbestand',entry?'ok':'warning',entry?'index.php of index.html gevonden.':'Geen index.php of index.html in de document root.');const php=existsSync(path.join(this.phpDirectory(project.phpVersion),'php-cgi.exe'));add('php','PHP-runtime',php?'ok':'error',php?`PHP ${project.phpVersion} is aanwezig.`:`PHP ${project.phpVersion} ontbreekt.`);const vhost=existsSync(vhosts)&&readFileSync(vhosts,'utf8').includes(`ServerName ${project.domain}`);add('vhost','Apache-vhost',vhost?'ok':'warning',vhost?'Vhost is gegenereerd.':'Vhost ontbreekt of is verouderd.',true);const localHost=project.domain.endsWith('.localhost'),managed=/\.(?:test|local)$/.test(project.domain),ready=localHost||managed&&projectDomainConfigured(project.domain,this.state.settings.dnsMode);add('domain','Lokaal domein',ready?'ok':managed?'warning':'error',localHost?'Werkt zonder hosts-bestandswijziging.':ready?'Lokaal domein ingesteld.':managed?'Synchroniseer de lokale domeinen.':'Geen ondersteund lokaal domein.',managed&&!ready);if(existsSync(path.join(root,'composer.json')))add('composer-lock','Composer lock',existsSync(path.join(root,'composer.lock'))?'ok':'warning',existsSync(path.join(root,'composer.lock'))?'Dependencyversies zijn vastgezet.':'composer.lock ontbreekt.');if(existsSync(path.join(root,'package.json')))add('node-lock','Node lock',readdirSync(root).some(file=>['package-lock.json','pnpm-lock.yaml','yarn.lock'].includes(file))?'ok':'warning','Controle op reproduceerbare Node-dependencies.');if(project.profile?.databaseName)add('database','Database',this.state.databases.some(item=>item.name===project.profile?.databaseName)?'ok':'warning',this.state.databases.some(item=>item.name===project.profile?.databaseName)?`${project.profile.databaseName} is bekend.`:`${project.profile.databaseName} is nog niet aangemaakt.`);if(project.secure){const certificate=this.certificatePaths(project),certificateReady=existsSync(certificate.certificateFile)&&existsSync(certificate.keyFile);if(certificateReady||this.localHttpsConfigured)add('https','HTTPS-certificaat',certificateReady?'ok':'warning',certificateReady?`Eigen certificaat voor ${project.domain} aanwezig.`:`Eigen certificaat voor ${project.domain} ontbreekt.`,true)}let writable=false;try{accessSync(root,constants.W_OK);writable=true}catch{}add('writable','Schrijfrechten',writable?'ok':'error',writable?'Projectmap is schrijfbaar.':'LocalDeck kan niet naar de projectmap schrijven.');const errors=checks.filter(check=>check.status==='error').length,warnings=checks.filter(check=>check.status==='warning').length,score=Math.max(0,100-errors*25-warnings*8),status=errors?'error':warnings?'warning':'ok';return{projectId:project.id,projectName:project.name,domain:project.domain,score,status,checkedAt:new Date().toISOString(),checks} satisfies ProjectHealthReport});this.state.projectHealth=projectId?[...this.state.projectHealth.filter(report=>report.projectId!==projectId),...reports]:reports;this.emit('change',this.snapshot());return this.snapshot()}
 repairProject(projectId:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');if(!existsSync(project.path))throw new Error('De projectmap ontbreekt en kan niet automatisch worden hersteld.');if(!existsSync(project.documentRoot||project.path)){const detected=this.detectProject(project.path);project.documentRoot=detected.documentRoot;project.template=detected.template}this.writeProjectManifest(projectId);this.writeVhosts();this.writeLandingMetadata();this.persist();this.runProjectDoctor(projectId);this.log('success','Product Doctor',`${project.name}: veilige configuratie opnieuw opgebouwd.`);return this.snapshot()}
 runProductionParity(projectId:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');this.refreshBlueprints();const capsuleFile=path.join(project.path,'.localdeck.yml');let manifest:any=this.projectManifest(project);try{if(existsSync(capsuleFile))manifest=parseYaml(readFileSync(capsuleFile,'utf8'))}catch(error){throw new Error(`Project Capsule is geen geldige YAML: ${error instanceof Error?error.message:String(error)}`)}const expected=manifest?.production??{},profile={...DEFAULT_PROFILE,...project.profile},checks:ProductionParityReport['checks']=[],add=(id:string,label:string,local:string,wanted:string,status:'ok'|'warning'|'error',detail:string)=>checks.push({id,label,local,expected:wanted,status,detail}),expectedPhp=String(expected.php||project.phpVersion),expectedDatabase=String(expected.database||`${profile.databaseEngine}:${profile.databaseVersion}`),expectedWeb=String(expected.webServer||profile.webServer),requiredEnv=Array.isArray(expected.requiredEnv)?expected.requiredEnv.map(String):[];project.production={php:expectedPhp,database:expectedDatabase,webServer:expectedWeb as ProjectProfile['webServer'],requiredEnv};add('php','PHP-versie',project.phpVersion,expectedPhp,project.phpVersion===expectedPhp?'ok':'error',project.phpVersion===expectedPhp?'Lokale en productieversie zijn gelijk.':'Pas de projectruntime of het productieprofiel aan.');const localDatabase=`${profile.databaseEngine}:${profile.databaseVersion}`;add('database','Database-engine',localDatabase,expectedDatabase,localDatabase===expectedDatabase?'ok':'error',localDatabase===expectedDatabase?'Database-engine en hoofdversie sluiten aan.':'Databasegedrag kan tussen lokaal en productie verschillen.');add('webserver','Webserver',profile.webServer,expectedWeb,profile.webServer===expectedWeb?'ok':'warning',profile.webServer===expectedWeb?'De webserver is gelijk.':'Controleer rewrites, headers en cachegedrag extra.');const envKeys=new Set([...Object.keys(profile.env||{}),...this.vaultRecords.filter(item=>!item.projectId||item.projectId===project.id).map(item=>item.key)]),missing=requiredEnv.filter((key:string)=>!envKeys.has(key));add('environment','Vereiste omgevingssleutels',`${requiredEnv.length-missing.length}/${requiredEnv.length}`,String(requiredEnv.length),missing.length?'error':'ok',missing.length?`Ontbreekt: ${missing.join(', ')}`:'Alle vereiste sleutelnamen zijn aanwezig; waarden blijven geheim.');const composerNeeded=existsSync(path.join(project.path,'composer.json')),composerLocked=existsSync(path.join(project.path,'composer.lock'));if(composerNeeded)add('composer-lock','Composer lock',composerLocked?'aanwezig':'ontbreekt','aanwezig',composerLocked?'ok':'error',composerLocked?'PHP-dependencies zijn reproduceerbaar.':'Maak composer.lock voordat je publiceert.');const nodeNeeded=existsSync(path.join(project.path,'package.json')),nodeLocked=['package-lock.json','pnpm-lock.yaml','yarn.lock'].some(file=>existsSync(path.join(project.path,file)));if(nodeNeeded)add('node-lock','Node lock',nodeLocked?'aanwezig':'ontbreekt','aanwezig',nodeLocked?'ok':'warning',nodeLocked?'Node-dependencies zijn reproduceerbaar.':'Leg de frontend-dependencies vast.');const blueprint=this.state.blueprints.find(item=>item.projectId===project.id);add('capsule-lock','Capsule-integriteit',blueprint?.locked?'geldig':'gewijzigd','geldig',blueprint?.locked?'ok':'warning',blueprint?.locked?'Project Capsule komt overeen met de lockfile.':'Schrijf de capsule opnieuw nadat je bewuste wijzigingen hebt gecontroleerd.');const errors=checks.filter(check=>check.status==='error').length,warnings=checks.filter(check=>check.status==='warning').length,report:ProductionParityReport={projectId:project.id,projectName:project.name,score:Math.max(0,100-errors*25-warnings*8),status:errors?'error':warnings?'warning':'ok',checkedAt:new Date().toISOString(),checks};this.state.productionParity=[...this.state.productionParity.filter(item=>item.projectId!==project.id),report];this.persist();this.emit('change',this.snapshot());this.log(report.status==='ok'?'success':'warning','Productiepariteit',`${project.name}: score ${report.score}/100.`);return this.snapshot()}
 async runPreflight(projectId:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const startedAt=new Date().toISOString(),steps:PreflightReport['steps']=[],add=(id:string,label:string,status:'ok'|'warning'|'error',detail:string,durationMs:number)=>steps.push({id,label,status,detail,durationMs}),run=(id:string,label:string,command:string,args:string[],required=false)=>{const started=Date.now(),result=spawnSync(command,args,{cwd:project.path,encoding:'utf8',windowsHide:true,timeout:120_000,maxBuffer:8*1024*1024,env:{...process.env,...this.publicEnvironment(project.profile?.env),...this.runtimeEnvironment(project.id)}}),missing=result.error&&'code'in result.error&&result.error.code==='ENOENT',status=missing&&!required?'warning':result.status===0?'ok':'error',detail=missing?'Hulpprogramma niet geïnstalleerd.':result.status===0?(result.stdout.trim().split(/\r?\n/).slice(-2).join(' ')||'Geslaagd.'):(result.stderr||result.stdout||result.error?.message||`Stopcode ${result.status}`).trim().slice(0,700);add(id,label,status,detail,Date.now()-started)};const php=path.join(this.phpDirectory(project.phpVersion),'php.exe');if(existsSync(php)){const phpFiles=readdirSync(project.documentRoot||project.path).filter(file=>file.toLowerCase().endsWith('.php')).slice(0,30);if(phpFiles.length)for(const file of phpFiles)run(`php-lint-${file}`,`PHP lint · ${file}`,php,['-l',path.join(project.documentRoot||project.path,file)],true);else add('php-lint','PHP syntaxcontrole','warning','Geen PHP-bestanden in de document root gevonden.',0)}else add('php-runtime','PHP-runtime','error',`PHP ${project.phpVersion} ontbreekt.`,0);if(existsSync(path.join(project.path,'composer.json'))){const composer=path.join(this.dataDirectory,'composer.phar');if(existsSync(php)&&existsSync(composer)){run('composer-validate','Composer validate',php,[composer,'validate','--no-check-publish'],true);run('composer-audit','Composer audit',php,[composer,'audit','--format=plain'],false)}else add('composer','Composercontrole','warning','Composer of de project-PHP-runtime ontbreekt.',0)}if(existsSync(path.join(project.path,'package.json'))){const npm=spawnSync('where.exe',['npm.cmd'],{encoding:'utf8',windowsHide:true});if(npm.status===0)run('npm-test','Frontend tests',npm.stdout.trim().split(/\r?\n/)[0],['test','--','--run'],false);else add('npm-test','Frontend tests','warning','npm is niet geïnstalleerd.',0)}this.runProductionParity(projectId);const parity=this.state.productionParity.find(item=>item.projectId===projectId);add('production-parity','Productiepariteit',parity?.status??'warning',parity?`${parity.score}/100`:'Niet beschikbaar.',0);const status:PreflightReport['status']=steps.some(step=>step.status==='error')?'error':steps.some(step=>step.status==='warning')?'warning':'ok',report:PreflightReport={projectId:project.id,projectName:project.name,status,startedAt,finishedAt:new Date().toISOString(),steps};this.state.preflightReports=[...this.state.preflightReports.filter(item=>item.projectId!==project.id),report];this.emit('change',this.snapshot());this.log(status==='ok'?'success':'warning','Lokale CI',`${project.name}: ${steps.filter(step=>step.status==='ok').length}/${steps.length} controles geslaagd.`);return this.snapshot()}
 async runTestLab(projectId:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const apachePort=this.state.services.find(item=>item.id==='apache')?.port??80,url=`http://127.0.0.1:${apachePort}/`,checks:TestLabReport['checks']=[],started=Date.now(),add=(id:string,label:string,status:'ok'|'warning'|'error',detail:string)=>checks.push({id,label,status,detail});let html='';try{const response=await fetch(url,{headers:{host:project.domain,'x-localdeck-testlab':'1'},redirect:'manual',signal:AbortSignal.timeout(12_000)});html=await response.text();add('http','HTTP-respons',response.status<400?'ok':'error',`${response.status} ${response.statusText}`);add('content','Pagina-inhoud',html.trim().length?'ok':'error',html.trim().length?`${html.length} tekens ontvangen.`:'Lege respons ontvangen.');const errors=[...html.matchAll(/(?:fatal error|uncaught exception|parse error|warning:)\s*([^<\r\n]*)/gi)].slice(0,5);add('php-errors','Zichtbare PHP-fouten',errors.length?'error':'ok',errors.length?errors.map(item=>item[0]).join(' · ').slice(0,600):'Geen zichtbare PHP-fouten gevonden.');const resources=[...html.matchAll(/(?:src|href)=["']([^"'#?]+)["']/gi)].map(item=>item[1]).filter(value=>!/^data:|^mailto:|^javascript:|^https?:\/\//i.test(value)).slice(0,10);let failed=0;for(const resource of resources){try{const resourceUrl=new URL(resource,url);const resourceResponse=await fetch(resourceUrl,{headers:{host:project.domain},signal:AbortSignal.timeout(5_000)});if(resourceResponse.status>=400)failed++}catch{failed++}}add('assets','Lokale assets',failed?'warning':'ok',resources.length?`${resources.length-failed}/${resources.length} gecontroleerde assets bereikbaar.`:'Geen lokale assets gevonden.')}catch(error){add('http','HTTP-respons','error',error instanceof Error?error.message:String(error));add('content','Pagina-inhoud','error','Geen pagina ontvangen.')}const status:TestLabReport['status']=checks.some(check=>check.status==='error')?'error':checks.some(check=>check.status==='warning')?'warning':'ok',report:TestLabReport={projectId:project.id,projectName:project.name,url:`${project.certificate?.status==='active'?'https':'http'}://${project.domain}`,status,checkedAt:new Date().toISOString(),durationMs:Date.now()-started,checks};this.state.testLabReports=[...this.state.testLabReports.filter(item=>item.projectId!==project.id),report];this.emit('change',this.snapshot());this.log(status==='ok'?'success':'warning','Testlab',`${project.name}: ${checks.filter(check=>check.status==='ok').length}/${checks.length} controles geslaagd.`);return report}
 setTestLabScreenshot(projectId:string,file:string){const report=this.state.testLabReports.find(item=>item.projectId===projectId);if(!report)throw new Error('Voer eerst het Testlab uit.');report.screenshot=file;this.emit('change',this.snapshot());return this.snapshot()}
 detectDevDrive(){const drive=path.parse(this.projectsDirectory).root.replace(/\\$/,''),supported=process.platform==='win32';if(!supported){this.state.devDrive={supported:false,drive,isDevDrive:false,status:'unsupported',detail:'Dev Drive is alleen op Windows beschikbaar.',securityMode:'Niet van toepassing',checkedAt:new Date().toISOString()};return this.snapshot()}const result=spawnSync('fsutil.exe',['devdrv','query',drive],{encoding:'utf8',windowsHide:true,timeout:8000}),output=`${result.stdout}\n${result.stderr}`.trim(),isDevDrive=result.status===0&&!/not a dev drive|is geen dev drive/i.test(output);let securityMode='Windows Defender standaardbeleid';const defender=spawnSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command','(Get-MpPreference -ErrorAction SilentlyContinue).PerformanceModeStatus'],{encoding:'utf8',windowsHide:true,timeout:5000});if(defender.status===0&&defender.stdout.trim())securityMode=`Defender-status: ${defender.stdout.trim()}`;this.state.devDrive={supported:true,drive,isDevDrive,status:isDevDrive?'active':'available',detail:isDevDrive?'De projectmap staat op een Windows Dev Drive.':'De projectmap staat niet op een Dev Drive. LocalDeck wijzigt Defender-instellingen nooit automatisch.',securityMode,checkedAt:new Date().toISOString()};this.emit('change',this.snapshot());return this.snapshot()}
 refreshComponentPacks(force=false){if(this.componentPacksLoaded&&!force)return this.snapshot();const root=path.join(this.dataDirectory,'components'),installed:ComponentPack[]=[];if(existsSync(root))for(const id of readdirSync(root)){const componentRoot=path.join(root,id);if(!statSync(componentRoot).isDirectory())continue;for(const version of readdirSync(componentRoot)){const directory=path.join(componentRoot,version),manifestFile=path.join(directory,'manifest.json'),receiptFile=path.join(directory,'verification.json');if(!existsSync(manifestFile))continue;try{const manifestBytes=readFileSync(manifestFile),manifest=JSON.parse(manifestBytes.toString('utf8').replace(/^\uFEFF/,'')),receipt=existsSync(receiptFile)?JSON.parse(readFileSync(receiptFile,'utf8').replace(/^\uFEFF/,'')):undefined,manifestHash=createHash('sha256').update(manifestBytes).digest('hex').toUpperCase(),filesValid=Array.isArray(manifest.files)&&manifest.files.every((item:any)=>{const relative=String(item.path||'').replace(/\//g,path.sep),target=path.resolve(directory,relative),prefix=path.resolve(directory)+path.sep;return target.startsWith(prefix)&&existsSync(target)&&createHash('sha256').update(readFileSync(target)).digest('hex').toUpperCase()===String(item.sha256||'').toUpperCase()}),verified=Boolean(receipt?.verified&&String(receipt.manifestSha256).toUpperCase()===manifestHash&&filesValid);installed.push({id:String(manifest.id||id),name:String(manifest.name||id),description:String(manifest.description||'Ondertekend offline componentpakket.'),category:manifest.category||'tool',status:verified?'installed':'blocked',requiresAdmin:Boolean(manifest.requiresAdmin),license:String(manifest.license||'Onbekend'),version:String(manifest.version||version),publisher:String(receipt?.publisher||''),verified,path:directory})}catch{}}}const installedIds=new Set(installed.map(item=>item.id));this.state.componentPacks=[...installed,...COMPONENT_PACKS.filter(item=>!installedIds.has(item.id))];this.componentPacksLoaded=true;return this.snapshot()}
 registerComponentPack(pack:ComponentPack){if(!pack.verified||pack.status!=='installed')throw new Error('Alleen een geverifieerd, geïnstalleerd componentpakket kan worden geregistreerd.');this.state.componentPacks=[pack,...this.state.componentPacks.filter(item=>item.id!==pack.id)];this.persist();this.log('success','Componentpack',`${pack.name} ${pack.version||''} is ondertekend gecontroleerd en geïnstalleerd.`);return this.snapshot()}
 stageAtomicUpdate(version:string,file:string,recoveryFile?:string){if(!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version))throw new Error('Ongeldige updateversie.');if(!existsSync(file))throw new Error('Het gecontroleerde updatebestand ontbreekt.');if(recoveryFile&&!existsSync(recoveryFile))throw new Error('Het automatische updateherstelpunt ontbreekt.');const now=new Date().toISOString();this.state.atomicUpdate={status:'staged',currentVersion:APP_VERSION,lastKnownGoodVersion:this.state.atomicUpdate.lastKnownGoodVersion||APP_VERSION,stagedVersion:version,stagedFile:file,recoveryFile,recoveryCreatedAt:recoveryFile?now:undefined,checkedAt:now,detail:recoveryFile?'Werkruimteherstelpunt gemaakt en update gecontroleerd klaargezet. De huidige versie en gegevens blijven beschikbaar voor rollback.':'Update gecontroleerd klaargezet. Maak vóór installatie nog een werkruimteherstelpunt.'};this.persist();return this.snapshot()}
 markVersionHealthy(){this.state.atomicUpdate={status:'healthy',currentVersion:APP_VERSION,lastKnownGoodVersion:APP_VERSION,checkedAt:new Date().toISOString(),detail:'De actieve versie heeft de start- en runtimecontrole doorstaan.'};this.persist();return this.snapshot()}
 assessReleaseReadiness(checkBinarySignature=false){const checks:ReleaseReadiness['checks']=[],add=(id:string,label:string,status:'ok'|'warning'|'error',detail:string)=>checks.push({id,label,status,detail}),required=this.state.runtimePackages.filter(item=>item.required),verified=required.filter(item=>item.verified),storage=this.storageSafety(),freeGb=storage.freeBytes/1024/1024/1024;add('runtime','Offline runtime',required.length&&required.every(item=>item.installed)?'ok':'error',`${required.filter(item=>item.installed).length}/${required.length||this.state.offlineRuntime.requiredPackages} verplichte pakketten aanwezig.`);add('hashes','Pakketintegriteit',required.length&&verified.length===required.length?'ok':'warning',required.length&&verified.length===required.length?'Alle SHA-256-hashes gecontroleerd.':'Voer Pakketten controleren uit voor de definitieve release.');add('storage','Lokale opslag',!storage.writable?'error':storage.risky?'warning':freeGb<1?'error':freeGb<5?'warning':'ok',!storage.writable?'Gegevensmap is niet schrijfbaar.':storage.risky?storage.reason:`${freeGb.toFixed(1)} GB vrije lokale opslag.`);add('backups','Back-upbeleid',this.state.settings.autoBackup&&this.state.settings.backupSchedule!=='off'?'ok':'warning',this.state.settings.autoBackup&&this.state.settings.backupSchedule!=='off'?`${this.state.settings.backupSchedule}; ${this.state.settings.backupRetention} exemplaren per database.`:'Schakel automatische back-ups in vóór een officiële update.');add('atomic-updates','Updateherstel',this.state.settings.atomicUpdates?'ok':'error',this.state.settings.atomicUpdates?'Vóór een update wordt een volledig herstelpunt gemaakt.':'Atomische updates en automatische herstelpunten staan uit.');add('offline-first','Offline werking',this.state.settings.offlineFirst?'ok':'warning',this.state.settings.offlineFirst?'De gebundelde runtime blijft de enige installatiebron.':'Offline-first is uitgeschakeld.');add('lan-sharing','LAN-delen',this.state.settings.lanSharingEnabled?'warning':'ok',this.state.settings.lanSharingEnabled?'Schakel tijdelijk LAN-delen uit voor een releasecontrole.':'LAN-delen staat veilig uit.');add('signed-updates','Updatebeleid',this.state.settings.requireSignedUpdates?'ok':'error',this.state.settings.requireSignedUpdates?'Ondertekening is verplicht.':'Ondertekende updates zijn niet verplicht.');add('publisher','Vertrouwde uitgever',this.state.settings.trustedUpdatePublisher.trim()?'ok':'warning',this.state.settings.trustedUpdatePublisher.trim()||'Vul vóór publicatie de exacte certificaatuitgever in.');const signature=checkBinarySignature&&process.platform==='win32'?spawnSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',`(Get-AuthenticodeSignature -LiteralPath '${process.execPath.replace(/'/g,"''")}').Status`],{encoding:'utf8',windowsHide:true}):undefined,signed=signature?.status===0&&signature.stdout.trim()==='Valid';add('binary-signature','Programmaundertekening',signed?'ok':'warning',signed?'De actieve executable heeft een geldige Authenticode-handtekening.':checkBinarySignature?'De ontwikkelbuild is niet ondertekend; de publicatiestraat weigert dit bij Finalize.':'Voer de volledige gebruikscontrole uit om de actieve executable te controleren.');const errors=checks.filter(check=>check.status==='error').length,warnings=checks.filter(check=>check.status==='warning').length,score=Math.max(0,100-errors*18-warnings*6),status=errors?'error':warnings?'warning':'ok';this.state.releaseReadiness={score,status,checkedAt:new Date().toISOString(),checks};this.emit('change',this.snapshot());return this.snapshot()}

 refreshOfflineRuntime(){const imported=path.join(this.dataDirectory,'downloads');mkdirSync(imported,{recursive:true});const expected=['apache.zip','php.zip','php-8.2.zip','php-8.3.zip','php-8.4.zip','php-8.6.zip','mysql.zip','phpmyadmin.zip','mailpit.zip','redis.zip','WinSW.NET4.exe','composer.phar','vc_redist.x64.exe','mkcert.exe'],bundled=this.bundledPackagesDirectory&&existsSync(this.bundledPackagesDirectory)?this.bundledPackagesDirectory:undefined,bundledCount=bundled?expected.filter(file=>existsSync(path.join(bundled,file))).length:0,importedCount=expected.filter(file=>existsSync(path.join(imported,file))).length,directory=bundledCount===expected.length?bundled!:imported,packages=Math.max(bundledCount,importedCount);this.state.offlineRuntime={status:packages===expected.length?'ready':packages?'incomplete':'not-prepared',directory,packages,requiredPackages:expected.length,lastCheckedAt:new Date().toISOString()};this.refreshRuntimePackages(false);return this.snapshot()}
 refreshRuntimePackages(verifyHashes=true){const directory=this.state.offlineRuntime.directory||this.bundledPackagesDirectory||path.join(this.dataDirectory,'downloads'),manifestFile=path.join(directory,'offline-runtime.json'),previous=this.state.runtimePackages;let manifest:{packages?:Array<{id?:string;displayName?:string;name:string;version?:string;sha256:string;bytes:number;required?:boolean;source?:string}>}={};try{manifest=JSON.parse(readFileSync(manifestFile,'utf8').replace(/^\uFEFF/,''))}catch{}this.state.runtimePackages=(manifest.packages??[]).map(item=>{const id=item.id||path.parse(item.name).name,file=path.join(directory,item.name),installed=existsSync(file),sizeOk=installed&&statSync(file).size===Number(item.bytes),result=verifyHashes&&installed?spawnSync('certutil.exe',['-hashfile',file,'SHA256'],{encoding:'utf8',windowsHide:true,maxBuffer:1024*1024}):undefined,actualSha256=result?.status===0?(result.stdout.match(/\b[A-Fa-f0-9]{64}\b/)?.[0]||'').toUpperCase():previous.find(saved=>saved.id===id)?.actualSha256,verified=Boolean(sizeOk&&actualSha256===String(item.sha256).toUpperCase());return{id,name:item.displayName||item.id||item.name,version:item.version||'vastgezet',file:item.name,sha256:String(item.sha256).toUpperCase(),actualSha256,bytes:Number(item.bytes)||0,installed,verified,required:item.required!==false,detail:!installed?'Ontbreekt':!sizeOk?'Bestandsgrootte wijkt af':verifyHashes&&!verified?'SHA-256 wijkt af':verified?'SHA-256 gecontroleerd':'Grootte en manifest bekend'} satisfies RuntimePackageInfo});for(const component of this.state.components??[]){const exact=this.state.runtimePackages.find(item=>item.id===component.id);if(exact)component.version=exact.version}for(const service of this.state.services){const packageId=service.id==='mail'?'mailpit':service.id==='php'?`php-${this.state.settings.defaultPhpVersion}`:service.id,exact=this.state.runtimePackages.find(item=>item.id===packageId);if(exact)service.version=exact.version}return this.snapshot()}
 importOfflineRuntime(source:string){if(!existsSync(source))throw new Error('Offline pakketmap bestaat niet.');const target=path.join(this.dataDirectory,'downloads'),allowed=/\.(zip|exe|phar|json)$/i;mkdirSync(target,{recursive:true});let copied=0;for(const file of readdirSync(source)){if(!allowed.test(file))continue;copyFileSync(path.join(source,file),path.join(target,file));copied++}if(!copied)throw new Error('Geen LocalDeck-runtimepakketten gevonden in deze map.');this.refreshOfflineRuntime();this.log('success','Offline runtime',`${copied} pakketten geïmporteerd.`);return this.snapshot()}
 exportOfflineRuntime(target:string){this.refreshOfflineRuntime();const source=this.state.offlineRuntime.directory||path.join(this.dataDirectory,'downloads'),allowed=/\.(zip|exe|phar|json)$/i;mkdirSync(target,{recursive:true});let copied=0;if(existsSync(source))for(const file of readdirSync(source)){if(!allowed.test(file))continue;copyFileSync(path.join(source,file),path.join(target,file));copied++}if(!copied)throw new Error('Er zijn geen ingebouwde runtimepakketten om te exporteren.');this.log('success','Offline runtime',`${copied} pakketten geëxporteerd.`);return this.snapshot()}

 importLegacy(rootDirectory:string,kind:'xampp'|'wamp'|'laragon'){const root=path.resolve(rootDirectory),marker=kind==='xampp'?'xampp-control.exe':kind==='wamp'?'wampmanager.exe':'laragon.exe',candidates=kind==='xampp'?[path.join(root,'htdocs')]:kind==='wamp'?[path.join(root,'www')]:[path.join(root,'www')];if(!existsSync(path.join(root,marker)))throw new Error(`Dit lijkt geen geldige ${kind}-map te zijn.`);let added=0;for(const projectsRoot of candidates){if(!existsSync(projectsRoot))continue;for(const name of readdirSync(projectsRoot)){const projectPath=path.join(projectsRoot,name);if(!statSync(projectPath).isDirectory())continue;const files=readdirSync(projectPath);if(!files.some(file=>['index.php','composer.json','wp-config.php'].includes(file.toLowerCase())))continue;let slug=name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||`${kind}-${added+1}`,domain=this.localDomain(slug),suffix=2;while(this.state.projects.some(project=>project.domain===domain||project.localAliases?.some(a=>a.domain===domain)))domain=this.localDomain(`${slug}-${suffix++}`);const publicRoot=existsSync(path.join(projectPath,'public','index.php'))?path.join(projectPath,'public'):projectPath;this.state.projects.push(normalizeProject({id:crypto.randomUUID(),name,domain,path:projectPath,documentRoot:publicRoot,phpVersion:this.state.settings.defaultPhpVersion,secure:true,createdAt:new Date().toISOString(),template:existsSync(path.join(projectPath,'wp-config.php'))?'wordpress':existsSync(path.join(projectPath,'artisan'))?'laravel':existsSync(path.join(projectPath,'bin','console'))?'symfony':'custom'}));added++}}this.writeVhosts();for(const project of this.state.projects.slice(-added))this.writeProjectManifest(project.id);this.runProjectDoctor();this.persist();this.log(added?'success':'warning','Migratie',added?`${added} projecten uit ${kind} geïmporteerd.`:`Geen geschikte projecten in ${kind} gevonden.`);return this.snapshot()}

 togglePlugin(id:string){const plugin=this.state.plugins.find(item=>item.id===id);if(!plugin)throw new Error('Plugin niet gevonden.');plugin.enabled=!plugin.enabled;this.persist();this.log('info','Catalogus',`${plugin.name} ${plugin.enabled?'ingeschakeld':'uitgeschakeld'}.`);return this.snapshot()}
 collectServiceLogs(){const sources=[['Apache',path.join(this.dataDirectory,'apache-error.log')],['MySQL',path.join(this.dataDirectory,'mysql-data',`${process.env.COMPUTERNAME||''}.err`)],['PHP',path.join(this.dataDirectory,'php-error.log')]]as const;for(const[source,file]of sources){if(!existsSync(file))continue;const lines=readFileSync(file,'utf8').replace(/\r/g,'').split('\n').filter(Boolean).slice(-80);for(const line of lines.reverse())if(!this.state.logs.some(item=>item.source===source&&item.message===line.slice(0,3000)))this.state.logs.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),level:/error|fatal|denied/i.test(line)?'error':/warn/i.test(line)?'warning':'info',source,message:line.slice(0,3000)})}this.state.logs=this.state.logs.slice(0,500);this.emit('change',this.snapshot());return this.snapshot()}
 async testMailConfiguration(){const mode=this.state.settings.mailMode,host=mode==='capture'?'127.0.0.1':this.state.settings.smtpHost,port=this.state.settings.smtpPort;if(mode==='capture'){const mail=this.state.services.find(service=>service.id==='mail');if(!mail?.installed&&!this.state.settings.simulationMode)throw new Error('Mailpit is nog niet geïnstalleerd.')}if(!host||!port)throw new Error('Vul een SMTP-host en poort in.');if(!this.state.settings.simulationMode)await new Promise<void>((resolve,reject)=>{const socket=createConnection({host,port}),finish=(error?:Error)=>{socket.destroy();error?reject(error):resolve()};socket.setTimeout(2500,()=>finish(new Error(`Geen SMTP-verbinding met ${host}:${port}.`)));socket.once('connect',()=>finish());socket.once('error',error=>finish(new Error(`SMTP-test mislukt: ${error.message}`)))});this.log('success','E-mail',`${mode==='capture'?'Mailpit SMTP':mode==='local-server'?'Lokale mailserver':'SMTP-relay'} is bereikbaar op ${host}:${port}.`);return this.snapshot()}

 refreshBlueprints(){this.state.blueprints=this.state.projects.map(project=>{const file=path.join(project.path,'.localdeck.yml'),lockFile=path.join(project.path,'.localdeck.lock.json'),source=existsSync(file)?readFileSync(file,'utf8'):`# LocalDeck Project Capsule — veilig deelbaar, zonder geheime waarden\n${stringifyYaml(this.projectManifest(project),{indent:2,lineWidth:110})}`,hash=createHash('sha256').update(source).digest('hex');let locked=false,lockHash='';try{lockHash=String(JSON.parse(readFileSync(lockFile,'utf8')).blueprintHash||'');locked=lockHash===hash}catch{}const warnings:string[]=[];if(!existsSync(file))warnings.push('Capsule ontbreekt');if(!existsSync(path.join(project.path,'composer.lock'))&&existsSync(path.join(project.path,'composer.json')))warnings.push('composer.lock ontbreekt');if(project.profile?.databaseEngine!=='mysql')warnings.push(`${project.profile?.databaseEngine} is voorbereid maar nog niet in de native runtime geïnstalleerd`);return{projectId:project.id,schemaVersion:3,file,lockFile,locked,hash,updatedAt:existsSync(file)?statSync(file).mtime.toISOString():project.createdAt,summary:`PHP ${project.phpVersion} · ${project.profile?.webServer||'apache'} · ${project.profile?.databaseEngine||'mysql'} ${project.profile?.databaseVersion||'8.4'}`,warnings} satisfies ProjectBlueprint});return this.snapshot()}
 refreshComponents(){const system=(command:string)=>{const result=spawnSync('where.exe',[command],{encoding:'utf8',windowsHide:true});return result.status===0?result.stdout.trim().split(/\r?\n/)[0]:undefined},runtimeManifest=existsSync(path.join(this.dataDirectory,'runtime.json'));const component=(item:Omit<RuntimeComponent,'installed'|'active'|'verified'>,file?:string,active=false):RuntimeComponent=>{const installed=file?existsSync(file):false;return{...item,path:file,installed,active,verified:installed&&(runtimeManifest||item.category==='tool')}};this.state.components=[component({id:'apache',name:'Apache',category:'webserver',version:'2.4.71',required:true,description:'Standaard Windows-webserver.'},path.join(this.dataDirectory,'apache','bin','httpd.exe'),true),...['8.2','8.3','8.4','8.5','8.6'].map(version=>component({id:`php-${version}`,name:`PHP ${version}`,category:'language',version,required:version===this.state.settings.defaultPhpVersion,description:'Geïsoleerde FastCGI-pool per project.'},path.join(this.phpDirectory(version),'php.exe'),this.state.projects.some(project=>project.phpVersion===version)||this.state.settings.defaultPhpVersion===version)),component({id:'mysql',name:'MySQL',category:'database',version:'8.4.13',required:true,description:'Standaard relationele database.'},path.join(this.dataDirectory,'mysql','bin','mysqld.exe'),true),component({id:'mariadb',name:'MariaDB',category:'database',version:'11.x',required:false,description:'Optionele compatibele database-engine.'},path.join(this.dataDirectory,'mariadb','bin','mariadbd.exe')),component({id:'postgresql',name:'PostgreSQL',category:'database',version:'17.x',required:false,description:'Optionele PostgreSQL-engine.'},path.join(this.dataDirectory,'postgresql','bin','postgres.exe')),component({id:'phpmyadmin',name:'phpMyAdmin',category:'tool',version:'5.2.3',required:true,description:'Webgebaseerd MySQL-beheer.'},path.join(this.dataDirectory,'phpmyadmin','index.php'),true),component({id:'mailpit',name:'Mailpit',category:'service',version:'1.34.0',required:true,description:'Lokale SMTP-capture en inbox.'},path.join(this.dataDirectory,'mailpit','mailpit.exe'),true),component({id:'redis',name:'Redis',category:'service',version:'8.10.3',required:true,description:'Cache, sessies en queues.'},path.join(this.dataDirectory,'redis','redis-server.exe'),true),component({id:'composer',name:'Composer',category:'tool',version:'2.11.2',required:true,description:'PHP-dependencybeheer.'},path.join(this.dataDirectory,'composer.phar'),true),component({id:'git',name:'Git',category:'tool',version:'system',required:false,description:'Klonen en branchomgevingen.'},system('git.exe')),component({id:'node',name:'Node.js',category:'language',version:'system',required:false,description:'Frontend builds en npm-taken.'},system('node.exe')),component({id:'vscode',name:'Visual Studio Code',category:'tool',version:'system',required:false,description:'Projecteditor.'},system('code.cmd'))];return this.snapshot()}
 refreshResources(){const items:{id:string;name:string;pid?:number;memoryMb:number}[]=[];const add=(id:string,name:string,pid?:number)=>{let memoryMb=0;if(pid){const result=spawnSync('tasklist.exe',['/fi',`PID eq ${pid}`,'/fo','csv','/nh'],{encoding:'utf8',windowsHide:true});const match=result.stdout.match(/"([\d.,]+)\s+K"/i);if(match)memoryMb=Math.round(Number(match[1].replace(/[.,]/g,''))/1024)}items.push({id,name,pid,memoryMb})};for(const service of this.state.services)if(service.pid)add(service.id,service.name,service.pid);for(const[version,child]of this.phpProcesses)if(child.pid&&!items.some(item=>item.pid===child.pid))add(`php-${version}`,`PHP ${version}`,child.pid);const appMemoryMb=Math.round(process.memoryUsage().rss/1024/1024),serviceMemoryMb=items.reduce((sum,item)=>sum+item.memoryMb,0);this.state.resourceUsage={capturedAt:new Date().toISOString(),appMemoryMb,serviceMemoryMb,totalMemoryMb:appMemoryMb+serviceMemoryMb,processes:items};return this.snapshot()}
 touchProject(id:string){const project=this.state.projects.find(item=>item.id===id);if(project){project.lastOpenedAt=new Date().toISOString();this.persist()}return this.snapshot()}
 private maySleep(minutes:number){
  const cutoff=Date.now()-minutes*60_000;
  return this.state.settings.resourceSaver&&this.state.settings.idleStopMinutes===minutes&&Number.isInteger(minutes)&&minutes>0&&
   this.state.settings.runtimeMode==='application'&&!this.state.settings.simulationMode&&!this.closing&&!this.renaming&&
   this.loadSession()?.sessionId===this.state.crashRecovery.sessionId&&!this.changesInFlight.size&&!this.stopping.size&&
   this.workspaceTouchedAt<=cutoff&&!this.state.projects.some(project=>new Date(project.lastOpenedAt||project.createdAt).getTime()>cutoff)&&
   !this.workerProcesses.size&&!this.state.shares.some(share=>share.status==='active')&&
   !this.state.actionOperations.some(job=>job.status==='running'||job.status==='queued')&&this.state.installation.status!=='installing';
 }
 async applyResourcePolicy(){
  this.refreshResources();
  const minutes=this.state.settings.idleStopMinutes;
  if(this.ecoInProgress||!this.maySleep(minutes))return this.snapshot();
  const id=idleTargets(this.state.services)[0];
  if(!id||!this.hasProcess(id)||this.commands.pending(id))return this.snapshot();
  this.ecoInProgress=true;
  try{
   await this.commands.run(id,false,async()=>{
    const service=this.state.services.find(item=>item.id===id)!;
    const eligible=()=>this.maySleep(minutes)&&this.hasProcess(id)&&idleTargets(this.state.services).includes(id);
    if(!eligible())return;
    // Do not probe a service here: our own probe could mask a real client.
    // Two fresh TCP snapshots protect a session opened near the idle deadline.
    for(let i=0;i<2;i++){
     this.invalidatePortInspection();
     const owners=await this.listenerSnapshot();
     if(!eligible()||!this.endpoints(service).every(endpoint=>{
      const owner=owners.get(endpoint.port);
      return owner?.connected===false&&this.ownedListener(id,owner,endpoint.version);
     })){this.noteWorkspaceActivity();return}
     if(i===0)await new Promise(resolve=>setTimeout(resolve,300));
    }
    // Preserve the user's explicit startup profile and never sleep a database.
    this.changesInFlight.add(id);
    try{
     await this.toggleNative(service);
     this.log('info','Eco-modus',service.name+' slaapt na '+minutes+' minuten inactiviteit. Open de functie om opnieuw te starten.');
    }finally{this.changesInFlight.delete(id);this.invalidatePortInspection()}
   });
  }catch{
   this.noteWorkspaceActivity();
   this.log('warning','Eco-modus','Slaapstand overgeslagen: service kon niet veilig worden gestopt.');
  }finally{this.ecoInProgress=false}
  return this.snapshot();
 }
 private detectProject(projectPath:string){const exists=(...parts:string[])=>existsSync(path.join(projectPath,...parts));const template:NonNullable<Project['template']>=exists('wp-config.php')||exists('wp-content')?'wordpress':exists('artisan')?'laravel':exists('bin','console')?'symfony':exists('web','core')||exists('core','lib','Drupal.php')?'drupal':'custom',documentRoot=['laravel','symfony','drupal'].includes(template)&&exists('public','index.php')?path.join(projectPath,'public'):projectPath;return{template,documentRoot,composer:exists('composer.json'),node:exists('package.json')}}
 async cloneProject(repositoryUrl:string,parentDirectory:string,name?:string){const url=repositoryUrl.trim();if(!/^(https:\/\/|ssh:\/\/|git@)[^\s]+$/i.test(url))throw new Error('Gebruik een geldige HTTPS- of SSH-Git-URL.');if(!existsSync(parentDirectory))throw new Error('De gekozen doelmap bestaat niet.');const repositoryName=(name?.trim()||path.basename(url).replace(/\.git$/i,'')).replace(/[^a-zA-Z0-9._-]+/g,'-'),target=path.join(parentDirectory,repositoryName);if(existsSync(target))throw new Error('De doelmap bestaat al.');const git=spawnSync('where.exe',['git.exe'],{encoding:'utf8',windowsHide:true});if(git.status!==0){if(!this.state.settings.simulationMode)throw new Error('Git is niet geïnstalleerd. Installeer Git via de catalogus.');mkdirSync(target,{recursive:true});writeFileSync(path.join(target,'index.php'),'<?php echo "LocalDeck Git-simulatie";');}else{this.log('info','Git',`${url} klonen…`);const result=spawnSync(git.stdout.trim().split(/\r?\n/)[0],['clone','--depth','1','--',url,target],{encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024});if(result.status!==0)throw new Error(result.stderr||'Git clone is mislukt.')}const detected=this.detectProject(target),slug=repositoryName.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'project',state=this.addProject({name:repositoryName,path:target,documentRoot:detected.documentRoot,domain:this.localDomain(slug),phpVersion:this.state.settings.defaultPhpVersion,secure:true,template:detected.template,repositoryUrl:url,branch:'main'});this.log('success','Git',`${repositoryName} is gekloond en als LocalDeck-project toegevoegd.`);return state}
 async bootstrapProject(projectId:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const detected=this.detectProject(project.path),databaseName=project.profile?.databaseName||project.name.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^\d/,'db_$&').slice(0,48)||'localdeck';if(!this.state.databases.some(database=>database.name===databaseName)){if(!this.state.settings.simulationMode&&this.state.services.find(service=>service.id==='mysql')?.status!=='running')throw new Error('Start MySQL voordat je dit project automatisch inricht.');this.createDatabase(databaseName)}project.template=detected.template;project.documentRoot=detected.documentRoot;project.profile={...DEFAULT_PROFILE,...project.profile,databaseName,env:{...DEFAULT_PROFILE.env,...this.publicEnvironment(project.profile?.env),DATABASE_URL:`mysql://root@127.0.0.1:${this.state.services.find(service=>service.id==='mysql')?.port??3306}/${databaseName}`,DB_DATABASE:databaseName,MAIL_HOST:'127.0.0.1',MAIL_PORT:String(this.state.settings.smtpPort)}};const publicEnv=this.publicEnvironment(project.profile.env);writeFileSync(path.join(project.path,'.env.localdeck'),`${Object.entries(publicEnv).map(([key,value])=>`${key}=${value}`).join('\r\n')}\r\n# Geheime waarden worden tijdens processen veilig uit Windows Secret Vault toegevoegd.\r\n`);this.writeProjectManifest(projectId);if(!this.state.settings.simulationMode&&detected.composer)await this.runComposer(projectId,'install');if(!this.state.settings.simulationMode&&detected.node){const task=this.state.tasks.find(item=>item.id==='npm-install');if(task)await this.runTask(projectId,task.id)}this.persist();this.log('success','Project setup',`${project.name} is via de Project Capsule ingericht zonder geheime waarden of migraties automatisch uit te voeren.`);return this.snapshot()}
 writeIdeIntegration(projectId:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const vscode=path.join(project.path,'.vscode');mkdirSync(vscode,{recursive:true});const readJson=(file:string,fallback:any)=>{try{return JSON.parse(readFileSync(file,'utf8'))}catch{return fallback}},tasksFile=path.join(vscode,'tasks.json'),tasks=readJson(tasksFile,{version:'2.0.0',tasks:[]});tasks.version='2.0.0';tasks.tasks=[...(Array.isArray(tasks.tasks)?tasks.tasks:[]).filter((item:any)=>!String(item?.label||'').startsWith('LocalDeck:')),{label:'LocalDeck: preflight',type:'process',command:process.execPath,args:['--localdeck-cli=preflight',`--project=${project.id}`,`--localdeck-runtime-dir=${this.dataDirectory}`],problemMatcher:[]},{label:'LocalDeck: status',type:'process',command:process.execPath,args:['--localdeck-cli=status',`--localdeck-runtime-dir=${this.dataDirectory}`],problemMatcher:[]}];writeFileSync(tasksFile,JSON.stringify(tasks,null,2));const settingsFile=path.join(vscode,'settings.json'),settings=readJson(settingsFile,{});settings['php.validate.executablePath']=path.join(this.phpDirectory(project.phpVersion),'php.exe');settings['localdeck.projectId']=project.id;settings['localdeck.domain']=project.domain;writeFileSync(settingsFile,JSON.stringify(settings,null,2));const launchFile=path.join(vscode,'launch.json'),launch=readJson(launchFile,{version:'0.2.0',configurations:[]});launch.version='0.2.0';launch.configurations=[...(Array.isArray(launch.configurations)?launch.configurations:[]).filter((item:any)=>item?.name!=='LocalDeck: wacht op Xdebug'),{name:'LocalDeck: wacht op Xdebug',type:'php',request:'launch',port:9003,pathMappings:{[project.documentRoot||project.path]:'${workspaceFolder}'}}];writeFileSync(launchFile,JSON.stringify(launch,null,2));const idea=path.join(project.path,'.idea','runConfigurations');mkdirSync(idea,{recursive:true});const escape=(value:string)=>value.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),cliArgs=`--localdeck-cli=preflight --project=${project.id} --localdeck-runtime-dir=${this.dataDirectory}`;writeFileSync(path.join(idea,'LocalDeck_Preflight.xml'),`<component name="ProjectRunConfigurationManager">\n  <configuration default="false" name="LocalDeck Preflight" type="ShConfigurationType">\n    <option name="SCRIPT_TEXT" value="&quot;${escape(process.execPath)}&quot; ${escape(cliArgs)}" />\n    <option name="INDEPENDENT_SCRIPT_PATH" value="true" />\n    <option name="SCRIPT_PATH" value="" />\n    <option name="SCRIPT_OPTIONS" value="" />\n    <option name="INDEPENDENT_SCRIPT_WORKING_DIRECTORY" value="true" />\n    <option name="SCRIPT_WORKING_DIRECTORY" value="$PROJECT_DIR$" />\n    <method v="2" />\n  </configuration>\n</component>\n`);this.log('success','IDE-integratie',`${project.name}: VS Code-taken, Xdebug en PhpStorm-runconfiguratie bijgewerkt.`);return this.snapshot()}
 private cloneDatabase(sourceName:string,targetName:string){const source=this.state.databases.find(item=>item.name===sourceName);if(!source)return false;if(this.state.databases.some(db=>db.name.toLowerCase()===targetName.toLowerCase()))throw new Error('De voorgestelde branchdatabase bestaat al.');this.createDatabase(targetName,source.charset,source.collation);if(this.state.settings.simulationMode)return true;const port=String(this.state.services.find(service=>service.id==='mysql')?.port??3306),defaults=`--defaults-file=${path.join(this.dataDirectory,'my.ini')}`,env={...process.env,MYSQL_PWD:this.mysqlPassword()},dump=spawnSync(path.join(this.dataDirectory,'mysql','bin','mysqldump.exe'),[defaults,'-u','root','-h','127.0.0.1','-P',port,'--single-transaction','--routines','--events',sourceName],{encoding:'buffer',windowsHide:true,maxBuffer:256*1024*1024,env});if(dump.status!==0)throw new Error(`Databasebranch kon niet worden gekopieerd: ${String(dump.stderr)}`);const restore=spawnSync(path.join(this.dataDirectory,'mysql','bin','mysql.exe'),[defaults,'-u','root','-h','127.0.0.1','-P',port,targetName],{input:dump.stdout,encoding:'buffer',windowsHide:true,maxBuffer:256*1024*1024,env});if(restore.status!==0)throw new Error(`Databasebranch kon niet worden hersteld: ${String(restore.stderr)}`);return true}
 createBranchEnvironment(projectId:string,branch:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const clean=branch.trim();if(!/^[a-zA-Z0-9._/-]{1,80}$/.test(clean)||clean.startsWith('-')||clean.includes('..'))throw new Error('Gebruik een geldige Git-branchnaam.');if(this.state.branchEnvironments.some(item=>item.projectId===projectId&&item.branch===clean))throw new Error('Voor deze branch bestaat al een omgeving.');const slug=clean.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40),target=path.join(this.dataDirectory,'branches',project.id,slug);if(existsSync(target))throw new Error('De branchmap bestaat al.');if(this.state.settings.simulationMode){mkdirSync(target,{recursive:true});writeFileSync(path.join(target,'index.php'),`<?php echo ${JSON.stringify(`${project.name} · ${clean}`)};`)}else{const git=spawnSync('where.exe',['git.exe'],{encoding:'utf8',windowsHide:true});if(git.status!==0)throw new Error('Git is niet geïnstalleerd.');mkdirSync(path.dirname(target),{recursive:true});const executable=git.stdout.trim().split(/\r?\n/)[0],local=spawnSync(executable,['-C',project.path,'show-ref','--verify','--quiet',`refs/heads/${clean}`],{windowsHide:true}),remote=spawnSync(executable,['-C',project.path,'show-ref','--verify','--quiet',`refs/remotes/origin/${clean}`],{windowsHide:true}),args=local.status===0?['-C',project.path,'worktree','add',target,clean]:remote.status===0?['-C',project.path,'worktree','add','-b',clean,target,`origin/${clean}`]:['-C',project.path,'worktree','add','-b',clean,target];const result=spawnSync(executable,args,{encoding:'utf8',windowsHide:true,maxBuffer:8*1024*1024});if(result.status!==0)throw new Error(result.stderr||'Git worktree kon niet worden gemaakt.')}const detected=this.detectProject(target),domain=`${slug}.${project.domain}`,databaseName=`${project.profile?.databaseName||project.name.toLowerCase().replace(/[^a-z0-9]+/g,'_')}_${slug.replace(/-/g,'_')}`.slice(0,63),child=this.addProject({name:`${project.name} · ${clean}`,path:target,documentRoot:detected.documentRoot,domain,phpVersion:project.phpVersion,secure:project.secure,template:detected.template,repositoryUrl:project.repositoryUrl,branch:clean,parentProjectId:project.id,profile:{...project.profile,databaseName,httpPort:undefined,httpsPort:undefined,env:{...this.publicEnvironment(project.profile?.env),DB_DATABASE:databaseName,DATABASE_URL:`mysql://root@127.0.0.1:${this.state.services.find(service=>service.id==='mysql')?.port??3306}/${databaseName}`}}as ProjectProfile}).projects.find(item=>item.path===target)!;const environment:BranchEnvironment={id:crypto.randomUUID(),projectId,childProjectId:child.id,branch:clean,path:target,domain,databaseName,databaseCloned:false,httpPort:child.profile!.httpPort!,httpsPort:child.profile!.httpsPort!,status:'creating',createdAt:new Date().toISOString()};this.state.branchEnvironments.push(environment);try{environment.databaseCloned=this.cloneDatabase(project.profile?.databaseName||'',databaseName);environment.status='ready';this.writeProjectManifest(child.id);this.log('success','Database Branching',`${clean} is beschikbaar op ${domain}${environment.databaseCloned?` met een kopie van ${project.profile?.databaseName}`:' met een leeg databaseprofiel'}.`)}catch(error){environment.status='error';environment.error=error instanceof Error?error.message:String(error);this.log('error','Database Branching',environment.error)}this.persist();return this.snapshot()}
 removeBranchEnvironment(id:string,keepDatabase=true){const environment=this.state.branchEnvironments.find(item=>item.id===id);if(!environment)throw new Error('Branchomgeving niet gevonden.');const root=path.resolve(path.join(this.dataDirectory,'branches')),target=path.resolve(environment.path);if(target!==root&&!target.startsWith(`${root}${path.sep}`))throw new Error('De branchmap valt buiten de beveiligde LocalDeck-branchmap.');const parent=this.state.projects.find(item=>item.id===environment.projectId);if(!this.state.settings.simulationMode&&parent){const git=spawnSync('where.exe',['git.exe'],{encoding:'utf8',windowsHide:true});if(git.status===0)spawnSync(git.stdout.trim().split(/\r?\n/)[0],['-C',parent.path,'worktree','remove','--force',target],{encoding:'utf8',windowsHide:true})}rmSync(target,{recursive:true,force:true});this.state.projects=this.state.projects.filter(item=>item.id!==environment.childProjectId);if(!keepDatabase){const database=this.state.databases.find(item=>item.name===environment.databaseName);if(database)this.deleteDatabase(database.id)}this.state.branchEnvironments=this.state.branchEnvironments.filter(item=>item.id!==id);this.writeVhosts();this.persist();this.log('warning','Database Branching',`${environment.branch} verwijderd${keepDatabase?'; database bewaard':'; database verwijderd'}.`);return this.snapshot()}
 getFrameworkActions(projectId:string):FrameworkAction[]{const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const action=(id:string,name:string,description:string,command:string,args:string[],destructive=false,requiredFile?:string):FrameworkAction=>({id,projectId,name,description,command,args,destructive,available:!requiredFile||existsSync(path.join(project.path,requiredFile))}),items=[action('php-version','PHP-versie','Controleer de actieve projectruntime.','php',['-v']),action('composer-audit','Composer audit','Controleer PHP-dependencies op bekende kwetsbaarheden.','composer',['audit','--format=plain'])];if(project.template==='laravel')items.push(action('laravel-about','Laravel about','Toon framework- en omgevingsinformatie.','php',['artisan','about'],false,'artisan'),action('laravel-cache','Caches legen','Leeg Laravel configuratie-, route- en viewcaches.','php',['artisan','optimize:clear'],false,'artisan'),action('laravel-migrate','Migraties uitvoeren','Voer nog openstaande databasemigraties uit.','php',['artisan','migrate'],true,'artisan'));if(project.template==='symfony')items.push(action('symfony-about','Symfony about','Toon framework- en kernelinformatie.','php',['bin/console','about'],false,'bin/console'),action('symfony-cache','Cache legen','Bouw de Symfony-cache opnieuw op.','php',['bin/console','cache:clear'],false,'bin/console'));if(project.template==='drupal')items.push(action('drupal-status','Drupal status','Toon Drush-statusinformatie.','php',['vendor/bin/drush','status'],false,'vendor/bin/drush'),action('drupal-cache','Drupal cache rebuild','Bouw de Drupal-cache opnieuw op.','php',['vendor/bin/drush','cr'],false,'vendor/bin/drush'));if(project.template==='wordpress')items.push(action('wordpress-info','WordPress core-versie','Lees de geïnstalleerde WordPress-versie.','php',['vendor/bin/wp','core','version'],false,'vendor/bin/wp'),action('wordpress-cache','WordPress cache flush','Leeg de WordPress-objectcache.','php',['vendor/bin/wp','cache','flush'],false,'vendor/bin/wp'));if(existsSync(path.join(project.path,'package.json')))items.push(action('npm-test','Frontend tests','Voer het npm test-script uit.','npm',['test','--','--run']));return items}
 async runFrameworkAction(projectId:string,actionId:string){const action=this.getFrameworkActions(projectId).find(item=>item.id===actionId);if(!action||!action.available)throw new Error('Deze frameworkactie is niet beschikbaar.');const task:ProjectTask={id:`framework-${crypto.randomUUID()}`,projectId,name:action.name,command:action.command,args:action.args,category:'framework',safe:!action.destructive};this.state.tasks.push(task);try{return await this.runTask(projectId,task.id)}finally{this.state.tasks=this.state.tasks.filter(item=>item.id!==task.id);this.persist()}}
 setProjectXdebug(projectId:string,mode:ProjectProfile['xdebugMode']){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');if(!['off','debug','profile','trace','coverage'].includes(mode))throw new Error('Ongeldige Xdebug-modus.');const directory=this.phpDirectory(project.phpVersion),ini=path.join(directory,'php.ini'),dll=path.join(directory,'ext','php_xdebug.dll'),output=path.join(this.dataDirectory,'xdebug',project.id);mkdirSync(output,{recursive:true});if(!this.state.settings.simulationMode&&!existsSync(dll))throw new Error(`Xdebug ontbreekt voor PHP ${project.phpVersion}.`);let content=readTextIfPresent(ini);if(content!==undefined){content=content.replace(/^\s*zend_extension\s*=.*xdebug.*$/gmi,'').replace(/^\s*xdebug\.(mode|start_with_request|output_dir|client_host|client_port)\s*=.*$/gmi,'');if(mode!=='off')content=`${content.trimEnd()}\r\nzend_extension="${dll.replace(/\\/g,'/')}"\r\nxdebug.mode=${mode}\r\nxdebug.start_with_request=trigger\r\nxdebug.client_host=127.0.0.1\r\nxdebug.client_port=9003\r\nxdebug.output_dir="${output.replace(/\\/g,'/')}"\r\n`;writeFileSync(ini,content)}project.profile={...DEFAULT_PROFILE,...project.profile,xdebugMode:mode};this.writeProjectManifest(projectId);this.persist();this.log('success','Xdebug Workbench',`${project.name}: ${mode==='off'?'uitgeschakeld':`${mode} triggerklaar op IDE-poort 9003`}.`);return this.snapshot()}
 collectInspector(){const events:InspectorEvent[]=[];const add=(event:Omit<InspectorEvent,'id'|'traceId'|'spanId'>)=>{const seed=`${event.at}|${event.projectId||''}|${event.kind}|${event.title}|${event.detail}`,hash=createHash('sha256').update(seed).digest('hex');events.push({...event,id:crypto.randomUUID(),traceId:hash.slice(0,32),spanId:hash.slice(32,48),service:event.service||event.kind})};for(const project of this.state.projects){const access=path.join(this.dataDirectory,'logs',`${project.id}-access.log`),error=path.join(this.dataDirectory,'logs',`${project.id}-error.log`);if(existsSync(access))for(const line of readFileSync(access,'utf8').split(/\r?\n/).filter(Boolean).slice(-80)){const match=line.match(/"(GET|POST|PUT|PATCH|DELETE|HEAD)\s+([^\s]+)[^"]*"\s+(\d{3})\s+(\d+|-)(?:\s+(\d+))?$/),durationMs=match?.[5]?Math.round(Number(match[5])/1000):undefined;add({at:new Date().toISOString(),projectId:project.id,kind:'request',severity:match&&Number(match[3])>=500?'error':match&&Number(match[3])>=400?'warning':'info',title:match?`${match[1]} ${match[2]} · ${match[3]}${durationMs!==undefined?` · ${durationMs} ms`:''}`:'HTTP-request',detail:line,durationMs,service:'apache'})}if(existsSync(error))for(const line of readFileSync(error,'utf8').split(/\r?\n/).filter(Boolean).slice(-40))add({at:new Date().toISOString(),projectId:project.id,kind:'php',severity:/fatal|error/i.test(line)?'error':'warning',title:`${project.name} runtimefout`,detail:line,service:`php-${project.phpVersion}`})}for(const log of this.state.logs.slice(0,120)){const kind:InspectorEvent['kind']=/sql|database|mysql/i.test(log.source)?'sql':/queue|worker/i.test(log.source)?'queue':/taak|composer|npm|artisan|symfony|drupal|wordpress/i.test(log.source)?'task':/beveilig/i.test(log.source)?'security':'php';const durationMs=kind==='sql'?Number(log.message.match(/(\d+) ms\.?$/)?.[1]||'')||undefined:undefined;add({at:log.at,kind,severity:log.level==='error'?'error':log.level==='warning'?'warning':'info',title:log.source,detail:log.message,durationMs,service:kind})}this.state.inspectorEvents=events.sort((a,b)=>b.at.localeCompare(a.at)).slice(0,400);this.emit('change',this.snapshot());return this.snapshot()}
 compareDatabaseSchemas(leftId:string,rightId:string):DatabaseSchemaDiff{const left=this.state.databases.find(item=>item.id===leftId),right=this.state.databases.find(item=>item.id===rightId);if(!left||!right)throw new Error('Kies twee geldige databases.');const leftTables=this.getDatabaseTables(leftId),rightTables=this.getDatabaseTables(rightId),leftMap=new Map(leftTables.map(table=>[table.name,table])),rightMap=new Map(rightTables.map(table=>[table.name,table])),onlyLeft=[...leftMap.keys()].filter(name=>!rightMap.has(name)),onlyRight=[...rightMap.keys()].filter(name=>!leftMap.has(name)),changed=[...leftMap.keys()].filter(name=>rightMap.has(name)).flatMap(name=>{const a=leftMap.get(name)!,b=rightMap.get(name)!;return a.engine!==b.engine||a.collation!==b.collation?[{table:name,left:`${a.engine} · ${a.collation}`,right:`${b.engine} · ${b.collation}`}]:[]});return{left:left.name,right:right.name,onlyLeft,onlyRight,changed}}
 generateTestData(databaseId:string,table:string,count:number){const database=this.state.databases.find(item=>item.id===databaseId),clean=table.trim();if(!database)throw new Error('Database niet gevonden.');if(!/^[a-zA-Z0-9_]{1,64}$/.test(clean))throw new Error('Ongeldige tabelnaam.');if(!Number.isInteger(count)||count<1||count>100)throw new Error('Genereer per keer tussen 1 en 100 rijen.');if(this.state.settings.simulationMode){this.log('success','Testdata',`${count} gesimuleerde rijen voor ${database.name}.${clean}.`);return this.snapshot()}const description=this.mysql(['-D',database.name,'-N','-e',`SHOW COLUMNS FROM \`${clean}\``]).trim().split(/\r?\n/).map(line=>line.split('\t')),required=description.filter(([,type,nullable,key,defaultValue,extra])=>!String(extra).includes('auto_increment')&&nullable==='NO'&&defaultValue==='NULL').map(([name,type])=>({name,type}));for(let index=1;index<=count;index++){const values=required.map(column=>/int|decimal|float|double|bit/i.test(column.type)?String(index):/date|time|year/i.test(column.type)?'NOW()':`'LocalDeck-${index}'`),columns=required.map(column=>`\`${column.name}\``).join(','),sql=required.length?`INSERT INTO \`${clean}\` (${columns}) VALUES (${values.join(',')})`:`INSERT INTO \`${clean}\` () VALUES ()`;this.mysql(['-D',database.name,'-e',sql])}this.log('success','Testdata',`${count} rijen toegevoegd aan ${database.name}.${clean}.`);return this.snapshot()}
 anonymizeDatabase(databaseId:string,createBackup=true){const database=this.state.databases.find(item=>item.id===databaseId);if(!database)throw new Error('Database niet gevonden.');if(createBackup)this.backupDatabase(databaseId);if(this.state.settings.simulationMode){this.log('success','Privacy',`${database.name} gesimuleerd geanonimiseerd${createBackup?'; back-up gemaakt':''}.`);return this.snapshot()}const columns=this.mysql(['-N','-e',`SELECT TABLE_NAME,COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='${database.name.replace(/'/g,"''")}' AND COLUMN_NAME REGEXP 'email|e_mail|phone|telephone|mobile|first_name|last_name|fullname|address|postcode|postal|token|api_key'`]).trim().split(/\r?\n/).filter(Boolean).map(line=>line.split('\t'));for(const[table,column]of columns){if(!/^[a-zA-Z0-9_]+$/.test(table)||!/^[a-zA-Z0-9_]+$/.test(column))continue;const expression=/email|e_mail/i.test(column)?`CONCAT('localdeck+',LEFT(SHA2(CAST(\`${column}\` AS CHAR),256),12),'@example.test')`:/phone|telephone|mobile/i.test(column)?`CONCAT('06',LEFT(SHA2(CAST(\`${column}\` AS CHAR),256),8))`:/token|api_key/i.test(column)?`LEFT(SHA2(CONCAT('localdeck-',CAST(\`${column}\` AS CHAR)),256),32)`:`CONCAT('Test-',LEFT(SHA2(CAST(\`${column}\` AS CHAR),256),10))`;this.mysql(['-D',database.name,'-e',`UPDATE \`${table}\` SET \`${column}\`=${expression} WHERE \`${column}\` IS NOT NULL`])}this.log('success','Privacy',`${columns.length} persoonsgegevens- en sleutelkolommen in ${database.name} geanonimiseerd${createBackup?' na automatische back-up':''}.`);return this.snapshot()}
 registerShare(session:ShareSession){this.state.shares=this.state.shares.filter(item=>item.status==='active'&&new Date(item.expiresAt)>new Date());this.state.shares.push(session);this.emit('change',this.snapshot());this.log('success','Delen',`Tijdelijke LAN-link actief tot ${new Date(session.expiresAt).toLocaleTimeString('nl-NL')}.`);return this.snapshot()}
 stopShare(id:string){const session=this.state.shares.find(item=>item.id===id);if(session)session.status='stopped';this.emit('change',this.snapshot());return this.snapshot()}
 expireShares(){const now=Date.now();for(const session of this.state.shares)if(session.status==='active'&&new Date(session.expiresAt).getTime()<=now)session.status='expired';return this.snapshot()}

 beginOperation(kind:OperationRecord['kind'],title:string,options:{projectId?:string;targetId?:string;canRetry?:boolean;metadata?:Record<string,string>;steps?:string[]}={}){const now=new Date().toISOString(),operation:OperationRecord={id:crypto.randomUUID(),kind,title,status:'running',progress:2,message:'Voorbereiden…',projectId:options.projectId,targetId:options.targetId,startedAt:now,updatedAt:now,canRetry:options.canRetry??true,canCancel:true,metadata:options.metadata,steps:(options.steps??[]).map((label,index)=>({id:`step-${index+1}`,label,status:'pending',detail:'Wacht op uitvoering.'}))};this.state.actionOperations.unshift(operation);this.state.actionOperations=this.state.actionOperations.slice(0,100);this.persist();this.emit('change',this.snapshot());return operation.id}
 updateOperation(id:string,progress:number,message:string,step?:{index:number;status:'running'|'ok'|'warning'|'error'|'cancelled';detail:string}){const operation=this.state.actionOperations.find(item=>item.id===id);if(!operation)return this.snapshot();operation.progress=Math.max(0,Math.min(100,Math.round(progress)));operation.message=message.slice(0,1200);operation.updatedAt=new Date().toISOString();if(step&&operation.steps[step.index]){const target=operation.steps[step.index];target.status=step.status;target.detail=step.detail.slice(0,1200);if(step.status==='running')target.startedAt??=operation.updatedAt;if(['ok','warning','error','cancelled'].includes(step.status))target.finishedAt=operation.updatedAt}this.persist();this.emit('change',this.snapshot());return this.snapshot()}
 completeOperation(id:string,message:string,status:'completed'|'failed'|'cancelled'='completed'){const operation=this.state.actionOperations.find(item=>item.id===id);if(!operation)return this.snapshot();operation.status=status;operation.progress=status==='completed'?100:operation.progress;operation.message=message.slice(0,1200);operation.updatedAt=new Date().toISOString();operation.finishedAt=operation.updatedAt;operation.canCancel=false;for(const step of operation.steps)if(step.status==='pending'||step.status==='running'){step.status=status==='completed'?'ok':status==='cancelled'?'cancelled':'error';step.detail=message.slice(0,1200);step.finishedAt=operation.updatedAt}this.persist();this.emit('change',this.snapshot());return this.snapshot()}
 cancelOperation(id:string){const operation=this.state.actionOperations.find(item=>item.id===id);if(!operation||!operation.canCancel||!['queued','running'].includes(operation.status))throw new Error('Deze actie kan niet meer worden geannuleerd.');this.cancelledOperations.add(id);const worker=operation.targetId&&this.workerProcesses.get(operation.targetId);if(worker)this.terminateProcess(worker);return this.completeOperation(id,'Actie door de gebruiker geannuleerd.','cancelled')}
 dismissOperation(id:string){const operation=this.state.actionOperations.find(item=>item.id===id);if(operation&&operation.status==='running')throw new Error('Een actieve actie kan niet worden verwijderd.');this.state.actionOperations=this.state.actionOperations.filter(item=>item.id!==id);this.persist();this.emit('change',this.snapshot());return this.snapshot()}
 clearCompletedOperations(){this.state.actionOperations=this.state.actionOperations.filter(item=>item.status==='running'||item.status==='queued');this.persist();this.emit('change',this.snapshot());return this.snapshot()}
 operationCancelled(id:string){return this.cancelledOperations.has(id)}
 beginSafeChange(kind:SafeChangeRecord['kind'],targetId:string,label:string,before:Record<string,unknown>,after:Record<string,unknown>){const operationId=this.beginOperation('safe-change',label,{targetId,canRetry:false,metadata:{changeKind:kind},steps:['Momentopname vastleggen','Wijziging vooraf controleren','Wijziging toepassen','Gezondheid controleren']}),change:SafeChangeRecord={id:crypto.randomUUID(),operationId,kind,targetId,label,before,after,status:'checking',createdAt:new Date().toISOString()};this.state.safeChanges.unshift(change);this.state.safeChanges=this.state.safeChanges.slice(0,100);this.persist();return change}
 finishSafeChange(id:string,success:boolean,message:string){const change=this.state.safeChanges.find(item=>item.id===id);if(!change)return this.snapshot();change.status=success?'applied':'failed';change.completedAt=new Date().toISOString();change.error=success?undefined:message;this.completeOperation(change.operationId,message,success?'completed':'failed');this.persist();return this.snapshot()}
 markSafeChangeRolledBack(id:string){const change=this.state.safeChanges.find(item=>item.id===id);if(!change)throw new Error('Veilige wijziging niet gevonden.');change.status='rolled-back';change.rolledBackAt=new Date().toISOString();this.persist();this.log('warning','Safe Change Engine',`${change.label} is teruggedraaid.`);return this.snapshot()}
 getSafeChange(id:string){return this.state.safeChanges.find(item=>item.id===id)}

 servicesForProject(projectId:string):ServiceId[]{
  const project=this.state.projects.find(item=>item.id===projectId);
  if(!project)throw new Error('Project niet gevonden.');
  const profile=project.profile,env=profile?.env||{},needed:ServiceId[]=['apache'];
  const local=(host?:string)=>!host||['127.0.0.1','localhost','::1'].includes(host.trim().toLowerCase());
  const usesMysql=profile?.databaseName||env.DB_DATABASE||['wordpress','laravel','drupal'].includes(project.template||'');
  if(project.linkedDatabases?.length||project.installedApps?.some(a=>a.database)||usesMysql&&local(env.DB_HOST)&&(env.DB_CONNECTION||profile?.databaseEngine||'mysql')==='mysql')needed.push('mysql');
  if(local(env.REDIS_HOST)&&(env.REDIS_HOST||[env.QUEUE_CONNECTION,env.CACHE_DRIVER,env.CACHE_STORE,env.SESSION_DRIVER].includes('redis')))needed.push('redis');
  if(profile?.mailMode==='capture'&&local(env.MAIL_HOST)&&(env.MAIL_HOST||env.MAIL_MAILER==='smtp'||this.state.mailAddresses.some(address=>address.projectId===projectId)))needed.push('mail');
  return this.expandServiceSelection(needed);
 }
 requiredServices(id:ServiceId){return SERVICE_DEPENDENCIES.find(item=>item.serviceId===id)?.requires??[]}
 dependentServices(id:ServiceId){return SERVICE_DEPENDENCIES.find(item=>item.serviceId===id)?.usedBy??[]}
 expandServiceSelection(ids:ServiceId[]){const selected=new Set<ServiceId>();const add=(id:ServiceId)=>{for(const required of this.requiredServices(id))add(required);selected.add(id)};for(const id of ids)add(id);return(['mysql','php','apache','phpmyadmin','redis','mail']as ServiceId[]).filter(id=>selected.has(id))}
 saveStartProfile(input:{id?:string;name:string;description?:string;services:ServiceId[];projectIds?:string[]}){const name=input.name.trim();if(!name)throw new Error('Geef het startprofiel een naam.');if(!input.services.length)throw new Error('Kies minimaal één service.');if(input.services.some(id=>!this.state.services.some(service=>service.id===id)))throw new Error('Het startprofiel bevat een onbekende service.');const services=this.expandServiceSelection(input.services),existing=input.id?this.state.startProfiles.find(item=>item.id===input.id):undefined;if(existing?.builtIn)throw new Error('Ingebouwde startprofielen kunnen niet worden overschreven.');const profile:StartProfile={id:existing?.id??crypto.randomUUID(),name,description:(input.description||'Eigen startprofiel').trim(),services,projectIds:(input.projectIds??[]).filter(id=>this.state.projects.some(project=>project.id===id)),builtIn:false,active:existing?.active??false,updatedAt:new Date().toISOString()};this.state.startProfiles=this.state.startProfiles.filter(item=>item.id!==profile.id);this.state.startProfiles.push(profile);this.persist();this.log('success','Startprofielen',`${profile.name} opgeslagen met ${services.length} services.`);return this.snapshot()}
 deleteStartProfile(id:string){const profile=this.state.startProfiles.find(item=>item.id===id);if(!profile)throw new Error('Startprofiel niet gevonden.');if(profile.builtIn)throw new Error('Een ingebouwd profiel kan niet worden verwijderd.');this.state.startProfiles=this.state.startProfiles.filter(item=>item.id!==id);this.persist();return this.snapshot()}
 activateStartProfile(id:string){const profile=this.state.startProfiles.find(item=>item.id===id);if(!profile)throw new Error('Startprofiel niet gevonden.');for(const item of this.state.startProfiles)item.active=item.id===id;profile.updatedAt=new Date().toISOString();this.persist();this.log('success','Startprofielen',`${profile.name} is actief.`);return this.snapshot()}
 refreshRuntimeLifecycle(){this.state.runtimeLifecycle=this.state.phpVersions.map(item=>{const usedBy=this.state.projects.filter(project=>project.phpVersion===item.version).map(project=>project.name),status:'current'|'security'|'legacy'=item.version==='8.2'?'legacy':item.version==='8.3'?'security':'current',detail=item.version==='8.2'?'Ondersteuning eindigt op 31 december 2026; migreer bestaande projecten.':item.version==='8.3'?'Beveiligingslijn voor bestaande projecten.':item.version==='8.6'?'Nieuwste lijn; kies per project na compatibiliteitscontrole.':'Actuele lijn voor nieuwe en gemigreerde projecten.';return{version:item.version,status,usedBy,installed:item.installed,detail}});return this.snapshot()}
 private async portReachableAt(host:string,port:number){return new Promise<boolean>(resolve=>{let finished=false;const socket=createConnection({host,port}),finish=(reachable:boolean)=>{if(finished)return;finished=true;socket.destroy();resolve(reachable)};socket.setTimeout(800,()=>finish(false));socket.once('connect',()=>finish(true));socket.once('error',()=>finish(false))})}
 async inspectAllBindings(){this.invalidatePortInspection();const now=new Date().toISOString(),definitions:Array<Omit<PortBindingInfo,'status'|'ownerPid'|'ownerName'|'ownerPath'|'checkedAt'>>=[];const add=(id:string,label:string,port:number,role:PortBindingInfo['role'],reservedBy:string,serviceId?:ServiceId,protocol:PortBindingInfo['protocol']='TCP',family:PortBindingInfo['family']='IPv4',address=family==='IPv4'?'127.0.0.1':'::1')=>definitions.push({id,label,port,role,reservedBy,serviceId,protocol,family,address});for(const service of this.state.services){add(`${service.id}-tcp4`,service.name,service.port,'primary',service.name,service.id);add(`${service.id}-tcp6`,`${service.name} · IPv6`,service.port,'primary',service.name,service.id,'TCP','IPv6')}if(this.sharedHttps()){add('apache-https','Apache HTTPS',this.sharedHttpsPort,'secondary','Apache','apache');add('apache-https-ipv6','Apache HTTPS · IPv6',this.sharedHttpsPort,'secondary','Apache','apache','TCP','IPv6')}for(const phpRuntime of this.state.phpVersions)if(phpRuntime.version!==this.state.settings.defaultPhpVersion&&this.state.projects.some(project=>project.phpVersion===phpRuntime.version))add(`php-${phpRuntime.version}`,`PHP ${phpRuntime.version} pool`,this.phpPort(phpRuntime.version),'secondary',`PHP ${phpRuntime.version}`,'php');add('mail-smtp','Mailpit SMTP',this.state.settings.smtpPort,'secondary','Mailpit','mail');if(this.state.settings.webControlEnabled)add('web-control','Webbeheer',this.state.settings.webControlPort,'control','LocalDeck Webbeheer');if(this.state.settings.dnsMode==='local-dns'){add('dns-tcp','Lokale DNS',53,'control','LocalDeck DNS',undefined,'TCP');add('dns-udp','Lokale DNS',53,'control','LocalDeck DNS',undefined,'UDP')}for(const project of this.state.projects){if(!project.profile?.isolated)continue;if(project.profile.httpPort)add(`project-${project.id}-http`,`${project.name} HTTP`,project.profile.httpPort,'project',project.name,'apache');if(project.secure&&project.profile?.httpsPort)add(`project-${project.id}-https`,`${project.name} HTTPS`,project.profile.httpsPort,'project',project.name,'apache')}const results:PortBindingInfo[]=[];for(const definition of definitions){const owner=definition.protocol==='TCP'&&!this.state.settings.simulationMode?(await this.listenerSnapshot()).get(definition.port):undefined,reachable=definition.protocol==='TCP'?await this.portReachableAt(definition.address,definition.port):false,managed=definition.serviceId?this.ownedListener(definition.serviceId,owner,definition.id.match(/^php-(\d\.\d)$/)?.[1]):Boolean(owner?.pid===process.pid),status:PortBindingInfo['status']=managed&&reachable?'localdeck':reachable||owner?'occupied':'reserved';results.push({...definition,status,ownerPid:owner?.pid,ownerName:owner?.name,ownerPath:owner?.path,checkedAt:now})}this.state.portBindings=results;this.emit('change',this.snapshot());return this.snapshot()}

 private saveEngineeringReport(report:Omit<EngineeringReport,'id'|'createdAt'>){const saved:EngineeringReport={...report,id:crypto.randomUUID(),createdAt:new Date().toISOString()};this.state.engineeringReports.unshift(saved);this.state.engineeringReports=this.state.engineeringReports.slice(0,100);this.persist();this.emit('change',this.snapshot());return saved}
 private reportStatus(checks:EngineeringCheck[]):{status:'ok'|'warning'|'error';score:number}{const errors=checks.filter(item=>item.status==='error').length,warnings=checks.filter(item=>item.status==='warning').length,total=Math.max(1,checks.length),score=Math.max(0,Math.round(((total-errors-warnings*.35)/total)*100));return{status:errors?'error':warnings?'warning':'ok',score}}
 async runDependencyGuard(projectId:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const operationId=this.beginOperation('dependency-guard',`Dependency Guard · ${project.name}`,{projectId,steps:['Lockfiles inventariseren','Composer valideren','Kwetsbaarheden controleren','Rapport opslaan']}),checks:EngineeringCheck[]=[];try{this.updateOperation(operationId,15,'Lockfiles controleren…',{index:0,status:'running',detail:'composer.lock en package-lock.json worden lokaal gelezen.'});const composerJson=existsSync(path.join(project.path,'composer.json')),composerLock=existsSync(path.join(project.path,'composer.lock')),packageJson=existsSync(path.join(project.path,'package.json')),packageLock=existsSync(path.join(project.path,'package-lock.json'));checks.push({id:'composer-lock',label:'Composer lockfile',status:!composerJson||composerLock?'ok':'error',detail:!composerJson?'Geen Composer-project.':composerLock?'composer.lock is aanwezig.':'composer.lock ontbreekt.'},{id:'node-lock',label:'Node lockfile',status:!packageJson||packageLock?'ok':'warning',detail:!packageJson?'Geen Node-project.':packageLock?'package-lock.json is aanwezig.':'package-lock.json ontbreekt.'});this.updateOperation(operationId,35,'Lockfiles geïnventariseerd.',{index:0,status:'ok',detail:`Composer ${composerLock?'vastgezet':'niet vastgezet'} · Node ${packageLock?'vastgezet':'niet vastgezet'}.`});if(composerJson){this.updateOperation(operationId,48,'Composer-manifest valideren…',{index:1,status:'running',detail:'composer validate --no-check-publish'});const php=path.join(this.phpDirectory(project.phpVersion),'php.exe'),composer=path.join(this.dataDirectory,'composer.phar');if(existsSync(php)&&existsSync(composer)){const validate=spawnSync(php,[composer,'validate','--no-check-publish'],{cwd:project.path,encoding:'utf8',windowsHide:true,timeout:120_000,maxBuffer:8*1024*1024}),valid=validate.status===0;checks.push({id:'composer-validate',label:'Composer validate',status:valid?'ok':'error',detail:(valid?validate.stdout:validate.stderr||validate.stdout).trim().slice(-700)||`Stopcode ${validate.status}`});this.updateOperation(operationId,62,'Composer-validatie afgerond.',{index:1,status:valid?'ok':'error',detail:valid?'Manifest is geldig.':'Composer meldt validatiefouten.'});this.updateOperation(operationId,70,'Composer audit uitvoeren…',{index:2,status:'running',detail:'Bekende advisories in de dependencyset controleren.'});const audit=spawnSync(php,[composer,'audit','--format=plain','--no-interaction'],{cwd:project.path,encoding:'utf8',windowsHide:true,timeout:120_000,maxBuffer:8*1024*1024}),auditOk=audit.status===0;checks.push({id:'composer-audit',label:'Composer audit',status:auditOk?'ok':audit.status===1?'error':'warning',detail:(audit.stdout||audit.stderr).trim().slice(-900)||`Stopcode ${audit.status}`});this.updateOperation(operationId,86,'Composer-audit afgerond.',{index:2,status:auditOk?'ok':audit.status===1?'error':'warning',detail:auditOk?'Geen bekende advisories.':'Controleer het auditresultaat.'})}else{checks.push({id:'composer-runtime',label:'Composer runtime',status:'warning',detail:'PHP of de ingebouwde Composer ontbreekt.'});this.updateOperation(operationId,78,'Composer niet beschikbaar.',{index:1,status:'warning',detail:'PHP of Composer ontbreekt.'});this.updateOperation(operationId,82,'Audit overgeslagen.',{index:2,status:'warning',detail:'Composer is niet beschikbaar.'})}}else{this.updateOperation(operationId,82,'Geen Composer-project.',{index:1,status:'ok',detail:'Niet van toepassing.'});this.updateOperation(operationId,84,'Geen Composer-audit nodig.',{index:2,status:'ok',detail:'Niet van toepassing.'})}const outcome=this.reportStatus(checks),report=this.saveEngineeringReport({kind:'dependency-guard',projectId,projectName:project.name,title:`Dependency Guard · ${project.name}`,status:outcome.status,score:outcome.score,summary:outcome.status==='ok'?'Dependencies zijn reproduceerbaar en gecontroleerd.':'Dependencycontrole vraagt aandacht.',checks,artifacts:[]});this.updateOperation(operationId,98,'Rapport opgeslagen.',{index:3,status:'ok',detail:`Score ${report.score}/100.`});this.completeOperation(operationId,`Dependency Guard voltooid met score ${report.score}/100.`);return this.snapshot()}catch(error){const message=error instanceof Error?error.message:String(error);this.completeOperation(operationId,message,'failed');throw error}}
 generateSbom(projectId:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const operationId=this.beginOperation('sbom',`SBOM · ${project.name}`,{projectId,steps:['Dependencybestanden lezen','Componenten normaliseren','CycloneDX schrijven']}),components:Array<{type:string;name:string;version:string;licenses?:Array<{license:{id?:string;name?:string}}>}>=[];try{this.updateOperation(operationId,20,'Composer- en Node-lockfiles lezen…',{index:0,status:'running',detail:'Alleen lokale lockfiles worden verwerkt.'});const composerLock=path.join(project.path,'composer.lock');if(existsSync(composerLock)){const parsed=JSON.parse(readFileSync(composerLock,'utf8'));for(const item of[...(parsed.packages??[]),...(parsed['packages-dev']??[])])components.push({type:'library',name:String(item.name),version:String(item.version),licenses:(Array.isArray(item.license)?item.license:[]).map((id:string)=>({license:{id}}))})}const packageLock=path.join(project.path,'package-lock.json');if(existsSync(packageLock)){const parsed=JSON.parse(readFileSync(packageLock,'utf8'));if(parsed.packages)for(const[key,item]of Object.entries(parsed.packages)as Array<[string,{name?:string;version?:string;license?:string}]>){if(!key||!item.version)continue;components.push({type:'library',name:item.name||path.basename(key),version:item.version,licenses:item.license?[{license:{id:item.license}}]:undefined})}}this.updateOperation(operationId,52,`${components.length} componenten gevonden.`,{index:0,status:'ok',detail:'Lockfiles zijn zonder netwerkverkeer gelezen.'});const unique=[...new Map(components.map(item=>[`${item.name}@${item.version}`,item])).values()];this.updateOperation(operationId,72,'Componenten normaliseren…',{index:1,status:'running',detail:`${unique.length} unieke dependencies.`});const directory=path.join(this.dataDirectory,'reports','sbom');mkdirSync(directory,{recursive:true});const file=path.join(directory,`${project.id}-${Date.now()}.cdx.json`),document={bomFormat:'CycloneDX',specVersion:'1.5',serialNumber:`urn:uuid:${crypto.randomUUID()}`,version:1,metadata:{timestamp:new Date().toISOString(),tools:{components:[{type:'application',name:'LocalDeck',version:APP_VERSION}]},component:{type:'application',name:project.name,version:'local'}},components:unique};this.updateOperation(operationId,88,'CycloneDX-document schrijven…',{index:1,status:'ok',detail:'Namen, versies en bekende licenties genormaliseerd.'});writeFileSync(file,JSON.stringify(document,null,2));const unknown=unique.filter(item=>!item.licenses?.length).length,checks:EngineeringCheck[]=[{id:'components',label:'Componentinventaris',status:unique.length?'ok':'warning',detail:`${unique.length} unieke componenten gevonden.`},{id:'licenses',label:'Licentiedekking',status:unknown?'warning':'ok',detail:unknown?`${unknown} componenten hebben geen licentie in de lockfile.`:'Alle componenten vermelden een licentie.'}],outcome=this.reportStatus(checks),report=this.saveEngineeringReport({kind:'sbom',projectId,projectName:project.name,title:`SBOM & licenties · ${project.name}`,status:outcome.status,score:outcome.score,summary:`CycloneDX 1.5 met ${unique.length} componenten.`,checks,artifacts:[file],metrics:{components:unique.length,unknownLicenses:unknown}});this.updateOperation(operationId,98,'SBOM opgeslagen.',{index:2,status:'ok',detail:file});this.completeOperation(operationId,`SBOM met ${unique.length} componenten aangemaakt.`);return report}catch(error){const message=error instanceof Error?error.message:String(error);this.completeOperation(operationId,message,'failed');throw error}}
 runDriftDetector(projectId:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const operationId=this.beginOperation('drift',`Team Drift Detector · ${project.name}`,{projectId,steps:['Capsule vergelijken','Runtime vergelijken','Afwijkingen rapporteren']}),checks:EngineeringCheck[]=[];try{const manifestFile=path.join(project.path,'.localdeck.json'),lockFile=path.join(project.path,'.localdeck.lock.json');this.updateOperation(operationId,30,'Project Capsule vergelijken…',{index:0,status:'running',detail:'Werkmap wordt met het vastgezette profiel vergeleken.'});if(!existsSync(manifestFile)||!existsSync(lockFile))checks.push({id:'capsule',label:'Project Capsule',status:'error',detail:'Capsule of LocalDeck-lockfile ontbreekt.'});else{const manifest=JSON.parse(readFileSync(manifestFile,'utf8')),lock=JSON.parse(readFileSync(lockFile,'utf8')),current=this.projectManifest(project),currentYaml=stringifyYaml(current,{indent:2,lineWidth:110}),hash=createHash('sha256').update(currentYaml).digest('hex'),lockedHash=String(lock.blueprintHash||'');checks.push({id:'capsule',label:'Capsule-profiel',status:manifest.php?.version===project.phpVersion?'ok':'error',detail:manifest.php?.version===project.phpVersion?`PHP ${project.phpVersion} komt overeen.`:`Capsule ${manifest.php?.version||'?'} versus lokaal ${project.phpVersion}.`},{id:'lock-hash',label:'Blueprint-lock',status:hash===lockedHash?'ok':'warning',detail:hash===lockedHash?'Profielhash is gelijk.':'Het actieve profiel wijkt af van de lockfile; schrijf de capsule opnieuw als dit bewust is.'})}this.updateOperation(operationId,62,'Capsulecontrole afgerond.',{index:0,status:checks.some(item=>item.status==='error')?'error':checks.some(item=>item.status==='warning')?'warning':'ok',detail:'Projectprofiel en lockfile zijn vergeleken.'});this.updateOperation(operationId,78,'Runtime vergelijken…',{index:1,status:'running',detail:'PHP, webserver en databaseversie controleren.'});const lifecycle=this.state.runtimeLifecycle.find(item=>item.version===project.phpVersion);checks.push({id:'runtime',label:'Projectruntime',status:lifecycle?.installed?'ok':'error',detail:lifecycle?.installed?`PHP ${project.phpVersion} is lokaal aanwezig.`:`PHP ${project.phpVersion} ontbreekt.`},{id:'runtime-policy',label:'Runtimebeleid',status:lifecycle?.status==='current'?'ok':'warning',detail:lifecycle?.detail||'Onbekende runtimelijn.'});this.updateOperation(operationId,88,'Runtimecontrole afgerond.',{index:1,status:checks.some(item=>item.id.startsWith('runtime')&&item.status!=='ok')?'warning':'ok',detail:'Gebruikte PHP-lijn gecontroleerd.'});const outcome=this.reportStatus(checks),report=this.saveEngineeringReport({kind:'drift',projectId,projectName:project.name,title:`Team Drift · ${project.name}`,status:outcome.status,score:outcome.score,summary:outcome.status==='ok'?'Werkmap, capsule en runtime zijn gelijk.':'Er zijn verschillen met het gedeelde projectprofiel.',checks,artifacts:[manifestFile,lockFile].filter(existsSync)});this.updateOperation(operationId,98,'Driftrapport gereed.',{index:2,status:outcome.status,detail:`Score ${report.score}/100.`});this.completeOperation(operationId,report.summary);return this.snapshot()}catch(error){const message=error instanceof Error?error.message:String(error);this.completeOperation(operationId,message,'failed');throw error}}
 async runMigrationLab(projectId:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const operationId=this.beginOperation('migration',`Migration Lab · ${project.name}`,{projectId,steps:['Framework herkennen','Migratiestatus lezen','Risico rapporteren']}),checks:EngineeringCheck[]=[];try{this.updateOperation(operationId,25,'Framework en migraties herkennen…',{index:0,status:'running',detail:'Er worden geen migraties uitgevoerd.'});const php=path.join(this.phpDirectory(project.phpVersion),'php.exe');let command:string[]|undefined,label='Migratiebestanden';if(existsSync(path.join(project.path,'artisan'))){command=['artisan','migrate:status','--no-interaction'];label='Laravel migrate:status'}else if(existsSync(path.join(project.path,'bin','console'))){command=['bin/console','doctrine:migrations:status','--no-interaction'];label='Doctrine migrations:status'}const folders=['database/migrations','migrations'].map(relative=>path.join(project.path,relative)).filter(existsSync),files=folders.flatMap(folder=>readdirSync(folder).filter(file=>/\.(php|sql)$/i.test(file)));checks.push({id:'migration-files',label:'Migratiebestanden',status:files.length?'ok':'warning',detail:files.length?`${files.length} migratiebestanden gevonden.`:'Geen bekende migratiemap gevonden.'});this.updateOperation(operationId,52,'Frameworkcontrole afgerond.',{index:0,status:'ok',detail:command?label:'Generieke bestandscontrole.'});if(command&&existsSync(php)){this.updateOperation(operationId,68,'Alleen-lezen migratiestatus uitvoeren…',{index:1,status:'running',detail:label});const result=spawnSync(php,command,{cwd:project.path,encoding:'utf8',windowsHide:true,timeout:120_000,maxBuffer:8*1024*1024,env:{...process.env,...this.publicEnvironment(project.profile?.env),...this.runtimeEnvironment(project.id)}}),ok=result.status===0;checks.push({id:'migration-status',label,status:ok?'ok':'warning',detail:(result.stdout||result.stderr).trim().slice(-1200)||`Stopcode ${result.status}`});this.updateOperation(operationId,82,'Migratiestatus gelezen.',{index:1,status:ok?'ok':'warning',detail:ok?'Geen wijzigingsopdracht uitgevoerd.':'Status kon niet volledig worden gelezen.'})}else{checks.push({id:'migration-status',label:'Migratiestatus',status:'warning',detail:'Geen ondersteund frameworkcommando of PHP-runtime gevonden.'});this.updateOperation(operationId,80,'Statuscontrole beperkt.',{index:1,status:'warning',detail:'Alleen migratiebestanden zijn geïnventariseerd.'})}checks.push({id:'safe-mode',label:'Veilige modus',status:'ok',detail:'Migration Lab heeft geen schemawijzigingen uitgevoerd.'});const outcome=this.reportStatus(checks),report=this.saveEngineeringReport({kind:'migration',projectId,projectName:project.name,title:`Migration Lab · ${project.name}`,status:outcome.status,score:outcome.score,summary:`Alleen-lezen controle van ${files.length} migraties.`,checks,artifacts:folders});this.updateOperation(operationId,96,'Risicoanalyse gereed.',{index:2,status:outcome.status,detail:report.summary});this.completeOperation(operationId,report.summary);return this.snapshot()}catch(error){const message=error instanceof Error?error.message:String(error);this.completeOperation(operationId,message,'failed');throw error}}
 async runRehearsal(projectId:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const operationId=this.beginOperation('rehearsal',`Rehearsal Mode · ${project.name}`,{projectId,steps:['Geïsoleerde kopie maken','Dependencies en syntax controleren','Migraties inventariseren','Testopdracht uitvoeren','Kopie opruimen']}),root=path.join(this.dataDirectory,'rehearsals',operationId),checks:EngineeringCheck[]=[];try{mkdirSync(path.dirname(root),{recursive:true});this.updateOperation(operationId,12,'Geïsoleerde projectkopie maken…',{index:0,status:'running',detail:'Bronproject en database worden niet gewijzigd.'});cpSync(project.path,root,{recursive:true,filter:source=>{const relative=path.relative(project.path,source).replace(/\\/g,'/');return!/(^|\/)(\.git|node_modules|storage\/logs|var\/cache)(\/|$)/i.test(relative)}});this.updateOperation(operationId,28,'Projectkopie gereed.',{index:0,status:'ok',detail:root});if(this.operationCancelled(operationId))throw new Error('Geannuleerd.');this.updateOperation(operationId,38,'Lockfiles en PHP-syntax controleren…',{index:1,status:'running',detail:'Alle controles draaien uitsluitend in de kopie.'});const composer=existsSync(path.join(root,'composer.json')),composerLock=existsSync(path.join(root,'composer.lock')),packageJson=existsSync(path.join(root,'package.json')),packageLock=existsSync(path.join(root,'package-lock.json'));checks.push({id:'locks',label:'Reproduceerbare dependencies',status:(!composer||composerLock)&&(!packageJson||packageLock)?'ok':'error',detail:`Composer ${composerLock?'lock aanwezig':composer?'lock ontbreekt':'n.v.t.'}; Node ${packageLock?'lock aanwezig':packageJson?'lock ontbreekt':'n.v.t.'}.`});const php=path.join(this.phpDirectory(project.phpVersion),'php.exe'),documentRoot=project.documentRoot?path.join(root,path.relative(project.path,project.documentRoot)):root,phpFiles=existsSync(documentRoot)?readdirSync(documentRoot).filter(file=>file.endsWith('.php')).slice(0,30):[],lintFailures:string[]=[];if(existsSync(php))for(const file of phpFiles){const result=spawnSync(php,['-l',path.join(documentRoot,file)],{encoding:'utf8',windowsHide:true,timeout:20_000});if(result.status!==0)lintFailures.push(file)}checks.push({id:'php-lint',label:'PHP-syntax in kopie',status:!existsSync(php)?'error':lintFailures.length?'error':phpFiles.length?'ok':'warning',detail:!existsSync(php)?`PHP ${project.phpVersion} ontbreekt.`:lintFailures.length?`Fouten: ${lintFailures.join(', ')}`:`${phpFiles.length} bestanden gecontroleerd.`});this.updateOperation(operationId,58,'Dependency- en syntaxcontrole gereed.',{index:1,status:checks.some(item=>item.status==='error')?'error':'ok',detail:`${phpFiles.length} PHP-bestanden gecontroleerd.`});const migrationFolders=['database/migrations','migrations'].map(relative=>path.join(root,relative)).filter(existsSync),migrations=migrationFolders.flatMap(folder=>readdirSync(folder).filter(file=>/\.(php|sql)$/i.test(file)));checks.push({id:'migrations',label:'Migratie-inventaris',status:migrations.length?'ok':'warning',detail:migrations.length?`${migrations.length} migraties in de geïsoleerde kopie gevonden.`:'Geen bekende migratiemap gevonden.'});this.updateOperation(operationId,70,'Migraties geïnventariseerd.',{index:2,status:migrations.length?'ok':'warning',detail:'Er is niets op de projectdatabase toegepast.'});if(this.operationCancelled(operationId))throw new Error('Geannuleerd.');this.updateOperation(operationId,78,'Veilige testopdracht zoeken…',{index:3,status:'running',detail:'Alleen tests uit reeds aanwezige dependencies.'});let testStatus:'ok'|'warning'|'error'='warning',testDetail='Geen lokaal testprogramma gevonden.';const phpunit=path.join(root,'vendor','bin','phpunit');if(existsSync(php)&&existsSync(phpunit)){const result=spawnSync(php,[phpunit],{cwd:root,encoding:'utf8',windowsHide:true,timeout:180_000,maxBuffer:8*1024*1024,env:{...process.env,...this.publicEnvironment(project.profile?.env),APP_ENV:'testing',LOCALDECK_REHEARSAL:'1'}});testStatus=result.status===0?'ok':'error';testDetail=(result.stdout||result.stderr).trim().slice(-1000)||`Stopcode ${result.status}`}checks.push({id:'tests',label:'Tests in kopie',status:testStatus,detail:testDetail});this.updateOperation(operationId,90,'Teststap afgerond.',{index:3,status:testStatus,detail:testDetail});const outcome=this.reportStatus(checks),report=this.saveEngineeringReport({kind:'rehearsal',projectId,projectName:project.name,title:`Rehearsal · ${project.name}`,status:outcome.status,score:outcome.score,summary:`Geïsoleerde repetitie: ${checks.filter(item=>item.status==='ok').length}/${checks.length} controles geslaagd; bronproject bleef ongewijzigd.`,checks,artifacts:[],metrics:{phpFiles:phpFiles.length,migrations:migrations.length}});rmSync(root,{recursive:true,force:true});this.updateOperation(operationId,98,'Geïsoleerde kopie verwijderd.',{index:4,status:'ok',detail:'Tijdelijke bestanden zijn opgeruimd.'});this.completeOperation(operationId,report.summary);return this.snapshot()}catch(error){if(existsSync(root))rmSync(root,{recursive:true,force:true});const message=error instanceof Error?error.message:String(error),cancelled=this.operationCancelled(operationId)||message==='Geannuleerd.';this.completeOperation(operationId,cancelled?'Rehearsal geannuleerd; tijdelijke kopie is verwijderd.':message,cancelled?'cancelled':'failed');if(!cancelled)throw error;return this.snapshot()}finally{this.cancelledOperations.delete(operationId)}}
 async runReleaseGate(projectId:string){const project=this.state.projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const operationId=this.beginOperation('release-gate',`Release Gate · ${project.name}`,{projectId,steps:['Preflight uitvoeren','Dependencyrapport lezen','Drift beoordelen','SBOM controleren','Gatebesluit vastleggen']}),checks:EngineeringCheck[]=[];try{this.updateOperation(operationId,12,'Lokale CI uitvoeren…',{index:0,status:'running',detail:'PHP, Composer, tests en productiepariteit.'});await this.runPreflight(projectId);const preflight=this.state.preflightReports.find(item=>item.projectId===projectId)!;checks.push({id:'preflight',label:'Lokale CI',status:preflight.status,detail:`${preflight.steps.filter(item=>item.status==='ok').length}/${preflight.steps.length} stappen geslaagd.`});this.updateOperation(operationId,35,'Preflight afgerond.',{index:0,status:preflight.status,detail:checks.at(-1)!.detail});await this.runDependencyGuard(projectId);const dependency=this.state.engineeringReports.find(item=>item.kind==='dependency-guard'&&item.projectId===projectId)!;checks.push({id:'dependencies',label:'Dependency Guard',status:dependency.status,detail:`Score ${dependency.score}/100.`});this.updateOperation(operationId,52,'Dependencies beoordeeld.',{index:1,status:dependency.status,detail:dependency.summary});this.runDriftDetector(projectId);const drift=this.state.engineeringReports.find(item=>item.kind==='drift'&&item.projectId===projectId)!;checks.push({id:'drift',label:'Team Drift',status:drift.status,detail:`Score ${drift.score}/100.`});this.updateOperation(operationId,68,'Projectdrift beoordeeld.',{index:2,status:drift.status,detail:drift.summary});this.generateSbom(projectId);const sbom=this.state.engineeringReports.find(item=>item.kind==='sbom'&&item.projectId===projectId)!;checks.push({id:'sbom',label:'SBOM & licenties',status:sbom.status,detail:sbom.summary});this.updateOperation(operationId,82,'SBOM gecontroleerd.',{index:3,status:sbom.status,detail:sbom.summary});const performance=this.state.engineeringReports.find(item=>item.kind==='performance'&&item.projectId===projectId),browser=this.state.engineeringReports.find(item=>item.kind==='browser-matrix'&&item.projectId===projectId);checks.push({id:'performance',label:'Performancebaseline',status:performance?.status??'warning',detail:performance?.summary||'Nog geen performancebaseline vastgelegd.'},{id:'browser',label:'Browsermatrix',status:browser?.status??'warning',detail:browser?.summary||'Nog geen browsermatrix uitgevoerd.'});const outcome=this.reportStatus(checks),blocked=checks.some(item=>item.status==='error'),report=this.saveEngineeringReport({kind:'release-gate',projectId,projectName:project.name,title:`Release Gate · ${project.name}`,status:blocked?'error':outcome.status,score:outcome.score,summary:blocked?'Release geblokkeerd: los foutcontroles eerst op.':outcome.status==='warning'?'Voorwaardelijk gereed: bekijk waarschuwingen.':'Releasegereed.',checks,artifacts:sbom.artifacts});this.updateOperation(operationId,96,'Gatebesluit vastgelegd.',{index:4,status:report.status,detail:report.summary});this.completeOperation(operationId,`${report.summary} Score ${report.score}/100.`);return this.snapshot()}catch(error){const message=error instanceof Error?error.message:String(error);this.completeOperation(operationId,message,'failed');throw error}}
 recordExternalReport(kind:'performance'|'browser-matrix'|'mail-quality',input:{projectId?:string;title:string;summary:string;checks:EngineeringCheck[];artifacts?:string[];metrics?:Record<string,number|string|boolean>},operationId?:string){const project=input.projectId?this.state.projects.find(item=>item.id===input.projectId):undefined,outcome=this.reportStatus(input.checks),report=this.saveEngineeringReport({kind,projectId:input.projectId,projectName:project?.name,title:input.title,status:outcome.status,score:outcome.score,summary:input.summary,checks:input.checks,artifacts:input.artifacts??[],metrics:input.metrics});if(operationId)this.completeOperation(operationId,`${report.summary} Score ${report.score}/100.`);return this.snapshot()}
 importApiWorkspace(file:string){const source=readFileSync(file,'utf8').replace(/^\uFEFF/,''),document=/\.ya?ml$/i.test(file)?parseYaml(source):JSON.parse(source),paths=document.paths;if(!paths||typeof paths!=='object')throw new Error('Het OpenAPI-document bevat geen paths-object.');const endpoints:ApiWorkspace['endpoints']=[];for(const[route,definition]of Object.entries(paths)as Array<[string,Record<string,any>]>){for(const method of['get','post','put','patch','delete','head','options']as const){const operation=definition?.[method];if(!operation)continue;let requestBody='';const schema=operation.requestBody?.content?.['application/json']?.schema;if(schema?.example)requestBody=JSON.stringify(schema.example,null,2);else if(operation.requestBody?.content?.['application/json']?.example)requestBody=JSON.stringify(operation.requestBody.content['application/json'].example,null,2);endpoints.push({id:crypto.randomUUID(),method:method.toUpperCase()as ApiWorkspace['endpoints'][number]['method'],path:route,summary:String(operation.summary||operation.operationId||`${method.toUpperCase()} ${route}`),requestBody})}}if(!endpoints.length)throw new Error('Er zijn geen ondersteunde OpenAPI-endpoints gevonden.');const server=Array.isArray(document.servers)?document.servers[0]?.url:undefined,name=String(document.info?.title||path.basename(file,path.extname(file))),existing=this.state.apiWorkspaces.find(item=>item.sourceFile===file),now=new Date().toISOString(),workspace:ApiWorkspace={id:existing?.id??crypto.randomUUID(),name,baseUrl:String(server||'http://localhost'),sourceFile:file,endpoints,createdAt:existing?.createdAt??now,updatedAt:now};this.state.apiWorkspaces=this.state.apiWorkspaces.filter(item=>item.id!==workspace.id);this.state.apiWorkspaces.push(workspace);this.persist();this.log('success','API Studio',`${workspace.name}: ${endpoints.length} OpenAPI-endpoints geïmporteerd.`);return this.snapshot()}
 saveApiWorkspace(input:{id?:string;name:string;baseUrl:string;projectId?:string}){const name=input.name.trim();if(!name)throw new Error('Geef de API-werkruimte een naam.');let baseUrl:string;try{const parsed=new URL(input.baseUrl);if(!['http:','https:'].includes(parsed.protocol))throw new Error();baseUrl=parsed.toString().replace(/\/$/,'')}catch{throw new Error('Gebruik een geldige http- of https-basis-URL.')}const existing=input.id?this.state.apiWorkspaces.find(item=>item.id===input.id):undefined,now=new Date().toISOString(),workspace:ApiWorkspace={id:existing?.id??crypto.randomUUID(),name,baseUrl,projectId:input.projectId,endpoints:existing?.endpoints??[],sourceFile:existing?.sourceFile,createdAt:existing?.createdAt??now,updatedAt:now};this.state.apiWorkspaces=this.state.apiWorkspaces.filter(item=>item.id!==workspace.id);this.state.apiWorkspaces.push(workspace);this.persist();return this.snapshot()}
 deleteApiWorkspace(id:string){this.state.apiWorkspaces=this.state.apiWorkspaces.filter(item=>item.id!==id);this.state.apiRuns=this.state.apiRuns.filter(item=>item.workspaceId!==id);this.persist();return this.snapshot()}
 recordApiRun(run:Omit<ApiRun,'id'|'ranAt'>){const saved:ApiRun={...run,id:crypto.randomUUID(),ranAt:new Date().toISOString()};this.state.apiRuns.unshift(saved);this.state.apiRuns=this.state.apiRuns.slice(0,100);this.persist();this.log(saved.error?'warning':'success','API Studio',`${saved.method} ${saved.url} · ${saved.error||saved.status||'geen status'} · ${saved.durationMs} ms.`);return this.snapshot()}
 apiFixture(workspaceId:string,endpointId:string){const workspace=this.state.apiWorkspaces.find(item=>item.id===workspaceId),endpoint=workspace?.endpoints.find(item=>item.id===endpointId);if(!workspace||!endpoint)throw new Error('API-endpoint niet gevonden.');if(endpoint.requestBody)return endpoint.requestBody;return JSON.stringify({id:crypto.randomUUID(),name:'LocalDeck testitem',email:'developer@example.test',active:true,created_at:new Date().toISOString()},null,2)}
 createWebhookEndpoint(name:string){const clean=name.trim();if(!clean)throw new Error('Geef de webhook een naam.');const endpoint:WebhookEndpoint={id:crypto.randomUUID(),name:clean,path:`/hooks/${randomBytes(9).toString('hex')}`,secret:randomBytes(24).toString('base64url'),enabled:true,createdAt:new Date().toISOString()};this.state.webhookEndpoints.push(endpoint);this.persist();this.log('success','Webhook Catcher',`${endpoint.name} is lokaal beschikbaar.`);return this.snapshot()}
 deleteWebhookEndpoint(id:string){this.state.webhookEndpoints=this.state.webhookEndpoints.filter(item=>item.id!==id);this.state.webhookEvents=this.state.webhookEvents.filter(item=>item.endpointId!==id);this.persist();return this.snapshot()}
 recordWebhook(pathname:string,method:string,headers:Record<string,string>,body:string){const endpoint=this.state.webhookEndpoints.find(item=>item.enabled&&item.path===pathname);if(!endpoint)return undefined;const event:WebhookEvent={id:crypto.randomUUID(),endpointId:endpoint.id,method:method.slice(0,12),headers:Object.fromEntries(Object.entries(headers).filter(([key])=>!/authorization|cookie/i.test(key)).slice(0,80)),body:body.slice(0,256_000),receivedAt:new Date().toISOString(),replayCount:0};this.state.webhookEvents.unshift(event);this.state.webhookEvents=this.state.webhookEvents.slice(0,200);this.persist();this.emit('change',this.snapshot());this.log('success','Webhook Catcher',`${endpoint.name}: ${event.method} ontvangen (${event.body.length} tekens).`);return event}
 markWebhookReplayed(id:string){const event=this.state.webhookEvents.find(item=>item.id===id);if(!event)throw new Error('Webhookevent niet gevonden.');event.replayCount++;event.lastReplayAt=new Date().toISOString();this.persist();return this.snapshot()}
 saveWorker(input:{id?:string;projectId:string;name:string;command:string;args:string[];autoRestart?:boolean}){const project=this.state.projects.find(item=>item.id===input.projectId);if(!project)throw new Error('Project niet gevonden.');const name=input.name.trim(),command=input.command.trim();if(!name||!SAFE_PROJECT_COMMANDS.has(command))throw new Error('Kies composer, php, npm, git of node als workerprogramma.');validateProcessArguments(input.args);const existing=input.id?this.state.workers.find(item=>item.id===input.id):undefined;if(existing?.status==='running')throw new Error('Stop de worker voordat je hem wijzigt.');const worker:WorkerProcessInfo={id:existing?.id??crypto.randomUUID(),projectId:project.id,name,command,args:input.args.slice(0,30),status:'stopped',logs:existing?.logs??[],autoRestart:input.autoRestart??existing?.autoRestart??false,restartCount:existing?.restartCount??0};this.state.workers=this.state.workers.filter(item=>item.id!==worker.id);this.state.workers.push(worker);this.persist();return this.snapshot()}
 private workerExecutable(project:Project,worker:WorkerProcessInfo){if(!SAFE_PROJECT_COMMANDS.has(worker.command))throw new Error('Deze worker gebruikt geen toegestaan programma.');let executable:string,args=validateProcessArguments([...worker.args]);const php=path.join(this.phpDirectory(project.phpVersion),'php.exe');if(worker.command==='php')executable=php;else if(worker.command==='composer'){executable=php;args=[path.join(this.dataDirectory,'composer.phar'),...args]}else if(worker.command==='npm'){const found=spawnSync('where.exe',['npm.cmd'],{encoding:'utf8',windowsHide:true});if(found.status!==0)throw new Error('npm is niet geïnstalleerd.');const npmDirectory=path.dirname(found.stdout.trim().split(/\r?\n/)[0]),node=path.join(npmDirectory,'node.exe'),cli=path.join(npmDirectory,'node_modules','npm','bin','npm-cli.js');if(!existsSync(node)||!existsSync(cli))throw new Error('npm is niet veilig uitvoerbaar: node.exe of npm-cli.js ontbreekt.');executable=node;args=[cli,...args]}else{const known=worker.command==='git'?'git.exe':'node.exe',found=spawnSync('where.exe',[known],{encoding:'utf8',windowsHide:true});if(found.status!==0)throw new Error(`${worker.command} is niet geïnstalleerd.`);executable=found.stdout.trim().split(/\r?\n/)[0]}if(!existsSync(executable))throw new Error(`${worker.command} is niet geïnstalleerd.`);return{executable,args}}
 async startWorker(id:string){const worker=this.state.workers.find(item=>item.id===id),project=worker&&this.state.projects.find(item=>item.id===worker.projectId);if(!worker||!project)throw new Error('Worker of project niet gevonden.');if(worker.status==='running')return this.snapshot();const operationId=this.beginOperation('worker',`Worker starten · ${worker.name}`,{projectId:project.id,targetId:worker.id,steps:['Opdracht controleren','Proces starten','Proces bewaken']}),launch=()=>{const{executable,args}=this.workerExecutable(project,worker),child=spawn(executable,args,{cwd:project.path,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],env:{...process.env,...this.publicEnvironment(project.profile?.env),...this.runtimeEnvironment(project.id),LOCALDECK_WORKER:'1'}});this.workerProcesses.set(worker.id,child);worker.status='starting';worker.startedAt=new Date().toISOString();worker.error=undefined;this.updateOperation(operationId,45,'Proces gestart; gezondheid controleren…',{index:1,status:'running',detail:`${worker.command} ${worker.args.join(' ')}`});const append=(value:unknown)=>{worker.logs.unshift(String(value).trim().slice(0,4000));worker.logs=worker.logs.slice(0,100);this.emit('change',this.snapshot())};child.stdout?.on('data',append);child.stderr?.on('data',append);child.once('spawn',()=>{worker.status='running';worker.pid=child.pid;worker.restartCount=0;this.updateOperation(operationId,88,'Worker draait.',{index:1,status:'ok',detail:`PID ${child.pid}`});this.updateOperation(operationId,96,'Procesbewaking actief.',{index:2,status:'ok',detail:worker.autoRestart?'Automatisch herstarten staat aan.':'Handmatig herstarten.'});this.completeOperation(operationId,`${worker.name} draait verborgen met PID ${child.pid}.`);this.persist()});child.once('error',error=>{worker.status='error';worker.error=error.message;this.completeOperation(operationId,error.message,'failed');this.persist()});child.on('exit',code=>{if(this.workerProcesses.get(worker.id)!==child)return;this.workerProcesses.delete(worker.id);delete worker.pid;worker.status=code===0?'stopped':'error';worker.stoppedAt=new Date().toISOString();worker.error=code&&code!==0?`Stopcode ${code}`:undefined;this.persist();this.emit('change',this.snapshot());if(code&&worker.autoRestart&&worker.restartCount<3){worker.restartCount++;setTimeout(()=>{if(worker.status==='error')try{launch()}catch(error){worker.error=error instanceof Error?error.message:String(error)}},1200)}})};this.updateOperation(operationId,20,'Workeropdracht controleren…',{index:0,status:'running',detail:'Uitvoerbaar bestand en losse argumenten, zonder shell.'});try{if(this.state.settings.simulationMode){this.updateOperation(operationId,32,'Opdrachtstructuur is veilig.',{index:0,status:'ok',detail:worker.command});worker.status='running';worker.pid=Math.floor(3000+Math.random()*20000);worker.startedAt=new Date().toISOString();this.updateOperation(operationId,90,'Gesimuleerde worker draait.',{index:1,status:'ok',detail:`PID ${worker.pid}`});this.updateOperation(operationId,96,'Procesbewaking actief.',{index:2,status:'ok',detail:'Simulatiemodus.'});this.completeOperation(operationId,`${worker.name} draait in simulatiemodus.`);this.persist();return this.snapshot()}this.workerExecutable(project,worker);this.updateOperation(operationId,32,'Opdracht is veilig uitvoerbaar.',{index:0,status:'ok',detail:worker.command});launch();return this.snapshot()}catch(error){const message=error instanceof Error?error.message:String(error);this.completeOperation(operationId,message,'failed');throw error}}
 stopWorker(id:string){const worker=this.state.workers.find(item=>item.id===id);if(!worker)throw new Error('Worker niet gevonden.');const child=this.workerProcesses.get(id);if(child){this.workerProcesses.delete(id);this.terminateProcess(child)}worker.status='stopped';delete worker.pid;worker.stoppedAt=new Date().toISOString();this.persist();this.log('warning','Workers',`${worker.name} is gestopt.`);return this.snapshot()}
 deleteWorker(id:string){const worker=this.state.workers.find(item=>item.id===id);if(worker?.status==='running')this.stopWorker(id);this.state.workers=this.state.workers.filter(item=>item.id!==id);this.persist();return this.snapshot()}
 saveReplayCapture(input:Omit<ReplayCapture,'id'|'createdAt'>){let url:string;try{url=new URL(input.url).toString()}catch{throw new Error('Gebruik een geldige replay-URL.')}const capture:ReplayCapture={...input,url,id:crypto.randomUUID(),createdAt:new Date().toISOString(),headers:Object.fromEntries(Object.entries(input.headers).filter(([key])=>!/authorization|cookie/i.test(key)))};this.state.replayCaptures.unshift(capture);this.state.replayCaptures=this.state.replayCaptures.slice(0,100);this.persist();return this.snapshot()}
 markReplayCapture(id:string,result:{status?:number;durationMs:number}){const capture=this.state.replayCaptures.find(item=>item.id===id);if(!capture)throw new Error('Replay-opname niet gevonden.');capture.status=result.status;capture.durationMs=result.durationMs;capture.lastReplayedAt=new Date().toISOString();this.persist();return this.snapshot()}
 deleteReplayCapture(id:string){this.state.replayCaptures=this.state.replayCaptures.filter(item=>item.id!==id);this.persist();return this.snapshot()}
 inspectComponentPack(file:string){const operationId=this.beginOperation('component-pack','Componentpack inspecteren',{steps:['Archiefstructuur lezen','Manifest valideren','Veiligheidsrapport opslaan']}),result=spawnSync('tar.exe',['-tf',file],{encoding:'utf8',windowsHide:true,timeout:20_000,maxBuffer:4*1024*1024});if(result.status!==0){this.completeOperation(operationId,(result.stderr||'Componentpack kon niet worden gelezen.').trim(),'failed');throw new Error(result.stderr||'Componentpack kon niet worden gelezen.')}const entries=result.stdout.split(/\r?\n/).filter(Boolean),unsafe=entries.filter(entry=>path.isAbsolute(entry)||entry.split(/[\\/]+/).includes('..')),checks:EngineeringCheck[]=[{id:'archive',label:'Archiefstructuur',status:unsafe.length?'error':'ok',detail:unsafe.length?`${unsafe.length} onveilige paden gevonden.`:`${entries.length} bestanden gecontroleerd zonder uitpakken.`},{id:'manifest',label:'Packmanifest',status:entries.some(entry=>/(^|\/)manifest\.json$/i.test(entry))?'ok':'error',detail:entries.some(entry=>/(^|\/)manifest\.json$/i.test(entry))?'manifest.json aanwezig.':'manifest.json ontbreekt.'},{id:'signature',label:'Installatiehandtekening',status:'warning',detail:'Definitieve Authenticodecontrole vindt plaats bij expliciete installatie.'}],outcome=this.reportStatus(checks),report=this.saveEngineeringReport({kind:'component-pack',title:`Componentpack · ${path.basename(file)}`,status:outcome.status,score:outcome.score,summary:'Pack is alleen-lezen geïnspecteerd; er is niets uitgepakt of geïnstalleerd.',checks,artifacts:[file],metrics:{entries:entries.length}});this.updateOperation(operationId,95,'Inspectie afgerond.',{index:0,status:checks[0].status,detail:checks[0].detail});this.updateOperation(operationId,97,'Manifest beoordeeld.',{index:1,status:checks[1].status,detail:checks[1].detail});this.updateOperation(operationId,99,'Veiligheidsrapport opgeslagen.',{index:2,status:outcome.status,detail:`Score ${report.score}/100.`});this.completeOperation(operationId,report.summary);return this.snapshot()}
 retryOperation(id:string){const operation=this.state.actionOperations.find(item=>item.id===id);if(!operation||!operation.canRetry||!operation.projectId)throw new Error('Deze actie kan niet automatisch opnieuw worden uitgevoerd.');if(operation.kind==='rehearsal')return this.runRehearsal(operation.projectId);if(operation.kind==='release-gate')return this.runReleaseGate(operation.projectId);if(operation.kind==='dependency-guard')return this.runDependencyGuard(operation.projectId);if(operation.kind==='drift')return Promise.resolve(this.runDriftDetector(operation.projectId));if(operation.kind==='migration')return this.runMigrationLab(operation.projectId);if(operation.kind==='sbom'){this.generateSbom(operation.projectId);return Promise.resolve(this.snapshot())}throw new Error('Voor dit actietype is opnieuw uitvoeren niet beschikbaar.')}

 setUpdate(update:Partial<UpdateState>){this.state.update={...this.state.update,...update,currentVersion:APP_VERSION,history:update.history?.length?update.history:this.state.update.history};this.persist();this.emit('change',this.snapshot());return this.snapshot()}
 dismissUpdate(){return this.setUpdate({showPopup:false})}
 updateSettings(patch:Partial<AppState['settings']>){if(patch.language!==undefined&&!['nl','en'].includes(patch.language))throw new Error('Kies Nederlands of Engels als interfacetaal.');if(patch.webControlPort!==undefined&&(!Number.isInteger(patch.webControlPort)||patch.webControlPort<1024||patch.webControlPort>65535))throw new Error('De webbeheerpoort moet tussen 1024 en 65535 liggen.');if(patch.smtpPort!==undefined&&(!Number.isInteger(patch.smtpPort)||patch.smtpPort<1||patch.smtpPort>65535))throw new Error('De SMTP-poort moet tussen 1 en 65535 liggen.');if(patch.mailMaxMessages!==undefined&&(!Number.isInteger(patch.mailMaxMessages)||patch.mailMaxMessages<50||patch.mailMaxMessages>100000))throw new Error('Bewaar tussen 50 en 100.000 e-mails.');if(patch.mailMaxAgeDays!==undefined&&(!Number.isInteger(patch.mailMaxAgeDays)||patch.mailMaxAgeDays<0||patch.mailMaxAgeDays>3650))throw new Error('De e-mailretentie moet tussen 0 en 3650 dagen liggen.');if(patch.localDomainSuffix!==undefined&&!['local','localhost','test'].includes(patch.localDomainSuffix))throw new Error('Kies .local, .localhost of .test als lokaal domein.');if(patch.idleStopMinutes!==undefined&&(!Number.isInteger(patch.idleStopMinutes)||patch.idleStopMinutes<0||patch.idleStopMinutes>1440))throw new Error('De inactiviteitsduur moet tussen 0 en 1440 minuten liggen.');if(patch.defaultPhpVersion!==undefined){if(this.phpTrials.size)throw Error('Rond eerst de PHP-proef af.');if(patch.defaultPhpVersion.split('.').length!==2)throw Error('Gebruik een geïmporteerde PHP-versie per website.');if(!this.state.phpVersions.some(item=>item.version===patch.defaultPhpVersion))throw new Error('Deze PHP-versie wordt niet ondersteund.');if(this.state.services.find(item=>item.id==='php')?.status==='running')throw new Error('Stop PHP eerst voordat je de standaardversie wijzigt.');if(!this.state.settings.simulationMode&&!existsSync(path.join(this.phpDirectory(patch.defaultPhpVersion),'php-cgi.exe')))throw new Error(`PHP ${patch.defaultPhpVersion} is nog niet geïnstalleerd.`)}if(patch.updateChannel!==undefined&&patch.updateFeedUrl===undefined&&[OFFICIAL_STABLE_UPDATE_FEED,OFFICIAL_BETA_UPDATE_FEED].includes(this.state.settings.updateFeedUrl))patch={...patch,updateFeedUrl:patch.updateChannel==='beta'?OFFICIAL_BETA_UPDATE_FEED:OFFICIAL_STABLE_UPDATE_FEED};this.state.settings={...this.state.settings,...patch,dataDirectory:this.dataDirectory,projectsDirectory:this.projectsDirectory,folderMode:this.folderMode};this.state.phpVersions.forEach(v=>v.active=v.version===this.state.settings.defaultPhpVersion);const phpService=this.state.services.find(service=>service.id==='php');if(phpService)phpService.version=this.state.settings.defaultPhpVersion;if(patch.defaultPhpVersion){for(const p of this.state.projects)if(p.phpFollow){p.phpVersion=patch.defaultPhpVersion;if(p.phpConfig)p.phpConfig.version=p.phpVersion}this.refreshPhpExtensions();this.refreshComponents();this.writeVhosts()}if(patch.language)this.writeLandingMetadata();this.assessReleaseReadiness();this.persist();this.log('info','Instellingen','Instellingen opgeslagen.');return this.snapshot()}
 clearLogs(){this.state.logs=[];this.log('info','Systeem','Logboek gewist.');return this.snapshot()}
}
