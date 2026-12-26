import path from 'node:path';
import {createHash} from 'node:crypto';
import type {RuntimeManager} from './runtime.js';

export type StudioRelation={from:string;column:string;to:string;target:string};
export type StudioTable={name:string;engine:string;rows:number};
export type StudioCatalog={tables:StudioTable[];links:StudioRelation[];hidden:number};
export type StudioColumn={name:string;type:string;nullable:boolean;primary:boolean;editable:boolean;binary:boolean;auto:boolean};
export type StudioRow={values:(string|null)[];truncated:boolean[];digest:string};
export type StudioGrid={table:string;columns:StudioColumn[];rows:StudioRow[];hasMore:boolean;offset:number;keyIndex:number;sort:string;descending:boolean;query:string;writable:boolean;revision:string};
export type StudioDiff={table:string;column:string;left:string|null;right:string|null};
const supported=(s:unknown):s is string=>typeof s==='string'&&/^[a-zA-Z0-9_$-]{1,64}$/.test(s);
function invalid(reason='Invalid selection / Ongeldige selectie'):never{throw Error(reason)}
const ident=(s:string)=>supported(s)?String.fromCharCode(96)+s+String.fromCharCode(96):invalid();
const value=(s:string|null)=>s===null?'NULL':"CONVERT(X'"+Buffer.from(s,'utf8').toString('hex')+"' USING utf8mb4)";
const sample=(field:string)=>'CAST('+ident(field)+' AS CHAR CHARACTER SET utf8mb4)';
const maxText=1024,pageSize=25;
function input(input:unknown,nullable=false,max=maxText){
 if(nullable&&input===null)return null;
 if(typeof input!=='string'||input.includes('\0')||input.length>2*max||Array.from(input).length>max||Buffer.from(input).toString('utf8')!==input)invalid();
 return input;
}
function databaseName(runtime:RuntimeManager,id:unknown){
 const database=runtime.snapshot().databases.find(db=>db.id===id);
 if(!database||!/^[a-zA-Z_][a-zA-Z_0-9]{0,63}$/.test(database.name)||/^(mysql|sys|information_schema|performance_schema)$/i.test(database.name))invalid();
 return database;
}

// mysql --batch escapes tabs, newlines and backslashes. Hex JSON protects their round trip,
// preserves null vs "NULL", and prevents values from becoming mysql client commands.
function packets(output:string):unknown[][]{
 // mysql.exe suppresses the header too when a SELECT returns no records.
 if(!output.trim())return [];
 const lines=output.trim().split(/\r?\n/);
 if(lines.shift()!=='packet')invalid('Invalid MySQL result / Ongeldig MySQL-resultaat');
 return lines.map(line=>{
  if(!line.length||line.length%2||/[^a-f0-9]/i.test(line))invalid();
  const data=JSON.parse(Buffer.from(line,'hex').toString('utf8'));
  if(!Array.isArray(data))invalid();
  return data;
 });
}
function columnDefinition(row:unknown[]){
 const [name,type,nullable,key,extra,kind]=row.map(String);
 return {name,type,nullable:nullable==='YES',primary:key==='PRI',auto:/auto_increment/i.test(extra),
  binary:!/^(?:tinyint|smallint|mediumint|int|bigint|float|double|decimal|char|varchar|tinytext|text|mediumtext|longtext|date|datetime|timestamp|time|year|json|enum|set)$/i.test(kind),
  editable:key!=='PRI'&&!/GENERATED|auto_increment/i.test(extra)&&/^(?:tinyint|smallint|mediumint|int|bigint|decimal|char|varchar|tinytext|text|mediumtext|longtext|date|datetime|time)$/i.test(kind)
 };
}

