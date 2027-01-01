import path from 'node:path';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {mkdir,readdir,writeFile} from 'node:fs/promises';
import {plainPath,projectDatabases} from './removal-safety.js';
import {component,pack,unpack,readBounded,type Archive} from './capsule-format.js';
import {dump,freshDatabase,authentic} from './capsule-db.js';
import {capture} from './capsules.js';
import {phpExecutable} from './project-lab-php.js';
import {spawn,spawnSync} from 'node:child_process';
import type {RuntimeManager,SecretCodec} from './runtime.js';

const maxRows=10000;
const running=new WeakSet<RuntimeManager>();
const sha=(str:string)=>createHash('sha256').update(str).digest('hex');
const nameOK=(s:unknown):s is string=>typeof s==='string'&&/^[a-zA-Z0-9_$-]{1,64}$/.test(s);
const invalid=(message='Ongeldige selectie / Invalid selection'):never=>{throw new Error(message)};
const quote=(s:string)=>nameOK(s)?String.fromCharCode(96)+s+String.fromCharCode(96):invalid();
const value=(s:string)=>"CONVERT(X'"+Buffer.from(s).toString('hex')+"' USING utf8mb4)";
const changed='Gegevens zijn gewijzigd of niet beschikbaar. Vergelijk opnieuw. / Data changed or unavailable. Compare again.';
type Pair=[string,string];
type Change={id:string;kind:'missing'|'changed'|'extra'};
type Input=Record<string,unknown>;

export function differences(current:Pair[],saved:Pair[]){
 const now=new Map(current),before=new Map(saved),changes:Change[]=[];
 for(const [id,digest] of saved){
  if(now.get(id)!==digest)changes.push({id,kind:now.has(id)?'changed':'missing'});
 }
 for(const [id] of current)if(!before.has(id))changes.push({id,kind:'extra'});
 return changes;
}

