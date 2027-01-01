'use strict';
// Entirely offline: feed bytes, errors and ZIP checks use local fixtures.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const https=require('node:https');
const {EventEmitter}=require('node:events');
const {Readable}=require('node:stream');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {bundle,catalog}=require('../bundle-catalog.cjs');
const website=path.resolve(process.argv[3]||path.resolve(__dirname,'../../LocalDeck-Website'));
const defaults=require(path.join(website,'inc/catalog-defaults.json'));
const id=x=>x;
const extra={id:'pkg-demo',kind:'package',name:'Demo',category:'Onderwijs',slug:'demo',description:'Nieuwe toepassing',
 hidden:false,popular:false,rank:99,package:{version:'1.0',source:'https://downloads.example.org/software.zip',
 sha:'a'.repeat(64),size:1024,prefix:'demo/',mode:'static',adminPath:''}};
const revision=entries=>createHash('sha256').update(JSON.stringify(entries)).digest('hex');
const encode=(entries,overrides)=>Buffer.from(JSON.stringify({schema:1,revision:revision(entries),entries,...overrides}));
test('real PHP publication, compiled validator and popular order agree',()=>{
 const {appDefaults,popularCards}=require('../../dist-electron/catalog-options.js');
 const {normalizeEntry}=require('../../dist-electron/catalog-store.js');
 const php=process.argv[2]||path.resolve(__dirname,'../../LocalDeck-Startklaar/runtime/php/php.exe');
 const publish=`require 'inc/catalog.php';
   $rows=array_values(ld_catalog_defaults());
   $rows[0]['popular']=false;
   $rows[]=json_decode(stream_get_contents(STDIN),true,10,JSON_THROW_ON_ERROR);
   foreach ([$rows,array_slice($rows,1),[]] as $set) echo ld_catalog_json(ld_catalog_feed($set)),PHP_EOL;`;
 const next={...extra,name:'Demo één',rank:1,popular:true};
 const body=execFileSync(php,['-n','-d','extension_dir='+path.join(path.dirname(php),'ext'),'-d','extension=mbstring','-r',publish],
  {cwd:website,windowsHide:true,timeout:15000,input:JSON.stringify(next),stdio:'pipe'});
 const [full,partial,empty]=body.toString('utf8').trim().split(/\r?\n/).map(line=>catalog(Buffer.from(line),appDefaults,normalizeEntry));
 const {cards}=full;
 assert.equal(cards.length,26);
 assert.deepEqual(partial.cards,cards.slice(1));
 assert.deepEqual(empty,{cards:[],revision:revision([])});
 assert.equal(popularCards(cards)[0].id,next.id);
 assert.deepEqual(cards.at(-1).package,next.package);
 assert(!popularCards(cards).some(c=>c.id===defaults[0].id));
 const polluted={...next,package:{...next.package,source:'https://downloads.example.org/software.zip?token=redacted'}};
 assert.throws(()=>catalog(encode([...defaults,polluted]),appDefaults,normalizeEntry));
});
test('public feed is authoritative, revision-bound and data-only',()=>{
 assert.equal(defaults.length,25);
 const good=[...defaults,extra];
 const {cards}=catalog(encode(good),defaults,id);
 assert.equal(cards.length,26);
 assert.deepEqual(cards.at(-1).package,extra.package);
 for(const rows of [good.slice(1),[extra],[]]){
  assert.deepEqual(catalog(encode(rows),defaults,id).cards.map(c=>c.id),rows.map(c=>c.id));
  assert.throws(()=>catalog(encode(rows,{revision:revision(good)}),defaults,id));
 }
 for(const rows of [
  [{empty:true}],[{...defaults[0],id:'unknown',kind:'unknown'}],
  [{...defaults[0],kind:defaults[1].kind}],[...good,extra],[...good,defaults[0]],
  [...defaults,{...extra,rank:0}],[...defaults,{...extra,hidden:true,popular:true}],
  good.map((e,i)=>({...e,popular:i<9})),
  [...defaults,{...extra,password:'not-for-distribution'}],
  [...defaults,{...extra,name:defaults[0].name.toUpperCase()}],
  [...defaults,{...extra,description:'secret=do-not-package'}],
  [...defaults,{...extra,package:{...extra.package,run:'not-supported'}}],
  [...defaults,{...extra,logo:'https://example.org/logo.png'}],
 ])assert.throws(()=>catalog(encode(rows),defaults,id));
 for(const fields of [{revision:revision(defaults)},{schema:2},{history:[]}]){
  assert.throws(()=>catalog(encode(good,fields),defaults,id));
 }
});
test('build checks TLS, packages and changed data across successful and failed runs',async t=>{
 t.mock.method(console,'log',()=>{});
 t.mock.method(console,'warn',()=>{});
 const parent=path.resolve(__dirname,'../../.validation');
 fs.mkdirSync(parent,{recursive:true});
 const root=fs.mkdtempSync(path.join(parent,'catalog-unit-'));
 const target=path.join(root,'dist-electron','catalog-bundle.json');
 const compiled=()=>JSON.parse(fs.readFileSync(target,'utf8'));
 t.after(()=>{
  if(fs.realpathSync.native(root).toLowerCase()===root.toLowerCase()&&path.dirname(root)===parent&&/^catalog-unit-[a-zA-Z0-9]{6}$/.test(path.basename(root)))
   fs.rmSync(root,{recursive:true});
 });
 let status=200,media='application/json; charset=utf-8',payload=encode([...defaults,extra]);
 let verified=[];
 const modules={appDefaults:defaults,normalizeEntry:id,packageArchive:async(pkg,cache)=>{
  assert.deepEqual(pkg,extra.package);
  assert.equal(cache,path.join(root,'.build-cache','catalog'));verified.push(pkg.sha);
 }};
 const build=mode=>bundle(root,mode,modules);
 t.mock.method(https,'get',(url,opts,reply)=>{
  assert.equal(url,'https://localdeck.nl/api/catalog.php');
  assert.equal(opts.rejectUnauthorized,true);
  assert.equal(opts.headers.Authorization,undefined);
  assert.equal(opts.headers.Cookie,undefined);
  const req=new EventEmitter();
  process.nextTick(()=>{
   if(status===0){req.emit('error',new Error('offline'));return}
   const stream=Readable.from([payload]);
   stream.statusCode=status;
   stream.headers={'content-type':media};
   reply(stream);
  });
  return req;
 });
 await build('--release');
 assert.equal(compiled().length,26);
 assert.deepEqual(verified,[extra.package.sha]);
 await build('--clear');
 assert.deepEqual(compiled(),[]);
 payload=encode(defaults.map((e,i)=>({...e,popular:i===2,rank:i+5})));
 await build('--release');
 assert.equal(compiled().length,25);
 assert.equal(compiled()[2].rank,7);
 assert.deepEqual(compiled().filter(x=>x.popular).map(x=>x.id),[defaults[2].id]);
 assert.deepEqual(verified,[extra.package.sha]);
 const partial=defaults.slice(1);
 for(const mode of ['--preview','--release']){
  payload=encode(partial);
  assert.equal(await build(mode),revision(partial));
  assert.deepEqual(compiled().map(c=>c.id),partial.map(c=>c.id));
  payload=encode([]);
  assert.equal(await build(mode),revision([]));
  assert.deepEqual(compiled(),[{empty:true}]);
 }
 await build('--clear');
 assert.deepEqual(compiled(),[]);
 payload=encode([...defaults,{...extra,hidden:true}]);
 await build('--release');
 assert.equal(verified.length,1);
 payload=encode([...defaults,extra]);
 await build('--preview');
 assert.equal(compiled().length,26);
 assert.equal(verified.length,1);
 modules.packageArchive=async()=>{throw Error('invalid ZIP')};
 await assert.rejects(build('--release'),/invalid ZIP/);
 assert.deepEqual(compiled(),[]);
 payload=encode(defaults);
 for(const code of [0,301,404,503,200]){
  status=code;
  media=code===200?'text/html':'application/json';
  await assert.rejects(build('--release'));
  assert.deepEqual(compiled(),[]);
  await build('--preview');
  assert.deepEqual(compiled(),[]);
 }
 status=200;media='application/json';
 payload=Buffer.from('not JSON');
 await assert.rejects(build('--preview'));
 assert.deepEqual(compiled(),[]);
});
