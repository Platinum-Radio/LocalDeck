import path from 'node:path';
import {lstatSync,readFileSync,readdirSync} from 'node:fs';
import type {PhpConfig} from './php-manager-types.js';
import {plainPath} from './removal-safety.js';

// DLL names come only from this list, never from a site, package or IPC path.
// mbstring must be loaded before exif on Windows.
const extensions=[
 'mbstring','bz2','curl','dba','enchant','exif','fileinfo','ftp','gd','gettext','gmp','imap','intl',
 'ldap','mysqli','odbc','openssl','pdo_firebird','pdo_mysql','pdo_odbc','pdo_pgsql','pdo_sqlite',
 'pgsql','redis','shmop','snmp','soap','sockets','sodium','sqlite3','sysvshm','tidy','xsl','zip'
];
const limits:Record<string,[number,number]>={
 max_input_vars:[100,100000],max_file_uploads:[1,500],max_input_time:[1,1800],default_socket_timeout:[1,600],
 'session.gc_maxlifetime':[60,2592000],precision:[1,20],realpath_cache_ttl:[0,86400],
 'pcre.backtrack_limit':[1000,10000000],'pcre.recursion_limit':[100,100000]
};
const boolKeys=['html_errors','log_errors','output_buffering','short_open_tag','zlib.output_compression','session.cookie_httponly','session.use_strict_mode'];
const inRange=(n:number,min:number,max:number)=>Number.isInteger(n)&&n>=min&&n<=max;
const invalid=()=>new Error('PHP Manager: ongeldige instellingen / invalid settings.');
function extraLines(text:string){
 if(typeof text!=='string'||text.length>2048||text.includes('\0'))throw invalid();
 const directives=new Map<string,string>();
 for(const [index,line] of text.split(/\r?\n/).entries()){
  if(!line.trim()||line.trimStart().startsWith(';'))continue;
  const match=/^([a-z][a-z0-9._]*)[ \t]*=[ \t]*([A-Za-z0-9_+./-]{1,80})$/i.exec(line.trim());
  const name=match?.[1].toLowerCase()??'',value=match?.[2]??'';
  let ok=false;
  if(Object.hasOwn(limits,name))ok=/^(?:0|[1-9]\d*)$/.test(value)&&inRange(Number(value),...limits[name]);
  if(boolKeys.includes(name))ok=/^(?:on|off|1|0)$/i.test(value);
  if(name==='date.timezone'&&/^[a-z][a-z0-9_+-]*(?:\/[a-z][a-z0-9_+-]*){0,2}$/i.test(value)){
   try{new Intl.DateTimeFormat('en',{timeZone:value});ok=true}catch{/* invalid zone */}
  }
  if(!ok||directives.has(name))throw Error('php.ini: controleer regel / check line '+(index+1)+'.');
  directives.set(name,value);
 }
 return [...directives].map(([key,value])=>key+'='+value);
}

export function validateConfig(c:PhpConfig):void{
 if(!c||typeof c!=='object'||Array.isArray(c)||typeof c.version!=='string'||!/^[1-9]\d?\.(?:0|[1-9]\d?)(?:\.(?:0|[1-9]\d{0,2}))?$/.test(c.version)||
  typeof c.follow!=='boolean'||typeof c.errors!=='boolean'||typeof c.xdebug!=='boolean'||
  !inRange(c.memory,32,4096)||!inRange(c.upload,1,1024)||!inRange(c.timeout,1,1800)||
  !c.extensions||typeof c.extensions!=='object'||Array.isArray(c.extensions)||
  ![Object.prototype,null].includes(Object.getPrototypeOf(c.extensions))||
  Object.entries(c.extensions).some(([name,value])=>!extensions.includes(name)||typeof value!=='boolean'))throw invalid();
 extraLines(c.ini);
}

export function phpLocalFile(file:string){
 const stat=lstatSync(plainPath(file),{throwIfNoEntry:false});
 if(stat&&(!stat.isFile()||stat.nlink!==1))throw Error('PHP Manager: ongeldig bestand / invalid file.');
 return stat;
}
function extensionDefaults(dir:string){
 const file=path.join(dir,'php.ini'),stat=phpLocalFile(file);
 if(!stat||stat.size>1024*1024)throw Error('PHP Manager: controleer php.ini / check php.ini.');
 const defaults=new Set<string>();
 for(const line of readFileSync(file,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/)){
  const value=/^\s*(?:zend_)?extension\s*=\s*([^;]+?)(?:\s*;.*)?$/i.exec(line)?.[1];
  if(!value)continue;
  const name=path.win32.basename(value.trim().replace(/^["']|["']$/g,'')).toLowerCase().replace(/^php_/,'').replace(/\.dll$/,'');
  if(extensions.includes(name)||name==='opcache')defaults.add(name);
 }
 return defaults;
}

export function phpIniPlan(dir:string,config:PhpConfig){
 validateConfig(config);
 const defaults=extensionDefaults(dir);
 const ext=plainPath(path.join(dir,'ext')).replaceAll('\\','/');
 if(/["$\x00-\x1f]/.test(ext))throw invalid();
 const files=readdirSync(ext);
 const has=(file:string)=>files.includes(file)&&!!phpLocalFile(path.join(ext,file));
 const inventory=extensions.map(name=>({
  name,enabled:Object.hasOwn(config.extensions,name)?config.extensions[name]:defaults.has(name),available:has('php_'+name+'.dll')
 })).filter(item=>item.available||item.enabled||Object.hasOwn(config.extensions,item.name));
 const xdebugs=files.filter(name=>/^php_xdebug(?:-[a-zA-Z0-9_.-]+)?\.dll$/i.test(name)&&has(name));
 const xdebug=xdebugs.includes('php_xdebug.dll')?'php_xdebug.dll':xdebugs.length===1?xdebugs[0]:undefined;
 const modules=inventory.filter(item=>item.enabled&&item.available).map(item=>'extension='+item.name);
 if(defaults.has('opcache')&&has('php_opcache.dll'))modules.push('zend_extension=php_opcache.dll');
 if(config.xdebug&&xdebug)modules.push('zend_extension='+xdebug);
 const missing=inventory.filter(item=>item.enabled&&!item.available).map(item=>item.name);
 if(config.xdebug&&!xdebug)missing.push('xdebug');
 const ini=[
  '[PHP]','; LocalDeck PHP Manager 2.0','extension_dir="'+ext+'"',...modules,
  'memory_limit='+config.memory+'M','file_uploads=On','upload_max_filesize='+config.upload+'M',
  'post_max_size='+(config.upload+8)+'M','max_execution_time='+config.timeout,
  'display_errors='+(config.errors?'On':'Off'),'display_startup_errors=Off','log_errors=On',
  'error_reporting=E_ALL','expose_php=Off','enable_dl=Off','user_ini.filename=""','short_open_tag=Off',
  ...extraLines(config.ini),
  ...(config.xdebug?['xdebug.mode=debug','xdebug.start_with_request=trigger','xdebug.discover_client_host=0','xdebug.client_host=127.0.0.1','xdebug.client_port=9003']:[]),
  ''
 ].join('\r\n');
 return {ini,modules,inventory,xdebug,missing,ext};
}

// Build from typed settings. Never splice arbitrary php.ini fragments from a website.
export function buildPhpIni(dir:string,config:PhpConfig):string{
 const plan=phpIniPlan(dir,config);
 if(plan.missing.length)throw Error('PHP: ontbrekende extensie / missing extension: '+plan.missing.join(', '));
 return plan.ini;
}
