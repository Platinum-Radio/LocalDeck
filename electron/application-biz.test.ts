import {it,expect} from 'vitest';
import {bizInstallers,bizReleases} from './application-biz.js';
import {randomBytes} from 'node:crypto';
import path from 'node:path';

it('matches every business installer to a pinned official ZIP and rejects unprepared sites',async()=>{
 expect(Object.keys(bizReleases).sort()).toEqual(Object.keys(bizInstallers).sort());
 for(const entry of Object.values(bizReleases)){
  expect(entry.sha).toMatch(/^[a-f0-9]{64}$/);
  expect(new URL(entry.source).protocol).toBe('https:');
  expect(entry.size).toBeGreaterThan(1_000_000);
  expect(entry.prefix).not.toContain('..');
 }
 const fixture={php:process.execPath,directory:path.resolve('electron'),url:'https://demo.localhost/site/',title:'Demo',
  email:'test@example.test',username:'editor',password:randomBytes(20).toString('hex'),database:'demo',dbUser:'root',
  dbPassword:'',port:27513,destination:'',privateDirectory:''};
 for(const fn of Object.values(bizInstallers)){
  await expect(fn(fixture)).rejects.toThrow();
  await expect(fn({...fixture,password:''})).rejects.toThrow('wachtwoord');
 }
});
