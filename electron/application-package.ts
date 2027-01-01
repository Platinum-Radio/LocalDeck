import path from 'node:path';
import {createHash} from 'node:crypto';
import {lstatSync,realpathSync} from 'node:fs';
import {mkdir,open,readdir,writeFile} from 'node:fs/promises';
import {crc32,inflateRawSync} from 'node:zlib';
import {plainPath} from './removal-safety.js';

// Only numbered English releases, never "latest". Dutch translations use
// the unchanged 7.2 language pack, separately pinned in application-archives.
export let wordpressVersion='7.2';
export let wordpressSize=44_133_768;
export let wordpressSha='1c2cc8b25bf47aedc0bf5efcdd3188280cadab326ef40f2f90f84940517889a7';
export function validArchivePin(sha:string,size:number){
 return typeof sha==='string'&&/^[a-f0-9]{64}$/.test(sha)&&Number.isSafeInteger(size)&&size>0&&size<=200_000_000;
}
export function activateWordPressPatch(version:string,sha:string,size:number){
 if(typeof version!=='string'||!/^7\.2\.[1-9]\d{0,3}$/.test(version)||!validArchivePin(sha,size)||
    Number(version.split('.')[2])<=Number(wordpressVersion.split('.')[2]??0))return false;
 wordpressVersion=version;wordpressSize=size;wordpressSha=sha;
 return true;
}
export function wordpressSource(version:string){return 'https://wordpress.org/wordpress-'+version+'.zip'}
const invalid=():never=>{throw Error('Ongeldig of onveilig WordPress-pakket. De installatie is gestopt.')};
const valid=(data:Buffer,size:number,sha:string)=>data.length===size&&createHash('sha256').update(data).digest('hex')===sha;

async function download(version:string,archiveSize:number,sha:string){
 const response=await fetch(wordpressSource(version),{
  signal:AbortSignal.timeout(180_000),redirect:'error',credentials:'omit',
  headers:{'Accept-Encoding':'identity'}
 }).catch(()=>{throw Error('WordPress.org is niet bereikbaar. Controleer de internetverbinding.')});
 if(response.status!==200||!response.body){
  await response.body?.cancel();
  throw Error('WordPress.org kon het installatiepakket niet leveren.');
 }
 const reader=response.body.getReader(),data=Buffer.alloc(archiveSize);
 let offset=0;
 try{
  const size=response.headers.get('content-length');
  if(size!==null&&Number(size)!==archiveSize)invalid();
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   if(value.length>archiveSize-offset)invalid();
   data.set(value,offset);offset+=value.length;
  }
 }finally{await reader.cancel().catch(()=>{})}
 if(offset!==archiveSize||!valid(data,archiveSize,sha))invalid();
 return data;
}

export async function verifiedZip(cacheDir:string){
 // Keep filename, URL and integrity check on the same pin across awaits.
 const version=wordpressVersion,archiveSize=wordpressSize,sha=wordpressSha,zipName='wordpress-'+version+'.zip';
 await mkdir(plainPath(cacheDir),{recursive:true,mode:0o700});
 const file=plainPath(path.join(cacheDir,zipName));
 const old=lstatSync(file,{throwIfNoEntry:false});
 if(old){
  if(!old.isFile()||old.nlink!==1)invalid();
  const stream=await open(file,'r');
  try{
   const info=await stream.stat();
   if(info.ino!==old.ino||info.dev!==old.dev||info.nlink!==1)invalid();
   if(info.size===archiveSize){
    const data=Buffer.alloc(archiveSize);
    let offset=0;
    while(offset<data.length){
     const {bytesRead}=await stream.read(data,offset,data.length-offset,offset);
     if(!bytesRead)break;
     offset+=bytesRead;
    }
    if(offset===archiveSize&&valid(data,archiveSize,sha))return data;
   }
   throw Error('De WordPress-cache is beschadigd. Verplaats '+zipName+' uit '+cacheDir+' en probeer opnieuw.');
  }finally{await stream.close()}
 }
 const data=await download(version,archiveSize,sha);
 // No overwrite, including on simultaneous installs. Only the already verified
 // bytes in memory will ever be extracted, never a reopened filesystem copy.
 await writeFile(plainPath(file),data,{flag:'wx',mode:0o600}).catch((error:NodeJS.ErrnoException)=>{
  if(error.code!=='EEXIST')throw error;
 });
 return data;
}

type Entry={name:string;folder:boolean;method:number;start:number;end:number;size:number;crc:number};
const reserved=/^(?:con|nul|prn|aux|com[0-9]|lpt[0-9])(?:\.|$)/i;
const rootFiles=new Set(['index.php','license.txt','readme.html','xmlrpc.php','wp-activate.php','wp-blog-header.php','wp-comments-post.php',
 'wp-config-sample.php','wp-cron.php','wp-links-opml.php','wp-load.php','wp-login.php','wp-mail.php','wp-settings.php','wp-signup.php','wp-trackback.php']);
