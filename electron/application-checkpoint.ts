import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {plainPath} from './removal-safety.js';

async function digestFile(file:string,sql=false){
 const initial=await lstat(plainPath(file));
 if(!initial.isFile()||initial.nlink!==1)throw Error('Unsafe backup input');
 const hash=createHash('sha256');
 let bytes=0,tail=Buffer.alloc(0);
 for await(const buf of createReadStream(file)){
  if(sql){
   if(bytes===0&&!/^-- MySQL dump\b/.test(buf.subarray(0,100).toString('ascii')))throw Error('Missing dump header');
   tail=Buffer.concat([tail,buf.subarray(-512)]).subarray(-512);
  }
  hash.update(buf);bytes+=buf.length;
 }
 if(sql&&!/^-- Dump completed\b.*\s*$/m.test(tail.toString('utf8')))throw Error('Incomplete dump');
 const after=await lstat(file);
 if(!after.isFile()||after.nlink!==1||after.ino!==initial.ino||initial.size!==bytes||initial.mtimeMs!==after.mtimeMs)
  throw Error('File changed during verification');
 return hash.digest('hex');
}

// Verify the copy rather than assuming successful cp means the source did not
// change while it was being copied. Keep only a compact checksum manifest.
export async function sealApplicationCopy(source:string,vault:string,sql:boolean){
 const dest=path.join(vault,'website'),dirs=[''];
 const hash=createHash('sha256');
 let files=0;
 while(dirs.length){
  const dir=dirs.pop()!;
  const [left,right]=await Promise.all([source,dest].map(async base=>{
   const folder=plainPath(path.join(base,dir));
   const names=await readdir(folder,{withFileTypes:true});
   if(names.some(e=>!e.isDirectory()&&!e.isFile()||e.isSymbolicLink()))throw Error('Invalid entry');
   return names.map(e=>[e.name,e.isDirectory()] as const).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  }));
  if(JSON.stringify(left)!==JSON.stringify(right))throw Error('File list changed');
  hash.update(JSON.stringify([dir,left]));
  for(let i=0;i<left.length;i+=4){
   const sums=await Promise.all(left.slice(i,i+4).map(async([name,folder])=>{
    const relative=path.join(dir,name);
    if(folder){dirs.push(relative);return ''}
    const [a,b]=await Promise.all([digestFile(path.join(source,relative)),digestFile(path.join(dest,relative))]);
    if(a!==b)throw Error('Copy mismatch');
    files++;
    return a;
   }));
   hash.update(sums.join(''));
  }
 }
 if(!files)throw Error('Empty application');
 const sqlSha256=sql?await digestFile(path.join(vault,'database.sql'),true):undefined;
 const manifest={schema:1,files,treeSha256:hash.digest('hex'),sqlSha256};
 await writeFile(plainPath(path.join(vault,'verified.json')),JSON.stringify(manifest),{flag:'wx'});
 return manifest;
}
