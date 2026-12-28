import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,readFile,writeFile,mkdir,unlink,rm,link} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {it,expect,afterEach} from 'vitest';
import {inspectInstallation,safeAsset,indexName} from './trust-scan.js';
import {verifyPolicy,refreshPolicy,requireAllowed,fetchSmallJson} from './trust-policy.js';
import {checkTrust} from './trust.js';
import type {UpdateManifest} from './types.js';

const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:3072});
const der=publicKey.export({format:'der',type:'spki'});
const hash=(v:Buffer|string)=>createHash('sha256').update(v).digest('hex');
const key={algorithm:'RS256',keyId:hash(der),spki:der.toString('base64')};
const now=Math.floor(Date.now()/1000);
const proof=(changes={})=>{
 const bytes=Buffer.from(JSON.stringify({purpose:'LocalDeck/windows-x64/revocations/v2',keyId:key.keyId,
   revoked:['2.1.0'],issuedAt:now-50,expiresAt:now+3600,...changes}));
 return {payload:bytes.toString('base64'),signature:sign('sha256',bytes,privateKey).toString('base64')};
};
const dirs:string[]=[];
async function scratch(){
 const folder=await mkdtemp(path.join(tmpdir(),'ld-trust-test-'));dirs.push(folder);return folder;
}
afterEach(async()=>{for(const dir of dirs.splice(0))await rm(dir,{recursive:true,force:true})});

it('blocks withdrawn versions without disabling newer releases',()=>{
 const list=verifyPolicy(proof(),key);
 expect(()=>requireAllowed(list,'2.1.0')).toThrow('revoked');
 expect(()=>requireAllowed(list,'2.2.0')).not.toThrow();
 expect(()=>verifyPolicy(proof())).toThrow();
 expect(()=>verifyPolicy({...proof(),payload:proof({revoked:[]}).payload},key)).toThrow();
});
it.each([{expiresAt:now},{issuedAt:now+500},{revoked:['*']},{revoked:['2.1.0','2.1.0']},
 {purpose:'LocalDeck/windows-x64/release/v1'}])('rejects invalid policy %j',bad=>expect(()=>verifyPolicy(proof(bad),key)).toThrow());
it('prevents policy replay, revocation removal and offline approval',async()=>{
 const dir=await scratch();
 const get=(patch:object)=>refreshPolicy(dir,async()=>Response.json(proof(patch)),key);
 await get({});
 await expect(get({issuedAt:now-51})).rejects.toThrow('Stale');
 await expect(get({issuedAt:now-1,revoked:[]})).rejects.toThrow('Stale');
 await expect(get({issuedAt:now-1,revoked:['2.1.0','2.2.0']})).resolves.toBeTruthy();
 await expect(refreshPolicy(dir,async()=>new Response(null,{status:503}),key)).rejects.toThrow();
 await expect(fetchSmallJson('https://example.test',async()=>new Response('123456'),4)).rejects.toThrow();
});
it('checks all bundled files, reports missing and modified files, ignores mutable projects',async()=>{
 const dir=await scratch();
 const files=['LocalDeck.exe','resources/app.asar','resources/installer/apply-folder-update.ps1',
  ...Array.from({length:18},(_,i)=>'resources/test'+i+'.txt')];
 const write=async(name:string,value:string)=>{
  const dest=path.join(dir,name);await mkdir(path.dirname(dest),{recursive:true});await writeFile(dest,value);
 };
 for(const name of files)await write(name,'sample');
 const doc=JSON.stringify(Object.fromEntries(files.map(n=>[n,hash('sample')])));
 await write(indexName,doc);await write('websites/demo/index.php','mine');
 expect(await inspectInstallation(dir,hash(doc))).toMatchObject({checked:21,issues:[]});
 const alias=path.join(dir,'alias');
 await link(path.join(dir,'resources/app.asar'),alias);
 expect((await inspectInstallation(dir)).issues).toEqual([{file:'resources/app.asar',reason:'unsafe'}]);
 await unlink(alias);
 await write('resources/app.asar','different');await unlink(path.join(dir,'LocalDeck.exe'));
 expect((await inspectInstallation(dir)).issues.map(i=>i.reason)).toEqual(['missing','changed']);
 await write(indexName,doc.padEnd(1024*1024+1));
 expect((await inspectInstallation(dir)).issues).toEqual([{file:indexName,reason:'index'}]);
 await write(indexName,doc.padEnd(1024*1024));
 expect((await inspectInstallation(dir)).checked).toBe(21);
 await write(indexName,doc+' ');
 expect((await inspectInstallation(dir,hash(doc))).issues[0].reason).toBe('index');
 expect((await readFile(path.join(dir,'websites/demo/index.php'),'utf8'))).toBe('mine');
});
it.each(['../x','resources/../data','resources/con.txt','resources/sub//test','runtime/password','websites/site','localdeck-folder.json','resources/a:ads'])('rejects unsafe inventory path %s',name=>expect(safeAsset(name)).toBe(false));
it('binds signed approvals to the file inventory and the Windows test decision',()=>{
 const base='https://localdeck.nl/download.php?version=2.2.0&artifact=';
 const manifest={schemaVersion:2,version:'2.2.0',signed:false,channel:'stable',updateStrategy:'full',
  releaseNotesUrl:'https://localdeck.nl/updates.php',history:[{version:'2.2.0',channel:'stable'}],
  downloadUrl:base+'setup-x64',sha256:'a'.repeat(64),packageBytes:123,
  portable:{downloadUrl:base+'zip-x64',sha256:'b'.repeat(64),packageBytes:456}};
 const issue=(patch={})=>({...manifest,trust:proof({purpose:'LocalDeck/windows-x64/release/v1',sourceCommit:'a'.repeat(40),
  windowsTested:true,autoPublish:true,indexHash:hash('index'),manifest,...patch})}) as UpdateManifest;
 expect(checkTrust(issue(),'stable',key).indexHash).toBe(hash('index'));
 for(const patch of [{windowsTested:false},{indexHash:null},{autoPublish:false}])expect(()=>checkTrust(issue(patch),'stable',key)).toThrow();
});
