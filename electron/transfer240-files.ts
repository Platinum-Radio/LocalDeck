import {lstatSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import path from 'node:path';
import {collect,component,readBounded,type Archive,type Info} from './capsule-format.js';
import {plainPath} from './removal-safety.js';
import {websiteFiles} from './application-archives.js';
import type {AppState,Project} from './types.js';
import type {freshDatabase} from './capsule-db.js';

type Login=Awaited<ReturnType<typeof freshDatabase>>;
const mb=1024**2;
const unsafe=():never=>{throw Error('Ongeldige website. Geen koppelingen, Windows-programma’s, overlappende paden of persoonlijke sleutels toegestaan.')};
const omitted=/^(?:\.git|\.localdeck(?:\..*)?|.*\.localdeck|node_modules|__MACOSX|\.DS_Store)$/i;
const reject=/^(?:\.ssh|\.gnupg|\.aws|\.azure|\.svn|\.hg|\.npmrc|\.netrc|\.git-credentials|\.user\.ini|php\.ini|desktop\.ini|autorun\.inf|web\.config|secrets\.json|vault\.json|.*\.(?:exe|cmd|bat|com|dll|sys|lnk|url|scf|pif|reg|hta|msi|ps1|vbs|pem|pfx|key|bak|dump|sql\.gz))$/i;
function check(name:string){
 const parts=name.split('/');
 if(parts.length>62||name!==name.normalize('NFC')||parts.some(p=>!component(p)||reject.test(p)))unsafe();
}
function within(a:string,b:string){
 const rel=path.relative(a,b);
 return !rel||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep));
}
function safeInput(file:string,state:AppState,dir:boolean){
 const selected=plainPath(file),{projectsDirectory:sites,dataDirectory:data,folderMode}=state.settings;
 const protectedPaths=[data,sites,...(folderMode?[path.join(path.dirname(data),'data')]:[]),
  ...state.projects.map(p=>p.path),process.env.SystemRoot,process.env.ProgramFiles,process.env.ProgramData,process.env.APPDATA,process.env.LOCALAPPDATA];
 if(protectedPaths.some(p=>p&&(within(p,selected)||dir&&within(selected,p)))||
    selected===path.parse(selected).root||dir&&process.env.USERPROFILE&&within(selected,process.env.USERPROFILE))unsafe();
 return selected;
}
export async function readSql(file:string,state:AppState){
 if(path.extname(file).toLowerCase()!=='.sql')throw Error('Selecteer een SQL-bestand.');
 return readBounded(safeInput(file,state,false),128*mb);
}
export function importedZip(data:Buffer){
 const raw=new Map<string,Buffer>();
 const folded=new Map<string,string>();
 let total=0;
 for(const {name,body} of websiteFiles(data,raw=>{
  const file=raw.replace(/\/$/,'');
  check(file);
  const parts=file.split('/');
  for(let n=1;n<=parts.length;n++){
   const key=parts.slice(0,n).join('/'),upper=key.toUpperCase(),type=key+(n===parts.length&&!raw.endsWith('/')?'':'/');
   if(folded.has(upper)&&folded.get(upper)!==type)unsafe();
   folded.set(upper,type);
   if(folded.size>24000)unsafe();
  }
 })){
  if((total+=body.length)>256*mb)unsafe();
  if(!name.split('/').some(part=>omitted.test(part)))raw.set(name,body);
 }
 const first=raw.keys().next().value?.split('/')[0];
 const prefix=first&&![...raw.keys()].some(n=>!n.startsWith(first+'/'))&&!/^(public|web|www)$/i.test(first)?first+'/':'';
 const files:Archive['files']=new Map();
 for(const [name,bytes] of raw)files.set('site/'+name.slice(prefix.length),bytes);
 return files;
}
export async function readSource(file:string,dir:boolean,state:AppState){
 const source=safeInput(file,state,dir);
 const info:Info={name:path.basename(file,dir?'':path.extname(file)),php:state.settings.defaultPhpVersion,created:new Date().toISOString(),template:'custom',extensions:[],root:''};
 if(!dir&&path.extname(source).toLowerCase()!=='.zip')throw Error('Selecteer een ZIP-bestand.');
 if(dir&&!lstatSync(source).isDirectory())unsafe();
 const files=dir?(await collect(info,source)).files:importedZip(await readBounded(source,256*mb));
 let embedded:Buffer|undefined;
 for(const [key,body] of files){
  check(key);
  if(body&&/\.sql$/i.test(key)){
   if(embedded)throw Error('Selecteer een website zonder meerdere SQL-exports en kies de gewenste SQL-export apart.');
   embedded=body;files.delete(key);
  }
 }
 const root=['public','web','www',''].find(dir=>['index.php','index.htm','index.html'].some(f=>files.get('site/'+(dir?dir+'/':'')+f)));
 if(root===undefined)throw Error('Geen index.php of index.html in de hoofdmap, public, web of www.');
 info.root=root;
 info.template=files.has('site/artisan')?'laravel':files.has('site/bin/console')?'symfony':files.has('site/'+(root?root+'/':'')+'wp-config.php')?'wordpress':'custom';
 return {archive:{info,files},embedded};
}

