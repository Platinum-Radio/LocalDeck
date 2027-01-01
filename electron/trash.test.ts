import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {RuntimeManager} from './runtime.js';
import {trash} from './trash.js';

const scratch=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../.run-work');
const fixtures:string[]=[];
beforeEach(()=>{
 vi.spyOn(RuntimeManager.prototype,'runDiagnostics').mockImplementation(async function(this:RuntimeManager){return this.snapshot()});
});
afterEach(()=>{
 vi.restoreAllMocks();
 for(const dir of fixtures.splice(0)){
  if(realpathSync(dir)!==dir||path.dirname(dir)!==realpathSync(scratch)||!/^trash-[a-zA-Z0-9]{6}$/.test(path.basename(dir)))throw Error('Unexpected fixture location');
  rmSync(dir,{recursive:true,maxRetries:3});
 }
});
function fixture(installed=false,domain='shop.localhost'){
 mkdirSync(scratch,{recursive:true});
 const base=mkdtempSync(path.join(realpathSync(scratch),'trash-'));
 fixtures.push(base);
 const runtime=path.join(base,'runtime'),sites=installed?path.join(runtime,'www'):path.join(base,'websites'),shop=path.join(sites,'shop'),privateData=installed?path.join(runtime,'site-data','shop'):path.join(base,'data','shop');
 const file=(dir:string,name:string,text:string)=>{
  mkdirSync(dir,{recursive:true});writeFileSync(path.join(dir,name),text);
 };
 file(shop,'index.php','original');
 file(privateData,'store.txt','private');
 file(path.join(sites,'neighbor'),'index.php','neighbor');
 file(runtime,'state.json',JSON.stringify({projects:[{id:'shop',name:'Shop',path:shop,domain,documentRoot:shop,siteDataDirectory:'shop',
  phpVersion:'8.5',createdAt:new Date().toISOString(),secure:true,profile:{isolated:false,databaseEngine:'mysql',databaseName:'shopdb'}}]}));
 const open=()=>new RuntimeManager(runtime,{folderMode:!installed,projectsDirectory:sites,webRootDirectory:sites});
 const manager=open();
 expect(manager.snapshot().settings.simulationMode).toBe(true);
 manager.createDatabase('shopdb');
 const move=()=>trash(manager,{action:'move',id:'shop',signature:manager.projectRemovalPreview('shop').signature}) as Promise<{id:string}>;
 const list=()=>trash(manager,{action:'list'}) as Promise<any>;
 return {manager,move,list,open,shop,privateData,file,runtime};
}

describe('Slimme prullenbak',()=>{
 it('behoudt het primaire .local-domein bij terugzetten naast een andere website',async()=>{
  const {move,open,shop}=fixture(false,'shop.local');
  const {id}=await move();
  const restarted=open();
  await trash(restarted,{action:'restore',id});
  expect(restarted.snapshot().projects.find(p=>p.id==='shop')?.domain).toBe('shop.local');
  expect(readFileSync(path.join(shop,'index.php'),'utf8')).toBe('original');
 });
 it('herstel na installatie houdt privédata buiten de documentroot',async()=>{
  const {move,open,shop,privateData,runtime}=fixture(true);
  const {id}=await move();
  expect(existsSync(shop)).toBe(false);
  expect(existsSync(privateData)).toBe(false);
  await trash(open(),{action:'restore',id});
  expect(readFileSync(path.join(runtime,'site-data','shop','store.txt'),'utf8')).toBe('private');
  expect(readFileSync(path.join(shop,'index.php'),'utf8')).toBe('original');
 });
 it('bewaart de website, privédata en SQL, ook na opnieuw starten',async()=>{
  const {manager,move,list,open,shop,privateData}=fixture();
  const {id}=await move();
  expect(manager.snapshot().projects.some(p=>p.id==='shop')).toBe(false);
  expect(existsSync(shop)).toBe(false);
  expect(existsSync(privateData)).toBe(false);
  const view=await list();
  expect(view.items[0].bytes).toBeGreaterThan(0);
  expect(view.items[0].database).toBe('shopdb');
  expect(view.databases).not.toContain('shopdb');
  const restarted=open();
  await trash(restarted,{action:'restore',id});
  expect(readFileSync(path.join(shop,'index.php'),'utf8')).toBe('original');
  expect(readFileSync(path.join(privateData,'store.txt'),'utf8')).toBe('private');
  expect(restarted.snapshot().projects.some(p=>p.id==='shop')).toBe(true);
  expect(restarted.snapshot().backups.some(b=>b.database==='shopdb')).toBe(true);
  expect((await list()).items).toHaveLength(0);
 });
 it('weigert wijzigingen aan een vervangende map en houdt het archief intact',async()=>{
  const {manager,move,list,shop,file}=fixture();
  const {id}=await move();
  file(shop,'index.php','replacement');
  await expect(trash(manager,{action:'restore',id})).rejects.toThrow(/overschreven/);
  expect(readFileSync(path.join(shop,'index.php'),'utf8')).toBe('replacement');
  expect((await list()).items[0].id).toBe(id);
  await expect(trash(manager,{action:'restore',id:'../'})).rejects.toThrow();
 });
 it('blokkeert koppeling aan een nieuwe database met dezelfde naam',async()=>{
  const {manager,move,list}=fixture();
  const {id}=await move();
  manager.deleteDatabase(manager.snapshot().databases.find(d=>d.name==='shopdb')!.id);
  manager.createDatabase('shopdb');
  await expect(trash(manager,{action:'restore',id})).rejects.toThrow(/vervangen/);
  expect((await list()).items[0].id).toBe(id);
 });
 it('vereist een actuele bevestiging en wist nooit een live schema',async()=>{
  const {manager,move,list}=fixture();
  await trash(manager,{action:'retention',days:7});
  const {id}=await move();
  const report=await list();
  expect(report.days).toBe(7);
  const request={action:'purge',ids:[id],confirmation:'DELETE',signatures:{[id]:report.items[0].signature}};
  await expect(trash(manager,{...request,confirmation:''})).rejects.toThrow(/DELETE/);
  await expect(trash(manager,{...request,signatures:{}})).rejects.toThrow(/gewijzigd/);
  await trash(manager,request);
  expect((await list()).items).toHaveLength(0);
  expect((await list()).databases).toContain('shopdb');
 });
 it('draait een afgebroken verplaatsing terug',async()=>{
  const {manager,move,shop,privateData}=fixture();
  vi.spyOn(manager,'commitRecycle').mockImplementationOnce(()=>{throw Error('test interruption')});
  await expect(move()).rejects.toThrow('test interruption');
  expect(existsSync(shop)).toBe(true);
  expect(existsSync(privateData)).toBe(true);
 });
});
