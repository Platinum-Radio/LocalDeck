import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {sealApplicationCopy} from './application-checkpoint.js';
import {assertCatalogConsent} from './catalog-tasks.js';
import {catalogView} from './catalog-store.js';
import {applicationUpgrade,needsNetwork,requiredSpaceMiB} from './catalog-options.js';
import {appDocumentation,recentlyChanged,spaceAvailable} from '../src/appReadiness240';
import type {AppState,InstalledApplication} from './types.js';

vi.mock('./catalog-bundle.json',()=>({default:[]}));
const tmp=realpathSync.native(tmpdir());
let work:string,sites:string,root:string,vault:string,state:AppState,app:InstalledApplication;
beforeEach(()=>{
 work=mkdtempSync(path.join(tmp,'ld-center240-'));
 sites=path.join(work,'websites');root=path.join(sites,'demo');vault=path.join(work,'vault');
 mkdirSync(path.join(root,'wp-includes'),{recursive:true});mkdirSync(vault);
 app={kind:'wordpress',title:'Demo',version:'6.0',installedAt:'',root:true,slug:'demo'};
 state={settings:{projectsDirectory:sites,dataDirectory:vault},phpVersions:[],projects:[{id:'p1',path:root,installedApps:[app]}]} as unknown as AppState;
});
afterEach(()=>{
 if(path.dirname(work)!==tmp||!path.basename(work).startsWith('ld-center240-'))throw Error('Unexpected temporary folder');
 rmSync(work,{force:true,recursive:true});
});

it('distinguishes the installation record from a current version and invalidates stale consent',()=>{
 const version=path.join(root,'wp-includes','version.php');
 writeFileSync(version,"<?php\n$wp_version = '7.1.1';\nthrow new Exception('never execute');");
 const view=catalogView(state,true);
 expect(view.observed).toEqual([{projectId:'p1',slug:'demo',version:'7.1.1'}]);
 expect(catalogView(state).observed).toBeUndefined();
 const card=view.cards.find(c=>c.id==='wordpress')!;
 const req={op:'update' as const,id:'p1',slug:'demo',target:card.version,current:'7.1.1',consent:'backup-and-review'};
 expect(assertCatalogConsent(state,req)?.admin).toBe(true);
 expect(()=>assertCatalogConsent(state,{...req,consent:undefined})).toThrow();
 expect(()=>assertCatalogConsent(state,{...req,target:'888.0'})).toThrow();
 writeFileSync(version,"<?php\n$wp_version = '"+card.version+"';\n");
 expect(()=>assertCatalogConsent(state,req)).toThrow();
 expect(applicationUpgrade(card,card.version)).toBeUndefined();
 expect(applicationUpgrade(card,'6.0')?.admin).toBe(false);
 expect(app.version).toBe('6.0');
 state.settings.privacyMode=true;
 expect(catalogView(state,true).observed).toBeUndefined();
});
it('uses only version markers in managed project roots, without exposing other file content',()=>{
 writeFileSync(path.join(root,'wp-includes','version.php'),"<?php\n$wp_version = '7.2.3';\n$secret='private';");
 state.projects[0].documentRoot=path.dirname(root);
 expect(catalogView(state,true).observed).toEqual([]);
 state.projects[0].documentRoot=root;
 writeFileSync(path.join(root,'wp-includes','version.php'),"<?php\n$wp_version = '7.2.3';\n"+'x'.repeat(270000));
 expect(catalogView(state,true).observed).toEqual([]);
});
it('distinguishes an offline package from a shell needing Composer or a language pack',()=>{
 const cards=catalogView(state,true).cards;
 const get=(id:string)=>cards.find(c=>c.id===id)!;
 const cached=(id:string)=>({...get(id),cached:true,cachedVersions:[get(id).version]});
 expect(needsNetwork(cached('wordpress'),'en')).toBe(false);
 expect(needsNetwork(cached('wordpress'),'nl')).toBe(true);
 expect(needsNetwork({...cached('wordpress'),dutchCached:true},'nl')).toBe(false);
 expect(needsNetwork(cached('symfony'),'en')).toBe(true);
 expect(needsNetwork(get('knowledge'),'en')).toBe(false);
 expect(needsNetwork(cached('joomla'),'en','5.4.10')).toBe(true);
 expect(applicationUpgrade(get('symfony'),'1.0')).toBeUndefined();
 expect(requiredSpaceMiB('drupal')).toBe(700);
 expect(spaceAvailable('moodle',1400*1024**2)).toBe(false);
 for(const card of cards.filter(c=>!['board','portfolio','knowledge'].includes(c.kind)))expect(appDocumentation[card.kind]).toMatch(/^https:\/\//);
});
it('resolves both legacy and modern Drupal layouts from fixed paths',()=>{
 app.kind='drupal';
 for(const dir of ['core/lib','web/core/lib']){
  const version=dir.startsWith('web')?'12.0.1':'11.5.1';
  mkdirSync(path.join(root,dir),{recursive:true});
  writeFileSync(path.join(root,dir,'Drupal.php'),"const VERSION = '"+version+"';");
  expect(catalogView(state,true).observed?.[0].version).toBe(version);
 }
});
it('only tags recent approved versions, never mere announcements or installations',()=>{
 const view=catalogView(state,true),card=view.cards[0],now=Date.now();
 const event={name:card.name,version:card.version,date:new Date(now-86400000).toISOString(),title:'Demo',action:'Catalogus bijgewerkt'};
 view.history=[{...event,date:new Date(now-31*86400000).toISOString()},{...event,action:'Installatie'},{...event,version:'999'}];
 expect(recentlyChanged(view,now).size).toBe(0);
 view.history.push(event);
 expect(recentlyChanged(view,now).has(card.id)).toBe(true);
});
it('seals only a complete file copy with an intact SQL export',async()=>{
 const sql=path.join(vault,'database.sql'),copy=path.join(vault,'website');
 writeFileSync(path.join(root,'index.php'),'demo');
 cpSync(root,copy,{recursive:true});
 writeFileSync(sql,'-- MySQL dump 10.13\n');
 await expect(sealApplicationCopy(root,vault,true)).rejects.toThrow();
 writeFileSync(sql,'-- MySQL dump 10.13\n-- Dump completed on 2027-01-01\n');
 writeFileSync(path.join(copy,'index.php'),'dem0');
 await expect(sealApplicationCopy(root,vault,true)).rejects.toThrow();
 expect(existsSync(path.join(vault,'verified.json'))).toBe(false);
 writeFileSync(path.join(copy,'index.php'),'demo');
 expect((await sealApplicationCopy(root,vault,true)).sqlSha256).toMatch(/^[a-f0-9]{64}$/);
 expect(JSON.parse(readFileSync(path.join(vault,'verified.json'),'utf8')).files).toBe(1);
});
