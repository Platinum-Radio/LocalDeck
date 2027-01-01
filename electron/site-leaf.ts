import {execFile} from 'node:child_process';
import {createPrivateKey,X509Certificate} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,renameSync,rmSync} from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';
import {validProjectDomain} from './project-domain.js';
import {plainPath} from './removal-safety.js';
import {newLeaf} from './rename-routes.js';
import type {Project} from './types.js';

const run=promisify(execFile);
type Site=Pick<Project,'id'|'domain'|'secure'>;

function destination(root:string,id:string,domain:string){
 if(typeof id!=='string'||!/^[a-z0-9][a-z0-9-]{0,79}$/i.test(id)||/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(id)||!validProjectDomain(domain)){
  throw Error('Ongeldige website voor lokaal HTTPS.');
 }
 return plainPath(path.join(root,'certs','projects',id));
}

function regular(file:string){
 const stat=lstatSync(plainPath(file),{throwIfNoEntry:false});
 return !!stat&&stat.isFile()&&stat.nlink===1&&stat.size<=65536;
}
function ready(dir:string,domain:string){
 const cert=path.join(dir,'certificate.pem'),key=path.join(dir,'private-key.pem');
 if(!regular(cert)||!regular(key))return false;
 const leaf=new X509Certificate(readFileSync(cert));
 return Date.parse(leaf.validFrom)<=Date.now()&&Date.parse(leaf.validTo)>Date.now()&&
  !!leaf.checkHost(domain,{wildcards:false})&&leaf.checkPrivateKey(createPrivateKey(readFileSync(key)));
}
export function siteLeafReady(root:string,id:string,domain:string):boolean{
 try{return ready(destination(root,id,domain),domain)}catch{return false}
}

// Protect the staging directory before mkcert writes a private key. Use a SID
// rather than a localized account name. No shell, elevation or trust-store edit.
async function protect(dir:string){
 if(process.platform!=='win32')throw Error('Lokaal HTTPS vereist Windows.');
 const system=path.join(process.env.SystemRoot||'C:\\Windows','System32');
 const options={windowsHide:true,timeout:10000};
 const {stdout}=await run(path.join(system,'whoami.exe'),['/user','/fo','csv','/nh'],options);
 const sid=stdout.trim().match(/,"(S-1-\d+(?:-\d+)+)"$/)?.[1];
 if(!sid)throw Error('Windows-gebruiker voor lokaal HTTPS niet herkend.');
 await run(path.join(system,'icacls.exe'),[plainPath(dir),'/inheritance:r','/grant:r','*'+sid+':(OI)(CI)F','*S-1-5-18:(OI)(CI)F'],options);
}

export async function ensureSiteLeaves(root:string,projects:Site[],repair=false):Promise<void>{
 if(!regular(path.join(root,'certs','local-ca-trusted.json')))return;
 for(const {id,domain,secure} of projects){
  if(!secure)continue;
  const dir=destination(root,id,domain);
  if(siteLeafReady(root,id,domain))continue;
  const previous=lstatSync(dir,{throwIfNoEntry:false});
  if(previous&&(!repair||!previous.isDirectory()||readdirSync(dir).some(f=>!['certificate.pem','private-key.pem','certificate.json'].includes(f)||!regular(path.join(dir,f)))))
   throw Error('Controleer het bestaande HTTPS-certificaat van '+domain+' en gebruik zo nodig HTTPS herstellen.');
  const parent=path.dirname(dir);
  mkdirSync(parent,{recursive:true});
  const staging=mkdtempSync(path.join(plainPath(parent),'.https-'));
  const leaf=path.join(staging,'leaf');
  try{
   await protect(staging);
   await newLeaf(root,leaf,domain,id);
   await protect(leaf);
   if(!ready(leaf,domain))throw Error('Nieuw HTTPS-certificaat voor '+domain+' is niet geldig.');
   if(siteLeafReady(root,id,domain))continue;
   const current=destination(root,id,domain);
   if(previous){
    if(lstatSync(current).ino!==previous.ino)throw Error('Het projectcertificaat is gewijzigd.');
    const saved=path.join(staging,'previous');
    renameSync(current,saved);
    try{renameSync(plainPath(leaf),current)}
    catch(error){renameSync(saved,current);throw error}
   }else renameSync(plainPath(leaf),current);
  }finally{
   if(!existsSync(path.join(staging,'previous'))&&path.dirname(plainPath(staging))===parent&&/^\.https-[a-zA-Z0-9]{6}$/.test(path.basename(staging))){
    rmSync(staging,{recursive:true,force:true});
   }
  }
 }
}