function read(runtime:RuntimeManager,columns:string,tail=''):string[][]{
 const raw=runtime.mysqlInput('SET SESSION MAX_EXECUTION_TIME=12000; SELECT HEX(JSON_ARRAY('+columns+')) AS packet '+tail+';');
 if(!raw.trim())return [];
 const lines=raw.trim().split(/\r?\n/);
 if(lines.shift()!=='packet')invalid();
 return lines.map(line=>{
  if(!/^(?:[0-9a-f]{2})+$/i.test(line))invalid();
  const data=JSON.parse(Buffer.from(line,'hex').toString('utf8'));
  if(!Array.isArray(data))invalid();
  return data.map(String);
 });
}
function identify(runtime:RuntimeManager,dir:string){
 const [data,server]=read(runtime,'@@datadir,@@server_uuid')[0]||[];
 if(!data||path.resolve(data).toLowerCase()!==plainPath(path.join(dir,'mysql-data')).toLowerCase()||
     !/^[0-9a-f-]{36}$/i.test(server))invalid('Niet de lokale MySQL-server / Incorrect MySQL instance');
 return {data,server};
}
function catalogue(runtime:RuntimeManager,schema:string){
 const names=read(runtime,'TABLE_NAME',"FROM information_schema.TABLES WHERE TABLE_TYPE='BASE TABLE' AND TABLE_SCHEMA="+value(schema)+' ORDER BY TABLE_NAME LIMIT 5001');
 if(!names.length||names.length>5000||names.some(([n])=>!nameOK(n)))
  invalid('1–5000 tabellen met standaardnamen vereist / 1–5000 standard table names required');
 return names.map(([name])=>name);
}
async function trial<T>(runtime:RuntimeManager,copy:Archive,fn:(schema:string,tables:string[])=>T){
 const test=await freshDatabase(runtime,runtime.snapshot(),copy);
 try{
  const tables=catalogue(runtime,test.name);
  const entries=tables.map(t=>quote(test.name)+'.'+quote(t));
  for(let i=0;i<entries.length;i+=40){
   const chunk=entries.slice(i,i+40),report=runtime.mysqlInput('CHECK TABLE '+chunk.join(',')+' QUICK;');
   const lines=report.trim().split(/\r?\n/).slice(1);
   if(lines.length!==chunk.length||lines.some(r=>!/\tstatus\tOK$/i.test(r)))invalid('Tabelcontrole mislukt / Table check failed');
  }
  return fn(test.name,tables);
 }finally{test.rollback()}
}
function inspect(runtime:RuntimeManager,database:string,copy:string,table:string,identity:{data:string;server:string},point:string){
 const columns=(schema:string)=>read(runtime,
  'c.COLUMN_NAME,c.COLUMN_TYPE,c.COLUMN_KEY,c.DATA_TYPE,c.EXTRA,c.IS_NULLABLE,c.COLLATION_NAME',
  "FROM information_schema.COLUMNS c JOIN information_schema.TABLES t USING(TABLE_SCHEMA,TABLE_NAME) WHERE t.ENGINE='InnoDB' AND t.TABLE_TYPE='BASE TABLE' AND c.TABLE_SCHEMA="+value(schema)+' AND c.TABLE_NAME='+value(table)+' ORDER BY c.ORDINAL_POSITION LIMIT 101');
 const metadata=columns(database);
 const keys=metadata.filter(c=>c[2]==='PRI');
 if(!metadata.length||metadata.length>100||JSON.stringify(metadata)!==JSON.stringify(columns(copy))||
   metadata.some(c=>!nameOK(c[0])||/GENERATED COLUMN|(?:STORED|VIRTUAL) GENERATED|INVISIBLE/i.test(c[4]))||
   keys.length!==1||!/^(tinyint|smallint|mediumint|int|bigint)$/i.test(keys[0][3]))
  invalid('Vereist gelijke InnoDB-tabellen met één numerieke primaire sleutel en max. 100 gewone kolommen. / Requires matching InnoDB tables, one integer primary key and up to 100 ordinary columns.');
 const pk=quote(keys[0][0]),fields=metadata.map(c=>quote(c[0]));
 const source=quote(database)+'.'+quote(table),snapshot=quote(copy)+'.'+quote(table);
 const rowHash=(alias='')=>"SHA2(CONCAT_WS(':',"+fields.map(f=>"COALESCE(SHA2(CAST("+alias+f+" AS BINARY),256),'NULL')").join(',')+'),256)';
 const rows=(relation:string)=>{
  const items=read(runtime,'CAST('+pk+' AS CHAR),'+rowHash(),'FROM '+relation+' ORDER BY '+pk+' LIMIT '+(maxRows+1));
  if(items.length>maxRows)invalid('Max. 10.000 rijen per tabel / Up to 10,000 rows per table');
  if(items.some(([k,v])=>!(/^-?\d{1,20}$/.test(k)&&/^[a-f0-9]{64}$/.test(v))))invalid();
  return items as Pair[];
 };
 const now=rows(source),before=rows(snapshot);
 const fingerprint=(records:Pair[])=>sha(records.map(pair=>pair[1]).join(''));
 const liveDigest=fingerprint(now),backupDigest=fingerprint(before);
 const revision=sha(JSON.stringify([identity,point,database,table,metadata,liveDigest,backupDigest]));
 const changes=differences(now,before);
 const result={revision,table,key:keys[0][0],live:now.length,saved:before.length,changes};

 // The backup and preview are checked again under SERIALIZABLE locks. A duplicate-key error
 // aborts mysql --batch before any COMMIT. There is deliberately no DELETE or REPLACE.
 function apply(request:Input,safetyDigest:string){
  if(request.confirm!==true||request.revision!==revision||safetyDigest!==liveDigest)invalid(changed);
  const target=request.key;
  const selected=changes.filter(c=>c.kind!=='extra'&&(target===null||c.id===target));
  if(!selected.length)invalid(changed);
  const scope=target===null?'TRUE':'b.'+pk+'='+selected[0].id;
  const control=quote(copy)+'.'+quote('ldgate'+randomBytes(8).toString('hex'));
  // An aggregate and its row count must both match: never accept a truncated GROUP_CONCAT.
  const matches=(relation:string,records:Pair[],digest:string)=>
    "(SELECT COUNT(*)="+records.length+" AND SHA2(COALESCE(GROUP_CONCAT("+rowHash()+" ORDER BY "+pk+" SEPARATOR ''),''),256)="+value(digest)+' FROM '+relation+')';
  const guard=[
   'HEX(@@datadir)=HEX('+value(identity.data)+')','HEX(@@server_uuid)=HEX('+value(identity.server)+')',
   matches(source,now,liveDigest),matches(snapshot,before,backupDigest),
   "EXISTS(SELECT 1 FROM information_schema.TABLES WHERE ENGINE='InnoDB' AND TABLE_SCHEMA="+value(database)+' AND TABLE_NAME='+value(table)+')',
   'NOT EXISTS(SELECT 1 FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA='+value(database)+' AND EVENT_OBJECT_TABLE='+value(table)+')',
   'NOT EXISTS(SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE UNIQUE_CONSTRAINT_SCHEMA='+value(database)+' AND REFERENCED_TABLE_NAME='+value(table)+" AND UPDATE_RULE IN ('CASCADE','SET NULL','SET DEFAULT'))"
  ].join(' AND ');
  const statements=[
   "SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,NO_AUTO_VALUE_ON_ZERO'",
   'SET SESSION lock_wait_timeout=5','SET SESSION innodb_lock_wait_timeout=5','SET SESSION group_concat_max_len=1048576',
   'CREATE TEMPORARY TABLE '+control+' (n INT PRIMARY KEY) ENGINE=InnoDB','INSERT INTO '+control+' VALUES(1)',
   'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE','START TRANSACTION',
   'INSERT INTO '+control+' SELECT 1 FROM DUAL WHERE NOT COALESCE(('+guard+'),FALSE)'
  ];
  const fill=fields.filter(c=>c!==pk).map(c=>'a.'+c+'=b.'+c).join(',');
  if(fill)statements.push('UPDATE '+source+' AS a JOIN '+snapshot+' AS b ON a.'+pk+'=b.'+pk+' SET '+fill+' WHERE '+scope+' AND '+rowHash('a.')+'<>'+rowHash('b.'));
  statements.push('INSERT INTO '+source+' ('+fields.join(',')+') SELECT '+fields.map(c=>'b.'+c).join(',')+
   ' FROM '+snapshot+' AS b LEFT JOIN '+source+' AS a ON a.'+pk+'=b.'+pk+' WHERE a.'+pk+' IS NULL AND '+scope,
   'INSERT INTO '+control+' SELECT 1 FROM '+snapshot+' AS b LEFT JOIN '+source+' AS a ON a.'+pk+'=b.'+pk+
    ' WHERE '+scope+' AND (a.'+pk+' IS NULL OR '+rowHash('a.')+'<>'+rowHash('b.')+') LIMIT 1','COMMIT');
  // Ignore client preferences such as --force and disable reconnect: a failed guard (or a
  // disconnected transaction) must never be followed by unguarded autocommit statements.
  const state=runtime.snapshot(),mysql=state.services.find(s=>s.id==='mysql');
  if(!mysql?.pid||mysql.health!=='healthy'||mysql.status!=='running')throw new Error(changed);
  const tool=plainPath(path.join(state.settings.dataDirectory,'mysql','bin','mysql.exe'));
  const execution=spawnSync(tool,['--no-defaults','--no-login-paths','--batch','--binary-mode','--skip-reconnect',
   '--local-infile=0','--protocol=TCP','-h','127.0.0.1','-P',String(mysql.port),'-u','root'],{
    env:{...process.env,MYSQL_PWD:runtime.getDatabasePassword()},input:statements.join(';\n')+';',windowsHide:true,timeout:60000
   });
  if(execution.status!==0)invalid('Herstel niet bevestigd. Controleer de tabel, afhankelijkheden en andere schrijvers. / Restore unconfirmed. Check the table, constraints and concurrent writers.');
  return selected.length;
 }
 return {result,apply,liveDigest,backupDigest};
}

