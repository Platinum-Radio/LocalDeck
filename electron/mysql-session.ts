import {lstatSync,readFileSync,readdirSync,renameSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {matchesServiceOwner,type WindowsPortOwner} from './service-monitor.js';

// Keep only the identity of a listener we started and verified. PIDs alone
// are reusable, and the same executable may also serve a different data dir.
export interface MysqlSession {
  pid:number;
  port:number;
  creationTicks:string;
}

const sessionPath=(dir:string)=>path.join(dir,'mysql-session.json');
const executable=(dir:string)=>path.join(dir,'mysql','bin','mysqld.exe');

export function readMysqlSession(dir:string):MysqlSession|undefined {
  try{
    const file=sessionPath(dir),stat=lstatSync(file);
    if(!stat.isFile()||stat.size>512)return;
    const saved=JSON.parse(readFileSync(file,'utf8'));
    if(Number.isSafeInteger(saved?.pid)&&saved.pid>0&&Number.isInteger(saved.port)&&saved.port>0&&saved.port<=65535
      &&typeof saved.creationTicks==='string'&&/^[1-9]\d{16,18}$/.test(saved.creationTicks))return saved;
  }catch{/* No verified previous launch. */}
}

export function matchesMysqlSession(dir:string,session:MysqlSession,owner?:WindowsPortOwner){
  return owner?.pid===session.pid&&owner.creationTicks===session.creationTicks&&
    matchesServiceOwner(owner,executable(dir),session.pid);
}

export function mysqlPidMatches(dir:string,pid:number){
  const data=path.join(dir,'mysql-data');
  try{
    if(!lstatSync(data).isDirectory())return false;
    const files=readdirSync(data).filter(name=>/\.pid$/i.test(name));
    if(files.length!==1)return false;
    const file=path.join(data,files[0]),stat=lstatSync(file);
    return stat.isFile()&&stat.size<=32&&readFileSync(file,'utf8').trim()===String(pid);
  }catch{return false}
}

export function canResumeMysql(dir:string,session:MysqlSession,port:number,owner?:WindowsPortOwner){
  return session.port===port&&owner?.address==='127.0.0.1'&&matchesMysqlSession(dir,session,owner)
    &&mysqlPidMatches(dir,session.pid);
}

export function saveMysqlSession(dir:string,port:number,spawnPid:number,owner:WindowsPortOwner){
  if(!spawnPid||!matchesServiceOwner(owner,executable(dir),spawnPid)||!owner.creationTicks||owner.address!=='127.0.0.1')return;
  const session:MysqlSession={port,pid:owner.pid,creationTicks:owner.creationTicks};
  const file=sessionPath(dir),temp=file+'.'+randomUUID()+'.tmp';
  writeFileSync(temp,JSON.stringify(session),{flag:'wx'});
  renameSync(temp,file);
}
