import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import path from 'node:path';
import {it,expect} from 'vitest';
import {canResumeMysql,readMysqlSession,saveMysqlSession} from './mysql-session.js';

it('resumes only a proven previous listener from this installation and this data directory',()=>{
 const base=path.resolve('.validation');
 mkdirSync(base,{recursive:true});
 const dir=mkdtempSync(path.join(base,'mysql-session-'));
 try{
  const data=path.join(dir,'mysql-data'),port=3308;
  const owner={pid:53812,address:'127.0.0.1',creationTicks:'638000000000000123',path:path.join(dir,'mysql','bin','mysqld.exe')};
  mkdirSync(data);
  saveMysqlSession(dir,port,1,owner);
  expect(readMysqlSession(dir)).toBeUndefined();
  saveMysqlSession(dir,port,owner.pid,owner);
  const session=readMysqlSession(dir)!;
  const matches=(change:Partial<typeof owner>={},p=port)=>canResumeMysql(dir,session,p,{...owner,...change});
  expect(matches()).toBe(false);
  const file=path.join(data,'test.pid');
  writeFileSync(file,'1');
  expect(matches()).toBe(false);
  writeFileSync(file,String(owner.pid)+'\r\n');
  expect(matches()).toBe(true);
  for(const entry of [{pid:1},{address:'0.0.0.0'},{creationTicks:'638000000000000124'},
    {creationTicks:undefined},{path:path.join(base,'other','mysql','bin','mysqld.exe')}]){
    expect(matches(entry)).toBe(false);
  }
  expect(matches({},33060)).toBe(false);
  writeFileSync(path.join(data,'other.pid'),'2');
  expect(matches()).toBe(false);
  writeFileSync(path.join(dir,'mysql-session.json'),'{');
  expect(readMysqlSession(dir)).toBeUndefined();
 }finally{rmSync(dir,{recursive:true})}
});
