import {execFile,spawn} from 'node:child_process';
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import type {RuntimeManager} from './runtime.js';
import type {AppState} from './types.js';
import {plainPath} from './removal-safety.js';
import {readBounded,type Archive} from './capsule-format.js';

const run=promisify(execFile);
const limit=128*1024**2;

// Knowing a portable capsule's passphrase does not authorize running its SQL.
// Only a dump generated on this installation may enter a fresh database.
async function proof(data:string,db:string,sql:Buffer,create:boolean){
  const file=plainPath(path.join(data,'.capsule-origin-v1'));
  if(create){
    const seed=randomBytes(32);
    try { await writeFile(file,seed,{flag:'wx',mode:0o600}); }
    catch(error){ if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error; }
    finally { seed.fill(0); }
  }
  let key:Buffer;
  try { key=await readBounded(file,32); }
  catch(error){
    if(!create && (error as NodeJS.ErrnoException).code==='ENOENT')return;
    throw error;
  }
  try{
    if(key.length!==32)throw new Error('Controlebestand beschadigd / Invalid local trust key');
    return createHmac('sha256',key).update('LDCP1:'+db+'\0').update(sql).digest();
  }finally{key.fill(0)}
}

export async function authentic(data:string,copy:Archive){
  const bytes=copy.files.get('mysql.sql'),tag=copy.info.proof;
  if(!bytes||!copy.info.database)return false;
  if(typeof tag!=='string'||!/^[a-f0-9]{64}$/.test(tag))return false;
  const local=await proof(data,copy.info.database,bytes,false);
  return !!local&&timingSafeEqual(local,Buffer.from(tag,'hex'));
}

async function connection(runtime:RuntimeManager,state:AppState){
  const mysql=state.services.find(s=>s.id==='mysql'),data=state.settings.dataDirectory;
  if(state.settings.simulationMode||mysql?.status!=='running'||mysql.health!=='healthy')
    throw new Error('Start eerst LocalDeck MySQL / Start LocalDeck MySQL first');
  const exe=plainPath(path.join(data,'mysql','bin','mysql.exe'));
  const flags=['--no-defaults','--protocol=TCP','-h','127.0.0.1','-P',String(mysql.port)];
  const env={...process.env,MYSQL_PWD:runtime.getDatabasePassword()};
  const check=await run(exe,[...flags,'-u','root','-N','-e','SELECT REPLACE(@@datadir,CHAR(92),CHAR(47))'],{windowsHide:true,env,timeout:10000});
  if(!check.stdout.trim()||path.resolve(check.stdout.trim()).toLowerCase()!==plainPath(path.join(data,'mysql-data')).toLowerCase())
    throw new Error('Verkeerde MySQL-server / This server is not part of this installation');
  return {flags,env,exe,port:mysql.port};
}

export async function dump(runtime:RuntimeManager,state:AppState,name:string){
  if(!/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,63}$/.test(name)||/^(mysql|sys|information_schema|performance_schema)$/i.test(name))
    throw new Error('Ongeldige database / Invalid database');
  const {flags,env,exe}=await connection(runtime,state);
  // No routines, views with DEFINER, events or triggers under the automation account.
  const check=['VIEWS','ROUTINES','TRIGGERS','EVENTS'].map((table,i)=>
    'SELECT COUNT(*) FROM information_schema.'+table+' WHERE '+['TABLE_SCHEMA','ROUTINE_SCHEMA','TRIGGER_SCHEMA','EVENT_SCHEMA'][i]+"='"+name+"'").join(' UNION ALL ');
  const objects=await run(exe,[...flags,'-u','root','-N','-e',check],{windowsHide:true,env,timeout:20000});
  if(!/^0\s+0\s+0\s+0$/.test(objects.stdout.trim()))
    throw new Error('Alleen tabellen; geen views, routines, events of triggers / Tables only; no views, routines, events or triggers');
  const tool=plainPath(path.join(path.dirname(exe),'mysqldump.exe'));
  const sql=await run(tool,[...flags,'-u','root','--single-transaction','--skip-triggers','--skip-add-locks','--skip-add-drop-table','--skip-comments','--no-tablespaces','--set-gtid-purged=OFF','--hex-blob',name],
    {windowsHide:true,env,timeout:120000,encoding:'buffer',maxBuffer:limit})
    .then(({stdout})=>stdout).catch(()=>{throw new Error('MySQL-export mislukt (max. 128 MiB) / MySQL export failed (128 MiB limit)')});
  if(!sql.length)throw new Error('Lege export / Empty export');
  return {sql,proof:(await proof(state.settings.dataDirectory,name,sql,true))!.toString('hex')};
}

export async function freshDatabase(runtime:RuntimeManager,state:AppState,copy:Archive){
  const sql=copy.files.get('mysql.sql');
  if(!sql||sql.length>limit||!await authentic(state.settings.dataDirectory,copy))
    throw new Error('Onbekende databasebron / Unknown database origin');
  const {flags,exe,port}=await connection(runtime,state);
  const suffix=randomBytes(7).toString('hex');
  const name='ldtest'+suffix,user='ldu'+suffix,password=randomBytes(32).toString('hex')+'aA1!';
  const db=runtime.createDatabase(name).databases.find(d=>d.name===name);
  if(!db)throw new Error('Database niet gemaakt / Could not create isolated database');
  let account=false;
  function rollback(){
    try{if(account)runtime.deleteDatabaseUser(user)}
    finally{runtime.deleteDatabase(db!.id,false)}
  }
  try{
    runtime.createTimeMachineUser(db.id,user,password);account=true;
    await new Promise<void>((resolve,reject)=>{
      const child=spawn(exe,[...flags,'--binary-mode','--local-infile=0','--skip-reconnect','-u',user,name],
        {windowsHide:true,stdio:['pipe','ignore','ignore'],env:{...process.env,MYSQL_PWD:password},timeout:120000});
      const fail=()=>reject(new Error('Herstel in nieuwe database mislukt / Restore to separate database failed'));
      child.stdin.once('error',()=>child.kill());child.once('error',fail);
      child.once('close',code=>code===0&&child.stdin.writableFinished?resolve():fail());
      child.stdin.end(sql);
    });
    return {name,user,password,port,rollback};
  }catch(e){rollback();throw e}
}
