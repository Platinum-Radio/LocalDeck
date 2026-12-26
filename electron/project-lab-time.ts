import {execFile} from 'node:child_process';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {constants,createReadStream,existsSync} from 'node:fs';
import {copyFile,lstat,mkdir,mkdtemp,readFile,realpath,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import type {RuntimeManager} from './runtime';
import type {AppState,Project,ProjectProfile,SnapshotInfo} from './types';
import {walk} from './project-lab-php';

const run=promisify(execFile);
const digest=async(file:string)=>{
  const hash=createHash('sha256');
  for await (const data of createReadStream(file)) hash.update(data);
  return hash.digest('hex');
};

export async function safePath(root:string,relative:string,missing=false){
  if (!relative || path.isAbsolute(relative) || /[\x00-\x1f<>:"|?*]|(^|[\\/])(\.{1,2}|)([\\/]|$)|[. ]([\\/]|$)|(^|[\\/])(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|[\\/]|$)/i.test(relative)) throw new Error('Invalid project path.');
  let current=path.resolve(root);
  if ((await lstat(current)).isSymbolicLink()) throw new Error('Linked roots are not supported.');
  for(const key of relative.split(/[\\/]/)){
    current=path.join(current,key);
    const stat=await lstat(current).catch((e:NodeJS.ErrnoException)=>{if(missing&&e.code==='ENOENT') return null; throw e});
    if(stat?.isSymbolicLink()) throw new Error('Linked paths are not supported.');
  }
  return current;
}

export async function privateFolder(data:string,dir:string) {
  const parent=await safePath(data,dir,true);
  await mkdir(parent,{recursive:true});
  if ((await realpath(parent)).toLowerCase()!==path.resolve(await realpath(data),dir).toLowerCase()) throw new Error('Unsafe storage location.');
  return parent;
}

export function scriptFile(name:string) {
  const resources=(process as NodeJS.Process & {resourcesPath?:string}).resourcesPath;
  const installed=resources && path.join(resources,'installer',name);
  if(installed && existsSync(installed)) return installed;
  return path.join(__dirname,'..','scripts',name);
}

interface Archive {folder:string;projectDir:string;sql?:string;digest:string;databaseName:string}
export async function savedTableNames(sql:string){
  const found=new Set<string>();
  const pattern=/^CREATE TABLE (?:IF NOT EXISTS )?`((?:[^`\r\n]|``){1,128})`\s*\(/i;
  // An extended INSERT may span megabytes. Retain at most the SQL statement header.
  let head='';
  for await (const chunk of createReadStream(sql,{encoding:'utf8'})){
    const text=String(chunk);
    let position=0;
    while(position<text.length){
      const end=text.indexOf('\n',position);
      if(head.length<256)head+=text.slice(position,Math.min(position+256-head.length,end<0?text.length:end));
      if(end<0)break;
      const match=pattern.exec(head);
      if(match)found.add(match[1].replaceAll('``','`'));
      head='';position=end+1;
    }
  }
  const match=pattern.exec(head);
  if(match)found.add(match[1].replaceAll('``','`'));
  return [...found].sort();
}

export async function compareTables(runtime:RuntimeManager,state:AppState,project:Project,archive:Archive){
  if(!archive.sql)return null;
  const saved=await savedTableNames(archive.sql);
  const database=state.databases.find(d=>d.name===archive.databaseName&&d.name===project.profile?.databaseName);
  if(!database||state.settings.simulationMode||state.services.find(s=>s.id==='mysql')?.health!=='healthy')return {saved:saved.length};
  try{
    const result=runtime.queryDatabase(database.id,"SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'");
    const active=result.rows.map(row=>row[result.columns[0]]).filter((name):name is string=>!!name);
    const currentSet=new Set(active),snapshotSet=new Set(saved);
    return {saved:saved.length,current:active.length,added:active.filter(name=>!snapshotSet.has(name)),missing:saved.filter(name=>!currentSet.has(name))};
  }catch{return {saved:saved.length}}
}

