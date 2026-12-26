import {describe,it,expect} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,readdirSync,realpathSync} from 'node:fs';
import {join,resolve,dirname,basename} from 'node:path';
import {collectProject,delivery} from './delivery';
import type {RuntimeManager} from './runtime';
import {fetchUpdateManifest} from './updates';

describe('Offline delivery rehearsal',()=>{
 function scratch(){
  const base=resolve('.run-work');mkdirSync(base,{recursive:true});
  const dir=mkdtempSync(join(realpathSync(base),'site-test-'));
  return {dir,root:join(dir,'site'),cleanup:()=>{
   if(realpathSync(dir)!==dir||dirname(dir)!==realpathSync(base)||!/^site-test-[a-zA-Z0-9]{6}$/.test(basename(dir)))throw Error('Unexpected rehearsal fixture path.');
   rmSync(dir,{recursive:true,maxRetries:3});
  }};
 }
 it('excludes sensitive data, detects stale previews, stages only differences and keeps the original',async()=>{
  const {dir,root,cleanup}=scratch();
  try{
   mkdirSync(root);mkdirSync(join(root,'.git'));mkdirSync(join(dir,'runtime'));
   for(const name of ['.env','dump.sql','id_rsa','wp-config.php','secret.key','index.php','image.png'])writeFileSync(join(root,name),'v1');
   const runtime={snapshot:()=>({projects:[{id:'p',path:root}],settings:{dataDirectory:join(dir,'runtime')}})} as unknown as RuntimeManager;
   const call=(action:string,data={})=>delivery(runtime,{target:'Plesk',projectId:'p',action,...data}) as Promise<any>;
   expect((await collectProject(root)).files).toHaveLength(2);
   const one=await call('plan');expect(one.count).toBe(2);await call('stage',{token:one.token});
   const two=await call('plan');expect(two.changes).toHaveLength(0);
   writeFileSync(join(root,'index.php'),'v2');
   await expect(call('stage',{token:two.token})).rejects.toThrow();
   const three=await call('plan');expect(three.changes.map((i:any)=>i.name)).toEqual(['index.php']);
   await call('stage',{token:three.token});
   expect(three.diffs).toEqual([{name:'index.php',line:1,removed:['v1'],added:['v2'],limited:false}]);
   const four=await call('plan');expect(four.rollback).toBe(three.previous);
   const folder=join(dir,'runtime','delivery'),checkpoints=join(folder,readdirSync(folder)[0]);
   expect(readdirSync(join(checkpoints,four.previous,'httpdocs'))).toEqual(['index.php']);
   await expect(call('rollback',{previous:four.previous})).rejects.toThrow();
   const request={previous:four.previous,token:four.token,confirm:four.rollback};
   const original=join(checkpoints,three.previous,'httpdocs','index.php');
   writeFileSync(original,'xx');
   await expect(call('rollback',request)).rejects.toThrow(/Checkpoint/);
   writeFileSync(original,'v1');
   await call('rollback',request);expect((await call('plan')).changes.length).toBe(1);
   expect(readdirSync(checkpoints).some(f=>f.startsWith('before-rollback-'))).toBe(true);
   expect(readFileSync(join(root,'index.php'),'utf8')).toBe('v2');
   await expect(call('publish')).rejects.toThrow();
  }finally{cleanup()}
 });
 it('keeps target roots separate and never previews credentials, binaries or large text',async()=>{
  const {dir,root,cleanup}=scratch();
  try{
   const web=join(root,'public');mkdirSync(web,{recursive:true});mkdirSync(join(dir,'runtime'));
   writeFileSync(join(root,'README.md'),'project');
   for(const name of ['index.php','theme.css','blob.png','huge.md','api.php','old.localdeck'])writeFileSync(join(web,name),'v1');
   const runtime={snapshot:()=>({projects:[{id:'p',path:root,domain:'demo.localhost',documentRoot:web}],settings:{dataDirectory:join(dir,'runtime')}})} as unknown as RuntimeManager;
   const call=(target:string,action='plan',data={})=>delivery(runtime,{target,projectId:'p',action,...data}) as Promise<any>;
   const plans=await Promise.all(['GitHub','Plesk','SFTP','FTPS','DirectAdmin'].map(target=>call(target)));
   expect(plans.map(p=>p.folder)).toEqual(['repository','httpdocs','www','public_html','domains/demo.localhost/public_html']);
   expect(plans.map(p=>p.count)).toEqual([6,5,5,5,5]);
   expect(plans[4].checks.at(-1).ok).toBe(false);
   await expect(call('GitHub','stage',{token:plans[4].token})).rejects.toThrow();
   await call('DirectAdmin','stage',{token:plans[4].token});
   writeFileSync(join(web,'api.php'),'password = "sensitive_value"');
   writeFileSync(join(web,'blob.png'),'image');
   writeFileSync(join(web,'huge.md'),'A'.repeat(20000));
   writeFileSync(join(web,'theme.css'),'body { color: red }');
   const next=await call('DirectAdmin');
   expect(next.diffs.map((d:any)=>d.name)).toEqual(['theme.css']);
   expect(JSON.stringify(next)).not.toContain('sensitive_value');
   expect((await call('Plesk')).previous).toBeUndefined();
  }finally{cleanup()}
 });
});
describe('Differential update',()=>{
 const feed='https://localdeck.nl/downloads/windows.json';
 const request=(delta:unknown)=>fetchUpdateManifest(feed,'stable',async()=>Response.json({version:'1.3.1',downloadUrl:'https://localdeck.nl/setup.exe',runtimeChanged:false,sha256:'c'.repeat(64),delta}));
 const patch={from:'1.3.0',downloadUrl:'https://localdeck.nl/delta.zip',sha256:'b'.repeat(64),packageBytes:300};
 it('admits a valid patch for an older version',async()=>expect((await request(patch)).delta).toEqual(patch));
 it('rejects invalid patches',async()=>{
  for(const field of [{from:'1.3.1'},{downloadUrl:'https://elsewhere.test/p.zip'},{packageBytes:-1},{sha256:'invalid'}])await expect(request({...patch,...field})).rejects.toThrow();
 });
});