const unsupported=():never=>{throw Error('Controleer de database-instellingen. Gebruik een standaard .env, WordPress, een lokale PDO-koppeling met privéconfiguratie of een website zonder database.')};
const escape=(s:string)=>s.replace(/[.*+?^\x24{}()|[\]\\]/g,'\\$&');
function wordpress(text:string,db:Login,url:string){
 const prefix=text.match(/\$table_prefix\s*=\s*['"]([a-z0-9_]{1,48})['"]/i)?.[1];
 if(!prefix||/['"]MULTISITE['"]\s*,\s*true/i.test(text))unsupported();
 return [
  '<?php',"define('DB_NAME','"+db.name+"');","define('DB_HOST','127.0.0.1:"+db.port+"');",
  "define('DB_USER','"+db.user+"');","define('DB_PASSWORD','"+db.password+"');","define('DB_CHARSET','utf8mb4');",
  "$table_prefix='"+prefix+"';","define('WP_HOME','"+url+"');","define('WP_SITEURL','"+url+"');",
  "define('WP_ENVIRONMENT_TYPE','local');","define('DISABLE_WP_CRON',true);","define('WP_HTTP_BLOCK_EXTERNAL',true);",
  "define('AUTOMATIC_UPDATER_DISABLED',true);","define('WP_CACHE',false);",
  ...['AUTH_KEY','SECURE_AUTH_KEY','LOGGED_IN_KEY','NONCE_KEY','AUTH_SALT','SECURE_AUTH_SALT','LOGGED_IN_SALT','NONCE_SALT']
    .map(key=>"define('"+key+"','"+randomBytes(32).toString('hex')+"');"),
  "if (!defined('ABSPATH')) define('ABSPATH',__DIR__.'/');","require_once ABSPATH.'wp-settings.php';",''
 ].join('\n');
}
function configWire(text:string,db:Login){
 let previous;
 try{previous=JSON.parse(text)}catch{unsupported()}
 if(!previous||typeof previous!=='object'||Array.isArray(previous))unsupported();
 const next:Record<string,string|number>={host:'127.0.0.1',port:db.port,database:db.name,user:db.user,username:db.user,password:db.password};
 const keys:Record<string,string>={dbname:'database',schema:'database',name:'database',pass:'password',pwd:'password'};
 for(const name of Object.keys(previous)){
  const key=name.toLowerCase().replace(/^db_/,''),field=keys[key]||key;
  if(Object.hasOwn(next,field))next[name]=next[field];
 }
 return JSON.stringify(next,null,2);
}
export function configureTransfer(archive:Archive,project:Project,source:Project|undefined,db:Login|undefined,url:string,smtpPort:number){
 const {files,info}=archive;
 const settings:Record<string,string>={APP_ENV:'local',APP_URL:url,MAIL_MAILER:'smtp',MAIL_HOST:'127.0.0.1',MAIL_PORT:String(smtpPort),MAIL_USERNAME:'',MAIL_PASSWORD:'',MAIL_URL:'',QUEUE_CONNECTION:'sync',CACHE_STORE:'file',SESSION_DRIVER:'file'};
 if(db){
  Object.assign(settings,{DB_HOST:'127.0.0.1',DB_PORT:String(db.port),DB_CONNECTION:'mysql',DB_DATABASE:db.name,DB_NAME:db.name,
   DB_USER:db.user,DB_USERNAME:db.user,DB_PASS:db.password,DB_PASSWORD:db.password,DATABASE_URL:'mysql://'+db.user+':'+db.password+'@127.0.0.1:'+db.port+'/'+db.name});
  files.set('data/localdeck-connection.json',Buffer.from(JSON.stringify({localdeck:1,host:'127.0.0.1',port:db.port,database:db.name,username:db.user,password:db.password},null,2)));
 }
 const paths=source?[source.domain,...(source.localAliases||[]).map(a=>a.domain)]:[];
 let wordpressCount=0,expanded=0;
 for(const [name,body] of files){
  if(!body)continue;
  if(name==='data/localdeck-connection.json'){if(!db)unsupported();continue}
  if(/\/(?:wp-config-sample\.php|wp-content\/(?:db|object-cache|advanced-cache)\.php)$/i.test(name)){files.delete(name);continue}
  if(/^site\/(?:bootstrap\/cache\/config\.php|\.env\.local\.php|var\/cache\/|wp-content\/(?:db|object-cache|advanced-cache)\.php$)/i.test(name)||/^site\/.*\.sql$/i.test(name)){files.delete(name);continue}
  const dotenv=/\/\.env(?:\.[a-z0-9_.-]+)?$/i.test(name);
  if(!dotenv&&!/\.(?:php\d*|phtml|inc|ini|json|ya?ml|conf|config|js|html?|css|htaccess)(?:\.gz)?$/i.test(name)||/\/(?:vendor|wp-includes|wp-admin)\//i.test(name))continue;
  const zipped=/\.gz$/i.test(name);
  const raw=zipped?gunzipSync(body,{maxOutputLength:16*mb}):body;
  if(zipped&&(expanded+=raw.length)>128*mb)unsafe();
  let text=raw.toString('utf8');
  if(text.includes('\uFFFD')){if(dotenv||/wp-config|database\.json|mysql:/i.test(name+' '+text))unsupported();continue}
  if(dotenv){
   if(/\.(example|dist|sample)$/i.test(name)){files.delete(name);continue}
   if(!db&&/^\s*(?:export\s+)?(?:DB_[A-Z_]+|MYSQL_[A-Z_]+|DATABASE_URL)\s*=/im.test(text))unsupported();
   const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/).filter(line=>!(/^\s*(?:export\s+)?(?:DB_[A-Z_]+|MYSQL_[A-Z_]+|DATABASE_[A-Z_]+|APP_URL|APP_ENV|MAIL_[A-Z_]+|QUEUE_CONNECTION|CACHE_STORE|SESSION_DRIVER)\s*=/i.test(line)));
   text=[...lines,...Object.entries(settings).map(([k,v])=>k+'='+v),''].join('\n');
  }else if(/\/wp-config\.php$/i.test(name)){
   if(!db||++wordpressCount>1||!files.has(name.replace(/wp-config\.php$/i,'wp-settings.php')))return unsupported();
   const sub=name.slice(('site/'+(info.root?info.root+'/':'')).length,-'wp-config.php'.length).replace(/\/$/,'');
   if(sub&&!/^[a-z0-9_-]+$/i.test(sub))unsupported();
   text=wordpress(text,db,url+(sub?'/'+sub:''));
  }else if(name==='data/database.json'){
   if(!db)return unsupported();
   text=configWire(text,db);
  }else{
   if(source){
    for(const domain of paths){
     text=text.replace(new RegExp('(?<![a-z0-9_.-])'+escape(domain)+'(?![a-z0-9_.-])','gi'),project.domain)
      .replaceAll(domain.replaceAll('.','\\.'),project.domain.replaceAll('.','\\.'));
    }
    for(const sep of ['/','\\','\\\\']){
     text=text.split(source.path.replace(/[\\/]/g,()=>sep)).join(project.path.replace(/[\\/]/g,()=>sep));
     if(info.privateName)text=text.split(sep+'data'+sep+info.privateName+sep).join(sep+'data'+sep+project.siteDataDirectory+sep);
    }
    if(db&&info.database&&files.has('data/database.json')){
     text=text.replace(/mysql:[^\s'"{}$]+/gi,dsn=>{
      if(!/(?:^mysql:|;)host=(?:127\.0\.0\.1|localhost)(?:;|$)/i.test(dsn))return dsn;
      return dsn.replace(new RegExp('dbname='+escape(info.database!)+'(?=;|$)','i'),'dbname='+db.name);
     });
    }
   }
   if(/mysql:(?:\/\/|(?:host|dbname|port)=)|(?:DB_NAME|DB_PASSWORD|DB_DATABASE|DATABASE_URL|DB_PASS|db_password)['"]?\s*(?:[,=:]|=>)\s*['"][^'"]+['"]|(?:new\s+mysqli|mysqli_connect)\s*\(\s*['"]/i.test(text)){
    if(!db||!source||!files.has('data/database.json')||!text.includes('dbname='+db.name)||!text.includes('database.json'))unsupported();
   }
   if(/\/(?:config|configuration|database|settings)\.(?:php|json|ya?ml)$/i.test(name)&&/(?:password|passwd|dbpass)['"]?\s*(?:=>|=|:)\s*['"][^'"]+['"]/i.test(text))unsupported();
  }
  if(text!==raw.toString('utf8'))files.set(name,zipped?gzipSync(text):Buffer.from(text));
 }
 if(db&&['laravel','symfony'].includes(info.template)&&!files.has('site/.env'))files.set('site/.env',Buffer.from(Object.entries(settings).map(([k,v])=>k+'='+v).join('\n')+'\n'));
}
