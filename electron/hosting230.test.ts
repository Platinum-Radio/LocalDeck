import {describe,it,expect,vi} from 'vitest';
import {PassThrough} from 'node:stream';
import {EventEmitter} from 'node:events';
import path from 'node:path';
import {mkdirSync,mkdtempSync,realpathSync,rmSync,readFileSync,writeFileSync,existsSync,utimesSync,linkSync} from 'node:fs';
import {account,connectSftp,sshArgs,digest,type Account,type Remote} from './hosting230-sftp';
import {applySelected,planClean,planPublish,history,recoveryPlan,publicName,sensitiveBody,type Open} from './hosting230-core';
import type {AppState} from './types';
const stub=vi.hoisted(()=>vi.fn());
vi.mock('node:child_process',()=>({spawn:stub}));
const codec={encryptString:(s:string)=>Buffer.from(s),decryptString:(b:Buffer)=>b.toString()};
const target:Account={host:'site.example',port:22,login:'website',folder:'/public_html'};
function scratch(){
 const work=path.resolve('.run-work');
 mkdirSync(work,{recursive:true});
 const parent=realpathSync(work),base=mkdtempSync(path.join(parent,'hosting230-'));
 const runtime=path.join(base,'runtime'),projects=path.join(base,'websites'),site=path.join(projects,'site');
 mkdirSync(site,{recursive:true});
 mkdirSync(path.join(runtime,'logs'),{recursive:true});
 const state={settings:{projectsDirectory:projects,dataDirectory:runtime},projects:[{id:'p',path:site,documentRoot:site}]} as AppState;
 return {runtime,site,state,cleanup:()=>{
  if(realpathSync(base)!==base||path.dirname(base)!==parent||!/^hosting230-[A-Za-z0-9]{6}$/.test(path.basename(base)))throw Error('Unexpected fixture location.');
  rmSync(base,{recursive:true,maxRetries:3});
 }};
}
describe('Hosting Connect + Smart Cleaner 2.3',()=>{
 it('allows only strict account fields and a key-only subsystem request',()=>{
  for(const patch of [{host:'-p'},{login:'root@host'},{host:'foo\necho'},{port:'22'},{port:0},{folder:'/../www'},{folder:'/'},{folder:'/web;id'},{folder:'/web//images'}])
   expect(()=>account({...target,...patch} as Account)).toThrow();
  const args=sshArgs(target);
  expect(args).toContain('-oStrictHostKeyChecking=yes');
  expect(args).toContain('-oPreferredAuthentications=publickey');
  expect(args.slice(-3)).toEqual(['-s','site.example','sftp']);
  expect(stub).not.toHaveBeenCalled();
 });
 it('rejects credentials, internal folders, logs, database dumps and traversal',()=>{
  for(const file of ['../test.js','../config.php','.env','test.zip','secret.js','foo.sql','config.php','config/db.php','user.key','runtime/x.css','public_html/../index.php','auth.private.php','CON.jpg','index.php.bak'])
   expect(publicName(file)).toBe(false);
  for(const content of ["$password='abc';",'const apiKey = "sample"',"new PDO('mysql:host=127.0.0.1')",'-----BEGIN OPENSSH PRIVATE KEY-----'])
   expect(sensitiveBody(Buffer.from(content))).toBe(true);
 });
 it('previews actual remote hashes, applies only the selection, preserves unrelated files and handles divergent recovery',async()=>{
  const {site,state,runtime,cleanup}=scratch();
  const files=new Map([['index.php',Buffer.from('prior')],['user.txt',Buffer.from('keep')],['same.js',Buffer.from('ok')],['sensitive.php',Buffer.from("password = 'example'")]]);
  const remote:Remote={
   atomic:true,
   read:async name=>files.get(name)||null,
   write:async(name,body,prior)=>{
    expect(files.has(name)?digest(files.get(name)!):null).toBe(prior);
    expect((await history(state,codec)).length).toBe(1);
    files.set(name,body);
   },
   remove:async(name,prior)=>{expect(digest(files.get(name)!)).toBe(prior);files.delete(name)}
  };
  const open:Open=async(_,work)=>work(remote);
  try{
   writeFileSync(path.join(site,'sensitive.php'),'safe replacement');
   for(const [name,value] of Object.entries({'index.php':'changed','new.js':'new','later.js':'later','same.js':'ok','config.php':'config','a.js':'const password = "private";','.env':'private','admin.sql':'private'}))
    writeFileSync(path.join(site,name),value);
   const p=await planPublish(state,'p',target,remote);
   expect(p.files.map(i=>i.name)).toEqual(['index.php','later.js','new.js']);
   expect(p.unchanged).toBe(1);
   expect(existsSync(path.join(runtime,'localdeck-recovery-230'))).toBe(false);
   await expect(applySelected(state,codec,p,['admin.sql'],open)).rejects.toThrow();
   remote.atomic=false;
   await expect(applySelected(state,codec,p,['index.php','new.js'],open)).rejects.toThrow(/posix-rename/);
   expect(files.has('new.js')).toBe(false);
   remote.atomic=true;
   files.set('index.php',Buffer.from('outside'));
   await expect(applySelected(state,codec,p,['index.php'],open)).rejects.toThrow();
   files.set('index.php',Buffer.from('prior'));
   writeFileSync(path.join(site,'new.js'),'changed');
   await expect(applySelected(state,codec,p,['new.js'],open)).rejects.toThrow();
   writeFileSync(path.join(site,'new.js'),'new');
   const result=await applySelected(state,codec,p,['index.php','new.js'],open);
   expect(result.changed).toBe(2);
   expect(files.get('index.php')?.toString()).toBe('changed');
   expect(files.has('later.js')).toBe(false);
   files.set('new.js',Buffer.from('server edit'));
   const r=await recoveryPlan(state,codec,result.checkpoint!,open);
   expect(r.conflicts).toEqual(['new.js']);
   await applySelected(state,codec,r,['index.php'],open);
   expect(files.get('index.php')?.toString()).toBe('prior');
   expect(files.get('new.js')?.toString()).toBe('server edit');
   files.set('new.js',Buffer.from('new'));
   const remove=await recoveryPlan(state,codec,result.checkpoint!,open);
   await applySelected(state,codec,remove,['new.js'],open);
   expect(files.has('new.js')).toBe(false);
   expect(files.get('user.txt')?.toString()).toBe('keep');
  }finally{cleanup()}
 });
 it('only accepts staging duplicates verified against the installed component, and blocks damaged recovery data',async()=>{
  const {state,runtime,cleanup}=scratch();
  const open:Open=async()=>{throw Error('Unexpected connection')};
  try{
   const old=new Date(Date.now()-40*86400000);
   for(const kind of ['staging/php','php']){
    const dir=path.join(runtime,kind);mkdirSync(dir,{recursive:true});
    for(const name of ['sample.dll','changed.dll','settings.ini']){
     const file=path.join(dir,name);
     writeFileSync(file,name==='changed.dll'?kind:'test');
     utimesSync(file,old,old);
    }
   }
   const p=await planClean(state),selected=['staging/php/sample.dll'];
   expect(p.files.map(i=>i.name)).toEqual(selected);
   const result=await applySelected(state,codec,p,selected,open);
   expect(readFileSync(path.join(runtime,'php','sample.dll'),'utf8')).toBe('test');
   expect(existsSync(path.join(runtime,'staging','php','sample.dll'))).toBe(false);
   const archive=path.join(runtime,'localdeck-recovery-230',result.checkpoint!,digest('test'));
   writeFileSync(archive,'invalid');
   await expect(recoveryPlan(state,codec,result.checkpoint!,open)).rejects.toThrow();
   expect(existsSync(path.join(runtime,'staging','php','sample.dll'))).toBe(false);
  }finally{cleanup()}
 });
 it('archives old owned logs only, rejecting linked files and later modifications, and never overwrites on restore',async()=>{
  const {state,runtime,cleanup}=scratch();
  const open:Open=async()=>{throw Error('Unexpected connection')};
  try{
   const logs=path.join(runtime,'logs'),name='runtime-install-20260910-010000.log',file=path.join(logs,name);
   const old=new Date(Date.now()-40*86400000);
   for(const item of [name,'runtime-install-20261010-010000.log','my-notes.log','backup.sql','vc-redist-install.log']){
    const local=path.join(logs,item);writeFileSync(local,'log'.repeat(500));
    if(item!=='vc-redist-install.log')utimesSync(local,old,old);
   }
   linkSync(path.join(logs,'runtime-install-20261010-010000.log'),path.join(logs,'linked.txt'));
   const scan=await planClean(state),selected=['logs/'+name];
   expect(scan.files.map(i=>i.name)).toEqual(selected);
   writeFileSync(file,'edited');
   await expect(applySelected(state,codec,scan,selected,open)).rejects.toThrow();
   writeFileSync(file,'original');utimesSync(file,old,old);
   const result=await applySelected(state,codec,await planClean(state),selected,open);
   expect(existsSync(file)).toBe(false);
   expect(existsSync(path.join(logs,'my-notes.log'))).toBe(true);
   const restore=await recoveryPlan(state,codec,result.checkpoint!,open);
   await applySelected(state,codec,restore,selected,open);
   expect(readFileSync(file,'utf8')).toBe('original');
   await expect(applySelected(state,codec,restore,selected,open)).rejects.toThrow();
   expect(stub).not.toHaveBeenCalled();
  }finally{cleanup()}
 });
});