const assets=/\.(?:php|txt|css|js|svg|png|html|json|woff2?|md|ttf|webp|jpg|gif|scss|eot|crt)$/i;
const exceptions=new Set(['wp-content/plugins/akismet/.htaccess','wp-content/themes/twentytwentyfive/.nvmrc',
 'wp-content/themes/ipsum/.nvmrc','wp-includes/sodium_compat/LICENSE']);
function allowed(name:string,folder:boolean){
 const parts=name.split('/');
 if(parts.some(part=>!part||part.length>170||part.endsWith('.')||reserved.test(part)))return false;
 if(!folder&&parts.length===1)return rootFiles.has(name);
 if(!['wp-admin','wp-includes','wp-content'].includes(parts[0]))return false;
 if(!folder&&exceptions.has(name))return true;
 return parts.every(part=>/^[\w@,-][\w.,@-]*$/.test(part))&&(folder||assets.test(name));
}

// Intentionally accept only the simple Unix ZIP layout of this pinned release.
// No ZIP64, descriptors, encryption, attributes for links, or filename extras.
// Validate the entire central directory and every matching local header before
// touching staging. This helper returns metadata only, never writes to disk.
export function wordPressArchivePlan(data:Buffer){
 const end=data.length-22;
 if(end<0||data.length>wordpressSize)invalid();
 const u16=(i:number)=>data.readUInt16LE(i),u32=(i:number)=>data.readUInt32LE(i);
 if(u32(end)!==0x06054b50||u32(end+4)!==0||u16(end+20)!==0)invalid();
 const count=u16(end+10),central=u32(end+16);
 if(!count||count>6000||count!==u16(end+8)||central+u32(end+12)!==end)invalid();
 const entries:Entry[]=[],dirs=new Set(['.']),seen=new Set<string>();
 let i=central,local=0,total=0;
 for(let n=0;n<count;n++){
  if(i+46>end||u32(i)!==0x02014b50||data[i+5]!==3||u32(i+42)!==local||local+30>central)invalid();
  const flags=u16(i+8),method=u16(i+10),crc=u32(i+16),packed=u32(i+20),size=u32(i+24),len=u16(i+28);
  if(![0,2].includes(flags)||![0,8].includes(method)||u32(i+30)!==0||u16(i+34)!==0||!len||len>240)invalid();
  if(size>24*1024**2||(total+=size)>192*1024**2||(!method&&size!==packed))invalid();
  const start=local+30+len,finish=start+packed;
  if(i+46+len>end||finish>central||u32(local)!==0x04034b50||u16(local+28)!==0||
     !data.subarray(local+4,local+28).equals(data.subarray(i+6,i+30))||
     !data.subarray(local+30,start).equals(data.subarray(i+46,i+46+len)))invalid();
  const raw=data.toString('latin1',i+46,i+46+len),folder=raw.endsWith('/');
  if(!raw.startsWith('wordpress/')||u32(i+38)!==(folder?0x41ed0010:0x81a40000)||(folder&&(size||packed||crc||method)))invalid();
  if(n===0){
   if(raw!=='wordpress/')invalid();
  }else{
   const name=raw.slice('wordpress/'.length,folder?-1:undefined),key=name.toLowerCase();
   if(!allowed(name,folder)||!dirs.has(path.posix.dirname(name))||seen.has(key))invalid();
   seen.add(key);
   if(folder)dirs.add(name);
   entries.push({name,folder,method,start,end:finish,size,crc});
  }
  local=finish;i+=46+len;
 }
 if(i!==end||local!==central||!['index.php','wp-settings.php','wp-includes/version.php','wp-admin/includes/upgrade.php'].every(file=>seen.has(file)))invalid();
 return entries;
}

function contains(base:string,other:string){
 const rel=path.relative(base,other);
 return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
}
export async function unpackWordPress(cacheDir:string,directory:string):Promise<void>{
 const root=plainPath(directory),cache=plainPath(cacheDir),version=wordpressVersion;
 if(contains(root,cache)||contains(cache,root)||!lstatSync(root).isDirectory()||(await readdir(root)).length)
  throw Error('Gebruik een aparte, lege werkmap voor de WordPress-installatie.');
 const bytes=await verifiedZip(cache);
 if(version!==wordpressVersion)throw Error('Het WordPress-pakket is gewijzigd. Controleer de versie en probeer opnieuw.');
 const entries=wordPressArchivePlan(bytes);
 if((await readdir(plainPath(root))).length)invalid();
 for(const entry of entries){
  const file=path.join(root,entry.name),parent=path.dirname(file);
  if(!contains(root,file)||realpathSync.native(parent).toLowerCase()!==parent.toLowerCase())invalid();
  if(entry.folder){
   await mkdir(file,{mode:0o755});
   continue;
  }
  const packed=bytes.subarray(entry.start,entry.end);
  const expanded=entry.method===8?inflateRawSync(packed,{maxOutputLength:Math.max(entry.size,1)}):packed;
  if(expanded.length!==entry.size||crc32(expanded)!==entry.crc)invalid();
  await writeFile(file,expanded,{flag:'wx',mode:0o644});
 }
}
