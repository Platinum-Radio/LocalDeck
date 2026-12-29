'use strict';
// No CNG key access: even a copied QA receipt cannot authorize a production release.
const {createHash,generateKeyPairSync,sign}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {verifyLocalDeck}=require('../../LocalDeck-Website/assets/trust.js');
const {checkTrust}=require('../../dist-electron/trust.js');
const {verifyPolicy,requireAllowed}=require('../../dist-electron/trust-policy.js');
const root=path.resolve(__dirname,'../..');
const hash=data=>createHash('sha256').update(data).digest('hex');
const now=Math.floor(Date.now()/1000);
const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:3072});
const der=publicKey.export({type:'spki',format:'der'});
const key={algorithm:'RS256',keyId:hash(der),spki:der.toString('base64')};
const proof=data=>{
 const bytes=Buffer.from(JSON.stringify({keyId:key.keyId,issuedAt:now,expiresAt:now+600,...data}));
 return {payload:bytes.toString('base64'),signature:sign('sha256',bytes,privateKey).toString('base64')};
};
async function run(){
 const build=process.argv[2];
 assert.match(build,/^2\.2\.0-\d{8}-\d{6}$/);
 const stage=path.join(root,'.release-work',build),files=path.join(stage,'candidate');
 const dir=fs.mkdtempSync(path.join(root,'.validation','trust-web-'));
 for(const f of ['inc','assets','downloads'])fs.mkdirSync(path.join(dir,f));
 fs.copyFileSync(path.join(root,'LocalDeck-Website/inc/trust.php'),path.join(dir,'inc/trust.php'));
 fs.writeFileSync(path.join(dir,'assets/trust-root.json'),JSON.stringify(key));
 const version='2.2.0',base='https://localdeck.nl/download.php?version='+version+'&artifact=';
 const artifacts=fs.readFileSync(path.join(files,'SHA256SUMS.txt'),'utf8').trim().split(/\r?\n/).map((line,i)=>{
   const [sha256,name]=line.split(/ +/);
   assert.equal(name,'LocalDeck-2.2.0-Windows-'+(i?'x64.zip':'Setup-x64.exe'));
   return {sha256,downloadUrl:base+(i?'zip-x64':'setup-x64'),packageBytes:fs.statSync(path.join(files,name)).size};
 });
 const manifest={schemaVersion:2,version,signed:false,channel:'stable',updateStrategy:'full',
  releaseNotesUrl:'https://localdeck.nl/updates.php',history:[{version,channel:'stable'}],...artifacts[0],portable:artifacts[1]};
 const indexHash=hash(fs.readFileSync(path.join(stage,'stage/win-unpacked/resources/installer/app-integrity.json')));
 const feed={...manifest,trust:proof({purpose:'LocalDeck/windows-x64/release/v1',sourceCommit:'a'.repeat(40),
   windowsTested:true,autoPublish:true,indexHash,manifest})};
 assert.equal(checkTrust(feed,'stable',key).indexHash,indexHash);
 fs.writeFileSync(path.join(dir,'downloads/windows.json'),JSON.stringify(feed));
 const php=path.join(root,'LocalDeck-Startklaar/runtime/php-8.6/php.exe');
 const command="require 'inc/trust.php'; try {ld_trust_verify(json_decode(file_get_contents('downloads/windows.json'),true));echo 'OK';} catch(Throwable $e){echo 'blocked';}";
 const website=()=>execFileSync(php,['-r',command],{cwd:dir,encoding:'utf8'}).trim();
 const list=revoked=>proof({purpose:'LocalDeck/windows-x64/revocations/v2',revoked});
 const valid=list([]),revoked=list([version]);
 assert.equal(website(),'blocked');
 fs.writeFileSync(path.join(dir,'downloads/trust-policy.json'),JSON.stringify(valid));
 assert.equal(website(),'OK');
 requireAllowed(verifyPolicy(valid,key),version);
 for(const suffix of ['Setup-x64.exe','x64.zip']){
  const name='LocalDeck-2.2.0-Windows-'+suffix;
  const blob=await fs.openAsBlob(path.join(files,name));
  const file={name,size:blob.size,arrayBuffer:()=>blob.arrayBuffer()};
  assert.equal((await verifyLocalDeck(file,feed,key,false,valid)).version,version);
  for(const policy of [null,revoked,{...valid,payload:revoked.payload}])
   await assert.rejects(verifyLocalDeck(file,feed,key,false,policy));
  await assert.rejects(verifyLocalDeck({...file,size:file.size-1},feed,key,false,valid));
  console.log('WebCrypto: verified '+name+'; invalid size, missing, revoked and tampered policy rejected.');
 }
 fs.writeFileSync(path.join(dir,'downloads/trust-policy.json'),JSON.stringify(revoked));
 assert.equal(website(),'blocked');
 assert.throws(()=>requireAllowed(verifyPolicy(revoked,key),version));
 console.log('OK: isolated test key, real packages; desktop, browser and PHP agree.');
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
