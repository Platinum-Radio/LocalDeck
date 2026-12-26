import {execFileSync,spawn} from 'node:child_process';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {it,vi,expect} from 'vitest';
import {RuntimeManager} from './runtime.js';
import {capture,install} from './capsules.js';
import {pack,unpack} from './capsule-format.js';
import {plainPath} from './removal-safety.js';

// Only an inactive build-test fixture in this project's .run-work may be copied.
// Neither production directories nor an existing listening service are test targets.
const fixture=process.env.LOCALDECK_CAPSULE_MYSQL_FIXTURE;
it.runIf(process.platform==='win32'&&!!fixture)('isolates a native MySQL copy, restores its encrypted capsule, and revokes both accounts',async()=>{
  if(!fixture||!/^test130-[a-f0-9]{8}$/.test(fixture))throw new Error('Expected the name of a stopped test fixture.');
  const work=realpathSync('.run-work');
  const source=plainPath(path.join(work,fixture,'runtime'));
  const root=mkdtempSync(path.join(work,'capsule-native-'));
  const data=path.join(root,'runtime'),sites=path.join(root,'websites'),site=path.join(sites,'example');
  mkdirSync(data);mkdirSync(site,{recursive:true});
  for(const entry of ['mysql','mysql-data','automation','secrets.json'])
    cpSync(plainPath(path.join(source,entry)),path.join(data,entry),{recursive:true,errorOnExist:true,force:false,filter:p=>Boolean(plainPath(p))});
  const port=23306,bin=path.join(data,'mysql','bin'),ini=path.join(data,'my.ini');
  writeFileSync(ini,'[mysqld]\nbasedir='+path.join(data,'mysql').replaceAll('\\','/')+'\ndatadir='+path.join(data,'mysql-data').replaceAll('\\','/')+'\nport='+port+'\nbind-address=127.0.0.1\nmysqlx=OFF\nskip-name-resolve\n[client]\nport='+port+'\n');
  writeFileSync(path.join(site,'index.php'),'<?php');
  writeFileSync(path.join(site,'.env'),'DB_USERNAME=source_user\nDB_PASSWORD=source_secret\nDB_DATABASE=capsulesample\n');
  writeFileSync(path.join(data,'state.json'),JSON.stringify({services:[{id:'mysql',port}],settings:{autoBackup:false},projects:[
    {name:'Example',id:'example',domain:'example.localhost',path:site,phpVersion:'8.5',createdAt:new Date().toISOString(),secure:true,profile:{databaseName:'capsulesample'}}
  ]}));
  vi.spyOn(RuntimeManager.prototype,'runDiagnostics').mockImplementation(async function(this:RuntimeManager){return this.snapshot()});
  const app=new RuntimeManager(data,{allowSimulation:false,folderMode:true,projectsDirectory:sites,webRootDirectory:sites});
  const snapshot=app.snapshot.bind(app);
  vi.spyOn(app,'snapshot').mockImplementation(()=>{
    const state=snapshot();state.phpVersions.forEach(v=>v.installed=true);
    Object.assign(state.services.find(s=>s.id==='mysql')!,{status:'running',health:'healthy'});return state;
  });
  const env={...process.env,MYSQL_PWD:app.getDatabasePassword()};
  const args=['--no-defaults','--protocol=TCP','-h','127.0.0.1','-P',String(port),'-u','root'];
  const sql=(q:string)=>execFileSync(path.join(bin,'mysql.exe'),[...args,'-N','-e',q],{env,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  const server=spawn(path.join(bin,'mysqld.exe'),['--defaults-file='+ini,'--mysqlx=OFF','--console'],{windowsHide:true,stdio:'ignore'});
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
    sql('CREATE DATABASE capsulesample; CREATE TABLE capsulesample.letters (id INT); INSERT INTO capsulesample.letters VALUES (25)');
    app.refreshDatabases();
    for(const mode of ['test','import'] as const){
      const payload=await capture(app,app.snapshot(),'example'),phrase='native fixture only 123';
      const copy=mode==='import'?await unpack(await pack(payload,phrase),phrase):payload;
      const result=await install(app,copy,'example-'+mode,mode);
      expect(result.database).toMatch(/^ldtest[a-f0-9]{14}$/);
      expect(sql('SELECT id FROM '+result.database+'.letters')).toBe('25');
      const envCopy=readFileSync(path.join(result.folder,'.env'),'utf8');
      expect(envCopy.includes('source_')).toBe(false);expect(envCopy.includes('DB_DATABASE='+result.database)).toBe(true);
      sql('UPDATE '+result.database+'.letters SET id=51');
      const user='ldu'+result.database!.slice('ldtest'.length);
      const accounts=()=>sql("SELECT COUNT(*) FROM mysql.user WHERE user='"+user+"'");
      expect(accounts()).toBe('1');
      app.removeProject(result.projectId,'example-'+mode);
      expect(accounts()).toBe('0');
      expect(sql('SELECT id FROM capsulesample.letters')).toBe('25');
    }
  }finally{
    vi.restoreAllMocks();
    if(active&&server.exitCode===null){
      const ended=once(server,'exit');
      execFileSync(path.join(bin,'mysqladmin.exe'),[...args,'shutdown'],{windowsHide:true,env,timeout:15000,stdio:'pipe'});
      await Promise.race([ended,delay(5000)]);
    }
    if(server.exitCode!==null&&path.dirname(root)===work&&/^capsule-native-[A-Za-z0-9]{6}$/.test(path.basename(root))&&realpathSync(root)===root)
      rmSync(root,{recursive:true,maxRetries:3});
    else if(server.exitCode===null)throw new Error('Check isolated server PID '+server.pid+' before cleanup');
  }
},60000);