export async function withArchive<T>(data:string,project:Project,snap:SnapshotInfo,fn:(copy:Archive)=>Promise<T>) {
  if(snap.projectId!==project.id || !/^[a-zA-Z0-9-]{1,80}$/.test(snap.id) || !/^[a-zA-Z0-9-]{1,80}$/.test(project.id)) throw new Error('Invalid snapshot identity.');
  const file=await safePath(data,path.join('snapshots',snap.id+'.localdeck-snapshot.zip'));
  if(path.resolve(snap.file).toLowerCase()!==file.toLowerCase() || !(await lstat(file)).isFile()) throw new Error('Unexpected snapshot location.');
  const base=await privateFolder(data,'time-machine');
  const folder=await mkdtemp(path.join(base,'check-'));
  try{
    const before=await digest(file);
    const checksum=(snap as SnapshotInfo & {sha256?:string}).sha256;
    if(checksum!==undefined&&checksum.toLowerCase()!==before)throw new Error('SHA-256 mismatch. No files restored.');
    try {
      await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',scriptFile('project-lab-archive.ps1'),'-Archive',file,'-Stage',folder,'-ProjectId',project.id,'-SnapshotId',snap.id],{windowsHide:true,timeout:180000});
    } catch {throw new Error('Snapshot invalid, incomplete or too large. No files restored.');}
    const manifest=JSON.parse((await readFile(path.join(folder,'snapshot.json'),'utf8')).replace(/^\uFEFF/,''));
    if(manifest.id!==snap.id||manifest.projectId!==project.id||snap.includesDatabase!==manifest.includesDatabase||await digest(file)!==before) throw new Error('Snapshot changed or incomplete.');
    return await fn({folder,projectDir:path.join(folder,'project'),sql:manifest.includesDatabase?path.join(folder,'database.sql'):undefined,digest:before,databaseName:manifest.databaseName||''});
  }finally{
    if(path.dirname(folder)===base && path.basename(folder).startsWith('check-')) await rm(folder,{recursive:true,force:true,maxRetries:3});
  }
}

export async function compareFiles(original:string,copy:string) {
  const added=new Set<string>(), changes:{file:string;kind:'changed'|'removed'|'new';hash?:string;oldHash?:string}[]=[];
  let same=0;
  for await(const file of walk(original)) if(!/\.log$/i.test(file)) added.add(file);
  for await(const file of walk(copy)){
    const oldHash=await digest(path.join(copy,file));
    if(!added.delete(file)){ changes.push({file,kind:'removed',oldHash}); continue }
    const hash=await digest(await safePath(original,file));
    if(hash===oldHash) same++; else changes.push({file,kind:'changed',hash,oldHash});
  }
  for(const file of added) changes.push({file,kind:'new'});
  return {changes,same};
}

export async function restoreOne(data:string,project:Project,archive:Archive,request:Record<string,unknown>){
  if(request.confirm!==true||request.digest!==archive.digest||typeof request.file!=='string') throw new Error('Refresh comparison and confirm the restore.');
  const source=await safePath(archive.projectDir,request.file), dest=await safePath(project.path,request.file,true);
  if(!(await lstat(source)).isFile()||await digest(source)!==request.oldHash) throw new Error('Not a snapshot file.');
  const current=existsSync(dest)?await digest(dest):undefined;
  if(current!==request.hash) throw new Error('File changed since comparison.');
  const backup=await privateFolder(data,'time-machine');
  const recovery=await mkdtemp(path.join(backup,'before-'));
  if(current) await copyFile(dest,path.join(recovery,'original.bin'),constants.COPYFILE_EXCL);
  await writeFile(path.join(recovery,'restore.json'),JSON.stringify({projectId:project.id,file:request.file,previous:current??null,at:new Date().toISOString()}),{flag:'wx'});
  await mkdir(path.dirname(dest),{recursive:true});
  const temp=path.join(path.dirname(dest),'.localdeck-'+randomUUID()+'.tmp');
  try{
    await copyFile(source,temp,constants.COPYFILE_EXCL);
    if((existsSync(dest)?await digest(dest):undefined)!==current) throw new Error('File changed during restore.');
    await rename(temp,dest);
  } finally {await rm(temp,{force:true})}
  return {recovery};
}

