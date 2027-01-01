import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {existsSync,renameSync,lstatSync} from 'node:fs';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import type {RuntimeManager} from './runtime.js';
import type {AppState,Project} from './types.js';
import {siteTargets,plainPath,projectDatabases,privateSitesRoot} from './removal-safety.js';
import {collect,component,pack,readBounded,unpack,type Archive} from './capsule-format.js';
import {authentic,dump,freshDatabase} from './capsule-db.js';

const filters=[{name:'LocalDeck',extensions:['localdeck']}];
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const trust=new WeakMap<RuntimeManager,{token:string;file:string;fingerprint:string;expires:number}>();
const active=new WeakSet<RuntimeManager>();
const conflict=()=>new Error('Map of domein bestaat al / Folder or domain already exists');
const privateConfig='localdeck-connection.json';
const dbConfigError=()=>new Error('Controleer database-instellingen. Gebruik een gekoppelde MySQL-database en .env of standaard WordPress. / Check database settings. Use a linked MySQL database and .env or standard WordPress.');

function targets(state:AppState,project:Project){
  const {projectsDirectory:sites,dataDirectory:data,folderMode}=state.settings;
  return siteTargets(state,[project],new Set([project.id]),data,sites,sites,folderMode);
}
export async function capture(runtime:RuntimeManager,state:AppState,id:string){
  const project=state.projects.find(p=>p.id===id);
  if(!project)throw new Error('Kies een website / Select a site');
  // Only the file-only built-ins travel with the site. An installed app's
  // dedicated credentials or Docker endpoint must not point back to the source.
  // Standard, unmanaged WordPress sites still use the config rewrite below.
  if(project.installedApps?.some(a=>a.database||a.nextcloud||!['portfolio','knowledge','board'].includes(a.kind)))
    throw Error('Projectkopieën ondersteunen nog geen geïnstalleerde toepassingen met een eigen database of Docker-opslag. / Project copies cannot include installed apps with their own database or Docker storage.');
  const {paths:[site],dataPaths:[privateRoot]}=targets(state,project);
  if(project.siteDataDirectory&&!privateRoot)throw new Error('Privémap ontbreekt / Private folder is missing');
  const profile=project.profile,env=profile?.env||{};
  const {databaseNames}=projectDatabases(state,[project],new Set([id]));
  if(databaseNames.length>1)throw Error('Een projectkopie ondersteunt maar één database. / Project copies can only contain one database.');
  const [database]=databaseNames;
  if(!database&&(profile?.databaseName||env.DB_DATABASE||env.DATABASE_URL))throw dbConfigError();
  const result=database?await dump(runtime,state,database):undefined;
  const root=path.relative(site,plainPath(project.documentRoot||site)).split(path.sep).join('/');
  return collect({name:project.name,root,php:project.phpVersion,template:project.template??'custom',
    extensions:profile?.phpExtensions??[],created:new Date().toISOString(),database,
    proof:result?.proof,privateName:project.siteDataDirectory},site,privateRoot,result?.sql);
}