export async function databaseStudio(runtime:RuntimeManager,request:Record<string,unknown>){
 const state=runtime.snapshot(),service=state.services.find(s=>s.id==='mysql');
 if(state.settings.privacyMode||state.settings.simulationMode||service?.status!=='running'||!service.pid)invalid('Start local MySQL and turn off privacy mode / Start lokale MySQL en schakel privacymodus uit.');
 const db=databaseName(runtime,request.databaseId),schema=value(db.name);
 const read=(fields:string,tail='')=>packets(runtime.mysqlInput('SET SESSION MAX_EXECUTION_TIME=7000; SELECT HEX(JSON_ARRAY('+fields+')) AS packet '+tail+';'));
 const [directory,server]=read('@@datadir,@@server_uuid')[0]||[];
 if(typeof directory!=='string'||path.resolve(directory).toLowerCase()!==path.resolve(state.settings.dataDirectory,'mysql-data').toLowerCase())invalid('Wrong MySQL instance / Dit is niet de MySQL-server van deze installatie.');
 if(typeof server!=='string'||!/^[a-f0-9-]{36}$/i.test(server))invalid();
 const identity='HEX(@@datadir)=HEX('+value(directory)+') AND HEX(@@server_uuid)=HEX('+value(server)+')';
 const strict="SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION innodb_lock_wait_timeout=5; SET SESSION lock_wait_timeout=5; ";
 const tableFilter=' FROM information_schema.TABLES WHERE TABLE_SCHEMA='+schema+" AND TABLE_TYPE='BASE TABLE'";
 if(request.action==='sample'){
  if(request.confirm!==true||request.databaseName!==db.name)invalid();
  if(read('TABLE_NAME',' FROM information_schema.TABLES WHERE TABLE_SCHEMA='+schema+' LIMIT 1').length)invalid('Database not empty / Database is niet leeg.');
  runtime.backupDatabase(db.id);
  if(read('IF('+identity+',1,0)')[0]?.[0]!==1)invalid();
  runtime.mysqlInput(strict+'CREATE TABLE '+ident(db.name)+'.localdeck_demo (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, title VARCHAR(180) NOT NULL, notes TEXT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;');
  return {created:'localdeck_demo'};
 }
 if(request.action==='catalog'){
  const all=read('TABLE_NAME,ENGINE,TABLE_ROWS',tableFilter+' ORDER BY TABLE_NAME LIMIT 5001');
  const tables:StudioTable[]=all.slice(0,5000).filter(([name])=>supported(name)).map(([name,engine,rows])=>({name:String(name),engine:String(engine),rows:Number(rows??0)}));
  const links:StudioRelation[]=read('TABLE_NAME,COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME',' FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA='+schema+' AND REFERENCED_TABLE_SCHEMA='+schema+' ORDER BY TABLE_NAME,ORDINAL_POSITION LIMIT 5000')
   .filter(row=>row.every(supported)).map(row=>{const [from,column,to,target]=row.map(String);return {from,column,to,target}});
  return {tables,links,hidden:all.length-tables.length} satisfies StudioCatalog;
 }
 if(request.action==='compare'){
  const other=databaseName(runtime,request.otherId);
  if(db.id===other.id)invalid();
  const describe=(name:string)=>{
   const rows=read('TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,COLUMN_KEY,EXTRA,COLLATION_NAME,GENERATION_EXPRESSION',
    ' FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='+value(name)+' ORDER BY TABLE_NAME,ORDINAL_POSITION LIMIT 10001');
   if(rows.length>10000)invalid('Max. 10 000 columns / kolommen');
   const definitions=new Map<string,string>();
   for(const [table,column,...fields] of rows){
    definitions.set(JSON.stringify([table,column]),JSON.stringify(fields));
   }
   return definitions;
  };
  const left=describe(db.name),right=describe(other.name),differences:StudioDiff[]=[];
  for(const key of new Set([...left.keys(),...right.keys()])){
   if(left.get(key)===right.get(key))continue;
   const [table,column]=JSON.parse(key);
   differences.push({table,column,left:left.get(key)??null,right:right.get(key)??null});
  }
  return differences;
 }
 const table=request.table;
 if(!supported(table))invalid();
 const source=ident(db.name)+'.'+ident(table);
 const match=' AND TABLE_NAME='+value(table);
 const info=read('TABLE_NAME,ENGINE',tableFilter+match)[0];
 if(info?.[0]!==table)invalid();
 const metadata=read('COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_KEY,EXTRA,DATA_TYPE',' FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='+schema+match+' ORDER BY ORDINAL_POSITION LIMIT 101');
 const columns=metadata.map(columnDefinition);
 if(!columns.length||columns.length>100||columns.some(c=>!supported(c.name)))invalid('Unsupported columns (max. 100) / Niet-ondersteunde kolommen (max. 100).');
 const keyIndex=columns.filter(c=>c.primary).length===1?columns.findIndex(c=>c.primary&&!c.binary):-1;
 const primary=columns[keyIndex]?.name;
 const revision=createHash('sha256').update(JSON.stringify([db.id,db.name,directory,server,info,metadata])).digest('hex');
 const simple=info[1]==='InnoDB'&&!!primary&&/^(tinyint|smallint|mediumint|int|bigint)$/i.test(String(metadata[keyIndex][5]))&&columns.every(c=>c.primary||c.editable);
 // Check both local and cross-schema dependencies. No mutation may invoke a trigger or propagate
 // to other rows. Repeat the checks in the actual statement, after the backup completes.
 const guard=identity+' AND EXISTS(SELECT 1'+tableFilter+match+" AND ENGINE='InnoDB')"+
  ' AND NOT EXISTS(SELECT 1 FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA='+schema+' AND EVENT_OBJECT_TABLE='+value(table)+')'+
  ' AND NOT EXISTS(SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE UNIQUE_CONSTRAINT_SCHEMA='+schema+' AND REFERENCED_TABLE_NAME='+value(table)+
  " AND (DELETE_RULE IN ('CASCADE','SET NULL','SET DEFAULT') OR UPDATE_RULE IN ('CASCADE','SET NULL','SET DEFAULT')))";
 const writable=simple&&read('IF('+guard+',1,0)')[0]?.[0]===1;
 if(!writable)for(const col of columns)col.editable=false;
 // Fixed-size per-column digests distinguish NULL from empty, avoid lossy display casts,
 // and detect changes in fields other than the one the user is editing.
 const digest="SHA2(CONCAT_WS(':',"+columns.map(c=>"COALESCE(SHA2(CAST("+ident(c.name)+" AS BINARY),256),'NULL')").join(',')+'),256)';
 if(request.action==='grid'){
  const offset=request.offset??0;
  if(typeof offset!=='number'||!Number.isSafeInteger(offset)||offset<0||offset>1000000)invalid();
  const query=input(request.query??'',false,120)!;
  const sort=request.sort||primary||columns[0].name;
  if(typeof sort!=='string'||!columns.some(c=>c.name===sort))invalid();
  const descending=request.descending===true;
  const filter=columns.filter(c=>!c.binary).map(c=>'LOCATE('+value(query)+','+sample(c.name)+')>0');
  const fields=columns.map(c=>c.binary?'NULL':'LEFT('+sample(c.name)+','+(maxText+1)+')');
  if(writable)fields.push(digest);
  const where=query?' WHERE '+(filter.join(' OR ')||'FALSE'):'';
  const order=' ORDER BY '+ident(sort)+(descending?' DESC':' ASC')+(primary&&primary!==sort?', '+ident(primary):'');
  const data=read(fields.join(','),' FROM '+source+where+order+' LIMIT '+(pageSize+1)+' OFFSET '+offset);
  const rows=data.slice(0,pageSize).map(row=>{
   const stamp=writable?String(row.pop()):'';
   const cells=row.map(cell=>cell===null?null:Array.from(String(cell)));
   return {values:cells.map(cell=>cell===null?null:cell.slice(0,maxText).join('')),truncated:cells.map(cell=>(cell?.length||0)>maxText),digest:stamp};
  });
  return {table,columns,rows,keyIndex,hasMore:data.length>pageSize,offset,sort,descending,query,writable,revision} satisfies StudioGrid;
 }
 if(request.confirm!==true||info[1]!=='InnoDB')invalid();
 function mutate(sql:string){
  runtime.backupDatabase(db.id);
  const result=packets(runtime.mysqlInput(strict+sql+'; SELECT HEX(JSON_ARRAY(ROW_COUNT())) AS packet;'));
  if(result[0]?.[0]!==1)invalid('Row unchanged or modified elsewhere. Reload. / Rij ongewijzigd of extern aangepast. Herlaad de tabel.');
  return {updated:true};
 }
 if(request.action==='insert'||request.action==='edit'||request.action==='delete'){
  if(!writable||request.revision!==revision)invalid('Read-only or changed table. Reload. / Tabel gewijzigd of alleen-lezen. Herlaad de tabel.');
  if(request.action==='insert'){
   const values=request.values;
   if(!Array.isArray(values)||values.length!==columns.length)invalid();
   const names:string[]=[],cells:string[]=[];
   columns.forEach((column,i)=>{
    if(column.auto){if(values[i]!==null)invalid();return}
    const text=input(values[i],column.nullable);
    if(column.primary&&!/^-?\d{1,20}$/.test(text||''))invalid();
    names.push(ident(column.name));cells.push(value(text));
   });
   if(!names.length)invalid();
   return mutate('INSERT INTO '+source+' ('+names.join(',')+') SELECT '+cells.join(',')+' FROM DUAL WHERE '+guard);
  }
  const key=input(request.key)!;
  if(!/^-?\d{1,20}$/.test(key)||typeof request.digest!=='string'||!/^[a-f0-9]{64}$/i.test(request.digest))invalid();
  const byKey=ident(primary)+'='+value(key)+' AND HEX('+sample(primary)+')=HEX('+value(key)+') AND '+digest+'='+value(request.digest);
  if(!read('1',' FROM '+source+' WHERE '+byKey+' LIMIT 1').length)invalid('Row changed. Reload. / Rij gewijzigd. Herlaad de tabel.');
  if(request.action==='delete'){
   if(request.confirmKey!==key)invalid();
   return mutate('DELETE FROM '+source+' WHERE '+byKey+' AND '+guard+' LIMIT 1');
  }
  const column=columns.find(c=>c.name===request.column);
  if(!primary||!column?.editable)invalid();
  const before=input(request.before,column.nullable),after=input(request.after,column.nullable);
  if(before===after)invalid();
  const same='HEX('+sample(column.name)+') <=> HEX('+value(before)+')';
  return mutate('UPDATE '+source+' SET '+ident(column.name)+'='+value(after)+' WHERE '+byKey+' AND '+same+' AND '+guard+' LIMIT 1');
 }
 if(request.action==='duplicate'){
  const target=request.target;
  if(typeof target!=='string'||!/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(target)||target.toLowerCase()===table.toLowerCase())invalid();
  if(metadata.some(row=>/GENERATED|INVISIBLE/i.test(String(row[4]))&&!/^DEFAULT_GENERATED$/i.test(String(row[4]))))invalid('Generated or hidden fields / Gegenereerde of verborgen velden.');
  if(read('TABLE_NAME',tableFilter+' AND TABLE_NAME='+value(target)).length)invalid('Table exists / Tabel bestaat al.');
  const copy=ident(db.name)+'.'+ident(target);
  // CREATE … LIKE fails if the name exists. Never drop or replace an existing table.
  runtime.mysqlInput(strict+'CREATE TABLE '+copy+' LIKE '+source+'; INSERT INTO '+copy+' SELECT * FROM '+source+';');
  return {created:target};
 }
 invalid();
}
