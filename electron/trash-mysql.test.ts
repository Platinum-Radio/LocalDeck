import {execFileSync,spawn,type ChildProcess} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {expect,it,vi} from 'vitest';
import {plainPath} from './removal-safety.js';
import {RuntimeManager} from './runtime.js';
import {trash} from './trash.js';
import {approvedRemovalName} from './website-monitor.js';

// Opt-in integration test. Only MySQL binaries are copied, never a data
// directory, configuration or password. No existing server is a test target.
const fixture=process.env.LOCALDECK_TRASH_SQL_TEST;
it.runIf(process.platform==='win32'&&!!fixture)('restores a native website with its MySQL identity after a runtime restart',async()=>{
 if(!fixture||!/^test130-[a-f0-9]{8}$/.test(fixture))throw Error('Use an isolated test130 fixture.');
 const work=realpathSync('.run-work');
 const source=plainPath(path.join(work,fixture,'runtime','mysql'));
 const port=23316,probe=createServer();
 probe.listen(port,'127.0.0.1');
 await once(probe,'listening');
 await new Promise<void>((resolve,reject)=>probe.close(e=>e?reject(e):resolve()));
 const base=mkdtempSync(path.join(work,'trash-native-'));
 const data=path.join(base,'runtime'),sites=path.join(base,'websites'),shop=path.join(sites,'sample');
 const mysql=path.join(data,'mysql'),dbDir=path.join(data,'mysql-data'),ini=path.join(data,'my.ini');
 const exe=(tool:string)=>path.join(mysql,'bin',tool+'.exe');
 const password=randomUUID(),env={...process.env,MYSQL_PWD:password};
 const client=['--no-defaults','--protocol=TCP','-h','127.0.0.1','-P',String(port),'-u','root','--connect-timeout=2'];
 const opts={windowsHide:true,cwd:base,timeout:15000};
 const sql=(input:string)=>execFileSync(exe('mysql'),[...client,'-N','--batch'],{...opts,env,input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
 const owner=()=>sql('SELECT @@port, REPLACE(@@datadir,CHAR(92),CHAR(47))').toLowerCase()===String(port)+'\t'+dbDir.replaceAll('\\','/').toLowerCase()+'/';
 let server:ChildProcess|undefined,active=false;
 try{
  mkdirSync(data);mkdirSync(shop,{recursive:true});
  cpSync(source,mysql,{recursive:true,errorOnExist:true,force:false,filter:p=>Boolean(plainPath(p))});
  const init=path.join(base,'first-start.sql');
  writeFileSync(init,"ALTER USER 'root'@'localhost' IDENTIFIED BY '"+password+"';\n");
  writeFileSync(path.join(data,'secrets.json'),JSON.stringify({mysqlRoot:password}));
  writeFileSync(ini,'[mysqld]\nbasedir='+mysql.replaceAll('\\','/')+'\ndatadir='+dbDir.replaceAll('\\','/')+'\nport='+port+'\nbind-address=127.0.0.1\nmysqlx=OFF\nskip-log-bin\nsecure-file-priv=NULL\n[client]\nport='+port+'\n');
  const defaults='--defaults-file='+ini;
  execFileSync(exe('mysqld'),[defaults,'--initialize-insecure'],{...opts,timeout:30000,stdio:'pipe'});
  server=spawn(exe('mysqld'),[defaults,'--init-file='+init,'--console'],{windowsHide:true,cwd:base,stdio:'ignore'});
  for(let i=0;i<80&&server.exitCode===null;i++){
   await delay(180);
   try{if(owner()){active=true;break}}catch{/* Still starting */}
  }
  expect(active).toBe(true);
  writeFileSync(path.join(shop,'index.php'),'<?php echo 123;');
  writeFileSync(path.join(data,'state.json'),JSON.stringify({services:[{id:'mysql',port}],settings:{autoBackup:false},projects:[
   {id:'sample',name:'Sample',path:shop,domain:'sample.localhost',phpVersion:'8.5',createdAt:new Date().toISOString(),secure:true,profile:{databaseName:'trashsample',databaseEngine:'mysql',isolated:false}}
  ]}));
  vi.spyOn(RuntimeManager.prototype,'runDiagnostics').mockImplementation(async function(this:RuntimeManager){return this.snapshot()});
  const open=()=>new RuntimeManager(data,{allowSimulation:false,folderMode:true,projectsDirectory:sites,webRootDirectory:sites});
  const app=open();
  expect(app.snapshot().services.find(s=>s.id==='mysql')?.port).toBe(port);
  expect(app.snapshot().settings.simulationMode).toBe(false);
  sql('CREATE DATABASE trashsample;CREATE TABLE trashsample.letters(id INT PRIMARY KEY);INSERT INTO trashsample.letters VALUES (123);');
  const schema=app.refreshDatabases().databases.find(d=>d.name==='trashsample')!;
  const before=app.projectRemovalPreview('sample');
  expect(before.databases).toEqual(['trashsample']);
  const move={action:'move',id:'sample',signature:before.signature};
  await expect(trash(app,{...move,signature:'stale'})).rejects.toThrow();
  expect(app.projectRemovalPreview('sample').signature).toBe(before.signature);
  const {id}=await trash(app,move) as {id:string};
  expect(existsSync(shop)).toBe(false);
  expect(sql('SELECT id FROM trashsample.letters')).toBe('123');
  const archived=await trash(app,{action:'list'}) as any;
  expect(archived.items[0].database).toBe('trashsample');
  const dump=readFileSync(path.join(archived.items[0].dir,'database.sql'),'utf8');
  expect(dump).toContain('(123)');
  sql('INSERT INTO trashsample.letters VALUES (456);');
  const restart=open();
  expect(restart.refreshDatabases().databases.find(d=>d.name==='trashsample')?.id).toBe(schema.id);
  const afterRestart=await trash(restart,{action:'list'}) as any;
  expect(afterRestart.items[0].signature).toBe(archived.items[0].signature);
  await trash(restart,{action:'restore',id});
  expect(readFileSync(path.join(shop,'index.php'),'utf8')).toBe('<?php echo 123;');
  expect(sql('SELECT id FROM trashsample.letters ORDER BY id').split(/\r?\n/)).toEqual(['123','456']);
  const checked=open(),after=checked.projectRemovalPreview('sample');
  expect(after.databases).toEqual(before.databases);
  expect(checked.refreshDatabases().databases.find(d=>d.name==='trashsample')?.id).toBe(schema.id);
  expect(readFileSync(checked.snapshot().backups.find(b=>b.database==='trashsample')!.file,'utf8')).toBe(dump);
  // Moving the SQL copy to Backups changes the removal scope; old approval must not apply.
  expect(after.signature).not.toBe(before.signature);
  await expect(trash(checked,move)).rejects.toThrow();
  await expect(trash(checked,{action:'purge',ids:[id],confirmation:'DELETE',signatures:{[id]:archived.items[0].signature}})).rejects.toThrow();
  expect(existsSync(shop)).toBe(true);
  expect(sql('SELECT COUNT(*) FROM trashsample.letters')).toBe('2');
  // Only the isolated fixture: confirm permanent removal after a bin restore.
  expect(owner()).toBe(true);
  sql('CREATE DATABASE trashsample_other;');
  checked.refreshDatabases();
  checked.updateSettings({autoBackup:true});
  const approved={...checked.projectRemovalPreview('sample'),projectIds:['sample'],present:['trashsample'],missing:false};
  checked.removeProject('sample',approvedRemovalName(approved,'sample',approved.signature,true),approved.signature);
  expect(existsSync(shop)).toBe(false);
  expect(sql("SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME LIKE 'trashsample%'")).toBe('trashsample_other');
  expect(checked.snapshot().backups.some(item=>item.database==='trashsample')).toBe(false);
 }finally{
  vi.restoreAllMocks();
  if(server&&server.exitCode===null){
   const ended=once(server,'exit');
   try{
    if(!active||!owner())throw Error('MySQL identity changed.');
    execFileSync(exe('mysqladmin'),[...client,'shutdown'],{...opts,env,stdio:'pipe'});
   }catch{server.kill()}
   await Promise.race([ended,delay(5000)]);
  }
  if(server?.exitCode===null)throw Error('Check isolated server PID '+server.pid);
  if(path.dirname(base)===work&&/^trash-native-[A-Za-z0-9]{6}$/.test(path.basename(base))&&realpathSync(base)===base)
   rmSync(base,{recursive:true,maxRetries:3});
 }
},90000);
