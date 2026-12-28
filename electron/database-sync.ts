import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {promisify} from 'node:util';
import type {DatabaseInfo} from './types.js';

const execute=promisify(execFile);
const systemNames=['mysql','information_schema','performance_schema','sys'];
const normalize=(dir:string)=>path.win32.normalize(dir).replace(/[\\/]+$/,'').toLowerCase();

// A single, framed result distinguishes an empty server from truncated CLI output.
// Only schema metadata is read; polling never scans user tables.
export const catalogArgs=['--skip-reconnect','--default-character-set=utf8mb4','--batch','--skip-column-names','--raw','-e',
  "SELECT JSON_ARRAY(@@port,@@datadir,COUNT(*),JSON_ARRAYAGG(JSON_ARRAY(SCHEMA_NAME,DEFAULT_CHARACTER_SET_NAME,DEFAULT_COLLATION_NAME))) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME NOT IN ('mysql','information_schema','performance_schema','sys')"];

export async function readCatalog(dir:string,port:number,password:string){
  const bin=path.join(dir,'mysql','bin');
  if(!password)throw new Error('Geen MySQL-verbinding.');
  const result=await execute(path.join(bin,'mysql.exe'),[
    '--no-defaults','--no-login-paths','--protocol=TCP','--host=127.0.0.1','--port='+port,
    '--user=root','--connect-timeout=4',...catalogArgs
  ],{cwd:bin,env:{...process.env,MYSQL_PWD:password},windowsHide:true,encoding:'utf8',timeout:6500,maxBuffer:4*1024*1024});
  return result.stdout;
}

export function reconcileCatalog(raw:string,dir:string,port:number,previous:DatabaseInfo[]):DatabaseInfo[]{
  const invalid=()=>new Error('MySQL gaf geen volledige lokale databaselijst terug.');
  let record:unknown;
  try{record=JSON.parse(raw)}catch{throw invalid()}
  if(!Array.isArray(record)||record.length!==4)throw invalid();
  const [serverPort,datadir,count,rows]=record;
  if(serverPort!==port||typeof datadir!=='string'||normalize(datadir)!==normalize(path.win32.join(dir,'mysql-data')))throw invalid();
  if(count===0&&rows===null)return [];
  if(!Array.isArray(rows)||rows.length!==count)throw invalid();

  const existing=new Map(previous.map(db=>[db.name.toLowerCase(),db]));
  const found=new Map<string,DatabaseInfo>();
  for(const row of rows){
    if(!Array.isArray(row)||row.length!==3||!row.every(value=>typeof value==='string'&&value.length>0))throw invalid();
    const [name,charset,collation]=row;
    const key=name.toLowerCase();
    if(systemNames.includes(key)||found.has(key))throw invalid();
    const db=existing.get(key)??{id:randomUUID(),tables:0,size:'—',createdAt:new Date().toISOString()};
    found.set(key,{...db,name,charset,collation});
  }
  // SQL aggregation has no defined order. Keep the current selection and IDs stable.
  const result:DatabaseInfo[]=[];
  for(const key of existing.keys()){
    const db=found.get(key);
    if(db){result.push(db);found.delete(key)}
  }
  return result.concat([...found.values()].sort((a,b)=>a.name.localeCompare(b.name)));
}