function isolatedCredentials(){
  const id=randomBytes(7).toString('hex');
  return {name:'ldtest'+id,user:'ldu'+id,password:randomBytes(32).toString('hex')+'aA1!',domain:'test-'+id+'.localhost'};
}

async function restoreDatabase(runtime:RuntimeManager,state:AppState,sql:string,login:ReturnType<typeof isolatedCredentials>){
  const mysql=state.services.find(s=>s.id==='mysql');
  if(state.settings.simulationMode||mysql?.status!=='running'||mysql.health!=='healthy') throw new Error('Start LocalDeck MySQL before making this copy.');
  const {name,user,password}=login, exe=path.join(state.settings.dataDirectory,'mysql','bin','mysql.exe');
  const created=runtime.createDatabase(name).databases.find(item=>item.name===name);
  if(!created)throw new Error('Could not create separate database.');
  let hasUser=false;
  try{
    runtime.createTimeMachineUser(created.id,user,password); hasUser=true;
    const {spawn}=await import('node:child_process');
    await new Promise<void>((resolve,reject)=>{
      // Only a new schema-scoped account may process SQL from the archive. No client shell/LOCAL INFILE.
      const child=spawn(exe,['--no-defaults','--binary-mode','--local-infile=0','--protocol=TCP','-h','127.0.0.1','-P',String(mysql.port),'-u',user,name],{windowsHide:true,stdio:['pipe','ignore','ignore'],env:{...process.env,MYSQL_PWD:password},timeout:120000});
      const stream=createReadStream(sql);
      stream.on('error',()=>{child.stdin.destroy();child.kill();reject(new Error('Cannot read database snapshot.'))});
      child.stdin.on('error',()=>stream.destroy());
      child.once('error',()=>reject(new Error('MySQL client unavailable.')));
      child.once('close',code=>{stream.destroy();if(code===0)resolve();else reject(new Error('Database import failed. The original database was not changed.'))});
      stream.pipe(child.stdin);
    });
    const sqlArgs=['--no-defaults','--protocol=TCP','-h','127.0.0.1','-P',String(mysql.port),'-u',user,'-N',name,'-e','SHOW TABLES'];
    const result=await run(exe,sqlArgs,{env:{...process.env,MYSQL_PWD:password},timeout:10000,windowsHide:true});
    const tables=result.stdout.trim().split(/\r?\n/).filter(Boolean);
    return {tables,port:mysql.port,databaseId:created.id};
  }catch(e){
    if(hasUser)runtime.deleteDatabaseUser(user);
    runtime.deleteDatabase(created.id);
    throw e;
  }
}

export function isolatedWpConfig(login:ReturnType<typeof isolatedCredentials>,port:number,prefix:string,url:string){
  if(!/^[a-zA-Z0-9_]{1,48}$/.test(prefix)) throw new Error('Unsupported WordPress table prefix.');
  const parsed=new URL(url);
  if(parsed.hostname!==login.domain||!/^test(?:-[a-f0-9]+)?\.localhost$/.test(login.domain)||!parsed.port)throw new Error('Invalid test domain.');
  const https='https://'+login.domain+':'+(Number(parsed.port)+1);
  return [
    '<?php', '// LocalDeck • isolated copy. No production salts, credentials, SMTP, or automatic updates.',
    "define('DB_NAME','"+login.name+"');","define('DB_USER','"+login.user+"');","define('DB_PASSWORD','"+login.password+"');",
    "define('DB_HOST','127.0.0.1:"+port+"');", "define('DB_CHARSET','utf8mb4');", "$table_prefix = '"+prefix+"';",
    "$localdeck_url = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? '"+https+"' : '"+url+"';",
    "define('WP_HOME',$localdeck_url);","define('WP_SITEURL',$localdeck_url);","define('WP_ENVIRONMENT_TYPE','local');",
    "define('DISABLE_WP_CRON',true);","define('WP_HTTP_BLOCK_EXTERNAL',true);","define('AUTOMATIC_UPDATER_DISABLED',true);",
    "define('WP_DEBUG',false);","define('WP_CACHE',false);",
    ...['AUTH_KEY','SECURE_AUTH_KEY','LOGGED_IN_KEY','NONCE_KEY','AUTH_SALT','SECURE_AUTH_SALT','LOGGED_IN_SALT','NONCE_SALT'].map(key=>"define('"+key+"','"+randomBytes(32).toString('hex')+"');"),
    "if (!defined('ABSPATH')) define('ABSPATH',__DIR__.'/');",
    "if (!function_exists('wp_mail')) { function wp_mail(...$args){ return false; } }",
    "require_once ABSPATH.'wp-settings.php';",''
  ].join('\n');
}

