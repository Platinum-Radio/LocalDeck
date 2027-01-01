import {closeSync,constants,fstatSync,ftruncateSync,lstatSync,openSync,readSync,writeSync,type BigIntStats} from 'node:fs';
import {plainPath} from './removal-safety.js';

const changed=():never=>{throw new Error('Bestand gewijzigd of gekoppeld / File changed or linked')};
const sizeError=():never=>{throw Object.assign(new Error('Bestand te groot / File too large'),{code:'EFBIG'})};
function matches(a:BigIntStats,b:BigIntStats,unchanged=true){
 if(!a.isFile()||!b.isFile()||a.nlink!==1n||b.nlink!==1n||a.dev!==b.dev||a.ino!==b.ino||
    (unchanged&&(a.size!==b.size||a.ctimeNs!==b.ctimeNs||a.mtimeNs!==b.mtimeNs)))changed();
}

// On Windows O_NOFOLLOW is unavailable. Never truncate on open: check the
// handle against the actual non-linked path before using the same handle for I/O.
function checked(file:string,maxBytes:number,expected?:BigIntStats,change?:(data:Buffer)=>Buffer){
 if(!Number.isSafeInteger(maxBytes)||maxBytes<0)sizeError();
 const name=plainPath(file);
 const flags=(change?constants.O_RDWR:constants.O_RDONLY)|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0);
 const fd=openSync(name,flags);
 try{
  const original=fstatSync(fd,{bigint:true});
  if(expected)matches(original,expected);
  function verify(unchanged=true){
   const current=lstatSync(plainPath(name),{bigint:true});
   matches(original,current,unchanged);
   matches(current,fstatSync(fd,{bigint:true}));
  }
  verify();
  if(original.size>maxBytes)sizeError();
  const data=Buffer.alloc(Number(original.size));
  for(let offset=0;offset<data.length;){
   const n=readSync(fd,data,offset,data.length-offset,offset);
   if(!n)changed();
   offset+=n;
  }
  verify();
  if(change){
   const result=change(data);
   if(result.length>maxBytes)sizeError();
   verify();
   if(!data.equals(result)){
    for(let offset=0;offset<result.length;){
     const n=writeSync(fd,result,offset,result.length-offset,offset);
     if(!n)changed();
     offset+=n;
    }
    ftruncateSync(fd,result.length);
    verify(false);
   }
  }
  return data;
 }finally{closeSync(fd)}
}

export function readCheckedFile(file:string,maxBytes=64*1024*1024,expected?:BigIntStats):Buffer{
 return checked(file,maxBytes,expected);
}

export function updateCheckedFile(file:string,maxBytes:number,change:(source:string)=>string,encoding:BufferEncoding='utf8'):void{
 checked(file,maxBytes,undefined,data=>Buffer.from(change(data.toString(encoding)),encoding));
}
