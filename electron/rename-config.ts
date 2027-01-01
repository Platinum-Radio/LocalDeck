import path from 'node:path';
import {createHash} from 'node:crypto';
import {lstatSync,mkdirSync,openSync,fstatSync,readFileSync,writeFileSync,writeSync,ftruncateSync,fsyncSync,closeSync,readdirSync} from 'node:fs';
import {gunzipSync,gzipSync} from 'node:zlib';
import {parseDocument} from 'yaml';
import {plainPath} from './removal-safety.js';
import type {Project} from './types.js';

// Intentionally no arbitrary string or SQL replacement. Only addresses belonging
// to this local server, absolute paths and known config fields are migrated.
const hash=(raw:Buffer|string)=>createHash('sha256').update(raw).digest('hex');
const escapeRx=(s:string)=>s.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');
function invalid(error:string):never{throw Error('Projectconfiguratie: '+error)}
const nameOk=(v:string)=>/^[a-zA-Z0-9_$-]{1,64}$/.test(v);
const localHost=(v:string)=>/^(?:localhost|127\.0\.0\.1|\[?::1\]?)(?::\d+)?$/i.test(v.trim());
const maxFile=4*1024*1024;
type Context=ReturnType<typeof context>;
type Change={file:string;label:string;original:Buffer;next:Buffer};
type Report={files:string[];warnings:string[];digest:string};
type Entry={file:string;label:string;category:'web'|'private'};
function context(before:Project,after:Project,dataRoot:string){
 const web=plainPath(before.path),target=plainPath(after.path);
 const db=before.profile?.databaseName,to=after.profile?.databaseName;
 if(db&&to&&db!==to&&(!nameOk(db)||!nameOk(to)))invalid('Ongeldige databasenaam.');
 const domains=new Map<string,string>();
 function link(from:string,to:string){
  const valid=(name:string)=>/^(?:[a-z0-9-]+\.)+(?:local|test|localhost)$/i.test(name);
  if(!valid(from)||!valid(to))invalid('Onbekend lokaal domein.');
  if(from!==to)domains.set(from,to);
 }
 link(before.domain,after.domain);
 for(const [index,alias] of (before.localAliases??[]).entries()){
  const destination=after.localAliases?.[index]?.domain||after.localAliases?.[0]?.domain;
  if(!destination)invalid('Nieuw lokaal alias ontbreekt.');
  link(alias.domain,destination);
 }
 function data(name?:string){
  if(!name)return;
  if(!/^[a-z0-9][a-z0-9_-]{0,100}$/i.test(name))invalid('Ongeldige privémap.');
  return plainPath(path.join(plainPath(dataRoot),name));
 }
 const store=data(before.siteDataDirectory),destination=data(after.siteDataDirectory);
 if(store&&!destination)invalid('Nieuwe privémap ontbreekt.');
 const paths:[[string,string],...[string,string][]]=[[web,target]];
 if(store&&destination)paths.push([store,destination]);
 const substitutions=new Map<string,string>();
 for(const [from,to] of paths){
  if(from===to)continue;
  for(const sep of ['/','\\','\\\\']){
   const convert=(s:string)=>s.replace(/[\\/]/g,()=>sep);
   substitutions.set(convert(from),convert(to));
  }
 }
 const sorted=(items:Map<string,string>)=>[...items].sort(([a],[b])=>b.length-a.length);
 const routes=sorted(domains).map(([a,b])=>[new RegExp('(?<![A-Za-z0-9._-])'+escapeRx(a)+'(?![A-Za-z0-9._-])','gi'),b] as const);
 const absolute=sorted(substitutions).map(([a,b])=>[new RegExp('(?<![A-Za-z0-9._-])'+escapeRx(a)+'(?=$|[\\\\/\\s"\\x27\\x60;])',process.platform==='win32'?'gi':'g'),b] as const);
 function replaceLocal(raw:string,source=false){
  for(const [rx,value] of routes)raw=raw.replace(rx,(match,index:number)=>{
   if(source){
    // Restrict code changes to local literals, e-mail hosts or URL authorities,
    // not e.g. production URL paths, arbitrary text, keys, or login values.
    const left=raw.slice(Math.max(0,index-120),index),right=raw.slice(index+match.length,index+match.length+100);
    if(!/(?:https?:\/\/|wss?:\/\/|["'\x60@]|["'\x60]\/\/)$/i.test(left)
       ||!/^(?::\d{1,5})?(?:$|[\\/?#'"\x60;>,\s)])/i.test(right)
       ||/^:[^/]*@/.test(right)
       ||/(?:pwd|password|token|secret|passwd|username|user|api_?key|salt)["']?\s*(?:=>|=|,|:)\s*["'][^"']*$/i.test(left))return match;
   }
   return value;
  });
  for(const [rx,value] of absolute)raw=raw.replace(rx,()=>value);
  return raw;
 }
 return {web,target,db,to,store,destination,domains,replaceLocal,before,after};
}
function envValue(key:string,input:string,c:Context,local:boolean){
 if(!input)return input;
 if(/^(?:DB_DATABASE|DB_NAME|MYSQL_DATABASE|DATABASE_NAME)$/i.test(key)){
  return local&&c.db===input&&c.to?c.to:input;
 }
 if(/^(?:DATABASE_URL|DB_URL|MYSQL_URL)$/i.test(key)&&c.db&&c.to){
  const pattern=/^(mysql(?:\+\w+)?:\/\/(?:[^@/\s?#]*@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/)([^/?#]+)([?#].*)?$/i;
  return input.replace(pattern,(_m,base,name,end)=>base+(name===c.db?c.to:name)+(end||''));
 }
 if(/^(?:APP_URL|SITE_URL|BASE_URL|WP_HOME|WP_SITEURL|LOCALDECK_URL|APP_DOMAIN|SITE_DOMAIN|DOMAIN|ASSET_URL|PRIVATE_DIR|DATA_DIR|PROJECT_DIR|DOCUMENT_ROOT|APP_PATH|MAIL_FROM_ADDRESS)$/i.test(key))return c.replaceLocal(input);
 if(key==='APP_NAME'&&input===c.before.name&&/^[\p{L}\d._-]+$/u.test(c.after.name))return c.after.name;
 return input;
}
function patchEnvironment(env:Record<string,string>,c:Context){
 const out={...env};
 const local=!env.DB_HOST||localHost(env.DB_HOST);
 for(const [k,v] of Object.entries(env))if(typeof v==='string')out[k]=envValue(k,v,c,local);
 return out;
}
export function renameProfileEnv(before:Project,after:Project,dataRoot=path.resolve(before.path,'../../data')){
 return patchEnvironment(before.profile?.env||{},context(before,after,dataRoot));
}
function dotenv(text:string,c:Context){
 const host=text.match(/^[ \t]*(?:export[ \t]+)?DB_HOST[ \t]*=[ \t]*["']?([^"'\s#]+)/im)?.[1];
 const local=!host||localHost(host);
 return text.replace(/^([ \t]*(?:export[ \t]+)?(\w+)[ \t]*=[ \t]*)(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s"'#]*))(?=[ \t]*(?:#.*)?\r?$)/gm,
  (_m,start,key,doubled,single,raw)=>{
   const q=doubled!==undefined?'"':single!==undefined?"'":'';
   return start+q+envValue(key,doubled??single??raw,c,local)+q;
  });
}
function capsule(text:string,c:Context,yml:boolean){
 const doc=yml?parseDocument(text,{strict:true}):null;
 if(doc?.errors.length||doc?.warnings.length)invalid('Ongeldige project-YAML.');
 const item=doc?doc.toJS({maxAliasCount:50}):JSON.parse(text);
 if(!item||typeof item!=='object'||Array.isArray(item))invalid('Onbekende projectdata.');
 let changed=false;
 function field(keys:string[],v:string|undefined){
  if(v===undefined)return;
  let p=item;
  for(const key of keys.slice(0,-1)){
   if(!p||typeof p!=='object'||!Object.hasOwn(p,key))return;
   p=p[key];
  }
  const key=keys.at(-1)!;
  if(!p||typeof p!=='object'||!Object.hasOwn(p,key)||typeof p[key]!=='string'||p[key]===v)return;
  if(doc)doc.setIn(keys,v);
  p[key]=v;changed=true;
 }
 if(item.name===c.before.name)field(['name'],c.after.name);
 if(item.domain===c.before.domain)field(['domain'],c.after.domain);
 if(item.database?.name===c.db)field(['database','name'],c.to);
 if(item.profile?.databaseName===c.db)field(['profile','databaseName'],c.to);
 if(typeof item.documentRoot==='string')field(['documentRoot'],c.replaceLocal(item.documentRoot));
 for(const keys of [['env'],['profile','env']]){
  const env=keys.length===1?item.env:item.profile?.env;
  if(!env||typeof env!=='object')continue;
  for(const [k,v] of Object.entries(patchEnvironment(env,c)))if(typeof v==='string')field([...keys,k],v);
 }
 if(!changed)return text;
 return doc?doc.toString({lineWidth:110}):JSON.stringify(item,null,2);
}
function privateDatabase(text:string,c:Context){
 if(!c.db||!c.to||c.db===c.to)return text;
 const wire=JSON.parse(text);
 if(!wire||Array.isArray(wire)||typeof wire!=='object')return text;
 if(wire.host&&!localHost(String(wire.host)))return text;
 let changed=false;
 for(const key of ['database','dbname','db_name','schema','DB_DATABASE']){
  if(wire[key]===c.db){wire[key]=c.to;changed=true}
 }
 return changed?JSON.stringify(wire,null,2):text;
}
function source(text:string,c:Context,file:string){
 const php=/\.php(?:\.gz)?$/i.test(file);
 const htaccess=path.basename(file).toLowerCase()==='.htaccess';
 const phpHost=php?text.match(/(?:['"](?:DB_HOST|host)['"]\s*(?:,|=>)|\$db_?host\s*=)\s*['"]([^'"]+)['"]/i)?.[1]:undefined;
 const lines=text.split('\n');
 return lines.map(line=>{
  if(/^\s*(?:\/\/|#|\/\*)/.test(line))return line;
  if(htaccess&&!/^\s*(?:Rewrite(?:Cond|Rule|Base)|Redirect(?:Match)?|SetEnv|Header)\s/i.test(line))return line;
  let next=c.replaceLocal(line,!htaccess);
  if(htaccess)for(const [from,to] of c.domains){
   const expr=from.replaceAll('.','\\.');
   next=next.replace(new RegExp('(?<![A-Za-z0-9._-])'+escapeRx(expr)+'(?![A-Za-z0-9._-])','gi'),()=>to.replaceAll('.','\\.'));
  }
  if(php&&c.db&&c.to&&c.db!==c.to){
   // DSN values must use a local server; never change a production connection.
   next=next.replace(/mysql:[^\s'"{}$]+/gi,dsn=>{
    const host=dsn.match(/(?:^mysql:|;)host=([^;]+)/i)?.[1];
    if(!host||!localHost(host))return dsn;
    return dsn.replace(/((?:^mysql:|;)dbname=)([^;]+)/i,(_m,prefix,name)=>prefix+(name===c.db?c.to:name));
   });
   if(!phpHost||localHost(phpHost)){
    next=next.replace(/((?:['"](?:DB_NAME|DB_DATABASE|dbname|database)['"]\s*(?:,|=>)|(?:\$|const\s+)(?:DB_NAME|DB_DATABASE|dbname|database)\s*=)\s*)(['"])([A-Za-z0-9_$-]+)\2/gi,
     (_m,prefix,q,db)=>prefix+q+(db===c.db?c.to:db)+q);
   }
  }
  return next;
 }).join('\n');
}
function transform(bytes:Buffer,entry:Entry,c:Context,lock?:{from:string;to:string}){
 const gzip=entry.file.endsWith('.gz');
 const raw=gzip?gunzipSync(bytes,{maxOutputLength:maxFile}):bytes;
 const bom=raw.subarray(0,3).equals(Buffer.from([239,187,191]));
 const text=new TextDecoder('utf-8',{fatal:true}).decode(raw);
 if(text.includes('\0'))invalid('Geen tekstbestand.');
 const name=path.basename(entry.file).toLowerCase();
 let next=text;
 if(name==='.localdeck.lock.json'){
  if(!lock)return bytes;
  const obj=JSON.parse(text);
  if(obj.blueprintHash!==lock.from)invalid('De lockfile hoort niet bij deze capsule.');
  obj.blueprintHash=lock.to;
  next=JSON.stringify(obj,null,2);
 }else if(name==='.localdeck.yml'||name==='.localdeck.json')next=capsule(text,c,name.endsWith('.yml'));
 else if(name.startsWith('.env'))next=dotenv(text,c);
 else if(entry.category==='private'&&name==='database.json')next=privateDatabase(text,c);
 else next=source(text,c,entry.file);
 if(text===next)return bytes;
 if(name.startsWith('.localdeck.')&&text.includes('\r\n'))next=next.replace(/\r?\n/g,'\r\n');
 const out=Buffer.from((bom?'\uFEFF':'')+next,'utf8');
 return gzip?gzipSync(out,{level:9}):out;
}
function readSafe(file:string){
 const st=lstatSync(plainPath(file));
 if(!st.isFile()||st.nlink!==1||st.size>maxFile)invalid('Ongeldig bestand, koppeling of bestand groter dan 4 MiB.');
 const fd=openSync(file,'r');
 try{
  const open=fstatSync(fd);
  if(open.dev!==st.dev||open.ino!==st.ino||open.nlink!==1||open.size!==st.size)invalid('Bestand gewijzigd.');
  const bytes=readFileSync(fd);
  if(bytes.length!==open.size)invalid('Bestand gewijzigd.');
  return bytes;
 }finally{closeSync(fd)}
}
function entries(c:Context){
 const items:Entry[]=[];
 const folders=['config','public','src','app','inc','includes','assets','js','resources','lib','static'];
 const trustedPrivate=/^(database\.json|config\.php|database\.php|\.env(?:\.localdeck|\.local)?)$/i;
 const config=/^(?:\.env(?:\.localdeck|\.local|\.development|\.development\.local)?|\.htaccess|\.localdeck\.(?:json|yml|lock\.json))$/i;
 const script=/\.(?:php|mjs|js|html?|css)(?:\.gz)?$/i;
 let count=0;
 function scan(dir:string,category:Entry['category'],depth:number){
  const files=readdirSync(plainPath(dir),{withFileTypes:true});
  for(const entry of files){
   if(++count>25000)invalid('Te veel configuratiebestanden.');
   const name=entry.name,file=path.join(dir,name);
   if(category==='private'&&!trustedPrivate.test(name))continue;
   if(entry.isDirectory()&&depth<3&&folders.includes(name.toLowerCase())){
    scan(file,category,depth+1);
   }else if(category==='private'||script.test(name)||(!depth&&config.test(name))||name==='.htaccess'){
    const label=category==='private'?'data/'+name:'website/'+path.relative(c.web,file).replace(/\\/g,'/');
    if(!entry.isFile()||entry.isSymbolicLink())invalid('Onveilige koppeling: '+label);
    items.push({file,label,category});
   }
  }
 }
 scan(c.web,'web',0);
 for(const app of c.before.installedApps||[]){
  if(app.kind!=='wordpress'||app.root)continue;
  if(!/^[a-z0-9][a-z0-9-]{0,39}$/.test(app.slug))invalid('Onbekende WordPress-map.');
  const file=plainPath(path.join(c.before.documentRoot||c.web,app.slug,'wp-config.php'));
  const rel=path.relative(c.web,file);
  if(rel.startsWith('..')||path.isAbsolute(rel))invalid('WordPress buiten project.');
  if(!items.some(e=>e.file===file)&&lstatSync(file,{throwIfNoEntry:false}))
    items.push({file,label:'website/'+rel.replaceAll('\\','/'),category:'web'});
 }
 if(c.store&&lstatSync(c.store,{throwIfNoEntry:false}))scan(c.store,'private',0);
 // YAML is hashed *after* serializing; lockfile must be processed last.
 return items.sort((a,b)=>Number(a.label.endsWith('.localdeck.lock.json'))-Number(b.label.endsWith('.localdeck.lock.json'))||a.label.localeCompare(b.label));
}
function plan(before:Project,after:Project,dataRoot:string){
 const c=context(before,after,dataRoot);
 const changes:Change[]=[],warnings:string[]=[];
 let total=0,lock:{from:string;to:string}|undefined;
 const parts:string[]=[];
 for(const item of entries(c)){
  let original:Buffer,next:Buffer;
  try{
   original=readSafe(item.file);
   total+=original.length;
   if(total>64*1024*1024)invalid('Meer dan 64 MiB.');
   next=transform(original,item,c,lock);
  }catch{throw Error('Projectconfiguratie: controleer '+item.label+' (UTF-8, max. 4 MiB per bestand, 64 MiB totaal, geen koppelingen of afwijkende lockfile).')}
  const from=hash(original),to=hash(next);
  parts.push(JSON.stringify([item.label,from,to]));
  if(from===to)continue;
  if(item.label==='website/.localdeck.yml')lock={from,to};
  changes.push({file:item.file,label:item.label,original,next});
 }
 if(changes.some(e=>/\.(?:js|mjs|php|css|html?)(?:\.gz)?$/i.test(e.file))){
  warnings.push('Lokale domein-, pad- of databaseverwijzingen in websitecode worden bijgewerkt. Controleer maatwerk na afloop.');
 }
 const report:Report={files:changes.map(e=>e.label),warnings,digest:hash(JSON.stringify([c.web,c.target,c.store,c.destination,before.name,after.name,before.domain,after.domain,c.db,c.to,parts]))};
 return {report,changes};
}
export async function inspectRenameConfig(before:Project,after:Project,dataRoot=path.resolve(before.path,'../../data')){
 return plan(before,after,dataRoot).report;
}
// In-place via a checked file handle: preserve NTFS permissions and avoid
// putting a temporary copy of a private .env under the document root.
function exchange(file:string,old:Buffer,next:Buffer){
 const st=lstatSync(plainPath(file));
 if(!st.isFile()||st.nlink!==1||st.size!==old.length)invalid('Bestand gewijzigd.');
 const fd=openSync(file,'r+');
 function save(bytes:Buffer){
  for(let offset=0;offset<bytes.length;){
   const count=writeSync(fd,bytes,offset,bytes.length-offset,offset);
   if(!count)invalid('Schrijven afgebroken.');
   offset+=count;
  }
  ftruncateSync(fd,bytes.length);
  fsyncSync(fd);
 }
 try{
  const open=fstatSync(fd);
  if(open.dev!==st.dev||open.ino!==st.ino||open.nlink!==1||open.size!==old.length||!readFileSync(fd).equals(old))invalid('Bestand na controle gewijzigd.');
  try{
   save(next);
   if(!readSafe(file).equals(next))invalid('Schrijfcontrole mislukt.');
  }catch(error){save(old);throw error}
 }finally{closeSync(fd)}
}

export async function applyRenameConfig(before:Project,after:Project,backupDir:string,expectedDigest?:string,dataRoot=path.resolve(before.path,'../../data')){
 const {report,changes}=plan(before,after,dataRoot);
 if(expectedDigest!==undefined&&report.digest!==expectedDigest)invalid('Controleer de gewijzigde bestanden opnieuw.');
 const c=context(before,after,dataRoot);
 const base=plainPath(path.join(plainPath(backupDir),'rename-config'));
 for(const root of [c.web,c.target,c.store,c.destination]){
  if(!root)continue;
  const rel=path.relative(root,base);
  if(!rel||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)))invalid('Reservekopie mag niet binnen de site staan.');
 }
 if(lstatSync(base,{throwIfNoEntry:false}))invalid('Herstelmap bestaat al.');
 mkdirSync(base,{recursive:true,mode:0o700});
 const backups=changes.map((change,index)=>{
  const file=plainPath(path.join(base,index+'.bak'));
  writeFileSync(file,change.original,{flag:'wx',mode:0o600});
  if(!readSafe(file).equals(change.original))invalid('Reservekopie wijkt af.');
  return {file:change.label,backup:index+'.bak',before:hash(change.original),after:hash(change.next)};
 });
 writeFileSync(plainPath(path.join(base,'manifest.json')),JSON.stringify(backups,null,2),{flag:'wx',mode:0o600});
 let applied=0;
 async function rollback(){
  const failures:string[]=[];
  for(let i=applied-1;i>=0;i--){
   const item=changes[i];
   try{
    const original=readSafe(path.join(base,backups[i].backup));
    if(hash(original)!==backups[i].before)invalid('Reservekopie wijkt af.');
    if(!readSafe(item.file).equals(original))exchange(item.file,item.next,original);
   }catch{failures.push(item.label)}
  }
  if(failures.length)invalid('Handmatige controle nodig: '+failures.join(', '));
  applied=0;
 }
 try{
  for(const item of changes){exchange(item.file,item.original,item.next);applied++}
 }catch(error){await rollback();throw error}
 return {...report,rollback};
}
