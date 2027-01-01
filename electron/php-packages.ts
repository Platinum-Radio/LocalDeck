import {createHash} from 'node:crypto';
import {existsSync,lstatSync,readdirSync} from 'node:fs';
import {readCheckedFile} from './safe-fs.js';
import {mkdir,mkdtemp,open,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {websiteFiles} from './application-archives.js';
import {plainPath,treeIdentity} from './removal-safety.js';

// PHP Manager uses a separate, patch-pinned namespace. A local package
// never replaces the bundled PHP or silently changes a site's selection.
const exact=/^8\.(?:[2-9]|[1-9]\d)\.(?:0|[1-9]\d{0,2})$/;
const archiveName=/^php-(8\.\d{1,2}\.\d{1,3})-nts-Win32-vs\d{2}-x64\.zip$/i;
const inventory='localdeck-php.json',maxZip=96*1024*1024;
const hash=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
const isHash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/i.test(value);
const baseExtensions=['mysqli','pdo_mysql','mbstring','openssl','curl','zip'];
const required=['php.exe','php-cgi.exe','php8.dll','php.ini-production','license.txt',...baseExtensions.map(x=>'ext/php_'+x+'.dll')];
const selected=/^(?:php(?:-cgi)?\.exe|(?:ext\/php_|extras\/ssl\/|lib\/enchant\/)?[A-Za-z0-9_+-][A-Za-z0-9_.+-]*\.dll|php\.ini-production|license\.txt|readme-redist-bins\.txt|extras\/ssl\/openssl\.cnf)$/i;
const invalid=():never=>{throw Error('Geen geldig Windows x64 NTS-pakket voor PHP 8.2 of hoger. Kies de originele ZIP van PHP.net.')};
const versions=(root:string)=>plainPath(path.join(plainPath(root),'php-manager','versions'));

// Check the PE32+ header, VS_FIXEDFILEINFO and runtime linkage without
// launching anything from the chosen ZIP. Trust comes from the independently
// supplied publisher hash, never from a checksum inside the ZIP.
function binary(name:string,data:Buffer,version:string){
 if(data.length<128||data.readUInt16LE(0)!==0x5a4d)invalid();
 const pe=data.readUInt32LE(60);
 if(pe<64||pe+26>data.length||data.readUInt32LE(pe)!==0x4550||data.readUInt16LE(pe+4)!==0x8664||
    data.readUInt16LE(pe+24)!==0x20b||Boolean(data.readUInt16LE(pe+22)&0x2000)!==name.endsWith('.dll'))invalid();
 if(!['php.exe','php-cgi.exe','php8.dll'].includes(name))return;
 const mark=data.indexOf(Buffer.from([0xbd,4,0xef,0xfe,0,0,1,0]));
 if(mark<0||mark+16>data.length||[10,8,14].map(offset=>data.readUInt16LE(mark+offset)).join('.')!==version)invalid();
 if(name.endsWith('.exe')&&(!data.includes('php8.dll\0')||data.includes('php8ts.dll\0')))invalid();
}

function configuration(dir:string){
 const folder=path.join(dir,'ext').replaceAll('\\','/');
 if(/["$\r\n\0]/.test(folder))throw Error('Ongeldig pad voor de PHP-instellingen.');
 return ['[PHP]','extension_dir = "'+folder+'"',...baseExtensions.map(x=>'extension='+x),
  'expose_php = Off','display_errors = Off','log_errors = On','memory_limit = 128M',
  'max_execution_time = 30','upload_max_filesize = 2M','post_max_size = 8M',''].join('\r\n');
}

interface Inventory{version:string;archive:string;sha256:string;files:Record<string,string>}
const checked=new Map<string,{stamp:string,digest:string}>();
function verifyFile(file:string,expected:string){
 const info=lstatSync(file,{bigint:true});
 if(!info.isFile()||info.nlink!==1n||info.size>32000000n)invalid();
 // Avoid hashing an entire runtime for each dashboard refresh.
 const stamp=[info.dev,info.ino,info.size,info.ctimeNs,info.mtimeNs].join(':');
 const cached=checked.get(file);
 if(cached?.stamp===stamp&&cached.digest===expected)return;
 // Cache the digest only if the descriptor still matches this exact stamp.
 if(hash(readCheckedFile(file,32000000,info))!==expected)invalid();
 if(checked.size>4000)checked.clear();
 checked.set(file,{stamp,digest:expected});
}

function verifyFolder(dir:string,version:string){
 const file=path.join(plainPath(dir),inventory);
 const item:Inventory=JSON.parse(readCheckedFile(file,65536).toString('utf8'));
 if(item.version!==version||archiveName.exec(item.archive)?.[1]!==version||!isHash(item.sha256)||
    !item.files||typeof item.files!=='object'||required.some(name=>!isHash(item.files[name])))invalid();
 const known=new Set<string>(Object.keys(item.files));
 const walk=(folder:string,prefix:string)=>{
  for(const entry of readdirSync(folder,{withFileTypes:true})){
   const current=prefix+entry.name,location=path.join(folder,entry.name);
   if(entry.isSymbolicLink())invalid();
   if(entry.isDirectory()){
    if(!['ext','extras','extras/ssl','lib','lib/enchant'].includes(current))invalid();
    walk(location,current+'/');
   }else if(current==='php.ini'||current===inventory){
    if(!entry.isFile()||lstatSync(location).nlink!==1)invalid();
   }else{
    if(!entry.isFile()||!known.delete(current)||!selected.test(current)||!isHash(item.files[current]))invalid();
    verifyFile(location,item.files[current]);
   }
  }
 };
 walk(dir,'');
 if(known.size||!existsSync(path.join(dir,'php.ini')))invalid();
}

export function listExtraPhp(root:string):Array<{version:string,dir:string}>{
 const result:{version:string,dir:string}[]=[];
 let parent:string,entries:string[];
 try{parent=versions(root);entries=readdirSync(parent)}catch{return []}
 for(const version of entries){
  if(!exact.test(version))continue;
  const dir=path.join(parent,version);
  try{verifyFolder(dir,version);result.push({version,dir})}
  catch{/* A damaged, incomplete or redirected runtime is never offered. */}
 }
 return result.sort((a,b)=>a.version.localeCompare(b.version,'en',{numeric:true}));
}

async function unpack(data:Buffer,dir:string,record:Inventory){
 let entries=0,total=0;
 const allow=(name:string)=>{
  if(++entries>512||name.length>200||!/^[a-zA-Z0-9_+./-]+$/.test(name)||
    /^(?:php8ts\.dll|php\.ini|\.user\.ini|localdeck-php\.json)$/i.test(name))invalid();
 };
 try{
  for(const {name,body} of websiteFiles(data,allow)){
   if((total+=body.length)>256*1024*1024)invalid();
   if(!selected.test(name))continue; // no .bat, PHARs, dev tools or additional executables
   const key=name.toLowerCase();
   if(/\.(exe|dll)$/.test(key))binary(key,body,record.version);
   const out=plainPath(path.join(dir,name));
   await mkdir(path.dirname(out),{recursive:true});
   await writeFile(plainPath(out),body,{flag:'wx'});
   record.files[name]=hash(body);
  }
  if(required.some(name=>!record.files[name]))invalid();
 }catch(e){
  if((e as NodeJS.ErrnoException).code==='ENOSPC')throw Error('Onvoldoende schijfruimte voor de nieuwe PHP-versie.');
  invalid();
 }
}

export async function installExtraPhp(root:string,archive:string,expected:string):Promise<string>{
 if(!isHash(expected))throw Error('Vul de officiële SHA-256 van PHP.net in (64 hexadecimale tekens).');
 const filename=path.basename(archive),version=archiveName.exec(filename)?.[1];
 if(!version||!exact.test(version))return invalid();
 const parent=versions(root),target=plainPath(path.join(parent,version));
 const ensureVacant=()=>{if(existsSync(plainPath(target)))throw Error('PHP '+version+' is al aanwezig. Er wordt niets overschreven.')};
 ensureVacant();
 const source=await open(plainPath(archive),'r');
 let data:Buffer;
 try{
  const stat=await source.stat();
  if(!stat.isFile()||stat.nlink!==1||stat.size<100||stat.size>maxZip)invalid();
  data=await source.readFile();
  if(data.length!==stat.size||hash(data)!==expected.toLowerCase())throw Error('De SHA-256 komt niet overeen. Er is niets geïnstalleerd.');
 }finally{await source.close()}
 await mkdir(parent,{recursive:true});
 const stage=await mkdtemp(path.join(plainPath(parent),'.import-'));
 const identity=treeIdentity(stage,false);
 let done=false;
 try{
  const record:Inventory={version,archive:filename,sha256:expected.toLowerCase(),files:{}};
  await unpack(data,stage,record);
  await writeFile(path.join(stage,'php.ini'),configuration(target),{flag:'wx'});
  await writeFile(path.join(stage,inventory),JSON.stringify(record),{flag:'wx'});
  verifyFolder(stage,version);
  ensureVacant();
  await rename(plainPath(stage),target);
  done=true;
  return version;
 }finally{
  if(!done&&path.dirname(stage)===parent&&/^\.import-[a-zA-Z0-9]{6}$/.test(path.basename(stage))&&
     JSON.stringify(treeIdentity(stage))===JSON.stringify(identity))await rm(stage,{recursive:true,maxRetries:2});
 }
}
