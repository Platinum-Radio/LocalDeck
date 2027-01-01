'use strict';
// A single website publication is snapshotted into the compiled application.
// Neither the app nor the build ever reads another user's local catalog here.
const fs=require('node:fs');
const path=require('node:path');
const https=require('node:https');
const {randomUUID,createHash}=require('node:crypto');
const endpoint='https://localdeck.nl/api/catalog.php';
const maxBytes=12_000_000;
const invalid=()=>{throw new Error('Controleer de gepubliceerde catalogus op LocalDeck.nl.')};
class Unavailable extends Error {}

function download(){
 // Explicit TLS verification, no authentication, cookies, redirect following or
 // configurable endpoint. Keep a hard limit on both elapsed time and bytes.
 return new Promise((resolve,reject)=>{
  const req=https.get(endpoint,{
   rejectUnauthorized:true,agent:false,signal:AbortSignal.timeout(20000),
   headers:{Accept:'application/json','Accept-Encoding':'identity','Cache-Control':'no-cache'}
  },res=>{
   const media=(res.headers['content-type']||'').split(';')[0].trim().toLowerCase();
   if(res.statusCode!==200||media!=='application/json'){
    reject(new Unavailable());res.destroy();return;
   }
   if(Number(res.headers['content-length']||0)>maxBytes||!['identity',undefined].includes(res.headers['content-encoding'])){
    reject(new Error('Ongeldig catalogusbestand.'));res.destroy();return;
   }
   let total=0;const chunks=[];
   res.on('data',chunk=>{
    total+=chunk.length;
    if(total>maxBytes){reject(new Error('Te groot catalogusbestand.'));res.destroy();return}
    chunks.push(chunk);
   });
   res.on('error',()=>reject(new Unavailable()));
   res.on('end',()=>resolve(Buffer.concat(chunks,total)));
  });
  req.on('error',()=>reject(new Unavailable()));
 });
}
function regular(file){
 const stat=fs.lstatSync(file,{throwIfNoEntry:false});
 if(!stat)return undefined;
 if(stat.isSymbolicLink()||!stat.isFile()||stat.nlink!==1||path.relative(file,fs.realpathSync.native(file)))invalid();
 return stat;
}
function directory(dir){
 const base=path.parse(dir).root;
 let current=base;
 for(const part of dir.slice(base.length).split(path.sep)){
  current=path.join(current,part);
  const stat=fs.lstatSync(current,{throwIfNoEntry:false});
  if(!stat)return false;
  if(stat.isSymbolicLink()||!stat.isDirectory()||path.relative(current,fs.realpathSync.native(current)))invalid();
 }
 return true;
}

function save(target,cards){
 const bytes=Buffer.from(JSON.stringify(cards)+'\n');
 if(bytes.length>maxBytes||!directory(path.dirname(target)))invalid();
 regular(target);
 const temp=target+'.'+randomUUID()+'.tmp';
 fs.writeFileSync(temp,bytes,{flag:'wx',mode:0o600});
 try{fs.renameSync(temp,target)}catch(err){fs.unlinkSync(temp);throw err}
}
function image(value){
 if(!value)return;
 // Only literal raster data, never URLs, local paths, SVGs or markup.
 const parts=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+=*)$/.exec(value);
 if(!parts)invalid();
 const b=Buffer.from(parts[2],'base64');
 if(b.length<12||b.length>300000||b.toString('base64')!==parts[2])invalid();
 if(parts[1]==='png'&&(b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||b.subarray(-8).toString('hex')!=='49454e44ae426082'))invalid();
 if(parts[1]==='jpeg'&&(b.readUIntBE(0,3)!==0xffd8ff||b.readUInt16BE(b.length-2)!==0xffd9))invalid();
 if(parts[1]==='webp'&&(b.toString('latin1',0,4)!=='RIFF'||b.toString('latin1',8,12)!=='WEBP'||b.readUInt32LE(4)!==b.length-8))invalid();
 return value;
}

