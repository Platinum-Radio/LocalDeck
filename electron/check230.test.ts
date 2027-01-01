import {describe,it,expect} from 'vitest';
import {localDomain,localOrigins,validOrigin,zipVersion,score} from './check230.js';
import {requiresHostsEntry,projectDomainConflict} from './project-domain.js';
import type {Project} from './types.js';

describe('Smart Workspace 2.3',()=>{
 it('permits only project routes including aliases',()=>{
  const origins=localOrigins('https://vonk.localhost:10095',['faboo.local','outside.org']);
  expect(validOrigin('https://faboo.local/about',origins)).toBe(true);
  for(const url of ['https://vonk.localhost/','https://outside.org','https://user@faboo.local','file:///c:/','https://faboo.local:9999/'])expect(validOrigin(url,origins)).toBe(false)
 });
 it('restricts domain changes',()=>{
  expect(localDomain(' Demo.test ')).toBe('demo.test');
  expect(localDomain(' Studio.Demo.LOCAL ')).toBe('studio.demo.local');
  for(const name of ['test','local','localhost','a.test.com','-a.test','a.b/test','a.localhost:8080','project.local.example','demo-.local','demo..local'])expect(()=>localDomain(name)).toThrow()
 });
 it('checks .local preview origins without opening unrelated ports or other sites',()=>{
  const allowed=localOrigins('https://first.local:10095/',[]);
  expect(validOrigin('https://first.local:10095/home',allowed)).toBe(true);
  expect(validOrigin('https://first.local/',allowed)).toBe(false);
  expect(validOrigin('https://second.local:10095/',allowed)).toBe(false);
  expect(()=>localOrigins('https://example.local.invalid',[])).toThrow();
 });
 it('requires .local hosts entries even when the embedded .test DNS is enabled',()=>{
  for(const hostsMode of [true,false]){
   expect(requiresHostsEntry('demo.local',hostsMode)).toBe(true);
   expect(requiresHostsEntry('demo.localhost',hostsMode)).toBe(false);
   expect(requiresHostsEntry('demo.test',hostsMode)).toBe(hostsMode);
  }
 });
 it('keeps restored primary domains and legacy aliases unique across projects',()=>{
  const primary={domain:'demo.local'} as Project;
  const legacy={domain:'legacy.localhost',localAliases:[{domain:'Demo.local',configHash:''}]} as Project;
  expect(projectDomainConflict(primary,[legacy])).toBe(true);
  expect(projectDomainConflict(legacy,[primary])).toBe(true);
  expect(projectDomainConflict({...legacy,domain:primary.domain},[])).toBe(true);
  expect(projectDomainConflict({...primary,domain:'other.local'},[legacy])).toBe(false);
 });
 it('does not present a failed probe as healthy',()=>{
  expect(score({ok:false,ms:2,folder:true,https:true,php:true,database:true})).toBe(40)
 });
 it('requires a new x64 ZIP and a user-supplied digest',()=>{
  const file='LocalDeck-2.4.0-Windows-x64.zip',hash='0'.repeat(64);
  expect(zipVersion(file,hash,'2.3.0')).toBe('2.4.0');
  expect(()=>zipVersion(file,hash,'2.4.0')).toThrow();
  expect(()=>zipVersion(file,'','2.3.0')).toThrow()
 })
})
