import {connectPreference,connectRequest} from './connect';
import {windowBounds} from './window-bounds';
import{app,BrowserWindow,clipboard,dialog,ipcMain,safeStorage,shell,Tray,Menu,nativeImage,net,screen}from'electron';
import path from'node:path';
import{spawn}from'node:child_process';
import{createHash,randomUUID}from'node:crypto';
import{copyFileSync,createReadStream,createWriteStream,existsSync,mkdirSync,mkdtempSync,readFileSync,rmdirSync,writeFileSync,unlinkSync}from'node:fs';
import {inspectInstallation,indexName,type Scan} from './trust-scan.js';
import {refreshPolicy,requireAllowed} from './trust-policy.js';
import {previous,recoveryApproval} from './trust-recovery.js';
import{Readable,Transform}from'node:stream';
import{pipeline}from'node:stream/promises';
import type{Server}from'node:http';
import type{Socket as DgramSocket}from'node:dgram';
import{startLocalDns}from'./dns.js';
import{RuntimeManager,phpMyAdminUrl}from'./runtime.js';
import{compareVersions,GITHUB_RELEASES_URL,resolveUpdateManifest}from'./updates.js';
import{getWebControlToken,startWebControl}from'./web-control.js';
import{runCli,runMcpServer}from'./mcp.js';
import{startLanShare}from'./share.js';
import type{EngineeringCheck,ProjectProfile,RuntimeMode,ServiceId}from'./types.js';
import QRCode from'qrcode';
import {projectLab} from './project-lab.js';
import {workbench, stopWorkbench} from './workbench.js';
import {stopServer} from './workbench-servers.js';
import {capsules} from './capsules.js';
import {trash} from './trash.js';
import {databaseStudio} from './database-studio.js';
import {hub20} from './hub20.js';
import {approvedRemovalName,WebsiteMonitor,siteFolderStatus} from './website-monitor.js';
import type {WebsiteRemoval} from './types.js';
import {overview} from './overview.js';
import {delivery} from './delivery.js';
import {maintenance, prepareFolderUpdate, inspectFolder} from './maintenance.js';
import releaseInfo from './release-info.json';

let win:BrowserWindow|null=null;
let runtime:RuntimeManager;
let tray:Tray|null=null;
let webServer:Server|null=null;
let dnsServer:DgramSocket|null=null;
const lanShares=new Map<string,{server:Server;timer:ReturnType<typeof setTimeout>}>();
let quitting=false;
let rendered=false;
let refreshRoutesOnOpen=false;
let pendingUpdate:(()=>Promise<void>)|undefined;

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

