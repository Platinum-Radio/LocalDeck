import path from 'node:path';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {lstatSync,createReadStream} from 'node:fs';
import {open} from 'node:fs/promises';
import {plainPath,projectDatabases} from './removal-safety.js';
import type {RuntimeManager} from './runtime.js';

const unsafe=(s:string):never=>{throw Error('MySQL · '+s)};
const dbName=(s:string)=>typeof s==='string'&&/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,63}$/.test(s)
 &&!/^(mysql|sys|information_schema|performance_schema|ndbinfo|ldtest[a-f0-9]{14})$/i.test(s);
const tick=String.fromCharCode(96);
const quote=(s:string)=>tick+s+tick;
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const privilegeMap:Record<string,string>={
 Select:'SELECT',Insert:'INSERT',Update:'UPDATE',Delete:'DELETE',Create:'CREATE',Drop:'DROP',References:'REFERENCES',
 Index:'INDEX',Alter:'ALTER',Create_tmp_table:'CREATE TEMPORARY TABLES',Lock_tables:'LOCK TABLES',
 Create_view:'CREATE VIEW',Show_view:'SHOW VIEW',Create_routine:'CREATE ROUTINE',Alter_routine:'ALTER ROUTINE',
 Execute:'EXECUTE',Event:'EVENT',Trigger:'TRIGGER'
};
const columns=Object.keys(privilegeMap);
type Account={account:string;privileges:string;scope:string};
type Context=ReturnType<typeof connection>;
type Schema={charset:string;collation:string};

function ownership(runtime:RuntimeManager,from:string,to:string){
 if(!dbName(from)||!dbName(to)||to!==to.toLowerCase()||from.toLowerCase()===to.toLowerCase())
  unsafe('Kies twee verschillende, geldige namen voor lokale projectdatabases.');
 const state=runtime.snapshot();
 const matches=(name:string,ref?:string)=>!!ref&&ref.toLowerCase()===name.toLowerCase();
 const links=(name:string)=>state.projects.filter(p=>{
  const env=p.profile?.env;
  if(matches(name,p.profile?.databaseName)||matches(name,env?.DB_DATABASE)||p.linkedDatabases?.some(d=>matches(name,d.name)))return true;
  try{return matches(name,decodeURIComponent(new URL(env?.DATABASE_URL||'').pathname.slice(1)))}catch{return false}
 });
 const source=links(from);
 if(source.length!==1||links(to).length||state.branchEnvironments.some(b=>matches(to,b.databaseName)||matches(from,b.databaseName)))
  unsafe('Database gedeeld, niet gekoppeld of bestemd voor een ander project.');
 const association=projectDatabases(state,source,new Set([source[0].id]));
 if(association.sharedDatabases.length||!association.databaseNames.some(n=>matches(from,n)))
  unsafe('Geen exclusieve lokale databasekoppeling.');
 const mysql=state.services.find(s=>s.id==='mysql');
 if(state.settings.simulationMode||mysql?.status!=='running'||mysql.health!=='healthy'||!mysql.pid)
  return unsafe('Start eerst LocalDeck MySQL.');
 return {port:mysql.port,dir:state.settings.dataDirectory,sites:state.settings.projectsDirectory};
}

