import {PhpManager} from './php-manager.js';
import {RuntimeStateError} from './runtime-state.js';
import {installExtraPhp} from './php-packages.js';
import {CronManager} from './cron-manager.js';
import {technicalSiteUrl} from './site-address.js';
import {registerData230,finishData230} from './data230.js';
import {registerHosting230,checkHostingIdle} from './hosting230.js';
import {localDomain} from './check230.js';
import {checkLocalZip,smartAction,stopPreviews} from './smart230.js';
import {transfer240} from './transfer240.js';
import {connectPreference,connectRequest} from './connect';
import {windowBounds} from './window-bounds';
import{app,BrowserWindow,clipboard,dialog,ipcMain,safeStorage,shell,Tray,Menu,nativeImage,net,screen}from'electron';
import path from'node:path';
import{spawn}from'node:child_process';
import{randomUUID}from'node:crypto';
import{copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync}from'node:fs';
import {inspectInstallation,type Scan} from './trust-scan.js';
import type{Server}from'node:http';
import type{Socket as DgramSocket}from'node:dgram';
import{startLocalDns}from'./dns.js';
import{RuntimeManager,phpMyAdminUrl}from'./runtime.js';
import {checkPublishedVersion, downloadsPage} from './manual-check.js';
import{getWebControlToken,startWebControl}from'./web-control.js';
import{runCli,runMcpServer}from'./mcp.js';
import{startLanShare}from'./share.js';
import type{EngineeringCheck,ProjectProfile,RuntimeMode,ServiceId}from'./types.js';
import QRCode from'qrcode';
import {projectLab} from './project-lab.js';
import {workbench, stopWorkbench} from './workbench.js';
import {stopServer} from './workbench-servers.js';
import {capsules} from './capsules.js';
import {projectDomainConfigured as routeConfigured} from './alias-route.js';
import {syncSiteHosts,ensureSiteDns,readSiteHostsSnapshot,restoreSiteHostsSnapshot} from './site-hosts.js';
import {activateRoutes,routeTargets,checkRoutes} from './apache-routes.js';
import {ensureSiteLeaves,siteLeafReady} from './site-leaf.js';
import {requiresHostsEntry,validProjectDomain} from './project-domain.js';
import {newProjectFolder} from './project-folder.js';
import {trash} from './trash.js';
import {registerRename,waitForRename} from './rename-ipc.js';
import {appTarget,applicationInput,installApplication,applicationAdmin,usesDatabase,newTarget} from './applications.js';
import {routed,phpFor} from './catalog-options.js';
import {cachedPreview} from './application-archives.js';
import {catalogView,verifySelection,catalogAnnouncements,includedIds,applicationVersion} from './catalog-store.js';
import {catalogSyncAllowed,fetchChannel,useChannel,channelFailed} from './catalog-channel.js';
import {assertCatalogConsent,cacheApplication,handleApplicationTask,importArchive,type CatalogTask} from './catalog-tasks.js';
import {startProjectCompanions,stopProjectCompanions} from './project-companions.js';
import {nextcloudAvailable,openNextcloud,checkNextcloudRemoval,removeNextcloud} from './application-nextcloud.js';
import {prepareApplicationPhp} from './application-php.js';
import type {ApplicationRequest,ApplicationPhase} from './types.js';
let installingApp:Promise<unknown>|undefined;
import {hub20} from './hub20.js';
import {approvedRemovalName,WebsiteMonitor,siteFolderStatus} from './website-monitor.js';
import type {WebsiteRemoval} from './types.js';
import {overview} from './overview.js';
import {webStarter} from './starter240.js';
import {drainPreviews} from './preview-sessions.js';
import {delivery} from './delivery.js';
import {maintenance, inspectFolder} from './maintenance.js';
import releaseInfo from './release-info.json';

let win:BrowserWindow|null=null;
import {shutdownMessage} from './shutdown-language.js';
let runtime:RuntimeManager;
let phpManager:PhpManager,cron:CronManager;
function nativeText(nl:string,en:string){return runtime.interfaceLanguage==='en'?en:nl}
let tray:Tray|null=null;
let pinnedProjects=new Set<string>();
let webServer:Server|null=null;
let dnsServer:DgramSocket|null=null;
const lanShares=new Map<string,{server:Server;timer:ReturnType<typeof setTimeout>}>();
let quitting=false;
let rendered=false;
let refreshRoutesOnOpen=false;

const packagedPath=(...parts:string[])=>app.isPackaged?path.join(process.resourcesPath,...parts):path.join(__dirname,'..',...parts);
const installerScript=(name:string)=>app.isPackaged?packagedPath('installer',name):packagedPath('scripts',name);
const bundledPackagesPath=()=>app.isPackaged?packagedPath('installer','packages'):packagedPath('runtime-packages');
const executableDirectory=app.isPackaged?path.dirname(process.execPath):path.join(__dirname,'..');
const folderModeRoot=app.isPackaged&&existsSync(path.join(executableDirectory,'localdeck-folder.json'))?executableDirectory:undefined;
if(folderModeRoot){const profile=path.join(folderModeRoot,'data');mkdirSync(profile,{recursive:true});app.setPath('userData',profile)}
const headlessInvocation=process.argv.some(argument=>argument==='--localdeck-control-service'||argument==='--localdeck-dns-service'||argument==='--localdeck-mcp'||argument.startsWith('--localdeck-cli='));
const LOCALDECK_WEBSITE_URL='https://localdeck.nl/';
const associationChange=app.isPackaged&&process.platform==='win32'?connectPreference(process.argv.slice(1)):undefined;
const primaryInstance=associationChange!==undefined||headlessInvocation||app.requestSingleInstanceLock();
const requestedRuntimeDirectory=process.argv.find(argument=>argument.startsWith('--localdeck-runtime-dir='))?.slice('--localdeck-runtime-dir='.length);
const runtimeDirectory=()=>folderModeRoot?path.join(folderModeRoot,'runtime'):requestedRuntimeDirectory?path.resolve(requestedRuntimeDirectory):path.join(app.getPath('userData'),'runtime');
const projectsDirectory=()=>folderModeRoot?path.join(folderModeRoot,'websites'):path.join(runtimeDirectory(),'www');
const runtimeOptions=()=>({allowSimulation:!app.isPackaged,bundledPackagesDirectory:bundledPackagesPath(),projectsDirectory:projectsDirectory(),webRootDirectory:projectsDirectory(),folderMode:Boolean(folderModeRoot),secretCodec:{available:()=>safeStorage.isEncryptionAvailable(),encrypt:(value:string)=>safeStorage.encryptString(value).toString('base64'),decrypt:(value:string)=>safeStorage.decryptString(Buffer.from(value,'base64')),name:'windows-dpapi' as const}});

function prepareFolderWorkspace(){if(!folderModeRoot)return;const websites=projectsDirectory(),startpage=packagedPath('installer','startpage');mkdirSync(websites,{recursive:true});for(const name of['index.html','style.css','favicon.svg']){const source=path.join(startpage,name),destination=path.join(websites,name);if(existsSync(source)&&!existsSync(destination))copyFileSync(source,destination)}}

