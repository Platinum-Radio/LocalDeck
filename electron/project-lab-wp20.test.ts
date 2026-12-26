import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {RuntimeManager} from './runtime.js';
import {projectLab} from './project-lab.js';

const scratch=path.resolve('.run-work');
let site:string,marker:string,runtime:RuntimeManager;
const run=(action:string,data:Record<string,unknown>={})=>projectLab(runtime,{action,projectId:'demo',...data}) as Promise<any>;
beforeEach(()=>{
 mkdirSync(scratch,{recursive:true});
 site=mkdtempSync(path.join(realpathSync(scratch),'wp20-'));
 marker=path.join(site,'.maintenance');
 mkdirSync(path.join(site,'wp-includes'));
 writeFileSync(path.join(site,'wp-includes','version.php'),"<?php $wp_version = '6.5';");
 writeFileSync(path.join(site,'wp-settings.php'),'<?php exit;');
 writeFileSync(path.join(site,'wp-config.php'),"<?php\ndefine('DB_NAME','demo');\ndefine('DB_HOST','127.0.0.1');\n$table_prefix='wp_';");
 const project={id:'demo',domain:'demo.localhost',path:site,profile:{databaseName:'demo'}};
 const state={projects:[project],databases:[{name:'demo',id:'local'}],settings:{dataDirectory:site},snapshots:[],
  services:['mysql','php','apache'].map(id=>({id,health:'healthy',status:'running',port:id==='mysql'?3306:8080}))};
 runtime={snapshot:()=>state,queryDatabase:vi.fn(()=>({rows:[
  {option_name:'home',option_value:'https://example.test/blog/?token=hidden'},
  {option_name:'siteurl',option_value:'http://demo.localhost:8080/blog/wp/'}
 ]}))} as unknown as RuntimeManager;
});
afterEach(()=>{
 vi.restoreAllMocks();
 if(path.dirname(site)!==realpathSync(scratch)||!/^wp20-[A-Za-z0-9]{6}$/.test(path.basename(site))||realpathSync(site)!==site)throw Error('Invalid test directory');
 rmSync(site,{recursive:true,maxRetries:3});
});
describe('WordPress 2.0',()=>{
 it('starts and ends an owned maintenance window only after confirmation',async()=>{
  await expect(run('wp-maintenance',{enable:true})).rejects.toThrow();
  expect(existsSync(marker)).toBe(false);
  const started=await run('wp-maintenance',{enable:true,confirm:true});
  expect(started.maintenance.status).toBe('active');
  expect(readFileSync(marker,'utf8')).toMatch(/\$upgrading = \d{10};/);
  const end={enable:false,confirm:true,until:started.maintenance.until};
  await expect(run('wp-maintenance',{...end,until:0})).rejects.toThrow();
  expect((await run('wp-maintenance',end)).maintenance.status).toBe('off');
  expect(existsSync(marker)).toBe(false);
 });
 it('leaves third-party maintenance locks untouched',async()=>{
  writeFileSync(marker,'external maintenance');
  expect((await run('wp-info')).maintenance.status).toBe('external');
  for(const enable of [true,false])await expect(run('wp-maintenance',{enable,confirm:true})).rejects.toThrow();
  expect(readFileSync(marker,'utf8')).toBe('external maintenance');
 });
 it('only previews changed URLs and never sends secret query strings to the renderer',async()=>{
  const report=await run('wp-info');
  expect(runtime.queryDatabase).toHaveBeenCalledWith('local',expect.stringMatching(/^SELECT option_name, option_value FROM wp_options /));
  expect(report.urls).toEqual([
   {key:'home',current:'https://example.test/blog/',proposed:'http://demo.localhost:8080/blog/',changed:true},
   {key:'siteurl',current:'http://demo.localhost:8080/blog/wp/',proposed:'http://demo.localhost:8080/blog/wp/',changed:false}
  ]);
  expect(JSON.stringify(report)).not.toContain('hidden');
 });
 it('blocks opening the update screen without a database snapshot',async()=>{
  await expect(run('wp-open',{page:'updates'})).rejects.toThrow(/fresh snapshot/);
 });
});
