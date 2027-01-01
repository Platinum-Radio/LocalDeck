import {it,expect} from 'vitest';
import {mkdtempSync,readFileSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {webStarter} from './starter240.js';
it('creates independent offline HTML and JSON starter projects without touching an existing folder',()=>{
 const root=mkdtempSync(path.join(realpathSync.native(tmpdir()),'ld-starters-'));
 try{
  webStarter(root,'alpha-site','static',false);
  webStarter(root,'api-site','api',true);
  expect(readFileSync(path.join(root,'alpha-site','index.html'),'utf8')).toContain('lang="nl"');
  expect(readFileSync(path.join(root,'api-site','index.php'),'utf8')).toContain('application/json');
  expect(()=>webStarter(root,'alpha-site','api',true)).toThrow();
  expect(()=>webStarter(root,'../site','api',true)).toThrow();
 }finally{rmSync(root,{recursive:true})}
});
