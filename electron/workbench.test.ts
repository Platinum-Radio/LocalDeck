import {describe,expect,it,afterEach} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,linkSync,symlinkSync,rmSync,realpathSync,existsSync} from 'node:fs';
import {createServer} from 'node:net';
import {execFileSync,spawnSync} from 'node:child_process';
import path from 'node:path';
import type {RuntimeManager} from './runtime.js';
import type {Project,AppState} from './types.js';
import {workbench} from './workbench.js';
import {tools,webConfig,activeRun,stopServer} from './workbench-servers.js';
import {segments,checked,readText,systemTool,lineChanges} from './workbench-files.js';

const tempRoot=path.resolve('.validation');
const cleanup:string[]=[];
function fixture(){
 mkdirSync(tempRoot,{recursive:true});
 const data=mkdtempSync(path.join(tempRoot,'wb-test-')),root=path.join(data,'project');
 mkdirSync(root);cleanup.push(data);
 const project={id:'myproject',path:root,name:'Example',domain:'example.localhost',phpVersion:'8.5',createdAt:'',secure:false} as Project;
 const state={settings:{privacyMode:false,dataDirectory:data},projects:[project],services:[]} as unknown as AppState;
 const runtime={snapshot:()=>state} as unknown as RuntimeManager;
 const act=(action:string,data:Record<string,unknown>={})=>workbench(runtime,{projectId:project.id,action,...data}) as Promise<any>;
 return {root,data,act,state,project};
}
afterEach(async()=>{
 await stopServer('myproject');
 for(const d of cleanup.splice(0)){
  const resolved=realpathSync.native(d);
  if(path.dirname(resolved)===realpathSync.native(tempRoot)&&/^wb-test-[\da-z]+$/i.test(path.basename(resolved)))rmSync(resolved,{recursive:true,force:true});
 }
});
describe('Workbench: local-only project tools',()=>{
 const canRunPS7=process.platform==='win32'&&spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command','exit 0'],{windowsHide:true}).status===0;
 it.skipIf(!canRunPS7)('previews a stage offline and refuses any remote operation in a local-only build',()=>{
  const {root}=fixture();
  writeFileSync(path.join(root,'index.php'),'<?php echo 123;');
  const check=[
   "$ErrorActionPreference='Stop'; $scriptPath=(Resolve-Path scripts/Invoke-SiteTransfer.ps1).Path",
   '$inventory=& $scriptPath -Stage $env:LD_TEST_STAGE',
   "if($inventory.Mode -ne 'LocalOnly' -or $inventory.Files.Count -ne 1 -or $inventory.Files[0].Name -ne 'index.php'){throw 'Invalid inventory.'}",
   "foreach($protocol in @('Plesk','SFTP','FTPS')){foreach($verb in @('CompareRemote','Apply','Rollback')){",
   '$params=@{Stage=$env:LD_TEST_STAGE;Protocol=$protocol;LocalOnly=$true};$params[$verb]=$true',
   "try{& $scriptPath @params;throw 'Unexpected remote access.'}catch{if($_.Exception.Message -notmatch 'Local-only'){throw}}",
   '}}',
   'exit 0',
  ].join('\n');
  execFileSync('pwsh.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',check],{windowsHide:true,env:{...process.env,LD_TEST_STAGE:root}});
 });
 it('rejects aliases, reserved Windows paths, private files and stale projects',async()=>{
  for(const s of ['../test.php','/C:/Windows/win.ini','..\\a.txt','NUL.txt','x:.txt','a.txt:b.txt','DIR~1/a.php','x./a.txt','node_modules/a.js','secret.json','.git/config','wp-config.php','folder/.env.local'])expect(()=>segments(s),s).toThrow();
  const {act,root,data,state}=fixture();const ext=path.join(data,'outside.txt');
  writeFileSync(ext,'cannot edit this');
  linkSync(ext,path.join(root,'inside.txt'));
  expect(()=>readText(root,'inside.txt')).toThrow();
  const other=path.join(data,'other');mkdirSync(other);
  symlinkSync(other,path.join(root,'redirect'),'junction');
  expect(()=>checked(root,'redirect/inside.txt','new')).toThrow();
  await expect(act('list',{projectId:'unknown',dir:''})).rejects.toThrow();
  state.settings.privacyMode=true;
  await expect(act('list',{dir:''})).rejects.toThrow();
 });
 it('keeps UTF-8 BOM, CRLF and newer external changes intact',async()=>{
  const {root,act}=fixture(),file='index.php',p=path.join(root,file);
  writeFileSync(p,'\uFEFFfirst\r\nsecond\r\n');
  const before=await act('read',{file});
  expect(before.text).toBe('first\nsecond\n');
  const after=await act('write',{file,text:'one\ntwo\n',rev:before.rev});
  expect(readFileSync(p,'utf8')).toBe('\uFEFFone\r\ntwo\r\n');
  writeFileSync(p,'later');
  await expect(act('write',{file,text:'clobber',rev:after.rev})).rejects.toThrow(/schijf|gewijzigd/);
  await expect(act('create',{file,text:'clobber'})).rejects.toThrow();
  expect(readFileSync(p,'utf8')).toBe('later');
  await expect(act('create',{file:'binary.txt',text:'a\0b'})).rejects.toThrow();
  await expect(act('create',{file:'giant.txt',text:'a'.repeat(524289)})).rejects.toThrow();
 });
 it('searches nested files while ignoring private files',async()=>{
  const {root,act}=fixture();mkdirSync(path.join(root,'src'));
  await act('create',{file:'src/demo.ts',text:'export const id=1;\n// needle'});
  writeFileSync(path.join(root,'.env'),'needle');
  const search=await act('search',{query:'needle'});
  expect(search.hits).toHaveLength(1);
  expect(search.hits[0]).toMatchObject({file:'src/demo.ts',line:2});
  expect((await act('list',{dir:''})).items).toEqual([{file:'src',name:'src',kind:'dir'}]);
 });
 it('shows bounded line differences and keeps equal lines out',()=>{
  expect(lineChanges('a\nb\nc','a\ne\nc').lines).toEqual([{kind:'remove',line:2,value:'b'},{kind:'add',line:2,value:'e'}]);
  expect(lineChanges('','x\n'.repeat(600)).truncated).toBe(true);
 });
 const git=systemTool([path.join(process.env.ProgramFiles||'C:\\Program Files','Git','cmd','git.exe')]);
 it.skipIf(!git)('compares a real Git blob with the saved project file',async()=>{
  const {root,act}=fixture();
  const cmd=(...args:string[])=>execFileSync(git,['-c','user.name=LocalDeck test','-c','user.email=test@example.com','-c','core.hooksPath=NUL','-c','commit.gpgSign=false',...args],{cwd:root,windowsHide:true,stdio:'ignore',env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL'}});
  cmd('init','--quiet');writeFileSync(path.join(root,'a.txt'),'first');cmd('add','a.txt');cmd('commit','-m','fixture');
  writeFileSync(path.join(root,'a.txt'),'second');
  expect((await act('git',{file:'a.txt'})).summary.lines[1].value).toBe('second');
 });
 it('creates a separate SQLite store, reads real tables and refuses injected names',async()=>{
  const {project,act,root}=fixture();
  const {DatabaseSync}=await import('node:sqlite');
  const local=await act('sqlite',{file:':local',create:true});
  expect(existsSync(local.path)).toBe(true);
  expect(local.path.startsWith(project.path)).toBe(false);
  await expect(act('sqlite',{file:':local',create:true})).rejects.toThrow();
  const file='example.sqlite',db=new DatabaseSync(path.join(root,file));
  db.exec("CREATE TABLE sample(id INTEGER,label TEXT); INSERT INTO sample VALUES (2,'sample text');");db.close();
  expect((await act('sqlite',{file,table:'sample'})).rows[0]).toEqual(['2','sample text']);
  await expect(act('sqlite',{file,table:'sample; DROP TABLE sample'})).rejects.toThrow();
  expect((await act('sqlite',{file})).tables).toEqual(['sample']);
 });
 it('uses loopback web bindings and rejects unsafe configuration values',()=>{
  for(const engine of ['caddy','nginx'] as const){
   const conf=webConfig(engine,'C:\\Test sites\\one',21999,9000);
   expect(conf).toContain('127.0.0.1:21999');expect(conf).toContain('127.0.0.1:9000');
   expect(()=>webConfig(engine,'C:\\bad\nheader',21999,9000)).toThrow();
   expect(()=>webConfig(engine,'C:\\root',1,9000)).toThrow();
  }
 });
 it.skipIf(!tools('.').node)('launches and stops only the explicitly confirmed local Node project',async()=>{
  const {act,root,project}=fixture();
  const server=createServer(),port=await new Promise<number>(done=>server.listen(0,'127.0.0.1',()=>{const p=server.address();server.close(()=>done(typeof p==='object'&&p?p.port:0))}));
  writeFileSync(path.join(root,'server.js'),"require('node:http').createServer((req,res)=>res.end('local ok')).listen(+process.env.PORT,process.env.HOST);");
  const args={engine:'node',entry:'server.js',port};
  await expect(act('start',args)).rejects.toThrow();
  const started=await act('start',{...args,confirm:true});expect(started.running).toBe(true);
  expect(await (await fetch('http://127.0.0.1:'+port+'/')).text()).toBe('local ok');
  await expect(act('start',{...args,confirm:true})).rejects.toThrow();
  await act('stop');expect(activeRun(project.id)).toBeUndefined();
 },15000);
});
