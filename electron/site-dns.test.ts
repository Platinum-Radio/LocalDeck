import {describe,expect,it,onTestFinished,vi} from 'vitest';
import {appendFileSync,existsSync,mkdtempDisposableSync,readFileSync,realpathSync,statSync,utimesSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {siteHostsManager} from './site-hosts.js';
import type {AppState} from './types.js';

const local=[{address:'127.0.0.1'},{address:'::1'}];
const wait=async()=>{};
const managed=(...names:string[])=>['# LocalDeck BEGIN',...names.flatMap(name=>['127.0.0.1 '+name,'::1 '+name]),'# LocalDeck END',''].join('\r\n');
const outside='# handmatig é\r\n127.0.0.1 legacy.local # alias\n';
function fixture(content:string){
 const dir=mkdtempDisposableSync(path.join(realpathSync.native(tmpdir()),'ld-site-dns-'));
 onTestFinished(()=>dir.remove());
 const file=path.join(dir.path,'hosts');
 writeFileSync(file,content,'latin1');
 utimesSync(file,1600000000,1600000000);
 const state={settings:{dataDirectory:path.join(dir.path,'runtime'),dnsMode:'hosts',simulationMode:false},
  projects:[{id:'one',domain:'shop.local',secure:true,localAliases:[{domain:'legacy.local'},{domain:'absent.local'}]},
   {id:'two',domain:'second.test'},{id:'other',domain:'skip.localhost'}]} as unknown as AppState;
 const read=()=>readFileSync(file,'latin1');
 const stat=()=>statSync(file,{bigint:true});
 return {file,state,read,stat};
}

describe('Windows site registration (temporary fixture and fake name service only)',()=>{
 it('rechecks all registered names after a delayed metadata notification, without rewriting content',async()=>{
  const content=outside+managed('shop.local','second.test');
  const {file,state,read,stat}=fixture(content),original=stat();
  const lookup=vi.fn(async(name:string)=>{
   if(name==='legacy.local'&&stat().mtimeNs===original.mtimeNs)throw Error('ENOTFOUND');
   return local;
  });
  const protectedWrite=vi.fn(async()=>{throw Error('No elevation allowed')});
  await siteHostsManager(file,lookup,wait).syncSiteHosts(state,protectedWrite);
  expect(lookup.mock.calls.map(([name])=>name)).toEqual(Array(3).fill(['shop.local','second.test','legacy.local']).flat());
  expect(stat().ino).toBe(original.ino);
  expect(stat().mtimeNs).not.toBe(original.mtimeNs);
  expect(read()).toBe(content);
  expect(existsSync(file+'.localdeck.bak')).toBe(false);
  expect(protectedWrite).not.toHaveBeenCalled();
 });
 it('allows normal propagation without notification and omits embedded DNS names',async()=>{
  const {file,state,stat}=fixture(outside+managed('shop.local'));
  state.settings.dnsMode='local-dns';
  const lookup=vi.fn(async(_name:string)=>local).mockResolvedValueOnce([]);
  await siteHostsManager(file,lookup,wait).ensureSiteDns(state);
  expect(lookup.mock.calls.flat()).toEqual(['shop.local','legacy.local','shop.local','legacy.local']);
  expect(stat().mtimeMs).toBe(1600000000000n);
 });
 it('preserves registered aliases in the managed block without activating absent ones',async()=>{
  const {file,state,read}=fixture(managed('shop.local','legacy.local'));
  const hosts=siteHostsManager(file,async()=>local,wait);
  const before=hosts.readSiteHostsSnapshot(state);
  await hosts.syncSiteHosts(state,async()=>{throw Error('Unexpected protected write')});
  expect(read()).toBe(managed('shop.local','second.test','legacy.local'));
  await hosts.restoreSiteHostsSnapshot(before);
  expect(read()).toBe(managed('shop.local','legacy.local'));
  await hosts.restoreSiteHostsSnapshot(before);
  expect(read()).toBe(managed('shop.local','legacy.local'));
 });
 it('reverts only the registration when a mixed remote and loopback answer persists',async()=>{
  const {file,state,read}=fixture(outside);
  const lookup=vi.fn(async(_name:string)=>[...local,{address:'192.0.2.1'}]);
  await expect(siteHostsManager(file,lookup,wait).syncSiteHosts(state,async()=>{})).rejects.toThrow('shop.local');
  expect(read()).toBe(outside);
  expect(readFileSync(file+'.localdeck.bak','latin1')).toBe(outside);
 });
 it('does not undo a concurrent edit or use DNS to check a remote hosts entry',async()=>{
  const {file,state,read}=fixture(outside);
  const lookup=vi.fn(async(_name:string)=>local);
  const hosts=siteHostsManager(file,lookup,wait),before=hosts.readSiteHostsSnapshot(state);
  await hosts.syncSiteHosts(state,async()=>{});
  const line='192.0.2.1 shop.local\n';
  appendFileSync(file,line);
  await expect(hosts.restoreSiteHostsSnapshot(before)).rejects.toThrow('gewijzigd');
  expect(read()).toBe(outside+managed('shop.local','second.test')+line);
  lookup.mockClear();
  await expect(hosts.ensureSiteDns(state,'one')).rejects.toThrow('shop.local');
  expect(lookup).not.toHaveBeenCalled();
 });
 it('never accesses DNS or a protected writer in a simulation or marked test directory',async()=>{
  const {file,state,read}=fixture(outside);
  const lookup=vi.fn(async(_name:string)=>local),write=vi.fn(async()=>{});
  const hosts=siteHostsManager(file,lookup,wait);
  state.settings.simulationMode=true;
  await hosts.syncSiteHosts(state,write);
  state.settings.simulationMode=false;
  writeFileSync(path.join(path.dirname(file),'localdeck-test.json'),'{}');
  await hosts.syncSiteHosts(state,write);
  expect(read()).toBe(outside);
  expect(lookup).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
 });
});
