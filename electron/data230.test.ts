import {execFileSync,spawn} from 'node:child_process';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {it,vi,expect} from 'vitest';
import {RuntimeManager} from './runtime.js';
import {differences,move230,runData230} from './data230-core.js';
import {plainPath} from './removal-safety.js';

const codec={name:'test-codec' as const,available:()=>true,encrypt:(s:string)=>s,decrypt:(s:string)=>s};
it('summarizes changed, missing and extra rows with string keys and no sensitive payload',()=>{
 expect(differences([['1','a'],['2','b'],['3','c']],[['1','a'],['2','bb'],['18446744073709551615','d']])).toEqual([
  {id:'2',kind:'changed'},{id:'18446744073709551615',kind:'missing'},{id:'3',kind:'extra'}
 ]);
});
it('refuses private mode and system schemas before accessing storage',async()=>{
 const app=(privacyMode:boolean)=>({snapshot:()=>({databases:[{id:'db',name:'mysql'}],settings:{privacyMode},services:[{id:'mysql',pid:42,status:'running',health:'healthy'}]})}) as unknown as RuntimeManager;
 await expect(runData230(app(true),{databaseId:'db'},codec)).rejects.toThrow(/privacy/);
 await expect(runData230(app(false),{databaseId:'db'},codec)).rejects.toThrow(/application database/);
});

