import {describe, expect, it} from 'vitest';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {readFileSync, writeFileSync, mkdirSync, mkdtempSync} from 'node:fs';
import path from 'node:path';
import {RuntimeManager} from './runtime.js';
import {confirmIdleBeforeStop,matchesServiceOwner, protocolMatches, validateMysqlIdle} from './service-monitor.js';

function scratch() {
 const base=path.join(process.cwd(),'.validation');
 mkdirSync(base,{recursive:true});
 return mkdtempSync(path.join(base,'service-check-'));
}
describe('LocalDeck service identity',()=>{
 it('checks SQL clients before draining web requests and again after Apache exits',async()=>{
  const steps:string[]=[];
  const check=async()=>{steps.push('sql')},owner=async()=>{steps.push('pid')},stopWeb=async()=>{steps.push('web')};
  await confirmIdleBeforeStop(check,owner,stopWeb);
  expect(steps).toEqual(['sql','sql','pid','web','pid','sql','pid']);
  steps.length=0;
  await expect(confirmIdleBeforeStop(async()=>{throw Error('busy')},owner,stopWeb)).rejects.toThrow('busy');
  expect(steps).toEqual([]);
  await expect(confirmIdleBeforeStop(async()=>{if(steps.includes('web'))throw Error('new client');await check()},owner,stopWeb)).rejects.toThrow('new client');
  expect(steps).toEqual(['sql','sql','pid','web','pid']);
 });
 it('distinguishes the monitor child and the correct local WinSW tree from another installation',()=>{
  const exe='C:\\LocalDeck\\mysql\\bin\\mysqld.exe', wrapper='C:\\LocalDeck\\services\\LocalDeck-mysql.exe';
  const owner={pid:81,parentPid:80,path:exe.toUpperCase(),parentPath:exe,grandparentPath:wrapper};
  expect(matchesServiceOwner(owner,exe,80)).toBe(true);
  expect(matchesServiceOwner(owner,exe,83)).toBe(false);
  expect(matchesServiceOwner(owner,exe,undefined,wrapper)).toBe(true);
  expect(matchesServiceOwner(owner,exe,undefined,'C:\\other\\services\\LocalDeck-mysql.exe')).toBe(false);
  expect(matchesServiceOwner({...owner,path:'C:\\other\\mysql\\bin\\mysqld.exe'},exe,80)).toBe(false);
  expect(matchesServiceOwner({...owner,path:undefined},exe,81)).toBe(false);
 });
 it('requires a protocol response, not just an open socket',()=>{
  expect(protocolMatches('mysql',Buffer.from([84,0,0,0,10,56]))).toBe(true);
  expect(protocolMatches('redis',Buffer.from('+PONG\r\n'))).toBe(true);
  expect(protocolMatches('php',Buffer.from([1,10,0,0,0,17,7,0]))).toBe(true);
  expect(protocolMatches('apache',Buffer.from('HTTP/1.1 200 OK\r\n'))).toBe(true);
  expect(protocolMatches('apache',Buffer.from('HTTP/1.1 500 Error'))).toBe(false);
  expect(protocolMatches('mysql',Buffer.from('HTTP/1.1 200 OK'))).toBe(false);
 });
 it('refuses to stop a busy, unverifiable or mismatched database',()=>{
  const fields=['3307','C:/LD/mysql-data/','local.pid','1','1','0','0','1'];
  const check=(patch:Record<number,string>={})=>validateMysqlIdle(Object.assign([...fields],patch).join('\t'),'C:\\ld',3307,123,()=>'123');
  expect(()=>check()).not.toThrow();
  for(const entry of [{0:'3308'},{1:'C:/other/mysql-data'},{2:'../victim.pid'},{3:'0'},{4:'0'},{5:'1'},{6:'1'},{7:'2'},{7:'NULL'}])expect(()=>check(entry)).toThrow();
 });
 it('starts project-specific dependencies, excluding services hosted elsewhere',()=>{
  const manager=new RuntimeManager(scratch());
  const project=manager.addProject({name:'Blog',domain:'blog.localhost',path:scratch(),template:'wordpress',phpVersion:'8.5',secure:false}).projects[0];
  expect(manager.servicesForProject(project.id)).toEqual(['mysql','php','apache']);
  manager.updateProjectProfile(project.id,{env:{DB_HOST:'db.example.org',CACHE_STORE:'redis',MAIL_MAILER:'smtp',MAIL_HOST:'127.0.0.1'}});
  expect(manager.servicesForProject(project.id)).toEqual(['php','apache','redis','mail']);
 });
 it('never labels a foreign listening process as healthy or controlled by this instance',async()=>{
  const listener=createServer(connection=>connection.end());
  listener.listen(0,'127.0.0.1');await once(listener,'listening');
  try{
   const runtime=new RuntimeManager(scratch(),{allowSimulation:false});
   const address=listener.address();if(!address||typeof address==='string')throw new Error('test listener missing');
   runtime.updateServicePort('apache',address.port);
   const state=await runtime.refreshServiceStates();
   expect(state.services.find(s=>s.id==='apache')).toMatchObject({health:'unreachable',status:'error'});
   expect((await runtime.inspectPort('apache')).status).toBe('occupied');
  }finally{listener.close()}
 },15000);
});

it.skipIf(!process.env.LOCALDECK_HEALTH_RUNTIME)('preserves active SQL clients and uses the real MySQL port after a configuration change',async()=>{
 const dir=path.resolve(process.env.LOCALDECK_HEALTH_RUNTIME!);
 if(!dir.startsWith(path.resolve('.validation')+path.sep))throw new Error('Only for disposable validation runtimes');
 const runtime=new RuntimeManager(dir,{allowSimulation:false});
 runtime.updateServicePort('mysql',24317);
 try{
  await runtime.toggleService('mysql');
  const stateFile=path.join(dir,'state.json'),state=JSON.parse(readFileSync(stateFile,'utf8'));
  state.services.find((s:{id:string})=>s.id==='mysql').port=24318;
  writeFileSync(stateFile,JSON.stringify(state));
  runtime.reloadPersistedState();
  const mysql=(await runtime.refreshServiceStates()).services.find(service=>service.id==='mysql');
  expect(mysql?.error).toContain('24317');expect(mysql?.error).toContain('24318');
  const cli=spawn(path.join(dir,'mysql/bin/mysql.exe'),['--no-defaults','--no-login-paths','--protocol=TCP','-h','127.0.0.1','-P','24317','-u','root','--batch','--unbuffered','--skip-column-names'],{windowsHide:true,env:{...process.env,MYSQL_PWD:runtime.getDatabasePassword()}});
  try{
   const ready=once(cli.stdout,'data');
   cli.stdin.write('SELECT 1;\n');await ready;
   await expect(runtime.shutdown()).rejects.toThrow('verbinding');
   expect(cli.exitCode).toBeNull();
  }finally{
   const ended=once(cli,'exit');cli.stdin.end();if(cli.exitCode===null)await ended;
  }
 }finally{await runtime.shutdown()}
},30000);
