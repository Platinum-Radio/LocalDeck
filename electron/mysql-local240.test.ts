import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {localMysqlProfile} from './service240.js';

it('keeps X on loopback for older app and service profiles without changing ports or data',()=>{
 const legacy='\uFEFF[mysqld]\r\ndatadir=D:/LocalDeck/runtime/mysql-data\r\nport=3308\r\nbind-address=127.0.0.1\r\n[client]\r\nport=3308\r\nuser=root\r\n';
 const upgraded=localMysqlProfile(legacy);
 expect(upgraded).toBe(legacy.replace('[mysqld]','[mysqld]\r\nmysqlx-bind-address=127.0.0.1'));
 expect(localMysqlProfile(upgraded)).toBe(upgraded);
 for(const script of ['electron/runtime.ts','scripts/manage-services.ps1']){
  const launch=readFileSync(script,'utf8').split('\n').find(line=>line.includes('--defaults-file=')&&line.includes('--console'));
  expect(launch).toContain('--mysqlx-bind-address=127.0.0.1');
  expect(launch).toContain('--bind-address=127.0.0.1');
 }
});
it('keeps X disabled on new profiles and only edits the server section in old profiles',()=>{
 for(const profile of ['[mysqld]\nmysqlx=OFF\n','[mysqld]\nskip-mysqlx\n','[client]\nport=3308\n']){
  expect(localMysqlProfile(profile)).toBe(profile);
 }
 const profile='[mysqld]\n mysqlx_bind_address = * # X\nmysqlx-port=33061\n[client]\nmysqlx-bind-address=example\n';
 expect(localMysqlProfile(profile)).toBe(profile.replace('*','127.0.0.1'));
});
