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

async function plainFile(dir:string,relative:string){
  for(const segment of relative.split('/')){
    dir=path.join(dir,segment);
    const st=await fs.promises.lstat(dir);
    if(st.isSymbolicLink()||(!st.isDirectory()&&(!st.isFile()||st.nlink!==1)))throw Error('unsafe');
  }
  return dir;
}

export async function inspectInstallation(root:string,approved?:string):Promise<Scan>{
  const report:Scan={checked:0,issues:[],hash:'',checkedAt:new Date().toISOString()};
  const badIndex=()=>{report.issues.push({file:indexName,reason:'index'});return report};
  try{
    const index=await plainFile(root,indexName);
    if((await fs.promises.stat(index)).size>1024*1024)return badIndex();
    const bytes=await fs.promises.readFile(index);
    report.hash=createHash('sha256').update(bytes).digest('hex');
    if(approved && report.hash!==approved)return badIndex();
    const table=JSON.parse(bytes.toString('utf8')),entries=Object.entries(table);
    if(entries.length<20||entries.length>1500||essentials.some(name=>!Object.hasOwn(table,name))||
      entries.some(([name,hash])=>!safeAsset(name)||name===indexName||typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))||
      new Set(Object.keys(table).map(s=>s.toLowerCase())).size!==entries.length)return badIndex();
    for(const [file,expected] of entries){
      try{
        const target=await plainFile(root,file);
        const hash=createHash('sha256');
        for await(const chunk of fs.createReadStream(target))hash.update(chunk);
        if(hash.digest('hex')!==expected)report.issues.push({file,reason:'changed'});
      }catch(e){report.issues.push({file,reason:(e as NodeJS.ErrnoException).code==='ENOENT'?'missing':'unsafe'})}
      report.checked++;
    }
    return report;
  }catch{return badIndex()}
}
