import {execFileSync,spawn} from 'node:child_process';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {expect,it} from 'vitest';
import {RuntimeManager} from './runtime';
import {copyArchive,withArchive} from './project-lab-time';
import type {Project} from './types';

// Explicit opt-in; the donor is a previously finalized, shut-down, isolated build-test runtime.
// No operation below runs against that donor, a user's active dataset, or their default ports.
it.runIf(process.platform==='win32'&&!!process.env.LOCALDECK_LAB_MYSQL_FIXTURE)('copies an actual MySQL snapshot with a new schema and its own user',async()=>{
  const donor=path.resolve(process.env.LOCALDECK_LAB_MYSQL_FIXTURE!);
  if(!donor.startsWith(path.resolve('.release-work')+path.sep)||path.basename(donor)!=='native-runtime')throw new Error('Use an isolated release-test fixture.');
  const parent=path.resolve('.validation');
  mkdirSync(parent,{recursive:true});
  const data=mkdtempSync(path.join(parent,'lab mysql-'));
  const bin=path.join(data,'mysql','bin');
  const port=43379,admin=path.join(bin,'mysqladmin.exe'),cli=path.join(bin,'mysql.exe');
  const ini=path.join(data,'my.ini'),site=path.join(data,'www','wptests'),id='lab-smoke';
  for(const entry of ['mysql','mysql-data','automation','secrets.json'])cpSync(path.join(donor,entry),path.join(data,entry),{recursive:true,errorOnExist:true,force:false});
  mkdirSync(path.join(site,'wp-includes'),{recursive:true});
  writeFileSync(path.join(site,'wp-includes','version.php'),'<?php');
  writeFileSync(path.join(site,'wp-settings.php'),'<?php');
  writeFileSync(path.join(site,'wp-config.php'),"<?php\ndefine('DB_NAME','localdecklab');\n$table_prefix='wp_';");
  const project={name:'Lab',domain:'lab.localhost',id,path:site,phpVersion:'8.5',createdAt:new Date().toISOString(),secure:true} as Project;
  writeFileSync(path.join(data,'state.json'),JSON.stringify({services:[{id:'mysql',port}],projects:[project],settings:{autoBackup:false,simulationMode:false}}));
  writeFileSync(ini,'[mysqld]\nbasedir='+path.join(data,'mysql').replaceAll('\\','/')+'\ndatadir='+path.join(data,'mysql-data').replaceAll('\\','/')+'\nport='+port+'\nbind-address=127.0.0.1\nmysqlx=OFF\nskip-name-resolve\n[client]\nport='+port+'\n');
  const runtime=new RuntimeManager(data,{allowSimulation:false});
  const env={...process.env,MYSQL_PWD:runtime.getDatabasePassword()};
  const args=['--no-defaults','--protocol=TCP','-h','127.0.0.1','-P',String(port),'-u','root'];
  const sql=(q:string)=>execFileSync(cli,[...args,'-N','-e',q],{env,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  const server=spawn(path.join(bin,'mysqld.exe'),['--defaults-file='+ini,'--mysqlx=OFF','--console'],{windowsHide:true,stdio:'ignore'});
  let active=false;
  try{
    for(let i=0;i<80&&server.exitCode===null;i++){
      await delay(250);
      try{
        const response=sql('SELECT @@port, REPLACE(@@datadir,CHAR(92),CHAR(47))');
        if(response.toLowerCase()===String(port)+'\t'+path.join(data,'mysql-data').replaceAll('\\','/').toLowerCase()+'/'){active=true;break}
      }catch{ /* starting */ }
    }
    expect(active).toBe(true);
    sql('CREATE DATABASE localdecklab;CREATE TABLE localdecklab.wp_options (id INT);INSERT INTO localdecklab.wp_options VALUES(123);');
    const snapshotId='mysql-sample';
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',path.resolve('scripts/snapshot-project.ps1'),'-RuntimeDir',data,'-ProjectDir',site,'-ProjectId',id,'-ProjectName','My Fixture','-SnapshotId',snapshotId,'-DatabaseName','localdecklab'],{windowsHide:true});
    const meta=JSON.parse(readFileSync(path.join(data,'snapshots',snapshotId+'.snapshot.json'),'utf8'));
    const state=runtime.snapshot();
    const db=state.services.find(s=>s.id==='mysql')!;
    db.status='running';db.health='healthy';
    const result=await withArchive(data,project,meta,a=>copyArchive(runtime,state,project,a));
    expect(result.id).toBeTruthy();
    expect(result.database).toMatch(/^ldtest[a-f0-9]+$/);
    expect(sql('SELECT id FROM '+result.database+'.wp_options')).toBe('123');
    sql('UPDATE '+result.database+'.wp_options SET id=456');
    expect(sql('SELECT id FROM localdecklab.wp_options')).toBe('123');
    expect(existsSync(path.join(result.folder,'wp-config.php'))).toBe(true);
    const user='ldu'+result.database!.slice('ldtest'.length);
    const accountCount=()=>sql("SELECT COUNT(*) FROM mysql.user WHERE user='"+user+"'");
    expect(accountCount()).toBe('1');
    const copy=runtime.snapshot().projects.find(p=>p.id===result.id)!;
    runtime.removeProject(copy.id,copy.name);
    expect(accountCount()).toBe('0');
    expect(sql('SELECT id FROM localdecklab.wp_options')).toBe('123');
  } finally{
    if(active&&server.exitCode===null){
      const ended=once(server,'exit');
      execFileSync(admin,[...args,'shutdown'],{env,windowsHide:true,timeout:20000,stdio:'pipe'});
      await Promise.race([ended,delay(5000)]);
    }
    if(server.exitCode!==null&&path.dirname(data)===parent&&path.basename(data).startsWith('lab mysql-'))rmSync(data,{recursive:true,force:true,maxRetries:3});
    else if(server.exitCode===null)throw new Error('Test server has not exited, retain isolated data and check test PID '+server.pid);
  }
},60000);
