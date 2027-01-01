import path from 'node:path';
import {createHash} from 'node:crypto';
import {lookup} from 'node:dns/promises';
import {BlockList,isIP} from 'node:net';
import {get} from 'node:https';
import {lstatSync,realpathSync} from 'node:fs';
import {mkdir,open,readdir,writeFile} from 'node:fs/promises';
import {plainPath,treeIdentity} from './removal-safety.js';
import {catalogFiles} from './application-archives.js';

export interface NewPackage {
 version:string;
 source:string;
 sha:string;
 size:number;
 prefix:string;
 mode:'static'|'php'|'mysql';
 adminPath:string;
}

const invalid=():never=>{throw Error('Controleer de pakketgegevens, het openbare HTTPS-adres en de ZIP-inhoud.')};
function packagePath(value:unknown,folder:boolean):value is string{
 if(value==='')return true;
 if(typeof value!=='string'||value.length>200||folder&&!value.endsWith('/'))return false;
 return value.replace(/\/$/,'').split('/').every(part=>
  /^[a-z0-9_][a-z0-9._-]*$/i.test(part)&&!part.endsWith('.')&&!/^(con|nul|prn|aux|com\d|lpt\d)(?:\.|$)/i.test(part));
}

function packageSource(value:unknown):value is string{
 if(typeof value!=='string'||value.length>1024)return false;
 const match=/^https:\/\/([a-z0-9.-]+)\/([a-zA-Z0-9._+/-]*\.zip)$/.exec(value);
 if(!match||/\/\/|\/\.{1,2}\//.test('/'+match[2]))return false;
 const host=match[1].toLowerCase();
 if(host.length>253||!/\.[a-z]{2,63}$/.test(host)||!host.split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))||
   /\.(localhost|test|local|internal|lan|home|onion|invalid|example|arpa|intranet|corp|alt)$/.test(host))return false;
 const url=URL.parse(value);
 return !!url&&url.hostname===host&&url.pathname==='/'+match[2]&&isIP(host)===0;
}

// No script, post-install hook, explicit port or administrator-supplied request headers.
export function normalizePackage(value:unknown):NewPackage{
 if(!value||typeof value!=='object'||Array.isArray(value))return invalid();
 const fields=['version','source','sha','size','prefix','mode','adminPath'];
 if(Object.keys(value).length!==fields.length||!fields.every(key=>Object.hasOwn(value,key)))return invalid();
 const {version,source,sha,size,prefix,mode,adminPath}=value as Record<string,unknown>;
 if(typeof version!=='string'||!/^[0-9a-z][0-9a-z._+-]{0,47}$/i.test(version)||
    typeof sha!=='string'||!/^[0-9a-f]{64}$/.test(sha)||!packageSource(source)||
    typeof size!=='number'||!Number.isSafeInteger(size)||size<1||size>160000000||
    (mode!=='static'&&mode!=='php'&&mode!=='mysql')||!packagePath(prefix,true)||!packagePath(adminPath,false))return invalid();
 return {version,source,sha,size,prefix,mode,adminPath};
}

export const packageFile=(pkg:NewPackage)=>'pkg-'+normalizePackage(pkg).sha+'.zip';

// Conservative subset of routable addresses. No mapped addresses, NAT64,
// documentation ranges, shared, reserved or local networks.
const excluded=new BlockList();
for(const cidr of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
 '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16',
 '198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/3',
 '2001::/23','2001:db8::/32','2002::/16','3fff::/20']){
 const [network,bits]=cidr.split('/');
 excluded.addSubnet(network,Number(bits),isIP(network)===6?'ipv6':'ipv4');
}
const globalV6=new BlockList();
globalV6.addSubnet('2000::',3,'ipv6');
function routable(ip:string){
 if(isIP(ip)===4)return !excluded.check(ip,'ipv4');
 return !ip.includes('%')&&isIP(ip)===6&&globalV6.check(ip,'ipv6')&&!excluded.check(ip,'ipv6');
}

