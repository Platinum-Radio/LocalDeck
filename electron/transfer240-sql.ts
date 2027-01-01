import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import type {RuntimeManager} from './runtime.js';
import {plainPath} from './removal-safety.js';

const invalid=():never=>{throw Error('SQL: alleen UTF-8 MySQL-tabelstructuren en INSERT-waarden, zonder scripts, procedures of verwijzingen naar andere databases.')};
const skip=/^(?:SET\s|START TRANSACTION$|COMMIT$|LOCK TABLES\s|UNLOCK TABLES$|DROP TABLE IF EXISTS\s)/i;
const unsafe=/\b(?:AS\s+SELECT|SELECT|EXECUTE|LOAD|HANDLER|OUTFILE|DUMPFILE|TABLESPACE|DIRECTORY|CONNECTION|FEDERATED|MERGE|UNION|PROCEDURE|FUNCTION|EVENT|TRIGGER|DEFINER|INVOKER|SLEEP|BENCHMARK|LOAD_FILE|GET_LOCK|RELEASE_LOCK|CALL|DO|DELIMITER|SOURCE|SYSTEM|PREPARE|GRANT|REVOKE|RENAME|EXCHANGE|PARTITION|DISCARD|IMPORT|TRUNCATE|DATABASE|SCHEMA)\b/i;

// Parse a small subset of mysqldump/phpMyAdmin text. No original statement
// delimiters, directives, executable comments or mysql shell commands survive.
// The generated batch additionally runs as a new, schema-scoped account.
export function tableBatch(sql:Buffer){
 if(!sql.length||sql.length>128*1024*1024)invalid();
 const source=new TextDecoder('utf-8',{fatal:true}).decode(sql);
 if(source.includes('\0'))invalid();
 const out=["SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,NO_AUTO_VALUE_ON_ZERO'","SET FOREIGN_KEY_CHECKS=0"];
 const tables=new Set<string>();
 const token=/\s+|--(?:[ \t][^\n]*|(?=\r?\n|$))|#[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^'\\]|\\[^\r\n]|'')*'|"[a-zA-Z_0-9:+, -]*"|`[a-zA-Z0-9_$-]{1,64}`|[a-zA-Z_][a-zA-Z0-9_$]*|0x[\da-fA-F]+|(?:\d+(?:\.\d+)?)(?:[eE][+-]?\d+)?|[;(),=+@.-]/y;
 let statement:string[]=[],shape:string[]=[],at=0;
 function commit(){
  if(!statement.length)return;
  const text=statement.join(' '),mask=shape.join(' ');
  statement=[];shape=[];
  if(skip.test(mask))return;
  if(unsafe.test(mask)||/[.@]/.test(mask)||out.length>=50000)invalid();
  const normalized=mask.replace(/^CREATE TABLE IF NOT EXISTS /i,'CREATE TABLE ');
  const create=/^CREATE TABLE ([a-z0-9_]+) \( /i.exec(normalized);
  const alter=/^ALTER TABLE ([a-z0-9_]+) (?:ADD |MODIFY |CHANGE |AUTO_INCREMENT )/i.exec(mask);
  const insert=/^INSERT INTO ([a-z0-9_]+) (?:\( [a-z0-9_]+(?: , [a-z0-9_]+)* \) )?VALUES /i.exec(mask);
  if(create){
   if(/\bENGINE\b(?! = (?:InnoDB|MyISAM)\b)/i.test(mask))invalid();
   tables.add(create[1].toLowerCase());
  }else if(insert||alter){
   if(!tables.has((insert||alter)![1].toLowerCase()))invalid();
   if(insert&&!/^\( (?:LITERAL|NULL|TRUE|FALSE)(?: , (?:LITERAL|NULL|TRUE|FALSE))* \)(?: , \( (?:LITERAL|NULL|TRUE|FALSE)(?: , (?:LITERAL|NULL|TRUE|FALSE))* \))*$/i.test(mask.slice(insert[0].length).replace(/[+-] LITERAL/g,'LITERAL')))invalid();
  }else invalid();
  out.push(text);
 }
 while(at<source.length){
  token.lastIndex=at;
  const match=token.exec(source);
  if(!match)throw Error('SQL: niet-ondersteunde syntax. Exporteer uitsluitend tabellen en rijen als MySQL UTF-8.');
  const raw=match[0];at=token.lastIndex;
  if(/^(?:\s|#|--|\/\*)/.test(raw))continue;
  if(raw===';'){commit();continue}
  if(statement.length>=800000)invalid();
  if(raw[0]==='"'&&statement[0]?.toUpperCase()!=='SET')invalid();
  statement.push(raw);
  if(raw[0]==='`'){
   const name=raw.slice(1,-1).replace(/[^a-z0-9_]/gi,'_');
   shape.push('id_'+name);
  }else shape.push(/^[0-9']/.test(raw)?'LITERAL':raw);
 }
 commit();
 if(!tables.size)invalid();
 out.push('SET FOREIGN_KEY_CHECKS=1');
 return out.join(';\n')+';\n';
}

export async function importTables(runtime:RuntimeManager,batch:string){
 const state=await runtime.syncDatabases(),mysql=state.services.find(s=>s.id==='mysql');
 if(!mysql?.pid||mysql.health!=='healthy'||mysql.status!=='running'||state.databaseSync?.failed)throw Error('Start eerst LocalDeck MySQL.');
 const exe=plainPath(path.join(state.settings.dataDirectory,'mysql','bin','mysql.exe'));
 const suffix=randomBytes(7).toString('hex'),name='ldtest'+suffix,user='ldu'+suffix,password=randomBytes(32).toString('hex')+'aA1!';
 const db=runtime.createDatabase(name).databases.find(d=>d.name===name);
 if(!db)throw Error('Nieuwe database ontbreekt.');
 let account=false;
 const rollback=()=>{
  try{if(account)runtime.deleteDatabaseUser(user)}
  finally{runtime.deleteDatabase(db.id,false)}
 };
 try{
  runtime.createTimeMachineUser(db.id,user,password);account=true;
  const args=['--no-defaults','--no-login-paths','--protocol=TCP','-h','127.0.0.1','-P',String(mysql.port),
   '--binary-mode','--local-infile=0','--skip-reconnect','--default-character-set=utf8mb4','-u',user,name];
  await new Promise<void>((resolve,reject)=>{
   const child=spawn(exe,args,{stdio:['pipe','ignore','ignore'],env:{...process.env,MYSQL_PWD:password},windowsHide:true,timeout:120000});
   const failed=()=>reject(Error('SQL-import afgebroken. Controleer de tabelstructuur en UTF-8-gegevens.'));
   child.once('error',failed);
   child.stdin.on('error',()=>child.kill());
   child.once('close',code=>code===0&&child.stdin.writableFinished?resolve():failed());
   child.stdin.end(batch,'utf8');
  });
  return {port:mysql.port,user,password,name,rollback};
 }catch(error){rollback();throw error}
}
