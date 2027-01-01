import {execFileSync,spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {it,vi,expect} from 'vitest';
import {RuntimeManager} from './runtime.js';
import {inspectRenameDb,moveRenameDb} from './rename-db.js';
import {plainPath} from './removal-safety.js';


it('refuses ambiguous, system and shared names without ever contacting a database',async()=>{
 const fake={snapshot:()=>({projects:['a','b'].map(id=>({id,profile:{databaseName:'letters'}})),branchEnvironments:[]})} as unknown as RuntimeManager;
 for(const db of ['mysql','sys','performance_schema','information_schema','ldtest0123456789abcd','letters','LETTERS','bad/name','evil;db','newdb\n'])await expect(inspectRenameDb(fake,'letters',db)).rejects.toThrow(/verschillende/);
 await expect(inspectRenameDb(fake,'letters','other')).rejects.toThrow(/gedeeld/);
});

// Only an inactive build-test fixture in this project's .run-work may be copied.
// Neither production directories nor an existing listening service are test targets.
const fixture=process.env.LOCALDECK_RENAME_MYSQL_FIXTURE;
it.runIf(process.platform==='win32'&&!!fixture)('renames in isolated MySQL, keeping data, FK references, account names, privileges and rollback',async()=>{
  if(!fixture||!/^test130-[a-f0-9]{8}$/.test(fixture))throw new Error('Expected the name of a stopped test fixture.');
  const work=realpathSync('.run-work');
  const source=plainPath(path.join(work,fixture,'runtime'));
  const root=mkdtempSync(path.join(work,'ld230-rename-'));
  const data=path.join(root,'runtime'),sites=path.join(root,'websites'),site=path.join(sites,'example');
  mkdirSync(data);mkdirSync(site,{recursive:true});
  for(const entry of ['mysql','mysql-data','automation','secrets.json'])
    cpSync(plainPath(path.join(source,entry)),path.join(data,entry),{recursive:true,errorOnExist:true,force:false,filter:p=>Boolean(plainPath(p))});
  const port=26733,bin=path.join(data,'mysql','bin'),ini=path.join(data,'my.ini');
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

    const from='ld230',to='new_data';
    sql("CREATE DATABASE ld230 CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; CREATE TABLE ld230.letters (id BIGINT UNSIGNED PRIMARY KEY, label VARCHAR(100) UNIQUE) ENGINE=InnoDB; INSERT INTO ld230.letters(id,label) VALUES (25,'A'),(40,NULL),(18446744073709551615,'Z'); CREATE TABLE ld230.replies (id INT PRIMARY KEY, parent BIGINT UNSIGNED REFERENCES letters(id), FOREIGN KEY(parent) REFERENCES ld230.letters(id)) ENGINE=InnoDB; INSERT INTO ld230.replies VALUES (1,25);");
    const id=app.refreshDatabases().databases.find(d=>d.name===from)!.id;
    const pass=randomBytes(24).toString('hex')+'aA1!';
    app.createDatabaseUser(id,'ld_testapp',pass);
    const userCount=(db:string)=>execFileSync(path.join(bin,'mysql.exe'),[...args.slice(0,-1),'ld_testapp','-N','-e',"SELECT COUNT(*) FROM "+db+".letters"],{env:{...env,MYSQL_PWD:pass},windowsHide:true,encoding:'utf8',stdio:'pipe'}).trim();
    const backup=mkdtempSync(path.join(data,'backup-'));
    const check=()=>inspectRenameDb(app,from,to);
    expect(await check()).toEqual({tables:2,accounts:1});
    await expect(moveRenameDb(app,from,to,site)).rejects.toThrow(/privémap/);
    sql("CREATE DATABASE new_data");
    await expect(check()).rejects.toThrow(/doeldatabase/);
    sql("DROP DATABASE new_data; CREATE VIEW ld230.testview AS SELECT * FROM ld230.letters");
    await expect(check()).rejects.toThrow(/Views/);
    sql("DROP VIEW ld230.testview");
    const undo=await moveRenameDb(app,from,to,backup);
    expect(readFileSync(path.join(backup,'database-ld230.sql'),'utf8')).toContain('INSERT INTO');
    expect(userCount(to)).toBe('3');
    expect(sql("SELECT COUNT(*) FROM information_schema.key_column_usage WHERE table_schema='new_data' AND referenced_table_schema='new_data'")).toBe('1');
    sql('CREATE TABLE ld230.extra(id INT PRIMARY KEY); INSERT INTO ld230.extra VALUES(4)');
    await expect(undo.finish()).rejects.toThrow(/gewijzigd/);
    expect(sql('SELECT id FROM ld230.extra')).toBe('4');
    sql('DROP TABLE ld230.extra');
    await undo.rollback();
    await expect(moveRenameDb(app,from,to,backup)).rejects.toThrow();
    expect(userCount(from)).toBe('3');
    expect(await check()).toEqual({tables:2,accounts:1});
    const committed=await moveRenameDb(app,from,to,mkdtempSync(path.join(data,'backup-')));
    await committed.finish();
    expect(sql("SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name='ld230'")).toBe('0');
    expect(sql("SELECT COUNT(*) FROM mysql.db WHERE user='ld_testapp' AND db='ld230'")).toBe('0');
    expect(sql("SELECT GROUP_CONCAT(IFNULL(label,'NULL') ORDER BY id) FROM new_data.letters")).toBe('A,NULL,Z');
    expect(userCount(to)).toBe('3');
    sql('CREATE DATABASE newxdata; CREATE TABLE newxdata.letters(id INT PRIMARY KEY)');
    expect(()=>userCount('newxdata')).toThrow();
    sql('CREATE DATABASE ld230');
    const empty=await moveRenameDb(app,from,'new_empty',mkdtempSync(path.join(data,'backup-')));
    await empty.finish();
    expect(sql("SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name='new_empty'")).toBe('1');
    const archive=readFileSync(path.join(backup,'database-ld230.sql'));
    execFileSync(path.join(bin,'mysql.exe'),[...args,'--binary-mode'],{env,input:archive,windowsHide:true,stdio:'pipe'});
    expect(userCount(from)).toBe('3');
    expect(sql("SELECT MAX(id) FROM ld230.letters")).toBe('18446744073709551615');
  }finally{
    vi.restoreAllMocks();
    if(active&&server.exitCode===null){
      const ended=once(server,'exit');
      execFileSync(path.join(bin,'mysqladmin.exe'),[...args,'shutdown'],{windowsHide:true,env,timeout:15000,stdio:'pipe'});
      await Promise.race([ended,delay(5000)]);
    }
    if(server.exitCode!==null&&path.dirname(root)===work&&/^ld230-rename-[A-Za-z0-9]{6}$/.test(path.basename(root))&&realpathSync(root)===root)
      rmSync(root,{recursive:true,maxRetries:3});
    else if(server.exitCode===null)throw new Error('Check isolated server PID '+server.pid+' before cleanup');
  }
},150000);
