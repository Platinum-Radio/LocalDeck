import path from 'node:path';
import {createHash} from 'node:crypto';
import type * as FS from 'node:fs';

// Electron treats app.asar as a directory. Hash its actual bytes, not its virtual contents.
const fs:typeof FS=process.versions.electron?require('original-fs'):require('node:fs');
export const indexName='resources/installer/app-integrity.json';
const essentials=['LocalDeck.exe','resources/app.asar','resources/installer/apply-folder-update.ps1'];
export type Scan={checked:number;issues:{file:string;reason:'missing'|'changed'|'unsafe'|'index'}[];hash:string;checkedAt:string};

export function safeAsset(name:string){
  return /^(?:LocalDeck\.exe|localdeck\.cmd|[\w-]+\.(?:dll|pak|bin|dat|json)|LICENSE[\w.-]*|locales\/[\w-]+\.pak|resources\/[\w. /-]+)$/i.test(name)
    && !/^(?:localdeck-folder|localdeck-test)\.json$/i.test(name)
    && name.split('/').every(part=>part.length>0&&!/[. ]$/.test(part)&&!/^(?:con|nul|prn|aux|com\d|lpt\d)(?:\.|$)/i.test(part));
}

async function confirmPath(dir:string,relative:string,opened:FS.BigIntStats){
  const parts=relative.split('/');
  for(const [i,segment] of parts.entries()){
    dir=path.join(dir,segment);
    const st=await fs.promises.lstat(dir,{bigint:true});
    if(st.isSymbolicLink())throw Error('unsafe');
    if(i<parts.length-1){
      if(!st.isDirectory())throw Error('unsafe');
    }else if(!st.isFile()||st.nlink!==1n||st.dev!==opened.dev||st.ino!==opened.ino||
             st.size!==opened.size||st.mtimeNs!==opened.mtimeNs||st.ctimeNs!==opened.ctimeNs)throw Error('unsafe');
  }
}

// Use a single handle for identity, length and contents; never reopen a checked path.
async function readAsset(root:string,name:string,consume:(bytes:Buffer)=>void,limit=Number.MAX_SAFE_INTEGER){
  const file=await fs.promises.open(path.join(root,name),fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
  try{
    const opened=await file.stat({bigint:true});
    if(!opened.isFile()||opened.nlink!==1n||opened.size>BigInt(limit))throw Error('unsafe');
    await confirmPath(root,name,opened);
    let remaining=Number(opened.size);
    const buffer=Buffer.allocUnsafe(Math.min(remaining,256*1024));
    while(remaining>0){
      const {bytesRead}=await file.read(buffer,0,Math.min(remaining,buffer.length),null);
      if(!bytesRead)throw Error('unsafe');
      consume(buffer.subarray(0,bytesRead));
      remaining-=bytesRead;
    }
    await confirmPath(root,name,opened);
  }finally{await file.close()}
}

export async function inspectInstallation(root:string,approved?:string):Promise<Scan>{
  const report:Scan={checked:0,issues:[],hash:'',checkedAt:new Date().toISOString()};
  const badIndex=()=>{report.issues.push({file:indexName,reason:'index'});return report};
  try{
    const chunks:Buffer[]=[];
    await readAsset(root,indexName,chunk=>chunks.push(Buffer.from(chunk)),1024*1024);
    const bytes=Buffer.concat(chunks);
    report.hash=createHash('sha256').update(bytes).digest('hex');
    if(approved && report.hash!==approved)return badIndex();
    const table=JSON.parse(bytes.toString('utf8')),entries=Object.entries(table);
    if(entries.length<20||entries.length>1500||essentials.some(name=>!Object.hasOwn(table,name))||
      entries.some(([name,hash])=>!safeAsset(name)||name===indexName||typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))||
      new Set(Object.keys(table).map(s=>s.toLowerCase())).size!==entries.length)return badIndex();
    for(const [file,expected] of entries){
      try{
        const hash=createHash('sha256');
        await readAsset(root,file,chunk=>hash.update(chunk));
        if(hash.digest('hex')!==expected)report.issues.push({file,reason:'changed'});
      }catch(e){report.issues.push({file,reason:(e as NodeJS.ErrnoException).code==='ENOENT'?'missing':'unsafe'})}
      report.checked++;
    }
    return report;
  }catch{return badIndex()}
}
