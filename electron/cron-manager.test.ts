import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import type {RuntimeManager} from './runtime.js';
import {CronManager,nextCron,type CronInput,type CronPlan} from './cron-manager.js';

const interval:CronPlan={kind:'interval',minutes:1,weekday:1,time:'09:15',expression:'*/15 * * * *'};
const input:CronInput={name:'Update',file:'tasks/test.php',enabled:true,timeout:5,plan:interval};
const start=new Date(2026,1,1,9,15,42);
it('calculates next local time in all modes including leap years, Sunday 7 and cron day OR',()=>{
 expect(+nextCron(interval,start)).toBe(+start+60000);
 expect(nextCron({...interval,kind:'daily'},start)).toEqual(new Date(2026,1,2,9,15));
 expect(nextCron({...interval,kind:'weekly',weekday:0},start)).toEqual(new Date(2026,1,8,9,15));
 const cron=(expression:string)=>nextCron({...interval,kind:'cron',expression},start);
 expect(cron('*/15 * * * *')).toEqual(new Date(2026,1,1,9,30));
 expect(cron('0 12 * * 7')).toEqual(new Date(2026,1,1,12));
 expect(cron('0 9 2 * 4')).toEqual(new Date(2026,1,2,9));
 expect(cron('0 9 29 2 *')).toEqual(new Date(2028,1,29,9));
 expect(cron('10,30 8-16/2 * * 1-5')).toEqual(new Date(2026,1,2,8,10));
 for(const expression of ['* * * *','*/0 * * * *','0 25 * * *','1 2 31 2 *','0 1 1-0 * *','@hourly','1 2 3 4 5; echo hi'])
  expect(()=>cron(expression)).toThrow();
 expect(()=>nextCron({...interval,minutes:0})).toThrow();
 expect(()=>nextCron({...interval,kind:'daily',time:'25:00'})).toThrow();
});

