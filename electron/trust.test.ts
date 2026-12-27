import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {expect, it, vi} from 'vitest';
import {checkTrust} from './trust.js';
import {resolveUpdateManifest} from './updates.js';

const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:3072});
const der=publicKey.export({format:'der',type:'spki'});
const root={keyId:createHash('sha256').update(der).digest('hex'),spki:der.toString('base64'),algorithm:'RS256'};
const base='https://localdeck.nl/download.php?version=2.1.0&artifact=';
const manifest={schemaVersion:2,version:'2.1.0',signed:false,channel:'stable',updateStrategy:'full' as const,
 releaseNotesUrl:'https://localdeck.nl/updates.php',history:[{version:'2.1.0',channel:'stable'}],
 downloadUrl:base+'setup-x64',sha256:'a'.repeat(64),packageBytes:123,
 portable:{downloadUrl:base+'zip-x64',sha256:'b'.repeat(64),packageBytes:456}};
function issue(patch={},feed=manifest){
 const bytes=Buffer.from(JSON.stringify({purpose:'LocalDeck/windows-x64/release/v1',keyId:root.keyId,
  issuedAt:100,expiresAt:200,sourceCommit:'a'.repeat(40),manifest:feed,...patch}));
 return {...feed,trust:{payload:bytes.toString('base64'),signature:sign('sha256',bytes,privateKey).toString('base64')}} as any;
}
it('accepts a pinned release, not a key provided by the release',()=>{
 const feed=issue();
 expect(checkTrust(feed,'stable',root,150).keyId).toBe(root.keyId);
 expect(()=>checkTrust({...feed,root},'stable')).toThrow('Trust');
 expect(()=>checkTrust(feed,'beta',root,150)).toThrow('Trust');
});
it.each(['version','channel','signed','downloadUrl','sha256','portable','packageBytes','history','rollbackUrl','delta'])('rejects altered %s',name=>{
 const feed=issue();feed[name]='changed';
 expect(()=>checkTrust(feed,'stable',root,150)).toThrow('Trust');
});
it.each([{expiresAt:150},{issuedAt:500},{expiresAt:99999999},{keyId:'other'},{purpose:'LocalDeck/windows-x64/candidate/v1'},{sourceCommit:'bad'}])('rejects invalid approval %j',patch=>{
 expect(()=>checkTrust(issue(patch),'stable',root,150)).toThrow('Trust');
});
it('rejects unauthorized targets even when signed',()=>{
 const wrong=issue({},{...manifest,downloadUrl:'https://example.net/setup.exe'});
 expect(()=>checkTrust(wrong,'stable',root,150)).toThrow('Trust');
});
it('does not switch to a different source after invalid or missing proof',async()=>{
 for(const data of [manifest,issue(),{...manifest,verifiedTrust:{keyId:root.keyId}}]){
  const request=vi.fn(async()=>Response.json(data));
  await expect(resolveUpdateManifest('https://localdeck.nl/downloads/windows.json','stable',request)).rejects.toThrow('Trust');
  expect(request).toHaveBeenCalledOnce();
 }
});
it('refuses GitHub fallback without signed metadata',async()=>{
 const request=vi.fn(async(url:string)=>url.includes('localdeck.nl')?new Response(null,{status:503}):Response.json({
  tag_name:'v2.1.0',draft:false,prerelease:false,assets:['Setup-x64.exe','x64.zip'].map(s=>{
   const name='LocalDeck-2.1.0-Windows-'+s;return {name,state:'uploaded',size:10,digest:'sha256:'+'1'.repeat(64),browser_download_url:'https://github.com/Platinum-Radio/LocalDeck/releases/download/v2.1.0/'+name};
  })}));
 await expect(resolveUpdateManifest('https://localdeck.nl/downloads/windows.json','stable',request)).rejects.toThrow('GitHub');
});