async function storeKey(dir:string,codec:SecretCodec,create:boolean){
 if(!codec.available())invalid('Windows-beveiliging niet beschikbaar / Windows protection unavailable');
 const file=plainPath(path.join(dir,'.key'));
 if(create){
  try{await writeFile(file,codec.encrypt(randomBytes(32).toString('hex')),{flag:'wx',mode:0o600})}
  catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error}
 }
 const key=codec.decrypt((await readBounded(file,16384)).toString());
 if(!/^[a-f0-9]{64}$/.test(key))invalid();
 return key;
}

// Migration is copy-first. It never removes the original, carries over the local CA,
// registers a route or executes untrusted website code. Keep the existing foreign SQL policy.
export async function move230(runtime:RuntimeManager,request:Input,destination:string){
 if(running.has(runtime))invalid('Herstelproef bezig / Restore test in progress');
 running.add(runtime);
 try{
  const state=runtime.snapshot(),project=state.projects.find(p=>p.id===request.projectId);
  if(!project||state.settings.privacyMode||state.settings.simulationMode||request.confirm!==true)throw new Error('Controleer de selectie / Check your selection');
  const password=request.password;
  if(typeof password!=='string'||password.trim().length<12||password.length>512)throw new Error('Wachtzin: 12–512 tekens / Passphrase: 12–512 characters');
  const file=plainPath(destination);
  if(!component(path.basename(file))||path.extname(file).toLowerCase()!=='.localdeck')invalid();
  for(const root of [state.settings.projectsDirectory,state.settings.dataDirectory,...state.projects.map(p=>p.path)]){
   const relative=path.relative(root,file);
   if(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep))
    invalid('Bewaar de verhuiskopie buiten de werkruimte / Save outside the workspace');
  }
  const {databaseNames,sharedDatabases}=projectDatabases(state,[project],new Set([project.id]));
  if(databaseNames.length>1||sharedDatabases.length)invalid('Gedeelde of meerdere databases: verplaats de hele werkruimte. / Shared or multiple databases: migrate the whole workspace.');
  const copy=await capture(runtime,state,project.id);
  if(copy.info.database!==databaseNames[0])invalid(changed);
  const bytes=await pack(copy,password);
  const check=await unpack(bytes,password);
  if(check.files.size!==copy.files.size||JSON.stringify(check.info)!==JSON.stringify(copy.info))invalid(changed);
  for(const [key,body] of copy.files){
   const verified=check.files.get(key);
   if(body===null?verified!==null:(!verified||!body.equals(verified)))invalid(changed);
  }
  const webRoot='site/'+(check.info.root?check.info.root+'/':'');
  if(![...check.files].some(([name,body])=>body?.length&&name.startsWith(webRoot)))invalid('Lege website / Empty site');
  const index=check.files.get(webRoot+'index.php');
  if(index){
   const php=plainPath(phpExecutable(state.settings.dataDirectory,project.phpVersion));
   // Syntax check via stdin: no evaluation, configuration, working copy or external network.
   await new Promise<void>((resolve,reject)=>{
    const child=spawn(php,['-n','-l'],{windowsHide:true,cwd:path.dirname(php),timeout:10000,stdio:['pipe','ignore','ignore']});
    const fail=()=>reject(new Error('PHP-controle van index.php mislukt / PHP syntax check of index.php failed'));
    child.stdin.once('error',()=>child.kill());child.once('error',fail);
    child.once('close',code=>code===0&&child.stdin.writableFinished?resolve():fail());
    child.stdin.end(index);
   });
  }
  const tables=check.info.database?await trial(runtime,check,(_,list)=>list.length):0;
  try{await writeFile(plainPath(file),bytes,{flag:'wx',mode:0o600})}
  catch{invalid('Kies een nieuwe, schrijfbare locatie / Choose a new writable destination')}
  const saved=await readBounded(file);
  if(!saved.equals(bytes))invalid('Schijfcontrole mislukt. Gebruik deze kopie niet. / Disk verification failed. Do not use this copy.');
  return {file,files:check.files.size,bytes:saved.length,sha256:createHash('sha256').update(saved).digest('hex'),
    database:copy.info.database,transfer:true,tables,indexChecked:!!index};
 }finally{running.delete(runtime)}
}

