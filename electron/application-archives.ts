import path from 'node:path';
import {createHash} from 'node:crypto';
import {existsSync,lstatSync,realpathSync} from 'node:fs';
import {mkdir,readdir,writeFile} from 'node:fs/promises';
import {readCheckedFile} from './safe-fs.js';
import {crc32,inflateRawSync} from 'node:zlib';
import {plainPath} from './removal-safety.js';

import {cmsReleases} from './application-cms.js';
import {devReleases,symfony82Release} from './application-dev.js';
import {bizReleases} from './application-biz.js';
import {activateWordPressPatch,validArchivePin,wordpressSha,wordpressSize,wordpressSource,wordpressVersion} from './application-package.js';

export const drupal12Release={version:'12.0.1',size:25728639,sha:'625027260f12da6963e21e69701ae036e0e3c78f287496ff6d08c5c85fb31803',prefix:'drupal-12.0.1/',
 source:'https://ftp.drupal.org/files/projects/drupal-12.0.1.zip'} as const;
const pinned={
 ...cmsReleases,...devReleases,...bizReleases,
 joomla:{version:'6.2.2',size:35460815,sha:'1866010a481cd5c089ab14c839849dcc345427343f0b372ad402a92a23ef6263',prefix:'',
   source:'https://github.com/joomla/joomla-cms/releases/download/6.2.2/Joomla_6.2.2-Stable-Full_Package.zip'},
 drupal:{version:'11.5.1',size:39758125,sha:'b5fd91403436e377d96fd0969b32931cd921815bbc1abc56585dbf87271e9419',prefix:'drupal-11.5.1/',
   source:'https://ftp.drupal.org/files/projects/drupal-11.5.1.zip'},
 phpbb:{version:'3.3.20',size:7635626,sha:'8542a2ac407051ebaa21546902baa8c6dda67736a5315eec0c2561a95dd68689',prefix:'phpBB3/',
   source:'https://download.phpbb.com/pub/release/3.3/3.3.20/phpBB-3.3.20.zip'},
 prestashop:{version:'9.2.2',size:135724931,sha:'05bc1506ff79b280ee25c4f30e995521354d865042054ebb64235b916fc9ba6b',prefix:'',
   source:'https://api.prestashop-project.org/assets/prestashop-classic/9.2.2-7.0/prestashop.zip'},
 kanboard:{version:'1.2.60',size:4292372,sha:'012b3472268bb8affe39c2b85a2dad85e9ef4c34ebc25bdf005841d56f3049c5',prefix:'kanboard-1.2.60/',
   source:'https://codeload.github.com/kanboard/kanboard/zip/refs/tags/v1.2.60'}
} as const;
export type ArchiveKind=keyof typeof pinned;
type Archive={version:string;size:number;sha:string;source:string;prefix:string};
export const releases:Record<ArchiveKind,Readonly<Archive>>={...pinned};
const digest=(buf:Buffer)=>createHash('sha256').update(buf).digest('hex');
const bad=():never=>{throw Error('Het installatiepakket is onvolledig of onveilig. De installatie is gestopt.')};
const pinnedLts={version:'5.4.12',size:34923720,sha:'d810c9f98449517d0cd6ffc377fe844a63951fdeea3204686e3430cec3968432',source:'https://github.com/joomla/joomla-cms/releases/download/5.4.12/Joomla_5.4.12-Stable-Full_Package.zip',prefix:''};
export let joomlaLts:Readonly<Archive>=pinnedLts;
export const language={version:'7.2',size:1256812,sha:'8e0227b979303402cb5d18a22c02b2854c93307b7355fa79611815611a428452',source:'https://downloads.wordpress.org/translation/core/7.2/nl_NL.zip'};

