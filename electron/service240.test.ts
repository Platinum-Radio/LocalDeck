import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {createConnection} from 'node:net';
import {once} from 'node:events';
import path from 'node:path';
import {expect,it,vi} from 'vitest';
import {RuntimeManager} from './runtime.js';
import {cacheServiceProfile,idleTargets,previousService,restoreMissingProfile,stopResumedServices,writeServiceReceipt,type ServiceEndpoint} from './service240.js';
import {readWindowsListeners} from './service-monitor.js';
import {plainPath,treeIdentity} from './removal-safety.js';
import type {ServiceId,ServiceState} from './types.js';

function scratch(){
 const base=path.resolve('.validation');
 mkdirSync(base,{recursive:true});
 return mkdtempSync(path.join(plainPath(base),'recovery240-'));
}

it('matches only the exact verified process, parent, endpoint and PHP version',async()=>{
 const dir=scratch();
 try{
  const endpoint:ServiceEndpoint={id:'php',exe:path.join(dir,'php','php-cgi.exe'),version:'8.5',port:26751};
  const owner={pid:123,path:endpoint.exe,creationTicks:'639000000000000123',parentPid:121,
   parentPath:endpoint.exe,parentCreationTicks:'639000000000000120',address:'127.0.0.1'};
  writeServiceReceipt(dir,endpoint,120,owner);
  expect(previousService(dir,endpoint,owner)).toBeUndefined();
  writeServiceReceipt(dir,endpoint,121,owner);
  const receipt=previousService(dir,endpoint,owner)!;
  expect(receipt.rootPid).toBe(121);
  for(const changed of [{pid:9},{creationTicks:undefined},{parentCreationTicks:'639000000000000121'},
   {parentPid:122},{path:'C:\\other\\php-cgi.exe'},{address:'0.0.0.0'}]){
   expect(previousService(dir,endpoint,{...owner,...changed})).toBeUndefined();
  }
  for(const changed of [{port:26752},{version:'8.4'},{exe:'C:\\other\\php-cgi.exe'}])
   expect(previousService(dir,{...endpoint,...changed},owner)).toBeUndefined();
  await expect(stopResumedServices([receipt],new Map())).rejects.toThrow('aantoonbaar');
 }finally{rmSync(dir,{recursive:true})}
});

it('restores a missing verified loopback profile, never a changed file, port, credential or corrupted backup',()=>{
 const dir=scratch();
 try{
  const file=path.join(dir,'my.ini'),backup=file+'.last-good.json';
  const unix=dir.replaceAll('\\','/');
  const contents=['[mysqld]','basedir='+unix+'/mysql','datadir='+unix+'/mysql-data','port=3308','bind-address=127.0.0.1','[client]','port=3308','user=root'].join('\r\n');
  writeFileSync(file,contents+'\r\npassword=example');
  cacheServiceProfile(dir,'mysql');
  expect(()=>readFileSync(backup)).toThrow();
  writeFileSync(file,contents);
  cacheServiceProfile(dir,'mysql');
  writeFileSync(file,'edited');
  expect(restoreMissingProfile(dir,'mysql',3308)).toBe(false);
  expect(readFileSync(file,'utf8')).toBe('edited');
  rmSync(file);
  expect(restoreMissingProfile(dir,'mysql',3306)).toBe(false);
  expect(restoreMissingProfile(dir,'mysql',3308)).toBe(true);
  expect(readFileSync(file,'utf8')).toBe(contents);
  rmSync(file);
  writeFileSync(backup,'{}');
  expect(restoreMissingProfile(dir,'mysql',3308)).toBe(false);
 }finally{rmSync(dir,{recursive:true})}
});

it('protects data services, websites, pending actions and dependencies from idle shutdown',()=>{
 const services=(active:ServiceId[])=>['apache','mysql','mail','redis','php','phpmyadmin'].map(id=>({
  id,status:active.includes(id as ServiceId)?'running':'stopped',health:'healthy'
 })) as ServiceState[];
 expect(idleTargets(services(['mysql','redis','mail','apache','php']))).toEqual([]);
 expect(idleTargets(services(['php','phpmyadmin','apache']))).toEqual(['phpmyadmin']);
 expect(idleTargets(services(['php']))).toEqual(['php']);
 expect(idleTargets(services(['php']).map(service=>({...service,pending:'start'})))).toEqual([]);
});

