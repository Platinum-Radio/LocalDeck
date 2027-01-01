import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {hostPlan,inspectRoutes,keepMove,type RenameUndo} from './rename-routes.js';
import type {Project} from './types.js';

const fixture=vi.hoisted(()=>({root:'',hosts:''}));
// Only test files can reach the filesystem. The Windows hosts file is always virtual.
vi.mock('node:fs',async importOriginal=>{
 const fs=await importOriginal<typeof import('node:fs')>();
 return {...fs,readFileSync(file:string,encoding?:BufferEncoding){
  if(/(?:^|[\\/])hosts$/i.test(file))return encoding?fixture.hosts:Buffer.from(fixture.hosts);
  if(!fixture.root||!file.startsWith(fixture.root+path.sep))throw Error('Read outside test fixture');
  return encoding?fs.readFileSync(file,encoding):fs.readFileSync(file);
 }};
});
const scratch=fileURLToPath(new URL('../.run-work',import.meta.url));
function sandbox(){
 mkdirSync(scratch,{recursive:true});
 return fixture.root=mkdtempSync(path.join(scratch,'rename-routes-'));
}
afterEach(()=>{
 const {root}=fixture;
 fixture.root=fixture.hosts='';
 if(root&&path.dirname(root)===scratch&&/^rename-routes-[a-zA-Z0-9]{6}$/.test(path.basename(root)))rmSync(root,{recursive:true});
});
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
const old=['vonk.local','faboo.local'];
const next='studio.local';
const hosts='127.0.0.1 vonk.local\r\n127.0.0.1 FABOO.local # project\r\n::1 faboo.local\r\n';

describe('hostPlan',()=>{
 it('groups both aliases, ignores comments and skips unchanged names',()=>{
  expect(hostPlan(hosts+'# 127.0.0.1 studio.local',old,next)).toEqual({old,next});
  expect(hostPlan(hosts,[],next)).toBeUndefined();
  expect(hostPlan(hosts,[old[0]],old[0])).toBeUndefined();
 });
 it.each([
  ['missing alias','127.0.0.1 faboo.local'],
  ['non-local redirect',hosts+'192.0.2.1 vonk.local'],
  ['shared line',hosts+'127.0.0.1 other.local faboo.local'],
  ['occupied destination',hosts+'::1 STUDIO.local']
 ])('rejects %s',(_,source)=>expect(()=>hostPlan(source,old,next)).toThrow());
});

describe('keepMove',()=>{
 it('can reverse a directory move without losing data',async()=>{
  const root=sandbox(),from=path.join(root,'first'),to=path.join(root,'second'),undo:RenameUndo[]=[];
  mkdirSync(from);
  writeFileSync(path.join(from,'index.php'),'before');
  keepMove(from,to,undo);
  expect(existsSync(from)).toBe(false);
  expect(readFileSync(path.join(to,'index.php'),'utf8')).toBe('before');
  await undo[0]();
  expect(readFileSync(path.join(from,'index.php'),'utf8')).toBe('before');
  expect(existsSync(to)).toBe(false);
 });
 it('never overwrites another file when moving or undoing',()=>{
  const root=sandbox(),from=path.join(root,'first'),to=path.join(root,'second'),undo:RenameUndo[]=[];
  writeFileSync(from,'first');
  keepMove(from,to,undo);
  writeFileSync(from,'new');
  expect(()=>undo[0]()).toThrow();
  expect(()=>keepMove(from,to,undo)).toThrow();
  expect(undo).toHaveLength(1);
  expect(readFileSync(from,'utf8')).toBe('new');
  expect(readFileSync(to,'utf8')).toBe('first');
 });
});

