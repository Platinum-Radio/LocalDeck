import {createCipheriv,createDecipheriv,randomBytes,scrypt} from 'node:crypto';
import {gzip,gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {open,readdir,lstat} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import type {Project} from './types.js';
import {plainPath} from './removal-safety.js';

// LDCP v1: authenticated header (magic, salt and nonce), GCM tag, encrypted gzip.
// The compressed stream is [4-byte manifest length][UTF-8 manifest][binary file bodies].
// No archive paths, file permissions or executable serialization are delegated to extractors.
const MB=1024**2, MAX=256*MB, INDEX=8*MB, MAX_ITEMS=24000;
const MAGIC=Buffer.from('LDCP\x00\x01'), SALT=16, NONCE=12, TAG=16;
const HEAD=MAGIC.length+SALT+NONCE;
const compress=promisify(gzip),decompress=promisify(gunzip);
export type Info={
  name:string;root:string;php:string;template:NonNullable<Project['template']>;extensions:string[];
  created:string;privateName?:string;database?:string;proof?:string;
};
type Item={key:string;size:number;dir:boolean};
export type Archive={info:Info;files:Map<string,Buffer|null>};

function ensure(valid:unknown):asserts valid{
  if(!valid)throw new Error('Ongeldige capsule / Invalid capsule');
}
function keyFor(password:string,salt:Buffer){
  if(typeof password!=='string'||password.trim().length<12||password.length>512)
    throw new Error('Wachtzin: 12–512 tekens / Passphrase: 12–512 characters');
  return new Promise<Buffer>((resolve,reject)=>scrypt(password,salt,32,
    {N:65536,r:8,p:2,maxmem:96*MB},(err,key)=>err?reject(err):resolve(key)));
}
export function component(name:string){
  return name.length>0&&name.length<=255&&!/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]|[. ]$/.test(name)
    &&! /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(name)
    && !/~\d/.test(name);
}
function ignored(name:string){
  return /^(\.git|\.localdeck(?:\..*)?|.*\.localdeck|node_modules)$/i.test(name);
}
function validate(info:Info,items:Item[],length:number){
  ensure(info&&typeof info.name==='string'&&info.name.trim().length&&info.name.length<=180&&
    typeof info.php==='string'&&/^\d+\.\d+(?:\.\d+)?$/.test(info.php)&&
    ['wordpress','custom','laravel','symfony','drupal'].includes(info.template)&&
    typeof info.root==='string'&&typeof info.created==='string'&&Number.isFinite(Date.parse(info.created))&&
    Array.isArray(info.extensions)&&info.extensions.length<=128&&info.extensions.every(ext=>typeof ext==='string'&&/^[a-z0-9_-]{1,60}$/i.test(ext))&&
    (info.privateName===undefined||typeof info.privateName==='string'&&component(info.privateName)&&/^[\w.-]+$/.test(info.privateName))&&
    (info.database===undefined||typeof info.database==='string'&&/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,63}$/.test(info.database))&&
    Array.isArray(items)&&items.length<=MAX_ITEMS&&length<=MAX);
  const known=new Set<string>(),folders=new Set<string>(['site',...(info.privateName?['data']:[])]);
  let sum=0;
  for(const item of items){
    ensure(item&&typeof item.key==='string'&&item.key.length<=2048&&Number.isSafeInteger(item.size)&&item.size>=0&&typeof item.dir==='boolean'&&(!item.dir||!item.size));
    const key=item.key, folded=key.normalize('NFC').toUpperCase();
    ensure(!known.has(folded));known.add(folded);
    if(key==='mysql.sql')ensure(info.database&&!item.dir&&item.size>0);
    else{
      const parts=key.split('/'),last=parts.at(-1)!;
      ensure(parts.length>=2&&parts.length<=64&&folders.has(parts.slice(0,-1).join('/'))&&component(last)&&!ignored(last));
      if(item.dir)folders.add(key);
    }
    sum+=item.size;
  }
  ensure(sum===length&&known.has('MYSQL.SQL')===Boolean(info.database)&&folders.has('site'+(info.root?'/'+info.root:'')));
}
export async function pack(copy:Archive,password:string){
  const files:Item[]=[],bodies:Buffer[]=[];
  let length=0;
  for(const [key,body] of copy.files){
    files.push({key,size:body?.length??0,dir:body===null});
    if(body){length+=body.length;bodies.push(body)}
  }
  validate(copy.info,files,length);
  const index=Buffer.from(JSON.stringify({info:copy.info,files})),size=Buffer.alloc(4);
  ensure(index.length<=INDEX);size.writeUInt32BE(index.length);
  const salt=randomBytes(SALT),nonce=randomBytes(NONCE),header=Buffer.concat([MAGIC,salt,nonce]);
  const key=await keyFor(password,salt);
  try{
    const cipher=createCipheriv('aes-256-gcm',key,nonce);cipher.setAAD(header);
    const encoded=await compress(Buffer.concat([size,index,...bodies]),{level:5});
    const body=cipher.update(encoded),tail=cipher.final();
    return Buffer.concat([header,cipher.getAuthTag(),body,tail]);
  }finally{key.fill(0)}
}
export async function unpack(raw:Buffer,password:string):Promise<Archive>{
  ensure(raw.length>HEAD+TAG&&raw.length<=MAX+INDEX+MB&&raw.subarray(0,MAGIC.length).equals(MAGIC));
  const key=await keyFor(password,raw.subarray(MAGIC.length,HEAD-NONCE));
  let packed:Buffer;
  try{
    const cipher=createDecipheriv('aes-256-gcm',key,raw.subarray(HEAD-NONCE,HEAD));
    cipher.setAAD(raw.subarray(0,HEAD));cipher.setAuthTag(raw.subarray(HEAD,HEAD+TAG));
    packed=Buffer.concat([cipher.update(raw.subarray(HEAD+TAG)),cipher.final()]);
  }catch{throw new Error('Wachtzin onjuist of capsule gewijzigd / Wrong passphrase or damaged capsule')}
  finally{key.fill(0)}
  const data=await decompress(packed,{maxOutputLength:MAX+INDEX+4});
  ensure(data.length>=4);
  let offset=data.readUInt32BE()+4;ensure(offset<=INDEX+4&&offset<=data.length);
  const index=JSON.parse(data.toString('utf8',4,offset));
  validate(index?.info,index?.files,data.length-offset);
  const files:Archive['files']=new Map();
  for(const {key,size,dir} of index.files){
    files.set(key,dir?null:data.subarray(offset,offset+size));offset+=size;
  }
  return {info:index.info,files};
}

