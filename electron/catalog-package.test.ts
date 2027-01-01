import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';
import {linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {crc32,deflateRawSync} from 'node:zlib';
import {normalizePackage,packageArchive,packageFile,type NewPackage} from './catalog-package.js';

const net=vi.hoisted(()=>({get:vi.fn(),lookup:vi.fn()}));
vi.mock('node:dns/promises',()=>({lookup:net.lookup}));
vi.mock('node:https',()=>({get:net.get}));

interface Entry {path:string;data?:string;attr?:number;descriptor?:boolean;stored?:boolean}
function zip(entries:Entry[]){
 const files:Buffer[]=[],table:Buffer[]=[];
 let offset=0;
 for(const f of entries){
  const filename=Buffer.from(f.path),dir=f.path.endsWith('/');
  const body=Buffer.from(f.data??(dir?'':'Fixture'));
  const packed=f.stored||dir?body:deflateRawSync(body);
  const local=Buffer.alloc(30),central=Buffer.alloc(46),descriptor=Buffer.alloc(f.descriptor?16:0);
  local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);
  local.writeUInt16LE(f.descriptor?2056:2048,6);
  local.writeUInt16LE(f.stored||dir?0:8,8);
  local.writeUInt32LE(crc32(body),14);local.writeUInt32LE(packed.length,18);
  local.writeUInt32LE(body.length,22);local.writeUInt16LE(filename.length,26);
  central.writeUInt32LE(0x02014b50);central[5]=3;
  local.copy(central,6,4,30);
  central.writeUInt32LE(f.attr??(dir?0x41ed0010:0x81a40000),38);central.writeUInt32LE(offset,42);
  if(f.descriptor){
   descriptor.writeUInt32LE(0x08074b50);local.copy(descriptor,4,14,26);
   local.fill(0,14,26);
  }
  files.push(local,filename,packed,descriptor);table.push(central,filename);
  offset+=local.length+filename.length+packed.length+descriptor.length;
 }
 const end=Buffer.alloc(22),entriesData=Buffer.concat(table);
 end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);
 end.writeUInt32LE(entriesData.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...files,entriesData,end]);
}

let base:string,cache:string,stage:string;
const meta=(raw:Buffer):NewPackage=>({version:'1.0.0',source:'https://downloads.localdeck.nl/portal-1.0.zip',
 prefix:'',adminPath:'',mode:'static',size:raw.length,sha:createHash('sha256').update(raw).digest('hex')});
const index={path:'index.html',data:'Hello'};
const save=(raw:Buffer)=>{
 const item=meta(raw);writeFileSync(path.join(cache,packageFile(item)),raw);return item;
};
beforeEach(()=>{
 net.get.mockReset().mockImplementation(()=>{throw Error('Network disabled for tests')});
 net.lookup.mockReset().mockResolvedValue([{address:'1.1.1.1',family:4}]);
 base=mkdtempSync(path.join(realpathSync.native(tmpdir()),'localdeck-pkg-'));
 cache=path.join(base,'cache');stage=path.join(base,'stage');
 mkdirSync(cache);mkdirSync(stage);
});
afterEach(()=>{
 if(path.dirname(base)===realpathSync.native(tmpdir())&&path.basename(base).startsWith('localdeck-pkg-')&&realpathSync.native(base)===base)
  rmSync(base,{recursive:true});
});

it('limits new applications to the same fields as the website publisher',()=>{
 const pkg=meta(zip([index]));
 expect(normalizePackage(pkg)).toEqual(pkg);
 expect(packageFile(pkg)).toBe('pkg-'+pkg.sha+'.zip');
 for(const change of [{size:1.5},{size:160000001},{sha:'A'.repeat(64)},{sha:'abc'},{version:'../v1'},
  {mode:'cli'},{adminPath:'//other'},{adminPath:'../'},{adminPath:'con.php'},{adminPath:'x//'},
  {prefix:'../'}, {prefix:'x'}, {prefix:'c:/'}, {prefix:'/root/'}, {install:'ls'}])
  expect(()=>normalizePackage({...pkg,...change})).toThrow();
 for(const source of ['http://host.nl/a.zip','https://server/a.zip','https://localhost/a.zip','https://site.test/a.zip',
  'https://127.0.0.1/a.zip','https://[::1]/a.zip','https://user@host.nl/a.zip','https://host.nl:443/a.zip',
  'https://host.nl/a.zip?x=1','https://host.nl/a.zip#frag','https://host.nl/a/../b.zip','https://host.nl//b.zip',
  'https://host.nl/file.exe','https://host.nl/%2e/file.zip','https://host.lan/test.zip'])
  expect(()=>normalizePackage({...pkg,source})).toThrow();
});
it('fully validates the offline ZIP and extracts only the chosen folder',async()=>{
 const raw=zip([{path:'manual.txt'},{path:'app/'},{path:'app/index.html',data:'Works',descriptor:true},
  {path:'app/assets/voorbeeld.css',stored:true}]);
 const pkg={...save(raw),prefix:'app/'};
 await packageArchive(pkg,cache);
 expect(readdirSync(stage)).toHaveLength(0);
 await packageArchive(pkg,cache,stage);
 expect(readFileSync(path.join(stage,'index.html'),'utf8')).toBe('Works');
 expect(readdirSync(stage).sort()).toEqual(['assets','index.html']);
 expect(net.lookup).not.toHaveBeenCalled();
});

