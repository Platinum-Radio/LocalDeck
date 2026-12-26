import {describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {execFileSync,spawn} from 'node:child_process';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {databaseStudio} from './database-studio.js';
import type {RuntimeManager} from './runtime.js';
import {checkBuffer} from './workbench.js';

const packet=(...rows:unknown[][])=>['packet',...rows.map(row=>Buffer.from(JSON.stringify(row)).toString('hex'))].join('\n')+'\n';
function fixture(base:string){
 const snapshot=()=>({services:[{id:'mysql',status:'running',pid:77}],databases:[{id:'one',name:'testdb'},{id:'two',name:'second'}],settings:{privacyMode:false,dataDirectory:base}});
 const mysqlInput=vi.fn((sql:string)=>{
  if(sql.includes('ROW_COUNT()')||sql.includes('TRIGGERS'))return packet([1]);
  if(sql.includes('@@datadir'))return packet([path.join(base,'mysql-data'),'10000000-0000-0000-0000-000000000001']);
  if(sql.includes('information_schema.TABLES'))return packet(['posts','InnoDB',1]);
  if(sql.includes('information_schema.COLUMNS'))return packet(['id','int','NO','PRI','','int'],['title','text','YES','','','text']);
  return packet(['1','hello','a'.repeat(64)]);
 });
 const runtime={snapshot,mysqlInput,backupDatabase:vi.fn()};
 const act=(action:string,data:Record<string,unknown>={})=>databaseStudio(runtime as unknown as RuntimeManager,{action,databaseId:'one',table:'posts',...data}) as Promise<any>;
 return {act,runtime};
}
describe('Database Studio',()=>{
 it('round-trips displayed rows and rejects injected identifiers, missing confirmation and system schemas',async()=>{
  const {act,runtime}=fixture(path.resolve('.run-work'));
  expect((await act('grid')).rows[0].values).toEqual(['1','hello']);
  for(const params of [{table:'test;DROP TABLE posts'},{sort:'id DESC'},{offset:-1},{databaseId:'mysql'}])await expect(act('grid',params)).rejects.toThrow();
  for(const action of ['edit','duplicate'])await expect(act(action)).rejects.toThrow();
  await expect(act('duplicate',{target:'posts; DELETE',confirm:true})).rejects.toThrow();
  await expect(act('edit',{column:'id',key:'1',before:'1',after:'2',confirm:true})).rejects.toThrow();
  expect(runtime.backupDatabase).not.toHaveBeenCalled();
 });
 it('encodes values as data, guards the previous value, and backs up first',async()=>{
  const {act,runtime}=fixture(path.resolve('.run-work'));
  const after="';\n\\! echo NO";
  const grid=await act('grid');
  await act('edit',{column:'title',key:'1',before:'hello',after,confirm:true,digest:grid.rows[0].digest,revision:grid.revision});
  const update=runtime.mysqlInput.mock.calls.at(-1)![0];
  expect(update).not.toContain(after);expect(update).toContain(Buffer.from(after).toString('hex'));
  expect(update).toContain('LIMIT 1');expect(update).toContain('<=>');
  expect(runtime.backupDatabase.mock.invocationCallOrder[0]).toBeLessThan(runtime.mysqlInput.mock.invocationCallOrder.at(-1)!);
 });
 it('refuses writes on changed identity, stale schema or backup failure',async()=>{
  const {act,runtime}=fixture(path.resolve('.run-work'));
  const {revision}=await act('grid');
  const insert={revision,confirm:true,values:['1','hello']};
  await expect(act('insert',{...insert,revision:'old'})).rejects.toThrow();
  runtime.mysqlInput.mockReturnValueOnce(packet(['C:\\other\\mysql-data','10000000-0000-0000-0000-000000000001']));
  await expect(act('insert',insert)).rejects.toThrow(/instance/);
  expect(runtime.backupDatabase).not.toHaveBeenCalled();
  runtime.backupDatabase.mockImplementationOnce(()=>{throw Error('backup failed')});
  await expect(act('insert',insert)).rejects.toThrow(/backup failed/);
  expect(runtime.mysqlInput.mock.calls.some(([sql])=>sql.includes('INSERT INTO'))).toBe(false);
 });
 it('checks JSON drafts without touching the project',async()=>{
  expect((await checkBuffer('test.json','{}','','')).ok).toBe(true);
  expect((await checkBuffer('test.json','{"title":}','','')).ok).toBe(false);
 });
});

// Optional offline integration run against the bundled Windows tools. No TCP, normal data directory or account required.
const optional=process.env.LOCALDECK_STUDIO_TEST_RUNTIME;
it.skipIf(!optional)('renders PHP diagnostics and exercises a new isolated MySQL over shared memory',async()=>{
 const root=realpathSync.native('.run-work'),runtimePath=realpathSync.native(optional!);
 if(!runtimePath.startsWith(root+path.sep))throw Error('Use an isolated .run-work runtime');
 expect((await checkBuffer('index.php','<?php echo 1;',runtimePath,'8.5')).ok).toBe(true);
 expect((await checkBuffer('index.php','<?php echo ;',runtimePath,'8.5')).ok).toBe(false);
 const tmp=mkdtempSync(path.join(root,'db-studio-')),mysql=path.join(runtimePath,'mysql');
 const exe=(name:string)=>path.join(mysql,'bin',name+'.exe');
 const data=path.join(tmp,'mysql-data'),pipe='LocalDeckTest'+randomUUID().replaceAll('-','');
 const common=['--no-defaults','--basedir='+mysql,'--datadir='+data,'--skip-log-bin','--secure-file-priv=NULL','--log-error='+path.join(tmp,'server.log')];
 const options={cwd:tmp,windowsHide:true,timeout:18000};
 const client=['--no-defaults','--protocol=MEMORY','--shared-memory-base-name='+pipe,'-u','root','--connect-timeout=2'];
 const query=(input:string)=>execFileSync(exe('mysql'),[...client,'--batch'],{...options,input,encoding:'utf8',stdio:['pipe','pipe','pipe']});
 execFileSync(exe('mysqld'),[...common,'--initialize-insecure'],options);
 const server=spawn(exe('mysqld'),[...common,'--mysqlx=OFF','--skip-networking','--shared-memory','--shared-memory-base-name='+pipe],{cwd:tmp,windowsHide:true,stdio:'ignore'});
 try{
  for(let i=0;i<60;i++){
   await delay(120);
   try{query('SELECT 1;');break}catch{if(server.exitCode!==null)throw Error('Server did not start: '+tmp)}
  }
  query("CREATE DATABASE testdb; CREATE DATABASE second; USE testdb; CREATE TABLE users(id INT PRIMARY KEY); INSERT INTO users VALUES (1); CREATE TABLE posts(id INT PRIMARY KEY, title TEXT, author INT,FOREIGN KEY (author) REFERENCES users(id)); INSERT INTO posts VALUES (1,'hello',1);");
  const {act,runtime}=fixture(tmp);runtime.mysqlInput.mockImplementation(query);
  let latestDump='';
  runtime.backupDatabase.mockImplementation((id:string)=>{
   latestDump=execFileSync(exe('mysqldump'),[...client.filter(s=>!s.startsWith('--connect-timeout')),'--single-transaction',id==='one'?'testdb':'second'],{...options,encoding:'utf8'});
  });
  expect((await act('catalog')).links[0]).toMatchObject({from:'posts',to:'users'});
  expect((await act('grid',{query:'ell'})).rows[0].values).toEqual(['1','hello','1']);
  const after="world'\n\\;\t🧡";
  const grid=await act('grid');
  const update={column:'title',key:'1',before:'hello',confirm:true,digest:grid.rows[0].digest,revision:grid.revision};
  expect(grid.writable).toBe(true);
  await act('edit',{...update,after});
  await expect(act('edit',{...update,after:'stale'})).rejects.toThrow();
  expect((await act('grid')).rows[0].values[1]).toBe(after);
  expect((await act('compare',{otherId:'two'})).length).toBe(4);
  await act('duplicate',{target:'posts_copy',confirm:true});
  await expect(act('duplicate',{target:'posts_copy',confirm:true})).rejects.toThrow();
  expect((await act('grid',{table:'posts_copy'})).rows[0].values[1]).toBe(after);
  const sample={databaseId:'two',databaseName:'second',table:'localdeck_demo',confirm:true};
  await act('sample',sample);
  await expect(act('sample',sample)).rejects.toThrow();
  const demo=await act('grid',sample);
  await act('insert',{...sample,values:[null,"quote '; --",null],revision:demo.revision});
  const inserted=(await act('grid',sample)).rows[0];
  expect(inserted.values).toEqual(['1',"quote '; --",null]);
  const deletion={...sample,key:'1',confirmKey:'1',digest:inserted.digest,revision:demo.revision};
  await expect(act('delete',{...deletion,confirmKey:'2'})).rejects.toThrow();
  query("UPDATE second.localdeck_demo SET notes='changed';");
  await expect(act('delete',deletion)).rejects.toThrow(/changed/);
  const current=(await act('grid',sample)).rows[0];
  query('CREATE TRIGGER second.stop_changes BEFORE DELETE ON second.localdeck_demo FOR EACH ROW SET @dummy=1;');
  await expect(act('delete',{...deletion,digest:current.digest})).rejects.toThrow();
  query('DROP TRIGGER second.stop_changes; CREATE TABLE testdb.demo_child (parent_id INT UNSIGNED, FOREIGN KEY (parent_id) REFERENCES second.localdeck_demo(id) ON DELETE CASCADE);');
  expect((await act('grid',sample)).writable).toBe(false);
  await expect(act('delete',{...deletion,digest:current.digest})).rejects.toThrow();
  query('DROP TABLE testdb.demo_child;');
  await act('delete',{...deletion,digest:current.digest});
  expect(latestDump).toContain('changed');
  expect((await act('grid',sample)).rows.length).toBe(0);
 }finally{
  try{execFileSync(exe('mysqladmin'),[...client,'shutdown'],{...options,stdio:'ignore'})}catch{server.kill()}
  for(let i=0;i<60&&server.exitCode===null;i++)await delay(100);
  if(server.exitCode!==null&&path.dirname(realpathSync.native(tmp))===root&&/^db-studio-[a-zA-Z0-9]+$/.test(path.basename(tmp)))rmSync(tmp,{recursive:true,force:true});
 }
},50000);