export async function copyArchive(runtime:RuntimeManager,state:AppState,project:Project,archive:Archive){
  const login=isolatedCredentials();
  const wp=existsSync(path.join(archive.projectDir,'wp-includes','version.php'))&&existsSync(path.join(archive.projectDir,'wp-settings.php'));
  // Only ready-to-run WordPress copies belong to the application's managed branch roots.
  const base=await privateFolder(state.settings.dataDirectory,wp?'branches/time-machine':'time-machine');
  const target=path.join(base,login.name);
  const config=path.join(archive.projectDir,'wp-config.php');
  let prefix='';
  if(wp){
    if(!archive.sql||!existsSync(config)) throw new Error('WordPress requires a snapshot with wp-config.php and a local database.');
    const contents=await readFile(config,'utf8');
    prefix=contents.match(/^\s*\$table_prefix\s*=\s*['"]([a-zA-Z0-9_]+)['"]/m)?.[1]??'';
    const name=contents.match(/^\s*define\s*\(\s*['"]DB_NAME['"]\s*,\s*['"]([a-zA-Z0-9_]+)['"]/m)?.[1];
    if(!prefix||name!==archive.databaseName||/define\s*\(\s*['"]MULTISITE['"]\s*,\s*true/i.test(contents)) throw new Error('Only standard single-site WordPress snapshots are supported.');
  }
  const cloned=archive.sql?await restoreDatabase(runtime,state,archive.sql,login):undefined;
  let registered=false;
  try{
    if(wp&&cloned){
      if(!cloned.tables.includes(prefix+'options'))throw new Error('WordPress tables missing.');
      const used=new Set([...state.services.map(s=>s.port),...state.projects.flatMap(p=>[p.profile?.httpPort,p.profile?.httpsPort])]);
      let port=10080;while(used.has(port)||used.has(port+1))port+=2;
      if(port>65534)throw new Error('No project ports available.');
      const url='http://'+login.domain+':'+port;
      await writeFile(config,isolatedWpConfig(login,cloned.port,prefix,url));
      for(const item of ['.env','.user.ini','.htaccess','wp-content/db.php','wp-content/object-cache.php','wp-content/advanced-cache.php','wp-content/mu-plugins']){
        const source=path.join(archive.projectDir,item);
        if(existsSync(source))await rename(source,path.join(archive.folder,randomUUID()));
      }
      await rename(archive.projectDir,target);
      const saved=runtime.addProject({name:project.name+' · '+login.name,path:target,domain:login.domain,phpVersion:project.phpVersion,secure:false,template:'wordpress',
        profile:{...project.profile,environment:'testing',isolated:true,httpPort:port,httpsPort:port+1,env:{},mailMode:'capture',schedulerEnabled:false,databaseName:login.name} as ProjectProfile});
      registered=true;
      return {folder:target,database:login.name,tables:cloned.tables.length,id:saved.projects.at(-1)?.id,url};
    }
    // A generic PHP app can contain hard-coded credentials. Keep this recovery copy outside
    // of all web roots; never run it or automatically register it as a live application.
    if(cloned)runtime.deleteDatabaseUser(login.user);
    await rename(archive.projectDir,target);
    return {folder:target,database:cloned?login.name:null,tables:cloned?.tables.length??0};
  }catch(error){
    if(cloned&&!registered){
      if(wp)runtime.deleteDatabaseUser(login.user);
      runtime.deleteDatabase(cloned.databaseId);
    }
    throw error;
  }
}
