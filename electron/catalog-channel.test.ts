import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import type {AppState} from './types.js';
import {appDefaults,installedUpdate,type CatalogEntry} from './catalog-options.js';
import {catalogAnnouncements,catalogChange,catalogEntries,catalogView,verifySelection} from './catalog-store.js';
import {catalogSyncAllowed,channelFailed,channelStatus,fetchChannel,parseChannel,resetChannel,useChannel} from './catalog-channel.js';
import {releases} from './application-archives.js';

const bundle=vi.hoisted(()=>[] as (CatalogEntry|{empty:true})[]);
vi.mock('./catalog-bundle.json',()=>({default:bundle}));
const parent=realpathSync.native(tmpdir()),original=releases.drupal;
const drupal=appDefaults.find(e=>e.id==='drupal')!;
const pkg={version:'1.2.0',source:'https://downloads.localdeck.nl/studio-1.2.0.zip',
 sha:'a'.repeat(64),size:4000,prefix:'',mode:'static' as const,adminPath:''};
const extra:CatalogEntry={id:'pkg-studio',kind:'package',slug:'studio',name:'Studio',
 description:'Statische website',category:'Demo',popular:true,package:pkg};
const updated={...pkg,version:'1.2.1',source:'https://downloads.localdeck.nl/studio-1.2.1.zip',sha:'b'.repeat(64),size:4123};
const patch={active:'11.5.2',latest:'12.0.1',sha:'c'.repeat(64),size:40000123};
const request={kind:'drupal' as const,projectId:'demo',slug:'demo',title:'Voorbeeld'};
const enabled=new Set([drupal.id,extra.id]);
const envelope=(apps:unknown)=>({schema:1,revision:'d'.repeat(64),apps});
const publish=(apps:unknown)=>useChannel(parseChannel(envelope(apps)),enabled);
let root:string,state:AppState;
const view=()=>catalogView(state);
beforeEach(()=>{
 bundle.splice(0,bundle.length,drupal,extra);
 root=mkdtempSync(path.join(parent,'ld-channel-'));
 state={settings:{dataDirectory:root,defaultPhpVersion:'8.5'},phpVersions:[]} as unknown as AppState;
 vi.stubGlobal('fetch',vi.fn(()=>{throw Error('Network disabled for this test')}));
});
afterEach(()=>{
 vi.unstubAllGlobals();
 resetChannel();
 releases.drupal=original;
 if(path.dirname(root)===parent&&/^ld-channel-[a-zA-Z0-9]{6}$/.test(path.basename(root))&&realpathSync.native(root)===root)
  rmSync(root,{recursive:true,maxRetries:3});
});

it('allows catalog sync only after explicit opt-in, independently of manual checks',()=>{
 const previous={firstRunComplete:true,privacyMode:false,simulationMode:false};
 expect(catalogSyncAllowed(previous)).toBe(false);
 expect(catalogSyncAllowed({...previous,autoCatalogSync:false},true)).toBe(true);
 const optedIn={...previous,autoCatalogSync:true};
 expect(catalogSyncAllowed(optedIn)).toBe(true);
 for(const change of [{privacyMode:true},{simulationMode:true},{firstRunComplete:false}]){
  expect(catalogSyncAllowed({...optedIn,...change})).toBe(false);
  expect(catalogSyncAllowed({...optedIn,...change},true)).toBe(false);
 }
});

it('offers only the matching Joomla release line on existing websites',()=>{
 const card={kind:'joomla' as const,version:'6.2.2',versions:['6.2.2','5.4.12']};
 expect(installedUpdate(card,'5.4.12')).toBeUndefined();
 expect(installedUpdate(card,'5.4.9')).toBe('5.4.12');
 expect(installedUpdate(card,'6.2.1')).toBe('6.2.2');
 expect(installedUpdate(card,'4.4.0')).toBeUndefined();
 expect(installedUpdate({...card,hidden:true},'5.4.9')).toBeUndefined();
});

it('notifies once for an activated version, never for a newer upstream number alone',()=>{
 const first=view();
 publish({drupal:{active:original.version,latest:patch.latest}});
 expect(catalogAnnouncements(state,first,view())).toBe('');
 expect(view().history).toHaveLength(0);
 const old=view();
 publish({drupal:patch});
 expect(catalogAnnouncements(state,old,view())).toBe('Drupal '+original.version+' → '+patch.active);
 expect(catalogAnnouncements(state,old,view())).toBe('');
 expect(view().history).toMatchObject([{name:'Drupal',version:patch.active,action:'Catalogus bijgewerkt'}]);
});