function connection(runtime:RuntimeManager,from:string,to:string){
 const {port,dir,sites}=ownership(runtime,from,to);
 const bin=plainPath(path.join(dir,'mysql','bin'));
 const exe=plainPath(path.join(bin,'mysql.exe'));
 const flags=['--no-defaults','--no-login-paths','--protocol=TCP','-h','127.0.0.1','-P',String(port),'-u','root'];
 const options={cwd:bin,env:{...process.env,MYSQL_PWD:runtime.getDatabasePassword()},windowsHide:true,timeout:30000,maxBuffer:16*1024**2};
 const run=(input:string)=>{
  try{
   return execFileSync(exe,[...flags,'--binary-mode','--skip-reconnect','--connect-timeout=5','-NB','--raw'],
    {...options,input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
  }catch{return unsafe('Opdracht niet voltooid. Controleer MySQL, open verbindingen en rechten.')}
 };
 const identity=JSON.parse(run("SELECT JSON_ARRAY(@@datadir,@@server_uuid,@@port,@@partial_revokes);"));
 if(!Array.isArray(identity)||path.resolve(identity[0]).toLowerCase()!==plainPath(path.join(dir,'mysql-data')).toLowerCase()||
   !/^[0-9a-f-]{36}$/i.test(identity[1])||identity[2]!==port||Number(identity[3])!==0)
  unsafe('Onbekende MySQL-server of niet-ondersteunde rechtenconfiguratie.');
 // Each client is non-interactive and stops at the first SQL error. Never continue
 // a multi-step migration on a replacement process bound to the same port.
 const guard=(condition:string)=>"SET @ld_ok=IF(("+condition+"),'DO 0','STOP'); PREPARE ld_check FROM @ld_ok; EXECUTE ld_check; DEALLOCATE PREPARE ld_check;\n";
 const prelude="SET SESSION lock_wait_timeout=6; SET SESSION innodb_lock_wait_timeout=6; SET SESSION max_execution_time=12000;\n"+
   guard("@@server_uuid='"+identity[1]+"' AND @@port="+port+" AND @@partial_revokes=0");
 const sql=(input:string)=>run(prelude+input);
 const dump=async(file:string,header:string,footer:string)=>{
  const tool=plainPath(path.join(bin,'mysqldump.exe'));
  const output=await open(file,'wx',0o600);
  const digest=createHash('sha256');
  try{
   await output.writeFile(header);digest.update(header);
   const proc=spawn(tool,[...flags,'--single-transaction','--skip-comments','--skip-add-locks',
    '--skip-add-drop-table','--skip-triggers','--no-tablespaces','--set-gtid-purged=OFF','--hex-blob','--order-by-primary',from],
    {cwd:bin,env:options.env,windowsHide:true,timeout:120000,stdio:['ignore','pipe','ignore']});
   let size=0;
   const closed=once(proc,'close').then(([code])=>code,()=>-1);
   try{
    for await(const chunk of proc.stdout){
     size+=chunk.length;
     if(size>256*1024**2)unsafe('Te grote SQL-back-up.');
     digest.update(chunk);
     await output.writeFile(chunk);
    }
    if(await closed!==0||!size)unsafe('Onvolledige SQL-back-up.');
   }finally{
    if(proc.exitCode===null&&proc.signalCode===null)proc.kill();
   }
   await output.writeFile(footer);digest.update(footer);
   await output.sync();
  }catch{return unsafe('SQL-back-up mislukt (maximaal 256 MiB).')}
  finally{await output.close()}
  const after=createHash('sha256');
  for await(const chunk of createReadStream(plainPath(file)))after.update(chunk);
  if(digest.digest('hex')!==after.digest('hex'))unsafe('SQL-back-up is gewijzigd.');
 };
 return {sql,guard,from,to,dump,sites};
}

function inspect(c:Context){
 const {from,to}=c;
 const pair="IN ('"+from+"','"+to+"')";
 const checks=[
   'information_schema.views WHERE table_schema '+pair,
   'information_schema.routines WHERE routine_schema '+pair,
   'information_schema.events WHERE event_schema '+pair,
   'information_schema.triggers WHERE trigger_schema '+pair,
   'information_schema.view_table_usage WHERE table_schema '+pair,
   'information_schema.key_column_usage WHERE referenced_table_schema IS NOT NULL AND referenced_table_schema<>table_schema AND (table_schema '+pair+' OR referenced_table_schema '+pair+')',
   'mysql.tables_priv WHERE db '+pair,'mysql.columns_priv WHERE db '+pair,'mysql.procs_priv WHERE db '+pair,
   'information_schema.processlist WHERE id<>CONNECTION_ID() AND db '+pair
 ];
 const raw=c.sql(
   "SELECT JSON_ARRAY('db',SCHEMA_NAME,DEFAULT_CHARACTER_SET_NAME,DEFAULT_COLLATION_NAME,DEFAULT_ENCRYPTION) FROM information_schema.schemata WHERE schema_name "+pair+";\n"+
   "SELECT JSON_ARRAY('table',table_schema,table_name,engine,table_type) FROM information_schema.tables WHERE table_schema "+pair+" ORDER BY table_name LIMIT 5001;\n"+
   "SELECT JSON_ARRAY('grant',db,user,host,Grant_priv,"+columns.map(k=>k+'_priv').join(',')+
   ",(SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name LIKE d.db),('"+from+"' LIKE d.db AND '"+to+"' LIKE d.db)) FROM mysql.db d WHERE '"+from+"' LIKE d.db OR '"+to+"' LIKE d.db ORDER BY user,host,db;\n"+
   "SELECT JSON_ARRAY('blocked',"+checks.map(sub=>'(SELECT COUNT(*) FROM '+sub+')').join(',')+");"
 );
 const schemas=new Map<string,Schema>();
 const tables:Record<string,string[]>={ [from]:[],[to]:[] };
 const accounts:Record<string,Account[]>={ [from]:[],[to]:[] };
 let verified=false;
 for(const line of raw.split(/\r?\n/)){
  const [kind,key,a,b,x,...rest]=JSON.parse(line).map(String);
  if(kind==='db'){
   if(!/^\w+$/.test(a)||!/^\w+$/.test(b)||x!=='NO'||key!==from&&key!==to)unsafe('Onbekend databaseformaat, hoofdletters of encryptie.');
   schemas.set(key,{charset:a,collation:b});
  }else if(kind==='table'){
   if(x==='VIEW')unsafe('Views kunnen niet automatisch tussen databases worden verplaatst.');
   if(b!=='InnoDB'||x!=='BASE TABLE'||!/^[A-Za-z0-9_$-]{1,64}$/.test(a))
    unsafe('Alleen gewone InnoDB-tabellen met standaardnamen worden ondersteund.');
   tables[key].push(a);
  }else if(kind==='grant'){
   const pattern=key.replace(/\\_/g,'_');
   if((pattern!==from&&pattern!==to)||!/^[a-zA-Z0-9_.-]{1,32}$/.test(a)||!['127.0.0.1','localhost','::1'].includes(b)||
      x!=='N'||rest.length!==columns.length+2||!['0','false'].includes(rest.pop()!)||rest.pop()!=='1'||!rest.every((x:string)=>x==='Y'||x==='N'))
     unsafe('Alleen lokale, niet-gedeelde rechten per database kunnen mee verhuizen.');
   const account="'"+a+"'@'"+b+"'";
   const privileges=columns.filter((_,i)=>rest[i]==='Y').map(k=>privilegeMap[k]).join(', ');
   if(!privileges||accounts[pattern].some(g=>g.account===account))unsafe('Onduidelijke databaserechten.');
   accounts[pattern].push({account,privileges,scope:key});
  }else if(kind==='blocked'){
   if([key,a,b,x,...rest].some(n=>n!=='0'))unsafe('Sluit actieve databaseverbindingen. Views, routines, triggers, events, externe relaties en rechten per tabel worden niet ondersteund.');
   verified=true;
  }else unsafe('Onbekend antwoord van MySQL.');
 }
 if(!verified||tables[from].length+tables[to].length>5000)unsafe('Onvolledig overzicht of meer dan 5000 tabellen.');
 return {schemas,tables,accounts};
}

function source(c:Context){
 const {from,to}=c,check=inspect(c);
 const schema=check.schemas.get(from);
 if(!schema||check.schemas.has(to)||check.accounts[to].length) return unsafe('Bron ontbreekt of doeldatabase bestaat al.');
 return {schema,tables:check.tables[from],accounts:check.accounts[from]};
}
export async function inspectRenameDb(runtime:RuntimeManager,from:string,to:string){
 const plan=source(connection(runtime,from,to));
 return {tables:plan.tables.length,accounts:plan.accounts.length};
}
function rename(c:Context,tables:string[],from:string,to:string){
 if(tables.length)c.sql('RENAME TABLE '+tables.map(t=>quote(from)+'.'+quote(t)+' TO '+quote(to)+'.'+quote(t)).join(', ')+';');
}
const grant=(g:Account)=>'GRANT '+g.privileges+' ON '+quote(g.scope)+'.* TO '+g.account+';';
const revoke=(g:Account)=>'REVOKE '+g.privileges+' ON '+quote(g.scope)+'.* FROM '+g.account+';';

function dropEmpty(c:Context,db:string){
 const check=inspect(c);
 if(check.tables[db].length||check.accounts[db].length)unsafe('De tijdelijke database is niet meer leeg en blijft bewaard.');
 // Match the exact, empty schema on the same connection immediately before DROP.
 const empty=['tables','routines','events','triggers'].map((table,i)=>
   'NOT EXISTS(SELECT 1 FROM information_schema.'+table+' WHERE '+['table','routine','event','trigger'][i]+"_schema='"+db+"')").join(' AND ');
 c.sql(c.guard(empty)+'DROP DATABASE '+quote(db)+';');
}

// LocalDeck stores database identity and the project binding. The calling
// transaction updates those only after this step and calls finish() last.
export async function moveRenameDb(runtime:RuntimeManager,from:string,to:string,backupDir:string){
 const c=connection(runtime,from,to),plan=source(c);
 const safe=plainPath(backupDir);
 if(!lstatSync(safe).isDirectory()||[c.sites,...runtime.snapshot().projects.map(p=>p.path)].some(root=>{
   const rel=path.relative(root,safe);
   return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
 }))unsafe('Bewaar de databaseback-up in een privémap buiten de websites.');
 const definition=' CHARACTER SET '+plan.schema.charset+' COLLATE '+plan.schema.collation+';';
 const backup=plainPath(path.join(safe,'database-'+from+'.sql'));
 await c.dump(backup,'CREATE DATABASE '+quote(from)+definition+'\nUSE '+quote(from)+';\n','\n'+plan.accounts.map(grant).join('\n')+'\n');
 ownership(runtime,from,to);
 if(!same(plan,source(c)))unsafe('De database is gewijzigd tijdens de back-up.');

 // MySQL treats unescaped underscores in a database GRANT as wildcards.
 // Keep passwords and identities unchanged; new grants match only the literal name.
 const grants=plan.accounts.map(row=>({...row,scope:to.replaceAll('_','\\_')}));
 let done=false;
 const moved=()=>{
  const {schemas,tables,accounts}=inspect(c);
  if(!same(schemas.get(from),plan.schema)||!same(schemas.get(to),plan.schema)||tables[from].length||
     !same(tables[to],plan.tables)||accounts[from].length||!same(accounts[to],grants))
   unsafe('Het schema of de toegekende rechten zijn gewijzigd.');
 };
 const rollback=async()=>{
  if(done)return;
  const {schemas,tables,accounts}=inspect(c);
  if(!same(schemas.get(from),plan.schema)||!same(schemas.get(to),plan.schema)||
     accounts[to].some(row=>!grants.some(g=>same(g,row)))||accounts[from].some(row=>!plan.accounts.some(g=>same(g,row))))
    unsafe('Onverwachte wijziging tijdens herstel. Beide databases zijn behouden.');
  if(!tables[from].length&&same(tables[to],plan.tables))rename(c,plan.tables,to,from);
  else if(!same(tables[from],plan.tables)||tables[to].length)unsafe('Er zijn nieuwe tabellen. Beide databases blijven bewaard.');
  for(const g of plan.accounts)if(!accounts[from].some(row=>same(g,row)))c.sql(grant(g));
  for(const g of accounts[to])c.sql(revoke(g));
  const result=inspect(c);
  if(!same(result.tables[from],plan.tables)||!same(result.accounts[from],plan.accounts))unsafe('Herstel niet bevestigd.');
  dropEmpty(c,to);
  done=true;
 };
 const finish=async()=>{
  if(done)return;
  moved();
  dropEmpty(c,from);
  done=true;
 };
 c.sql('CREATE DATABASE '+quote(to)+definition);
 try{
  // Atomic across all InnoDB tables, including internal foreign keys; no rows
  // are copied or re-imported. The old schema remains for a reversible handoff.
  rename(c,plan.tables,from,to);
  for(const g of grants)c.sql(grant(g));
  for(const g of plan.accounts)c.sql(revoke(g));
  moved();
  return {rollback,finish};
 }catch(error){
  try{await rollback()}catch{unsafe('Handmatig herstel nodig. De SQL-back-up blijft bewaard: '+backup)}
  throw error;
 }
}