// In-memory SFTP v3 peer: no Windows process or network is started in this test.
function peer(){
 const stdin=new PassThrough(),stdout=new PassThrough(),stderr=new PassThrough();
 const proc=Object.assign(new EventEmitter(),{stdin,stdout,stderr,kill:()=>stdout.end()});
 const files=new Map<string,Buffer>(),dirs=new Set(['/public_html']);
 const number=(n:number)=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b};
 const wide=(n:number)=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));return b};
 const blob=(data:string|Buffer)=>Buffer.concat([number(Buffer.byteLength(data)),Buffer.from(data)]);
 stdin.on('data',(packet:Buffer)=>{
  const op=packet[4],id=packet.readUInt32BE(5);
  const send=(type:number,...data:Buffer[])=>{
   const full=blob(Buffer.concat([Buffer.from([type]),number(id),...data]));
   stdout.write(full.subarray(0,2));stdout.write(full.subarray(2));
  };
  const ok=()=>send(101,number(0));
  let i=9;
  const next=()=>{const n=packet.readUInt32BE(i);i+=4;const b=packet.subarray(i,i+n);i+=n;return b};
  if(op===1)return send(2,blob('posix-rename@openssh.com'),blob('1'));
  const name=next().toString();
  switch(op){
   case 7:{
    if(name.endsWith('/link'))return send(105,number(4),number(0xa1ff));
    if(dirs.has(name))return send(105,number(4),number(0x41ed));
    if(!files.has(name))return send(101,number(2));
    return send(105,number(5),wide(files.get(name)!.length),number(0x81a4));
   }
   case 14:dirs.add(name);return ok();
   case 3:if(packet.readUInt32BE(i)!==1)files.set(name,Buffer.alloc(0));return send(102,blob(name));
   case 4:return ok();
   case 5:{
    const data=files.get(name)!,offset=Number(packet.readBigUInt64BE(i)),len=packet.readUInt32BE(i+8);
    if(offset===data.length)return send(101,number(1));
    return send(103,blob(data.subarray(offset,offset+len)));
   }
   case 6:i+=8;files.set(name,Buffer.concat([files.get(name)!,next()]));return ok();
   case 13:files.delete(name);return ok();
   case 200:case 18:{
    const from=op===200?next().toString():name,to=next().toString();
    files.set(to,files.get(from)!);files.delete(from);return ok();
   }
   default:throw Error('Unexpected SFTP packet '+op);
  }
 });
 stub.mockReturnValueOnce(proc);
 return files;
}
it('handles fragmented replies, safe nested paths, new files, atomic updates, and exact rollback via SFTP v3',async()=>{
 const files=peer();
 await connectSftp(target,async remote=>{
  const data=Buffer.alloc(76000,3),updated=Buffer.from('v2');
  await remote.write('images/art.png',data,null);
  expect((await remote.read('images/art.png'))?.equals(data)).toBe(true);
  await expect(remote.write('images/art.png',updated,null)).rejects.toThrow();
  await remote.write('images/art.png',updated,digest(data));
  await expect(remote.remove('images/art.png',digest(data))).rejects.toThrow();
  await remote.remove('images/art.png',digest(updated));
  await expect(remote.read('link/site.php')).rejects.toThrow();
  await expect(remote.read('../outside.php')).rejects.toThrow();
  expect(files.size).toBe(0);
 });
 expect(stub).toHaveBeenCalledOnce();
});
