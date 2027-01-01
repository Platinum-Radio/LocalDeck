import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import type {AppState,Project,SnapshotInfo} from './types';
import type {RuntimeManager} from './runtime';
import {changeDebug,localAdminUrl,projectLab} from './project-lab';
import {compareFiles,copyArchive,isolatedWpConfig,restoreOne,safePath,savedTableNames,withArchive} from './project-lab-time';
import {scanPhp} from './project-lab-php';

const fixtureParent=path.resolve('.validation');
let root:string,site:string,saved:string,project:Project;
beforeEach(()=>{
  mkdirSync(fixtureParent,{recursive:true});
  root=mkdtempSync(path.join(fixtureParent,'project-lab-fixture-'));
  site=path.join(root,'site');saved=path.join(root,'saved');
  mkdirSync(site);mkdirSync(saved);
  project={id:'test-123',name:'test',path:site,domain:'test.localhost',phpVersion:'8.5',secure:false,createdAt:new Date().toISOString()};
});
afterEach(()=>{
  if(path.dirname(root)===fixtureParent&&path.basename(root).startsWith('project-lab-fixture-'))rmSync(root,{recursive:true,force:true,maxRetries:3});
});
describe('Project Lab',()=>{
  it('only reads table headers, ignoring long extended inserts and non-table comments',async()=>{
    const file=path.join(saved,'schema.sql');
    writeFileSync(file,"CREATE TABLE `orders` (\r\n id INT);\nINSERT INTO `orders` VALUES ('"+'x'.repeat(180000)+"');\n-- CREATE TABLE `ignore` (\nCREATE TABLE IF NOT EXISTS `klant` (");
    expect(await savedTableNames(file)).toEqual(['klant','orders']);
  });
  it('refuses traversal, Windows aliases and alternate data streams',async()=>{
    for(const file of ['../key','..\\key','C:\\Windows','.. /key','dir/./file','file:stream','NUL','aux.php','dir/CON.txt','bad.','x//y'])await expect(safePath(site,file,true)).rejects.toThrow();
    expect(await safePath(site,'css/main.css',true)).toBe(path.join(site,'css','main.css'));
  });
  it('compares by content, restores only one file and protects subsequent changes',async()=>{
    writeFileSync(path.join(site,'index.php'),'current');writeFileSync(path.join(saved,'index.php'),'archive');
    writeFileSync(path.join(site,'new.md'),'new');writeFileSync(path.join(saved,'absent.md'),'deleted');
    const diff=await compareFiles(site,saved);
    expect(diff.changes.map(c=>c.kind).sort()).toEqual(['changed','new','removed']);
    const archive={projectDir:saved,folder:root,digest:'abc',databaseName:''};
    const request={...diff.changes.find(c=>c.kind==='changed'),confirm:true,digest:'abc'};
    const {recovery}=await restoreOne(root,project,archive,request);
    expect(readFileSync(path.join(recovery,'original.bin'),'utf8')).toBe('current');
    expect(readFileSync(path.join(site,'index.php'),'utf8')).toBe('archive');
    expect(readFileSync(path.join(site,'new.md'),'utf8')).toBe('new');
    await expect(restoreOne(root,project,archive,request)).rejects.toThrow(/changed/);
    await expect(restoreOne(root,project,archive,{...request,confirm:false})).rejects.toThrow(/confirm/);
  });
  it('does not expose generic copies through the web root or register an unconfigured project',async()=>{
    writeFileSync(path.join(saved,'index.php'),'fixture');
    const result=await copyArchive({} as RuntimeManager,{settings:{dataDirectory:root}} as AppState,project,{folder:root,projectDir:saved,digest:'abc',databaseName:''});
    expect(path.dirname(result.folder)).toBe(path.join(root,'time-machine'));
    expect(result.id).toBeUndefined();expect(readFileSync(path.join(result.folder,'index.php'),'utf8')).toBe('fixture');
  });
  it('only rewrites a single literal debug constant, preserving quotes and unrelated lines',()=>{
    const contents="<?php\r\ndefine( 'WP_DEBUG', false ); // leave\r\n";
    expect(changeDebug(contents,true)).toBe(contents.replace('false','true'));
    expect(()=>changeDebug(contents+contents,true)).toThrow();
    expect(()=>changeDebug("//define('WP_DEBUG', true);",false)).toThrow();
    expect(()=>changeDebug("define('WP_DEBUG',getenv('DBG'));",false)).toThrow();
  });
  it('limits WordPress browser routes to configured local domains and known pages',()=>{
    const state={services:[{id:'apache',port:8081}]} as AppState;
    expect(localAdminUrl(project,state,'admin')).toBe('http://test.localhost:8081/wp-admin/');
    expect(localAdminUrl({...project,domain:'shop.local'},state,'admin')).toBe('http://shop.local:8081/wp-admin/');
    expect(()=>localAdminUrl({...project,domain:'shop.local.other'},state,'admin')).toThrow();
    expect(()=>localAdminUrl({...project,domain:'test.invalid'},state,'admin')).toThrow();
    expect(()=>localAdminUrl(project,state,'//example.com')).toThrow();
  });
  it('builds a separate WordPress config without shared salts or production mail and cron',()=>{
    const cfg=isolatedWpConfig({domain:'test.localhost',name:'test1',password:'unique',user:'user1'},3310,'wp_','http://test.localhost:10080');
    expect(cfg).toContain("'DB_HOST','127.0.0.1:3310'");
    expect(cfg).toContain("'DB_NAME','test1'");
    expect(cfg).toContain("'DISABLE_WP_CRON',true");
    expect(cfg).toContain('function wp_mail');
    expect(cfg).not.toContain('root');
  });
  it('reads WordPress details without executing project code or disclosing the password',async()=>{
    mkdirSync(path.join(site,'wp-includes'));mkdirSync(path.join(site,'wp-content','plugins'),{recursive:true});
    writeFileSync(path.join(site,'wp-includes','version.php'),"<?php $wp_version = '6.5';");
    writeFileSync(path.join(site,'wp-settings.php'),'<?php exit;');
    writeFileSync(path.join(site,'wp-content','plugins','one.php'),"<?php\n/**\n * Plugin Name: Lab Plugin\n * Version: 1.0\n */");
    writeFileSync(path.join(site,'wp-config.php'),"<?php\ndefine('WP_DEBUG', true);\ndefine('DB_NAME','demo');\ndefine('DB_HOST','localhost:3307');\ndefine('DB_PASSWORD','redacted-value');");
    const runtime={snapshot:()=>({projects:[project],services:[{id:'mysql',port:3307}],settings:{dataDirectory:root}})} as unknown as RuntimeManager;
    const info=await projectLab(runtime,{projectId:project.id,action:'wp-info'});
    expect(info).toMatchObject({installed:true,debug:true,database:'demo',plugins:[{name:'Lab Plugin',version:'1.0'}]});
    expect(JSON.stringify(info)).not.toContain('redacted-value');
  });
  it.runIf(process.platform==='win32')('checks a real Windows ZIP and ignores shared mail; rejects the wrong project',async()=>{
    const folder=path.join(root,'snapshots');mkdirSync(folder);
    const id='time-123',file=path.join(folder,id+'.localdeck-snapshot.zip');
    const snapshot={file,id,projectId:project.id,includesDatabase:false} as SnapshotInfo;
    mkdirSync(path.join(saved,'project'));
    writeFileSync(path.join(saved,'project','home.php'),'fixture');
    writeFileSync(path.join(saved,'mailpit.db'),'never restore');
    writeFileSync(path.join(saved,'snapshot.json'),JSON.stringify({id,projectId:project.id,schemaVersion:2,includesDatabase:false}));
    execFileSync('tar.exe',['-a','-cf',file,'-C',saved,'project','mailpit.db','snapshot.json'],{windowsHide:true});
    const result=await withArchive(root,project,snapshot,async archive=>{
      expect(existsSync(path.join(archive.folder,'mailpit.db'))).toBe(false);
      return readFileSync(path.join(archive.projectDir,'home.php'),'utf8');
    });
    expect(result).toBe('fixture');
    await expect(withArchive(root,{...project,id:'other'},{...snapshot,projectId:'other'},async()=>null)).rejects.toThrow();
  },30000);
  it.runIf(process.platform==='win32')('makes a real snapshot with spaces, a BOM-free sidecar, and a checked digest',async()=>{
    const runtime=path.join(root,'Runtime Folder');mkdirSync(runtime);
    writeFileSync(path.join(site,'.env'),'local-only');
    writeFileSync(path.join(site,'home.php'),'fixture');
    const id='time-234';
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',path.resolve('scripts/snapshot-project.ps1'),'-RuntimeDir',runtime,'-ProjectDir',site,'-ProjectId',project.id,'-ProjectName','My Fixture','-SnapshotId',id],{windowsHide:true});
    const snap=JSON.parse(readFileSync(path.join(runtime,'snapshots',id+'.snapshot.json'),'utf8'));
    expect(snap.sha256).toMatch(/^[a-f0-9]{64}$/i);
    expect(await withArchive(runtime,project,snap,async a=>readFileSync(path.join(a.projectDir,'.env'),'utf8'))).toBe('local-only');
    snap.sha256='0'.repeat(64);
    await expect(withArchive(runtime,project,snap,async()=>null)).rejects.toThrow(/SHA-256/);
  },30000);
  it.runIf(Boolean(process.env.LOCALDECK_NATIVE_RUNTIME))('lints valid and malformed files on all five installed runtimes without executing them',async()=>{
    const runtime=process.env.LOCALDECK_NATIVE_RUNTIME!;
    const marker=path.join(root,'executed.txt');
    writeFileSync(path.join(site,'good.php'),"<?php file_put_contents("+JSON.stringify(marker)+",'ran');");
    writeFileSync(path.join(site,'bad.php'),"<?php\nif (; ");
    const state={settings:{dataDirectory:runtime},phpVersions:['8.2','8.3','8.4','8.5','8.6'].map(version=>({version}))} as AppState;
    const data=await scanPhp(state,project);
    expect(data.total).toBe(2);expect(existsSync(marker)).toBe(false);
    for(const entry of data.versions){
      expect(entry.installed).toBe(true);
      expect(entry.checked).toBe(2);
      expect(entry.errors).toBe(1);
      expect(entry.issues[0]).toMatchObject({file:'bad.php',line:2});
    }
  },30000);
});
