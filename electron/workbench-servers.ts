import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {readdirSync,writeFileSync,existsSync} from 'node:fs';
import {spawn,execFile, type ChildProcess} from 'node:child_process';
import {promisify} from 'node:util';
import {connect,createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {checked,rootOf,privateFolder,systemTool,searchFiles,hash} from './workbench-files.js';
import type {AppState, Project} from './types.js';
import {readWindowsListeners,matchesServiceOwner} from './service-monitor.js';

type Engine='node'|'python'|'nginx'|'caddy';
type Session={engine:Engine;port:number;proc:ChildProcess;message:string;dir:string;conf:string;bin:string;started:number};
const runs=new Map<string,Session>(),pending=new Set<string>();
const applications=process.env.ProgramFiles||'C:\\Program Files';
const active=(r:Session)=>Boolean(r.proc.pid)&&r.proc.exitCode===null&&r.proc.signalCode===null;
const summary=(r:Session)=>({engine:r.engine,port:r.port,running:active(r),pid:r.proc.pid,started:r.started,message:r.message});
export function tools(data:string){
 const slot=path.join(data,'optional');
 const find=(name:string,exe:string,dirs:string[])=>systemTool([path.join(slot,name,exe),path.join(slot,name,'bin',exe),...dirs.map(d=>path.join(d,exe))]);
 const versions=(folder:string,match:RegExp,subdir='bin')=>{
  try{return readdirSync(folder,{withFileTypes:true}).filter(x=>x.isDirectory()&&match.test(x.name)).map(x=>path.join(folder,x.name,subdir)).sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))}catch{return []}
 };
 const pythonRoots=[applications,...(process.env.LOCALAPPDATA?[path.join(process.env.LOCALAPPDATA,'Programs','Python')]:[])];
 return {
  node:find('node','node.exe',[path.join(applications,'nodejs')]),
  python:find('python','python.exe',pythonRoots.flatMap(d=>versions(d,/^Python3\d{1,2}$/i,''))),
  nginx:find('nginx','nginx.exe',[path.join(applications,'nginx')]),
  caddy:find('caddy','caddy.exe',[path.join(applications,'Caddy')]),
  postgres:find('postgres','psql.exe',versions(path.join(applications,'PostgreSQL'),/^\d+(?:\.\d+)?$/)),
  maria:find('mariadb','mariadb.exe',versions(applications,/^MariaDB [\d.]+$/i))||systemTool([path.join(data,'mysql','bin','mysql.exe')]),
 };
}
export function ports(v:unknown){
 if(typeof v!=='number'||!Number.isInteger(v)||v<1024||v>65535)throw Error('Port / Poort: 1024–65535.');
 return v;
}
export function scriptArguments(engine:'python'|'node',entry:string){
 if(engine==='python'){
  if(!/\.py$/i.test(entry))throw Error('Python: .py');
  return ['-I','-B',entry];
 }
 if(!/\.[cm]?js$/i.test(entry))throw Error('Node: .js, .mjs, .cjs');
 return [entry];
}
async function checkFree(port:number){
 await new Promise<void>((ok,fail)=>{
  const probe=createServer();
  probe.once('error',()=>fail(Error('Port in use / Poort bezet: '+port)));
  probe.listen(port,'127.0.0.1',()=>probe.close(()=>ok()));
 });
}
function reachable(port:number){
 return new Promise<boolean>(resolve=>{
  const socket=connect({host:'127.0.0.1',port});
  const done=(value:boolean)=>{socket.destroy();resolve(value)};
  socket.setTimeout(280);socket.once('error',()=>done(false));socket.once('timeout',()=>done(false));socket.once('connect',()=>done(true));
 });
}
export function webConfig(engine:'caddy'|'nginx',documentRoot:string,port:number,fcgi:number){
 const folder=documentRoot.replaceAll('\\','/');
 if(/["$\r\n{};#%]/.test(folder))throw Error('Unsupported characters in project path / Niet-ondersteunde tekens in projectpad.');
 const bind='127.0.0.1:'+ports(port),php='127.0.0.1:'+ports(fcgi);
 if(engine==='caddy')return [
  '{','  admin off','  auto_https off','  persist_config off','}',
  'http://'+bind+' {','  bind 127.0.0.1','  root * "'+folder+'"',
  '  @private path_regexp private (?i)(^|/)([.][^/]*|wp-config[.]php|auth[.]json|secrets?[.][^/]*|.+[.](py|pyc|sql|sqlite3?|db|bak|ini|key|pem))(/|$)',
  '  respond @private 404','  php_fastcgi '+php,'  file_server','}',
 ].join('\n');
 return [
  'daemon off;','master_process off;','error_log stderr;','pid nginx.pid;','events { worker_connections 128; }',
  'http {',' access_log off;',' client_body_temp_path client_cache;',' proxy_temp_path proxy_cache;',' fastcgi_temp_path fcgi_cache;',' uwsgi_temp_path uwsgi_cache;',' scgi_temp_path scgi_cache;',
  ' types { text/html html htm; text/css css; text/javascript js mjs; application/json json; image/svg+xml svg; image/png png; image/jpeg jpg jpeg; image/webp webp; font/woff2 woff2; }',
  ' server {','  listen '+bind+';','  root "'+folder+'";','  index index.php index.html;',
  '  location ~* (?:^|/)(?:[.][^/]*|wp-config[.]php|auth[.]json|secrets?[.][^/]*|.+[.](?:py|pyc|sql|sqlite3?|db|bak|ini|key|pem))(?:/|$) { return 404; }',
  '  location / { try_files $uri $uri/ /index.php?$query_string; }',
  '  location ~* [.]php$ {','   try_files $uri =404;','   fastcgi_pass '+php+';',
  '   fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;','   fastcgi_param SCRIPT_NAME $fastcgi_script_name;',
  '   fastcgi_param CONTENT_TYPE $content_type;','   fastcgi_param CONTENT_LENGTH $content_length;','   fastcgi_param QUERY_STRING $query_string;',
  '   fastcgi_param REQUEST_METHOD $request_method;','   fastcgi_param REQUEST_URI $request_uri;','   fastcgi_param DOCUMENT_ROOT $document_root;',
  '   fastcgi_param REDIRECT_STATUS 200;','   fastcgi_param SERVER_PROTOCOL $server_protocol;','   fastcgi_param SERVER_PORT $server_port;',
  '   fastcgi_param SERVER_NAME $host;','   fastcgi_param REMOTE_ADDR $remote_addr;','   fastcgi_param GATEWAY_INTERFACE CGI/1.1;','  }',' }','}',
 ].join('\n');
}
async function end(r:Session){
 if(!active(r))return;
 if(r.engine==='nginx'){
  await promisify(execFile)(r.bin,['-p',r.dir.replaceAll('\\','/')+'/','-c',r.conf,'-s','quit'],{cwd:r.dir,windowsHide:true,timeout:1500}).catch(()=>undefined);
 }
 if(active(r))r.proc.kill();
 for(let i=0;i<24&&active(r);i++)await delay(60);
 if(active(r))throw Error('Could not stop server / Server stopte niet.');
}
let quitting=false;
export async function stopWorkbench(){
 quitting=true;
 await Promise.allSettled([...runs.values()].map(end));
 runs.clear();
}
export async function stopServer(projectId:string){
 const r=runs.get(projectId);
 if(!r)return;
 await end(r);runs.delete(projectId);
}
export async function serverStatus(state:AppState,project:Project){
 const runtime=state.settings.dataDirectory,root=rootOf(project),installed=tools(runtime);
 const r=runs.get(project.id),entries=['server.js','server.mjs','app.js','index.js','src/server.js','src/index.js','app.py','server.py','main.py','src/app.py','src/server.py'].filter(s=>{try{return Boolean(checked(root,s))}catch{return false}});
 const {hits,truncated}=await searchFiles(root,'',true);
 const folder=path.join(runtime,'workbench',hash(project.id).slice(0,24));
 const local=existsSync(path.join(folder,'local.sqlite'));
 return {installed,optional:path.join(runtime,'optional'),run:r?summary(r):null,entries,sqlites:[...(local?[':local']:[]),...hits.map(h=>h.file)],truncated};
}
export async function startServer(state:AppState,project:Project,request:Record<string,unknown>){
 const engine=request.engine;
 if(engine!=='node'&&engine!=='python'&&engine!=='nginx'&&engine!=='caddy')throw Error('Unknown engine / Onbekende server.');
 const runtime=state.settings.dataDirectory,bin=tools(runtime)[engine],root=rootOf(project),port=ports(request.port);
 if(!bin)throw Error('Runtime not installed / Dit onderdeel ontbreekt.');
 if(request.confirm!==true)throw Error('Confirm first / Bevestig eerst.');
 if(pending.has(project.id)||quitting||activeRun(project.id))throw Error('A project server is already active / Er draait al een projectserver.');
 pending.add(project.id);
 try{
  await checkFree(port);
  let args:string[],cwd=root,conf='';
  const processEnv:NodeJS.ProcessEnv={SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:process.env.TEMP,TMP:process.env.TMP,USERPROFILE:process.env.USERPROFILE,LOCALAPPDATA:process.env.LOCALAPPDATA,APPDATA:process.env.APPDATA,PATH:[path.dirname(bin),path.join(process.env.SystemRoot||'C:\\Windows','System32')].join(';'),HOST:'127.0.0.1',PORT:String(port),NODE_ENV:'development'};
  if(engine==='python'||engine==='node'){
   args=scriptArguments(engine,checked(root,request.entry));
  }else{
   const php=state.services.find(s=>s.id==='php');
   if(!php||php.status!=='running')throw Error('Start PHP first / Start eerst PHP.');
   const phpVersion=project.phpVersion,slot=['8.2','8.3','8.4','8.5','8.6'].indexOf(phpVersion);
   if(slot<0)throw Error('Unknown PHP version / Onbekende PHP-versie.');
   const fcgi=phpVersion===state.settings.defaultPhpVersion?php.port:php.port+10+slot;
   const phpOwner=(await readWindowsListeners()).get(ports(fcgi));
   const allowedPhp=[path.join(runtime,'php-'+phpVersion,'php-cgi.exe'),...(phpVersion==='8.5'?[path.join(runtime,'php','php-cgi.exe')]:[])];
   if(!phpOwner?.path||!allowedPhp.some(exe=>path.relative(exe,phpOwner.path!)==='')||!await reachable(fcgi))throw Error('PHP FastCGI is offline / PHP FastCGI is niet actief.');
   const doc=checked(root,path.relative(root,project.documentRoot||root).replaceAll('\\','/'),'dir');
   cwd=privateFolder(runtime,project);
   conf=path.join(cwd,randomUUID()+(engine==='caddy'?'.caddy':'.conf'));
   writeFileSync(conf,webConfig(engine,doc,port,fcgi),{flag:'wx'});
   args=engine==='caddy'?['run','--config',conf,'--adapter','caddyfile']:['-p',cwd.replaceAll('\\','/')+'/','-c',conf];
  }
  if(quitting)throw Error('Closing / Afsluiten.');
  const proc=spawn(bin,args,{cwd,env:processEnv,windowsHide:true,shell:false,stdio:['ignore','ignore','pipe']});
  const r:Session={proc,bin,engine,dir:cwd,port,started:Date.now(),message:'',conf};runs.set(project.id,r);
  proc.on('error',err=>{r.message=err.message});
  proc.stderr?.on('data',chunk=>{if(engine!=='node'&&engine!=='python')r.message=(r.message+String(chunk)).slice(-640)});
  proc.on('exit',code=>{if(!r.message)r.message='Exit: '+code});
  for(let i=0;i<60;i++){
   await delay(100);
   if(!active(r))break;
   if(await reachable(port)){
    try{
     const owner=(await readWindowsListeners()).get(port);
     if(owner?.address!=='127.0.0.1'||!matchesServiceOwner(owner,bin,proc.pid))throw Error('Bind HOST=127.0.0.1 and PORT / Gebruik HOST=127.0.0.1 en PORT.');
     if(active(r))return summary(r);
    }catch(error){await end(r);throw error}
   }
  }
  await end(r);
  throw Error(r.message||'No listener / Geen verbinding op 127.0.0.1:'+port);
 }finally{pending.delete(project.id)}
}
export function activeRun(projectId:string){const r=runs.get(projectId);return r&&active(r)?r:undefined}

export async function sqlite(state:AppState,project:Project,request:Record<string,unknown>){
 const {DatabaseSync}=await import('node:sqlite');
 const local=request.file===':local',create=request.create===true;
 if(create&&!local)throw Error('Not permitted.');
 const folder=state.settings.dataDirectory;
 const dbPath=local?path.join(privateFolder(folder,project),'local.sqlite'):checked(rootOf(project),request.file,'db');
 if(create){
  try { writeFileSync(dbPath,Buffer.alloc(0),{flag:'wx',mode:0o600}); }
  catch(error){
   if((error as NodeJS.ErrnoException).code==='EEXIST')throw Error('Already exists / Bestaat al.');
   throw error;
  }
 }
 if(local)checked(path.dirname(dbPath),'local.sqlite','db');
 const db=new DatabaseSync(dbPath,{readOnly:!create,allowExtension:false,enableDoubleQuotedStringLiterals:false,timeout:500,defensive:true});
 try{
  if(create)db.exec('PRAGMA user_version=1');
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;');
  const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name LIMIT 500").all().map(row=>String(row.name));
  if(!request.table)return {path:dbPath,tables,rows:[],columns:[]};
  const table=String(request.table);
  if(!tables.includes(table))throw Error('Unknown table / Onbekende tabel.');
  const id=(s:string)=>'"'+s.replaceAll('"','""')+'"';
  const columns=db.prepare("SELECT name FROM pragma_table_info(?) LIMIT 24").all(table).map(row=>String(row.name));
  if(!columns.length)throw Error('No columns / Geen kolommen.');
  const fields=columns.map(c=>"CASE WHEN typeof("+id(c)+")='blob' THEN '[BLOB]' WHEN "+id(c)+" IS NULL THEN 'NULL' ELSE substr(CAST("+id(c)+" AS TEXT),1,256) END").join(',');
  const q=db.prepare('SELECT '+fields+' FROM '+id(table)+' LIMIT 40');
  q.setReturnArrays(true);
  return {path:dbPath,tables,columns,rows:q.all()};
 }finally{db.close()}
}
export async function externalDatabases(state:AppState,request:Record<string,unknown>){
 const {engine,user,password}=request,pg=engine==='postgres';
 if(!pg&&engine!=='maria')throw Error('Invalid database.');
 if(typeof user!=='string'||!/^[a-zA-Z0-9._-]{1,63}$/.test(user)||typeof password!=='string'||password.length>2048||password.includes('\0'))throw Error('Check user / Controleer de gebruikersnaam.');
 const bin=tools(state.settings.dataDirectory)[engine];
 if(!bin)throw Error('Missing client / Client ontbreekt.');
 const port=ports(request.port);
 // Do not leak a password to an unrelated service that happens to own the port.
 const owner=(await readWindowsListeners()).get(port);
 const trusted=[applications,path.join(state.settings.dataDirectory,'mysql'),path.join(state.settings.dataDirectory,'optional')];
 if(!owner?.path||!trusted.some(dir=>owner.path!.toLowerCase().startsWith(dir.toLowerCase()+path.sep))||
   !(pg?/^postgres\.exe$/i:/^(?:mysqld|mariadbd)\.exe$/i).test(path.basename(owner.path)))
  throw Error('Cannot verify local database server / De identiteit van de databaseserver kon niet worden gecontroleerd.');
 const args=pg?['-X','-w','-h','127.0.0.1','-p',String(port),'-U',user,'-d','postgres','-At','-c','SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname LIMIT 200']:['--no-defaults','--protocol=TCP','--host=127.0.0.1','--port='+port,'--user='+user,'--connect-timeout=5','--batch','--skip-column-names','-e','SHOW DATABASES'];
 const env:NodeJS.ProcessEnv={SystemRoot:process.env.SystemRoot,PATH:path.dirname(bin),...(pg?{PGPASSWORD:password,PGCONNECT_TIMEOUT:'5',PGPASSFILE:'NUL'}:{MYSQL_PWD:password,MYSQL_TEST_LOGIN_FILE:'NUL'})};
 try{
  const {stdout}=await promisify(execFile)(bin,args,{cwd:path.dirname(bin),env,windowsHide:true,timeout:7500,maxBuffer:64000,encoding:'utf8'});
  return {databases:stdout.trim().split(/\r?\n/).filter(Boolean)};
 }catch{throw Error('Local connection failed. Check port and login. / Lokale verbinding mislukt. Controleer poort en inloggegevens.')}
}