function runPowerShell(script:string,args:string[]=[]){
 return new Promise<string>((resolve,reject)=>{
  const child=spawn('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',script,...args],{windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']});
  let output='',error='';child.stdout.on('data',data=>output+=String(data));child.stderr.on('data',data=>error+=String(data));
  child.on('error',reject);child.on('exit',code=>code===0?resolve(output.trim()):reject(new Error(error.trim()||output.trim()||`Windows-opdracht stopte met code ${code}.`)));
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

async function ensureService(id:ServiceId){const service=runtime.snapshot().services.find(item=>item.id===id);if(!service)throw new Error('Service niet gevonden.');if(service.status!=='running')await toggleService(id)}
function projectUrl(project:ReturnType<RuntimeManager['snapshot']>['projects'][number],developer=false){const isolated=project.profile?.isolated,certificateDirectory=path.join(runtime.snapshot().settings.dataDirectory,'certs','projects',project.id),hasCertificate=existsSync(path.join(certificateDirectory,'certificate.pem'))&&existsSync(path.join(certificateDirectory,'private-key.pem')),secure=project.secure&&hasCertificate,port=isolated?(secure?project.profile?.httpsPort:project.profile?.httpPort):(secure?runtime.sharedHttpsPort:runtime.snapshot().services.find(s=>s.id==='apache')?.port),base=`${secure?'https':'http'}://${project.domain}${port&&port!==(secure?443:80)?`:${port}`:''}`;return developer?`${base}/__localdeck`:base}
function projectDomainConfigured(domain:string){if(runtime.snapshot().settings.dnsMode!=='hosts'||!domain.toLowerCase().endsWith('.test'))return true;try{const hosts=path.join(process.env.SystemRoot||'C:\\Windows','System32','drivers','etc','hosts'),pattern=new RegExp(`^(?:127\\.0\\.0\\.1|::1)\\s+${domain.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?:\\s|$)`,'im');return pattern.test(readFileSync(hosts,'utf8'))}catch{return false}}
function localHttpsEnabled(){return runtime.localHttpsConfigured}
function projectCertificateConfigured(id:string){const directory=path.join(runtime.snapshot().settings.dataDirectory,'certs','projects',id);return existsSync(path.join(directory,'certificate.pem'))&&existsSync(path.join(directory,'private-key.pem'))}
async function configureProjectRouting(force=false,trustLocalHttps=false){const before=runtime.snapshot();if(before.settings.simulationMode)return runtime.refreshProjectConfiguration();const needsConfiguration=force||before.projects.some(project=>!projectDomainConfigured(project.domain)||project.secure&&localHttpsEnabled()&&!projectCertificateConfigured(project.id));if(!needsConfiguration&&!refreshRoutesOnOpen)return before;const apache=before.services.find(service=>service.id==='apache'),wasRunning=apache?.status==='running';if(needsConfiguration)await runPowerShell(installerScript('configure-hosts.ps1'),['-RuntimeDir',before.settings.dataDirectory,...(force?['-ForceCertificates']:[]),...(trustLocalHttps?['-TrustLocalHttps']:[])]);runtime.refreshProjectConfiguration();refreshRoutesOnOpen=false;if(wasRunning){if(before.settings.runtimeMode==='windows-service')await serviceCommand('Refresh','apache');else{await runtime.toggleService('apache');await runtime.toggleService('apache')}}return runtime.snapshot()}
async function ensureProjectDomain(domain:string){const project=runtime.snapshot().projects.find(item=>item.domain===domain);if(!project)return runtime.snapshot();return !refreshRoutesOnOpen&&projectDomainConfigured(domain)&&(!project.secure||!localHttpsEnabled()||projectCertificateConfigured(project.id))?runtime.snapshot():configureProjectRouting()}

function assertLocalUrl(value:string){let parsed:URL;try{parsed=new URL(value)}catch{throw new Error('Gebruik een geldige lokale URL.')}const host=parsed.hostname.toLowerCase(),allowed=host==='localhost'||host==='127.0.0.1'||host==='::1'||host.endsWith('.localhost')||host.endsWith('.test')||runtime.snapshot().projects.some(project=>project.domain.toLowerCase()===host);if(!allowed||!['http:','https:'].includes(parsed.protocol))throw new Error('LocalDeck verstuurt API- en replayverzoeken alleen naar lokale http(s)-adressen.');return parsed}
async function runPerformanceBaseline(projectId:string){const project=runtime.snapshot().projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const operationId=runtime.beginOperation('performance',`Performancebaseline · ${project.name}`,{projectId,steps:['Services gereedmaken','Vijf requests meten','Baseline vergelijken','Rapport opslaan']});try{runtime.updateOperation(operationId,15,'Apache en PHP gereedmaken…',{index:0,status:'running',detail:'Lokale services worden volgens hun afhankelijkheden gestart.'});await ensureService('php');await ensureService('apache');await ensureProjectDomain(project.domain);runtime.updateOperation(operationId,28,'Services zijn gereed.',{index:0,status:'ok',detail:projectUrl(project)});const url=projectUrl(project),samples:number[]=[],sizes:number[]=[],statuses:number[]=[];runtime.updateOperation(operationId,36,'Vijf lokale requests meten…',{index:1,status:'running',detail:'Warm-up plus vijf tijdmetingen.'});await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(12_000)}).catch(()=>undefined);for(let index=0;index<5;index++){const started=performance.now(),response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(12_000)}),bytes=Buffer.from(await response.arrayBuffer()).length;samples.push(Math.round(performance.now()-started));sizes.push(bytes);statuses.push(response.status);runtime.updateOperation(operationId,40+(index+1)*8,`Meting ${index+1}/5: ${samples.at(-1)} ms.`,{index:1,status:'running',detail:`HTTP ${response.status} · ${bytes} bytes`})}runtime.updateOperation(operationId,82,'Metingen afgerond.',{index:1,status:statuses.every(status=>status<400)?'ok':'error',detail:samples.map(value=>`${value} ms`).join(' · ')});const avg=Math.round(samples.reduce((sum,value)=>sum+value,0)/samples.length),p95=[...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*.95)-1],bytes=Math.round(sizes.reduce((sum,value)=>sum+value,0)/sizes.length),previous=runtime.snapshot().engineeringReports.find(item=>item.kind==='performance'&&item.projectId===projectId),previousAvg=Number(previous?.metrics?.averageMs||0),delta=previousAvg?Math.round(((avg-previousAvg)/previousAvg)*100):0,checks:EngineeringCheck[]=[{id:'http',label:'HTTP-status',status:statuses.every(status=>status<400)?'ok':'error',detail:statuses.join(', ')},{id:'response-time',label:'Gemiddelde responstijd',status:avg<=500?'ok':avg<=1500?'warning':'error',detail:`${avg} ms gemiddeld · p95 ${p95} ms.`},{id:'regression',label:'Regressiecontrole',status:previousAvg&&delta>25?'error':previousAvg&&delta>10?'warning':'ok',detail:previousAvg?`${delta>=0?'+':''}${delta}% ten opzichte van ${previousAvg} ms.`:'Eerste baseline; toekomstige metingen worden hiermee vergeleken.'}];runtime.updateOperation(operationId,90,'Met vorige baseline vergelijken…',{index:2,status:checks[2].status,detail:checks[2].detail});return runtime.recordExternalReport('performance',{projectId,title:`Performance · ${project.name}`,summary:`${avg} ms gemiddeld, p95 ${p95} ms en ${bytes} bytes.`,checks,metrics:{averageMs:avg,p95Ms:p95,bytes,deltaPercent:delta,samples:samples.join(',')}},operationId)}catch(error){const message=error instanceof Error?error.message:String(error);runtime.completeOperation(operationId,message,'failed');throw error}}
async function runBrowserMatrix(projectId:string){const project=runtime.snapshot().projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const operationId=runtime.beginOperation('browser-matrix',`Browsermatrix · ${project.name}`,{projectId,steps:['Services gereedmaken','Desktop renderen','Tablet renderen','Mobiel renderen','Rapport opslaan']}),profiles=[{id:'desktop',label:'Chromium desktop',width:1440,height:1000},{id:'tablet',label:'Chromium tablet',width:820,height:1180},{id:'mobile',label:'Chromium mobiel',width:390,height:844}],checks:EngineeringCheck[]=[],artifacts:string[]=[];try{await ensureService('php');await ensureService('apache');await ensureProjectDomain(project.domain);runtime.updateOperation(operationId,18,'Services en domein zijn gereed.',{index:0,status:'ok',detail:projectUrl(project)});const directory=path.join(runtime.snapshot().settings.dataDirectory,'reports','browser-matrix');mkdirSync(directory,{recursive:true});for(let index=0;index<profiles.length;index++){const profile=profiles[index],preview=new BrowserWindow({show:false,width:profile.width,height:profile.height,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}}),started=Date.now();try{await preview.loadURL(projectUrl(project));await new Promise(resolve=>setTimeout(resolve,700));const destination=path.join(directory,`${project.id}-${profile.id}-${Date.now()}.png`);writeFileSync(destination,(await preview.webContents.capturePage()).toPNG());const consoleErrors=await preview.webContents.executeJavaScript(`performance.getEntriesByType('resource').filter(entry=>entry.responseStatus>=400).length`).catch(()=>0);artifacts.push(destination);checks.push({id:profile.id,label:profile.label,status:consoleErrors?'warning':'ok',detail:`${profile.width}×${profile.height} in ${Date.now()-started} ms · ${consoleErrors} mislukte resources.`,durationMs:Date.now()-started});runtime.updateOperation(operationId,28+(index+1)*18,`${profile.label} gecontroleerd.`,{index:index+1,status:consoleErrors?'warning':'ok',detail:checks.at(-1)!.detail})}catch(error){checks.push({id:profile.id,label:profile.label,status:'error',detail:error instanceof Error?error.message:String(error),durationMs:Date.now()-started});runtime.updateOperation(operationId,28+(index+1)*18,`${profile.label} mislukt.`,{index:index+1,status:'error',detail:checks.at(-1)!.detail})}finally{preview.destroy()}}runtime.updateOperation(operationId,94,'Browserrapport opslaan…',{index:4,status:checks.some(item=>item.status==='error')?'error':'ok',detail:`${artifacts.length}/${profiles.length} screenshots.`});return runtime.recordExternalReport('browser-matrix',{projectId,title:`Browsermatrix · ${project.name}`,summary:`${artifacts.length}/${profiles.length} Chromium-viewports gerenderd.`,checks,artifacts,metrics:{viewports:profiles.length,screenshots:artifacts.length}},operationId)}catch(error){const message=error instanceof Error?error.message:String(error);runtime.completeOperation(operationId,message,'failed');throw error}}
async function runMailQuality(){const operationId=runtime.beginOperation('mail-quality','Mail Quality Lab',{steps:['Mailpit gereedmaken','Laatste bericht lezen','Inhoud beoordelen','Rapport opslaan']});try{await ensureService('mail');runtime.updateOperation(operationId,24,'Mailpit is bereikbaar.',{index:0,status:'ok',detail:'Alleen de lokale inbox wordt gelezen.'});const port=runtime.snapshot().services.find(item=>item.id==='mail')?.port??8025,response=await fetch(`http://127.0.0.1:${port}/api/v1/messages?limit=1`,{signal:AbortSignal.timeout(8000)});if(!response.ok)throw new Error(`Mailpit API antwoordt met HTTP ${response.status}.`);const payload=await response.json()as{messages?:Array<{Subject?:string;Snippet?:string;From?:{Address?:string};To?:Array<{Address?:string}>;Attachments?:number}>},message=payload.messages?.[0],checks:EngineeringCheck[]=[];runtime.updateOperation(operationId,48,'Laatste bericht gelezen.',{index:1,status:message?'ok':'warning',detail:message?.Subject||'Inbox is leeg.'});if(message){const subject=String(message.Subject||''),snippet=String(message.Snippet||''),from=String(message.From?.Address||''),to=message.To?.map(item=>item.Address).filter(Boolean)??[];checks.push({id:'subject',label:'Onderwerp',status:subject.trim().length>=4?'ok':'warning',detail:subject||'Onderwerp ontbreekt.'},{id:'sender',label:'Afzender',status:/^[^@\s]+@[^@\s]+$/.test(from)?'ok':'warning',detail:from||'Afzender ontbreekt.'},{id:'recipient',label:'Ontvangers',status:to.length?'ok':'error',detail:to.length?to.join(', '):'Geen ontvanger.'},{id:'content',label:'Berichtinhoud',status:snippet.trim().length>=20?'ok':'warning',detail:`Preview bevat ${snippet.length} tekens.`},{id:'attachments',label:'Bijlagen',status:'ok',detail:`${message.Attachments||0} bijlagen.`})}else checks.push({id:'inbox',label:'Testbericht',status:'warning',detail:'Stuur eerst een testmail om inhoud en adressen te analyseren.'});runtime.updateOperation(operationId,80,'Inhoud en adressen beoordeeld.',{index:2,status:checks.some(item=>item.status==='error')?'error':checks.some(item=>item.status==='warning')?'warning':'ok',detail:`${checks.filter(item=>item.status==='ok').length}/${checks.length} controles geslaagd.`});runtime.updateOperation(operationId,95,'Mailrapport opslaan…',{index:3,status:'ok',detail:'Geen berichtinhoud buiten deze computer verzonden.'});return runtime.recordExternalReport('mail-quality',{title:'Mail Quality Lab',summary:message?`${checks.filter(item=>item.status==='ok').length}/${checks.length} kwaliteitscontroles geslaagd.`:'Inbox is leeg; stuur een testbericht.',checks,metrics:{messages:message?1:0}},operationId)}catch(error){const message=error instanceof Error?error.message:String(error);runtime.completeOperation(operationId,message,'failed');throw error}}
async function runApiRequest(workspaceId:string,endpointId:string,body:string){const workspace=runtime.snapshot().apiWorkspaces.find(item=>item.id===workspaceId),endpoint=workspace?.endpoints.find(item=>item.id===endpointId);if(!workspace||!endpoint)throw new Error('API-endpoint niet gevonden.');const url=new URL(endpoint.path.replace(/\{[^}]+\}/g,'1'),`${workspace.baseUrl.replace(/\/$/,'')}/`).toString();assertLocalUrl(url);const operationId=runtime.beginOperation('api',`${endpoint.method} ${endpoint.path}`,{projectId:workspace.projectId,targetId:endpoint.id,canRetry:false,steps:['Lokale URL controleren','Request uitvoeren','Respons vastleggen']}),started=performance.now();try{runtime.updateOperation(operationId,28,'Lokale bestemming gecontroleerd.',{index:0,status:'ok',detail:url});const requestBody=['GET','HEAD'].includes(endpoint.method)?undefined:body||endpoint.requestBody||undefined,response=await fetch(url,{method:endpoint.method,headers:requestBody?{'content-type':'application/json','x-localdeck-api-studio':'1'}:{'x-localdeck-api-studio':'1'},body:requestBody,redirect:'manual',signal:AbortSignal.timeout(20_000)}),responseText=(await response.text()).slice(0,64_000),durationMs=Math.round(performance.now()-started);runtime.updateOperation(operationId,72,'Request uitgevoerd.',{index:1,status:response.status<400?'ok':'warning',detail:`HTTP ${response.status} · ${durationMs} ms.`});runtime.recordApiRun({workspaceId,endpointId,method:endpoint.method,url,status:response.status,durationMs,responsePreview:responseText});runtime.updateOperation(operationId,94,'Respons lokaal opgeslagen.',{index:2,status:'ok',detail:`${responseText.length} tekens bewaard.`});runtime.completeOperation(operationId,`HTTP ${response.status} in ${durationMs} ms.`);return runtime.snapshot()}catch(error){const durationMs=Math.round(performance.now()-started),message=error instanceof Error?error.message:String(error);runtime.recordApiRun({workspaceId,endpointId,method:endpoint.method,url,durationMs,responsePreview:'',error:message});runtime.completeOperation(operationId,message,'failed');throw error}}
async function replayWebhook(eventId:string,targetUrl:string){const event=runtime.snapshot().webhookEvents.find(item=>item.id===eventId);if(!event)throw new Error('Webhookevent niet gevonden.');const url=assertLocalUrl(targetUrl),headers=Object.fromEntries(Object.entries(event.headers).filter(([key])=>!['host','content-length','authorization','cookie'].includes(key.toLowerCase()))),response=await fetch(url,{method:event.method,headers:{...headers,'x-localdeck-replay':'1'},body:['GET','HEAD'].includes(event.method.toUpperCase())?undefined:event.body,redirect:'manual',signal:AbortSignal.timeout(20_000)});runtime.markWebhookReplayed(eventId);runtime.setUpdate({});if(response.status>=500)throw new Error(`Replaybestemming antwoordde met HTTP ${response.status}.`);return runtime.snapshot()}
async function replayCapture(id:string){const capture=runtime.snapshot().replayCaptures.find(item=>item.id===id);if(!capture)throw new Error('Replay-opname niet gevonden.');const url=assertLocalUrl(capture.url),started=performance.now(),response=await fetch(url,{method:capture.method,headers:{...capture.headers,'x-localdeck-replay':'1'},body:['GET','HEAD'].includes(capture.method.toUpperCase())?undefined:capture.body,redirect:'manual',signal:AbortSignal.timeout(20_000)}),durationMs=Math.round(performance.now()-started);runtime.markReplayCapture(id,{status:response.status,durationMs});return runtime.snapshot()}