it('requires the right entry point without executing a PHP installer',async()=>{
 const pkg=save(zip([{path:'index.php',data:'<?php /* passive test data */'}]));
 await expect(packageArchive(pkg,cache,stage)).rejects.toThrow();
 for(const mode of ['php','mysql'] as const)await packageArchive({...pkg,mode},cache);
 expect(net.lookup).not.toHaveBeenCalled();
});
it('rejects invalid archives before any target file is written',async()=>{
 for(const bad of [{path:'../other'},{path:'content/bad\\name'},{path:'Q:/file.txt'},{path:'x:ads'},
  {path:'admin/COM1.txt'},{path:'INDEX.HTML'},{path:'.htaccess'},{path:'.user.ini'},{path:'.env'},
  {path:'file.exe'},{path:'redirect.lnk'},{path:'bin.ps1'},{path:'image.PHP.jpg'},{path:'COM3 .txt'},{path:'control.cpl'},
  {path:'sym',attr:0xa1ff0000},{path:'device',attr:0x21ff0000},{path:'reparse',attr:0x81a40400},
  {path:'index.html/nested'},{path:'ASSETS/img.png'},{path:'assets/'+'test'.repeat(65)}]){
  const pkg=save(zip([index,{path:'assets/style.css'},bad]));
  await expect(packageArchive(pkg,cache,stage)).rejects.toThrow();
  expect(readdirSync(stage)).toHaveLength(0);
 }
});

it('refuses bad CRCs, offsets, declared sizes and local headers even with a matching ZIP digest',async()=>{
 const raw=zip([index]),central=raw.readUInt32LE(raw.length-6);
 for(const offset of [30,39,central+42,central+24]){
  const broken=Buffer.from(raw);broken[offset]^=1;
  await expect(packageArchive(save(broken),cache)).rejects.toThrow();
 }
 const huge=Buffer.from(raw);
 huge.writeUInt32LE(32000001,22);huge.writeUInt32LE(32000001,central+24);
 await expect(packageArchive(save(huge),cache)).rejects.toThrow();
});
it('does not replace, redownload or consume a corrupted or linked cache entry',async()=>{
 const raw=zip([index]),pkg=save(raw),file=path.join(cache,packageFile(pkg));
 const changed=Buffer.from(raw);changed[30]^=1;writeFileSync(file,changed);
 await expect(packageArchive(pkg,cache,stage)).rejects.toThrow(/SHA-256/);
 expect(readFileSync(file)).toEqual(changed);
 writeFileSync(file,raw);linkSync(file,path.join(base,'alias.zip'));
 await expect(packageArchive(pkg,cache,stage)).rejects.toThrow();
 expect(net.lookup).not.toHaveBeenCalled();
});
it('does not write over existing files or mix cache and stage paths',async()=>{
 const pkg=meta(zip([index]));
 await expect(packageArchive(pkg,path.join(stage,'cache'),stage)).rejects.toThrow();
 writeFileSync(path.join(stage,'index.html'),'keep');
 await expect(packageArchive(pkg,cache,stage)).rejects.toThrow();
 expect(readFileSync(path.join(stage,'index.html'),'utf8')).toBe('keep');
 expect(net.lookup).not.toHaveBeenCalled();
});
it('rejects private, special-purpose and mixed DNS answers before requesting a download',async()=>{
 const pkg=meta(zip([index]));
 for(const ip of ['127.0.0.1','0.0.0.0','10.1.1.1','192.168.3.4','172.16.0.1','169.254.1.1','100.75.0.1',
  '224.1.1.1','198.51.100.1','::1','::ffff:127.0.0.1','fd00::1','fe80::2','2001:db8::1','2002::1']){
  net.lookup.mockResolvedValueOnce([{address:'1.1.1.1',family:4},{address:ip,family:ip.includes(':')?6:4}]);
  await expect(packageArchive(pkg,cache)).rejects.toThrow(/publieke/);
 }
 expect(net.get).not.toHaveBeenCalled();
});

function response(bytes:Buffer,statusCode=200){
 net.get.mockImplementationOnce((_options,cb)=>{
  const response=Object.assign(Readable.from([bytes]),{headers:{location:'https://foo.nl/other.zip'},statusCode,complete:true});
  queueMicrotask(()=>cb(response));return new EventEmitter();
 });
}
it('pins the DNS result and the original certificate host, then reuses verified bytes',async()=>{
 const raw=zip([index]),pkg=meta(raw);response(raw);
 await packageArchive(pkg,cache);
 expect(net.get).toHaveBeenCalledWith(expect.objectContaining({hostname:'1.1.1.1',port:443,servername:'downloads.localdeck.nl',
  agent:false,rejectUnauthorized:true,headers:expect.objectContaining({Host:'downloads.localdeck.nl'})}),expect.any(Function));
 await packageArchive(pkg,cache,stage);
 expect(net.get).toHaveBeenCalledTimes(1);
 expect(readFileSync(path.join(stage,'index.html'),'utf8')).toBe('Hello');
});
it('refuses redirects, partial responses, invalid lengths and tampered downloads',async()=>{
 const raw=zip([index]),pkg=meta(raw);
 for(const status of [301,302,307,206,404]){
  response(raw,status);await expect(packageArchive(pkg,cache)).rejects.toThrow();
 }
 for(const body of [raw.subarray(1),Buffer.concat([raw,Buffer.alloc(1)]),Buffer.alloc(raw.length)]){
  response(body);await expect(packageArchive(pkg,cache)).rejects.toThrow();
 }
 expect(net.get).toHaveBeenCalledTimes(8);
 expect(readdirSync(cache)).toHaveLength(0);
});
