import {it,expect} from 'vitest';
import {devInstallers,devReleases} from './application-dev.js';
import type {Setup} from './application-setup.js';

it('matches every developer recipe to one pinned HTTPS release',()=>{
 expect(Object.keys(devInstallers).sort()).toEqual(Object.keys(devReleases).sort());
 for(const entry of Object.values(devReleases)){
  expect(entry.source).toMatch(/^https:\/\//);
  expect(entry.sha).toMatch(/^[a-f0-9]{64}$/);
  expect(entry.size).toBeGreaterThan(0);
 }
});
it('rejects external destinations and privileged database accounts before executing PHP',async()=>{
 const sample:Setup={url:'https://demo.localhost:9900/',title:'Example',username:'demo',password:'fake-admin-test',email:'demo@example.test',
  database:'localapp',dbUser:'appuser',port:3308,dbPassword:'fake-database-test',php:'php.exe',directory:'',destination:'',privateDirectory:''};
 for(const fn of Object.values(devInstallers)){
  for(const partial of [{url:'https://example.org/'},{dbUser:'root'},{database:'mysql'},{port:0}]){
   await expect(fn({...sample,...partial})).rejects.toThrow('Ongeldig project');
  }
 }
});
