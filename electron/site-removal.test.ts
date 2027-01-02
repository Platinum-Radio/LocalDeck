import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {RuntimeManager} from './runtime.js';

const scratch = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.run-work');
const fixtures: string[] = [];

beforeEach(() => {
  // These are simulated installations. Never inspect a developer's running servers.
  vi.spyOn(RuntimeManager.prototype, 'runDiagnostics').mockImplementation(async function (this: RuntimeManager) {
    return this.snapshot();
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of fixtures.splice(0)) {
    if (path.dirname(root) !== realpathSync(scratch) || !/^site-removal-[a-zA-Z0-9]{6}$/.test(path.basename(root)) || realpathSync(root) !== root)
      throw new Error('Unexpected fixture location');
    rmSync(root, {recursive:true, force:true, maxRetries:3});
  }
});

function fixture(options: {data?: string; external?: boolean; site?: string} = {}) {
  mkdirSync(scratch, {recursive:true});
  const root = mkdtempSync(path.join(realpathSync(scratch), 'site-removal-'));
  fixtures.push(root);
  const runtime = path.join(root, 'runtime');
  const websites = path.join(root, 'websites');
  const site = options.site ?? 'shop';
  const website = path.join(options.external ? root : websites, site);
  const privateData = path.join(root, 'data', site);
  const sibling = path.join(root, 'data', 'other');
  const other = path.join(websites, 'other');
  const file = (dir: string, name: string, value = 'fixture') => {
    mkdirSync(dir, {recursive:true});
    const target = path.join(dir,name);
    writeFileSync(target,value);
    return target;
  };
  file(website,'index.php');
  file(other,'index.php');
  file(privateData,'store.json','{}');
  file(sibling,'store.json','{}');
  file(runtime,'state.json',JSON.stringify({projects:[{
    id:'test-shop', name:'My Shop', path:website, documentRoot:website, domain:'shop.localhost',
    siteDataDirectory:options.data, secure:true, phpVersion:'8.5', createdAt:new Date().toISOString(),
    profile:{isolated:false}
  }]}));
  const open = () => new RuntimeManager(runtime, {folderMode:true, projectsDirectory:websites, webRootDirectory:websites});
  const app = open();
  expect(app.snapshot().settings.simulationMode).toBe(true);
  const project = app.snapshot().projects.find(p=>p.id==='test-shop')!;
  const neighbor = app.snapshot().projects.find(p=>p.path===other)!;
  return {app,open,root,runtime,website,privateData,other,sibling,file,project,neighbor};
}

describe('Website verwijderen vanuit het overzicht', () => {
  // Multiple durable state writes and reopens can exceed five seconds on a busy Windows runner.
  it('controleert ook expliciet gekoppelde tweede databases, lokale domeinen en privégegevens',{timeout:15_000},()=>{
    const {app,open,runtime,website,privateData,project,neighbor,file}=fixture({data:'shop'});
    app.createDatabase('shop_db');
    app.createDatabase('shop_stage');
    app.createDatabase('other_db');
    app.updateProjectProfile(project.id,{databaseName:'shop_db'});
    const conf='ServerName alias.local\nDocumentRoot "'+website+'"\n';
    const vhost=file(path.join(runtime,'apache','conf'),'alias.local.conf',conf);
    const cert=file(path.join(runtime,'certs','alias.local'),'certificate.pem');
    const log=file(path.join(runtime,'logs'),'alias.local-access-20261228.log');
    const unrelated=file(path.join(runtime,'logs'),'other.local-access.log');
    const stateFile=path.join(runtime,'state.json');
    const state=JSON.parse(readFileSync(stateFile,'utf8'));
    const saved=state.projects.find((item:{id:string})=>item.id===project.id);
    const stage=app.snapshot().databases.find(db=>db.name==='shop_stage')!;
    saved.linkedDatabases=[{name:stage.name,id:stage.id}];
    saved.localAliases=[{domain:'alias.local',configHash:createHash('sha256').update(conf).digest('hex')}];
    writeFileSync(stateFile,JSON.stringify(state));
    const current=open(),plan=current.projectRemovalPreview(project.id);
    expect(plan.databases).toEqual(['shop_db','shop_stage']);
    expect(plan.domains).toContain('alias.local');
    current.updateProjectProfile(neighbor.id,{databaseName:stage.name});
    expect(current.projectRemovalPreview(neighbor.id).sharedDatabases).toContain(stage.name);
    expect(()=>current.removeProject(project.id,project.name,plan.signature)).toThrow();
    current.updateProjectProfile(neighbor.id,{databaseName:'other_db'});
    writeFileSync(vhost,conf+'ServerAlias other.local\n');
    expect(()=>current.removeProject(project.id,project.name,plan.signature)).toThrow();
    expect(current.snapshot().databases).toHaveLength(3);
    writeFileSync(vhost,conf);
    current.removeProject(project.id,project.name,plan.signature);
    for(const target of [website,privateData,vhost,cert,log])expect(existsSync(target)).toBe(false);
    expect(existsSync(unrelated)).toBe(true);
    expect(open().snapshot().databases.map(db=>db.name)).toEqual(['other_db']);
  });

  it('weigert de vervanging van een eerder bevestigde database met dezelfde naam',()=>{
    const {app,website,project}=fixture();
    app.createDatabase('shop_db');
    app.updateProjectProfile(project.id,{databaseName:'shop_db'});
    const plan=app.projectRemovalPreview(project.id);
    app.deleteDatabase(app.snapshot().databases[0].id,false);
    app.createDatabase('shop_db');
    expect(()=>app.removeProject(project.id,project.name,plan.signature)).toThrow();
    expect(existsSync(website)).toBe(true);
    expect(app.snapshot().databases).toHaveLength(1);
  });
  it('toont het bereik vooraf, weigert een foute naam en verwijdert uitsluitend bevestigde onderdelen', () => {
    const {app,open,runtime,website,privateData,other,sibling,file,project,neighbor}=fixture({data:'shop'});
    app.createDatabase('shop_db');
    app.createDatabase('shop_db_stage');
    app.updateProjectProfile(project.id,{databaseName:'shop_db'});
    const certs=path.join(runtime,'certs','projects');
    const certificate=file(path.join(certs,project.id),'certificate.pem');
    const otherCertificate=file(path.join(certs,neighbor.id),'certificate.pem');
    const backup=file(path.join(runtime,'backups'),'shop_db-2026-01-02T03-04-05.sql');
    const otherBackup=file(path.join(runtime,'backups'),'shop_db_stage-2026-01-02T03-04-05.sql');
    const snapshots=path.join(runtime,'snapshots');
    const archive=file(snapshots,'point.zip');
    const metadata=file(snapshots,'point.snapshot.json',JSON.stringify({
      id:'point',projectId:project.id,projectName:project.name,file:archive,
      size:'1 KB',createdAt:new Date().toISOString(),includesDatabase:true,description:'fixture'
    }));
    app.refreshBackups();
    app.refreshSnapshots();
    const preview=app.projectRemovalPreview(project.id);
    expect(preview).toMatchObject({
      projectId:project.id,name:project.name,paths:[website],dataPaths:[privateData],
      domains:[project.domain],databases:['shop_db'],sharedDatabases:[],snapshotCount:1,backupCount:1
    });
    expect(preview.signature).toBeTruthy();
    expect(app.projectRemovalPreview(project.id).signature).toBe(preview.signature);
    expect(()=>app.removeProject(project.id,'',preview.signature)).toThrow();
    expect(()=>app.removeProject(project.id,'my shop',preview.signature)).toThrow();
    const owned=[website,privateData,certificate,backup,archive,metadata];
    expect(owned.every(f=>existsSync(f))).toBe(true);
    expect(app.snapshot().databases).toHaveLength(2);
    app.removeProject(project.id,project.name,preview.signature);
    for (const f of owned) expect(existsSync(f)).toBe(false);
    for (const f of [otherCertificate,otherBackup,path.join(other,'index.php'),path.join(sibling,'store.json')])
      expect(existsSync(f)).toBe(true);
    const reopened=open().snapshot();
    expect(reopened.projects.map(p=>p.id)).toEqual([neighbor.id]);
    expect(reopened.databases.map(db=>db.name)).toEqual(['shop_db_stage']);
    const vhosts=readFileSync(path.join(runtime,'apache','conf','localdeck-vhosts.conf'),'utf8');
    expect(vhosts).not.toContain(project.domain);
    expect(vhosts).toContain(neighbor.domain);
  });

  it('leidt eigendom niet af uit een overeenkomende map- of databasenaam', () => {
    const {app,project,privateData}=fixture();
    app.createDatabase('shop');
    const plan=app.projectRemovalPreview(project.id);
    expect(plan.databases).toEqual([]);
    expect(plan.dataPaths).toEqual([]);
    app.removeProject(project.id,project.name,plan.signature);
    expect(existsSync(path.join(privateData,'store.json'))).toBe(true);
    expect(app.snapshot().databases.map(db=>db.name)).toEqual(['shop']);
  });

  it('weigert een bevestiging die een eerdere database betrof', () => {
    const {app,website,privateData,project}=fixture({data:'shop'});
    app.createDatabase('shop_db');
    app.createDatabase('replacement');
    app.updateProjectProfile(project.id,{databaseName:'shop_db'});
    const plan=app.projectRemovalPreview(project.id);
    app.updateProjectProfile(project.id,{databaseName:'replacement'});
    expect(app.projectRemovalPreview(project.id).signature).not.toBe(plan.signature);
    expect(()=>app.removeProject(project.id,project.name,plan.signature)).toThrow();
    expect(app.snapshot().databases).toHaveLength(2);
    expect(existsSync(website)&&existsSync(privateData)).toBe(true);
  });

  it('vergeet alleen een ontbrekende website en bewaart de overige bestanden en database', () => {
    const {app,open,root,runtime,website,privateData,file,project,neighbor}=fixture({data:'shop'});
    app.createDatabase('shop_db');
    app.updateProjectProfile(project.id,{databaseName:'shop_db'});
    const backup=file(path.join(runtime,'backups'),'shop_db-2026-01-02T03-04-05.sql');
    app.refreshBackups();
    const present=app.projectRemovalPreview(project.id);
    expect(()=>app.forgetMissingProject(project.id,present.signature)).toThrow();
    const moved=path.join(root,'moved-site');
    renameSync(website,moved);
    const missing=app.projectRemovalPreview(project.id);
    expect(missing.signature).not.toBe(present.signature);
    app.forgetMissingProject(project.id,missing.signature);
    expect(existsSync(path.join(moved,'index.php'))).toBe(true);
    expect(existsSync(path.join(privateData,'store.json'))).toBe(true);
    expect(existsSync(backup)).toBe(true);
    const state=open().snapshot();
    expect(state.projects.map(p=>p.id)).toEqual([neighbor.id]);
    expect(state.databases.map(db=>db.name)).toEqual(['shop_db']);
  });

  it('laat een teruggezette map ongemoeid bij een eerdere bevestiging voor een ontbrekende website', () => {
    const {app,root,website,project,privateData}=fixture({data:'shop'});
    app.createDatabase('shop_db');
    app.updateProjectProfile(project.id,{databaseName:'shop_db'});
    const moved=path.join(root,'temporarily-moved');
    renameSync(website,moved);
    const missing=app.projectRemovalPreview(project.id);
    renameSync(moved,website);
    expect(()=>app.forgetMissingProject(project.id,missing.signature)).toThrow();
    expect(()=>app.removeProject(project.id,project.name,missing.signature)).toThrow();
    expect(app.snapshot().projects.some(p=>p.id===project.id)).toBe(true);
    expect(app.snapshot().databases).toHaveLength(1);
    expect(existsSync(path.join(website,'index.php'))).toBe(true);
    expect(existsSync(path.join(privateData,'store.json'))).toBe(true);
  });

  it.each([
    {databaseName:'SHOP_DB'}, {env:{DB_DATABASE:'shop_db'}}, {env:{DATABASE_URL:'mysql://localhost:3306/shop_db'}}
  ])('beschermt een gedeelde database: %j', patch => {
    const {app,project,neighbor,website,privateData}=fixture({data:'shop'});
    app.createDatabase('shop_db');
    app.updateProjectProfile(project.id,{databaseName:'shop_db'});
    app.updateProjectProfile(neighbor.id,patch);
    const plan=app.projectRemovalPreview(project.id);
    expect(plan.sharedDatabases).toContain('shop_db');
    expect(()=>app.removeProject(project.id,project.name,plan.signature)).toThrow();
    expect(existsSync(website)&&existsSync(privateData)).toBe(true);
    expect(app.snapshot().databases).toHaveLength(1);
  });

  it('neemt een gekoppelde branch en de gekloonde database expliciet mee', () => {
    const {app,project,neighbor}=fixture({data:'shop'});
    app.createDatabase('shop_db');
    app.updateProjectProfile(project.id,{databaseName:'shop_db'});
    const branch=app.createBranchEnvironment(project.id,'preview').branchEnvironments[0];
    expect(branch.databaseCloned).toBe(true);
    const plan=app.projectRemovalPreview(project.id);
    expect(plan.paths).toContain(branch.path);
    expect(plan.domains).toContain(branch.domain);
    expect(plan.databases.sort()).toEqual(['shop_db',branch.databaseName].sort());
    app.removeProject(project.id,project.name,plan.signature);
    expect(existsSync(branch.path)).toBe(false);
    expect(app.snapshot().projects.map(p=>p.id)).toEqual([neighbor.id]);
    expect(app.snapshot().branchEnvironments).toHaveLength(0);
    expect(app.snapshot().databases).toHaveLength(0);
  });

  it('beschouwt een voorgestelde naam voor een niet-gekloonde database niet als eigendom', () => {
    const {app,project}=fixture();
    const branch=app.createBranchEnvironment(project.id,'preview').branchEnvironments[0];
    expect(branch.databaseCloned).toBe(false);
    app.createDatabase(branch.databaseName);
    const plan=app.projectRemovalPreview(project.id);
    expect(plan.databases).not.toContain(branch.databaseName);
    app.removeProject(project.id,project.name,plan.signature);
    expect(app.snapshot().databases.map(db=>db.name)).toEqual([branch.databaseName]);
  });

  it.each([
    {data:'../data/other'}, {data:'other'}, {data:'Network',site:'Network'}, {external:true}
  ])('stopt bij een onveilige locatie: %j', options => {
    const {app,project,website,privateData,sibling}=fixture(options);
    expect(()=>app.projectRemovalPreview(project.id)).toThrow();
    expect(()=>app.removeProject(project.id,project.name)).toThrow();
    expect(existsSync(path.join(website,'index.php'))).toBe(true);
    for (const dir of [privateData,sibling]) expect(existsSync(path.join(dir,'store.json'))).toBe(true);
  });

  it('verwijdert geen project waarin nog een onafhankelijke website staat', () => {
    const {app,project,website,file}=fixture();
    const nested=path.join(website,'nested');
    const index=file(nested,'index.php');
    app.addProject({name:'Nested',path:nested,domain:'nested.localhost',phpVersion:'8.5',secure:true});
    expect(()=>app.projectRemovalPreview(project.id)).toThrow();
    expect(()=>app.removeProject(project.id,project.name)).toThrow();
    expect(existsSync(index)).toBe(true);
  });

  it('volgt geen koppeling die in de plaats van een privémappad staat', () => {
    const {app,project,website,privateData,sibling}=fixture({data:'shop'});
    const plan=app.projectRemovalPreview(project.id);
    const moved=privateData+'-old';
    renameSync(privateData,moved);
    symlinkSync(sibling,privateData,process.platform==='win32'?'junction':'dir');
    expect(()=>app.removeProject(project.id,project.name,plan.signature)).toThrow();
    expect(existsSync(path.join(sibling,'store.json'))).toBe(true);
    expect(existsSync(website)).toBe(true);
  });
});