function runPowerShell(script:string,args:string[]=[],systemPolicy=false){
 return new Promise<string>((resolve,reject)=>{
  const routing=['configure-hosts.ps1','rename-domain.ps1'].includes(path.basename(script).toLowerCase());
  const programs=process.env.ProgramFiles||'C:\\Program Files';
  const pwsh=routing&&[path.join(programs,'PowerShell','7'),...(process.env.PATH||'').split(';')]
    .filter(dir=>path.isAbsolute(dir)&&path.resolve(dir).toLowerCase().startsWith(programs.toLowerCase()+'\\'))
    .map(dir=>path.join(dir,'pwsh.exe')).find(file=>existsSync(file));
  const child=spawn(pwsh||'powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-WindowStyle','Hidden',...(systemPolicy||routing?[]:['-ExecutionPolicy','Bypass']),'-File',script,...args],{windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']});
  let output='',error='';child.stdout.on('data',data=>output+=String(data));child.stderr.on('data',data=>error+=String(data));
  child.on('error',reject);child.on('close',code=>{
   if(code===0)return resolve(output.trim());
   const detail=error.trim()||output.trim()||`Windows-opdracht stopte met code ${code}.`;
   if(routing&&/PSSecurityException|running scripts is disabled|UnauthorizedAccess|Execution_Policies/i.test(detail))
    return reject(Error(nativeText('Windows staat de domeinwijziging niet toe. Controleer of PowerShell 7 beschikbaar is of laat de lokale naam door de beheerder koppelen aan 127.0.0.1. Je website is bewaard.','Windows did not allow the domain change. Check whether PowerShell 7 is available or ask your administrator to map the local name to 127.0.0.1. Your website is saved.')));
   reject(new Error(detail));
  });
 });
}

async function serviceCommand(action:'Install'|'Uninstall'|'Start'|'Stop'|'StartAll'|'StopAll'|'Toggle'|'Refresh',service:ServiceId|'all'|'control'|'dns'='all'){
 const args=['-RuntimeDir',runtime.snapshot().settings.dataDirectory,'-Action',action,'-Service',service];
 if(['Install','Uninstall','Refresh'].includes(action))args.push('-AppExe',process.execPath);
 await runPowerShell(installerScript('manage-services.ps1'),args);
 return runtime.refreshServiceStates();
}

async function setService(id:ServiceId,start:boolean):Promise<void>{
 const before=runtime.snapshot(),service=before.services.find(item=>item.id===id);
 if(!service)throw new Error('Service niet gevonden.');
 if((service.status==='running')===start)return;
 const related=start?runtime.requiredServices(id):runtime.dependentServices(id);
 for(const other of related)await setService(other,start);
 const latest=runtime.snapshot();
 if((latest.services.find(item=>item.id===id)?.status==='running')===start)return;
 if(latest.settings.runtimeMode==='windows-service'&&!latest.settings.simulationMode){
  await serviceCommand(start?'Start':'Stop',id);
  runtime.setServiceIntent(id,start);
 }else await runtime.toggleService(id);
}
async function toggleService(id:ServiceId,start?:boolean){
 const service=runtime.snapshot().services.find(item=>item.id===id);
 if(!service)throw new Error('Service niet gevonden.');
 const target=start??(service.pending?service.pending==='start':service.status!=='running');
 return runtime.commands.run(id,target,()=>setService(id,target));
}

async function toggleAll(start:boolean){
 return runtime.commands.run('all',start,async()=>{
  if(runtime.snapshot().settings.runtimeMode==='windows-service'&&!runtime.snapshot().settings.simulationMode){
   await serviceCommand(start?'StartAll':'StopAll','all');runtime.setAllServiceIntent(start);
  }else await runtime.toggleAll(start);
 });
}

async function applyStartProfile(id:string){const profile=runtime.snapshot().startProfiles.find(item=>item.id===id);if(!profile)throw new Error('Startprofiel niet gevonden.');const desired=new Set(runtime.expandServiceSelection(profile.services)),stopOrder=(['mail','redis','phpmyadmin','apache','php','mysql']as ServiceId[]),startOrder=(['mysql','php','apache','phpmyadmin','redis','mail']as ServiceId[]);for(const serviceId of stopOrder){const service=runtime.snapshot().services.find(item=>item.id===serviceId);if(service?.status==='running'&&!desired.has(serviceId))await toggleService(serviceId)}for(const serviceId of startOrder){const service=runtime.snapshot().services.find(item=>item.id===serviceId);if(desired.has(serviceId)&&service?.status!=='running')await toggleService(serviceId)}runtime.activateStartProfile(id);return runtime.refreshServiceStates()}

async function rollbackSafeChange(id:string){const change=runtime.getSafeChange(id);if(!change)throw new Error('Veilige wijziging niet gevonden.');if(change.status!=='applied'&&change.status!=='failed')throw new Error('Alleen een toegepaste of mislukte wijziging kan worden teruggedraaid.');if(change.kind==='service-port'){const port=Number(change.before.port);if(!Number.isInteger(port))throw new Error('De vorige poort ontbreekt in het herstelrecord.');await changeServicePort(change.targetId as ServiceId,port,false)}else if(change.kind==='project-profile'){const profile=change.before.profile;if(!profile||typeof profile!=='object')throw new Error('Het vorige projectprofiel ontbreekt in het herstelrecord.');await changeProjectProfile(change.targetId,profile as Partial<ProjectProfile>,false)}else throw new Error('Automatische rollback voor dit wijzigingstype is niet beschikbaar.');runtime.markSafeChangeRolledBack(id);return runtime.snapshot()}
async function changeProjectProfile(projectId:string,patch:Partial<ProjectProfile>,track=true){const before=runtime.snapshot().projects.find(item=>item.id===projectId);if(!before)throw new Error('Project niet gevonden.');const safe=track?runtime.beginSafeChange('project-profile',projectId,`Projectprofiel · ${before.name}`,{profile:before.profile??{}},{profile:{...before.profile,...patch}}):undefined;try{if(safe){runtime.updateOperation(safe.operationId,24,'Huidig projectprofiel vastgelegd.',{index:0,status:'ok',detail:'Capsule, PHP, poorten en omgevingsprofiel.'});runtime.updateOperation(safe.operationId,40,'Nieuwe profielwaarden valideren…',{index:1,status:'running',detail:'Poorten, runtime en projectisolatie.'})}runtime.updateProjectProfile(projectId,patch);if(safe){runtime.updateOperation(safe.operationId,58,'Profielvalidatie geslaagd.',{index:1,status:'ok',detail:'Nieuwe waarden zijn geldig.'});runtime.updateOperation(safe.operationId,76,'Project Capsule en vhost bijgewerkt.',{index:2,status:'ok',detail:'Wijziging is atomisch opgeslagen.'})}runtime.runProjectDoctor(projectId);const health=runtime.snapshot().projectHealth.find(item=>item.projectId===projectId),healthy=health?.status!=='error';if(!healthy){runtime.updateProjectProfile(projectId,before.profile??{});if(safe)runtime.finishSafeChange(safe.id,false,'Projectgezondheid faalde; het vorige profiel is hersteld.');throw new Error('Projectgezondheid faalde; het vorige profiel is hersteld.')}if(safe){runtime.updateOperation(safe.operationId,94,'Projectgezondheid gecontroleerd.',{index:3,status:health?.status??'warning',detail:health?`${health.score}/100 · ${health.status}`:'Controle niet beschikbaar.'});runtime.finishSafeChange(safe.id,true,`${before.name} is veilig bijgewerkt.`)}return runtime.snapshot()}catch(error){if(safe&&runtime.getSafeChange(safe.id)?.status==='checking')runtime.finishSafeChange(safe.id,false,error instanceof Error?error.message:String(error));throw error}}

async function changeServicePort(id:ServiceId,port:number,track=true){
 runtime.invalidatePortInspection();const before=runtime.snapshot(),service=before.services.find(item=>item.id===id);if(!service)throw new Error('Service niet gevonden.');
 if(port===service.port){await runtime.inspectPort(id);await runtime.runDiagnostics();return runtime.snapshot()}
 await runtime.validateServicePort(id,port);
 const safe=track?runtime.beginSafeChange('service-port',id,`${service.name}-poort ${service.port} → ${port}`,{port:service.port,status:service.status},{port}):undefined;
 if(safe)runtime.updateOperation(safe.operationId,18,'Momentopname van poort en servicestatus vastgelegd.',{index:0,status:'ok',detail:`Poort ${service.port}; status ${service.status}.`});
 const current=await runtime.inspectPort(id),simulation=before.settings.simulationMode,windowsService=before.settings.runtimeMode==='windows-service'&&!simulation,wasRunning=current.status==='localdeck'||simulation&&service.status==='running',stopped:ServiceId[]=[];
 if(safe)runtime.updateOperation(safe.operationId,34,'Nieuwe poort en eigenaar gecontroleerd.',{index:1,status:'ok',detail:`Poort ${port} is beschikbaar en niet gereserveerd.`});
 const stop=async(serviceId:ServiceId)=>{if(windowsService)await serviceCommand('Stop',serviceId);else await runtime.toggleService(serviceId);stopped.push(serviceId)};
 const start=async(serviceId:ServiceId)=>{if(windowsService)await serviceCommand('Start',serviceId);else await runtime.toggleService(serviceId)};
 if(id==='php'||id==='phpmyadmin'){const apache=before.services.find(item=>item.id==='apache'),apachePort=await runtime.inspectPort('apache');if(apachePort.status==='localdeck'||simulation&&apache?.status==='running')await stop('apache')}
 if(wasRunning)await stop(id);
 let changed=false;
  try{
   if(safe)runtime.updateOperation(safe.operationId,52,'Wijziging atomisch toepassen…',{index:2,status:'running',detail:wasRunning?'Service is tijdelijk gestopt.':'Service stond al stil.'});runtime.updateServicePort(id,port,current.status==='occupied');changed=true;
   if(windowsService)await serviceCommand('Refresh',id);
   if(wasRunning)await start(id);
   if(stopped.includes('apache'))await start('apache');
   if(safe)runtime.updateOperation(safe.operationId,76,'Configuratie toegepast en eerdere status hersteld.',{index:2,status:'ok',detail:`${service.name} gebruikt poort ${port}.`});
  }catch(error){
   if(changed)try{const changedService=runtime.snapshot().services.find(item=>item.id===id);if(changedService?.status==='running')await stop(id);runtime.updateServicePort(id,service.port,true);if(windowsService)await serviceCommand('Refresh',id)}catch{}
   for(const serviceId of [...new Set(stopped)].reverse())try{const state=runtime.snapshot().services.find(item=>item.id===serviceId);if(state?.status!=='running')await start(serviceId)}catch{}
   if(safe)runtime.finishSafeChange(safe.id,false,`Wijziging mislukt en poort ${service.port} is hersteld. ${error instanceof Error?error.message:String(error)}`);
   throw error;
  }
 const health=await runtime.inspectPort(id);await runtime.runDiagnostics();const healthy=!wasRunning||health.status==='localdeck'||simulation;if(!healthy){const apacheWasRunning=id==='php'&&before.services.find(item=>item.id==='apache')?.status==='running';try{const currentService=runtime.snapshot().services.find(item=>item.id===id);if(currentService?.status==='running')await toggleService(id);runtime.updateServicePort(id,service.port,true);if(windowsService)await serviceCommand('Refresh',id);if(wasRunning)await toggleService(id);if(apacheWasRunning&&runtime.snapshot().services.find(item=>item.id==='apache')?.status!=='running')await toggleService('apache')}catch{}if(safe)runtime.finishSafeChange(safe.id,false,`${service.name} reageerde niet gezond; poort ${service.port} is hersteld.`);throw new Error(`${service.name} reageerde niet gezond op poort ${port}; de vorige poort is hersteld.`)}if(safe){runtime.updateOperation(safe.operationId,94,'Gezondheidscontrole geslaagd.',{index:3,status:'ok',detail:wasRunning?`${service.name} is opnieuw bereikbaar.`:'Configuratie is geldig; service blijft gestopt.'});runtime.finishSafeChange(safe.id,true,`${service.name} gebruikt veilig poort ${port}.`)}return runtime.snapshot();
}

async function ensureService(id:ServiceId){runtime.noteWorkspaceActivity();const service=runtime.snapshot().services.find(item=>item.id===id);if(!service)throw new Error('Service niet gevonden.');if(service.status!=='running')await toggleService(id,true)}
function projectUrl(project:ReturnType<RuntimeManager['snapshot']>['projects'][number],developer=false){
 const state=runtime.snapshot();
 const current=state.projects.find(p=>p.id===project.id);
 if(!current)throw Error('Project niet gevonden.');
 const route=technicalSiteUrl(current,state.services.find(s=>s.id==='apache')?.port,runtime.sharedHttpsPort);
 return developer?route+'__localdeck':current.siteUrl||route;
}
function projectDomainConfigured(domain:string){return routeConfigured(domain,runtime.snapshot().settings.dnsMode)}
function localHttpsEnabled(){return runtime.localHttpsConfigured}
function projectCertificateConfigured(id:string,domain:string,root:string){
 return siteLeafReady(root,id,domain);
}
type RoutingState=ReturnType<RuntimeManager['snapshot']>;
const syncHostNames=(state:RoutingState)=>syncSiteHosts(state,()=>runPowerShell(installerScript('configure-hosts.ps1'),['-RuntimeDir',state.settings.dataDirectory,'-HostsOnly']));
let pendingRoutes:Promise<void>=Promise.resolve();
function configureProjectRouting(force=false,trustLocalHttps=false){
 const task=pendingRoutes.then(()=>refreshProjectRouting(force,trustLocalHttps));
 pendingRoutes=task.then(()=>{},()=>{});
 return task;
}
async function refreshProjectRouting(force:boolean,trustLocalHttps:boolean){
 const before=runtime.snapshot();
 if(before.settings.simulationMode)return runtime.refreshProjectConfiguration();
 const root=before.settings.dataDirectory,https=localHttpsEnabled();
 const needsHosts=before.projects.some(p=>!routeConfigured(p.domain,before.settings.dnsMode));
 const needsLeaves=https&&before.projects.some(p=>p.secure&&!projectCertificateConfigured(p.id,p.domain,root));
 if(!force&&!needsHosts&&!needsLeaves&&!refreshRoutesOnOpen&&!runtime.apacheRoutes.dirty){
  await ensureSiteDns(before);
  return before;
 }
 const running=before.services.some(s=>s.id==='apache'&&s.status==='running');
 const installed=before.installation.status==='installed';
 const reload=async()=>{
  if(before.settings.runtimeMode==='windows-service')await serviceCommand('Refresh','apache');
  else await runtime.reloadApacheRoutes();
 };
 refreshRoutesOnOpen=true;
 let hosts:ReturnType<typeof readSiteHostsSnapshot>;
 await activateRoutes(runtime.apacheRoutes,{
  prepare:async()=>{
   if(trustLocalHttps){
    hosts=readSiteHostsSnapshot(before);
    await runPowerShell(installerScript('configure-hosts.ps1'),['-RuntimeDir',root,...(force?['-ForceCertificates']:[]),...(trustLocalHttps?['-TrustLocalHttps']:[])]);
   }else if(needsLeaves)await ensureSiteLeaves(root,before.projects,force);
   runtime.refreshProjectConfiguration();
  },
  validate:async()=>{if(installed)await runtime.checkApacheRoutes()},
  register:async()=>{
   if(!trustLocalHttps&&(force||needsHosts)){
    hosts=readSiteHostsSnapshot(before);
    await syncHostNames(before);
   }else await ensureSiteDns(before);
  },
  undo:()=>restoreSiteHostsSnapshot(hosts),
  reload:running?reload:undefined,
  verify:async()=>{
   const state=runtime.snapshot();
   await checkRoutes(routeTargets(state,runtime.sharedHttpsPort));
   await ensureSiteDns(state);
  }
 });
 refreshRoutesOnOpen=false;
 return runtime.snapshot();
}
async function ensureProjectDomain(domain:string){
 const state=runtime.snapshot(),project=state.projects.find(item=>item.domain===domain);
 if(!project)return state;
 if(!runtime.apacheRoutes.dirty&&!refreshRoutesOnOpen&&projectDomainConfigured(domain)&&(!project.secure||!localHttpsEnabled()||projectCertificateConfigured(project.id,domain,state.settings.dataDirectory))){
  await ensureSiteDns(state,project.id);
  return state;
 }
 return configureProjectRouting();
}

function assertLocalUrl(value:string){let parsed:URL;try{parsed=new URL(value)}catch{throw new Error('Gebruik een geldige lokale URL.')}const host=parsed.hostname.toLowerCase(),allowed=host==='localhost'||host==='127.0.0.1'||host==='::1'||host.endsWith('.localhost')||host.endsWith('.test')||runtime.snapshot().projects.some(project=>project.domain.toLowerCase()===host);if(!allowed||!['http:','https:'].includes(parsed.protocol))throw new Error('LocalDeck verstuurt API- en replayverzoeken alleen naar lokale http(s)-adressen.');return parsed}
async function runPerformanceBaseline(projectId:string){const project=runtime.snapshot().projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const operationId=runtime.beginOperation('performance',`Performancebaseline · ${project.name}`,{projectId,steps:['Services gereedmaken','Vijf requests meten','Baseline vergelijken','Rapport opslaan']});try{runtime.updateOperation(operationId,15,'Apache en PHP gereedmaken…',{index:0,status:'running',detail:'Lokale services worden volgens hun afhankelijkheden gestart.'});await ensureService('php');await ensureService('apache');await ensureProjectDomain(project.domain);runtime.updateOperation(operationId,28,'Services zijn gereed.',{index:0,status:'ok',detail:projectUrl(project)});const url=projectUrl(project),samples:number[]=[],sizes:number[]=[],statuses:number[]=[];runtime.updateOperation(operationId,36,'Vijf lokale requests meten…',{index:1,status:'running',detail:'Warm-up plus vijf tijdmetingen.'});await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(12_000)}).catch(()=>undefined);for(let index=0;index<5;index++){const started=performance.now(),response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(12_000)}),bytes=Buffer.from(await response.arrayBuffer()).length;samples.push(Math.round(performance.now()-started));sizes.push(bytes);statuses.push(response.status);runtime.updateOperation(operationId,40+(index+1)*8,`Meting ${index+1}/5: ${samples.at(-1)} ms.`,{index:1,status:'running',detail:`HTTP ${response.status} · ${bytes} bytes`})}runtime.updateOperation(operationId,82,'Metingen afgerond.',{index:1,status:statuses.every(status=>status<400)?'ok':'error',detail:samples.map(value=>`${value} ms`).join(' · ')});const avg=Math.round(samples.reduce((sum,value)=>sum+value,0)/samples.length),p95=[...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*.95)-1],bytes=Math.round(sizes.reduce((sum,value)=>sum+value,0)/sizes.length),previous=runtime.snapshot().engineeringReports.find(item=>item.kind==='performance'&&item.projectId===projectId),previousAvg=Number(previous?.metrics?.averageMs||0),delta=previousAvg?Math.round(((avg-previousAvg)/previousAvg)*100):0,checks:EngineeringCheck[]=[{id:'http',label:'HTTP-status',status:statuses.every(status=>status<400)?'ok':'error',detail:statuses.join(', ')},{id:'response-time',label:'Gemiddelde responstijd',status:avg<=500?'ok':avg<=1500?'warning':'error',detail:`${avg} ms gemiddeld · p95 ${p95} ms.`},{id:'regression',label:'Regressiecontrole',status:previousAvg&&delta>25?'error':previousAvg&&delta>10?'warning':'ok',detail:previousAvg?`${delta>=0?'+':''}${delta}% ten opzichte van ${previousAvg} ms.`:'Eerste baseline; toekomstige metingen worden hiermee vergeleken.'}];runtime.updateOperation(operationId,90,'Met vorige baseline vergelijken…',{index:2,status:checks[2].status,detail:checks[2].detail});return runtime.recordExternalReport('performance',{projectId,title:`Performance · ${project.name}`,summary:`${avg} ms gemiddeld, p95 ${p95} ms en ${bytes} bytes.`,checks,metrics:{averageMs:avg,p95Ms:p95,bytes,deltaPercent:delta,samples:samples.join(',')}},operationId)}catch(error){const message=error instanceof Error?error.message:String(error);runtime.completeOperation(operationId,message,'failed');throw error}}
async function runBrowserMatrix(projectId:string){const project=runtime.snapshot().projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const operationId=runtime.beginOperation('browser-matrix',`Browsermatrix · ${project.name}`,{projectId,steps:['Services gereedmaken','Desktop renderen','Tablet renderen','Mobiel renderen','Rapport opslaan']}),profiles=[{id:'desktop',label:'Chromium desktop',width:1440,height:1000},{id:'tablet',label:'Chromium tablet',width:820,height:1180},{id:'mobile',label:'Chromium mobiel',width:390,height:844}],checks:EngineeringCheck[]=[],artifacts:string[]=[];try{await ensureService('php');await ensureService('apache');await ensureProjectDomain(project.domain);runtime.updateOperation(operationId,18,'Services en domein zijn gereed.',{index:0,status:'ok',detail:projectUrl(project)});const directory=path.join(runtime.snapshot().settings.dataDirectory,'reports','browser-matrix');mkdirSync(directory,{recursive:true});for(let index=0;index<profiles.length;index++){const profile=profiles[index],preview=new BrowserWindow({show:false,width:profile.width,height:profile.height,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}}),started=Date.now();try{await preview.loadURL(projectUrl(project));await new Promise(resolve=>setTimeout(resolve,700));const destination=path.join(directory,`${project.id}-${profile.id}-${Date.now()}.png`);writeFileSync(destination,(await preview.webContents.capturePage()).toPNG());const consoleErrors=await preview.webContents.executeJavaScript(`performance.getEntriesByType('resource').filter(entry=>entry.responseStatus>=400).length`).catch(()=>0);artifacts.push(destination);checks.push({id:profile.id,label:profile.label,status:consoleErrors?'warning':'ok',detail:`${profile.width}×${profile.height} in ${Date.now()-started} ms · ${consoleErrors} mislukte resources.`,durationMs:Date.now()-started});runtime.updateOperation(operationId,28+(index+1)*18,`${profile.label} gecontroleerd.`,{index:index+1,status:consoleErrors?'warning':'ok',detail:checks.at(-1)!.detail})}catch(error){checks.push({id:profile.id,label:profile.label,status:'error',detail:error instanceof Error?error.message:String(error),durationMs:Date.now()-started});runtime.updateOperation(operationId,28+(index+1)*18,`${profile.label} mislukt.`,{index:index+1,status:'error',detail:checks.at(-1)!.detail})}finally{preview.destroy()}}runtime.updateOperation(operationId,94,'Browserrapport opslaan…',{index:4,status:checks.some(item=>item.status==='error')?'error':'ok',detail:`${artifacts.length}/${profiles.length} screenshots.`});return runtime.recordExternalReport('browser-matrix',{projectId,title:`Browsermatrix · ${project.name}`,summary:`${artifacts.length}/${profiles.length} Chromium-viewports gerenderd.`,checks,artifacts,metrics:{viewports:profiles.length,screenshots:artifacts.length}},operationId)}catch(error){const message=error instanceof Error?error.message:String(error);runtime.completeOperation(operationId,message,'failed');throw error}}
async function runMailQuality(){const operationId=runtime.beginOperation('mail-quality','Mail Quality Lab',{steps:['Mailpit gereedmaken','Laatste bericht lezen','Inhoud beoordelen','Rapport opslaan']});try{await ensureService('mail');runtime.updateOperation(operationId,24,'Mailpit is bereikbaar.',{index:0,status:'ok',detail:'Alleen de lokale inbox wordt gelezen.'});const port=runtime.snapshot().services.find(item=>item.id==='mail')?.port??8025,response=await fetch(`http://127.0.0.1:${port}/api/v1/messages?limit=1`,{signal:AbortSignal.timeout(8000)});if(!response.ok)throw new Error(`Mailpit API antwoordt met HTTP ${response.status}.`);const payload=await response.json()as{messages?:Array<{Subject?:string;Snippet?:string;From?:{Address?:string};To?:Array<{Address?:string}>;Attachments?:number}>},message=payload.messages?.[0],checks:EngineeringCheck[]=[];runtime.updateOperation(operationId,48,'Laatste bericht gelezen.',{index:1,status:message?'ok':'warning',detail:message?.Subject||'Inbox is leeg.'});if(message){const subject=String(message.Subject||''),snippet=String(message.Snippet||''),from=String(message.From?.Address||''),to=message.To?.map(item=>item.Address).filter(Boolean)??[];checks.push({id:'subject',label:'Onderwerp',status:subject.trim().length>=4?'ok':'warning',detail:subject||'Onderwerp ontbreekt.'},{id:'sender',label:'Afzender',status:/^[^@\s]+@[^@\s]+$/.test(from)?'ok':'warning',detail:from||'Afzender ontbreekt.'},{id:'recipient',label:'Ontvangers',status:to.length?'ok':'error',detail:to.length?to.join(', '):'Geen ontvanger.'},{id:'content',label:'Berichtinhoud',status:snippet.trim().length>=20?'ok':'warning',detail:`Preview bevat ${snippet.length} tekens.`},{id:'attachments',label:'Bijlagen',status:'ok',detail:`${message.Attachments||0} bijlagen.`})}else checks.push({id:'inbox',label:'Testbericht',status:'warning',detail:'Stuur eerst een testmail om inhoud en adressen te analyseren.'});runtime.updateOperation(operationId,80,'Inhoud en adressen beoordeeld.',{index:2,status:checks.some(item=>item.status==='error')?'error':checks.some(item=>item.status==='warning')?'warning':'ok',detail:`${checks.filter(item=>item.status==='ok').length}/${checks.length} controles geslaagd.`});runtime.updateOperation(operationId,95,'Mailrapport opslaan…',{index:3,status:'ok',detail:'Geen berichtinhoud buiten deze computer verzonden.'});return runtime.recordExternalReport('mail-quality',{title:'Mail Quality Lab',summary:message?`${checks.filter(item=>item.status==='ok').length}/${checks.length} kwaliteitscontroles geslaagd.`:'Inbox is leeg; stuur een testbericht.',checks,metrics:{messages:message?1:0}},operationId)}catch(error){const message=error instanceof Error?error.message:String(error);runtime.completeOperation(operationId,message,'failed');throw error}}
async function runApiRequest(workspaceId:string,endpointId:string,body:string){const workspace=runtime.snapshot().apiWorkspaces.find(item=>item.id===workspaceId),endpoint=workspace?.endpoints.find(item=>item.id===endpointId);if(!workspace||!endpoint)throw new Error('API-endpoint niet gevonden.');const url=new URL(endpoint.path.replace(/\{[^}]+\}/g,'1'),`${workspace.baseUrl.replace(/\/$/,'')}/`).toString();assertLocalUrl(url);const operationId=runtime.beginOperation('api',`${endpoint.method} ${endpoint.path}`,{projectId:workspace.projectId,targetId:endpoint.id,canRetry:false,steps:['Lokale URL controleren','Request uitvoeren','Respons vastleggen']}),started=performance.now();try{runtime.updateOperation(operationId,28,'Lokale bestemming gecontroleerd.',{index:0,status:'ok',detail:url});const requestBody=['GET','HEAD'].includes(endpoint.method)?undefined:body||endpoint.requestBody||undefined,response=await fetch(url,{method:endpoint.method,headers:requestBody?{'content-type':'application/json','x-localdeck-api-studio':'1'}:{'x-localdeck-api-studio':'1'},body:requestBody,redirect:'manual',signal:AbortSignal.timeout(20_000)}),responseText=(await response.text()).slice(0,64_000),durationMs=Math.round(performance.now()-started);runtime.updateOperation(operationId,72,'Request uitgevoerd.',{index:1,status:response.status<400?'ok':'warning',detail:`HTTP ${response.status} · ${durationMs} ms.`});runtime.recordApiRun({workspaceId,endpointId,method:endpoint.method,url,status:response.status,durationMs,responsePreview:responseText});runtime.updateOperation(operationId,94,'Respons lokaal opgeslagen.',{index:2,status:'ok',detail:`${responseText.length} tekens bewaard.`});runtime.completeOperation(operationId,`HTTP ${response.status} in ${durationMs} ms.`);return runtime.snapshot()}catch(error){const durationMs=Math.round(performance.now()-started),message=error instanceof Error?error.message:String(error);runtime.recordApiRun({workspaceId,endpointId,method:endpoint.method,url,durationMs,responsePreview:'',error:message});runtime.completeOperation(operationId,message,'failed');throw error}}
async function replayWebhook(eventId:string,targetUrl:string){const event=runtime.snapshot().webhookEvents.find(item=>item.id===eventId);if(!event)throw new Error('Webhookevent niet gevonden.');const url=assertLocalUrl(targetUrl),headers=Object.fromEntries(Object.entries(event.headers).filter(([key])=>!['host','content-length','authorization','cookie'].includes(key.toLowerCase()))),response=await fetch(url,{method:event.method,headers:{...headers,'x-localdeck-replay':'1'},body:['GET','HEAD'].includes(event.method.toUpperCase())?undefined:event.body,redirect:'manual',signal:AbortSignal.timeout(20_000)});runtime.markWebhookReplayed(eventId);runtime.setUpdate({});if(response.status>=500)throw new Error(`Replaybestemming antwoordde met HTTP ${response.status}.`);return runtime.snapshot()}
async function replayCapture(id:string){const capture=runtime.snapshot().replayCaptures.find(item=>item.id===id);if(!capture)throw new Error('Replay-opname niet gevonden.');const url=assertLocalUrl(capture.url),started=performance.now(),response=await fetch(url,{method:capture.method,headers:{...capture.headers,'x-localdeck-replay':'1'},body:['GET','HEAD'].includes(capture.method.toUpperCase())?undefined:capture.body,redirect:'manual',signal:AbortSignal.timeout(20_000)}),durationMs=Math.round(performance.now()-started);runtime.markReplayCapture(id,{status:response.status,durationMs});return runtime.snapshot()}

