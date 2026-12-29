import {mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {RuntimeManager} from './runtime.js';
import {approvedRemovalName, siteFolderStatus, WebsiteMonitor} from './website-monitor.js';

const scratch = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.run-work');
let root:string;

beforeEach(() => {
  vi.spyOn(RuntimeManager.prototype,'runDiagnostics').mockImplementation(async function(this:RuntimeManager){
    return this.snapshot();
  });
  mkdirSync(scratch,{recursive:true});
  root=mkdtempSync(path.join(realpathSync(scratch),'site-monitor-'));
});

afterEach(() => {
  vi.restoreAllMocks();
  if (path.dirname(root)!==realpathSync(scratch) || !/^site-monitor-[a-zA-Z0-9]{6}$/.test(path.basename(root)) || realpathSync(root)!==root)
    throw new Error('Unexpected fixture location');
  rmSync(root,{recursive:true,force:true,maxRetries:3});
});

function fixture() {
  const runtime=path.join(root,'runtime'),websites=path.join(root,'websites');
  const site=path.join(websites,'shop'),moved=path.join(root,'moved-site');
  mkdirSync(site,{recursive:true});
  writeFileSync(path.join(site,'index.php'),'<?php echo "shop";');
  const app=new RuntimeManager(runtime,{folderMode:true,projectsDirectory:websites,webRootDirectory:websites});
  expect(app.snapshot().settings.simulationMode).toBe(true);
  const project=app.snapshot().projects[0];
  app.updateProjectProfile(project.id,{databaseName:'shop_db'});
  const routes=vi.fn();
  const monitor=new WebsiteMonitor(app,routes);
  return {app,site,moved,websites,project,monitor,routes};
}

describe('Synchronisatie van de websitemap',()=>{
  it('accepteert alleen een aangevinkt vakje voor de getoonde website en de actuele lijst',async()=>{
    const {app,site,project,monitor}=fixture();
    app.createDatabase('shop_db');
    const preview=await monitor.preview(project.id);
    for(const value of [false,null,undefined,1,'true',project.name])
      expect(()=>approvedRemovalName(preview,project.id,preview.signature,value)).toThrow();
    expect(()=>approvedRemovalName(preview,'other',preview.signature,true)).toThrow();
    expect(()=>approvedRemovalName(preview,project.id,'stale',true)).toThrow();
    expect(()=>approvedRemovalName(undefined,project.id,preview.signature,true)).toThrow();
    expect(siteFolderStatus(site)).toBe('exists');
    const approved=approvedRemovalName(preview,project.id,preview.signature,true);
    app.removeProject(project.id,approved,preview.signature);
    expect(siteFolderStatus(site)).toBe('missing');
    expect(app.snapshot().databases).toHaveLength(0);
  });
  it.each([true,false])('meldt pas herhaalde afwezigheid; database aanwezig: %s',async present=>{
    const {app,site,moved,project,monitor}=fixture();
    if(present)app.createDatabase('shop_db');
    app.createDatabase('other');
    const original=app.snapshot();
    const remove=vi.spyOn(app,'removeProject'),forget=vi.spyOn(app,'forgetMissingProject'),drop=vi.spyOn(app,'deleteDatabase');
    renameSync(site,moved);
    expect(await monitor.scan(100)).toEqual([]);
    expect(await monitor.scan(1200)).toEqual([]);
    const expected=present?['shop_db']:[];
    expect(await monitor.scan(1800)).toEqual([expect.objectContaining({
      id:project.id,path:site,databases:['shop_db'],present:expected
    })]);
    expect(await monitor.preview(project.id)).toMatchObject({missing:true,present:expected,projectIds:[project.id]});
    expect(await monitor.scan(4000)).toHaveLength(1);
    expect(remove).not.toHaveBeenCalled();
    expect(forget).not.toHaveBeenCalled();
    expect(drop).not.toHaveBeenCalled();
    expect(app.snapshot().projects).toEqual(original.projects);
    expect(app.snapshot().databases).toEqual(original.databases);
    expect(readFileSync(path.join(moved,'index.php'),'utf8')).toContain('shop');
  });

  it('herstelt de route zodra de map terugkomt en begint bij een nieuwe verdwijning opnieuw',async()=>{
    const {app,site,moved,project,monitor,routes}=fixture();
    renameSync(site,moved);
    expect(await monitor.scan(100)).toEqual([]);
    expect(await monitor.scan(1800)).toHaveLength(1);
    const missing=await monitor.preview(project.id);
    renameSync(moved,site);
    expect(await monitor.scan(1900)).toEqual([]);
    expect(routes).toHaveBeenCalledTimes(1);
    const restored=await monitor.preview(project.id);
    expect(restored.missing).toBe(false);
    expect(restored.signature).not.toBe(missing.signature);
    expect(app.snapshot().projects.map(p=>p.id)).toEqual([project.id]);
    renameSync(site,moved);
    expect(await monitor.scan(4600)).toEqual([]);
    expect(await monitor.scan(6300)).toHaveLength(1);
  });

  it('ziet een onbereikbare bovenliggende map niet als verwijdering en reset de wachttijd',async()=>{
    const {app,site,moved,websites,project,monitor}=fixture();
    const offline=path.join(root,'offline');
    renameSync(site,moved);
    expect(await monitor.scan(100)).toEqual([]);
    renameSync(websites,offline);
    expect(siteFolderStatus(site)).toBe('unknown');
    expect(await monitor.scan(1800)).toEqual([]);
    expect(await monitor.scan(4000)).toEqual([]);
    await expect(monitor.preview(project.id)).rejects.toThrow();
    expect(app.snapshot().projects.map(p=>p.id)).toEqual([project.id]);
    renameSync(offline,websites);
    expect(await monitor.scan(5000)).toEqual([]);
    expect(await monitor.scan(6700)).toHaveLength(1);
  });

  it('onderscheidt een gestopte MySQL-service van een gecontroleerde ontbrekende database',async()=>{
    const {app,site,moved,monitor,project}=fixture();
    const snapshot=app.snapshot.bind(app);
    vi.spyOn(app,'snapshot').mockImplementation(()=>{
      const state=snapshot();
      state.settings.simulationMode=false;
      state.services.find(s=>s.id==='mysql')!.status='stopped';
      return state;
    });
    const refresh=vi.spyOn(app,'refreshDatabases');
    renameSync(site,moved);
    expect(await monitor.scan(100)).toEqual([]);
    expect(await monitor.scan(1800)).toMatchObject([{id:project.id,present:null}]);
    expect(await monitor.preview(project.id)).toMatchObject({missing:true,present:null});
    expect(refresh).not.toHaveBeenCalled();
  });

  it('ontdekt een nieuw sitebestand één keer zonder de bestaande registratie te vervangen',async()=>{
    const {app,websites,project,monitor,routes}=fixture();
    const added=path.join(websites,'nieuw');
    mkdirSync(added);
    expect(await monitor.scan(100)).toEqual([]);
    expect(routes).not.toHaveBeenCalled();
    writeFileSync(path.join(added,'index.html'),'<h1>Nieuw</h1>');
    expect(await monitor.scan(1800)).toEqual([]);
    expect(await monitor.scan(3600)).toEqual([]);
    expect(routes).toHaveBeenCalledTimes(1);
    const sites=app.snapshot().projects;
    expect(sites).toHaveLength(2);
    expect(sites.some(p=>p.id===project.id)).toBe(true);
    expect(sites.some(p=>p.path===added)).toBe(true);
  });
});