// Only an inactive build-test fixture in this project's .run-work may be copied.
// Neither production directories nor an existing listening service are test targets.
const fixture=process.env.LOCALDECK_TIME_MYSQL_FIXTURE;
it.runIf(process.platform==='win32'&&!!fixture)('performs encrypted backup rehearsal, targeted restore, rollback and identity checks in isolated MySQL',async()=>{
  if(!fixture||!/^test130-[a-f0-9]{8}$/.test(fixture))throw new Error('Expected the name of a stopped test fixture.');
  const work=realpathSync('.run-work');
  const source=plainPath(path.join(work,fixture,'runtime'));
  const root=mkdtempSync(path.join(work,'ld230-native-'));
  const data=path.join(root,'runtime'),sites=path.join(root,'websites'),site=path.join(sites,'example');
  mkdirSync(data);mkdirSync(site,{recursive:true});
  for(const entry of ['mysql','mysql-data','automation','secrets.json'])
    cpSync(plainPath(path.join(source,entry)),path.join(data,entry),{recursive:true,errorOnExist:true,force:false,filter:p=>Boolean(plainPath(p))});
  const port=26327,bin=path.join(data,'mysql','bin'),ini=path.join(data,'my.ini');
  writeFileSync(ini,'[mysqld]\nbasedir='+path.join(data,'mysql').replaceAll('\\','/')+'\ndatadir='+path.join(data,'mysql-data').replaceAll('\\','/')+'\nport='+port+'\nbind-address=127.0.0.1\nmysqlx=OFF\nskip-name-resolve\n[client]\nport='+port+'\n');
  writeFileSync(path.join(site,'index.html'),'<!doctype html><title>Test</title>');
  writeFileSync(path.join(data,'state.json'),JSON.stringify({services:[{id:'mysql',port}],settings:{autoBackup:false},projects:[
    {name:'Example',id:'example',domain:'example.localhost',path:site,phpVersion:'8.5',createdAt:new Date().toISOString(),secure:true,profile:{databaseName:'ld230',databaseEngine:'mysql'}}
  ]}));
  vi.spyOn(RuntimeManager.prototype,'runDiagnostics').mockImplementation(async function(this:RuntimeManager){return this.snapshot()});
  const app=new RuntimeManager(data,{allowSimulation:false,folderMode:true,projectsDirectory:sites,webRootDirectory:sites});
  let pid=0;
  const snapshot=app.snapshot.bind(app);
  vi.spyOn(app,'snapshot').mockImplementation(()=>{
    const state=snapshot();state.phpVersions.forEach(v=>v.installed=true);
    Object.assign(state.services.find(s=>s.id==='mysql')!,{status:'running',health:'healthy',pid});return state;
  });
  const env={...process.env,MYSQL_PWD:app.getDatabasePassword()};
  const args=['--no-defaults','--protocol=TCP','-h','127.0.0.1','-P',String(port),'-u','root'];
  const sql=(q:string)=>execFileSync(path.join(bin,'mysql.exe'),[...args,'-N','-e',q],{env,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  const server=spawn(path.join(bin,'mysqld.exe'),['--defaults-file='+ini,'--mysqlx=OFF','--console'],{windowsHide:true,stdio:'ignore'});
  pid=server.pid!;
  let active=false;
  try{
    for(let i=0;i<80&&server.exitCode===null;i++){
      await delay(250);
      try{
        const address=sql('SELECT @@port, REPLACE(@@datadir,CHAR(92),CHAR(47))');
        if(address.toLowerCase()===String(port)+'\t'+path.join(data,'mysql-data').replaceAll('\\','/').toLowerCase()+'/'){active=true;break}
      }catch{ /* starting */ }
    }
    expect(active).toBe(true);
    sql("CREATE DATABASE ld230; CREATE TABLE ld230.letters (id BIGINT UNSIGNED PRIMARY KEY, label VARCHAR(100) UNIQUE, stamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP); INSERT INTO ld230.letters(id,label) VALUES (25,'A'),(40,NULL),(18446744073709551615,'Z')");
    const databaseId=app.refreshDatabases().databases.find(d=>d.name==='ld230')!.id;
    const request={projectId:'example',confirm:true,password:'native fixture only 123'};
    await expect(move230(app,request,path.join(site,'example.localdeck'))).rejects.toThrow(/workspace/);
    const transferred=await move230(app,request,path.join(root,'example.localdeck'));
    expect(transferred.tables).toBe(1);
    expect(transferred.sha256).toMatch(/^[a-f0-9]{64}$/);
    const execute=(action:string,data:Record<string,unknown>={})=>runData230(app,{action,databaseId,...data},codec) as Promise<any>;
    const point=(await execute('save')).id;
    expect((await execute('list')).points).toHaveLength(1);
    expect((await execute('verify',{point})).tables).toEqual(['letters']);
    await expect(execute('verify',{point:'../other.lddb'})).rejects.toThrow();
    sql("UPDATE ld230.letters SET label='B' WHERE id=25; DELETE FROM ld230.letters WHERE id=40; INSERT INTO ld230.letters(id,label) VALUES (60,'Q')");
    const table='letters',diff=await execute('compare',{point,table});
    expect(diff.changes).toEqual([{id:'25',kind:'changed'},{id:'40',kind:'missing'},{id:'60',kind:'extra'}]);
    const plan={point,table,revision:diff.revision,key:'25',confirm:true};
    await expect(execute('restore',{...plan,confirm:false})).rejects.toThrow();
    await expect(execute('restore',{...plan,key:'60'})).rejects.toThrow();
    expect((await execute('restore',plan)).count).toBe(1);
    expect(sql('SELECT label FROM ld230.letters WHERE id=25')).toBe('A');
    await expect(execute('restore',{...plan,key:null})).rejects.toThrow();
    const again=await execute('compare',{point,table});
    const result=await execute('restore',{...plan,key:null,revision:again.revision});
    expect(result.points).toHaveLength(3);
    expect(sql("SELECT GROUP_CONCAT(IFNULL(label,'NULL') ORDER BY id) FROM ld230.letters")).toBe('A,NULL,Q,Z');
    // The UPDATE succeeds but the subsequent INSERT conflicts with an unrelated new row.
    // Both changes must roll back, and the unrelated row must not be deleted to fix the conflict.
    sql("UPDATE ld230.letters SET label='B' WHERE id=25; DELETE FROM ld230.letters WHERE id=18446744073709551615; INSERT INTO ld230.letters(id,label) VALUES (61,'Z')");
    const conflicting=await execute('compare',{point,table});
    await expect(execute('restore',{...plan,key:null,revision:conflicting.revision})).rejects.toThrow(/Restore unconfirmed/);
    expect(sql("SELECT GROUP_CONCAT(IFNULL(label,'NULL') ORDER BY id) FROM ld230.letters")).toBe('B,NULL,Q,Z');
    expect(sql("SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name REGEXP '^ldtest[a-f0-9]{14}$'")).toBe('0');
    expect(sql("SELECT COUNT(*) FROM mysql.user WHERE user REGEXP '^ldu[a-f0-9]{14}$'")).toBe('0');
    const file=path.join(data,'time-machine','db-230',point);
    const bytes=readFileSync(file);bytes[bytes.length-1]^=1;writeFileSync(file,bytes);
    await expect(execute('verify',{point})).rejects.toThrow();
  }finally{
    vi.restoreAllMocks();
    if(active&&server.exitCode===null){
      const ended=once(server,'exit');
      execFileSync(path.join(bin,'mysqladmin.exe'),[...args,'shutdown'],{windowsHide:true,env,timeout:15000,stdio:'pipe'});
      await Promise.race([ended,delay(5000)]);
    }
    if(server.exitCode!==null&&path.dirname(root)===work&&/^ld230-native-[A-Za-z0-9]{6}$/.test(path.basename(root))&&realpathSync(root)===root)
      rmSync(root,{recursive:true,maxRetries:3});
    else if(server.exitCode===null)throw new Error('Check isolated server PID '+server.pid+' before cleanup');
  }
},150000);
