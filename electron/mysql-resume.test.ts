import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {cpSync,mkdirSync,mkdtempSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import path from 'node:path';
import {expect,it,vi} from 'vitest';
import {readMysqlSession} from './mysql-session.js';
import {plainPath,treeIdentity} from './removal-safety.js';
import {RuntimeManager} from './runtime.js';
import {readWindowsListeners} from './service-monitor.js';

const fixture=process.env.LOCALDECK_RESUME_MYSQL_FIXTURE;
const port=26741;
const serverPath=(dir:string)=>path.join(dir,'mysql','bin','mysqld.exe').toLowerCase();

async function assertStopped(dir:string){
 const owners=await readWindowsListeners();
 if([...owners.values()].some(entry=>entry.path?.toLowerCase()===serverPath(dir))||
    readdirSync(plainPath(path.join(dir,'mysql-data'))).some(file=>/\.pid$/i.test(file)))
   throw Error('MySQL may still be running in '+dir);
 if(owners.has(port))throw Error('Test port '+port+' is occupied');
 const probe=createServer();
 probe.listen({host:'127.0.0.1',port,exclusive:true});
 await once(probe,'listening');
 await new Promise<void>((resolve,reject)=>probe.close(error=>error?reject(error):resolve()));
}

// Only a stopped, known test fixture may be copied. Never run its server in place.
it.runIf(process.platform==='win32'&&!!fixture)('reconnects to the same MySQL after a lost app session, protects clients and restarts cleanly',async()=>{
 if(fixture!=='test130-048f8a42')throw Error('Expected LOCALDECK_RESUME_MYSQL_FIXTURE=test130-048f8a42');
 const source=plainPath(path.resolve('.run-work',fixture,'runtime'));
 await assertStopped(source);
 const validation=plainPath(path.resolve('.validation'));
 mkdirSync(validation,{recursive:true});
 const root=mkdtempSync(path.join(validation,'mysql-resume-'));
 const identity=treeIdentity(root);
 const data=path.join(root,'runtime');
 mkdirSync(data);
 for(const entry of ['mysql','mysql-data','automation','secrets.json'])
  cpSync(plainPath(path.join(source,entry)),path.join(data,entry),{recursive:true,errorOnExist:true,force:false,filter:p=>Boolean(plainPath(p))});
 await assertStopped(source);
 const unix=(name:string)=>path.join(data,name).replaceAll('\\','/');
 writeFileSync(path.join(data,'my.ini'),[
  '[mysqld]','basedir='+unix('mysql'),'datadir='+unix('mysql-data'),'bind-address=127.0.0.1',
  'port='+port,'mysqlx=OFF','skip-name-resolve','[client]','port='+port,''
 ].join('\n'));
 writeFileSync(path.join(data,'state.json'),JSON.stringify({
  services:[{id:'mysql',port}],serviceIntent:{mysql:true},
  settings:{runtimeMode:'application',autoBackup:false,autoRestart:true,restoreServicesAfterCrash:true,resumeLastServices:true}
 }));
 const manager=()=>new RuntimeManager(data,{allowSimulation:false});
 const mysql=(app:RuntimeManager)=>app.snapshot().services.find(s=>s.id==='mysql')!;
 const assertListener=async(pid:number)=>{
  const listener=(await readWindowsListeners()).get(port);
  expect(listener).toMatchObject({pid,address:'127.0.0.1'});
  expect(listener?.path?.toLowerCase()).toBe(serverPath(data));
 };
 // The lost manager no longer has a watchdog. Leave ownership, probes and SQL real.
 const original=manager();
 vi.spyOn(original as any,'scheduleRestart').mockImplementation(()=>{});
 let active=original;
 try{
  original.beginSession();
  await original.toggleService('mysql');
  await original.syncDatabases();
  const pid=mysql(original).pid!;
  expect(pid).toBeGreaterThan(0);
  await assertListener(pid);
  const receipt=readMysqlSession(data);
  expect(receipt).toMatchObject({pid,port});
  const resumed=manager();
  expect(resumed.beginSession().crashRecovery.uncleanShutdownDetected).toBe(true);
  expect((await resumed.recoverFromCrash()).crashRecovery.status).toBe('recovered');
  await resumed.resumeWorkspace();
  await resumed.refreshServiceStates();
  expect(mysql(resumed)).toMatchObject({status:'running',health:'healthy',port,pid});
  expect(mysql(resumed).error).toBeUndefined();
  expect((await resumed.inspectPort('mysql')).status).toBe('localdeck');
  await assertListener(pid);
  expect(readMysqlSession(data)).toEqual(receipt);
  active=resumed;
  await resumed.syncDatabases();
  // An external client creates a schema and stays connected during the first stop.
  const client=spawn(path.join(data,'mysql','bin','mysql.exe'),[
   '--no-defaults','--no-login-paths','--protocol=TCP','-h','127.0.0.1','-P',String(port),
   '-u','root','--batch','--unbuffered','--skip-column-names','--skip-reconnect'
  ],{windowsHide:true,env:{...process.env,MYSQL_PWD:resumed.getDatabasePassword()}});
  const ended=once(client,'close');
  try{
   const ready=once(client.stdout,'data');
   client.stdin.write('CREATE DATABASE ld_resume_probe; SELECT 1;\n');
   await Promise.race([ready,ended.then(()=>{throw Error('MySQL test client exited early')})]);
   const synced=await resumed.syncDatabases();
   expect(synced.databaseSync?.failed).toBe(false);
   expect(synced.databases.some(db=>db.name==='ld_resume_probe')).toBe(true);
   await expect(resumed.toggleAll(false)).rejects.toThrow(/verbinding/i);
   expect(client.exitCode).toBeNull();
   await assertListener(pid);
  }finally{
   client.stdin.end();
   await ended;
  }
  await resumed.toggleAll(false);
  expect(mysql(resumed).status).toBe('stopped');
  await assertStopped(data);
  await resumed.toggleService('mysql');
  expect(mysql(resumed)).toMatchObject({status:'running',health:'healthy',port});
  await assertListener(mysql(resumed).pid!);
  expect(readMysqlSession(data)?.creationTicks).not.toBe(receipt!.creationTicks);
  expect((await resumed.syncDatabases()).databases.some(db=>db.name==='ld_resume_probe')).toBe(true);
 }finally{
  // No forced shutdown. Keep the fixture for inspection if any shutdown or path check fails.
  try{
   await active.shutdown();
   await assertStopped(data);
   if(path.dirname(root)!==validation||!/^mysql-resume-[a-zA-Z0-9]{6}$/.test(path.basename(root))||
      realpathSync(root)!==root||JSON.stringify(treeIdentity(root))!==JSON.stringify(identity))
     throw Error('Unexpected temporary directory: '+root);
   rmSync(root,{recursive:true,maxRetries:3});
  }finally{vi.restoreAllMocks()}
 }
},150000);