// Only these installers have a patch-stable release URL and extraction layout.
// In particular, commit pins, nested ZIPs and Moodle's exact ZIP64 file count
// require a reviewed installer change, not just another SHA-256.
const patchable=new Set<string>([
 'joomla','joomla-lts','drupal','phpbb','kanboard','grav','dokuwiki','piwigo','yourls','osticket',
 'flarum','mediawiki','woocommerce','opencart','dolibarr','matomo','humhub','wordpress'
]);
function original(id:string,version?:string){
 if(id==='drupal'&&version?.startsWith('12.0.'))return drupal12Release;
 if(!patchable.has(id))return;
 if(id==='wordpress')return {version:'7.2',source:wordpressSource('7.2'),prefix:'wordpress/'};
 return id==='joomla-lts'?pinnedLts:pinned[id as ArchiveKind];
}
function active(id:string){
 if(!patchable.has(id))return;
 if(id==='wordpress')return {version:wordpressVersion,sha:wordpressSha,size:wordpressSize};
 return id==='joomla-lts'?joomlaLts:releases[id as ArchiveKind];
}
export function compatibleVersion(id:string,current:string,version:string):boolean{
 const base=original(id,version);
 if(!base||typeof current!=='string'||typeof version!=='string')return false;
 if(id==='dokuwiki'){
  const date=base.version.slice(0,-1);
  return [current,version].every(v=>v.startsWith(date)&&/^[a-z]$/.test(v.slice(date.length)))&&current>=base.version&&version>current;
 }
 const line=id==='wordpress'?base.version+'.':base.version.slice(0,base.version.lastIndexOf('.')+1);
 const patch=(v:string)=>{
  if(id==='wordpress'&&v===base.version)return 0;
  const n=v.slice(line.length);
  return v.startsWith(line)&&/^(?:0|[1-9]\d{0,3})$/.test(n)?Number(n):-1;
 };
 // A desktop can miss the first approved 12.0 release while offline.
 if(base===drupal12Release&&current.startsWith('11.5.'))return patch(version)>patch(base.version);
 return patch(current)>=patch(base.version)&&patch(version)>patch(current);
}
export function archiveSource(id:string,version:string):string|undefined{
 const template=original(id,version),selected=active(id);
 if(!template||!selected||version!==selected.version&&!compatibleVersion(id,selected.version,version))return;
 return template.source.replaceAll(template.version,version);
}
export function activateArchive(id:string,version:string,sha:string,size:number):boolean{
 // Major upgrades require an exact compiled installer and hash. Metadata
 // alone must never replace a template, a commit URL or a ZIP prefix.
 if(id==='symfony'||id==='drupal'){
  const tested=id==='drupal'?drupal12Release:symfony82Release;
  if(version===tested.version){
   if(sha!==tested.sha||size!==tested.size||version.localeCompare(releases[id].version,'en',{numeric:true})<0)return false;
   releases[id]=tested;
   return true;
  }
 }
 const template=original(id,version),selected=active(id),source=archiveSource(id,version);
 if(!source||!template||!selected||!validArchivePin(sha,size))return false;
 // A release can be reloaded, but never silently repinned to different bytes.
 if(version===selected.version)return sha===selected.sha&&size===selected.size;
 if(id==='wordpress')return activateWordPressPatch(version,sha,size);
 const next={version,sha,size,source,prefix:template.prefix.replaceAll(template.version,version)};
 // Replace the whole record, keeping any in-flight download's pin immutable.
 if(id==='joomla-lts')joomlaLts=next;
 else releases[id as ArchiveKind]=next;
 return true;
}