function projectRoutes(){
 const root=sandbox(),conf=path.join(root,'apache','conf'),cert=path.join(root,'certs','projects','project');
 mkdirSync(conf,{recursive:true});
 mkdirSync(cert,{recursive:true});
 writeFileSync(path.join(cert,'certificate.pem'),'fixture');
 fixture.hosts=hosts;
 const main=['Include conf/other.conf','IncludeOptional conf/vonk.local.conf','Include "conf/faboo.local.conf"',''].join('\r\n');
 const mainFile=path.join(conf,'httpd-localdeck.conf');
 writeFileSync(mainFile,main);
 const before:Project={id:'project',name:'Faboo.nl',path:path.join(root,'websites','vonk'),siteDataDirectory:'vonk',
  domain:'vonk.localhost',secure:true,phpVersion:'8.5',createdAt:'2026-01-01'};
 before.localAliases=old.map(domain=>{
  const text=['<VirtualHost *:443>',' ServerName '+domain,' DocumentRoot "'+before.path.replaceAll('\\','/')+'"',
   ' SSLEngine on',' SSLCertificateFile "certs/'+domain+'/certificate.pem"',' SetEnv DATA "/data/vonk/files"',
   domain==='faboo.local'?' # primary':' # legacy','</VirtualHost>',''].join('\r\n');
  writeFileSync(path.join(conf,domain+'.conf'),text);
  return {domain,configHash:hash(text)};
 });
 const after:Project={...before,name:'Studio.nl',domain:'studio.localhost',path:path.join(root,'websites','studio'),
  siteDataDirectory:'studio',localAliases:[{domain:next,configHash:''}]};
 return {root,conf,mainFile,main,before,after};
}

describe('inspectRoutes',()=>{
 it('selects faboo.local over legacy vonk.local, plans one TLS route and leaves the disk unchanged',()=>{
  const {root,conf,mainFile,main,before,after}=projectRoutes();
  const plan=inspectRoutes(root,before,after,false);
  expect(plan.hostChanges).toEqual([{old,next}]);
  expect(plan.hostHash).toBe(hash(hosts));
  expect(plan.issue).toBe(true);
  expect(plan.modified).toBe(false);
  expect(plan.oldFiles.map(f=>path.basename(f.file))).toEqual(old.map(d=>d+'.conf'));
  expect(plan.nextMain).toContain('Include conf/other.conf');
  expect(plan.nextMain).toContain('Include "conf/studio.local.conf"');
  expect(plan.nextConf).toContain('# primary');
  expect(plan.nextConf).toContain('ServerName studio.local');
  expect(plan.nextConf).toContain('DocumentRoot "'+after.path.replaceAll('\\','/')+'"');
  expect(plan.nextConf).toContain('certs/studio.local/certificate.pem');
  expect(plan.nextConf).toContain('/data/studio/files');
  expect(plan.nextMain+plan.nextConf).not.toMatch(/(?:vonk|faboo)\.local/);
  expect(after.localAliases).toEqual([{domain:next,configHash:hash(plan.nextConf)}]);
  expect(readFileSync(mainFile,'utf8')).toBe(main);
  expect(existsSync(path.join(conf,next+'.conf'))).toBe(false);
 });
 it('plans a separate .test hosts change when configured',()=>{
  const {root,before,after}=projectRoutes();
  before.domain='vonk.test';
  after.domain='studio.test';
  fixture.hosts+='127.0.0.1 vonk.test\r\n';
  expect(inspectRoutes(root,before,after,true).hostChanges).toEqual([{old,next},{old:['vonk.test'],next:'studio.test'}]);
 });
 it.each([true,false])('renames a primary .local independently of .test hosts mode (%s)',hostsMode=>{
  const {root,before,after}=projectRoutes();
  before.domain='shop.local';delete before.localAliases;
  after.domain='store.local';delete after.localAliases;
  fixture.hosts+='127.0.0.1 shop.local\r\n::1 shop.local\r\n';
  const plan=inspectRoutes(root,before,after,hostsMode);
  expect(plan.hostChanges).toEqual([{old:['shop.local'],next:'store.local'}]);
  expect(plan.issue).toBe(true);
  expect(plan.oldFiles).toEqual([]);
  expect(plan.nextConf).toBe('');
 });
 it('flags modified configs, but refuses shared vhosts',()=>{
  const {root,conf,before,after}=projectRoutes();
  const file=path.join(conf,'faboo.local.conf');
  writeFileSync(file,'# custom\n',{flag:'a'});
  expect(inspectRoutes(root,before,after,false).modified).toBe(true);
  writeFileSync(file,'ServerAlias other.local\n',{flag:'a'});
  expect(()=>inspectRoutes(root,before,after,false)).toThrow(/gedeelde Apache/);
 });
 it('leaves occupied Apache destinations alone',()=>{
  const {root,conf,before,after}=projectRoutes();
  const file=path.join(conf,next+'.conf');
  writeFileSync(file,'another project');
  expect(()=>inspectRoutes(root,before,after,false)).toThrow();
  expect(readFileSync(file,'utf8')).toBe('another project');
 });
});