type Login=Awaited<ReturnType<typeof freshDatabase>>;
// Use fresh credentials, salts, known URLs and a capture mailbox. Do not copy wp-config code.
function wordpress(source:string,withSettings:boolean,login:Login|undefined,domain:string,port:number){
  const prefix=source.match(/^\s*\$table_prefix\s*=\s*['"]([a-z0-9_]{1,48})['"]/im)?.[1];
  if(!login||!prefix||!withSettings||/define\s*\(\s*['"]MULTISITE['"]\s*,\s*true/i.test(source))throw dbConfigError();
  return [
    '<?php',
    "define('DB_NAME','"+login.name+"');","define('DB_USER','"+login.user+"');",
    "define('DB_PASSWORD','"+login.password+"');","define('DB_HOST','127.0.0.1:"+login.port+"');",
    "define('DB_CHARSET','utf8mb4');","$table_prefix = '"+prefix+"';",
    "$url = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off' ? 'https://"+domain+":"+String(port+1)+"' : 'http://"+domain+":"+port+"';",
    "define('WP_HOME',$url);","define('WP_SITEURL',$url);","define('WP_ENVIRONMENT_TYPE','local');",
    "define('DISABLE_WP_CRON',true);","define('WP_HTTP_BLOCK_EXTERNAL',true);","define('AUTOMATIC_UPDATER_DISABLED',true);",
    "define('WP_DEBUG',false);","define('WP_CACHE',false);",
    ...['AUTH_KEY','SECURE_AUTH_KEY','LOGGED_IN_KEY','NONCE_KEY','AUTH_SALT','SECURE_AUTH_SALT','LOGGED_IN_SALT','NONCE_SALT']
      .map(key=>"define('"+key+"','"+randomBytes(32).toString('hex')+"');"),
    "if (!defined('ABSPATH')) define('ABSPATH',__DIR__.'/');",
    "if (!function_exists('wp_mail')) { function wp_mail(...$args){ return false; } }",
    "require_once ABSPATH.'wp-settings.php';",''
  ].join('\n');
}

function configure(copy:Archive,slug:string,domain:string,port:number,login:Login|undefined,smtpPort:number){
  const {files,info}=copy;
  const base='site/'+(info.root?info.root+'/':'');
  if(files.get(base+'wp-config.php')){
    const name=base+'wp-config.php',source=files.get(name)!.toString('utf8');
    const original=source.match(/define\s*\(\s*['"]DB_NAME['"]\s*,\s*['"]([a-zA-Z0-9_-]+)['"]/i)?.[1];
    if(!original||original!==info.database)throw dbConfigError();
    files.set(name,Buffer.from(wordpress(source,files.has(base+'wp-settings.php'),login,domain,port)));
    for(const special of ['db.php','object-cache.php','advanced-cache.php'])files.delete(base+'wp-content/'+special);
  }
  // Compiled environment caches can contain the source login and override .env.
  files.delete('site/bootstrap/cache/config.php');files.delete('site/.env.local.php');
  const url='http://'+domain+':'+port;
  const config:Record<string,string>={APP_ENV:'testing',APP_URL:url,MAIL_MAILER:'smtp',MAIL_HOST:'127.0.0.1',
    MAIL_PORT:String(smtpPort),MAIL_USERNAME:'',MAIL_PASSWORD:'',MAIL_URL:'',QUEUE_CONNECTION:'sync',CACHE_STORE:'file',SESSION_DRIVER:'file'};
  if(login)Object.assign(config,{DB_CONNECTION:'mysql',DB_DATABASE:login.name,DB_NAME:login.name,DB_USERNAME:login.user,
    DB_USER:login.user,DB_PASSWORD:login.password,DB_PASS:login.password,DB_HOST:'127.0.0.1',DB_PORT:String(login.port),
    DB_URL:'',DATABASE_URL:'mysql://'+login.user+':'+login.password+'@127.0.0.1:'+login.port+'/'+login.name});
  for(const [name,bytes] of files){
    if(!bytes||!/^site\/\.env(?:\.[a-z0-9_.-]+)?$/i.test(name)||/\.(example|dist|sample)$/i.test(name))continue;
    const source=bytes.toString('utf8').replace(/^\uFEFF/,'');
    if(!login&&/^\s*(?:export\s+)?(?:DB_[A-Z_]+|DATABASE_URL)\s*=/im.test(source))throw dbConfigError();
    const lines=source.split(/\r?\n/).filter(line=>{
      const key=line.match(/^\s*(?:export\s+)?([a-z0-9_]+)\s*=/i)?.[1]?.toUpperCase();
      return !key||(!Object.hasOwn(config,key)&&!key.startsWith('DB_'));
    });
    files.set(name,Buffer.from([...lines,...Object.entries(config).map(([k,v])=>k+'='+v),''].join('\n')));
  }
  if(login&&files.has('site/artisan')&&!files.has('site/.env'))files.set('site/.env',Buffer.from(Object.entries(config).map(([k,v])=>k+'='+v).join('\n')+'\n'));
  for(const [key,body] of files){
    if(!body||!/\.(?:php\d*|phtml|inc|ini|json|ya?ml|conf|config|js)$/i.test(key)||/\/(?:vendor|wp-includes|wp-admin)\//i.test(key)||key==='data/'+privateConfig)continue;
    const text=body.toString('utf8');
    if(info.database&&new RegExp("(['\"=])"+info.database+"(?:['\";]|$)",'i').test(text)&&/mysql|db_name|dbname|database|password|db_user|db_pass/i.test(text))
      throw dbConfigError();
    if(info.privateName&&text.includes(info.privateName)&&!text.includes('\uFFFD')){
      const rewritten=text.split('/data/'+info.privateName+'/').join('/data/'+slug+'/')
        .split('\\data\\'+info.privateName+'\\').join('\\data\\'+slug+'\\');
      if(text!==rewritten)files.set(key,Buffer.from(rewritten));
    }
  }
  // Previous credentials are not copied forward. Custom sites can load the new
  // account from their associated private directory, never from a web manifest.
  if(login){
    const first='data/'+privateConfig;
    if(files.has(first)){
      let managed=false;
      try{managed=JSON.parse(files.get(first)!.toString('utf8')).localdeck===1}catch{}
      if(!managed)throw new Error('Bestandsconflict / File conflict: '+privateConfig);
    }
    files.set(first,Buffer.from(JSON.stringify({localdeck:1,host:'127.0.0.1',port:login.port,database:login.name,
      username:login.user,password:login.password},null,2)));
  }
}

async function materialize(copy:Archive,stage:string,offline:boolean){
  await mkdir(path.join(stage,'site'));
  if(copy.info.privateName||copy.info.database)await mkdir(path.join(stage,'data'));
  for(const [key,body] of copy.files){
    if(key==='mysql.sql'&&!offline)continue;
    const file=path.join(stage,key);
    if(body===null)await mkdir(file);
    else await writeFile(file,body,{flag:'wx',mode:0o600});
  }
}

type CapsuleKind='test'|'acceptance'|'import';
function expected(state:AppState,copy:Archive,slug:string,kind:CapsuleKind){
  if(typeof slug!=='string'||!/^[a-z][a-z0-9-]{0,60}[a-z0-9]$/.test(slug)||!component(slug))
    throw new Error('Kies 2–62 letters, cijfers of streepjes / Use 2–62 lowercase letters, digits or hyphens');
  if(!state.phpVersions.some(v=>v.version===copy.info.php&&v.installed))throw new Error('PHP ontbreekt / Missing PHP '+copy.info.php);
  // Test and acceptance copies stay isolated from the local DNS namespace.
  const domain=slug+(kind==='import'&&state.settings.localDomainSuffix==='local'?'.local':'.localhost');
  const dest=plainPath(path.join(state.settings.projectsDirectory,slug));
  const privateDir=copy.info.privateName||copy.info.database?plainPath(path.join(privateSitesRoot(state.settings.dataDirectory,state.settings.projectsDirectory,state.settings.folderMode),slug)):undefined;
  const candidate:Project={id:randomUUID(),name:slug,createdAt:new Date().toISOString(),path:dest,domain,secure:true,
    documentRoot:path.join(dest,copy.info.root),phpVersion:copy.info.php,template:copy.info.template,siteDataDirectory:privateDir?slug:undefined};
  if(existsSync(dest)||privateDir&&existsSync(privateDir)||state.projects.some(p=>
    p.domain.toLowerCase()===domain||p.localAliases?.some(a=>a.domain.toLowerCase()===domain)))throw conflict();
  targets({...state,projects:[...state.projects,candidate]},candidate);
  return {dest,privateDir,domain,candidate};
}

export async function install(runtime:RuntimeManager,copy:Archive,slug:string,kind:CapsuleKind){
  const state=runtime.snapshot(),data=state.settings.dataDirectory;
  const {dest,privateDir,domain,candidate}=expected(state,copy,slug,kind);
  const used=new Set([state.settings.smtpPort,state.settings.webControlPort,...state.portBindings.map(b=>b.port),
    ...state.services.map(s=>s.port),...state.projects.flatMap(p=>[p.profile?.httpPort,p.profile?.httpsPort])]);
  let port=10080;while(used.has(port)||used.has(port+1))port+=2;
  if(port>=65535)throw new Error('Geen projectpoorten vrij / No project ports available');
  const temp=await mkdtemp(plainPath(path.join(data,'capsule-staging-')));
  let login:Login|undefined,siteMoved=false,dataMoved=false,complete=false;
  try{
    if(copy.info.database)login=await freshDatabase(runtime,state,copy);
    configure(copy,slug,domain,port,login,state.settings.smtpPort||1025);
    await materialize(copy,temp,false);
    if(privateDir)await mkdir(path.dirname(privateDir),{recursive:true});
    // This commit contains no await: discovery cannot race registration.
    const latest=expected(runtime.snapshot(),copy,slug,kind);
    if(latest.domain!==domain||latest.dest!==dest||latest.privateDir!==privateDir)
      throw new Error('Controleer de gewijzigde projectinstellingen / Check the changed project settings');
    if(privateDir){renameSync(path.join(temp,'data'),privateDir);dataMoved=true}
    renameSync(path.join(temp,'site'),dest);siteMoved=true;
    const saved=runtime.addProject({...candidate,profile:{webServer:'apache',phpExtensions:copy.info.extensions,environment:'testing',
      databaseName:login?.name,databaseEngine:'mysql',databaseVersion:'8.4',mailMode:'capture',debugToolbar:false,isolated:true,
      runtimeLocked:true,xdebugMode:'off',schedulerEnabled:false,httpPort:port,httpsPort:port+1,
      env:{APP_ENV:'testing',APP_DEBUG:'false',LOCALDECK_STAGE:kind}}},!!privateDir);
    complete=true;
    const project=saved.projects.find(p=>p.domain===domain)!;
    return {projectId:project.id,domain,database:login?.name,folder:dest,privateDir,port};
  }finally{
    try{
      if(!complete){
        try{
          if(siteMoved)renameSync(dest,path.join(temp,'site'));
          if(dataMoved&&privateDir)renameSync(privateDir,path.join(temp,'data'));
        }finally{login?.rollback()}
      }
    }finally{
      if(lstatSync(plainPath(temp)).isDirectory())await rm(temp,{recursive:true});
    }
  }
}

export async function capsules(runtime:RuntimeManager,request:any){
  if(active.has(runtime))throw new Error('Kopie bezig / Copy in progress');
  active.add(runtime);
  try{
    const state=runtime.snapshot(),data=state.settings.dataDirectory;
    const {action,slug,kind,confirmed,password}=request;
    if(action==='inspect'){
      trust.delete(runtime);
      const {dialog}=await import('electron');
      const chosen=await dialog.showOpenDialog({properties:['openFile'],filters});
      if(chosen.canceled)return {cancelled:true};
      const file=chosen.filePaths[0];
      if(path.extname(file).toLowerCase()!=='.localdeck')throw new Error('Kies een .localdeck-bestand / Select a .localdeck file');
      const raw=await readBounded(file),copy=await unpack(raw,password),token=randomUUID();
      const foreign=!!copy.info.database&&!await authentic(data,copy);
      trust.set(runtime,{token,file,fingerprint:digest(raw),expires:Date.now()+5*60000});
      return {token,foreign,name:copy.info.name,php:copy.info.php,created:copy.info.created,privateData:!!copy.info.privateName,
        database:copy.info.database,files:copy.files.size,bytes:raw.length};
    }
    if(confirmed!==true)throw new Error('Bevestig de actie / Confirm this action');
    if(action==='import'||action==='extract'){
      const preview=trust.get(runtime);
      if(!preview||preview.token!==request.token||Date.now()>preview.expires)throw new Error('Controleer opnieuw / Inspect the capsule again');
      const raw=await readBounded(preview.file);
      if(digest(raw)!==preview.fingerprint)throw new Error('Capsule gewijzigd / Capsule changed');
      const copy=await unpack(raw,password);
      if(action==='extract'){
        // A foreign database is never piped into the host. This recovery copy is
        // detached from all web roots; the user can inspect SQL and code first.
        const folder=await mkdtemp(plainPath(path.join(data,'capsule-offline-')));
        try{await materialize(copy,folder,true)}
        catch(e){await rm(plainPath(folder),{recursive:true});throw e}
        trust.delete(runtime);return {folder,offline:true};
      }
      const result=await install(runtime,copy,slug,'import');
      trust.delete(runtime);return result;
    }
    if(action==='clone'&&['test','acceptance'].includes(kind))return await install(runtime,await capture(runtime,state,request.projectId),slug,kind);
    if(action==='export'){
      const {dialog}=await import('electron');
      const chosen=await dialog.showSaveDialog({defaultPath:'LocalDeck-'+new Date().toISOString().slice(0,10)+'.localdeck',filters});
      if(chosen.canceled||!chosen.filePath)return {cancelled:true};
      const file=plainPath(chosen.filePath);
      const unused=()=>new Error('Kies een nieuwe .localdeck-bestandsnaam / Choose an unused .localdeck file name');
      if(path.extname(file).toLowerCase()!=='.localdeck'||!component(path.basename(file)))throw unused();
      const copy=await capture(runtime,runtime.snapshot(),request.projectId),raw=await pack(copy,password);
      try { await writeFile(plainPath(file),raw,{flag:'wx',mode:0o600}); }
      catch(error){
        if((error as NodeJS.ErrnoException).code==='EEXIST')throw unused();
        throw error;
      }
      return {file,bytes:raw.length,files:copy.files.size,sha256:digest(raw)};
    }
    throw new Error('Onbekende actie / Unknown action');
  }finally{active.delete(runtime)}
}
