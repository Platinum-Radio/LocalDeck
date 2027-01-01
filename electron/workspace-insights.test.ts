import {it,expect} from 'vitest';
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import type {AppState} from './types.js';
import {privateReport,inspectSpace} from './workspace-insights.js';
it('never serializes identifiers, paths, errors or logs into diagnostics',()=>{
 const hidden='PRIVATE-NAME';
 const state={settings:{dataDirectory:hidden},projects:[hidden],databases:[hidden],logs:[hidden],
  diagnostics:[{status:'error',detail:hidden}],services:[{id:'mysql',error:hidden,name:hidden,port:3308}]} as unknown as AppState;
 const result=privateReport(state,'2.4.0');
 expect(JSON.stringify(result)).not.toContain(hidden);
 expect(result.checks.error).toBe(1);
 expect(result.services.find(s=>s.id==='mysql')?.port).toBe(3308);
});
it('counts only fixed storage categories and tolerates missing directories',async()=>{
 const root=mkdtempSync(path.join(tmpdir(),'ld-insights-'));
 try{
  for(const name of ['mysql-data','backups','snapshots','logs','tmp','other']){
   mkdirSync(path.join(root,name));
   writeFileSync(path.join(root,name,'test'),'sample');
  }
  expect(await inspectSpace(root)).toEqual({mysql:6,backups:12,logs:6,temp:6,partial:false});
 }finally{rmSync(root,{recursive:true})}
});
