import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {signedDocument} from './trust.js';
import root from './trust-root.json';
import type {UpdateFetcher} from './updates.js';

export const policyUrl='https://localdeck.nl/downloads/trust-policy.json';
type Proof={payload:string;signature:string};
type Policy={issuedAt:number;expiresAt:number;revoked:string[]};

export function verifyPolicy(proof:Proof,key=root,now=Math.floor(Date.now()/1000)):Policy {
  const data=signedDocument(proof,key,now);
  if(data.purpose!=='LocalDeck/windows-x64/revocations/v2' ||
    !Array.isArray(data.revoked)||data.revoked.length>1024||
    data.revoked.some((v:unknown)=>typeof v!=='string'||!/^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-[a-zA-Z0-9.-]{1,60})?$/.test(v))||
    new Set(data.revoked).size!==data.revoked.length)
    throw Error('LocalDeck Trust: ongeldige intrekkingslijst / Invalid revocation list.');
  return data;
}

export function requireAllowed(policy:Policy,version:string){
  if(policy.revoked.includes(version))throw Error('LocalDeck Trust: '+version+' is ingetrokken / revoked.');
}

export async function fetchSmallJson(url:string,request:UpdateFetcher,limit=1048576){
  const res=await request(url,{cache:'no-store',redirect:url===policyUrl?'error':'follow',signal:AbortSignal.timeout(12000)});
  if(!res.ok||!res.body||Number(res.headers.get('content-length'))>limit||
    (res.url&&!res.url.startsWith('https://'))) throw Error('LocalDeck Trust: controle niet beschikbaar / Verification unavailable.');
  const reader=res.body.getReader(),blocks:Buffer[]=[];
  let size=0;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.length;
      if(size>limit)throw Error('LocalDeck Trust: size limit.');
      blocks.push(Buffer.from(value));
    }
  }finally{await reader.cancel()}
  return JSON.parse(Buffer.concat(blocks).toString('utf8'));
}

// Never use a cached positive decision for a download. Retain the signed high-water
// mark even after expiry; an older list or removal of a revocation is not allowed.
let queue=Promise.resolve();
export function refreshPolicy(dir:string,request:UpdateFetcher,key=root){
  const task=queue.then(async()=>{
    const wire=await fetchSmallJson(policyUrl,request,65536);
    const proof={payload:wire.payload,signature:wire.signature};
    const policy=verifyPolicy(proof,key);
    const dest=path.join(dir,'trust-policy.json');
    let cached:Proof|undefined;
    try{cached=JSON.parse(await readFile(dest,'utf8'))}
    catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
    if(cached){
      const stamp=JSON.parse(Buffer.from(cached.payload,'base64').toString('utf8')).issuedAt;
      const prior=verifyPolicy(cached,key,stamp);
      if(policy.issuedAt<prior.issuedAt || prior.revoked.some(v=>!policy.revoked.includes(v)) ||
        (prior.issuedAt===policy.issuedAt && proof.payload!==cached.payload))
        throw Error('LocalDeck Trust: verouderde intrekkingslijst / Stale revocations.');
      if(proof.payload===cached.payload)return policy;
    }
    await mkdir(dir,{recursive:true});
    const tmp=dest+'.'+randomUUID();
    await writeFile(tmp,JSON.stringify(proof),{flag:'wx'});
    await rename(tmp,dest);
    return policy;
  });
  queue=task.then(()=>{},()=>{});
  return task;
}
