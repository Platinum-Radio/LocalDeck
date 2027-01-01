import {createHash,randomUUID} from 'node:crypto';
import {existsSync,unlinkSync,writeFileSync} from 'node:fs';
import {readBounded} from './capsule-format.js';
import {validProjectDomain} from './project-domain.js';
import {lstat,open,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import type {RuntimeManager} from './runtime';
import type {AppState,Project} from './types';
import {scanPhp} from './project-lab-php';
import {plainPath} from './removal-safety';
import {compareFiles,compareTables,copyArchive,restoreOne,safePath,withArchive} from './project-lab-time';

const debugLine=/^([ \t]*define\s*\(\s*['"]WP_DEBUG['"]\s*,\s*)(false|true)(\s*\)\s*;)/gim;
export function changeDebug(text:string,enabled:boolean){
  if([...text.matchAll(debugLine)].length!==1)throw new Error('Exactly one literal WP_DEBUG value is required.');
  return text.replace(debugLine,(_,prefix:string,_flag:string,end:string)=>prefix+String(enabled)+end);
}

async function header(file:string){
  const handle=await open(file,'r');
  try{
    const b=Buffer.alloc(8192),read=await handle.read(b,0,b.length,0);
    return b.toString('utf8',0,read.bytesRead);
  }finally{await handle.close()}
}

async function extensions(root:string,kind:'plugins'|'themes'){
  const output:{name:string;version:string;slug:string;active?:boolean}[]=[];
  const base=await safePath(root,'wp-content/'+kind,true);
  if(!existsSync(base))return output;
  for(const entry of (await readdir(base,{withFileTypes:true})).slice(0,500)){
    if(entry.isSymbolicLink()||!entry.isDirectory()&&(!entry.isFile()||kind!=='plugins'||!entry.name.endsWith('.php')))continue;
    const items=entry.isFile()?[entry.name]:kind==='themes'?[path.join(entry.name,'style.css')]:
      (await readdir(path.join(base,entry.name),{withFileTypes:true})).filter(x=>x.isFile()&&x.name.endsWith('.php')).slice(0,50).map(x=>path.join(entry.name,x.name));
    for(const rel of items){
      const file=await safePath(base,rel,true);
      if(!existsSync(file)||!(await lstat(file)).isFile())continue;
      const text=await header(file);
      const name=text.match(kind==='plugins'?/^[\s/*#@]*Plugin Name:\s*([^\r\n]+)/im:/^[\s/*#@]*Theme Name:\s*([^\r\n]+)/im)?.[1]?.trim();
      if(name){output.push({name:name.slice(0,100),version:text.match(/^[\s/*#@]*Version:\s*([^\r\n]+)/im)?.[1]?.trim().slice(0,40)||'—',slug:entry.name});break}
    }
  }
  return output;
}

// WordPress uses .maintenance as PHP. Never execute it, overwrite it, or
// remove anyone else's marker. A fixed timestamp lets a forgotten lock expire.
const marker=(project:Project,at:number)=>
  '<?php\n// LocalDeck maintenance '+createHash('sha256').update(project.id).digest('hex')+'\n$upgrading = '+at+';\n';
async function maintenance(project:Project){
  const file=plainPath(await safePath(project.path,'.maintenance',true));
  let contents:string;
  try { contents=(await readBounded(file,256)).toString('utf8'); }
  catch(error){
    if((error as NodeJS.ErrnoException).code==='ENOENT')return {status:'off',until:null};
    return {status:'external',until:null};
  }
  const at=Number(/\$upgrading = (\d{10});/.exec(contents)?.[1]);
  if(!at||contents!==marker(project,at))return {status:'external',until:null};
  const until=(at+600)*1000;
  return {status:Date.now()<until?'active':'expired',until};
}

function previewUrl(raw:string,target:string){
  try{
    const url=new URL(raw);
    if(!/^https?:$/.test(url.protocol)||url.username||url.password)return null;
    // Keep an installation subfolder, but never render query strings or fragments.
    const current=url.origin+url.pathname;
    const proposed=new URL(target).origin+url.pathname;
    return {current,proposed,changed:current!==proposed};
  }catch{return null}
}

async function wpDetails(project:Project,state:AppState,runtime:RuntimeManager){
  const root=project.path;
  const version=await safePath(root,'wp-includes/version.php',true);
  if(!existsSync(version)||!existsSync(await safePath(root,'wp-settings.php',true)))return {installed:false as const};
  const config=await safePath(root,'wp-config.php',true),configured=existsSync(config);
  const text=configured?await readFile(config,'utf8'):'';
  const database=text.match(/^\s*define\s*\(\s*['"]DB_NAME['"]\s*,\s*['"](\w+)['"]/m)?.[1];
  const host=text.match(/^\s*define\s*\(\s*['"]DB_HOST['"]\s*,\s*['"](?:localhost|127\.0\.0\.1)(?::(\d+))?['"]/m);
  const localDatabase=Boolean(database&&host&&Number(host[1]||3306)===state.services.find(s=>s.id==='mysql')?.port);
  const matches=[...text.matchAll(debugLine)];
  const plugins=await extensions(root,'plugins'),themes=await extensions(root,'themes');
  const prefix=text.match(/^\s*\$table_prefix\s*=\s*['"]([a-zA-Z0-9_]{1,48})['"]/m)?.[1];
  const mysql=state.services.find(s=>s.id==='mysql'),db=state.databases?.find(d=>d.name===database);
  const urls:{key:string;current:string;proposed:string;changed:boolean}[]=[];
  const overrides=/^\s*define\s*\(\s*['"](?:WP_HOME|WP_SITEURL|MULTISITE)['"]/m.test(text);
  if(db&&prefix&&localDatabase&&database===project.profile?.databaseName&&mysql?.health==='healthy'&&!state.settings.simulationMode){
    try{
      // Only public extension identifiers; never unserialize arbitrary PHP objects or read user details.
      const {rows}=runtime.queryDatabase(db.id,"SELECT option_name, option_value FROM "+prefix+"options WHERE option_name IN ('active_plugins','stylesheet','home','siteurl') LIMIT 4");
      const active=rows.find(row=>row.option_name==='active_plugins')?.option_value;
      const style=rows.find(row=>row.option_name==='stylesheet')?.option_value;
      if(active){
        const slugs=new Set(Array.from(active.matchAll(/s:\d+:"([^"]+\.php)";/g),m=>m[1].split('/')[0]));
        for(const plugin of plugins)plugin.active=slugs.has(plugin.slug);
      }
      if(style)for(const theme of themes)theme.active=style===theme.slug;
      const target=localAdminUrl(project,state,'admin');
      for(const key of ['home','siteurl']){
        const value=rows.find(row=>row.option_name===key)?.option_value;
        const url=value&&previewUrl(value,target);
        if(url)urls.push({key,...url});
      }
    }catch{ /* Uninitialized WordPress: keep the inventory available without assuming status. */ }
  }
  return {installed:true as const,version:(await header(version)).match(/\$wp_version\s*=\s*['"]([^'"]+)/)?.[1]||'—',configured,
    debug:matches.length===1?matches[0][2].toLowerCase()==='true':null,
    database:localDatabase?database:null,matchesDatabase:localDatabase&&database===project.profile?.databaseName,
    plugins,themes,urls,overrides,maintenance:await maintenance(project)};
}

const wpPaths={
  admin:'wp-admin/',plugins:'wp-admin/plugins.php',themes:'wp-admin/themes.php',
  updates:'wp-admin/update-core.php',reset:'wp-login.php?action=lostpassword',install:'wp-admin/install.php',
  profile:'wp-admin/profile.php',administrators:'wp-admin/users.php?role=administrator'
} as const;

export function localAdminUrl(project:Project,state:AppState,page:string){
  if(!Object.hasOwn(wpPaths,page)||!validProjectDomain(project.domain))throw new Error('Invalid local WordPress page.');
  const secure=project.secure&&project.certificate?.status==='active';
  const port=project.profile?.isolated?(secure?project.profile?.httpsPort:project.profile?.httpPort):secure?443:state.services.find(s=>s.id==='apache')?.port;
  if(!port||!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid project port.');
  return new URL(wpPaths[page as keyof typeof wpPaths],(secure?'https://':'http://')+project.domain+':'+port+'/').href;
}

const busy=new Set<string>();
export async function projectLab(runtime:RuntimeManager,request:Record<string,unknown>):Promise<unknown>{
  const state=runtime.snapshot(),project=state.projects.find(p=>p.id===request.projectId);
  if(!project || !path.isAbsolute(project.path) || (await lstat(project.path)).isSymbolicLink())throw new Error('Project not found or linked path.');
  const action=request.action,data=state.settings.dataDirectory;
  if(action==='wp-info') return wpDetails(project,state,runtime);
  if(busy.has(project.id))throw new Error('A project operation is already running.');
  busy.add(project.id);
  try{
    if(action==='scan')return scanPhp(state,project,Number(request.offset??0));
    if(action==='wp-open'||action==='wp-link'||action==='wp-maintenance'){
      const wp=await wpDetails(project,state,runtime);
      if(!wp.installed)throw new Error('WordPress not found.');
      if(action==='wp-maintenance'){
        if(!wp.configured||request.confirm!==true||typeof request.enable!=='boolean')throw Error('Confirm the maintenance change first.');
        const file=plainPath(await safePath(project.path,'.maintenance',true));
        if(request.enable){
          if(wp.maintenance.status!=='off')throw Error('Existing maintenance file left unchanged.');
          writeFileSync(file,marker(project,Math.floor(Date.now()/1000)),{flag:'wx'});
        }else{
          if(!wp.maintenance.until||request.until!==wp.maintenance.until||
             (await readBounded(file,256)).toString('utf8')!==marker(project,request.until/1000-600))
            throw Error('Maintenance file changed or not managed by LocalDeck.');
          unlinkSync(file);
        }
        return wpDetails(project,state,runtime);
      }
      if(action==='wp-link'){
        if(!wp.database||request.confirm!==true||project.profile?.databaseName)throw new Error('Database cannot be linked.');
        if(!runtime.refreshDatabases().databases.some(d=>d.name===wp.database))throw new Error('The local database was not found.');
        runtime.updateProjectProfile(project.id,{databaseName:wp.database});
        const updated=runtime.snapshot(); return wpDetails(updated.projects.find(p=>p.id===project.id)!,updated,runtime);
      }
      if(!['apache','php','mysql'].every(id=>state.services.some(s=>s.id===id&&s.status==='running'&&s.health==='healthy')))throw new Error('Start Apache, PHP and MySQL first.');
      if(wp.configured&&!wp.database)throw new Error('The WordPress database is not a verified local connection.');
      const page=String(request.page);
      const url=new URL(localAdminUrl(project,state,page));
      if(page==='updates'){
        if(wp.maintenance.status==='active')throw Error('Disable maintenance mode before updating.');
        const snap=state.snapshots.find(s=>s.id===request.snapshotId&&s.projectId===project.id);
        const age=snap?Date.now()-Date.parse(snap.createdAt):NaN;
        if(!wp.matchesDatabase||!snap?.includesDatabase||!Number.isFinite(age)||age<0||age>15*60*1000)
          throw Error('A fresh snapshot with the linked WordPress database is required.');
        await withArchive(data,project,snap,async archive=>{
          if(!archive.sql||archive.databaseName!==wp.database||!(await lstat(archive.sql)).size||
             !(await readFile(await safePath(archive.projectDir,'wp-config.php'))).equals(await readFile(await safePath(project.path,'wp-config.php'))))
            throw Error('Snapshot and WordPress configuration do not match.');
        });
      }
      if(request.slug!==undefined){
        if(page!=='plugins'&&page!=='themes')throw new Error('Unsupported WordPress extension page.');
        const extension=wp[page].find(e=>e.slug===request.slug);
        if(!extension)throw new Error('Extension no longer available.');
        url.searchParams.set(page==='themes'?'theme':'s',page==='themes'?extension.slug:extension.name);
      }
      if(!url.hostname.endsWith('.localhost')){
        const {lookup}=await import('node:dns/promises');
        const resolved=await lookup(url.hostname,{all:true});
        if(!resolved.length||resolved.some(addr=>!['127.0.0.1','::1'].includes(addr.address)))throw new Error('This local domain does not resolve exclusively to loopback.');
      }
      const {shell}=await import('electron');
      await shell.openExternal(url.href);
      return {opened:true};
    }
    const snap=state.snapshots.find(s=>s.id===request.snapshotId&&s.projectId===project.id);
    if(!snap)throw new Error('No matching snapshot.');
    if(action==='wp-change'){
      if(request.confirm!==true||typeof request.debug!=='boolean'||Date.now()-Date.parse(snap.createdAt)>15*60*1000)throw new Error('Create a fresh snapshot first.');
      const config=await safePath(project.path,'wp-config.php');
      const contents=await readFile(config,'utf8'),next=changeDebug(contents,request.debug);
      await withArchive(data,project,snap,async archive=>{
        if(await readFile(await safePath(archive.projectDir,'wp-config.php'),'utf8')!==contents)throw new Error('Configuration changed after the snapshot.');
      });
      const tmp=path.join(project.path,'.localdeck-'+randomUUID()+'.tmp');
      try{
        await writeFile(tmp,next,{flag:'wx'});
        if(await readFile(config,'utf8')!==contents)throw new Error('Configuration changed while saving.');
        await rename(tmp,config);
      }finally{await rm(tmp,{force:true})}
      return wpDetails(project,state,runtime);
    }
    if(!['inspect','copy','restore-file'].includes(String(action)))throw new Error('Unsupported action.');
    return await withArchive(data,project,snap,async archive=>{
      if(action==='inspect'){
        const report=await compareFiles(project.path,archive.projectDir);
        const wp=existsSync(path.join(archive.projectDir,'wp-settings.php'));
        const tables=await compareTables(runtime,state,project,archive);
        return {digest:archive.digest,database:!!archive.sql,tables,wp,...report};
      }
      if(action==='restore-file')return restoreOne(data,project,archive,request);
      if(request.confirm!==true||request.digest!==archive.digest)throw new Error('Inspect the snapshot first.');
      return copyArchive(runtime,state,project,archive);
    });
  }finally{busy.delete(project.id)}
}
