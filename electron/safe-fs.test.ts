import {afterEach,expect,it} from 'vitest';
import {linkSync,lstatSync,mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {readCheckedFile,updateCheckedFile} from './safe-fs.js';

const dirs:string[]=[];
function sample(){
 const dir=mkdtempSync(path.join(realpathSync.native(tmpdir()),'localdeck-file-'));
 dirs.push(dir);
 const file=path.join(dir,'sample.ini');
 writeFileSync(file,Buffer.from([0xe9,0x20,0x20]));
 return file;
}
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true})});

it('bounds descriptor reads, preserves missing-file errors, and supports lossless ini edits',()=>{
 const file=sample();
 expect(()=>readCheckedFile(file+'.missing')).toThrow(expect.objectContaining({code:'ENOENT'}));
 expect(()=>readCheckedFile(file,2)).toThrow(expect.objectContaining({code:'EFBIG'}));
 expect(()=>updateCheckedFile(file,3,s=>s+'!')).toThrow();
 expect(readCheckedFile(file)).toEqual(Buffer.from([0xe9,0x20,0x20]));
 updateCheckedFile(file,3,s=>s.trim(),'latin1');
 expect(readCheckedFile(file)).toEqual(Buffer.from([0xe9]));
});
it('refuses hard links and a replacement with an outdated cache identity',()=>{
 const file=sample(),stamp=lstatSync(file,{bigint:true});
 renameSync(file,file+'.old');
 writeFileSync(file,'new');
 expect(()=>readCheckedFile(file,4,stamp)).toThrow();
 linkSync(file,file+'.linked');
 expect(()=>readCheckedFile(file)).toThrow();
 expect(()=>updateCheckedFile(file,4,()=> 'edit')).toThrow();
 expect(readFileSync(file,'utf8')).toBe('new');
});
it('does not overwrite either file if the pathname changes during a transform',()=>{
 const file=sample(),old=readFileSync(file);
 expect(()=>updateCheckedFile(file,128,()=>{
  renameSync(file,file+'.old');
  writeFileSync(file,'replacement');
  return 'edit';
 })).toThrow();
 expect(readFileSync(file,'utf8')).toBe('replacement');
 expect(readFileSync(file+'.old')).toEqual(old);
});