mkdirSync(path.resolve('.validation'),{recursive:true});
const temp=realpathSync.native(path.resolve('.validation'));
const php=path.resolve(temp,'ld200-health-28d812b7/php/php.exe');
let root:string,site:string,file:string,ini:string,runtime:RuntimeManager,manager:CronManager;
let approve:(prompt:string)=>Promise<boolean>;
const jobs=async()=>(await manager.handle({op:'list',projectId:'demo'})).jobs;
const save=(draft=input)=>manager.handle({op:'save',projectId:'demo',input:draft});
let projects:{id:string;name:string;path:string;phpVersion:string}[];
beforeEach(()=>{
 root=mkdtempSync(path.join(temp,'ld-cron-'));
 site=path.join(root,'demo');file=path.join(site,input.file);
 mkdirSync(path.dirname(file),{recursive:true});
 writeFileSync(file,'<?php echo "private-data";');
 ini=path.join(root,'php.ini');writeFileSync(ini,'[PHP]\nmemory_limit=137M\n');
 projects=[{id:'demo',name:'Demo',path:site,phpVersion:'8.5'}];
 runtime={snapshot:()=>({projects,settings:{dataDirectory:root,simulationMode:false}}),
  interfaceLanguage:'en',applicationPhp:()=>php,projectPhpEnv:()=>({PHPRC:ini})} as unknown as RuntimeManager;
 approve=vi.fn(async()=>true);
 manager=new CronManager(runtime,message=>approve(message));
 manager.start();
});
afterEach(async()=>{
 vi.useRealTimers();
 await manager.stop();
 if(path.dirname(root)===temp&&/^ld-cron-[a-zA-Z0-9]{6}$/.test(path.basename(root)))rmSync(root,{recursive:true});
});
it('does not trust website metadata, paths, aliases or hard links',async()=>{
 writeFileSync(path.join(site,'cron-jobs.json'),JSON.stringify({jobs:[input]}));
 mkdirSync(path.join(root,'outside'));writeFileSync(path.join(root,'outside','evil.php'),'<?php');
 symlinkSync(path.join(root,'outside'),path.join(site,'alias'),'junction');
 linkSync(path.join(root,'outside','evil.php'),path.join(site,'duplicate.php'));
 expect(await manager.handle({op:'list',projectId:'demo'})).toMatchObject({jobs:[],files:[input.file]});
 for(const value of ['../outside/evil.php','https://example.test/x.php','alias/evil.php','duplicate.php','./index.php',file,'tasks/test.php & calc','cmd.exe'])
  await expect(save({...input,file:value})).rejects.toThrow();
 expect(approve).not.toHaveBeenCalled();
});
it('requires approval for save and activation, revalidates after a dialog, and never modifies a site when removing its task',async()=>{
 approve=async()=>false;
 expect(await save()).toMatchObject({cancelled:true,jobs:[]});
 approve=async()=>{writeFileSync(file,'<?php echo 2;');return true};
 await expect(save()).rejects.toThrow(/changed/);
 approve=async()=>true;
 const job=(await save({...input,enabled:false})).jobs[0];
 approve=async()=>false;
 expect((await manager.handle({op:'toggle',projectId:'demo',id:job.id,enabled:true})).jobs[0].enabled).toBe(false);
 approve=async()=>true;
 await manager.handle({op:'toggle',projectId:'demo',id:job.id,enabled:true});
 expect((await jobs())[0].enabled).toBe(true);
 await manager.handle({op:'remove',projectId:'demo',id:job.id});
 expect(await jobs()).toEqual([]);
 expect(existsSync(file)).toBe(true);
});
it('does not replay missed runs, rejects changed code, stops cleanly and prunes permanently deleted projects',async()=>{
 await manager.stop();vi.useFakeTimers();vi.setSystemTime(start);manager.start();
 await save();
 writeFileSync(file,'<?php echo 3;');
 await manager.stop();vi.advanceTimersByTime(180000);manager.start();manager.start();
 expect((await jobs())[0].runs).toEqual([]);
 vi.advanceTimersByTime(60000);
 expect((await jobs())[0]).toMatchObject({enabled:false,runs:[{status:'failed'}]});
 await manager.stop();await manager.stop();
 manager=new CronManager(runtime,approve);manager.start();
 expect((await jobs())[0].enabled).toBe(false);
 projects=[];await manager.prune();
 expect(JSON.parse(readFileSync(path.join(root,'cron-jobs.json'),'utf8')).jobs).toEqual([]);
});
it.runIf(process.platform==='win32'&&existsSync(php))('runs actual isolated PHP, suppresses secret output, rejects overlap and cancels on quit',async()=>{
 writeFileSync(file,'<?php file_put_contents("ok.txt",ini_get("memory_limit")); echo "private-data"; sleep(15);');
 const {id}=(await save()).jobs[0];
 const run=()=>manager.handle({op:'run',projectId:'demo',id});
 expect((await run()).jobs[0].running).toBe(true);
 await expect(run()).rejects.toThrow(/already running/);
 for(let i=0;i<60&&!existsSync(path.join(site,'ok.txt'));i++)await delay(60);
 expect(readFileSync(path.join(site,'ok.txt'),'utf8')).toBe('137M');
 await manager.stop();
 expect(readFileSync(path.join(root,'cron-jobs.json'),'utf8')).not.toContain('private-data');
 manager.start();
 expect((await jobs())[0].runs[0].status).toBe('cancelled');
 writeFileSync(file,'<?php echo "private-data";');
 await manager.handle({op:'save',projectId:'demo',id,input});
 await run();
 for(let i=0;i<60&&(await jobs())[0].running;i++)await delay(60);
 expect((await jobs())[0].runs[0]).toMatchObject({status:'success',code:0});
 expect(readFileSync(path.join(root,'cron-jobs.json'),'utf8')).not.toContain('private-data');
},15000);
it.runIf(process.platform==='win32'&&existsSync(php))('starts exactly once at the next interval and terminates an overrun',async()=>{
 writeFileSync(file,'<?php file_put_contents("tick.txt","1",FILE_APPEND); sleep(15);');
 await manager.stop();
 vi.useFakeTimers({toFake:['setInterval','clearInterval','setTimeout','clearTimeout','Date']});
 vi.setSystemTime(start);
 manager.start();
 await save();
 vi.advanceTimersByTime(59000);
 expect((await jobs())[0].running).toBe(false);
 vi.advanceTimersByTime(1000);
 expect((await jobs())[0].running).toBe(true);
 for(let i=0;i<60&&!existsSync(path.join(site,'tick.txt'));i++)await delay(60);
 expect(readFileSync(path.join(site,'tick.txt'),'utf8')).toBe('1');
 vi.advanceTimersByTime(5000);
 for(let i=0;i<60&&(await jobs())[0].running;i++)await delay(60);
 expect((await jobs())[0]).toMatchObject({running:false,enabled:true,runs:[{status:'timeout'}]});
 await manager.stop();
},15000);