function only(obj,keys){
 if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).some(k=>!keys.includes(k)))invalid();
}
function catalog(bytes,defaults,normalize){
 if(bytes.length>maxBytes)invalid();
 const feed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 only(feed,['schema','revision','entries']);
 const {entries,revision}=feed;
 if(feed.schema!==1||typeof revision!=='string'||!Array.isArray(entries)||entries.length>150||
    revision!==createHash('sha256').update(JSON.stringify(entries)).digest('hex'))invalid();
 // Published entries are the full snapshot. Defaults only identify allowed
 // native installers; a missing installer was removed by the administrator.
 const ids=new Set(),names=new Set(),builtins=new Set(defaults.map(e=>e.id));
 let popular=0;
 const cards=entries.map(source=>{
  only(source,['id','kind','name','category','description','slug','hidden','popular','rank','logo','screenshot','package']);
  if(typeof source.popular!=='boolean'||typeof source.hidden!=='boolean'||!Number.isInteger(source.rank)||
     source.rank<1||source.rank>999||source.hidden&&source.popular||source.popular&&++popular>8)invalid();
  if(source.kind==='package'){
   only(source.package,['version','source','sha','size','prefix','mode','adminPath']);
   if(!/^pkg-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(source.id))invalid();
  }else if(!builtins.has(source.id)||source.id!==source.kind||Object.hasOwn(source,'package'))invalid();
  const e=normalize(source);
  if(ids.has(e.id)||e.id!==source.id||e.kind!==source.kind||e.popular!==source.popular||
     e.rank!==source.rank||e.hidden!==source.hidden||(e.kind==='package'&&!e.package))invalid();
  if(names.has(e.name.toLowerCase()))invalid();
  names.add(e.name.toLowerCase());ids.add(e.id);
  for(const s of [e.name,e.description,e.category,e.package?.source,e.package?.adminPath]){
   if(s&&/(?:\b(?:password|passwd|wachtwoord|secret|token|api[_-]?key)\s*[:=]\s*\S|https?:\/\/[^/\s]+@|-----BEGIN .*PRIVATE KEY-----)/i.test(s))invalid();
  }
  return {id:e.id,kind:e.kind,name:e.name,description:e.description,category:e.category,slug:e.slug,
   hidden:e.hidden,rank:e.rank,popular:e.popular,logo:image(e.logo),screenshot:image(e.screenshot),
   ...(e.kind==='package'?{package:e.package}:{})};
 });
 return {cards,revision};
}
function ensureFolder(dir){
 if(!directory(dir))fs.mkdirSync(dir,{recursive:true});
 if(!directory(dir))invalid();
 return dir;
}
function clear(root){
 const dist=ensureFolder(path.join(root,'dist-electron'));
 const target=path.join(dist,'catalog-bundle.json');
 // An incremental TypeScript build can otherwise retain the previous payload.
 save(target,[]);
 return target;
}
async function bundle(root,mode='--release',testModules){
 if(!['--clear','--preview','--release'].includes(mode))invalid();
 const target=clear(root);
 if(mode==='--clear')return;
 let bytes;
 try{bytes=await download()}catch(error){
  if(mode==='--preview'&&error instanceof Unavailable){
   console.warn('[catalogus] Nog geen bereikbare webcatalogus. Alleen deze lokale testbuild gebruikt de ingebouwde catalogus.');
   return;
  }
  throw error;
 }
 const dist=path.dirname(target);
 const {appDefaults}=testModules??require(path.join(dist,'catalog-options.js'));
 const {normalizeEntry}=testModules??require(path.join(dist,'catalog-store.js'));
 const {revision,cards}=catalog(bytes,appDefaults,normalizeEntry);
 let archives=0;
 if(mode==='--release'){
  // Download and inspect each active third-party ZIP. Never extract, execute
  // or include its bytes in the application. Hidden packages are not fetched.
  const {packageArchive}=testModules??require(path.join(dist,'catalog-package.js'));
  for(const entry of cards){
   if(entry.kind!=='package'||entry.hidden)continue;
   const cache=ensureFolder(path.join(root,'.build-cache','catalog'));
   await packageArchive(entry.package,cache);
   archives++;
  }
 }
 // [] is reserved for an unpublished local preview/clean build. Distinguish
 // a verified, explicitly empty publication on disk only, never on the wire.
 save(target,cards.length?cards:[{empty:true}]);
 console.log('[catalogus] LocalDeck.nl '+revision+' · '+cards.length+' toepassingen, '+cards.filter(e=>e.popular).length+' populair, '+archives+' externe pakketten gecontroleerd.');
 return revision;
}
module.exports={bundle,catalog};
if(require.main===module){
 bundle(path.resolve(__dirname,'..'),process.argv[2]).catch(()=>{
  console.error('[catalogus] Geen geldige openbare catalogus of installatiepakket. Controleer de publicatie op LocalDeck.nl.');
  process.exitCode=1;
 });
}
