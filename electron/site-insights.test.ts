import {describe,it,expect,vi} from 'vitest';
import path from 'node:path';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {linkedSchemas,recognize,recentErrors,validGeneratorStatus} from './site-insights.js';
import {companionAction,companionInfo,startProjectCompanions,stopProjectCompanions} from './project-companions.js';
import {smartAction} from './smart230.js';
import type {Project} from './types.js';
import type {RuntimeManager} from './runtime.js';

const mocks=vi.hoisted(()=>({confirm:vi.fn(),start:vi.fn(),stop:vi.fn(),run:vi.fn()}));
vi.mock('electron',()=>({dialog:{showMessageBox:mocks.confirm},app:{},session:{},BrowserWindow:{}}));
vi.mock('./workbench-servers.js',()=>({activeRun:mocks.run,startServer:mocks.start,stopServer:mocks.stop}));
vi.mock('./maintenance.js',()=>({}));
function site(){
 const dir=realpathSync.native(mkdtempSync(path.join(tmpdir(),'ld-stack-test-')));
 const p={id:'local',path:dir,name:'My test',domain:'local.localhost',phpVersion:'8.5',secure:false,profile:{databaseName:'faboo'}} as Project;
 const state={settings:{privacyMode:false,simulationMode:false,language:'en',dataDirectory:dir},projects:[p],
  phpVersions:[{version:'8.5',installed:true}],services:[{id:'apache',port:80,health:'healthy'},{id:'php',health:'healthy'},{id:'mysql',health:'healthy'}],
  databases:[{name:'faboo'}],workers:[],databaseSync:{checkedAt:new Date().toISOString()}};
 const runtime={snapshot:()=>state,syncDatabases:vi.fn(async()=>state)} as unknown as RuntimeManager;
 return {dir,p,state,runtime};
}
describe('Project detection and health',()=>{
 it('detects framework signatures, suggests public roots and rejects arbitrary package scripts',()=>{
  const found=recognize(new Set(['artisan','server.js','package.json','app.py']),new Set(['public']),
    '{"scripts":{"dev":"anything"},"dependencies":{"vite":"1","react":"1"}}');
  expect(found.labels).toEqual(expect.arrayContaining(['Laravel','PHP','React','Node.js','Python']));
  expect(found.recipes.map(r=>r.kind)).toEqual(['node','python','queue']);
  expect(found.publicFolder).toBe('public');
  expect(recognize(new Set(['package.json']),new Set(),'{"scripts":{"dev":"vite"},"devDependencies":{"vite":"1"}}').recipes[0].kind).toBe('vite');
  expect(recognize(new Set(['wp-settings.php','index.php']),new Set()).labels).toContain('WordPress');
  expect(recognize(new Set(['index.html']),new Set()).labels).toEqual(['HTML']);
 });
 it('counts only recent Apache failures and does not return any log content',()=>{
  const time=new Date(2027,0,1,12,10).getTime();
  const log=['[Fri Jan 01 12:08:42.123456 2027] [proxy:error] [pid 123] error',
   '[Fri Jan 01 12:08:41.123456 2027] [core:warn] [pid 123] warning',
   '[Fri Jan 01 11:48:41.123456 2027] [core:crit] [pid 123] older error',
   '[Fri Jan 01 12:12:41.123456 2027] [core:crit] [pid 123] later error'].join('\n');
  expect(recentErrors(log,time)).toBe(1);
  expect(recentErrors(log,time,time-60000)).toBe(0);
  expect(recentErrors(log,time,time-90000)).toBe(1);
 });
 it('does not probe external databases or mistake a login page for the application status API',()=>{
  expect(linkedSchemas({profile:{databaseName:'external',env:{DB_HOST:'db.example'}}} as Project)).toEqual([]);
  expect(linkedSchemas({profile:{env:{DB_DATABASE:'linked'}}} as Project)).toEqual(['linked']);
  expect(validGeneratorStatus('<html>Login</html>')).toBe(false);
  expect(validGeneratorStatus('{"app":"Other","online":true}')).toBe(false);
 });
 it('detects unavailable backend behind a successful page, queries only recognized status endpoints and honours MySQL failures',async()=>{
  const {p,state,dir,runtime}=site();
  const calls:string[]=[];
  let up=false;
  const http=createServer((req,res)=>{
   calls.push(req.method+' '+req.url);
   if(req.url==='/api/status'){res.statusCode=up?200:503;res.end(JSON.stringify({app:'ImageGenerator',online:up}));return}
   res.end('OK');
  });
  try{
   http.listen(0,'127.0.0.1');await once(http,'listening');
   const port=(http.address() as {port:number}).port;
   state.services[0].port=port;
   const check=async()=>await smartAction(runtime,{kind:'health240'},p,'http://local.localhost:'+port+'/',()=>false);
   expect(await check()).toMatchObject({ok:true,healthy:true,php:true,database:true});
   expect(calls).toEqual(['HEAD /']);
   writeFileSync(path.join(dir,'index.php'),"const STATUS_URL = 'http://127.0.0.1:7855/api/status';");
   writeFileSync(path.join(dir,'.htaccess'),'RewriteRule ^studio/?$ http://127.0.0.1:7855/ [P,L]');
   expect(await check()).toMatchObject({ok:true,healthy:false,backend:false});
   up=true;
   expect(await check()).toMatchObject({ok:true,healthy:true,backend:true});
   state.databaseSync.checkedAt='2020-01-01T10:00:00Z';
   vi.mocked(runtime.syncDatabases).mockRejectedValueOnce(Error());
   expect(await check()).toMatchObject({ok:true,healthy:false,database:false});
   expect(calls.slice(1)).toEqual(Array(3).fill(['HEAD /','GET /api/status']).flat());
  }finally{http.close();rmSync(dir,{recursive:true})}
 });
});
describe('Session-scoped process approval',()=>{
 it('uses a trusted fixed recipe, waits for confirmation and only stops its own process',async()=>{
  const {p,runtime,dir}=site(),file=path.join(dir,'server.js');
  const action=(key:string)=>companionAction(runtime,p,{key,action:'auto',port:3888,command:'other'},()=>false);
  try{
   writeFileSync(file,'// No script is executed.');
   await expect(action('../server.js')).rejects.toThrow();
   expect(mocks.confirm).not.toHaveBeenCalled();
   mocks.confirm.mockResolvedValueOnce({response:0});
   await action('server.js');
   await startProjectCompanions(runtime,p,()=>false);
   expect(mocks.start).not.toHaveBeenCalled();
   mocks.confirm.mockResolvedValueOnce({response:1});
   await action('server.js');
   expect((await companionInfo(runtime,p)).plan).toMatchObject({automatic:true,running:false});
   writeFileSync(file,'// Changed');
   await expect(startProjectCompanions(runtime,p,()=>false)).rejects.toThrow('Confirm again');
   expect(mocks.start).not.toHaveBeenCalled();
   mocks.confirm.mockResolvedValueOnce({response:1});
   await action('server.js');
   const handle={pid:123};
   mocks.run.mockReturnValue(handle);
   await startProjectCompanions(runtime,p,()=>false);
   await startProjectCompanions(runtime,p,()=>false);
   expect(mocks.start).toHaveBeenCalledExactlyOnceWith(expect.anything(),p,{engine:'node',entry:'server.js',port:3888,confirm:true});
   await stopProjectCompanions(runtime,'other');
   expect(mocks.stop).not.toHaveBeenCalled();
   await stopProjectCompanions(runtime);
   expect(mocks.stop).toHaveBeenCalledExactlyOnceWith(p.id);
   await startProjectCompanions(runtime,p,()=>false);
   expect(mocks.start).toHaveBeenCalledOnce();
  }finally{await stopProjectCompanions(runtime);rmSync(dir,{recursive:true})}
 });
});