function createWindow(){
 const screenshotArgument=process.argv.find(argument=>argument.startsWith('--localdeck-screenshot=')),widthArgument=Number(process.argv.find(argument=>argument.startsWith('--localdeck-width='))?.split('=')[1]),heightArgument=Number(process.argv.find(argument=>argument.startsWith('--localdeck-height='))?.split('=')[1]),
  bounds=windowBounds(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize,widthArgument,heightArgument,Boolean(screenshotArgument)),
  browserPreview=process.argv.includes('--localdeck-browser-preview');win=new BrowserWindow({...bounds,...openOnDisplay(bounds),show:false,backgroundColor:'#0b0d12',frame:true,titleBarStyle:'default',movable:true,autoHideMenuBar:true,webPreferences:{preload:browserPreview?undefined:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 if(screenshotArgument){const destination=screenshotArgument.slice('--localdeck-screenshot='.length),delayArgument=process.argv.find(argument=>argument.startsWith('--localdeck-screenshot-delay=')),delay=Math.max(500,Number(delayArgument?.split('=')[1])||1600);win.webContents.once('did-finish-load',()=>setTimeout(async()=>{if(win)writeFileSync(destination,(await win.webContents.capturePage()).toPNG());quitting=true;app.quit()},delay))}else win.once('ready-to-show',()=>win?.show());
 const dev=process.env.VITE_DEV_SERVER_URL,pageArgument=process.argv.find(argument=>argument.startsWith('--localdeck-page='))?.slice('--localdeck-page='.length);if(dev)void win.loadURL(`${dev}${pageArgument?`?page=${encodeURIComponent(pageArgument)}`:''}`);else void win.loadFile(path.join(__dirname,'../dist/index.html'),pageArgument?{query:{page:pageArgument}}:undefined);
 win.webContents.on('will-navigate',event=>event.preventDefault());
 win.webContents.setWindowOpenHandler(({url})=>{if(/^https?:/.test(url))void shell.openExternal(url);return{action:'deny'}});
 win.on('close',event=>{if(!quitting&&runtime.snapshot().settings.minimizeToTray){event.preventDefault();win?.hide()}});
 // Shutdown can still emit service logs after the renderer has closed.
 const dashboard=win;
 dashboard.once('closed',()=>{if(win===dashboard)win=null});
}

function openOnDisplay(bounds:{width:number;height:number}){
 const {x,y,width,height}=screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
 return {x:x+Math.max(0,Math.floor((width-bounds.width)/2)),y:y+Math.max(0,Math.floor((height-bounds.height)/2))}
}
function createTray(){
 const iconPath=app.isPackaged?path.join(process.resourcesPath,'icon.ico'):path.join(__dirname,'../build/icon.ico');
 tray=new Tray(nativeImage.createFromPath(iconPath));tray.setToolTip(releaseInfo.localOnly?'LocalDeck '+app.getVersion()+' Preview':'LocalDeck');
 const menu=()=>{
  const state=runtime.snapshot(),en=state.settings.language==='en',used=Math.round(process.memoryUsage().rss/1048576);
  const run=(task:()=>Promise<unknown>)=>void task().catch(e=>dialog.showErrorBox('LocalDeck',String(e)));
  const items:Electron.MenuItemConstructorOptions[]=[
   {label:'LocalDeck '+app.getVersion()+' · '+state.services.filter(s=>s.status==='running').length+'/'+state.services.length+' · '+used+' MB ('+(en?'main':'hoofdproces')+')',enabled:false},
   {label:en?'Dashboard':'Overzicht',click:()=>{win?.show();win?.focus()}},
   {label:en?'Web management':'Webbeheer',click:()=>run(()=>openWebControl())},
   {type:'separator'},
   ...state.services.map(s=>({label:s.name+'  :'+s.port,type:'checkbox' as const,checked:s.status==='running',enabled:!s.pending,click:()=>run(()=>toggleService(s.id,s.status!=='running'))})),
   {type:'separator'},
   {label:en?'Start all':'Alles starten',click:()=>run(()=>toggleAll(true))},
   {label:en?'Stop all':'Alles stoppen',click:()=>run(()=>toggleAll(false))},
   {type:'separator'},
   {label:en?'Quit LocalDeck':'Volledig afsluiten',click:()=>{quitting=true;app.quit()}}
  ];
  const projectItems=state.projects.map(p=>({label:p.name.replace(/&/g,'&&'),click:()=>run(async()=>{
    for(const id of runtime.servicesForProject(p.id))await ensureService(id);
    await ensureProjectDomain(p.domain);
    await startProjectCompanions(runtime,p,()=>quitting);
    runtime.touchProject(p.id);
    await shell.openExternal(projectUrl(p))
  })}));
  items.splice(3,0,{label:'phpMyAdmin',click:()=>run(async()=>{
    await ensureService('mysql');await ensureService('phpmyadmin');
    const admin=await runtime.inspectPort('phpmyadmin');
    if(admin.status!=='localdeck')throw Error('phpMyAdmin is niet bereikbaar.');
    await shell.openExternal(phpMyAdminUrl(admin.port,runtime.snapshot().databases))
  })});
  items.splice(4,0,{label:'Mailpit',click:()=>run(async()=>{
    await ensureService('mail');
    if(runtime.snapshot().settings.webControlEnabled)return openWebControl('/mail');
    const mail=await runtime.inspectPort('mail');
    if(mail.status!=='localdeck')throw Error('Mailpit offline');
    await shell.openExternal('http://127.0.0.1:'+mail.port);
  })});
  if(!state.settings.privacyMode&&projectItems.length){
   const favorites=projectItems.filter((_,i)=>pinnedProjects.has(state.projects[i].id));
   const recent=state.projects.map((p,i)=>({i,at:p.lastOpenedAt})).filter(p=>!!p.at).sort((a,b)=>b.at!.localeCompare(a.at!)).slice(0,5).map(p=>projectItems[p.i]);
   items.splice(2,0,...favorites.slice(0,4).map(p=>({...p,label:'★ '+p.label})),{label:'Websites',submenu:projectItems});
   if(recent.length)items.splice(2,0,{label:en?'Recently opened':'Recent geopend',submenu:recent});
  }
  tray?.popUpContextMenu(Menu.buildFromTemplate(items))
 };
 tray.on('right-click',menu);
 tray.on('click',menu);
 tray.on('double-click',()=>win?.show());
}

async function startEmbeddedWebControl(){
 if(webServer||!runtime.snapshot().settings.webControlEnabled||runtime.snapshot().settings.runtimeMode==='windows-service'&&!runtime.snapshot().settings.simulationMode)return;
  try{const control=await startWebControl(runtime,packagedPath('installer','web-control'),{toggleService,toggleAll,updatePort:changeServicePort,refreshService:async()=>runtime.snapshot()});webServer=control.server;runtime.setUpdate({});}
 catch(error){runtime.setUpdate({});console.warn('Webbeheer kon niet starten:',error)}
}

function stopEmbeddedWebControl(){if(webServer){webServer.close();webServer=null}}
async function startEmbeddedDns(){if(dnsServer||runtime.snapshot().settings.dnsMode!=='local-dns'||runtime.snapshot().settings.runtimeMode!=='application')return;dnsServer=await startLocalDns(runtime.snapshot().settings.dataDirectory)}
function stopEmbeddedDns(){dnsServer?.close();dnsServer=null}
async function openWebControl(page='/'){const settings=runtime.snapshot().settings,token=getWebControlToken(settings.dataDirectory),safePage=page==='/mail'||page==='/catalog'?page:'/';await shell.openExternal(`http://127.0.0.1:${settings.webControlPort}${safePage}?token=${encodeURIComponent(token)}`);return runtime.snapshot()}

async function setRuntimeMode(mode:RuntimeMode){
 if(releaseInfo.localOnly&&mode==='windows-service')throw Error('Gebruik app-modus in de testversie. De Windows-services van je gewone installatie blijven zo intact.');
 const state=runtime.snapshot();if(state.settings.runtimeMode===mode)return state;if(state.installation.status!=='installed'||state.settings.simulationMode)return runtime.setRuntimeMode(mode);
 if(mode==='windows-service'){
  await runtime.toggleAll(false);runtime.setRuntimeMode(mode);stopEmbeddedWebControl();stopEmbeddedDns();
  try{return await serviceCommand('Install')}catch(error){runtime.setRuntimeMode('application');await startEmbeddedWebControl();throw error}
 }
 await serviceCommand('Uninstall');runtime.setRuntimeMode('application');await startEmbeddedWebControl();await startEmbeddedDns();return runtime.refreshServiceStates();
}

let scanning:Promise<Scan>|undefined,lastScan:Scan|undefined;

async function scanApp(){
 if(!app.isPackaged)throw Error('Alleen in de verpakte app / Packaged app only.');
 if(!scanning)scanning=inspectInstallation(executableDirectory).then(s=>lastScan=s).finally(()=>{scanning=undefined});
 return scanning;
}
async function localIntegrity(action:unknown){
 if(action!=='scan'&&action!=='status')throw Error('Local scan only.');
 const scan=action==='status'&&lastScan?lastScan:await scanApp();
 return {...scan,store:Boolean(process.windowsStore),installed:app.isPackaged,approved:false};
}

let versionCheck:Promise<ReturnType<RuntimeManager['snapshot']>>|undefined;
async function checkUpdates(){
 const settings=runtime.snapshot().settings;
 runtime.setUpdate({status:'checking',latestVersion:undefined,checkedAt:undefined,error:undefined,showPopup:false});
 try{
  const result=await checkPublishedVersion(app.getVersion(),net.fetch);
  return runtime.setUpdate({...result,checkedAt:new Date().toISOString(),showPopup:false});
 }catch{
  const error=settings.language==='en'
   ?'Could not check the latest version. Check your connection and try again.'
   :'De nieuwste versie kon niet worden gecontroleerd. Controleer je verbinding en probeer het opnieuw.';
  return runtime.setUpdate({status:'error',latestVersion:undefined,error,checkedAt:new Date().toISOString(),showPopup:false});
 }
}

async function confirmHealthyStart(){
 const trial=process.argv.find(s=>s.startsWith('--localdeck-trial='))?.split('=')[1];
 try{
  if(!win||win.isDestroyed()||!rendered||win.webContents.isCrashed())throw Error('Dashboard is nog niet geladen.');
  const state=runtime.snapshot();
  if(state.settings.simulationMode||state.installation.status!=='installed')throw Error('Runtime niet gereed.');
  const dir=path.join(state.settings.dataDirectory,'updates');
  let required:ServiceId[]=[];
  if(trial){
   if(!folderModeRoot||!/^[a-f0-9-]{36}$/.test(trial)||!existsSync(path.join(dir,'trials',trial,'plan.json')))throw Error('Invalid trial');
   const integrity=await inspectFolder(folderModeRoot);
   if(!integrity.length||integrity.some(item=>!item.ok))throw Error('Programmacontrole na update mislukt.');
   const intent=JSON.parse(readFileSync(path.join(dir,'helpers',trial,'intent.json'),'utf8'));
   if(intent.version!==app.getVersion()||!Array.isArray(intent.services)||!intent.services.every((id:unknown)=>state.services.some(s=>s.id===id)))throw Error('Onverwachte updateversie.');
   required=intent.services;
   runtime.refreshRuntimePackages(true);
   const packages=runtime.snapshot().runtimePackages;
   if(packages.length<14||packages.some(p=>p.required&&!p.verified))throw Error('Pakketcontrole na update mislukt.');
   for(const id of required)await ensureService(id);
  }
  await runtime.refreshServiceStates();
  const services=runtime.snapshot().services;
  if(services.some(s=>s.status==='error'||required.includes(s.id)&&s.health!=='healthy'))throw Error('Niet alle services zijn gezond.');
  if(services.some(s=>s.status==='starting'))throw Error('Startcontrole nog niet afgerond.');
  runtime.markVersionHealthy();
  if(trial)writeFileSync(path.join(dir,'trials',trial,'healthy'),app.getVersion(),{flag:'wx'});
 }catch(error){if(trial){quitting=true;app.quit()}throw error}
}

let pendingTemplate = connectRequest(process.argv);
const connectEnabled = () => process.platform==='win32' && app.isPackaged && app.isDefaultProtocolClient('localdeck',process.execPath,['--']);
function connectSetting(enable?:boolean) {
  if(process.platform!=='win32'||!app.isPackaged)return null;
  if(enable===true&&!connectEnabled())app.setAsDefaultProtocolClient('localdeck',process.execPath,['--']);
  if(enable===false&&connectEnabled())app.removeAsDefaultProtocolClient('localdeck',process.execPath,['--']);
  const active=connectEnabled();
  if(enable!==undefined&&enable!==active)throw Error('Windows kon de LocalDeck-koppeling niet wijzigen.');
  return active;
}
const checkpointJobs=new Set<string>();
async function beforeProjectChange(id:string,reason:string,dbName?:string){
 const state=runtime.snapshot();
 if(state.settings.simulationMode)return;
 const p=state.projects.find(item=>item.id===id);
 if(!p||checkpointJobs.has(id))throw Error('Project niet beschikbaar of herstelpunt wordt nog gemaakt.');
 checkpointJobs.add(id);
 try{
  const db=dbName||p.profile?.databaseName||'';
  if(db){
   await ensureService('mysql');
   await runtime.syncDatabases();
   if(!runtime.snapshot().databases.some(d=>d.name===db))throw Error('De gekoppelde database ontbreekt.');
  }
  const key=randomUUID();
  await runPowerShell(installerScript('snapshot-project.ps1'),['-RuntimeDir',state.settings.dataDirectory,'-ProjectDir',p.path,
   '-ProjectId',id,'-ProjectName',p.name,'-SnapshotId',key,'-DatabaseName',db,'-Description','Automatisch · '+reason,'-SkipMail']);
  runtime.registerSnapshot(path.join(state.settings.dataDirectory,'snapshots',key+'.snapshot.json'));
  const latest=runtime.snapshot().projects.find(item=>item.id===id);
  if(latest?.path!==p.path||latest.phpVersion!==p.phpVersion||latest.domain!==p.domain)throw Error('Het project is intussen gewijzigd.');
 }catch(error){throw Error('Wijziging gestopt bij herstelpunt: '+(error instanceof Error?error.message:String(error)))}
 finally{checkpointJobs.delete(id)}
}
async function beforeDatabaseChange(id:string){
 if(runtime.snapshot().settings.simulationMode)return;
 await runtime.syncDatabases();
 runtime.backupDatabase(id);
}
function registerIpc(){
 ipcMain.handle('connect:setting',(event,enable?:boolean)=>{
   trusted(event);
   return connectSetting(enable);
 });
 ipcMain.handle('connect:take',event=>{
   trusted(event);
   const value=pendingTemplate;pendingTemplate=null;
   return value&&connectEnabled()?value:null;
 });
 const webFolders=new WebsiteMonitor(runtime,()=>{refreshRoutesOnOpen=true});
 const previews=new Map<string,WebsiteRemoval>();
 let removing=false;
 const trusted=(event:Electron.IpcMainInvokeEvent)=>{
  if(!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame||closing||removing)throw Error('Websitebeheer is niet beschikbaar. Probeer het opnieuw.');
 };
 registerData230(runtime,trusted);
 ipcMain.handle('workspace:pins240',(event,ids:unknown)=>{
  trusted(event);
  if(!Array.isArray(ids)||ids.length>10000||!ids.every(id=>typeof id==='string'))throw Error('Ongeldige favorieten.');
  pinnedProjects=new Set(runtime.snapshot().projects.filter(p=>ids.includes(p.id)).map(p=>p.id));
 });
 registerHosting230(runtime,trusted);
 registerRename(runtime,trusted,{
  lock:busy=>{removing=busy},
  stop:async id=>{
   checkHostingIdle();
   if(domainBusy)throw Error('Wacht tot de domeinwijziging is afgerond.');
   phpManager.finish();await cron.cancelProject(id);
   await finishData230();stopPreviews(id);await stopProjectCompanions(runtime,id);await stopServer(id);
   await runtime.setRenameApache(false);
  },
  start:()=>runtime.setRenameApache(true),
  hosts:args=>runPowerShell(installerScript('rename-domain.ps1'),args,true)
 });
 let domainBusy=false;
 let catalogChecking:Promise<void>|undefined;
 const permitted=(manual=false)=>!installingApp&&!domainBusy&&!closing&&catalogSyncAllowed(runtime.snapshot().settings,manual);
 let lastCatalog=0;
 const refreshCatalog=(manual=false)=>{
  if(catalogChecking)return catalogChecking;
  if(!permitted(manual)||Date.now()-lastCatalog<(manual?15000:4*3600000))return;
  catalogChecking=(async()=>{
   let message='';
   try {
    const channel=await fetchChannel();
    if(!permitted(manual))return;
    const state=runtime.snapshot(),before=catalogView(state);
    useChannel(channel,includedIds());lastCatalog=Date.now();
    message=catalogAnnouncements(state,before,catalogView(state));
   }catch{channelFailed()}
   if(win&&!win.isDestroyed()&&!closing)win.webContents.send('catalog:changed',message);
  })().finally(()=>{catalogChecking=undefined});
  return catalogChecking;
 };
 if(!process.argv.some(x=>x.startsWith('--localdeck-trial=')||x.startsWith('--localdeck-screenshot='))){
  setTimeout(()=>void refreshCatalog(),10000).unref();
  setInterval(()=>void refreshCatalog(),15*60000).unref();
 }
 ipcMain.handle('catalog:view',event=>{trusted(event);return catalogView(runtime.snapshot(),true)});
 ipcMain.handle('catalog:refresh',async event=>{
  trusted(event);
  if(!permitted(true))throw Error('Toepassingen zijn tijdelijk niet beschikbaar.');
  await refreshCatalog(true);
  return catalogView(runtime.snapshot());
 });
 ipcMain.handle('catalog:preview',(event,id:string)=>{trusted(event);return cachedPreview(runtime.snapshot().settings.dataDirectory,id)});
 ipcMain.handle('application:nextcloud-ready',async event=>{trusted(event);return nextcloudAvailable()});
 ipcMain.handle('application:https',event=>{trusted(event);return runtime.localHttpsConfigured?runtime.sharedHttpsPort:null});
 const reloadForApps=async(php:boolean)=>{
  const wasRunning=(id:ServiceId)=>runtime.snapshot().services.some(s=>s.id===id&&s.status==='running');
  const serviceMode=runtime.snapshot().settings.runtimeMode==='windows-service';
  const restart=async(id:ServiceId)=>{
   if(!wasRunning(id))return;
   if(serviceMode){await serviceCommand('Stop',id);await serviceCommand('Start',id)}
   else{await runtime.toggleService(id);await runtime.toggleService(id)}
  };
  if(php)await restart('php');
  refreshRoutesOnOpen=true;
  await configureProjectRouting();
 };
 cron=new CronManager(runtime,async detail=>{
  if(closing||removing)return false;
  const approval=await dialog.showMessageBox({type:'question',title:'LocalDeck · Cronjobs',
   message:nativeText('Deze taak uitvoeren of wijzigen?','Run or modify this job?'),detail,
   buttons:[nativeText('Bevestigen','Confirm'),nativeText('Annuleren','Cancel')],cancelId:1,defaultId:1});
  return approval.response===0&&!closing&&!removing;
 });
 phpManager=new PhpManager(runtime,beforeProjectChange,async hash=>{
  if(!/^[a-f0-9]{64}$/i.test(hash))throw Error('SHA-256?');
  const result=await dialog.showOpenDialog({title:'PHP · Windows x64 NTS',properties:['openFile'],filters:[{name:'PHP ZIP',extensions:['zip']}]});
  if(result.canceled||!result.filePaths.length)return;
  const file=result.filePaths[0];
  const approval=await dialog.showMessageBox({type:'question',title:'PHP Manager 2.0',
   message:nativeText('PHP-pakket aan LocalDeck toevoegen?','Add this PHP package to LocalDeck?'),
   detail:path.basename(file)+'\nSHA-256: '+hash+'\n\n'+nativeText(
    'Ga alleen door als je de hash bij php.net hebt gecontroleerd. Apache wordt indien actief kort herstart. Je websites behouden hun versie.',
    'Proceed only if you verified this hash at php.net. Running Apache will restart briefly. Websites keep their current versions.'),
   buttons:[nativeText('Toevoegen','Add'),nativeText('Annuleren','Cancel')],defaultId:1,cancelId:1});
  if(approval.response||closing||removing)return;
  const version=await installExtraPhp(runtime.snapshot().settings.dataDirectory,file,hash);
  runtime.refreshPhpPackages();runtime.refreshProjectConfiguration();
  await reloadForApps(false);
  return version;
 });
 ipcMain.handle('php:manager',(event,req)=>{trusted(event);return phpManager.handle(req)});
 ipcMain.handle('cron:manage',(event,req)=>{trusted(event);return cron.handle(req)});
 ipcMain.handle('project:transfer240',async(event,req)=>{
  trusted(event);
  const settings=runtime.snapshot().settings;
  if(domainBusy||installingApp||settings.privacyMode||settings.simulationMode)throw Error('Projectoverdracht is tijdelijk niet beschikbaar.');
  checkHostingIdle();
  removing=true;
  try{
   installingApp=transfer240(runtime,req,{
    ensureMysql:()=>ensureService('mysql'),
    route:async()=>{await reloadForApps(true)}
   });
   return await installingApp;
  }finally{removing=false;installingApp=undefined}
 });
 ipcMain.handle('catalog:task',async(event,req:CatalogTask)=>{
  trusted(event);
  const state=runtime.snapshot();
  if(domainBusy||installingApp||state.settings.privacyMode||state.settings.simulationMode)throw Error('Toepassingen zijn tijdelijk niet beschikbaar.');
  const base=state.settings.dataDirectory;
  const run=async()=>{
   if(req.op==='import'){
    const pick=await dialog.showOpenDialog({title:nativeText('Officieel installatiepakket uit de catalogus','Official package from the catalog'),filters:[{name:'ZIP',extensions:['zip']}],properties:['openFile']});
    return {message:pick.canceled?'':importArchive(state,pick.filePaths[0])};
   }
   if(req.op==='cache'&&req.kind)return {message:await cacheApplication(base,req.kind,state,req.id)};
   const app=state.projects.find(p=>p.id===req.id)?.installedApps?.find(a=>a.slug===req.slug);
   if(!app)throw Error('Toepassing niet gevonden.');
   assertCatalogConsent(state,req);
   if(app.database)await ensureService('mysql');
   if(req.op==='update'){
    await ensureService('php');await ensureService('apache');
    await beforeProjectChange(req.id!,'Toepassing bijwerken',app.database?.name);
   }
   const result=await handleApplicationTask(runtime,req);
   if(result.admin)await shell.openExternal(result.admin);
   // reloadForApps applies names and routes as one change.
   if(req.op==='clone'||req.op==='remove'&&routed(app.kind))await reloadForApps(false);
   return {message:result.message,next:runtime.snapshot()};
  };
  removing=true;
  try{installingApp=run();return await installingApp}finally{removing=false;installingApp=undefined}
 });
 ipcMain.handle('application:install',async(event,request:ApplicationRequest)=>{
  trusted(event);applicationInput(request);
  // With sync enabled, an immediate install may predate the startup check.
  // Always verify the selection against the active catalog below.
  await refreshCatalog();
  if(closing)throw Error('LocalDeck wordt afgesloten.');
  if(domainBusy||installingApp)throw Error('Er loopt al een installatie of domeinwijziging.');
  const phase=(value:ApplicationPhase)=>{if(!event.sender.isDestroyed())event.sender.send('application:phase',value)};
  async function run(){
   const fresh=request.newProject!==undefined;
   const before=runtime.snapshot();
   const card=verifySelection(before,request);
   const target=fresh?newTarget(before,request,'preview',runtime.localHttpsConfigured,runtime.sharedHttpsPort)
      :appTarget(before,request.projectId,request.slug,runtime.sharedHttpsPort);
   phase('services');
   const {project}=target;
   const chosen=request.version||applicationVersion(request.kind);
   const preferred=phpFor(request.kind,project.phpVersion,before.phpVersions.filter(v=>v.installed).map(v=>v.version),chosen);
   if(preferred&&preferred!==project.phpVersion)throw Error('Kies voor deze toepassing PHP '+preferred+' of maak een nieuw project.');
   if(request.kind==='drupal'&&Buffer.byteLength(target.dest)>(chosen.startsWith('12.')?95:99))
    throw Error('Drupal vereist een korter Windows-pad. Kies een kortere mapnaam.');
   if(usesDatabase(request.kind,card.package?.mode))await ensureService('mysql');
   if(request.kind!=='nextcloud'||fresh){
    await ensureService('php');await ensureService('apache');
    if(!project.domain.endsWith('.localhost'))await ensureProjectDomain(project.domain);
   }
   if(!fresh)await beforeProjectChange(project.id,'Toepassing installeren');
   const restore=prepareApplicationPhp(runtime.applicationPhp(project.phpVersion),request.kind);
   let access:import('./types.js').PackageAccess|undefined;
   try{await installApplication(runtime,request,phase,undefined,info=>{access=info})}
   catch(error){restore?.();throw error}
   if(fresh||restore||routed(request.kind)){
    // Include the new route in the same reload as the application handler.
    try{await reloadForApps(!!restore)}
    catch{if(!access)throw Error('Installatie opgeslagen. Start PHP en Apache opnieuw via Services.');return {next:runtime.snapshot(),access,restart:true}}
   }
   return {next:runtime.snapshot(),access};
  }
  removing=true;
  try{
   installingApp=run();return await installingApp;
  }finally{removing=false;installingApp=undefined}
 });
 ipcMain.handle('application:open',async(event,id:string,slug:string,admin:boolean)=>{
  trusted(event);
  const current=()=>appTarget(runtime.snapshot(),id,slug,runtime.sharedHttpsPort,true);
  const {record,project}=current();
  if(!record)throw Error('Toepassing ontbreekt.');
  if(record.kind==='nextcloud'&&record.nextcloud){
   const url=await openNextcloud(id,record.nextcloud);
   return shell.openExternal(new URL(admin?'login':'/',url).href);
  }
  if(usesDatabase(record.kind,record.packageMode))await ensureService('mysql');
  await ensureService('php');await ensureService('apache');
  if(!project.domain.endsWith('.localhost'))await ensureProjectDomain(project.domain);
  await shell.openExternal(current().url+(admin?applicationAdmin(record):''));
 });
 ipcMain.handle('smart230:run',async(event,req)=>{
  trusted(event);
  if(req?.kind==='quit'){setImmediate(()=>{quitting=true;app.quit()});return}
  if(req?.kind==='zip')return checkLocalZip(runtime,folderModeRoot,String(req.hash||'').trim(),()=>{quitting=true;app.quit()});
  const project=runtime.snapshot().projects.find(p=>p.id===req?.id);
  if(!project||siteFolderStatus(project.path)==='missing')throw Error('Projectmap ontbreekt.');
  if(req.kind==='rename'){
   const next=localDomain(String(req.domain)),before=project.domain;
   if(domainBusy||next===before)throw Error('Kies een nieuw domein.');
   const approval=await dialog.showMessageBox({type:'question',title:'LocalDeck',message:before+' → '+next,detail:nativeText('Apache, lokale domeinen en HTTPS worden opnieuw ingesteld. De map en database blijven staan.','Apache, local domains and HTTPS will be reconfigured. The folder and database will be kept.'),buttons:[nativeText('Domein wijzigen','Change domain'),nativeText('Annuleren','Cancel')],defaultId:1,cancelId:1});
   if(approval.response!==0)return false;
   trusted(event);
   if(domainBusy||runtime.snapshot().projects.find(p=>p.id===project.id)?.domain!==before)throw Error('Project gewijzigd.');
   domainBusy=true;
   const running=runtime.snapshot().services.some(s=>s.id==='apache'&&s.status==='running');
   try{
    runtime.setLocalDomain(project.id,next);
    try{await configureProjectRouting(true);return true}
    catch(e){
     runtime.setLocalDomain(project.id,before);
     await configureProjectRouting(true);
     if(running)await ensureService('apache');
     throw e
    }
   }finally{domainBusy=false}
  }
  if(req.kind==='preview'||req.kind==='probe'){
   for(const dep of runtime.servicesForProject(project.id))await ensureService(dep);
   await ensureProjectDomain(project.domain);
  }
  return smartAction(runtime,req,project,projectUrl(project),()=>closing||removing);
 });
 ipcMain.handle('project:scan',event=>{trusted(event);return webFolders.scan()});
 ipcMain.handle('project:preview-removal',async(event,id:string,startDatabase=false)=>{
  trusted(event);
  if(startDatabase===true&&runtime.projectRemovalPlan(id).databaseNames.length)await ensureService('mysql');
  const preview=await webFolders.preview(id);
  previews.clear();
  previews.set(id,preview);
  return preview;
 });
 ipcMain.handle('studio:run',async(event,scope,request)=>{
  if(!win || event.sender!==win.webContents || event.senderFrame!==win.webContents.mainFrame || !request || typeof request!=='object' || Array.isArray(request))throw new Error('Ongeldige opdracht.');
  switch(scope){
   case 'hub':return hub20(runtime,request,folderModeRoot);
   case 'capsules':{
    const source=runtime.snapshot().projects.find(p=>p.id===request.projectId);
    if(request.confirmed===true&&(request.action==='import'||(source?.profile?.databaseName&&['clone','export'].includes(request.action))))await ensureService('mysql');
    const result:any=await capsules(runtime,request);
    if(result?.projectId&&['import','clone'].includes(request.action)){
     refreshRoutesOnOpen=true;
     try{await configureProjectRouting()}catch{refreshRoutesOnOpen=true;result.routingPending=true}
     event.sender.send('state:changed',runtime.snapshot());
    }
    return result;
   }
   case 'trash':{
    if(request.action!=='move'&&request.action!=='restore')return trash(runtime,request);
    if(removing)throw Error('Er wordt al een website verplaatst.');
    removing=true;
    const before=runtime.snapshot(),start=before.services.find(s=>s.id==='mysql')?.status!=='running';
    try{
     if(request.action==='move'){
      const current=await webFolders.preview(request.id);
      if(before.projects.some(p=>current.projectIds.includes(p.id)&&p.installedApps?.some(a=>a.nextcloud)))throw Error('Nextcloud gebruikt aparte Docker-opslag. Kies definitief verwijderen na een afzonderlijke back-up.');
      if(!request.signature||current.signature!==request.signature)throw Error('Controleer opnieuw welke gegevens worden verplaatst.');
      if(current.projectIds.some(id=>before.shares.some(s=>s.projectId===id&&s.status==='active')))throw Error('Stop eerst de gedeelde links van deze website.');
      for(const id of current.projectIds){phpManager.finish();await cron.cancelProject(id);await stopProjectCompanions(runtime,id);await stopServer(id)}
      previews.delete(request.id);
     }
     if(start&&!before.settings.simulationMode&&(request.action==='restore'||runtime.projectRemovalPlan(request.id).databaseNames.length))await ensureService('mysql');
     const result=await trash(runtime,request);
     const after=runtime.snapshot();
     const mapped=(s:typeof before)=>s.projects.filter(p=>requiresHostsEntry(p.domain,s.settings.dnsMode==='hosts')).map(p=>p.domain).sort().join(',');
     if(!before.settings.simulationMode&&mapped(before)!==mapped(after)){
      await syncHostNames(after);
     }
     return result;
    }finally{
     try{if(start&&runtime.snapshot().services.find(s=>s.id==='mysql')?.status==='running')await toggleService('mysql')}finally{removing=false}
    }
   }
   case 'projects':return projectLab(runtime,request);
   case 'workbench':return workbench(runtime,request);
   case 'delivery':return delivery(runtime,request);
   case 'overview':if(request.action==='rendered'){rendered=true;return true}return overview(runtime,request,()=>closing);
   case 'maintenance':return maintenance(runtime,request,folderModeRoot);
   default:throw new Error('Onbekend onderdeel.');
  }
 });
 ipcMain.handle('state:get',()=>runtime.snapshot());
 ipcMain.handle('service:toggle',(_,id:ServiceId,start?:boolean)=>toggleService(id,typeof start==='boolean'?start:undefined));
 ipcMain.handle('service:all',(_,start:boolean)=>toggleAll(start));
 ipcMain.handle('service:port',(_,id:ServiceId,port:number)=>changeServicePort(id,port));
 ipcMain.handle('service:auto-port',(_,id:ServiceId)=>runtime.autoPort(id));
  ipcMain.handle('service:port:inspect',(_,id:ServiceId)=>{runtime.invalidatePortInspection();return runtime.inspectPort(id)});
  ipcMain.handle('service:port-autopilot',async(_,id:ServiceId)=>{runtime.invalidatePortInspection();const info=await runtime.inspectPort(id);return info.status==='occupied'?changeServicePort(id,info.suggestedPort):runtime.runDiagnostics()});
  ipcMain.handle('ports:inspect-all',()=>runtime.inspectAllBindings());
  ipcMain.handle('start-profile:save',(_,profile)=>runtime.saveStartProfile(profile));
  ipcMain.handle('start-profile:delete',(_,id:string)=>runtime.deleteStartProfile(id));
  ipcMain.handle('start-profile:apply',(_,id:string)=>applyStartProfile(id));
  ipcMain.handle('action:cancel',(_,id:string)=>runtime.cancelOperation(id));
  ipcMain.handle('action:retry',(_,id:string)=>runtime.retryOperation(id));
  ipcMain.handle('action:dismiss',(_,id:string)=>runtime.dismissOperation(id));
  ipcMain.handle('action:clear',()=>runtime.clearCompletedOperations());
  ipcMain.handle('safe-change:rollback',async(_,id:string)=>{const change=runtime.getSafeChange(id);if(!change)throw new Error('Veilige wijziging niet gevonden.');const answer=await dialog.showMessageBox(win!,{type:'warning',title:nativeText('Wijziging terugdraaien','Revert change'),message:nativeText(`${change.label} terugdraaien?`,`Revert ${change.label}?`),detail:nativeText('LocalDeck stopt zo nodig afhankelijke services, herstelt de vorige configuratie en voert daarna een gezondheidscontrole uit.','LocalDeck will stop dependent services if needed, restore the previous configuration and run a health check.'),buttons:[nativeText('Annuleren','Cancel'),nativeText('Veilig terugdraaien','Revert safely')],defaultId:0,cancelId:0});return answer.response===1?rollbackSafeChange(id):runtime.snapshot()});
 ipcMain.handle('runtime:mode',(_,mode:RuntimeMode)=>setRuntimeMode(mode));
 ipcMain.handle('runtime:repair',async()=>{await runtime.repairRuntime();return configureProjectRouting()});
 ipcMain.handle('runtime:install',async()=>{const state=await runtime.installRuntime(installerScript('install-runtime.ps1'),bundledPackagesPath());if(state.settings.backupSchedule!=='off')await runPowerShell(installerScript('configure-backups.ps1'),['-RuntimeDir',state.settings.dataDirectory,'-Schedule',state.settings.backupSchedule]);await configureProjectRouting();if(state.settings.runtimeMode==='windows-service'){stopEmbeddedWebControl();await serviceCommand('Install');return runtime.refreshServiceStates()}return runtime.snapshot()});
 ipcMain.handle('diagnostics:run',()=>runtime.runDiagnostics());
 ipcMain.handle('diagnostics:export',async()=>{const result=await dialog.showSaveDialog({defaultPath:`LocalDeck-diagnose-${new Date().toISOString().slice(0,10)}.json`,filters:[{name:nativeText('JSON rapport','JSON report'),extensions:['json']}]});return result.canceled?runtime.snapshot():runtime.exportDiagnostics(result.filePath!)});
 ipcMain.handle('diagnostics:bundle',async()=>{const result=await dialog.showSaveDialog({defaultPath:`LocalDeck-support-${new Date().toISOString().slice(0,10)}.zip`,filters:[{name:nativeText('LocalDeck supportbundel','LocalDeck support bundle'),extensions:['zip']}]});if(result.canceled)return runtime.snapshot();await runPowerShell(installerScript('export-support-bundle.ps1'),['-RuntimeDir',runtime.snapshot().settings.dataDirectory,'-OutputFile',result.filePath!]);shell.showItemInFolder(result.filePath!);return runtime.snapshot()});
 ipcMain.handle('network:sync',()=>configureProjectRouting(true));
 ipcMain.handle('network:enable-https',async()=>{
  const state=runtime.snapshot();
  if(state.settings.simulationMode||state.installation.status!=='installed')throw Error('Installeer eerst de lokale runtime.');
  const english=state.settings.language==='en';
  const {response}=await dialog.showMessageBox({
   type:'question',title:'LocalDeck · HTTPS',defaultId:0,cancelId:0,
   buttons:english?['Cancel','Enable local HTTPS']:['Annuleren','Lokaal HTTPS inschakelen'],
   message:english?'Trust a local root certificate on this computer?':'Een lokaal basiscertificaat vertrouwen op deze computer?',
   detail:english?'Windows may prompt you to trust the mkcert certificate authority. Windows will trust certificates it issues. This is optional for local websites and separate from software updates. Apache may restart.':'Windows kan vragen om de certificeringsinstantie van mkcert te vertrouwen. Windows vertrouwt dan de certificaten die deze uitgeeft. Dit is optioneel voor lokale websites en staat los van software-updates. Apache kan opnieuw starten.'
  });
  return response===1?configureProjectRouting(true,true):runtime.snapshot();
 });
 ipcMain.handle('workspace:open',()=>shell.openPath(runtime.snapshot().settings.projectsDirectory));
 ipcMain.handle('workspace:export',async()=>{const state=runtime.snapshot();if(state.databases.length&&!state.settings.simulationMode)await ensureService('mysql');for(const database of state.databases)runtime.backupDatabase(database.id);const result=await dialog.showSaveDialog({defaultPath:`LocalDeck-Werkruimte-${new Date().toISOString().slice(0,10)}.zip`,filters:[{name:nativeText('LocalDeck werkruimte','LocalDeck workspace'),extensions:['zip']}]});if(result.canceled)return runtime.snapshot();await runPowerShell(installerScript('export-workspace.ps1'),['-RuntimeDir',state.settings.dataDirectory,'-ProjectsDir',state.settings.projectsDirectory,'-OutputFile',result.filePath!]);shell.showItemInFolder(result.filePath!);return runtime.snapshot()});
 ipcMain.handle('workspace:import',async()=>{const archive=await dialog.showOpenDialog({title:nativeText('Selecteer een LocalDeck-werkruimte','Select a LocalDeck workspace'),filters:[{name:nativeText('LocalDeck werkruimte','LocalDeck workspace'),extensions:['zip']}],properties:['openFile']});if(archive.canceled)return runtime.snapshot();const target=await dialog.showOpenDialog({title:nativeText('Kies een lege map voor veilig herstel','Choose an empty folder for a safe restore'),properties:['openDirectory','createDirectory']});if(target.canceled)return runtime.snapshot();await runPowerShell(installerScript('import-workspace.ps1'),['-Archive',archive.filePaths[0],'-Destination',target.filePaths[0]]);await shell.openPath(target.filePaths[0]);return runtime.snapshot()});
 ipcMain.handle('project:add',async(_,project)=>{const state=runtime.addProject(project),created=state.projects.at(-1);if(created)await ensureProjectDomain(created.domain);return runtime.snapshot()});
 ipcMain.handle('project:clone',async(_,repositoryUrl:string,parentDirectory:string,name?:string)=>{const state=await runtime.cloneProject(repositoryUrl,parentDirectory,name),created=state.projects.at(-1);if(created)await ensureProjectDomain(created.domain);return runtime.snapshot()});
 ipcMain.handle('project:bootstrap',async(_,id:string)=>{if(!runtime.snapshot().settings.simulationMode)await ensureService('mysql');return runtime.bootstrapProject(id)});
 ipcMain.handle('project:branch:create',async(_,id:string,branch:string)=>{const state=runtime.createBranchEnvironment(id,branch),created=state.projects.find(project=>project.parentProjectId===id&&project.branch===branch);if(created)await ensureProjectDomain(created.domain);return runtime.snapshot()});
 ipcMain.handle('project:branch:remove',async(_,id:string)=>{const environment=runtime.snapshot().branchEnvironments.find(item=>item.id===id);if(!environment)throw new Error('Branchomgeving niet gevonden.');const answer=await dialog.showMessageBox(win!,{type:'warning',title:nativeText('Branchomgeving verwijderen','Remove branch environment'),message:nativeText(`Omgeving ${environment.branch} verwijderen?`,`Remove the ${environment.branch} environment?`),detail:nativeText('De geïsoleerde werkmap wordt verwijderd. Je kunt de database bewaren of eveneens verwijderen.','The isolated working folder will be deleted. You can keep or delete its database.'),buttons:[nativeText('Annuleren','Cancel'),nativeText('Verwijder, bewaar database','Delete, keep database'),nativeText('Verwijder inclusief database','Delete including database')],defaultId:0,cancelId:0});return answer.response===0?runtime.snapshot():runtime.removeBranchEnvironment(id,answer.response===1)});
 ipcMain.handle('project:blueprints',()=>runtime.refreshBlueprints());
 ipcMain.handle('project:doctor',(_,id?:string)=>runtime.runProjectDoctor(id));
 ipcMain.handle('project:repair',async(_,id:string)=>{runtime.repairProject(id);return configureProjectRouting()});
 ipcMain.handle('project:parity',(_,id:string)=>runtime.runProductionParity(id));
  ipcMain.handle('project:preflight',async(_,id:string)=>runtime.runPreflight(id));
  ipcMain.handle('engineering:dependency',(_,id:string)=>runtime.runDependencyGuard(id));
  ipcMain.handle('engineering:sbom',(_,id:string)=>{runtime.generateSbom(id);return runtime.snapshot()});
  ipcMain.handle('engineering:drift',(_,id:string)=>runtime.runDriftDetector(id));
  ipcMain.handle('engineering:migration',(_,id:string)=>runtime.runMigrationLab(id));
  ipcMain.handle('engineering:rehearsal',(_,id:string)=>runtime.runRehearsal(id));
  ipcMain.handle('engineering:release-gate',(_,id:string)=>runtime.runReleaseGate(id));
  ipcMain.handle('engineering:performance',(_,id:string)=>runPerformanceBaseline(id));
  ipcMain.handle('engineering:browser-matrix',(_,id:string)=>runBrowserMatrix(id));
  ipcMain.handle('engineering:mail-quality',()=>runMailQuality());
 ipcMain.handle('project:ide',(_,id:string)=>runtime.writeIdeIntegration(id));
 ipcMain.handle('testlab:run',async(_,id:string)=>{await ensureService('php');await ensureService('apache');const project=runtime.snapshot().projects.find(item=>item.id===id);if(!project)throw new Error('Project niet gevonden.');await ensureProjectDomain(project.domain);await runtime.runTestLab(id);const directory=path.join(runtime.snapshot().settings.dataDirectory,'testlab');mkdirSync(directory,{recursive:true});const destination=path.join(directory,`${project.id}-${Date.now()}.png`),preview=new BrowserWindow({show:false,width:1440,height:1000,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});try{await preview.loadURL(projectUrl(project));await new Promise(resolve=>setTimeout(resolve,900));writeFileSync(destination,(await preview.webContents.capturePage()).toPNG());runtime.setTestLabScreenshot(id,destination)}catch(error){console.warn('Testlab-screenshot kon niet worden gemaakt:',error)}finally{preview.destroy()}return runtime.snapshot()});
 ipcMain.handle('project:scaffold',async(event,project:{name:string;parentDir:string;domain:string;phpVersion:string;phpFollow?:boolean;template:'static'|'api'|'php'|'wordpress'|'laravel'|'symfony'|'drupal'})=>{
  trusted(event);
  const state=runtime.snapshot(),name=project.name.trim(),parent=project.parentDir.trim(),domain=project.domain.trim().toLowerCase();
  if(!path.isAbsolute(parent))throw Error('Kies een bestaande bovenliggende map.');
  const parentDir=path.resolve(parent);
  const {slug,valid,taken}=newProjectFolder(name,parentDir,state.projects);
  if(!valid)throw Error('Kies een geldige projectnaam voor de Windows-map.');
  if(taken)throw Error('Deze map is al in gebruik. Kies een andere map; er wordt niets overschreven.');
  if(!validProjectDomain(domain))throw Error('Ongeldig project of domein.');
  if(state.projects.some(p=>p.domain===domain||p.localAliases?.some(a=>a.domain===domain)))throw Error('Dit domein is al in gebruik.');
  if(project.template==='static'||project.template==='api')webStarter(parentDir,slug,project.template,state.settings.language==='en');
  else await runPowerShell(installerScript('scaffold-project.ps1'),['-RuntimeDir',state.settings.dataDirectory,'-Template',project.template,'-ParentDir',parentDir,'-Slug',slug]);
  const projectPath=path.join(parentDir,slug);
  const created=runtime.addProject({name,path:projectPath,
   documentRoot:['laravel','symfony','drupal'].includes(project.template)?path.join(projectPath,'public'):projectPath,
   domain,phpFollow:project.phpFollow===true,phpVersion:project.phpVersion,secure:true,template:(project.template==='php'||project.template==='static'||project.template==='api')?'custom':project.template
  }).projects.at(-1);
  if(created)await ensureProjectDomain(created.domain);
  return runtime.snapshot();
 });
 ipcMain.handle('project:xampp',async()=>{const result=await dialog.showOpenDialog({title:nativeText('Selecteer de XAMPP-map','Select the XAMPP folder'),properties:['openDirectory']});if(result.canceled)return runtime.snapshot();runtime.importXampp(result.filePaths[0]);await configureProjectRouting();return runtime.snapshot()});
 ipcMain.handle('project:export',async(_,id:string)=>{const project=runtime.snapshot().projects.find(item=>item.id===id);if(!project)throw new Error('Project niet gevonden.');const result=await dialog.showSaveDialog({defaultPath:`${project.name.replace(/[^a-z0-9-_]+/gi,'-')}.localdeck.zip`,filters:[{name:'LocalDeck project',extensions:['zip']}]});if(result.canceled)return runtime.snapshot();await runPowerShell(installerScript('export-project.ps1'),['-ProjectDir',project.path,'-OutputFile',result.filePath!,'-Metadata',JSON.stringify({name:project.name,domain:project.domain,phpVersion:project.phpVersion,documentRoot:project.documentRoot,template:project.template,exportedAt:new Date().toISOString()})]);runtime.setUpdate({});return runtime.snapshot()});
 async function changeWebsite(event:Electron.IpcMainInvokeEvent,id:string,signature:string,confirmation?:string){
  trusted(event);
  const approved=previews.get(id),forget=confirmation===undefined;
  if(!approved||!signature||approved.signature!==signature)throw Error('Controleer eerst welke gegevens worden verwijderd.');
  if(forget&&!approved.missing||!forget&&confirmation!==approved.name)throw Error('Controleer de map en de naam van de website.');
  if(!forget&&approved.sharedDatabases.length)throw Error('Deze database wordt gedeeld met een andere website.');
  if(!forget&&approved.missing&&approved.present===null)throw Error('Controleer eerst de database.');
  const initialPlan=runtime.projectRemovalPlan(id);
  const clouds=initialPlan.projects.flatMap(p=>(p.installedApps||[]).flatMap(a=>a.kind==='nextcloud'&&a.nextcloud?[{id:p.id,binding:a.nextcloud}]:[]));
  if(clouds.length&&forget)throw Error('Herstel de projectmap of kies definitief verwijderen voor de gekoppelde Nextcloud-installatie.');
  previews.delete(id);removing=true;
  const initialState=runtime.snapshot(),mysqlWasRunning=initialState.services.find(item=>item.id==='mysql')?.status==='running';let mysqlStartedForRemoval=false;
  try{
   if(!forget&&initialPlan.databaseNames.length&&!initialState.settings.simulationMode){await ensureService('mysql');mysqlStartedForRemoval=!mysqlWasRunning&&runtime.snapshot().services.find(item=>item.id==='mysql')?.status==='running'}
   const current=await webFolders.preview(id);
   if(current.signature!==signature||current.missing!==approved.missing||(!forget&&(current.present===null||approved.present!==null&&JSON.stringify(current.present)!==JSON.stringify(approved.present))))throw Error('De map of database is gewijzigd. Controleer het overzicht opnieuw.');
   for(const projectId of current.projectIds){phpManager.finish();await cron.cancelProject(projectId);await stopProjectCompanions(runtime,projectId);await stopServer(projectId)}
   const plan=runtime.projectRemovalPlan(id);for(const share of runtime.snapshot().shares.filter(item=>plan.projectIds.has(item.projectId))){const active=lanShares.get(share.id);if(active){clearTimeout(active.timer);active.server.close();lanShares.delete(share.id)}}
   const before=runtime.snapshot(),apacheWasRunning=before.services.find(item=>item.id==='apache')?.status==='running',windowsService=before.settings.runtimeMode==='windows-service'&&!before.settings.simulationMode;
   if(apacheWasRunning){if(windowsService)await serviceCommand('Stop','apache');else await runtime.toggleService('apache')}
   try{
    if(forget)runtime.forgetMissingProject(id,signature);
    else {
     for(const cloud of clouds)await checkNextcloudRemoval(cloud.id,cloud.binding);
     runtime.removeProject(id,confirmation,signature);
     for(const cloud of clouds)await removeNextcloud(cloud.id,cloud.binding);
    }
    await cron.prune();
    if(!before.settings.simulationMode&&(!forget&&!releaseInfo.localOnly||before.projects.some(p=>plan.projectIds.has(p.id)&&requiresHostsEntry(p.domain,before.settings.dnsMode==='hosts')))){
     await syncHostNames(runtime.snapshot());
     runtime.refreshProjectConfiguration();
    }
   }
   finally{if(apacheWasRunning&&runtime.snapshot().services.find(item=>item.id==='apache')?.status!=='running'){if(windowsService)await serviceCommand('Start','apache');else await runtime.toggleService('apache')}}
  }finally{
   try{if(mysqlStartedForRemoval&&runtime.snapshot().services.find(item=>item.id==='mysql')?.status==='running')await toggleService('mysql')}
   finally{removing=false}
  }
  return runtime.snapshot();
 }
 ipcMain.handle('project:remove',(event,id:string,confirmed:unknown,signature:string)=>{
  return changeWebsite(event,id,signature,approvedRemovalName(previews.get(id),id,signature,confirmed));
 });
 ipcMain.handle('project:forget-missing',(event,id:string,signature:string)=>changeWebsite(event,id,signature));
 ipcMain.handle('project:composer',(_,id:string,command:'install'|'update'|'audit')=>runtime.runComposer(id,command));
 ipcMain.handle('project:open',async(_,id:string,kind:'site'|'folder'|'terminal'|'code'|'developer')=>{const project=runtime.snapshot().projects.find(item=>item.id===id);if(!project)throw new Error('Project niet gevonden.');if(siteFolderStatus(project.path)==='missing')throw Error('De websitemap ontbreekt. Ga naar Websites om de koppelingen te controleren.');runtime.touchProject(id);if(kind==='folder')return shell.openPath(project.path);if(kind==='site'||kind==='developer'){for(const dependency of runtime.servicesForProject(project.id))await ensureService(dependency);await ensureProjectDomain(project.domain);await startProjectCompanions(runtime,project,()=>closing||removing);return shell.openExternal(projectUrl(project,kind==='developer'))}if(kind==='code')return shell.openExternal(`vscode://file/${project.path.replace(/\\/g,'/')}`);spawn('wt.exe',['-d',project.path],{cwd:project.path,windowsHide:true,shell:false,detached:true,stdio:'ignore'}).unref()});
 ipcMain.handle('project:profile',async(event,id:string,patch:Partial<ProjectProfile>)=>{
  trusted(event);await beforeProjectChange(id,'Projectprofiel wijzigen');return changeProjectProfile(id,patch)
 });
 ipcMain.handle('project:php-version',async(event,id:string,version:string)=>{
  trusted(event);
  if(runtime.snapshot().projects.find(p=>p.id===id)?.phpVersion===version)return runtime.snapshot();
  const {current}=await phpManager.handle({op:'info',id});
  await phpManager.handle({op:'apply',id,config:{...current,version,follow:false}});
  return runtime.snapshot()
 });
 ipcMain.handle('project:manifest:write',(_,id:string)=>runtime.writeProjectManifest(id));
 ipcMain.handle('project:manifest:import',async()=>{const result=await dialog.showOpenDialog({title:nativeText('Selecteer een LocalDeck-blueprint','Select a LocalDeck blueprint'),filters:[{name:nativeText('LocalDeck projectprofiel','LocalDeck project profile'),extensions:['json','yml','yaml']}],properties:['openFile']});if(result.canceled)return runtime.snapshot();runtime.importProjectManifest(result.filePaths[0]);await configureProjectRouting();return runtime.snapshot()});
 ipcMain.handle('project:legacy',async(_,kind:'xampp'|'wamp'|'laragon')=>{const result=await dialog.showOpenDialog({title:nativeText(`Selecteer de ${kind.toUpperCase()}-map`,`Select the ${kind.toUpperCase()} folder`),properties:['openDirectory']});if(result.canceled)return runtime.snapshot();runtime.importLegacy(result.filePaths[0],kind);await configureProjectRouting();return runtime.snapshot()});
 ipcMain.handle('snapshot:create',async(_,projectId:string,description='')=>{const project=runtime.snapshot().projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const mailWasRunning=runtime.snapshot().services.find(item=>item.id==='mail')?.status==='running';if(mailWasRunning)await toggleService('mail');try{const id=randomUUID(),metadata=path.join(runtime.snapshot().settings.dataDirectory,'snapshots',`${id}.snapshot.json`);await runPowerShell(installerScript('snapshot-project.ps1'),['-RuntimeDir',runtime.snapshot().settings.dataDirectory,'-ProjectDir',project.path,'-ProjectId',project.id,'-ProjectName',project.name,'-SnapshotId',id,'-DatabaseName',project.profile?.databaseName||'','-Description',description]);return runtime.registerSnapshot(metadata)}finally{if(mailWasRunning)await toggleService('mail')}});
 ipcMain.handle('snapshot:restore',async(_,id:string)=>{const snapshot=runtime.snapshot().snapshots.find(item=>item.id===id);if(!snapshot)throw new Error('Snapshot niet gevonden.');const project=runtime.snapshot().projects.find(item=>item.id===snapshot.projectId);if(!project)throw new Error('Het bijbehorende project bestaat niet meer.');const answer=await dialog.showMessageBox(win!,{type:'warning',title:nativeText('Time Machine herstellen','Restore from Time Machine'),message:nativeText(`${project.name} terugzetten?`,`Restore ${project.name}?`),detail:nativeText('Projectbestanden en de projectdatabase worden hersteld. Als de snapshot lokale mail bevat, wordt ook de Mailpit-inbox teruggezet. Maak zo nodig eerst een nieuwe snapshot.','Project files and the database will be restored. If the snapshot includes local mail, it will also replace the Mailpit inbox. Create a new snapshot first if needed.'),buttons:[nativeText('Annuleren','Cancel'),nativeText('Herstellen','Restore')],defaultId:0,cancelId:0});if(answer.response!==1)return runtime.snapshot();const mailWasRunning=runtime.snapshot().services.find(item=>item.id==='mail')?.status==='running';if(mailWasRunning)await toggleService('mail');try{await runPowerShell(installerScript('restore-snapshot.ps1'),['-RuntimeDir',runtime.snapshot().settings.dataDirectory,'-SnapshotFile',snapshot.file,'-ProjectDir',project.path,'-DatabaseName',project.profile?.databaseName||'']);runtime.runProjectDoctor(project.id);return runtime.snapshot()}finally{if(mailWasRunning)await toggleService('mail')}});
 ipcMain.handle('snapshot:delete',(_,id:string)=>runtime.deleteSnapshot(id));ipcMain.handle('snapshot:refresh',()=>runtime.refreshSnapshots());
  ipcMain.handle('task:add',(_,task)=>runtime.addTask(task));ipcMain.handle('task:delete',(_,id:string)=>runtime.deleteTask(id));ipcMain.handle('task:run',(_,projectId:string,taskId:string)=>runtime.runTask(projectId,taskId));
  ipcMain.handle('worker:save',(_,worker)=>runtime.saveWorker(worker));ipcMain.handle('worker:start',(_,id:string)=>runtime.startWorker(id));ipcMain.handle('worker:stop',(_,id:string)=>runtime.stopWorker(id));ipcMain.handle('worker:delete',(_,id:string)=>runtime.deleteWorker(id));
 ipcMain.handle('settings:update',async(_,patch)=>{
  if(releaseInfo.localOnly&&['startWithWindows','dnsMode','backupSchedule','runtimeMode'].some(k=>k in patch))throw Error('Systeemwijzigingen zijn uitgeschakeld in deze lokale test.');
  const old=runtime.snapshot().settings;
  if(patch.defaultPhpVersion&&patch.defaultPhpVersion!==old.defaultPhpVersion){
   for(const p of runtime.snapshot().projects.filter(p=>p.phpFollow)){
    const info=await phpManager.handle({id:p.id,op:'info'});
    const checked=await phpManager.handle({id:p.id,op:'scan',config:{...info.current,version:patch.defaultPhpVersion,follow:false}});
    if(checked.scan?.blocked.length)throw Error(p.name+': '+checked.scan.blocked.join('\n'));
   }
  }
  const state=runtime.updateSettings(patch);
  if(patch.autoCatalogSync===true&&!old.autoCatalogSync)void refreshCatalog();
  if('startWithWindows'in patch)app.setLoginItemSettings({openAtLogin:Boolean(patch.startWithWindows),path:process.execPath});
  if((patch.webControlPort!==undefined||patch.webControlEnabled!==undefined)&&state.settings.runtimeMode==='application'){stopEmbeddedWebControl();await startEmbeddedWebControl()}
  if(patch.dnsMode!==undefined&&state.installation.status==='installed'){
   if(patch.dnsMode==='local-dns'){await runPowerShell(installerScript('configure-dns.ps1'),['-RuntimeDir',state.settings.dataDirectory,'-Action','Enable']);if(state.settings.runtimeMode==='windows-service')await serviceCommand('Install','dns');else await startEmbeddedDns()}
   else{await runPowerShell(installerScript('configure-dns.ps1'),['-RuntimeDir',state.settings.dataDirectory,'-Action','Disable']);if(state.settings.runtimeMode==='windows-service')await serviceCommand('Uninstall','dns');else stopEmbeddedDns();await syncHostNames(runtime.snapshot())}
   await configureProjectRouting();runtime.refreshProjectConfiguration();
  }
  const mailChanged=old.mailMaxMessages!==state.settings.mailMaxMessages||old.mailMaxAgeDays!==state.settings.mailMaxAgeDays,mailWasRunning=state.services.find(service=>service.id==='mail')?.status==='running';
  if(state.settings.runtimeMode==='windows-service'){
   if(patch.webControlPort!==undefined||patch.defaultPhpVersion!==undefined)await serviceCommand('Refresh');
   if(mailChanged){if(mailWasRunning)await serviceCommand('Stop','mail');await serviceCommand('Refresh','mail');if(mailWasRunning)await serviceCommand('Start','mail')}
  }else if(mailChanged&&mailWasRunning){await runtime.toggleService('mail');await runtime.toggleService('mail')}
  if(patch.backupSchedule!==undefined&&state.installation.status==='installed')await runPowerShell(installerScript('configure-backups.ps1'),['-RuntimeDir',state.settings.dataDirectory,'-Schedule',state.settings.backupSchedule]);
  if(old.defaultPhpVersion!==state.settings.defaultPhpVersion)runtime.setUpdate({});return runtime.snapshot()
 });
 ipcMain.handle('logs:clear',()=>runtime.clearLogs());
 ipcMain.handle('dialog:directory',async()=>{const result=await dialog.showOpenDialog({properties:['openDirectory','createDirectory']});return result.canceled?null:result.filePaths[0]});
 ipcMain.handle('database:create',(_,name,charset,collation)=>runtime.createDatabase(name,charset,collation));
 ipcMain.handle('database:tables',(_,id:string)=>runtime.getDatabaseTables(id));ipcMain.handle('database:query',(_,id:string,query:string)=>runtime.queryDatabase(id,query));
 ipcMain.handle('database:credentials',()=>{clipboard.writeText(runtime.getDatabasePassword());runtime.setUpdate({});return runtime.snapshot()});
 ipcMain.handle('database:delete',async(event,id)=>{trusted(event);await beforeDatabaseChange(id);return runtime.deleteDatabase(id,false)});
 ipcMain.handle('database:refresh',()=>runtime.syncDatabases());
 ipcMain.handle('database:import',async(event,id)=>{
  trusted(event);const result=await dialog.showOpenDialog({filters:[{name:'SQL database',extensions:['sql']}],properties:['openFile']});
  if(result.canceled)return runtime.snapshot();
  trusted(event);await beforeDatabaseChange(id);return runtime.importDatabase(id,result.filePaths[0])
 });
 ipcMain.handle('database:import:safe',async(_,id:string)=>{const database=runtime.snapshot().databases.find(item=>item.id===id);if(!database)throw new Error('Database niet gevonden.');const result=await dialog.showOpenDialog({title:nativeText('Selecteer een productie-SQL-dump','Select a production SQL dump'),filters:[{name:'SQL database',extensions:['sql']}],properties:['openFile']});if(result.canceled)return runtime.snapshot();const answer=await dialog.showMessageBox(win!,{type:'warning',title:nativeText('Veilige productie-import','Safe production import'),message:nativeText(`Importeren in ${database.name} en direct anonimiseren?`,`Import into ${database.name} and anonymize immediately?`),detail:nativeText('LocalDeck maakt eerst een back-up van de huidige database. Daarna wordt de dump geïmporteerd en worden herkenbare persoonsgegevens en tokens onomkeerbaar vervangen.','LocalDeck backs up the current database first, then imports the dump and irreversibly replaces identifiable personal data and tokens.'),buttons:[nativeText('Annuleren','Cancel'),nativeText('Back-up, import en anonimiseer','Back up, import and anonymize')],defaultId:0,cancelId:0});return answer.response===1?runtime.importDatabaseSanitized(id,result.filePaths[0]):runtime.snapshot()});
 ipcMain.handle('database:export',async(_,id)=>{const db=runtime.snapshot().databases.find(item=>item.id===id),result=await dialog.showSaveDialog({defaultPath:`${db?.name??'database'}.sql`,filters:[{name:'SQL database',extensions:['sql']}]});return result.canceled?runtime.snapshot():runtime.exportDatabase(id,result.filePath!)});
 ipcMain.handle('database:backup',(_,id)=>runtime.backupDatabase(id));ipcMain.handle('database:restore',(_,id)=>runtime.restoreBackup(id));ipcMain.handle('database:backups',()=>runtime.refreshBackups());
 ipcMain.handle('database:schema:compare',(_,leftId:string,rightId:string)=>runtime.compareDatabaseSchemas(leftId,rightId));
 ipcMain.handle('database:users',()=>runtime.getDatabaseUsers());
 ipcMain.handle('database:user:create',(_,databaseId:string,username:string,password:string)=>runtime.createDatabaseUser(databaseId,username,password));
 ipcMain.handle('database:user:delete',async(_,username:string,host:string)=>{const answer=await dialog.showMessageBox(win!,{type:'warning',title:nativeText('Databasegebruiker verwijderen','Delete database user'),message:nativeText(`${username}@${host} verwijderen?`,`Delete ${username}@${host}?`),detail:nativeText('Alle rechten voor deze lokale gebruiker vervallen onmiddellijk.','This local user will lose all privileges immediately.'),buttons:[nativeText('Annuleren','Cancel'),nativeText('Verwijderen','Delete')],defaultId:0,cancelId:0});return answer.response===1?runtime.deleteDatabaseUser(username,host):runtime.snapshot()});
 ipcMain.handle('database:testdata',async(event,id:string,table:string,count:number)=>{trusted(event);await beforeDatabaseChange(id);return runtime.generateTestData(id,table,count)});
 ipcMain.handle('database:anonymize',async(_,id:string)=>{const database=runtime.snapshot().databases.find(item=>item.id===id);if(!database)throw new Error('Database niet gevonden.');const answer=await dialog.showMessageBox(win!,{type:'warning',title:nativeText('Database anonimiseren','Anonymize database'),message:nativeText(`Persoonsgegevens in ${database.name} anonimiseren?`,`Anonymize personal data in ${database.name}?`),detail:nativeText('LocalDeck maakt eerst automatisch een volledige SQL-back-up. Daarna worden herkenbare naam-, adres-, telefoon- en e-mailkolommen onomkeerbaar vervangen.','LocalDeck creates a full SQL backup first. Detected name, address, phone and email values are then irreversibly replaced.'),buttons:[nativeText('Annuleren','Cancel'),nativeText('Back-up maken en anonimiseren','Back up and anonymize')],defaultId:0,cancelId:0});return answer.response===1?runtime.anonymizeDatabase(id):runtime.snapshot()});
 ipcMain.handle('mail:add',(_,address,description,projectId)=>runtime.addMailAddress(address,description,projectId));ipcMain.handle('mail:delete',(_,id)=>runtime.deleteMailAddress(id));
 ipcMain.handle('mail:test',async()=>{if(runtime.snapshot().settings.mailMode==='capture'){const mail=runtime.snapshot().services.find(service=>service.id==='mail');if(mail?.status==='running')await toggleService('mail');await ensureService('mail')}return runtime.testMailConfiguration()});
 ipcMain.handle('php:extension',(_,id)=>runtime.togglePhpExtension(id));
 ipcMain.handle('devtool:install',async(_,id:'node'|'git'|'vscode')=>{await runPowerShell(installerScript('install-developer-tool.ps1'),['-Tool',id]);runtime.setUpdate({});return runtime.snapshot()});
 ipcMain.handle('security:scan',()=>runtime.scanSecurity());ipcMain.handle('security:fix',async(_,id:string)=>{const finding=runtime.snapshot().securityFindings.find(item=>item.id===id);runtime.fixSecurity(id);if(finding?.category==='HTTPS')await configureProjectRouting();return runtime.scanSecurity()});ipcMain.handle('repair:all',async()=>{const before=new Map(runtime.snapshot().services.map(service=>[service.id,service.port])),repaired=await runtime.repairAll();if(repaired.settings.runtimeMode==='windows-service'&&!repaired.settings.simulationMode)for(const service of repaired.services)if(before.get(service.id)!==service.port)await serviceCommand('Refresh',service.id);await configureProjectRouting();return runtime.runDiagnostics()});
 ipcMain.handle('plugin:toggle',(_,id:string)=>runtime.togglePlugin(id));ipcMain.handle('logs:collect',()=>runtime.collectServiceLogs());
 ipcMain.handle('components:refresh',()=>runtime.refreshComponents());
 ipcMain.handle('inspector:refresh',()=>{runtime.collectServiceLogs();runtime.collectInspector();runtime.refreshResources();return runtime.snapshot()});
 ipcMain.handle('resources:refresh',()=>runtime.refreshResources());
 ipcMain.handle('framework:actions',(_,projectId:string)=>runtime.getFrameworkActions(projectId));
 ipcMain.handle('framework:run',async(_,projectId:string,actionId:string)=>{const action=runtime.getFrameworkActions(projectId).find(item=>item.id===actionId);if(!action)throw new Error('Frameworkactie niet gevonden.');if(action.destructive){const answer=await dialog.showMessageBox(win!,{type:'warning',title:nativeText('Frameworkactie bevestigen','Confirm framework action'),message:nativeText(`${action.name} uitvoeren?`,`Run ${action.name}?`),detail:nativeText(`${action.description} Maak zo nodig eerst een snapshot.`,`${action.description} Create a snapshot first if needed.`),buttons:[nativeText('Annuleren','Cancel'),nativeText('Uitvoeren','Run')],defaultId:0,cancelId:0});if(answer.response!==1)return runtime.snapshot()}return runtime.runFrameworkAction(projectId,actionId)});
 ipcMain.handle('project:xdebug',(_,projectId:string,mode:ProjectProfile['xdebugMode'])=>runtime.setProjectXdebug(projectId,mode));
 ipcMain.handle('share:start',async(_,projectId:string,durationMinutes=30)=>{if(!runtime.snapshot().settings.lanSharingEnabled)throw new Error('Schakel LAN-delen eerst in bij Instellingen.');const project=runtime.snapshot().projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');if(runtime.snapshot().settings.simulationMode)throw new Error('Installeer eerst de native runtime om een project te delen.');await ensureService('php');await ensureService('apache');const targetPort=project.profile?.isolated&&project.profile.httpPort?project.profile.httpPort:runtime.snapshot().services.find(item=>item.id==='apache')!.port,{server,session}=await startLanShare(project,targetPort,Math.min(120,Math.max(5,Number(durationMinutes)||30)));session.qrDataUrl=await QRCode.toDataURL(session.url,{width:320,margin:1,errorCorrectionLevel:'M'});const timer=setTimeout(()=>{server.close();lanShares.delete(session.id);runtime.expireShares()},new Date(session.expiresAt).getTime()-Date.now());lanShares.set(session.id,{server,timer});clipboard.writeText(session.url);return runtime.registerShare(session)});
 ipcMain.handle('share:stop',(_,id:string)=>{const active=lanShares.get(id);if(active){clearTimeout(active.timer);active.server.close();lanShares.delete(id)}return runtime.stopShare(id)});
 ipcMain.handle('share:copy',(_,id:string)=>{const session=runtime.snapshot().shares.find(item=>item.id===id);if(!session)throw new Error('Deelsessie niet gevonden.');clipboard.writeText(session.url);return runtime.snapshot()});
 ipcMain.handle('integration:copy-mcp',()=>{if(!runtime.snapshot().settings.mcpEnabled)throw new Error('Schakel de lokale MCP-integratie eerst in bij Instellingen.');clipboard.writeText(JSON.stringify({mcpServers:{localdeck:{command:process.execPath,args:['--localdeck-mcp',`--localdeck-runtime-dir=${runtime.snapshot().settings.dataDirectory}`]} }},null,2));runtime.setUpdate({});return runtime.snapshot()});
 ipcMain.handle('integration:copy-cli',()=>{clipboard.writeText(`"${process.execPath}" --localdeck-cli=status --localdeck-runtime-dir="${runtime.snapshot().settings.dataDirectory}"`);runtime.setUpdate({});return runtime.snapshot()});
 ipcMain.handle('secret:save',(_,key:string,value:string,projectId?:string)=>runtime.saveSecret(key,value,projectId));
 ipcMain.handle('secret:delete',(_,id:string)=>runtime.deleteSecret(id));
 ipcMain.handle('devdrive:detect',()=>runtime.detectDevDrive());
  ipcMain.handle('component:import',async()=>{const settings=runtime.snapshot().settings;if(!settings.trustedPackPublisher.trim())throw new Error('Vul eerst de exacte vertrouwde componentuitgever in bij Instellingen.');const result=await dialog.showOpenDialog({title:nativeText('Ondertekend LocalDeck-componentpakket importeren','Import a signed LocalDeck component pack'),filters:[{name:nativeText('LocalDeck componentpack','LocalDeck component pack'),extensions:['ldpack']}],properties:['openFile']});if(result.canceled)return runtime.snapshot();const output=await runPowerShell(installerScript('import-component-pack.ps1'),['-PackFile',result.filePaths[0],'-RuntimeDir',settings.dataDirectory,'-TrustedPublisher',settings.trustedPackPublisher]);let pack;try{pack=JSON.parse(output)}catch{throw new Error('Het componentpakket gaf geen geldige installatie-informatie terug.')}return runtime.registerComponentPack(pack)});
  ipcMain.handle('component:inspect',async()=>{const result=await dialog.showOpenDialog({title:nativeText('Componentpack inspecteren zonder uitpakken','Inspect component pack without extracting it'),filters:[{name:nativeText('LocalDeck componentpack','LocalDeck component pack'),extensions:['ldpack','zip']}],properties:['openFile']});return result.canceled?runtime.snapshot():runtime.inspectComponentPack(result.filePaths[0])});
  ipcMain.handle('api:import',async()=>{const result=await dialog.showOpenDialog({title:nativeText('OpenAPI-document importeren','Import OpenAPI document'),filters:[{name:'OpenAPI',extensions:['json','yaml','yml']}],properties:['openFile']});return result.canceled?runtime.snapshot():runtime.importApiWorkspace(result.filePaths[0])});
  ipcMain.handle('api:save',(_,workspace)=>runtime.saveApiWorkspace(workspace));ipcMain.handle('api:delete',(_,id:string)=>runtime.deleteApiWorkspace(id));ipcMain.handle('api:run',(_,workspaceId:string,endpointId:string,body:string)=>runApiRequest(workspaceId,endpointId,body));ipcMain.handle('api:fixture',(_,workspaceId:string,endpointId:string)=>runtime.apiFixture(workspaceId,endpointId));
  ipcMain.handle('webhook:create',(_,name:string)=>runtime.createWebhookEndpoint(name));ipcMain.handle('webhook:delete',(_,id:string)=>runtime.deleteWebhookEndpoint(id));ipcMain.handle('webhook:replay',(_,eventId:string,targetUrl:string)=>replayWebhook(eventId,targetUrl));
  ipcMain.handle('replay:save',(_,capture)=>runtime.saveReplayCapture(capture));ipcMain.handle('replay:run',(_,id:string)=>replayCapture(id));ipcMain.handle('replay:delete',(_,id:string)=>runtime.deleteReplayCapture(id));
 ipcMain.handle('runtime:offline:refresh',()=>runtime.refreshOfflineRuntime());
 ipcMain.handle('runtime:packages:verify',()=>{runtime.refreshRuntimePackages(true);return runtime.assessReleaseReadiness(true)});
 ipcMain.handle('release:readiness',()=>runtime.assessReleaseReadiness(true));
 ipcMain.handle('release:full-check',async()=>{await runtime.refreshServiceStates();await runtime.runDiagnostics();runtime.refreshRuntimePackages(true);runtime.scanSecurity();runtime.runProjectDoctor();return runtime.assessReleaseReadiness(true)});
 ipcMain.handle('runtime:offline:import',async()=>{const result=await dialog.showOpenDialog({title:nativeText('Selecteer een LocalDeck offline-runtimemap','Select a LocalDeck offline runtime folder'),properties:['openDirectory']});return result.canceled?runtime.snapshot():runtime.importOfflineRuntime(result.filePaths[0])});
 ipcMain.handle('runtime:offline:export',async()=>{const result=await dialog.showOpenDialog({title:nativeText('Kies een map voor het offline-runtimepakket','Choose a folder for the offline runtime package'),properties:['openDirectory','createDirectory']});return result.canceled?runtime.snapshot():runtime.exportOfflineRuntime(result.filePaths[0])});
 ipcMain.handle('runtime:offline:prepare',async()=>{const result=await dialog.showOpenDialog({title:nativeText('Kies een map voor een kopie van de ingebouwde runtimepakketten','Choose a folder for a copy of the bundled runtime packages'),properties:['openDirectory','createDirectory']});return result.canceled?runtime.snapshot():runtime.exportOfflineRuntime(result.filePaths[0])});
 ipcMain.handle('tool:open',async(_,tool:ServiceId|'webcontrol',databaseId?:string)=>{
  runtime.noteWorkspaceActivity();
  if(tool==='webcontrol')return openWebControl();
  if(runtime.snapshot().settings.simulationMode)throw new Error('Installeer eerst de native Windows-runtime via Installatie.');
  let url:string;
  if(tool==='apache'){
   await ensureService('php');await ensureService('apache');
   const port=runtime.snapshot().services.find(item=>item.id==='apache')!.port;
   url='http://localhost'+(port===80?'':':'+port);
  }else if(tool==='phpmyadmin'){
   await ensureService('mysql');
   await ensureService('phpmyadmin');
   if(databaseId!==undefined)await runtime.syncDatabases();
   const admin=await runtime.inspectPort('phpmyadmin');
   if(admin.status!=='localdeck')throw new Error('De lokale phpMyAdmin-service is niet bereikbaar.');
   url=phpMyAdminUrl(admin.port,runtime.snapshot().databases,databaseId);
  }else if(tool==='mail'){
   await ensureService('mail');
   if(runtime.snapshot().settings.webControlEnabled)return openWebControl('/mail');
   url='http://127.0.0.1:'+runtime.snapshot().services.find(item=>item.id==='mail')!.port;
  }else throw new Error('Voor deze service is geen webpagina beschikbaar.');
  await shell.openExternal(url);
  return runtime.snapshot();
 });
 ipcMain.handle('website:open',async()=>{await shell.openExternal(LOCALDECK_WEBSITE_URL);return runtime.snapshot()});
 ipcMain.handle('updates:website',async event=>{
  trusted(event);
  const {update,settings}=runtime.snapshot();
  if(update.status==='available')await shell.openExternal(downloadsPage(settings.language));
  return runtime.snapshot();
 });
 ipcMain.handle('update:check',(event,manual:unknown)=>{
  trusted(event);
  if(manual!==true)return runtime.snapshot();
  return versionCheck??=checkUpdates().finally(()=>{versionCheck=undefined});
 });
 ipcMain.handle('trust:center',(event,action:unknown)=>{trusted(event);return localIntegrity(action)});
 ipcMain.handle('update:dismiss',()=>runtime.dismissUpdate());
 runtime.on('change',state=>{
  if(win&&!win.isDestroyed()&&!win.webContents.isDestroyed())win.webContents.send('state:changed',state);
 });
}

async function runHeadlessControl(){
 const runtimeArg=process.argv.find(arg=>arg.startsWith('--localdeck-runtime-dir=')),runtimeDir=runtimeArg?.slice('--localdeck-runtime-dir='.length);if(!runtimeDir)throw new Error('Runtimepad ontbreekt voor webbeheer.');
 runtime=new RuntimeManager(runtimeDir,runtimeOptions());const control=await startWebControl(runtime,packagedPath('installer','web-control'),{toggleService:async id=>{await serviceCommand('Toggle',id)},toggleAll:async start=>{await serviceCommand(start?'StartAll':'StopAll')},updatePort:changeServicePort,refreshService:async id=>{await serviceCommand('Refresh',id)}});webServer=control.server;setInterval(()=>{runtime.reloadPersistedState();void runtime.refreshServiceStates()},3000);
}

async function runHeadlessDns(){const runtimeArg=process.argv.find(arg=>arg.startsWith('--localdeck-runtime-dir=')),runtimeDir=runtimeArg?.slice('--localdeck-runtime-dir='.length);if(!runtimeDir)throw new Error('Runtimepad ontbreekt voor lokale DNS.');await startLocalDns(runtimeDir)}

function headlessActions(){return{toggleService:async(id:ServiceId)=>{if(runtime.snapshot().settings.runtimeMode==='windows-service'&&!runtime.snapshot().settings.simulationMode){const running=runtime.snapshot().services.find(item=>item.id===id)?.status==='running';await serviceCommand('Toggle',id);runtime.setServiceIntent(id,!running);return runtime.refreshServiceStates()}return runtime.toggleService(id)},toggleAll:async(start:boolean)=>{if(runtime.snapshot().settings.runtimeMode==='windows-service'&&!runtime.snapshot().settings.simulationMode){await serviceCommand(start?'StartAll':'StopAll');runtime.setAllServiceIntent(start);return runtime.refreshServiceStates()}return runtime.toggleAll(start)}}}
async function runHeadlessIntegration(kind:'mcp'|'cli'){const runtimeArg=process.argv.find(arg=>arg.startsWith('--localdeck-runtime-dir=')),runtimeDir=runtimeArg?.slice('--localdeck-runtime-dir='.length)||runtimeDirectory();runtime=new RuntimeManager(runtimeDir,runtimeOptions());const actions=headlessActions();if(kind==='mcp'){if(!runtime.snapshot().settings.mcpEnabled)throw new Error('De lokale MCP-integratie is uitgeschakeld in LocalDeck.');runMcpServer(runtime,actions);return}const command=process.argv.find(arg=>arg.startsWith('--localdeck-cli='))?.split('=')[1]||'status',service=process.argv.find(arg=>arg.startsWith('--service='))?.split('=')[1],project=process.argv.find(arg=>arg.startsWith('--project='))?.slice('--project='.length);await runCli(runtime,actions,command,service||project);app.quit()}

if(associationChange!==undefined){
 app.whenReady().then(()=>{
   try {connectSetting(associationChange);app.exit(0)}
   catch {app.exit(1)}
 });
}else if(!primaryInstance)app.quit();
else{
if(!headlessInvocation)app.on('second-instance',(_,argv)=>{const request=connectRequest(argv);if(request){pendingTemplate=request;win?.webContents.send('connect:ready')}if(win){if(win.isMinimized())win.restore();win.show();win.focus()}});
app.whenReady().then(async()=>{
 app.setAppUserModelId('nl.localdeck.app');
  prepareFolderWorkspace();
  if(process.argv.includes('--localdeck-dns-service')){await runHeadlessDns();return}
  if(process.argv.includes('--localdeck-control-service')){await runHeadlessControl();return}
  if(process.argv.includes('--localdeck-mcp')){await runHeadlessIntegration('mcp');return}
  if(process.argv.some(arg=>arg.startsWith('--localdeck-cli='))){await runHeadlessIntegration('cli');return}
   if(app.isPackaged&&!process.argv.some(arg=>arg.startsWith('--localdeck-screenshot='))){
    setTimeout(()=>void scanApp().then(scan=>{
     if(scan.issues.length&&win&&!closing){
      const en=runtime.snapshot().settings.language==='en';
      void dialog.showMessageBox(win,{type:'warning',title:'LocalDeck',message:en?'Application files differ. Reinstall from a verified copy.':'Programmabestanden wijken af. Installeer opnieuw vanuit een gecontroleerde kopie.',detail:scan.issues.slice(0,5).map(i=>i.file).join('\n')});
     }
    }).catch(()=>console.warn('Trust: scan unavailable.')),2500);
   }
   try{runtime=new RuntimeManager(runtimeDirectory(),runtimeOptions())}
   catch(error){
    if(!(error instanceof RuntimeStateError))throw error;
    dialog.showErrorBox('LocalDeck · Werkruimte / Workspace',error.message);
    app.quit();return;
   }
   runtime.beginSession();registerIpc();cron.start();createWindow();createTray();await startEmbeddedWebControl();
   void ensureSiteDns(runtime.snapshot()).catch(err=>console.warn('Windows DNS:',err));
   try{await startEmbeddedDns()}catch(error){console.warn('Lokale DNS kon niet starten:',error)}
   const managed=()=>runtime.serviceObservation.mode==='windows-service';
   if(managed()&&runtime.snapshot().installation.status==='installed')void runtime.refreshServiceStates();
   else {
    await runtime.recoverFromCrash();
    if(!process.argv.some(s=>s.startsWith('--localdeck-trial=')||s.startsWith('--localdeck-screenshot=')))await runtime.resumeWorkspace();
   }
   const visible=()=>win?.isVisible()&&!win.isMinimized();
   const observe=async()=>{
    try{
     if(!closing&&!runtime.serviceObservation.simulation){
      if(managed())runtime.reloadPersistedState();
      await runtime.refreshServiceStates();
     }
    }catch(e){console.warn('Services:',e)}
    finally{if(!finished)setTimeout(observe,visible()?(managed()?3000:9500):30000)}
   };
   setTimeout(observe,managed()?3000:9500);
   win?.on('show',()=>{if(!closing)void runtime.refreshServiceStates().catch(()=>{})});
   runtime.detectDevDrive();
   setInterval(()=>{if(!closing&&(visible()||runtime.serviceObservation.saver))void runtime.applyResourcePolicy()},15_000);
   setTimeout(()=>void confirmHealthyStart().catch(err=>console.warn('Startcontrole:',err)),8000);
   if(runtime.snapshot().settings.securityScanOnStart)setTimeout(()=>{if(!closing)runtime.scanSecurity()},4500);
  });
}
 let closing=false, finished=false;
 app.on('before-quit',event=>{
  if(finished||!runtime||headlessInvocation)return;
  event.preventDefault();
  if(closing)return;
  closing=true;quitting=true;
  const progress=(stage:string)=>{if(win&&!win.isDestroyed()&&!win.webContents.isDestroyed())win.webContents.send('workspace:shutdown',stage)};
  progress(nativeText('Projecten en herstelpunten','Projects and restore points'));
  void (async()=>{
   try {
    await waitForRename();
    await pendingRoutes;
    await cron.stop();phpManager.finish();
    await installingApp?.catch(()=>{});
    if(checkpointJobs.size)throw Error('Er wordt nog een automatisch herstelpunt gemaakt. Sluit straks opnieuw af.');
    checkHostingIdle();
    await finishData230();
    await drainPreviews();
    await stopProjectCompanions(runtime);
    await stopWorkbench();
    await runtime.shutdown(progress);
    progress(nativeText('Lokale verbindingen','Local connections'));
    stopEmbeddedWebControl();stopEmbeddedDns();
    for(const share of lanShares.values()){clearTimeout(share.timer);share.server.close()}
    lanShares.clear();finished=true;app.quit();
   }catch(error){
    closing=false;quitting=false;cron.start();
    progress('');
    if(!win||win.isDestroyed())createWindow();else win.show();
    const reason=error instanceof Error?error.message:String(error);
    dialog.showErrorBox(nativeText('LocalDeck · Afsluiten onderbroken','LocalDeck · Shutdown interrupted'),runtime.interfaceLanguage==='en'?shutdownMessage(reason)??reason:reason);
   }
  })();
 });
app.on('window-all-closed',()=>{if(!runtime?.snapshot().settings.minimizeToTray)app.quit()});