// Only executable packages from a stopped, local validation fixture; no
// databases, certificates, original secrets, or web content are copied.
it.runIf(process.platform==='win32'&&process.env.LOCALDECK_RECOVERY_240==='1')(
 'resumes Apache, PHP, phpMyAdmin, Redis and mail, protects active sockets and stops the exact previous processes',async()=>{
 const fixture=plainPath(path.resolve('.validation','ld200-health-28d812b7'));
 const ports={php:26751,apache:26752,phpmyadmin:26753,redis:26754,mail:26755};
 const ids=Object.keys(ports) as (keyof typeof ports)[];
 const before=await readWindowsListeners();
 if([...before.entries()].some(([port,item])=>[...Object.values(ports),26756].includes(port)||item.path?.toLowerCase().startsWith(fixture.toLowerCase()+path.sep)))
  throw Error('Fixture is active or test ports are busy.');
 const root=scratch(),identity=treeIdentity(root);
 for(const name of ['apache','php','mailpit','redis']){
  cpSync(plainPath(path.join(fixture,name)),path.join(root,name),{recursive:true,errorOnExist:true,force:false,
   filter:file=>Boolean(plainPath(file))&&!/\.(?:rdb|aof|log|pid|pem|key|db)$/i.test(file)});
 }
 mkdirSync(path.join(root,'phpmyadmin'));
 writeFileSync(path.join(root,'phpmyadmin','index.php'),'<?php echo "test";');
 writeFileSync(path.join(root,'secrets.json'),JSON.stringify({mysqlRoot:randomUUID()}));
 writeFileSync(path.join(root,'apache','conf','localdeck-vhosts.conf'),'');
 writeFileSync(path.join(root,'state.json'),JSON.stringify({
  services:ids.map(id=>({id,port:ports[id]})),settings:{smtpPort:26756,defaultPhpVersion:'8.5',runtimeMode:'application',
    autoRestart:true,restoreServicesAfterCrash:true,resourceSaver:true,idleStopMinutes:15}
 }));
 const manager=()=>new RuntimeManager(root,{allowSimulation:false});
 const original=manager();
 vi.spyOn(original as any,'scheduleRestart').mockImplementation(()=>{});
 let active=original;
 try{
  original.beginSession();
  for(const id of ids)await original.toggleService(id);
  expect(readFileSync(path.join(root,'apache','conf','httpd-localdeck.conf.last-good.json'),'utf8')).toContain('digest');
  const pidFile=path.join(root,'apache','logs','httpd.pid');
  expect(existsSync(pidFile)).toBe(true);
  await original.toggleService('apache');
  expect(existsSync(pidFile)).toBe(false);
  expect(readFileSync(path.join(root,'apache-error.log'),'utf8')).toContain('AH00422');
  await original.toggleService('apache');
  expect(readFileSync(path.join(root,'apache-error.log'),'utf8')).not.toContain('AH00098');
  const previous=await readWindowsListeners();
  const resumed=manager();
  resumed.beginSession();
  const result=await resumed.recoverFromCrash();
  expect(result.crashRecovery.detail).not.toContain('bezet');
  for(const id of ids){
   expect(result.services.find(s=>s.id===id)).toMatchObject({status:'running',health:'healthy',pid:previous.get(ports[id])?.pid});
   expect((await resumed.inspectPort(id)).status).toBe('localdeck');
  }
  active=resumed;
  const client=createConnection({host:'127.0.0.1',port:ports.phpmyadmin});
  try{
   await once(client,'connect');
   (resumed as any).workspaceTouchedAt=0;
   await resumed.applyResourcePolicy();
   expect(resumed.snapshot().services.find(s=>s.id==='phpmyadmin')?.status).toBe('running');
  }finally{client.destroy()}
  (resumed as any).workspaceTouchedAt=0;
  await resumed.applyResourcePolicy();
  expect(resumed.snapshot().services.find(s=>s.id==='phpmyadmin')?.status).toBe('stopped');
  expect(JSON.parse(readFileSync(path.join(root,'state.json'),'utf8')).serviceIntent.phpmyadmin).toBe(true);
  expect(resumed.snapshot().services.find(s=>s.id==='apache')?.status).toBe('running');
 }finally{
  try{await active.shutdown()}finally{
   vi.restoreAllMocks();
   if(active!==original)await original.shutdown();
  }
  const after=await readWindowsListeners();
  if([...after.values()].some(entry=>entry.path?.toLowerCase().startsWith(root.toLowerCase()+path.sep)))throw Error('Still running: '+root);
  if(active!==original){
   expect(existsSync(path.join(root,'apache','logs','httpd.pid'))).toBe(false);
   expect(readFileSync(path.join(root,'apache-error.log'),'utf8').match(/AH00422/g)).toHaveLength(2);
  }
  if(path.dirname(root)!==path.resolve('.validation')||realpathSync(root)!==root||JSON.stringify(treeIdentity(root))!==JSON.stringify(identity))
   throw Error('Unexpected temporary folder.');
  rmSync(root,{recursive:true,maxRetries:3});
 }
},120000);
