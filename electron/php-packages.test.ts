import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {crc32,deflateRawSync} from 'node:zlib';
import {installExtraPhp,listExtraPhp} from './php-packages.js';

// Synthetic PE metadata, no executable instructions.
function sample(dll:boolean,version='8.5.13'){
 const data=Buffer.alloc(200);
 data.write('MZ');data.writeUInt32LE(64,60);
 data.write('PE',64);data.writeUInt16LE(0x8664,68);
 data.writeUInt16LE(dll?0x2000:0,86);
 data.writeUInt16LE(0x20b,88);
 data.writeUInt32LE(0xfeef04bd,112);data.writeUInt32LE(0x10000,116);
 version.split('.').forEach((value,i)=>data.writeUInt16LE(Number(value),[122,120,126][i]));
 data.write('php8.dll',152);
 return data;
}

const required=new Map<string,Buffer>([
 ['php.exe',sample(false)],['php-cgi.exe',sample(false)],['php8.dll',sample(true)],
 ['php.ini-production',Buffer.from('[PHP]')],['license.txt',Buffer.from('fixture')],
 ...['mysqli','pdo_mysql','mbstring','openssl','curl','zip'].map(x=>['ext/php_'+x+'.dll',sample(true)] as [string,Buffer])
]);
function bundle(extras:Map<string,Buffer>){
 const files=new Map([...required,...extras]);
 const payload:Buffer[]=[],table:Buffer[]=[];
 let pos=0;
 for(const [name,data] of files){
  const packed=deflateRawSync(data),key=Buffer.from(name),local=Buffer.alloc(30),central=Buffer.alloc(46);
  local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);
  local.writeUInt32LE(crc32(data),14);local.writeUInt32LE(packed.length,18);
  local.writeUInt32LE(data.length,22);local.writeUInt16LE(key.length,26);
  central.writeUInt32LE(0x02014b50);central[5]=3;
  local.copy(central,6,4,28);
  central.writeUInt32LE(name==='link.dll'?0xa1ff0000:0x81a40000,38);
  central.writeUInt32LE(pos,42);
  payload.push(local,key,packed);table.push(central,key);
  pos+=local.length+key.length+packed.length;
 }
 const end=Buffer.alloc(22),entries=Buffer.concat(table);
 end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.size,8);end.writeUInt16LE(files.size,10);
 end.writeUInt32LE(entries.length,12);end.writeUInt32LE(pos,16);
 return Buffer.concat([...payload,entries,end]);
}

const scratch=realpathSync.native(tmpdir());
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
let root:string,archive:string,dir:string;
beforeEach(()=>{
 root=mkdtempSync(path.join(scratch,'ld-php-test-'));
 archive=path.join(root,'php-8.5.13-nts-Win32-vs17-x64.zip');
 dir=path.join(root,'php-manager','versions','8.5.13');
});
afterEach(()=>{
 if(path.dirname(root)===scratch&&/^ld-php-test-[a-zA-Z0-9]{6}$/.test(path.basename(root)))rmSync(root,{recursive:true});
});
const install=(buf:Buffer,sha=digest(buf))=>{
 writeFileSync(archive,buf);
 return installExtraPhp(root,archive,sha);
};
describe('Patch-pinned PHP zip import',()=>{
 it('stages an exact version independently, initializes its own INI and rejects replacement or later corruption',async()=>{
  const existing=path.join(root,'php');
  mkdirSync(existing);writeFileSync(path.join(existing,'php.ini'),'untouched');
  const bytes=bundle(new Map([['phar.phar.bat',Buffer.from('not copied')]]));
  expect(await install(bytes,digest(bytes).toUpperCase())).toBe('8.5.13');
  expect(listExtraPhp(root)).toEqual([{version:'8.5.13',dir}]);
  expect(readFileSync(path.join(existing,'php.ini'),'utf8')).toBe('untouched');
  expect(existsSync(path.join(dir,'phar.phar.bat'))).toBe(false);
  const ini=readFileSync(path.join(dir,'php.ini'),'utf8');
  expect(ini).toContain(dir.replaceAll('\\','/')+'/ext');expect(ini).toContain('extension=mysqli');
  await expect(install(bytes)).rejects.toThrow(/al aanwezig/);
  writeFileSync(path.join(dir,'php-cgi.exe'),Buffer.alloc(200));
  expect(listExtraPhp(root)).toEqual([]);
 });
 it('requires an independently supplied SHA-256 and original x64 NTS name before extraction',async()=>{
  const bytes=bundle(new Map());
  await expect(install(bytes,'')).rejects.toThrow(/SHA-256/);
  await expect(install(bytes,'1'.repeat(64))).rejects.toThrow(/SHA-256/);
  archive=archive.replace('nts-','');
  await expect(install(bytes)).rejects.toThrow(/NTS/);
  expect(existsSync(path.dirname(dir))).toBe(false);
 });
 it.each(['../outside','ext/../outside','php.ini','PHP.EXE','ext/COM3.dll','link.dll','php8ts.dll','ext/name:stream'])('rejects unsafe ZIP entry %s without leaving a partial version',async name=>{
  await expect(install(bundle(new Map([[name,sample(true)]])))).rejects.toThrow();
  expect(readdirSync(path.dirname(dir))).toEqual([]);
  expect(listExtraPhp(root)).toEqual([]);
 });
 it('checks PE architecture, PHP version, NTS linkage and CRC before offering a runtime',async()=>{
  const x86=sample(false);x86.writeUInt16LE(0x014c,68);
  const ts=sample(false);ts.write('php8ts.dll',152);
  const corrupt=bundle(new Map());corrupt[45]^=1;
  for(const z of [bundle(new Map([['php.exe',x86]])),bundle(new Map([['php.exe',ts]])),
    bundle(new Map([['php8.dll',sample(true,'8.6.1')]])),corrupt]){
   await expect(install(z)).rejects.toThrow();
   expect(listExtraPhp(root)).toEqual([]);
  }
 });
});