function createWindow(){
 const screenshotArgument=process.argv.find(argument=>argument.startsWith('--localdeck-screenshot=')),widthArgument=Number(process.argv.find(argument=>argument.startsWith('--localdeck-width='))?.split('=')[1]),heightArgument=Number(process.argv.find(argument=>argument.startsWith('--localdeck-height='))?.split('=')[1]),
  bounds=windowBounds(screen.getPrimaryDisplay().workAreaSize,widthArgument,heightArgument,Boolean(screenshotArgument)),
  browserPreview=process.argv.includes('--localdeck-browser-preview');win=new BrowserWindow({...bounds,center:true,show:false,backgroundColor:'#0b0d12',titleBarStyle:'hidden',titleBarOverlay:{color:'#0b0d12',symbolColor:'#aab1c0',height:44},webPreferences:{preload:browserPreview?undefined:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 if(screenshotArgument){const destination=screenshotArgument.slice('--localdeck-screenshot='.length),delayArgument=process.argv.find(argument=>argument.startsWith('--localdeck-screenshot-delay=')),delay=Math.max(500,Number(delayArgument?.split('=')[1])||1600);win.webContents.once('did-finish-load',()=>setTimeout(async()=>{if(win)writeFileSync(destination,(await win.webContents.capturePage()).toPNG());quitting=true;app.quit()},delay))}else win.once('ready-to-show',()=>win?.show());
 const dev=process.env.VITE_DEV_SERVER_URL,pageArgument=process.argv.find(argument=>argument.startsWith('--localdeck-page='))?.slice('--localdeck-page='.length);if(dev)void win.loadURL(`${dev}${pageArgument?`?page=${encodeURIComponent(pageArgument)}`:''}`);else void win.loadFile(path.join(__dirname,'../dist/index.html'),pageArgument?{query:{page:pageArgument}}:undefined);
 win.webContents.on('will-navigate',event=>event.preventDefault());
 win.webContents.setWindowOpenHandler(({url})=>{if(/^https?:/.test(url))void shell.openExternal(url);return{action:'deny'}});
 win.on('close',event=>{if(!quitting&&runtime.snapshot().settings.minimizeToTray){event.preventDefault();win?.hide()}});
 // Shutdown can still emit service logs after the renderer has closed.
 const dashboard=win;
 dashboard.once('closed',()=>{if(win===dashboard)win=null});
}

function createTray(){
 const iconPath=app.isPackaged?path.join(process.resourcesPath,'icon.ico'):path.join(__dirname,'../build/icon.ico');
 tray=new Tray(nativeImage.createFromPath(iconPath));tray.setToolTip(releaseInfo.localOnly?'LocalDeck '+app.getVersion()+' Preview':'LocalDeck');
 tray.setContextMenu(Menu.buildFromTemplate([{label:releaseInfo.localOnly?'LocalDeck '+app.getVersion()+' Preview openen':'LocalDeck openen',click:()=>{win?.show();win?.focus()}},{label:'Webbeheer openen',click:()=>void openWebControl()},{type:'separator'},{label:'Alles starten',click:()=>void toggleAll(true)},{label:'Alles stoppen',click:()=>void toggleAll(false)},{type:'separator'},{label:'Afsluiten',click:()=>{quitting=true;app.quit()}}]));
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
async function openWebControl(page='/'){const settings=runtime.snapshot().settings,token=getWebControlToken(settings.dataDirectory),safePage=page==='/mail'?'/mail':'/';await shell.openExternal(`http://127.0.0.1:${settings.webControlPort}${safePage}?token=${encodeURIComponent(token)}`);return runtime.snapshot()}

async function setRuntimeMode(mode:RuntimeMode){
 if(releaseInfo.localOnly&&mode==='windows-service')throw Error('Gebruik app-modus in de testversie. De Windows-services van je gewone installatie blijven zo intact.');
 const state=runtime.snapshot();if(state.settings.runtimeMode===mode)return state;if(state.installation.status!=='installed'||state.settings.simulationMode)return runtime.setRuntimeMode(mode);
 if(mode==='windows-service'){
  await runtime.toggleAll(false);runtime.setRuntimeMode(mode);stopEmbeddedWebControl();stopEmbeddedDns();
  try{return await serviceCommand('Install')}catch(error){runtime.setRuntimeMode('application');await startEmbeddedWebControl();throw error}
 }
 await serviceCommand('Uninstall');runtime.setRuntimeMode('application');await startEmbeddedWebControl();await startEmbeddedDns();return runtime.refreshServiceStates();
}

const noUpdateDownload={downloadUrl:undefined,sha256:undefined,portable:undefined};
const noUpdateLinks={...noUpdateDownload,trust:undefined,source:undefined,releaseNotesUrl:undefined,rollbackVersion:undefined,rollbackUrl:undefined,rollbackSha256:undefined};


const storeBuild=Boolean(process.windowsStore);
const policyDir=()=>path.join(app.getPath('userData'),'LocalDeckTrust');
let scanning:Promise<Scan>|undefined,lastScan:Scan|undefined,approvedHash:string|undefined;
let lastPolicy:Awaited<ReturnType<typeof refreshPolicy>>|undefined;
let recovering=false;

async function scanApp(){
 if(!app.isPackaged)throw Error('Alleen in de verpakte app / Packaged app only.');
 if(!scanning)scanning=inspectInstallation(executableDirectory).then(s=>lastScan=s).finally(()=>{scanning=undefined});
 return scanning;
}
async function policyFor(version:string){
 lastPolicy=await refreshPolicy(policyDir(),net.fetch);
 requireAllowed(lastPolicy,version);
}
async function recovery(mode:'repair'|'rollback'){
 const installed=app.getVersion(),{settings}=runtime.snapshot(),en=settings.language==='en';
 if(storeBuild||!app.isPackaged||pendingUpdate||closing||settings.requireSignedUpdates||
    settings.runtimeMode!=='application'||!settings.atomicUpdates||settings.simulationMode||
    existsSync(path.join(executableDirectory,'localdeck-test.json')))
   throw Error(en?'Requires app mode, restore points and a compatible distribution.':'Vereist programmamodus, herstelpunten en een geschikte distributie.');
 const target=await recoveryApproval(mode,installed,policyDir(),net.fetch);
 const scan=await scanApp();
 if(mode==='repair'&&target.receipt.indexHash===scan.hash&&!scan.issues.length)return;
 if(mode==='rollback'&&scan.issues.length)throw Error(en?'Repair this installation first.':'Herstel eerst deze installatie.');
 const zip=Boolean(folderModeRoot),file=zip?target.zip:target.setup;
 const answer=await dialog.showMessageBox(win!,{type:'warning',title:'LocalDeck Trust 2.0',defaultId:0,cancelId:0,
   message:(mode==='repair'?(en?'Repair LocalDeck ':'LocalDeck herstellen: '):(en?'Roll back to LocalDeck ':'Terug naar LocalDeck '))+target.version+'?',
   detail:[en?'Save your work. Local services will stop.':'Sla je werk op. Lokale services stoppen.',
    zip?(en?'LocalDeck will restore the application files and restart.':'LocalDeck herstelt de programmabestanden en start opnieuw.'):
        (en?'The verified installer will open. Select the same installation folder.':'De gecontroleerde installer opent. Kies dezelfde installatiemap.'),
    mode==='rollback'?(en?'A workspace backup will be made first. Project data is not downgraded.':'Eerst wordt een werkruimteback-up gemaakt. Projectgegevens worden niet teruggezet.'):'',
    target.version==='2.1.0'?(en?'2.1.0 lacks Trust 2.0 and complete Windows test coverage.':'2.1.0 mist Trust 2.0 en is niet op alle Windows-versies getest.'):'',
    en?'No Authenticode signature. Windows may block the app.':'Geen Authenticode-handtekening. Windows kan de app blokkeren.'].filter(Boolean).join('\n'),
   buttons:en?['Cancel','Download and proceed']:['Annuleren','Downloaden en doorgaan']});
 if(answer.response!==1)return;
 const name='LocalDeck-'+target.version+'-Windows-'+(zip?'x64.zip':'Setup-x64.exe');
 const dest=await downloadVerifiedUpdate(file.downloadUrl,file.sha256,name,zip?'zip':'exe',false,app.getPath('downloads'),file.packageBytes);
 if(mode==='rollback')await prepareUpdateRecoveryPoint(target.version);
 await policyFor(target.version);
 const latest=runtime.snapshot().settings;
 if(latest.requireSignedUpdates||latest.runtimeMode!=='application'||!latest.atomicUpdates||pendingUpdate||closing)throw Error('Controleer de instellingen opnieuw / Recheck settings.');
 if(folderModeRoot){
   pendingUpdate=await prepareFolderUpdate(runtime,folderModeRoot,dest,file.sha256,target.version,false,mode);
 }else{
   pendingUpdate=async()=>{
     const hash=createHash('sha256');
     for await(const part of createReadStream(dest))hash.update(part);
     if(hash.digest('hex')!==file.sha256)throw Error('LocalDeck Trust: SHA-256.');
     const error=await shell.openPath(dest);
     if(error)throw Error(error);
   };
 }
 if(pendingUpdate)setImmediate(()=>app.quit());
}
async function trustCenter(action:unknown){
 if(action==='website')await shell.openExternal('https://localdeck.nl/code-signing.php?lang='+runtime.snapshot().settings.language);
 else if(action==='repair'||action==='rollback'){
   if(recovering)throw Error('LocalDeck Trust: busy.');
   recovering=true;
   try{await recovery(action)}finally{recovering=false}
 }else if(action==='verify'){
   await policyFor(app.getVersion());
   const target=await recoveryApproval('repair',app.getVersion(),policyDir(),net.fetch);
   approvedHash=target.receipt.indexHash;
 }else if(action!=='scan'&&action!=='status')throw Error('Invalid Trust operation.');
 const scan=action==='status'&&lastScan?lastScan:await scanApp();
 const fresh=lastPolicy && lastPolicy.expiresAt>Date.now()/1000;
 return {...scan,store:storeBuild,installed:app.isPackaged,previous,
  approved:!!fresh&&!!approvedHash&&approvedHash===scan.hash&&!lastPolicy?.revoked.includes(app.getVersion()),
  revoked:lastPolicy?.revoked.includes(app.getVersion()),policyUntil:fresh?lastPolicy?.expiresAt:undefined,
  issues:approvedHash&&approvedHash!==scan.hash?[{file:indexName,reason:'index'}]:scan.issues};
}

async function checkUpdates(manual=false){
 if(storeBuild){
  if(manual)await shell.openExternal('ms-windows-store://downloadsandupdates');
  return runtime.snapshot();
 }
 const settings=runtime.snapshot().settings,feed=settings.updateFeedUrl||process.env.LOCALDECK_UPDATE_URL||'';
 const english=settings.language==='en';
 if(!feed){if(manual)return runtime.setUpdate({...noUpdateLinks,status:'error',latestVersion:undefined,error:english?'Set an update feed URL in Settings first.':'Stel eerst een updatefeed-URL in bij Instellingen.',checkedAt:new Date().toISOString(),showPopup:true});return runtime.snapshot()}
 runtime.setUpdate({...noUpdateLinks,status:'checking',latestVersion:undefined,error:undefined,showPopup:false});
 try{
  const manifest=await resolveUpdateManifest(feed,settings.updateChannel,net.fetch,settings.folderMode?app.getVersion():undefined),available=compareVersions(manifest.version,app.getVersion())>0;
  if(available&&!manifest.verifiedTrust)throw Error('LocalDeck Trust: update zonder geverifieerde handtekening.');
  if(available||compareVersions(manifest.version,'2.2.0')>=0){
    await policyFor(manifest.version);
    if(manifest.version===app.getVersion()&&manifest.trust)approvedHash=manifest.verifiedTrust?.indexHash;
  }
  return runtime.setUpdate({
   ...(available?{downloadUrl:manifest.downloadUrl,sha256:manifest.sha256,portable:manifest.portable}:noUpdateDownload),
   trust:manifest.verifiedTrust,status:available?'available':'current',latestVersion:manifest.version,title:manifest.title||`LocalDeck ${manifest.version}`,titleEn:manifest.titleEn,notes:manifest.notes,notesEn:manifest.notesEn,publishedAt:manifest.publishedAt,releaseNotesUrl:manifest.releaseNotesUrl,source:manifest.source,history:manifest.history,components:manifest.components??[],packageBytes:settings.folderMode?manifest.portable?.packageBytes:manifest.packageBytes,runtimeChanged:manifest.runtimeChanged,updateStrategy:manifest.updateStrategy,signed:manifest.signed,publisher:manifest.publisher,
   rollbackVersion:manifest.rollbackVersion,rollbackUrl:manifest.rollbackUrl,rollbackSha256:manifest.rollbackSha256,checkedAt:new Date().toISOString(),error:undefined,showPopup:available||manual
  });
 }
 catch(error){
  const reason=error instanceof Error?error.message:String(error);
  const unavailable=/ERR_(?:NAME_NOT_RESOLVED|CONNECTION_|INTERNET_DISCONNECTED|TIMED_OUT)|ENOTFOUND|EAI_AGAIN|fetch failed|timeout|abort|niet bereikbaar|onbereikbaar|unavailable/i.test(reason);
  const message=unavailable?(english?'The update source could not be reached. Check your connection or view releases on GitHub.':'De updatebron is niet bereikbaar. Controleer je verbinding of bekijk de releases op GitHub.'):(english?'LocalDeck could not verify the update feed. Check the URL in Settings or view releases on GitHub.':reason);
  return runtime.setUpdate({...noUpdateLinks,status:'error',latestVersion:undefined,error:message,checkedAt:new Date().toISOString(),showPopup:manual});
 }
}

async function downloadVerifiedUpdate(url:string,sha256:string,name:string,format:'exe'|'zip',forceSignature=false,destinationDirectory=app.getPath('downloads'),expectedBytes?:number){
 if(!/^[a-f0-9]{64}$/i.test(sha256))throw new Error('De download heeft geen geldige SHA-256.');
 if(format==='zip'&&runtime.snapshot().settings.requireSignedUpdates)throw new Error('Ondertekende updates zijn verplicht. Een ZIP kan niet op Authenticode worden gecontroleerd.');
 mkdirSync(destinationDirectory,{recursive:true});
 const temporaryDirectory=mkdtempSync(path.join(destinationDirectory,'LocalDeck-')),destination=path.join(temporaryDirectory,name);
 try{
  const response=await net.fetch(url);
  if(!response.ok||!response.body)throw new Error(`Download mislukt met status ${response.status}.`);
  const finalUrl=new URL(response.url||url);
  if(finalUrl.protocol!=='https:'&&!(finalUrl.protocol==='http:'&&['127.0.0.1','localhost'].includes(finalUrl.hostname)))throw new Error('De download is omgeleid naar een onveilige verbinding.');
  const hash=createHash('sha256');let bytes=0;
  const verifyBytes=new Transform({transform(chunk:Buffer,_,done){bytes+=chunk.length;if(expectedBytes!==undefined&&bytes>expectedBytes){done(new Error('De download is groter dan in de updatefeed is opgegeven.'));return}hash.update(chunk);done(null,chunk)}});
  await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>),verifyBytes,createWriteStream(destination,{flags:'wx'}));
  if(expectedBytes!==undefined&&bytes!==expectedBytes)throw new Error('De grootte van de download komt niet overeen met de updatefeed.');
  if(hash.digest('hex')!==sha256.toLowerCase())throw new Error('De SHA-256-controle is mislukt.');
  const settings=runtime.snapshot().settings;
  if(format==='zip'&&settings.requireSignedUpdates)throw new Error('Ondertekende updates zijn verplicht. Een ZIP kan niet op Authenticode worden gecontroleerd.');
  if(format==='exe'&&(settings.requireSignedUpdates||forceSignature))try{await runPowerShell(installerScript('verify-update.ps1'),['-File',destination,'-Publisher',settings.trustedUpdatePublisher])}catch(error){throw new Error(`De updatehandtekening is afgekeurd. ${error instanceof Error?error.message:String(error)}`)}
  return destination;
 }catch(error){try{unlinkSync(destination)}catch{}try{rmdirSync(temporaryDirectory)}catch{}throw error}
}

async function prepareUpdateRecoveryPoint(targetVersion:string){const initial=runtime.snapshot(),mysqlWasRunning=initial.services.find(item=>item.id==='mysql')?.status==='running';let mysqlStarted=false;try{if(initial.databases.length&&!initial.settings.simulationMode){await ensureService('mysql');mysqlStarted=!mysqlWasRunning&&runtime.snapshot().services.find(item=>item.id==='mysql')?.status==='running';runtime.refreshDatabases();for(const database of runtime.snapshot().databases)runtime.backupDatabase(database.id)}const safeVersion=targetVersion.replace(/[^0-9A-Za-z.-]/g,'-'),directory=path.join(initial.settings.dataDirectory,'updates','recovery'),stamp=new Date().toISOString().replace(/[:.]/g,'-'),destination=path.join(directory,`LocalDeck-${app.getVersion()}-voor-${safeVersion}-${stamp}.zip`);mkdirSync(directory,{recursive:true});await runPowerShell(installerScript('export-workspace.ps1'),['-RuntimeDir',initial.settings.dataDirectory,'-ProjectsDir',initial.settings.projectsDirectory,'-OutputFile',destination]);if(!existsSync(destination))throw new Error('Het automatische updateherstelpunt is niet gemaakt.');return destination}finally{if(mysqlStarted)try{await toggleService('mysql')}catch{}}}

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
   case 'database':return databaseStudio(runtime,request);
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
      if(!request.signature||current.signature!==request.signature)throw Error('Controleer opnieuw welke gegevens worden verplaatst.');
      if(current.projectIds.some(id=>before.shares.some(s=>s.projectId===id&&s.status==='active')))throw Error('Stop eerst de gedeelde links van deze website.');
      for(const id of current.projectIds)await stopServer(id);
      previews.delete(request.id);
     }
     if(start&&!before.settings.simulationMode&&(request.action==='restore'||runtime.projectRemovalPlan(request.id).databaseNames.length))await ensureService('mysql');
     return await trash(runtime,request);
    }finally{
     try{if(start&&runtime.snapshot().services.find(s=>s.id==='mysql')?.status==='running')await toggleService('mysql')}finally{removing=false}
    }
   }
   case 'projects':return projectLab(runtime,request);
   case 'workbench':return workbench(runtime,request);
   case 'delivery':return delivery(runtime,request);
   case 'overview':if(request.action==='rendered'){rendered=true;return true}return overview(runtime,request);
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
  ipcMain.handle('safe-change:rollback',async(_,id:string)=>{const change=runtime.getSafeChange(id);if(!change)throw new Error('Veilige wijziging niet gevonden.');const answer=await dialog.showMessageBox(win!,{type:'warning',title:'Wijziging terugdraaien',message:`${change.label} terugdraaien?`,detail:'LocalDeck stopt zo nodig afhankelijke services, herstelt de vorige configuratie en voert daarna een gezondheidscontrole uit.',buttons:['Annuleren','Veilig terugdraaien'],defaultId:0,cancelId:0});return answer.response===1?rollbackSafeChange(id):runtime.snapshot()});
 ipcMain.handle('runtime:mode',(_,mode:RuntimeMode)=>setRuntimeMode(mode));
 ipcMain.handle('runtime:repair',async()=>{await runtime.repairRuntime();return configureProjectRouting()});
 ipcMain.handle('runtime:install',async()=>{const state=await runtime.installRuntime(installerScript('install-runtime.ps1'),bundledPackagesPath());if(state.settings.backupSchedule!=='off')await runPowerShell(installerScript('configure-backups.ps1'),['-RuntimeDir',state.settings.dataDirectory,'-Schedule',state.settings.backupSchedule]);await configureProjectRouting();if(state.settings.runtimeMode==='windows-service'){stopEmbeddedWebControl();await serviceCommand('Install');return runtime.refreshServiceStates()}return runtime.snapshot()});
 ipcMain.handle('diagnostics:run',()=>runtime.runDiagnostics());
 ipcMain.handle('diagnostics:export',async()=>{const result=await dialog.showSaveDialog({defaultPath:`LocalDeck-diagnose-${new Date().toISOString().slice(0,10)}.json`,filters:[{name:'JSON rapport',extensions:['json']}]});return result.canceled?runtime.snapshot():runtime.exportDiagnostics(result.filePath!)});
 ipcMain.handle('diagnostics:bundle',async()=>{const result=await dialog.showSaveDialog({defaultPath:`LocalDeck-support-${new Date().toISOString().slice(0,10)}.zip`,filters:[{name:'LocalDeck supportbundel',extensions:['zip']}]});if(result.canceled)return runtime.snapshot();await runPowerShell(installerScript('export-support-bundle.ps1'),['-RuntimeDir',runtime.snapshot().settings.dataDirectory,'-OutputFile',result.filePath!]);shell.showItemInFolder(result.filePath!);return runtime.snapshot()});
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
 ipcMain.handle('workspace:export',async()=>{const state=runtime.snapshot();if(state.databases.length&&!state.settings.simulationMode)await ensureService('mysql');for(const database of state.databases)runtime.backupDatabase(database.id);const result=await dialog.showSaveDialog({defaultPath:`LocalDeck-Werkruimte-${new Date().toISOString().slice(0,10)}.zip`,filters:[{name:'LocalDeck werkruimte',extensions:['zip']}]});if(result.canceled)return runtime.snapshot();await runPowerShell(installerScript('export-workspace.ps1'),['-RuntimeDir',state.settings.dataDirectory,'-ProjectsDir',state.settings.projectsDirectory,'-OutputFile',result.filePath!]);shell.showItemInFolder(result.filePath!);return runtime.snapshot()});
 ipcMain.handle('workspace:import',async()=>{const archive=await dialog.showOpenDialog({title:'Selecteer een LocalDeck-werkruimte',filters:[{name:'LocalDeck werkruimte',extensions:['zip']}],properties:['openFile']});if(archive.canceled)return runtime.snapshot();const target=await dialog.showOpenDialog({title:'Kies een lege map voor veilig herstel',properties:['openDirectory','createDirectory']});if(target.canceled)return runtime.snapshot();await runPowerShell(installerScript('import-workspace.ps1'),['-Archive',archive.filePaths[0],'-Destination',target.filePaths[0]]);await shell.openPath(target.filePaths[0]);return runtime.snapshot()});
 ipcMain.handle('project:add',async(_,project)=>{const state=runtime.addProject(project),created=state.projects.at(-1);if(created)await ensureProjectDomain(created.domain);return runtime.snapshot()});
 ipcMain.handle('project:clone',async(_,repositoryUrl:string,parentDirectory:string,name?:string)=>{const state=await runtime.cloneProject(repositoryUrl,parentDirectory,name),created=state.projects.at(-1);if(created)await ensureProjectDomain(created.domain);return runtime.snapshot()});
 ipcMain.handle('project:bootstrap',async(_,id:string)=>{if(!runtime.snapshot().settings.simulationMode)await ensureService('mysql');return runtime.bootstrapProject(id)});
 ipcMain.handle('project:branch:create',async(_,id:string,branch:string)=>{const state=runtime.createBranchEnvironment(id,branch),created=state.projects.find(project=>project.parentProjectId===id&&project.branch===branch);if(created)await ensureProjectDomain(created.domain);return runtime.snapshot()});
 ipcMain.handle('project:branch:remove',async(_,id:string)=>{const environment=runtime.snapshot().branchEnvironments.find(item=>item.id===id);if(!environment)throw new Error('Branchomgeving niet gevonden.');const answer=await dialog.showMessageBox(win!,{type:'warning',title:'Branchomgeving verwijderen',message:`Omgeving ${environment.branch} verwijderen?`,detail:'De geïsoleerde werkmap wordt verwijderd. Je kunt de database bewaren of eveneens verwijderen.',buttons:['Annuleren','Verwijder, bewaar database','Verwijder inclusief database'],defaultId:0,cancelId:0});return answer.response===0?runtime.snapshot():runtime.removeBranchEnvironment(id,answer.response===1)});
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
 ipcMain.handle('project:scaffold',async(_,project:{name:string;parentDir:string;domain:string;phpVersion:string;template:'php'|'wordpress'|'laravel'|'symfony'|'drupal'})=>{const slug=project.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');if(!slug)throw new Error('Kies een geldige projectnaam.');await runPowerShell(installerScript('scaffold-project.ps1'),['-RuntimeDir',runtime.snapshot().settings.dataDirectory,'-Template',project.template,'-ParentDir',project.parentDir,'-Slug',slug]);const projectPath=path.join(project.parentDir,slug),state=runtime.addProject({name:project.name,path:projectPath,documentRoot:['laravel','symfony','drupal'].includes(project.template)?path.join(projectPath,'public'):projectPath,domain:project.domain,phpVersion:project.phpVersion,secure:true,template:project.template==='php'?'custom':project.template}),created=state.projects.at(-1);if(created)await ensureProjectDomain(created.domain);return runtime.snapshot()});
 ipcMain.handle('project:xampp',async()=>{const result=await dialog.showOpenDialog({title:'Selecteer de XAMPP-map',properties:['openDirectory']});if(result.canceled)return runtime.snapshot();runtime.importXampp(result.filePaths[0]);await configureProjectRouting();return runtime.snapshot()});
 ipcMain.handle('project:export',async(_,id:string)=>{const project=runtime.snapshot().projects.find(item=>item.id===id);if(!project)throw new Error('Project niet gevonden.');const result=await dialog.showSaveDialog({defaultPath:`${project.name.replace(/[^a-z0-9-_]+/gi,'-')}.localdeck.zip`,filters:[{name:'LocalDeck project',extensions:['zip']}]});if(result.canceled)return runtime.snapshot();await runPowerShell(installerScript('export-project.ps1'),['-ProjectDir',project.path,'-OutputFile',result.filePath!,'-Metadata',JSON.stringify({name:project.name,domain:project.domain,phpVersion:project.phpVersion,documentRoot:project.documentRoot,template:project.template,exportedAt:new Date().toISOString()})]);runtime.setUpdate({});return runtime.snapshot()});
 async function changeWebsite(event:Electron.IpcMainInvokeEvent,id:string,signature:string,confirmation?:string){
  trusted(event);
  const approved=previews.get(id),forget=confirmation===undefined;
  if(!approved||!signature||approved.signature!==signature)throw Error('Controleer eerst welke gegevens worden verwijderd.');
  if(forget&&!approved.missing||!forget&&confirmation!==approved.name)throw Error('Controleer de map en de naam van de website.');
  if(!forget&&approved.sharedDatabases.length)throw Error('Deze database wordt gedeeld met een andere website.');
  if(!forget&&approved.missing&&approved.present===null)throw Error('Controleer eerst de database.');
  const initialPlan=runtime.projectRemovalPlan(id);
  previews.delete(id);removing=true;
  const initialState=runtime.snapshot(),mysqlWasRunning=initialState.services.find(item=>item.id==='mysql')?.status==='running';let mysqlStartedForRemoval=false;
  try{
   if(!forget&&initialPlan.databaseNames.length&&!initialState.settings.simulationMode){await ensureService('mysql');mysqlStartedForRemoval=!mysqlWasRunning&&runtime.snapshot().services.find(item=>item.id==='mysql')?.status==='running'}
   const current=await webFolders.preview(id);
   if(current.signature!==signature||current.missing!==approved.missing||(!forget&&(current.present===null||approved.present!==null&&JSON.stringify(current.present)!==JSON.stringify(approved.present))))throw Error('De map of database is gewijzigd. Controleer het overzicht opnieuw.');
   for(const projectId of current.projectIds)await stopServer(projectId);
   const plan=runtime.projectRemovalPlan(id);for(const share of runtime.snapshot().shares.filter(item=>plan.projectIds.has(item.projectId))){const active=lanShares.get(share.id);if(active){clearTimeout(active.timer);active.server.close();lanShares.delete(share.id)}}
   const before=runtime.snapshot(),apacheWasRunning=before.services.find(item=>item.id==='apache')?.status==='running',windowsService=before.settings.runtimeMode==='windows-service'&&!before.settings.simulationMode;
   if(apacheWasRunning){if(windowsService)await serviceCommand('Stop','apache');else await runtime.toggleService('apache')}
   try{
    if(forget)runtime.forgetMissingProject(id,signature);
    else runtime.removeProject(id,confirmation,signature);
    if(!forget&&!before.settings.simulationMode&&!releaseInfo.localOnly){
     await runPowerShell(installerScript('configure-hosts.ps1'),['-RuntimeDir',before.settings.dataDirectory]);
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
 ipcMain.handle('project:open',async(_,id:string,kind:'site'|'folder'|'terminal'|'code'|'developer')=>{const project=runtime.snapshot().projects.find(item=>item.id===id);if(!project)throw new Error('Project niet gevonden.');if(siteFolderStatus(project.path)==='missing')throw Error('De websitemap ontbreekt. Ga naar Websites om de koppelingen te controleren.');runtime.touchProject(id);if(kind==='folder')return shell.openPath(project.path);if(kind==='site'||kind==='developer'){for(const dependency of runtime.servicesForProject(project.id))await ensureService(dependency);await ensureProjectDomain(project.domain);return shell.openExternal(projectUrl(project,kind==='developer'))}if(kind==='code')return shell.openExternal(`vscode://file/${project.path.replace(/\\/g,'/')}`);spawn('wt.exe',['-d',project.path],{cwd:project.path,windowsHide:true,shell:false,detached:true,stdio:'ignore'}).unref()});
  ipcMain.handle('project:profile',(_,id:string,patch:Partial<ProjectProfile>)=>changeProjectProfile(id,patch));
 ipcMain.handle('project:php-version',async(_,id:string,version:string)=>{const state=runtime.setProjectPhpVersion(id,version);if(state.settings.runtimeMode==='windows-service'&&!state.settings.simulationMode)await serviceCommand('Refresh','php');return runtime.snapshot()});
 ipcMain.handle('project:manifest:write',(_,id:string)=>runtime.writeProjectManifest(id));
 ipcMain.handle('project:manifest:import',async()=>{const result=await dialog.showOpenDialog({title:'Selecteer een LocalDeck-blueprint',filters:[{name:'LocalDeck projectprofiel',extensions:['json','yml','yaml']}],properties:['openFile']});if(result.canceled)return runtime.snapshot();runtime.importProjectManifest(result.filePaths[0]);await configureProjectRouting();return runtime.snapshot()});
 ipcMain.handle('project:legacy',async(_,kind:'xampp'|'wamp'|'laragon')=>{const result=await dialog.showOpenDialog({title:`Selecteer de ${kind.toUpperCase()}-map`,properties:['openDirectory']});if(result.canceled)return runtime.snapshot();runtime.importLegacy(result.filePaths[0],kind);await configureProjectRouting();return runtime.snapshot()});
 ipcMain.handle('snapshot:create',async(_,projectId:string,description='')=>{const project=runtime.snapshot().projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');const mailWasRunning=runtime.snapshot().services.find(item=>item.id==='mail')?.status==='running';if(mailWasRunning)await toggleService('mail');try{const id=randomUUID(),metadata=path.join(runtime.snapshot().settings.dataDirectory,'snapshots',`${id}.snapshot.json`);await runPowerShell(installerScript('snapshot-project.ps1'),['-RuntimeDir',runtime.snapshot().settings.dataDirectory,'-ProjectDir',project.path,'-ProjectId',project.id,'-ProjectName',project.name,'-SnapshotId',id,'-DatabaseName',project.profile?.databaseName||'','-Description',description]);return runtime.registerSnapshot(metadata)}finally{if(mailWasRunning)await toggleService('mail')}});
 ipcMain.handle('snapshot:restore',async(_,id:string)=>{const snapshot=runtime.snapshot().snapshots.find(item=>item.id===id);if(!snapshot)throw new Error('Snapshot niet gevonden.');const project=runtime.snapshot().projects.find(item=>item.id===snapshot.projectId);if(!project)throw new Error('Het bijbehorende project bestaat niet meer.');const answer=await dialog.showMessageBox(win!,{type:'warning',title:'Time Machine herstellen',message:`${project.name} terugzetten?`,detail:'Projectbestanden en de projectdatabase worden hersteld. Als de snapshot lokale mail bevat, wordt ook de Mailpit-inbox teruggezet. Maak zo nodig eerst een nieuwe snapshot.',buttons:['Annuleren','Herstellen'],defaultId:0,cancelId:0});if(answer.response!==1)return runtime.snapshot();const mailWasRunning=runtime.snapshot().services.find(item=>item.id==='mail')?.status==='running';if(mailWasRunning)await toggleService('mail');try{await runPowerShell(installerScript('restore-snapshot.ps1'),['-RuntimeDir',runtime.snapshot().settings.dataDirectory,'-SnapshotFile',snapshot.file,'-ProjectDir',project.path,'-DatabaseName',project.profile?.databaseName||'']);runtime.runProjectDoctor(project.id);return runtime.snapshot()}finally{if(mailWasRunning)await toggleService('mail')}});
 ipcMain.handle('snapshot:delete',(_,id:string)=>runtime.deleteSnapshot(id));ipcMain.handle('snapshot:refresh',()=>runtime.refreshSnapshots());
  ipcMain.handle('task:add',(_,task)=>runtime.addTask(task));ipcMain.handle('task:delete',(_,id:string)=>runtime.deleteTask(id));ipcMain.handle('task:run',(_,projectId:string,taskId:string)=>runtime.runTask(projectId,taskId));
  ipcMain.handle('worker:save',(_,worker)=>runtime.saveWorker(worker));ipcMain.handle('worker:start',(_,id:string)=>runtime.startWorker(id));ipcMain.handle('worker:stop',(_,id:string)=>runtime.stopWorker(id));ipcMain.handle('worker:delete',(_,id:string)=>runtime.deleteWorker(id));
 ipcMain.handle('settings:update',async(_,patch)=>{
  if(releaseInfo.localOnly&&['startWithWindows','dnsMode','backupSchedule','runtimeMode'].some(k=>k in patch))throw Error('Systeemwijzigingen zijn uitgeschakeld in deze lokale test.');
  const old=runtime.snapshot().settings,state=runtime.updateSettings(patch);
  if('startWithWindows'in patch)app.setLoginItemSettings({openAtLogin:Boolean(patch.startWithWindows),path:process.execPath});
  if((patch.webControlPort!==undefined||patch.webControlEnabled!==undefined)&&state.settings.runtimeMode==='application'){stopEmbeddedWebControl();await startEmbeddedWebControl()}
  if(patch.dnsMode!==undefined&&state.installation.status==='installed'){
   if(patch.dnsMode==='local-dns'){await runPowerShell(installerScript('configure-dns.ps1'),['-RuntimeDir',state.settings.dataDirectory,'-Action','Enable']);if(state.settings.runtimeMode==='windows-service')await serviceCommand('Install','dns');else await startEmbeddedDns()}
   else{await runPowerShell(installerScript('configure-dns.ps1'),['-RuntimeDir',state.settings.dataDirectory,'-Action','Disable']);if(state.settings.runtimeMode==='windows-service')await serviceCommand('Uninstall','dns');else stopEmbeddedDns();await runPowerShell(installerScript('configure-hosts.ps1'),['-RuntimeDir',state.settings.dataDirectory])}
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
 ipcMain.handle('database:delete',(_,id)=>runtime.deleteDatabase(id));
 ipcMain.handle('database:refresh',()=>runtime.syncDatabases());
 ipcMain.handle('database:import',async(_,id)=>{const result=await dialog.showOpenDialog({filters:[{name:'SQL database',extensions:['sql']}],properties:['openFile']});return result.canceled?runtime.snapshot():runtime.importDatabase(id,result.filePaths[0])});
 ipcMain.handle('database:import:safe',async(_,id:string)=>{const database=runtime.snapshot().databases.find(item=>item.id===id);if(!database)throw new Error('Database niet gevonden.');const result=await dialog.showOpenDialog({title:'Selecteer een productie-SQL-dump',filters:[{name:'SQL database',extensions:['sql']}],properties:['openFile']});if(result.canceled)return runtime.snapshot();const answer=await dialog.showMessageBox(win!,{type:'warning',title:'Veilige productie-import',message:`Importeren in ${database.name} en direct anonimiseren?`,detail:'LocalDeck maakt eerst een back-up van de huidige database. Daarna wordt de dump geïmporteerd en worden herkenbare persoonsgegevens en tokens onomkeerbaar vervangen.',buttons:['Annuleren','Back-up, import en anonimiseer'],defaultId:0,cancelId:0});return answer.response===1?runtime.importDatabaseSanitized(id,result.filePaths[0]):runtime.snapshot()});
 ipcMain.handle('database:export',async(_,id)=>{const db=runtime.snapshot().databases.find(item=>item.id===id),result=await dialog.showSaveDialog({defaultPath:`${db?.name??'database'}.sql`,filters:[{name:'SQL database',extensions:['sql']}]});return result.canceled?runtime.snapshot():runtime.exportDatabase(id,result.filePath!)});
 ipcMain.handle('database:backup',(_,id)=>runtime.backupDatabase(id));ipcMain.handle('database:restore',(_,id)=>runtime.restoreBackup(id));ipcMain.handle('database:backups',()=>runtime.refreshBackups());
 ipcMain.handle('database:schema:compare',(_,leftId:string,rightId:string)=>runtime.compareDatabaseSchemas(leftId,rightId));
 ipcMain.handle('database:users',()=>runtime.getDatabaseUsers());
 ipcMain.handle('database:user:create',(_,databaseId:string,username:string,password:string)=>runtime.createDatabaseUser(databaseId,username,password));
 ipcMain.handle('database:user:delete',async(_,username:string,host:string)=>{const answer=await dialog.showMessageBox(win!,{type:'warning',title:'Databasegebruiker verwijderen',message:`${username}@${host} verwijderen?`,detail:'Alle rechten voor deze lokale gebruiker vervallen onmiddellijk.',buttons:['Annuleren','Verwijderen'],defaultId:0,cancelId:0});return answer.response===1?runtime.deleteDatabaseUser(username,host):runtime.snapshot()});
 ipcMain.handle('database:testdata',(_,id:string,table:string,count:number)=>runtime.generateTestData(id,table,count));
 ipcMain.handle('database:anonymize',async(_,id:string)=>{const database=runtime.snapshot().databases.find(item=>item.id===id);if(!database)throw new Error('Database niet gevonden.');const answer=await dialog.showMessageBox(win!,{type:'warning',title:'Database anonimiseren',message:`Persoonsgegevens in ${database.name} anonimiseren?`,detail:'LocalDeck maakt eerst automatisch een volledige SQL-back-up. Daarna worden herkenbare naam-, adres-, telefoon- en e-mailkolommen onomkeerbaar vervangen.',buttons:['Annuleren','Back-up maken en anonimiseren'],defaultId:0,cancelId:0});return answer.response===1?runtime.anonymizeDatabase(id):runtime.snapshot()});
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
 ipcMain.handle('framework:run',async(_,projectId:string,actionId:string)=>{const action=runtime.getFrameworkActions(projectId).find(item=>item.id===actionId);if(!action)throw new Error('Frameworkactie niet gevonden.');if(action.destructive){const answer=await dialog.showMessageBox(win!,{type:'warning',title:'Frameworkactie bevestigen',message:`${action.name} uitvoeren?`,detail:`${action.description} Maak zo nodig eerst een snapshot.`,buttons:['Annuleren','Uitvoeren'],defaultId:0,cancelId:0});if(answer.response!==1)return runtime.snapshot()}return runtime.runFrameworkAction(projectId,actionId)});
 ipcMain.handle('project:xdebug',(_,projectId:string,mode:ProjectProfile['xdebugMode'])=>runtime.setProjectXdebug(projectId,mode));
 ipcMain.handle('share:start',async(_,projectId:string,durationMinutes=30)=>{if(!runtime.snapshot().settings.lanSharingEnabled)throw new Error('Schakel LAN-delen eerst in bij Instellingen.');const project=runtime.snapshot().projects.find(item=>item.id===projectId);if(!project)throw new Error('Project niet gevonden.');if(runtime.snapshot().settings.simulationMode)throw new Error('Installeer eerst de native runtime om een project te delen.');await ensureService('php');await ensureService('apache');const targetPort=project.profile?.isolated&&project.profile.httpPort?project.profile.httpPort:runtime.snapshot().services.find(item=>item.id==='apache')!.port,{server,session}=await startLanShare(project,targetPort,Math.min(120,Math.max(5,Number(durationMinutes)||30)));session.qrDataUrl=await QRCode.toDataURL(session.url,{width:320,margin:1,errorCorrectionLevel:'M'});const timer=setTimeout(()=>{server.close();lanShares.delete(session.id);runtime.expireShares()},new Date(session.expiresAt).getTime()-Date.now());lanShares.set(session.id,{server,timer});clipboard.writeText(session.url);return runtime.registerShare(session)});
 ipcMain.handle('share:stop',(_,id:string)=>{const active=lanShares.get(id);if(active){clearTimeout(active.timer);active.server.close();lanShares.delete(id)}return runtime.stopShare(id)});
 ipcMain.handle('share:copy',(_,id:string)=>{const session=runtime.snapshot().shares.find(item=>item.id===id);if(!session)throw new Error('Deelsessie niet gevonden.');clipboard.writeText(session.url);return runtime.snapshot()});
 ipcMain.handle('integration:copy-mcp',()=>{if(!runtime.snapshot().settings.mcpEnabled)throw new Error('Schakel de lokale MCP-integratie eerst in bij Instellingen.');clipboard.writeText(JSON.stringify({mcpServers:{localdeck:{command:process.execPath,args:['--localdeck-mcp',`--localdeck-runtime-dir=${runtime.snapshot().settings.dataDirectory}`]} }},null,2));runtime.setUpdate({});return runtime.snapshot()});
 ipcMain.handle('integration:copy-cli',()=>{clipboard.writeText(`"${process.execPath}" --localdeck-cli=status --localdeck-runtime-dir="${runtime.snapshot().settings.dataDirectory}"`);runtime.setUpdate({});return runtime.snapshot()});
 ipcMain.handle('secret:save',(_,key:string,value:string,projectId?:string)=>runtime.saveSecret(key,value,projectId));
 ipcMain.handle('secret:delete',(_,id:string)=>runtime.deleteSecret(id));
 ipcMain.handle('devdrive:detect',()=>runtime.detectDevDrive());
  ipcMain.handle('component:import',async()=>{const settings=runtime.snapshot().settings;if(!settings.trustedPackPublisher.trim())throw new Error('Vul eerst de exacte vertrouwde componentuitgever in bij Instellingen.');const result=await dialog.showOpenDialog({title:'Ondertekend LocalDeck-componentpakket importeren',filters:[{name:'LocalDeck componentpack',extensions:['ldpack']}],properties:['openFile']});if(result.canceled)return runtime.snapshot();const output=await runPowerShell(installerScript('import-component-pack.ps1'),['-PackFile',result.filePaths[0],'-RuntimeDir',settings.dataDirectory,'-TrustedPublisher',settings.trustedPackPublisher]);let pack;try{pack=JSON.parse(output)}catch{throw new Error('Het componentpakket gaf geen geldige installatie-informatie terug.')}return runtime.registerComponentPack(pack)});
  ipcMain.handle('component:inspect',async()=>{const result=await dialog.showOpenDialog({title:'Componentpack inspecteren zonder uitpakken',filters:[{name:'LocalDeck componentpack',extensions:['ldpack','zip']}],properties:['openFile']});return result.canceled?runtime.snapshot():runtime.inspectComponentPack(result.filePaths[0])});
  ipcMain.handle('api:import',async()=>{const result=await dialog.showOpenDialog({title:'OpenAPI-document importeren',filters:[{name:'OpenAPI',extensions:['json','yaml','yml']}],properties:['openFile']});return result.canceled?runtime.snapshot():runtime.importApiWorkspace(result.filePaths[0])});
  ipcMain.handle('api:save',(_,workspace)=>runtime.saveApiWorkspace(workspace));ipcMain.handle('api:delete',(_,id:string)=>runtime.deleteApiWorkspace(id));ipcMain.handle('api:run',(_,workspaceId:string,endpointId:string,body:string)=>runApiRequest(workspaceId,endpointId,body));ipcMain.handle('api:fixture',(_,workspaceId:string,endpointId:string)=>runtime.apiFixture(workspaceId,endpointId));
  ipcMain.handle('webhook:create',(_,name:string)=>runtime.createWebhookEndpoint(name));ipcMain.handle('webhook:delete',(_,id:string)=>runtime.deleteWebhookEndpoint(id));ipcMain.handle('webhook:replay',(_,eventId:string,targetUrl:string)=>replayWebhook(eventId,targetUrl));
  ipcMain.handle('replay:save',(_,capture)=>runtime.saveReplayCapture(capture));ipcMain.handle('replay:run',(_,id:string)=>replayCapture(id));ipcMain.handle('replay:delete',(_,id:string)=>runtime.deleteReplayCapture(id));
 ipcMain.handle('runtime:offline:refresh',()=>runtime.refreshOfflineRuntime());
 ipcMain.handle('runtime:packages:verify',()=>{runtime.refreshRuntimePackages(true);return runtime.assessReleaseReadiness(true)});
 ipcMain.handle('release:readiness',()=>runtime.assessReleaseReadiness(true));
 ipcMain.handle('release:full-check',async()=>{await runtime.refreshServiceStates();await runtime.runDiagnostics();runtime.refreshRuntimePackages(true);runtime.scanSecurity();runtime.runProjectDoctor();return runtime.assessReleaseReadiness(true)});
 ipcMain.handle('runtime:offline:import',async()=>{const result=await dialog.showOpenDialog({title:'Selecteer een LocalDeck offline-runtimemap',properties:['openDirectory']});return result.canceled?runtime.snapshot():runtime.importOfflineRuntime(result.filePaths[0])});
 ipcMain.handle('runtime:offline:export',async()=>{const result=await dialog.showOpenDialog({title:'Kies een map voor het offline-runtimepakket',properties:['openDirectory','createDirectory']});return result.canceled?runtime.snapshot():runtime.exportOfflineRuntime(result.filePaths[0])});
 ipcMain.handle('runtime:offline:prepare',async()=>{const result=await dialog.showOpenDialog({title:'Kies een map voor een kopie van de ingebouwde runtimepakketten',properties:['openDirectory','createDirectory']});return result.canceled?runtime.snapshot():runtime.exportOfflineRuntime(result.filePaths[0])});
 ipcMain.handle('tool:open',async(_,tool:ServiceId|'webcontrol',databaseId?:string)=>{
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
 ipcMain.handle('updates:website',async()=>{
  const {update,settings}=runtime.snapshot();
  const version=update.latestVersion;
  const url=update.source==='github'&&version&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)?`${GITHUB_RELEASES_URL}/tag/v${version}`:update.status==='error'||settings.folderMode&&update.status==='available'&&!update.portable?GITHUB_RELEASES_URL:new URL('updates.php',LOCALDECK_WEBSITE_URL).toString();
  await shell.openExternal(url);return runtime.snapshot();
 });
 ipcMain.handle('update:check',(_,manual:boolean)=>checkUpdates(manual));
 ipcMain.handle('trust:center',(_,action:unknown)=>trustCenter(action));
 ipcMain.handle('update:download',async()=>{
  if(storeBuild||recovering||pendingUpdate)throw Error('LocalDeck Trust: download unavailable.');
  const {update,settings}=runtime.snapshot(),version=update.latestVersion;
  if(update.status!=='available'||!version||!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)||compareVersions(version,app.getVersion())<=0)throw new Error('Er is geen gecontroleerde update beschikbaar.');
  // Never authorize an installation from cached settings or a prior channel check.
  const fresh=await resolveUpdateManifest(settings.updateFeedUrl||process.env.LOCALDECK_UPDATE_URL||'',settings.updateChannel,net.fetch,settings.folderMode?app.getVersion():undefined);
  if(!fresh.verifiedTrust || fresh.version!==version || !update.trust ||
    fresh.verifiedTrust.sourceCommit!==update.trust.sourceCommit ||
    (settings.folderMode ? fresh.portable?.sha256!==update.portable?.sha256 : fresh.sha256!==update.sha256))
      throw Error('LocalDeck Trust: de release is gewijzigd. Controleer opnieuw.');
  await policyFor(version);
  if(settings.folderMode){
   if(settings.requireSignedUpdates)throw new Error('Ondertekende updates zijn verplicht. Een ZIP kan niet op Authenticode worden gecontroleerd.');
   if(!update.portable)throw new Error('De updatebron biedt geen gecontroleerde ZIP aan voor deze uitgepakte installatie. Bekijk de release voor details.');
   const delta=fresh.delta,zip=delta??fresh.portable!;
   const destination=await downloadVerifiedUpdate(zip.downloadUrl,zip.sha256,`LocalDeck-${version}-Windows-x64${delta?'-patch':''}.zip`,'zip',false,app.getPath('downloads'),zip.packageBytes);
   if(!folderModeRoot)throw Error('De lokale map is niet beschikbaar.');
   await policyFor(version);
   const launch=await prepareFolderUpdate(runtime,folderModeRoot,destination,zip.sha256,version,!!delta);
   if(launch){
    const backup=await prepareUpdateRecoveryPoint(version);
    runtime.stageAtomicUpdate(version,destination,backup);
    pendingUpdate=launch;setImmediate(()=>app.quit());
   }
   return runtime.dismissUpdate();
  }
  if(!update.downloadUrl||!update.sha256)throw new Error('Er is geen gecontroleerde installer beschikbaar.');
  if(settings.requireSignedUpdates&&fresh.signed===false)throw new Error('Ondertekende updates zijn verplicht. Deze installer is niet ondertekend.');
  const atomic=settings.atomicUpdates,recovery=atomic?await prepareUpdateRecoveryPoint(version):undefined,staging=atomic?path.join(settings.dataDirectory,'updates','staging'):app.getPath('downloads');
  const destination=await downloadVerifiedUpdate(fresh.downloadUrl,fresh.sha256,`LocalDeck-${version}-Windows-Setup-x64.exe`,'exe',fresh.signed===true,staging,fresh.packageBytes);
  await policyFor(version);
  if(atomic)runtime.stageAtomicUpdate(version,destination,recovery);
  shell.showItemInFolder(destination);return runtime.dismissUpdate();
 });
 ipcMain.handle('update:rollback',async()=>{await trustCenter('rollback');return runtime.snapshot()});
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
      void dialog.showMessageBox(win,{type:'warning',title:'LocalDeck Trust 2.0',message:en?'Application files differ. Open Updates to inspect and repair.':'Programmabestanden wijken af. Open Updates om te controleren en herstellen.',detail:scan.issues.slice(0,5).map(i=>i.file).join('\n')});
     }
    }).catch(()=>console.warn('Trust: scan unavailable.')),2500);
   }
   runtime=new RuntimeManager(runtimeDirectory(),runtimeOptions());runtime.beginSession();registerIpc();createWindow();createTray();await startEmbeddedWebControl();try{await startEmbeddedDns()}catch(error){console.warn('Lokale DNS kon niet starten:',error)}if(runtime.snapshot().settings.runtimeMode==='windows-service'&&runtime.snapshot().installation.status==='installed'){void runtime.refreshServiceStates();setInterval(()=>{runtime.reloadPersistedState();void runtime.refreshServiceStates()},3000)}else {await runtime.recoverFromCrash();let checking=false;setInterval(async()=>{if(checking||closing||runtime.snapshot().settings.simulationMode)return;checking=true;try{await runtime.refreshServiceStates()}catch(e){console.warn('Services:',e)}finally{checking=false}},9500)}runtime.detectDevDrive();setInterval(()=>void runtime.applyResourcePolicy(),15_000);setTimeout(()=>void confirmHealthyStart().catch(err=>console.warn('Startcontrole:',err)),8000);if(runtime.snapshot().settings.autoUpdateCheck)setTimeout(()=>void checkUpdates(false),3500);if(runtime.snapshot().settings.securityScanOnStart)setTimeout(()=>runtime.scanSecurity(),4500);
  });
}
 let closing=false, finished=false;
 app.on('before-quit',event=>{
  if(finished||!runtime||headlessInvocation)return;
  event.preventDefault();
  if(closing)return;
  closing=true;quitting=true;
  void (async()=>{
   try {
    await stopWorkbench();
    await runtime.shutdown();
    if(pendingUpdate){const launch=pendingUpdate;pendingUpdate=undefined;await launch()}
    stopEmbeddedWebControl();stopEmbeddedDns();
    for(const share of lanShares.values()){clearTimeout(share.timer);share.server.close()}
    lanShares.clear();finished=true;app.quit();
   }catch(error){
    closing=false;quitting=false;pendingUpdate=undefined;
    if(!win||win.isDestroyed())createWindow();else win.show();
    dialog.showErrorBox('LocalDeck · Afsluiten onderbroken',error instanceof Error?error.message:String(error));
   }
  })();
 });
app.on('window-all-closed',()=>{if(!runtime?.snapshot().settings.minimizeToTray)app.quit()});