it('treats explicit empty bundles and deletions as authoritative, including legacy personal cards',()=>{
 const custom={...drupal,id:'custom-00000000-0000-0000-0000-000000000001',name:'Persoonlijk'};
 mkdirSync(path.join(root,'applications'));
 writeFileSync(path.join(root,'applications','catalog.json'),JSON.stringify([{...drupal,name:'Lokaal'},custom]));
 expect(view().cards.map(c=>c.id)).toEqual([drupal.id,extra.id,custom.id]);
 expect(catalogEntries(root,[{empty:true}]).all.size).toBe(0);
 expect([...catalogEntries(root,[extra]).all.keys()]).toEqual([extra.id]);
 publish({[extra.id]:{active:pkg.version,package:pkg}});
 expect(view().cards.map(c=>c.id)).toEqual([extra.id]);
 for(const catalogId of [drupal.id,custom.id])expect(()=>verifySelection(state,{...request,catalogId})).toThrow(/catalogus/);
 expect(()=>catalogChange(state,{operation:'add',revision:view().revision,entry:custom})).toThrow(/catalogus/);
});
it('can reactivate after an empty channel without reviving unbundled cards',()=>{
 publish({});
 expect(view().cards).toEqual([]);
 const emptyRevision=view().revision;
 publish({drupal:patch,grav:{active:'2.2.48'}});
 expect(view().cards).toMatchObject([{id:'drupal',version:patch.active}]);
 expect(view().revision).not.toBe(emptyRevision);
 expect(view().unreachable).toBe(false);
});
it('installs only a compatible archive pin and shows the incompatible major as informational',()=>{
 publish({drupal:patch});
 expect(releases.drupal).toEqual({version:patch.active,sha:patch.sha,size:patch.size,prefix:'drupal-11.5.2/',
  source:'https://ftp.drupal.org/files/projects/drupal-11.5.2.zip'});
 expect(view().cards).toMatchObject([{id:'drupal',version:patch.active,versions:[patch.active],latest:patch.latest,size:patch.size}]);
 expect(verifySelection(state,{...request,version:patch.active})).toMatchObject({id:drupal.id});
 for(const version of [original.version,patch.latest])expect(()=>verifySelection(state,{...request,version})).toThrow(/catalogus/);
 for(const active of [patch.active,original.version,patch.latest]){
  publish({drupal:{...patch,active,sha:'e'.repeat(64)}});
  expect(releases.drupal).toMatchObject({version:patch.active,sha:patch.sha});
 }
 resetChannel();
 expect(view().cards.find(c=>c.id==='drupal')).toMatchObject({version:patch.active,latest:undefined});
});
it('does not pin updates for a disabled installer',()=>{
 useChannel(parseChannel(envelope({drupal:patch})),new Set());
 expect(releases.drupal).toBe(original);
});
it('updates a bundled package only on a newer pin of the same kind and origin',()=>{
 for(const bad of [{mode:'mysql'},{source:'https://other.localdeck.nl/new.zip'},{version:'1.1.0'},{version:'1.2.0'},{sha:pkg.sha}]){
  const next={...updated,...bad};
  publish({[extra.id]:{active:next.version,package:next}});
  expect(view().cards).toMatchObject([{id:extra.id,version:pkg.version,package:pkg}]);
 }
 publish({[extra.id]:{active:updated.version,package:updated}});
 expect(view().cards).toMatchObject([{id:extra.id,version:updated.version,versions:[updated.version],size:updated.size,package:updated}]);
 const selected={...request,kind:'package' as const,catalogId:extra.id,version:updated.version};
 expect(()=>verifySelection(state,{...selected,packageSha:pkg.sha})).toThrow(/catalogus/);
 expect(verifySelection(state,{...selected,packageSha:updated.sha}).package).toEqual(updated);
});
it('rejects malformed or partial payloads before applying rows and preserves the last good channel on failure',()=>{
 publish({drupal:{active:original.version}});
 const before=view();
 for(const bad of [
  null,{...envelope({}),schema:2},{...envelope({}),revision:'wrong'},envelope([]),envelope(null),
  envelope(Object.fromEntries(Array.from({length:152},(_,i)=>['id'+i,{active:'1.0'}]))),
  envelope({'../drupal':patch}),envelope({drupal:patch,grav:{active:'bad'}}),
  ...[{active:1},{latest:'1.2.0-rc'},{sha:undefined},{sha:'bad'},{size:undefined},{size:0},{size:0.5},
   {size:200000001},{package:pkg}].map(change=>envelope({drupal:{...patch,...change}})),
  envelope({[extra.id]:{active:'1.0',package:pkg}}),
  envelope({[extra.id]:{active:pkg.version,package:{...pkg,source:'http://localhost/studio.zip'}}})
 ])expect(()=>useChannel(parseChannel(bad),enabled)).toThrow();
 expect(view()).toEqual(before);
 expect(releases.drupal).toBe(original);
 channelFailed();
 expect(view()).toMatchObject({checked:before.checked,unreachable:true,cards:before.cards});
 resetChannel();
 expect(channelStatus()).toEqual({checked:undefined,unreachable:false});
 expect(view().cards.map(c=>c.id)).toEqual([drupal.id,extra.id]);
});
it('requests only the public feed and validates status, media type and streamed bytes without real networking',async()=>{
 const receive=vi.fn<typeof fetch>();
 vi.stubGlobal('fetch',receive);
 const json={'content-type':'application/json; charset=utf-8'};
 const body=JSON.stringify(envelope({drupal:patch}));
 receive.mockResolvedValueOnce(new Response(body,{headers:json}));
 const channel=await fetchChannel();
 expect(channel.get('drupal')).toMatchObject(patch);
 expect(receive).toHaveBeenCalledWith('https://localdeck.nl/api/catalog-versions.php',expect.objectContaining({
  redirect:'error',credentials:'omit',cache:'no-store',headers:{Accept:'application/json','Accept-Encoding':'identity'}
 }));
 for(const bad of [
  new Response(body,{status:503,headers:json}),new Response(body,{headers:{'content-type':'text/html'}}),
  new Response(body,{headers:{...json,'content-length':'512001'}}),new Response(body+' '.repeat(512001),{headers:json}),
  new Response('{broken',{headers:json})
 ]){
  receive.mockResolvedValueOnce(bad);
  await expect(fetchChannel()).rejects.toThrow();
 }
 expect(channelStatus()).toEqual({checked:undefined,unreachable:false});
});
