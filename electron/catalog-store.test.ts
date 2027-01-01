import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {mkdtempSync,readFileSync,realpathSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import type {RuntimeManager} from './runtime.js';
import type {AppState,ApplicationRequest} from './types.js';
import type {CatalogEntry,CatalogView} from './catalog-options.js';
import {catalogView,rememberEvent,verifySelection} from './catalog-store.js';
import {startWebControl} from './web-control.js';

// Fake snapshot and ephemeral loopback listener: no LocalDeck services, real
// projects, desktop profile or external servers are involved.
describe('local application catalog and authenticated web management',()=>{
 const parent=realpathSync.native(tmpdir());
 let root:string,state:AppState,control:Awaited<ReturnType<typeof startWebControl>>;
 let base:string,cookie:string;
 const store=(name='catalog.json')=>path.join(root,'applications',name);
 const headers=()=>({cookie,origin:base,'content-type':'application/json'});
 const post=(data:unknown,h:Record<string,string>=headers())=>fetch(base+'/api/catalog',{method:'POST',headers:h,body:JSON.stringify(data)});
 const read=async()=>{
  const response=await fetch(base+'/api/catalog',{headers:{cookie}});
  expect(response.status).toBe(200);
  return await response.json() as CatalogView;
 };
 const mutate=async(view:CatalogView,operation:string,entry:Partial<CatalogEntry>)=>{
  const response=await post({revision:view.revision,operation,entry});
  expect(response.status).toBe(200);
  const updated=await response.json() as CatalogView;
  expect(updated.revision).not.toBe(view.revision);
  return updated;
 };
 const open=async()=>{
  state.settings.webControlPort=0;
  const runtime={snapshot:()=>structuredClone(state),reloadPersistedState:()=>undefined} as unknown as RuntimeManager;
  const unused=async()=>{throw Error('Unrelated service invoked')};
  control=await startWebControl(runtime,path.resolve('scripts/web-control'),{
   toggleService:unused,toggleAll:unused,refreshService:unused,updatePort:unused
  });
  const bound=control.server.address();
  if(!bound||typeof bound==='string'||bound.address!=='127.0.0.1')throw Error('Missing local test listener');
  state.settings.webControlPort=bound.port;
  base='http://127.0.0.1:'+bound.port;
  const login=await fetch(base+'/catalog?token='+control.token,{redirect:'manual'});
  expect(login.status).toBe(302);
  expect(login.headers.get('location')).toBe('/catalog');
  cookie=login.headers.get('set-cookie')!.split(';')[0];
 };
 const close=async()=>{
  if(control?.server.listening)await new Promise<void>(resolve=>{
   control.server.close(()=>resolve());control.server.closeAllConnections();
  });
 };
 beforeEach(async()=>{
  root=mkdtempSync(path.join(parent,'ld-catalog-'));
  state={settings:{dataDirectory:root,defaultPhpVersion:'8.5',privacyMode:false,simulationMode:false},
   phpVersions:[{version:'8.5',installed:true}]} as unknown as AppState;
  await open();
 });
 afterEach(async()=>{
  await close();
  if(path.dirname(root)===parent&&/^ld-catalog-[a-zA-Z0-9]{6}$/.test(path.basename(root))&&realpathSync.native(root)===root)
   rmSync(root,{recursive:true,maxRetries:3});
 });

 it('requires a valid login, exact local write origin, JSON and a normal desktop session',async()=>{
  expect((await fetch(base+'/catalog')).status).toBe(401);
  expect((await fetch(base+'/api/catalog')).status).toBe(401);
  expect((await fetch(base+'/catalog',{headers:{cookie}})).status).toBe(200);
  const first=await read();
  const task={operation:'hide',entry:{id:'wordpress'},revision:first.revision};
  expect((await post(task,{...headers(),cookie:''})).status).toBe(401);
  expect((await post(task,{cookie,'content-type':'application/json'})).status).toBe(403);
  expect((await post(task,{...headers(),origin:'http://localhost:9000'})).status).toBe(403);
  expect((await post(task,{...headers(),'content-type':'text/plain'})).status).toBe(403);
  for(const key of ['privacyMode','simulationMode'] as const){
   state.settings[key]=true;
   expect((await fetch(base+'/api/catalog',{headers:{cookie}})).status).toBe(403);
   expect((await post(task)).status).toBe(403);
   state.settings[key]=false;
  }
  expect((await read()).revision).toBe(first.revision);
  expect(existsSync(store())).toBe(false);
 });

 it('persists custom cards separately from bundled ones; supports rename, hide, restore and reset',async()=>{
  const first=await read();
  const source=first.cards.find(c=>c.id==='wordpress')!;
  expect(first.cards.length).toBeGreaterThanOrEqual(25);
  const added=await mutate(first,'add',{...source,name:'Studio starter',slug:'studio'});
  const custom=added.cards.find(c=>c.name==='Studio starter')!;
  expect(custom.id).toMatch(/^custom-[\da-f-]{36}$/);
  expect(custom.kind).toBe('wordpress');
  expect(added.cards).toHaveLength(first.cards.length+1);
  expect((await post({revision:first.revision,operation:'reset',entry:custom})).status).toBe(400);
  const saved=await mutate(added,'save',{...custom,name:'Studio site',category:'Test',kind:'grav'});
  expect(saved.cards.find(c=>c.id===custom.id)).toMatchObject({name:'Studio site',category:'Test',kind:'wordpress'});
  const select={kind:'wordpress',catalogId:custom.id,version:custom.version} as ApplicationRequest;
  expect(verifySelection(state,select).id).toBe(custom.id);
  const hidden=await mutate(saved,'hide',{id:custom.id});
  expect(()=>verifySelection(state,select)).toThrow();
  expect(hidden.cards.find(c=>c.id===custom.id)?.hidden).toBe(true);
  await close();
  await open();
  expect(await read()).toEqual(hidden);
  const restored=await mutate(hidden,'restore',{id:custom.id});
  expect(verifySelection(state,select).id).toBe(custom.id);
  expect(()=>verifySelection(state,{...select,version:'999.0.0'})).toThrow();
  expect(()=>verifySelection(state,{...select,kind:'grav'})).toThrow();
  const reset=await mutate(restored,'reset',{id:custom.id});
  expect(reset.cards).toEqual(first.cards);
  expect(()=>verifySelection(state,select)).toThrow();
  const renamed=await mutate(reset,'save',{...source,name:'Andere weergavenaam'});
  const original=await mutate(renamed,'reset',{id:source.id});
  expect(original.cards).toEqual(first.cards);
  expect(original.revision).toBe(first.revision);
  expect(JSON.parse(readFileSync(store(),'utf8'))).toEqual([]);
 });

 it('rejects invalid metadata and stale writes without damaging the saved file',async()=>{
  const initial=await read();
  const saved=await mutate(initial,'hide',{id:'grav'}),entry=saved.cards[0];
  const before=readFileSync(store());
  for(const invalid of [{name:''},{name:'<script>'},{category:'x'.repeat(41)},{slug:'../x'},{kind:'unknown'},
    {logo:'https://example.test/logo.png'},{screenshot:'data:image/svg+xml;base64,AAAA'}]){
   expect((await post({revision:saved.revision,operation:'add',entry:{...entry,...invalid}})).status).toBe(400);
  }
  for(const operation of ['save','hide','restore','reset','invalid']){
   expect((await post({revision:saved.revision,operation,entry:{id:'unknown'}})).status).toBe(400);
  }
  expect(readFileSync(store()).equals(before)).toBe(true);
  expect(await read()).toEqual(saved);
 });

 it('keeps only catalog metadata in history, including in the API and recovery copy',async()=>{
  const event={date:'2026-01-02T03:04:05.000Z',action:'Installatie',name:'WordPress',version:'7.2',title:'Studio'};
  const extra={...event,password:'not-for-logs',dbPassword:'not-for-logs',email:'not-for-logs@example.test',credentials:{token:'not-for-logs'}};
  rememberEvent(root,extra);
  rememberEvent(root,{...event,title:'Demo'});
  const online=await read();
  expect(online.history).toEqual([{...event,title:'Demo'},event]);
  expect(catalogView(state).history).toEqual(online.history);
  for(const file of [store('history.json'),store('history.json.previous')]){
   if(existsSync(file))expect(readFileSync(file,'utf8')).not.toContain('not-for-logs');
  }
 });
});