async function download(pkg:NewPackage):Promise<Buffer>{
 const url=new URL(pkg.source);
 const addresses=await lookup(url.hostname,{all:true,order:'ipv4first'});
 if(!addresses.length||addresses.some(({address})=>!routable(address)))throw Error('Alleen publieke pakketservers zijn toegestaan.');
 // Pin the validated address for this one TLS request; keep the original
 // hostname for SNI, certificate verification and the HTTP Host field.
 const {address,family}=addresses[0];
 return new Promise((resolve,reject)=>{
  const fail=()=>reject(Error('Pakket niet ontvangen. Gebruik een directe HTTPS-link zonder omleiding.'));
  const req=get({hostname:address,family,port:443,servername:url.hostname,agent:false,rejectUnauthorized:true,
   headers:{Host:url.hostname,'Accept-Encoding':'identity'},path:url.pathname,signal:AbortSignal.timeout(240000)},res=>{
   const length=res.headers['content-length'];
   if(res.statusCode!==200||length!==undefined&&length!==String(pkg.size)||
      res.headers['content-encoding']&&res.headers['content-encoding']!=='identity'){
    res.destroy();fail();return;
   }
   const data=Buffer.alloc(pkg.size);
   let pos=0;
   res.on('data',(chunk:Buffer)=>{
    if(pos+chunk.length>pkg.size){res.destroy();fail();return}
    data.set(chunk,pos);pos+=chunk.length;
   });
   res.once('error',fail);
   res.once('aborted',fail);
   res.once('end',()=>{if(res.complete&&pos===pkg.size)resolve(data);else fail()});
  });
  req.once('error',fail);
 });
}

const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
async function cachedBytes(pkg:NewPackage,file:string){
 const before=lstatSync(plainPath(file),{throwIfNoEntry:false,bigint:true});
 if(!before)return;
 if(!before.isFile()||before.nlink!==1n||before.size!==BigInt(pkg.size))return invalid();
 const input=await open(file,'r');
 try{
  const actual=await input.stat({bigint:true});
  if(actual.ino!==before.ino||actual.dev!==before.dev||actual.nlink!==1n||actual.size!==before.size)return invalid();
  const data=Buffer.alloc(pkg.size);
  for(let offset=0;offset<data.length;){
   const {bytesRead}=await input.read(data,offset,data.length-offset,offset);
   if(!bytesRead)return invalid();
   offset+=bytesRead;
  }
  if(digest(data)!==pkg.sha)throw Error('De SHA-256 van het opgeslagen installatiepakket klopt niet. Controleer de cache.');
  return data;
 }finally{await input.close()}
}
function contains(parent:string,child:string){
 const rel=path.relative(parent,child);
 return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
}

// Validate all members before writing even the first website file. Download
// and cache verification use the same path. No scripts or installers run here.
export async function packageArchive(input:NewPackage,cache:string,directory?:string):Promise<void>{
 const pkg=normalizePackage(input),storage=plainPath(cache);
 const root=directory===undefined?undefined:plainPath(directory);
 if(root&&(contains(storage,root)||contains(root,storage)||!lstatSync(root).isDirectory()||(await readdir(root)).length))
  throw Error('Gebruik een aparte, lege werkmap voor de toepassing.');
 const identity=root?JSON.stringify(treeIdentity(root,false)):'';
 const file=plainPath(path.join(storage,packageFile(pkg)));
 const old=await cachedBytes(pkg,file);
 const data=old||await download(pkg);
 if(!old&&digest(data)!==pkg.sha)throw Error('De SHA-256 van het opgehaalde installatiepakket klopt niet.');
 for(const _entry of catalogFiles(data,pkg.prefix,pkg.mode)){/* complete scan including all CRCs */}
 if(!old){
  await mkdir(plainPath(storage),{recursive:true});
  await writeFile(plainPath(file),data,{flag:'wx',mode:0o600});
 }
 if(!root)return;
 if(JSON.stringify(treeIdentity(root,false))!==identity||(await readdir(root)).length)return invalid();
 const parents=new Set<string>();
 for(const {name,body} of catalogFiles(data,pkg.prefix,pkg.mode)){
  const target=path.join(root,name),parent=path.dirname(target);
  if(!contains(root,target))return invalid();
  if(!parents.has(parent)){
   await mkdir(plainPath(parent),{recursive:true});
   parents.add(parent);
  }
  if(realpathSync.native(parent).toLowerCase()!==parent.toLowerCase())return invalid();
  await writeFile(target,body,{flag:'wx',mode:0o644});
 }
 if(JSON.stringify(treeIdentity(root))!==identity)return invalid();
}
