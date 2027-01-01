import {spawn} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import path from 'node:path';

export type Account={host:string;login:string;port:number;folder:string};
export type Remote={atomic:boolean;read:(name:string)=>Promise<Buffer|null>;write:(name:string,body:Buffer,prior:string|null)=>Promise<void>;remove:(name:string,prior:string)=>Promise<void>};
export const digest=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
export const maxFile=8*1024*1024;
const invalid=()=>new Error('Ongeldig SFTP-antwoord / Invalid SFTP response');
export function account(input:Account): Account{
 const {host,login,port,folder}=input||{};
 if(typeof host!=='string'||host.length>253||!host.split('.').every(p=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(p))||
    typeof login!=='string'||!/^[a-z0-9_][a-z0-9._-]{0,62}$/i.test(login)||!Number.isInteger(port)||port<1||port>65535||
    typeof folder!=='string'||folder.length>512||!/^\/[a-z0-9_][a-z0-9_.-]*(?:\/[a-z0-9_][a-z0-9_.-]*)*$/i.test(folder))
  throw Error('Controleer host, gebruiker, poort en absoluut pad (bijv. /public_html).');
 return {host:host.toLowerCase(),login,port,folder};
}
export function sshArgs(target:Account){
 const {host,login,port}=account(target);
 return ['-F','none','-T','-oBatchMode=yes','-oStrictHostKeyChecking=yes','-oUpdateHostKeys=no','-oPreferredAuthentications=publickey','-oForwardAgent=no','-oClearAllForwardings=yes','-oConnectTimeout=12','-p',String(port),'-l',login,'-s',host,'sftp'];
}
const uint=(n:number)=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b};
const wide=(n:number)=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));return b};
const str=(data:Buffer|string)=>{const b=Buffer.from(data);return Buffer.concat([uint(b.length),b])};
const packet=(type:number,...fields:Buffer[])=>str(Buffer.concat([Buffer.from([type]),...fields]));
function unpack(b:Buffer){
 let i=0;
 const take=(n:number)=>{if(i+n>b.length)throw invalid();i+=n;return b.subarray(i-n,i)};
 const number=()=>take(4).readUInt32BE(0);
 return {type:take(1)[0],number,wide:()=>Number(take(8).readBigUInt64BE(0)),blob:()=>take(number()),more:()=>i<b.length};
}
// OpenSSH authenticates the host + user. Only the binary SFTP subsystem is requested;
// no remote shell command, executable path or key is supplied by the renderer.
export async function connectSftp<T>(target:Account,work:(remote:Remote)=>Promise<T>,signal?:AbortSignal):Promise<T>{
 signal?.throwIfAborted();
 const binary=path.join(process.env.SystemRoot||'C:\\Windows','System32','OpenSSH','ssh.exe');
 const proc=spawn(binary,sshArgs(target),{windowsHide:true,shell:false,stdio:['pipe','pipe','pipe'],signal});
 let reason='Controleer Windows OpenSSH, known_hosts en je SSH-sleutel / Check Windows OpenSSH, known_hosts and your key.';
 proc.stderr.on('data',data=>{if(/host key verification failed|identification has changed/i.test(data.toString()))reason='Onbekende of gewijzigde hostsleutel. Controleer de vingerafdruk onafhankelijk.'});
 proc.stdin.on('error',()=>{proc.kill()});
 proc.once('error',()=>{reason='Windows OpenSSH-client niet beschikbaar.';proc.stdout.destroy()});
 const incoming=proc.stdout[Symbol.asyncIterator]();
 let tail=Buffer.alloc(0),seq=0;
 const take=async(n:number)=>{
  while(tail.length<n){
   const next=await incoming.next();
   if(next.done)throw Error(reason);
   tail=Buffer.concat([tail,next.value]);
  }
  const bytes=tail.subarray(0,n);tail=tail.subarray(n);return bytes;
 };
 const exchange=async(type:number,...args:Buffer[])=>{
  const timeout=setTimeout(()=>proc.kill(),25000);
  try{
   proc.stdin.write(packet(type,...(type===1?[]:[uint(++seq)]),...args));
   const len=(await take(4)).readUInt32BE(0);
   if(len>256*1024||len<5)throw invalid();
   const reply=unpack(await take(len));
   if(type!==1&&reply.number()!==seq)throw invalid();
   return reply;
  }finally{clearTimeout(timeout)}
 };
 try{
  const hello=await exchange(1,uint(3));
  if(hello.type!==2||hello.number()!==3)throw invalid();
  let atomic=false;
  while(hello.more()){
   const key=hello.blob().toString(),val=hello.blob().toString();
   if(key==='posix-rename@openssh.com'&&val==='1')atomic=true;
  }
  const status=async(type:number,...parts:Buffer[])=>{
   const reply=await exchange(type,...parts);
   if(reply.type!==101||reply.number()!==0)throw Error('SFTP: actie niet toegestaan of onderbroken.');
  };
  const stat=async(name:string)=>{
   const reply=await exchange(7,str(name)); // SSH_FXP_LSTAT, never follow links
   if(reply.type===101&&reply.number()===2)return null;
   if(reply.type!==105)throw Error('SFTP: geen toegang tot bestand of map.');
   const flags=reply.number(),size=flags&1?reply.wide():undefined;
   if(flags&2){reply.number();reply.number()}
   if(!(flags&4))throw invalid();
   return {mode:reply.number(),size};
  };
  const checkDir=async(dir:string,create=false)=>{
   let current='';
   for(const part of dir.slice(1).split('/')){
    current+='/'+part;
    let item=await stat(current);
    if(!item&&create&&current.startsWith(target.folder+'/')){
     await status(14,str(current),uint(0));item=await stat(current);
    }
    if(!item&&current.startsWith(target.folder+'/'))return false;
    if(!item||(item.mode&0xf000)!==0x4000)throw Error('SFTP: doelmap ontbreekt of bevat een koppeling.');
   }
   return true;
  };
  await checkDir(target.folder);
  const handle=async(name:string,flags:number,mode:number,fn:(h:Buffer)=>Promise<void>)=>{
   const reply=await exchange(3,str(name),uint(flags),...(mode?[uint(4),uint(mode)]:[uint(0)]));
   if(reply.type!==102)throw Error('SFTP: bestand niet toegankelijk.');
   const h=str(reply.blob());
   try{await fn(h)}finally{await status(4,h)}
  };
  const readFile=async(name:string)=>{
   if(!await checkDir(path.posix.dirname(name)))return null;
   const info=await stat(name);
   if(!info)return null;
   const {size,mode}=info;
   if((mode&0xf000)!==0x8000||size===undefined||size>maxFile)throw Error('SFTP: geen gewoon bestand of groter dan 8 MiB.');
   const body=Buffer.alloc(size);
   await handle(name,1,0,async h=>{
    let offset=0;
    while(offset<size){
     const result=await exchange(5,h,wide(offset),uint(Math.min(32768,size-offset)));
     if(result.type!==103)throw invalid();
     const chunk=result.blob();
     if(!chunk.length||offset+chunk.length>size)throw invalid();
     chunk.copy(body,offset);offset+=chunk.length;
    }
    const eof=await exchange(5,h,wide(size),uint(1));
    if(eof.type!==101||eof.number()!==1)throw Error('Bestand gewijzigd tijdens uitlezen.');
   });
   return body;
  };
  const current=async(name:string,hash:string|null)=>{
   const data=await readFile(name);
   if((data===null?null:digest(data))!==hash)throw Error('Serverbestand gewijzigd, vergelijk opnieuw.');
  };
  const remotePath=(name:string)=>{
   if(!name.split('/').every(part=>/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(part)))throw Error('Ongeldige bestandsnaam.');
   return target.folder+'/'+name;
  };
  return await work({
   atomic,
   read:async name=>readFile(remotePath(name)),
   async write(name,bytes,prior){
    if(prior!==null&&!atomic)throw Error('SFTP-server mist veilige vervanging (posix-rename).');
    const dest=remotePath(name),dir=path.posix.dirname(dest);
    if(!await checkDir(dir,true))throw invalid();
    const mode=(await stat(dest))?.mode;
    // Keep PHP suffix on staged code: never leave source as a plaintext .tmp URL.
    const temp=dir+'/.ld-'+randomUUID()+path.posix.extname(name);
    let created=false;
    try{
     await handle(temp,2|8|32,mode===undefined?0o644:mode&0o777,async h=>{
      created=true;
      for(let offset=0;offset<bytes.length;offset+=32768)await status(6,h,wide(offset),str(bytes.subarray(offset,offset+32768)));
     });
     await current(temp,digest(bytes));
     await current(dest,prior);
     if(prior!==null)await status(200,str('posix-rename@openssh.com'),str(temp),str(dest));
     else await status(18,str(temp),str(dest));
     created=false;
     await current(dest,digest(bytes));
    }finally{if(created)await status(13,str(temp)).catch(()=>{})}
   },
   async remove(name,prior){
    const dest=remotePath(name);
    await current(dest,prior);
    await status(13,str(dest));
   }
  });
 }finally{proc.stdin.end();proc.kill()}
}