export async function fetchArchive(kind:ArchiveKind|'wordpress-nl',cache:string,version?:string){
 const def=kind==='wordpress-nl'?language:kind==='joomla'&&version===joomlaLts.version?joomlaLts:releases[kind],name=kind+'-'+def.version+'.zip';
 if(version!==undefined&&version!==def.version)bad();
 await mkdir(plainPath(cache),{recursive:true});
 const file=plainPath(path.join(cache,name));
 try{
  const cached=readCheckedFile(file,def.size);
  if(cached.length!==def.size||digest(cached)!==def.sha)bad();
  return cached;
 }catch(error){
  // Only an absent cache entry permits downloading. Reject damaged or linked archives.
  if((error as NodeJS.ErrnoException).code!=='ENOENT')bad();
 }
 let response:Response;
 try{
  const opts={signal:AbortSignal.timeout(240000),redirect:'manual',credentials:'omit',headers:{'Accept-Encoding':'identity'}} as const;
  response=await fetch(def.source,opts);
  if(response.status===302&&def.source.startsWith('https://github.com/')){
   const to=new URL(response.headers.get('location')||'');
   if(to.origin!=='https://release-assets.githubusercontent.com'||to.username||to.password)bad();
   await response.body?.cancel();
   response=await fetch(to,opts);
  }
 }catch{throw Error('De officiële downloadserver is niet bereikbaar.')}
 if(response.status!==200||!response.body)return bad();
 const stream=response.body.getReader(),data=Buffer.alloc(def.size);
 let pos=0;
 try{
  for(;;){
   const {done,value}=await stream.read();
   if(done)break;
   if(value.length>def.size-pos)bad();
   data.set(value,pos);pos+=value.length;
  }
 }finally{await stream.cancel().catch(()=>{})}
 if(pos!==def.size||digest(data)!==def.sha)bad();
 await writeFile(plainPath(file),data,{flag:'wx',mode:0o600});
 return data;
}
export function safeZipName(name:string){
 return name.length>0&&name.length<420&&!/[\x00-\x1f<>:"\\|?*\uFFFD]/.test(name)&&
  name.split('/').every(part=>part&&part.length<=220&&!/[. ]$/.test(part)&&!/^(\.git|con|aux|nul|prn|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part));
}
// Process only immutable, pinned archives. Validate both filenames and offsets
// in the local and central records, rejecting links and device paths. Only Moodle needs the ZIP64 count extension.
function* files(data:Buffer,prefix:string,outer=false,inspect?:(raw:string)=>void){
 const end=data.lastIndexOf(Buffer.from([80,75,5,6]));
 const u16=(n:number)=>data.readUInt16LE(n),u32=(n:number)=>data.readUInt32LE(n);
 if(end<0||end+22>data.length||end+22+u16(end+20)!==data.length||u32(end+4)!==0)bad();
 const central=u32(end+16),seen=new Set<string>();
 let count=u16(end+10),boundary=end;
 if(count!==u16(end+8))bad();
 if(count===65535&&prefix==='moodle/'){
  boundary=end-76;
  if(boundary<0||u32(boundary)!==0x06064b50||u32(end-20)!==0x07064b50||
   data.readBigUInt64LE(end-12)!==BigInt(boundary)||u32(end-4)!==1||
   data.readBigUInt64LE(boundary+48)!==BigInt(central)||data.readBigUInt64LE(boundary+40)!==BigInt(u32(end+12)))bad();
  count=Number(data.readBigUInt64LE(boundary+32));
  if(count!==Number(data.readBigUInt64LE(boundary+24))||count!==78598)bad();
 }
 if(count<1||count>(inspect?40000:85000)||central+u32(end+12)!==boundary)bad();
 let cursor=central,total=0,localEnd=0;
 for(let n=0;n<count;n++){
  const i=cursor;
  if(i+46>end||u32(i)!==0x02014b50)bad();
  const flags=u16(i+8),method=u16(i+10),crc=u32(i+16),packed=u32(i+20),size=u32(i+24);
  const local=u32(i+42),len=u16(i+28),type=u16(i+40)&0xf000;
  cursor+=46+len+u16(i+30)+u16(i+32);
  const descriptor=!!(flags&8),allowedFlags=0x800|6|(inspect?8:0);
  if(cursor>end||!len||flags&~allowedFlags||![0,8].includes(method)||![0,0x4000,0x8000].includes(type)||u16(i+34)||
    local+30>central||u32(local)!==0x04034b50||u16(local+26)!==len||
    !data.subarray(local+6,local+(descriptor?14:28)).equals(data.subarray(i+8,i+(descriptor?16:30)))||
    !data.subarray(local+30,local+30+len).equals(data.subarray(i+46,i+46+len)))bad();
  const raw=data.toString('utf8',i+46,i+46+len);
  const offset=local+30+len+u16(local+28);
  if(inspect){
   // Dynamic ZIPs must have one unambiguous layout: no overlapping local
   // records, trailing executable blobs, repointed paths or link metadata.
   const folder=raw.endsWith('/');
   if(local!==localEnd||offset+packed>central||len>1024||u16(i+38)&0x400||
     type!==0&&folder!==(type===0x4000)||!folder&&u16(i+38)&16||
     folder&&(size||crc||packed>16)||!method&&packed!==size)bad();
   checkedExtra(data,i+46+len,u16(i+30));
   checkedExtra(data,local+30+len,u16(local+28));
   localEnd=offset+packed;
   if(descriptor){
    if(localEnd+12>central)bad();
    if(u32(localEnd)===0x08074b50)localEnd+=4;
    if(localEnd+12>central||u32(localEnd)!==crc||u32(localEnd+4)!==packed||u32(localEnd+8)!==size)bad();
    localEnd+=12;
   }
   inspect(raw);
  }
  if(!raw.startsWith(prefix))continue;
  if(size>(outer?150000000:32000000)||(total+=size)>520000000)bad();
  if(offset+packed>central)bad();
  if(raw===prefix)continue;
  const dir=raw.endsWith('/'),name=raw.slice(prefix.length,dir?-1:undefined),key=name.toLowerCase();
  if(!safeZipName(name)||seen.has(key)||dir&&size!==0)bad();
  seen.add(key);
  if(dir&&!inspect||outer&&name!=='prestashop.zip')continue;
  const part=data.subarray(offset,offset+packed);
  const body=method?inflateRawSync(part,{maxOutputLength:Math.max(size,1)}):part;
  if(body.length!==size||crc32(body)!==crc)bad();
  if(!dir)yield {name,body};
 }
 if(cursor!==boundary||inspect&&localEnd!==central)bad();
}

// Only known non-link metadata is accepted in a publisher-managed ZIP.
function checkedExtra(data:Buffer,start:number,length:number){
 const end=start+length;
 for(let offset=start;offset<end;){
  if(offset+4>end||![0x5455,0x7875,0x000a].includes(data.readUInt16LE(offset)))bad();
  offset+=4+data.readUInt16LE(offset+2);
  if(offset>end)bad();
 }
}

const unsafeEntry=/^(?:\.env(?:\..*)?|\.ht.*|\.user\.ini|\.localdeck.*|\.svn|\.hg|desktop\.ini|web\.config|php\.ini|autorun\.inf|(?:conin\$|conout\$|con|aux|nul|prn|(?:com|lpt)[0-9¹²³]) *(?:\..*)?)$/i;
const unsafeType=/\.(?:exe|com|bat|cmd|ps[1dm]\w*|dll|sys|lnk|url|reg|scr|vbs?|vbe|ws[cfh]|ms[cipt]|hta|jar|jse|cgi|pl|py|sh|phar|phtml|php\d+|shtml|sql|db|sqlite\d*|pem|pfx|key|cpl|scf|pif|inf|appx|msix|chm|application|settingcontent-ms|library-ms|search-ms|diagcab) *(?:\.|$)/i;
// Website imports are bounded, local user choices. Always use the strict
// descriptor, layout, metadata and CRC checks used by dynamic catalog ZIPs.
export function* websiteFiles(data:Buffer,inspect:(raw:string)=>void){
 yield* files(data,'',false,inspect);
}
export function* catalogFiles(data:Buffer,prefix:string,mode:'static'|'php'|'mysql'){
 const names=new Map<string,string>();
 const inspect=(raw:string)=>{
  const dir=raw.endsWith('/'),name=dir?raw.slice(0,-1):raw;
  const parts=name.split('/');
  if(parts.length>32||!safeZipName(name)||name!==name.normalize('NFC')||
    /[\x7f\u202a-\u202e\u2066-\u2069]/.test(name)||parts.some(p=>unsafeEntry.test(p)))bad();
  if(!dir&&(unsafeType.test(name)||mode==='static'&&/\.php(?:\.|$)/i.test(name)))bad();
  let base='';
  for(let n=0;n<parts.length;n++){
   base+=parts[n];
   const key=base.toUpperCase();
   if(dir||n<parts.length-1)base+='/';
   if(names.has(key)&&names.get(key)!==base)bad();
   names.set(key,base);
   if(names.size>80000)bad();
  }
 };
 let found=false;
 for(const {name,body} of files(data,'',false,inspect)){
  if(!name.startsWith(prefix))continue;
  const relative=name.slice(prefix.length);
  if(relative===(mode==='static'?'index.html':'index.php')&&body.length>0)found=true;
  yield {name:relative,body};
 }
 if(!found)throw Error('Geen geschikte index in de gekozen ZIP-map. Controleer het toepassingstype en de voorloopmap.');
}
export async function unpackApplication(kind:ArchiveKind,cache:string,directory:string,version?:string){
 const root=plainPath(directory),lts=kind==='joomla'&&version===joomlaLts.version;
 const pin=lts?joomlaLts:releases[kind];
 if(!lstatSync(root).isDirectory()||(await readdir(root)).length)bad();
 let data:Buffer=await fetchArchive(kind,cache,version??pin.version);
 if(pin!==(lts?joomlaLts:releases[kind]))throw Error('Het installatiepakket is gewijzigd. Controleer de versie en probeer opnieuw.');
 if(kind==='prestashop'){
  const inner=Array.from(files(data,'',true));
  if(inner.length!==1||inner[0].body.length!==149044284||digest(inner[0].body)!=='0649acf99df8baffb1482d74b0625637590cf3cd8de0ee6081d5924b5f7a6dcc')bad();
  data=inner[0].body;
 }
 const parents=new Set<string>();
 for(const {name,body} of files(data,pin.prefix)){
  const file=path.join(root,name),parent=path.dirname(file);
  if(!parents.has(parent)){
   await mkdir(plainPath(parent),{recursive:true});
   parents.add(parent);
  }
  if(realpathSync.native(parent).toLowerCase()!==parent.toLowerCase())bad();
  await writeFile(file,body,{flag:'wx'});
 }
 const entry:Partial<Record<ArchiveKind,string>>={drupal:pin.version.startsWith('12.')?'web/index.php':'index.php',woocommerce:'woocommerce.php',yourls:'yourls-loader.php',dokuwiki:'doku.php',moodle:'public/index.php',laravel:'public/index.php',flarum:'public/index.php',symfony:'composer.json'};
 if(!existsSync(plainPath(path.join(root,entry[kind]||'index.php'))))bad();
}
export async function wordpressDutch(cache:string,stage:string){
 const root=plainPath(path.join(stage,'wp-content','languages'));
 await mkdir(root,{recursive:true});
 for(const {name,body} of files(await fetchArchive('wordpress-nl',cache),'')){
  const file=plainPath(path.join(root,name));
  await mkdir(path.dirname(file),{recursive:true});
  await writeFile(file,body,{flag:'wx'});
 }
}
// Read the actual theme preview from the verified local package on demand.
// Never open a remote page or forward a project URL to display a screenshot.
export async function cachedPreview(base:string,id:string){
 const images:Record<string,string>={
  wordpress:'wordpress/wp-content/themes/twentytwentyfive/screenshot.png',
  joomla:'media/templates/site/cassiopeia/images/template_preview.png',
  grav:'grav-admin/user/themes/quark2/screenshot.jpg'
 };
 if(!Object.hasOwn(images,id))return;
 const pkg=id==='wordpress'?{version:wordpressVersion,size:wordpressSize,sha:wordpressSha}:releases[id as ArchiveKind];
 const file=plainPath(path.join(base,'applications','cache',id+'-'+pkg.version+'.zip'));
 let data:Buffer;
 try{data=readCheckedFile(file,pkg.size)}catch{return}
 if(data.length!==pkg.size||digest(data)!==pkg.sha)return;
 for(const {name,body} of files(data,'')){
  if(name===images[id])return 'data:image/'+(name.endsWith('.png')?'png':'jpeg')+';base64,'+body.toString('base64');
 }
}
export function auditArchive(name:ArchiveKind|'wordpress-nl',data:Buffer){
 const def=name==='wordpress-nl'?language:releases[name];
 if(data.length!==def.size||digest(data)!==def.sha)bad();
 let count=0;
 for(const entry of files(data,name==='wordpress-nl'?'':releases[name].prefix,name==='prestashop')){
  if(entry.name)count++;
 }
 if(!count)bad();
 return count;
}
