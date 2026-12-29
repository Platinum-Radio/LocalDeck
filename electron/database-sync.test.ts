import {describe,expect,it} from 'vitest';
import {catalogArgs,reconcileCatalog} from './database-sync.js';

const root='D:/LocalDeck/runtime';
const header=[3308,'D:\\localdeck\\runtime\\mysql-data\\'];
const row=(name:string)=>[name,'utf8mb4','utf8mb4_unicode_ci'];
const old={id:'keep',name:'sample',charset:'latin1',collation:'latin1_bin',tables:12,size:'200 KB',createdAt:'2026-01-02'};
const parse=(data:unknown)=>reconcileCatalog(JSON.stringify(data),root,3308,[old]);

describe('MySQL dashboard',()=>{
 it('queries only schema metadata and excludes all four internal schemas',()=>{
  const sql=catalogArgs.at(-1)!;
  expect(sql).toMatch(/^SELECT .* FROM information_schema\.SCHEMATA WHERE SCHEMA_NAME NOT IN /);
  for(const name of ['mysql','information_schema','performance_schema','sys'])expect(sql).toContain("'"+name+"'");
 });
 it('keeps stable IDs and metadata through reordering, character set changes and external creates',()=>{
  const rows=['z','a','c','b','sample'].map(row);
  const five=parse([...header,5,rows]);
  expect(five.map(db=>db.name)).toEqual(['sample','a','b','c','z']);
  expect(five[0]).toEqual({...old,charset:'utf8mb4',collation:'utf8mb4_unicode_ci'});
  expect(reconcileCatalog(JSON.stringify([...header,5,rows.reverse()]),root,3308,five)).toEqual(five);
 });
 it('removes stale entries only on a complete response including a confirmed empty catalog',()=>{
  expect(parse([...header,1,[row('other')]]).map(db=>db.name)).toEqual(['other']);
  expect(parse([...header,0,null])).toEqual([]);
 });
 it('rejects mismatched servers, truncated output, system entries, duplicates and invalid metadata',()=>{
  for(const data of [[3306,header[1],0,null],[3308,'C:/other',0,null],[...header,1,null],[...header,2,[row('a')]],[...header,1,[row('sys')]],[...header,2,[row('one'),row('ONE')]],[...header,1,[['x']]]])
   expect(()=>parse(data)).toThrow();
  for(const raw of ['','[3308','not-json'])expect(()=>reconcileCatalog(raw,root,3308,[old])).toThrow();
 });
});
