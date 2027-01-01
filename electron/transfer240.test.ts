import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync,realpathSync,existsSync,cpSync,readdirSync} from 'node:fs';
import {crc32,deflateRawSync} from 'node:zlib';
import path from 'node:path';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {plainPath,treeIdentity} from './removal-safety.js';
import {readWindowsListeners} from './service-monitor.js';
import {RuntimeManager} from './runtime.js';
import {configureTransfer,importedZip} from './transfer240-files.js';
import {tableBatch} from './transfer240-sql.js';
import {transfer240} from './transfer240.js';

const dialog=vi.hoisted(()=>({showOpenDialog:vi.fn()}));
vi.mock('electron',()=>({dialog}));
interface Entry {path:string;data?:string;attr?:number;descriptor?:boolean;stored?:boolean}
function zip(entries:Entry[]){
 const files:Buffer[]=[],table:Buffer[]=[];
 let offset=0;
 for(const f of entries){
  const filename=Buffer.from(f.path),dir=f.path.endsWith('/');
  const body=Buffer.from(f.data??(dir?'':'Fixture'));
  const packed=f.stored||dir?body:deflateRawSync(body);
  const local=Buffer.alloc(30),central=Buffer.alloc(46),descriptor=Buffer.alloc(f.descriptor?16:0);
  local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);
  local.writeUInt16LE(f.descriptor?2056:2048,6);
  local.writeUInt16LE(f.stored||dir?0:8,8);
  local.writeUInt32LE(crc32(body),14);local.writeUInt32LE(packed.length,18);
  local.writeUInt32LE(body.length,22);local.writeUInt16LE(filename.length,26);
  central.writeUInt32LE(0x02014b50);central[5]=3;
  local.copy(central,6,4,30);
  central.writeUInt32LE(f.attr??(dir?0x41ed0010:0x81a40000),38);central.writeUInt32LE(offset,42);
  if(f.descriptor){
   descriptor.writeUInt32LE(0x08074b50);local.copy(descriptor,4,14,26);
   local.fill(0,14,26);
  }
  files.push(local,filename,packed,descriptor);table.push(central,filename);
  offset+=local.length+filename.length+packed.length+descriptor.length;
 }
 const end=Buffer.alloc(22),entriesData=Buffer.concat(table);
 end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);
 end.writeUInt32LE(entriesData.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...files,entriesData,end]);
}
const base=path.resolve('.validation');
let root:string,data:string,identity:string[],safe:boolean;
beforeEach(()=>{
 mkdirSync(base,{recursive:true});
 root=mkdtempSync(path.join(base,'transfer240-'));
 identity=treeIdentity(root);
 data=path.join(root,'runtime');mkdirSync(data);
 safe=true;
});
afterEach(()=>{
 vi.restoreAllMocks();
 if(safe&&path.dirname(root)===base&&/^transfer240-[a-zA-Z0-9]{6}$/.test(path.basename(root))&&realpathSync.native(root)===root&&JSON.stringify(treeIdentity(root))===JSON.stringify(identity))
  rmSync(root,{recursive:true,maxRetries:3});
});
const select=(file:string)=>dialog.showOpenDialog.mockResolvedValueOnce({canceled:false,filePaths:[file]});
const actions={route:vi.fn(async()=>{}),ensureMysql:async()=>{}};
const manager=()=>{
 mkdirSync(path.join(data,'php'));
 writeFileSync(path.join(data,'php','php.exe'),'');
 return new RuntimeManager(data,{allowSimulation:false});
};
const request={action:'create',confirmed:true,name:'Imported site',php:'8.5'};
it('creates an independent .local site from a native choice and duplicates files without touching the original',async()=>{
 const app=manager();
 const src=path.join(root,'original');
 mkdirSync(src);writeFileSync(path.join(src,'index.html'),'hello');
 select(src);
 const {selection}=await transfer240(app,{action:'choose',kind:'folder'},actions);
 expect(selection?.count).toBe(1);
 await expect(transfer240(app,{...request,token:'incorrect'},actions)).rejects.toThrow();
 const result=await transfer240(app,{...request,token:selection!.token},actions);
 expect(result.next?.projects.at(-1)?.domain).toBe('imported-site.local');
 expect(actions.route).toHaveBeenCalledWith('imported-site.local');
 const copy=await transfer240(app,{...request,name:'Other',projectId:result.projectId},actions);
 const site=copy.next!.projects.at(-1)!;
 expect(site.domain).toBe('other.local');
 expect(readFileSync(path.join(site.path,'index.html'),'utf8')).toBe('hello');
 await expect(transfer240(app,{...request,projectId:result.projectId},actions)).rejects.toThrow(/in gebruik/);
 expect(readFileSync(path.join(src,'index.html'),'utf8')).toBe('hello');
});
it('imports a single-root ZIP, detects Laravel web root and never publishes SQL or a previous manifest',async()=>{
 const app=manager(),file=path.join(root,'site.zip');
 writeFileSync(file,zip([{path:'blog/public/index.php',descriptor:true},{path:'blog/artisan'},{path:'blog/info.sql'},{path:'blog/.localdeck.json'}]));
 select(file);
 const {selection}=await transfer240(app,{action:'choose',kind:'zip'},actions);
 expect(selection).toMatchObject({embedded:true,root:'public',template:'laravel'});
 const result=await transfer240(app,{...request,token:selection!.token},actions);
 const p=result.next!.projects.at(-1)!;
 expect(p.documentRoot).toBe(path.join(p.path,'public'));
 expect(existsSync(path.join(p.path,'info.sql'))).toBe(false);
});
it.each(['../x','x/../y','C:/x','site/a.php:exe','site/CON','site/.ssh/key','site/test.exe'])('blocks %s',name=>{
 expect(()=>importedZip(zip([{path:name}]))).toThrow();
});
it('blocks symlinks, conflict and malformed file checksums',()=>{
 expect(()=>importedZip(zip([{path:'index.html',attr:0xa1ff0000}]))).toThrow();
 expect(()=>importedZip(zip([{path:'test/a'},{path:'TEST/b'}]))).toThrow();
 const bytes=zip([{path:'index.html',stored:true}]);bytes[41]^=4;
 expect(()=>importedZip(bytes)).toThrow();
});
const basic="CREATE TABLE `items` (`id` int, `name` varchar(128)) ENGINE=InnoDB; INSERT INTO `items` VALUES (8,'abc;def'),(9,NULL);";
it('scopes UTF-8 table exports and rejects scripts, procedures, access to other schemas or files',()=>{
 const batch=tableBatch(Buffer.from('/*!40101 SET NAMES utf8mb4 */;\n'+basic));
 expect(batch).toContain("'abc;def'");
 for(const text of ['DROP DATABASE other;','USE other;','CREATE TABLE t AS SELECT * FROM db.a;','INSERT INTO `items` VALUES (sleep(10));','\\! hello','source test.sql','CREATE TABLE t (i int) ENGINE=FEDERATED;','ALTER TABLE `items` ADD COLUMN other int, RENAME other;'])
  expect(()=>tableBatch(Buffer.from(basic+text))).toThrow();
});
it('rejects imported settings that would keep another database connected',()=>{
 const site={domain:'site.local'} as any;
 const data={info:{root:''},files:new Map([['site/.env',Buffer.from('DB_PASSWORD=old')]])} as any;
 expect(()=>configureTransfer(data,site,undefined,undefined,'https://site.local',1025)).toThrow();
});
it('replaces WordPress and private PDO credentials and rewrites local aliases',()=>{
 const project={domain:'new.local',siteDataDirectory:'new',path:path.join(root,'new')} as any;
 const source={domain:'old.localhost',localAliases:[{domain:'old.local'}],path:path.join(root,'old')} as any;
 const db={name:'ldtest123',user:'ldu123',password:'new-pass',port:3308} as any;
 const files=new Map([
  ['site/wp-config.php',Buffer.from("<?php define('DB_PASSWORD','old-pass');$table_prefix='wp_';")],
  ['site/wp-settings.php',Buffer.from('<?php')],
  ['site/wp-config-sample.php',Buffer.from("<?php define('DB_PASSWORD','password_here');")],
  ['site/wp-content/db.php',Buffer.from('override')],
  ['site/core.php',Buffer.from("<?php $dsn='mysql:host=127.0.0.1;port=3308;dbname=old;charset=utf8mb4'; $f='/data/old/database.json'; $url='https://old.local';")],
  ['data/database.json',Buffer.from('{"user":"old_user","password":"old-pass"}')]
 ]);
 configureTransfer({info:{root:'',privateName:'old',database:'old'},files} as any,project,source,db,'https://new.local',1025);
 expect(files.has('site/wp-content/db.php')).toBe(false);
 expect(files.get('site/wp-config.php')!.toString()).toContain("define('WP_HOME','https://new.local')");
 expect(files.get('site/core.php')!.toString()).toContain('/data/new/database.json');
 expect(files.get('site/core.php')!.toString()).toContain('dbname=ldtest123;');
 expect(JSON.parse(String(files.get('data/database.json')))).toMatchObject({user:db.user,password:db.password});
 expect([...files.values()].every(item=>!item.toString().includes('old-pass'))).toBe(true);
});
it('releases the staged folder after a failed registration and keeps the selected source unchanged',async()=>{
 const app=manager(),file=path.join(root,'rollback.zip');
 const raw=zip([{path:'index.html',data:'original'}]);
 writeFileSync(file,raw);select(file);
 const {selection}=await transfer240(app,{action:'choose',kind:'zip'},actions);
 vi.spyOn(app,'addProject').mockImplementationOnce(()=>{throw Error('registration failed')});
 await expect(transfer240(app,{...request,token:selection!.token},actions)).rejects.toThrow('registration failed');
 expect(existsSync(path.join(data,'www','imported-site'))).toBe(false);
 expect(readFileSync(file).equals(raw)).toBe(true);
});
const fixture=process.env.LOCALDECK_TRANSFER240_FIXTURE;
it.runIf(process.platform==='win32'&&!!fixture)('imports and duplicates data into two isolated native MySQL databases',async()=>{
 if(fixture!=='test130-048f8a42')throw Error('Use stopped test fixture only');
 const from=plainPath(path.resolve('.run-work',fixture,'runtime'));
 const port=26743;
 const listeners=await readWindowsListeners();
 if(listeners.has(port)||readdirSync(path.join(from,'mysql-data')).some(s=>s.endsWith('.pid'))||[...listeners.values()].some(e=>e.path?.startsWith(from)))throw Error('Fixture busy');
 for(const name of ['mysql','mysql-data','automation','secrets.json'])
  cpSync(plainPath(path.join(from,name)),path.join(data,name),{recursive:true,errorOnExist:true,force:false,filter:p=>Boolean(plainPath(p))});
 const slash=(part:string)=>path.join(data,part).replaceAll('\\','/');
 writeFileSync(path.join(data,'my.ini'),'[mysqld]\nbasedir='+slash('mysql')+'\ndatadir='+slash('mysql-data')+'\nbind-address=127.0.0.1\nport='+port+'\nmysqlx=OFF\nskip-name-resolve\n[client]\nport='+port+'\n');
 writeFileSync(path.join(data,'state.json'),JSON.stringify({services:[{id:'mysql',port}],settings:{autoRestart:false,autoBackup:false}}));
 const app=manager(),file=path.join(root,'database.zip');
 writeFileSync(file,zip([{path:'index.php'},{path:'.env',data:'DB_USERNAME=old_login\nDB_PASSWORD=old_pass\nDB_DATABASE=old_schema'},{path:'dump.sql',data:basic}]));
 safe=false;
 try{
  app.beginSession();
  await app.toggleService('mysql');await app.syncDatabases();
  select(file);
  const {selection}=await transfer240(app,{action:'choose',kind:'zip'},actions);
  const first=await transfer240(app,{...request,token:selection!.token,includeSql:true},actions);
  const second=await transfer240(app,{...request,projectId:first.projectId,name:'second'},actions);
  const sites=second.next!.projects;
  expect(sites.length).toBe(2);
  const names=sites.map(p=>p.profile!.databaseName);
  expect(new Set(names).size).toBe(2);
  for(const p of sites){
   expect(p.profile!.databaseName).toMatch(/^ldtest[a-f0-9]{14}$/);
   const env=readFileSync(path.join(p.path,'.env'),'utf8');
   expect(env.includes('old_')).toBe(false);
   expect(env.includes('DB_DATABASE='+p.profile!.databaseName)).toBe(true);
   expect(app.mysqlInput('SELECT count(*) FROM '+p.profile!.databaseName+'.items;').trim().endsWith('2')).toBe(true);
  }
  app.mysqlInput('DELETE FROM '+names[1]+'.items;');
  expect(app.mysqlInput('SELECT count(*) FROM '+names[0]+'.items;').trim().endsWith('2')).toBe(true);
  const credentials=()=>app.mysqlInput('SELECT COUNT(*) FROM mysql.user;');
  const before=credentials(),list=app.snapshot().databases.map(d=>d.name).sort();
  vi.spyOn(app,'addProject').mockImplementationOnce(()=>{throw Error('registration failed')});
  await expect(transfer240(app,{...request,name:'Rollback',projectId:first.projectId},actions)).rejects.toThrow('registration failed');
  expect(credentials()).toBe(before);
  expect((await app.syncDatabases()).databases.map(d=>d.name).sort()).toEqual(list);
 }finally{
  await app.shutdown();
  safe=!(await readWindowsListeners()).has(port)&&!readdirSync(path.join(data,'mysql-data')).some(s=>s.endsWith('.pid'));
 }
},90000);