export async function runData230(runtime:RuntimeManager,request:Input,codec:SecretCodec){
 if(running.has(runtime))invalid('Herstelproef bezig / Restore test in progress');
 running.add(runtime);
 try{
  const state=runtime.snapshot(),db=state.databases.find(d=>d.id===request?.databaseId);
  const mysql=state.services.find(s=>s.id==='mysql');
  if(state.settings.simulationMode||state.settings.privacyMode||mysql?.status!=='running'||mysql.health!=='healthy'||!mysql.pid)
   invalid('Start lokale MySQL en schakel privacymodus uit / Start local MySQL and turn off privacy mode');
  if(!db||!/^[a-z0-9_][a-z0-9_-]{0,63}$/i.test(db.name)||/^(mysql|sys|information_schema|performance_schema)$/i.test(db.name))
   throw new Error('Kies een eigen database / Select an application database');
  const data=state.settings.dataDirectory,dir=plainPath(path.join(data,'time-machine','db-230'));
  const name=db.name,identity=identify(runtime,data),prefix=name+'--';
  const valid=(id:unknown):id is string=>typeof id==='string'&&id.startsWith(prefix)&&/^\d{13}-[a-f0-9-]{36}\.lddb$/.test(id.slice(prefix.length));
  const list=async()=>{
   const ids=await readdir(dir).catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return [] as string[];throw e});
   return ids.filter(valid).sort().reverse().map(id=>({id,created:Number(id.slice(prefix.length,prefix.length+13))}));
  };
  if(request.action==='list')return {points:await list()};
  const open=async(id:string)=>{
   if(!valid(id))invalid();
   const payload=await readBounded(plainPath(path.join(dir,id)));
   const copy=await unpack(payload,await storeKey(dir,codec,false));
   if(copy.info.database!==name||copy.info.name!==id||!await authentic(data,copy))invalid('Onbekende databasebron / Unknown database origin');
   return copy;
  };
  const rehearse=async<T>(id:string,fn:(schema:string,tables:string[])=>T)=>trial(runtime,await open(id),fn);
  const create=async(table?:string)=>{
   const id=prefix+Date.now()+'-'+randomUUID()+'.lddb';
   const {sql,proof}=await dump(runtime,runtime.snapshot(),name);
   const archive:Archive={info:{name:id,database:name,root:'',php:'8.5',extensions:[],created:new Date().toISOString(),template:'custom',proof},
     files:new Map([['mysql.sql',sql]])};
   await mkdir(dir,{recursive:true});
   const raw=await pack(archive,await storeKey(dir,codec,true));
   await writeFile(plainPath(path.join(dir,id)),raw,{flag:'wx',mode:0o600});
   return rehearse(id,(schema,tables)=>({id,tables,digest:table?inspect(runtime,name,schema,table,identity,id).backupDigest:''}));
  };
  if(request.action==='save'){
   const {id,tables}=await create();
   return {id,tables,points:await list()};
  }
  const id=request.point;
  if(!valid(id))throw new Error('Kies een herstelpunt / Choose a restore point');
  if(request.action==='verify')return rehearse(id,(_,tables)=>({id,tables}));
  const table=request.table;
  if(!nameOK(table))throw new Error('Kies een tabel / Select a table');
  const review=(schema:string,tables:string[])=>{
   if(!tables.includes(table))invalid();
   return inspect(runtime,name,schema,table,identity,id);
  };
  if(request.action==='compare')return rehearse(id,(schema,tables)=>review(schema,tables).result);
  if(request.action!=='restore'||request.confirm!==true||typeof request.revision!=='string')invalid();
  await rehearse(id,(schema,tables)=>{
   const {result}=review(schema,tables);
   if(result.revision!==request.revision||!result.changes.some(c=>c.kind!=='extra'&&(request.key===null||request.key===c.id)))invalid(changed);
  });
  const safety=await create(table);
  const count=await rehearse(id,(schema,tables)=>{
   const current=runtime.snapshot();
   if(current.settings.privacyMode||!current.databases.some(d=>d.id===db.id&&d.name===name)||identify(runtime,data).server!==identity.server)invalid(changed);
   return review(schema,tables).apply(request,safety.digest);
  });
  return {count,safety:safety.id,points:await list()};
 }finally{running.delete(runtime)}
}
