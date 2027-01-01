import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {createHmac,randomBytes} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {RuntimeManager} from './runtime.js';
import {capture,capsules,install} from './capsules.js';
import {component,pack,unpack,type Archive} from './capsule-format.js';
import {authentic} from './capsule-db.js';

const scratch=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../.run-work');
const fixtures:string[]=[];
const password='Only for this automated fixture.';

beforeEach(()=>{
  vi.spyOn(RuntimeManager.prototype,'runDiagnostics').mockImplementation(async function(this:RuntimeManager){return this.snapshot()});
});
afterEach(()=>{
  vi.restoreAllMocks();
  for(const root of fixtures.splice(0)){
    if(realpathSync(root)!==root||path.dirname(root)!==realpathSync(scratch)||!/^capsule-[a-zA-Z0-9]{6}$/.test(path.basename(root)))throw new Error('Bad fixture root');
    rmSync(root,{recursive:true,maxRetries:3});
  }
});
function fixture(installed=false){
  mkdirSync(scratch,{recursive:true});
  const base=mkdtempSync(path.join(realpathSync(scratch),'capsule-'));fixtures.push(base);
  const runtime=path.join(base,'runtime'),sites=installed?path.join(runtime,'www'):path.join(base,'websites'),site=path.join(sites,'example'),privateDir=installed?path.join(runtime,'site-data','example'):path.join(base,'data','example');
  for(const dir of [runtime,path.join(site,'public'),path.join(site,'empty'),privateDir])mkdirSync(dir,{recursive:true});
  writeFileSync(path.join(site,'public','index.php'),"<?= 'this-is-test-content' ?>");
  writeFileSync(path.join(privateDir,'customer.json'),'{"test":"private sample data"}');
  writeFileSync(path.join(site,'.localdeck.yml'),'local-only manifest');
  writeFileSync(path.join(runtime,'state.json'),JSON.stringify({projects:[{id:'one',name:'Example',domain:'example.localhost',path:site,
    documentRoot:path.join(site,'public'),phpVersion:'8.5',createdAt:new Date().toISOString(),siteDataDirectory:'example',
    profile:{isolated:false,env:{SECRET:'private key in vault',APP_ENV:'production'}}}]}));
  const app=new RuntimeManager(runtime,{folderMode:!installed,projectsDirectory:sites,webRootDirectory:sites});
  const snapshot=app.snapshot.bind(app);
  vi.spyOn(app,'snapshot').mockImplementation(()=>{
    const state=snapshot();state.phpVersions.forEach(v=>v.installed=true);return state;
  });
  expect(app.snapshot().settings.simulationMode).toBe(true);
  return {base,app,site,sites,runtime,privateDir};
}
describe('LocalDeck 2.0 capsules (isolated fixtures)',()=>{
  it('imports to the configured .local domain but keeps temporary clones on .localhost',async()=>{
    const {app,site}=fixture();
    app.updateSettings({localDomainSuffix:'local'});
    writeFileSync(path.join(site,'.env'),'APP_URL=http://example.localhost/');
    for(const kind of ['import','test','acceptance'] as const){
      const slug='copy-'+kind;
      const result=await install(app,await capture(app,app.snapshot(),'one'),slug,kind);
      const domain=slug+(kind==='import'?'.local':'.localhost');
      expect(result.domain).toBe(domain);
      expect(app.snapshot().projects.find(p=>p.id===result.projectId)?.domain).toBe(domain);
      expect(readFileSync(path.join(result.folder,'.env'),'utf8')).toContain('APP_URL=http://'+domain+':'+result.port+'\n');
    }
  });
  it('keeps cloned private data outside www for the installed Windows app',async()=>{
    const {app,runtime}=fixture(true);
    await capsules(app,{action:'clone',kind:'test',projectId:'one',slug:'copy-example',confirmed:true});
    expect(readFileSync(path.join(runtime,'site-data','copy-example','customer.json'),'utf8')).toContain('private sample data');
    expect(existsSync(path.join(runtime,'www','copy-example','customer.json'))).toBe(false);
  });
  it('encrypts the project and its private directory, authenticates before reading, does not export profile secrets',async()=>{
    const {app}=fixture();
    const copy=await capture(app,app.snapshot(),'one');
    expect(JSON.stringify(copy.info)).not.toContain('private key in vault');
    expect(copy.files.has('site/.localdeck.yml')).toBe(false);
    const raw=await pack(copy,password);
    expect(raw.includes('private sample data')).toBe(false);
    await expect(unpack(raw,password+'!')).rejects.toThrow(/passphrase/);
    const reopened=await unpack(raw,password);
    expect(reopened.files.get('data/customer.json')?.toString()).toContain('private sample data');
    expect(reopened.files.get('site/empty')).toBeNull();
    raw[raw.length-1]^=1;
    await expect(unpack(raw,password)).rejects.toThrow(/damaged/);
    await expect(pack(copy,'short')).rejects.toThrow(/12/);
  });
  it('registers a separate environment and refuses unconfirmed copies, invalid destinations and overwrites',async()=>{
    const {app,privateDir,sites,site}=fixture();
    const request={action:'clone',kind:'acceptance',projectId:'one',slug:'example-acceptance'};
    await expect(capsules(app,request)).rejects.toThrow(/Confirm/);
    const answer=await capsules(app,{...request,confirmed:true});
    const p=app.snapshot().projects.find(x=>x.domain==='example-acceptance.localhost')!;
    expect(p.id).toBe((answer as {projectId:string}).projectId);
    expect(p.siteDataDirectory).toBe('example-acceptance');
    expect(p.profile?.env).not.toHaveProperty('SECRET');
    expect(p.profile?.env.LOCALDECK_STAGE).toBe('acceptance');
    expect(p.profile?.isolated).toBe(true);
    expect(p.documentRoot).toBe(path.join(sites,'example-acceptance','public'));
    expect(existsSync(path.join(p.documentRoot!,'index.php'))).toBe(true);
    writeFileSync(path.join(privateDir,'..','example-acceptance','customer.json'),'changed');
    expect(readFileSync(path.join(privateDir,'customer.json'),'utf8')).toContain('private sample data');
    for(const slug of ['example-acceptance','../x','logs','nul','example'])
      await expect(capsules(app,{...request,slug,confirmed:true})).rejects.toThrow();
    expect(readFileSync(path.join(site,'public','index.php'),'utf8')).toContain('this-is-test-content');
  });
  it('rejects alternate data streams, case aliases, hidden path traversal and unsafe archive roots',async()=>{
    const {app}=fixture();
    const copy=await capture(app,app.snapshot(),'one');
    for(const bad of ['NUL.txt','a:b','a\\..','..','Lpt2','com1.log','con .txt','b.','bad/segment'])expect(component(bad)).toBe(false);
    for(const key of ['site/../config','site/.localdeck.json','site/public/INDEX.php','site/other/private.txt','site/trailing ']){
      const poisoned={info:copy.info,files:new Map(copy.files).set(key,Buffer.from('bad'))};
      await expect(pack(poisoned,password)).rejects.toThrow(/Invalid/);
    }
    await expect(pack({...copy,info:{...copy.info,root:'../data'}},password)).rejects.toThrow(/Invalid/);
  });
  it('rejects foreign SQL even with a valid passphrase and rolls files back if registration fails',async()=>{
    const {app,runtime,sites,base}=fixture();
    const copy:Archive=await capture(app,app.snapshot(),'one');
    const sql=Buffer.from('fixture only');copy.info.database='example';copy.files.set('mysql.sql',sql);
    await expect(install(app,copy,'example-copy','import')).rejects.toThrow(/Unknown database/);
    const key=randomBytes(32);
    writeFileSync(path.join(runtime,'.capsule-origin-v1'),key);
    copy.info.proof=createHmac('sha256',key).update('LDCP1:example\0').update(sql).digest('hex');
    expect(await authentic(runtime,copy)).toBe(true);
    copy.files.set('mysql.sql',Buffer.from('tampered'));
    expect(await authentic(runtime,copy)).toBe(false);
    vi.spyOn(app,'addProject').mockImplementation(()=>{throw Error('fixture rollback')});
    await expect(install(app,await capture(app,app.snapshot(),'one'),'example-copy','test')).rejects.toThrow('fixture rollback');
    expect(existsSync(path.join(sites,'example-copy'))).toBe(false);
    expect(existsSync(path.join(base,'data','example-copy'))).toBe(false);
  });
});