export async function readBounded(file:string,limit=MAX+INDEX+MB){
  // Open once. Windows has no O_NOFOLLOW; verify the handle against the
  // current non-linked path before reading and recheck identity afterwards.
  const h=await open(plainPath(file),constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    const stat=await h.stat({bigint:true});
    if(!stat.isFile()||stat.size>limit||stat.nlink!==1n)throw new Error('Geen gewoon bestand of te groot / Linked file or size limit exceeded');
    const verify=async()=>{
      const current=await lstat(plainPath(file),{bigint:true});
      if(!current.isFile()||current.nlink!==1n||current.dev!==stat.dev||current.ino!==stat.ino||
         current.size!==stat.size||current.mtimeNs!==stat.mtimeNs||current.ctimeNs!==stat.ctimeNs)
        throw new Error('Bestand gewijzigd / File changed: '+path.basename(file));
    };
    await verify();
    const data=Buffer.alloc(Number(stat.size));
    let offset=0;
    while(offset<data.length){
      const {bytesRead}=await h.read(data,offset,data.length-offset,null);
      ensure(bytesRead);offset+=bytesRead;
    }
    await verify();
    return data;
  }finally{await h.close()}
}

export async function collect(info:Info,site:string,privateRoot?:string,sql?:Buffer):Promise<Archive>{
  const files:Archive['files']=new Map();
  let total=sql?.length??0;
  async function visit(root:string,key:string,depth:number){
    ensure(depth<=63);
    for(const entry of await readdir(root,{withFileTypes:true})){
      if(ignored(entry.name))continue;
      if(files.size>=MAX_ITEMS||entry.isSymbolicLink()||!component(entry.name))throw new Error('Max. 24.000 items, geen koppelingen / 24,000 item limit; no linked files: '+entry.name);
      const file=path.join(root,entry.name),rel=key+'/'+entry.name;
      if(entry.isDirectory()){
        files.set(rel,null);await visit(plainPath(file),rel,depth+1);
      }else{
        ensure(entry.isFile());
        const bytes=await readBounded(file,MAX-total);
        files.set(rel,bytes);total+=bytes.length;
      }
    }
  }
  ensure((await lstat(plainPath(site))).isDirectory());
  await visit(site,'site',1);
  if(privateRoot)await visit(plainPath(privateRoot),'data',1);
  if(sql)files.set('mysql.sql',sql);
  validate(info,Array.from(files,([key,item])=>({key,dir:item===null,size:item?.length??0})),total);
  return {info,files};
}
