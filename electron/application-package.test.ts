import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {unpackWordPress,wordPressArchivePlan,wordpressVersion} from './application-package.js';

// Tiny ZIP with the same header layout as the release, no actual PHP code.
function fixture(extra='wordpress/wp-login.php',attr=0x81a40000){
 const names=['wordpress/','wordpress/index.php','wordpress/wp-settings.php','wordpress/wp-includes/',
  'wordpress/wp-includes/version.php','wordpress/wp-admin/','wordpress/wp-admin/includes/',
  'wordpress/wp-admin/includes/upgrade.php',extra];
 const payload:Buffer[]=[],table:Buffer[]=[];
 let offset=0;
 for(const [i,name] of names.entries()){
  const data=Buffer.from(name),local=Buffer.alloc(30),central=Buffer.alloc(46);
  local.writeUInt32LE(0x04034b50);local.writeUInt16LE(data.length,26);
  central.writeUInt32LE(0x02014b50);central[5]=3;
  local.copy(central,6,4,28);
  central.writeUInt32LE(i===names.length-1?attr:name.endsWith('/')?0x41ed0010:0x81a40000,38);
  central.writeUInt32LE(offset,42);
  payload.push(local,data);table.push(central,data);
  offset+=local.length+data.length;
 }
 const end=Buffer.alloc(22),entries=Buffer.concat(table);
 end.writeUInt32LE(0x06054b50);end.writeUInt16LE(names.length,8);end.writeUInt16LE(names.length,10);
 end.writeUInt32LE(entries.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...payload,entries,end]);
}
it('plans only allowed WordPress core entries',()=>{
 const list=wordPressArchivePlan(fixture());
 expect(list.map(item=>item.name)).toContain('wp-admin/includes/upgrade.php');
 expect(list.at(-1)?.name).toBe('wp-login.php');
});
it.each(['../outside.php','wordpress/../outside.php','wordpress/wp-config.php','wordpress/wp-admin/../../outside.php',
 'wordpress/wp-admin/dir\\outside.php','wordpress/wp-admin/evil.php:ads','wordpress/wp-admin/CON.php',
 'wordpress/wp-admin/unexpected.exe','wordpress/wp-admin/.htaccess','wordpress/wp-includes/VERSION.php',
 'wordpress/wp-admin/.. /escape.php','wordpress/wp-admin/missing/file.php'])('rejects invalid entry: %s',name=>{
 expect(()=>wordPressArchivePlan(fixture(name))).toThrow(/WordPress/);
});
it('rejects links, forged filenames, excessive expansion and truncated ZIPs',()=>{
 expect(()=>wordPressArchivePlan(fixture('wordpress/wp-login.php',0xa1ff0000))).toThrow();
 const changed=fixture();changed[30]=0;
 expect(()=>wordPressArchivePlan(changed)).toThrow();
 const giant=fixture(),index=giant.readUInt32LE(giant.length-6);
 giant.writeUInt32LE(0xffffffff,index+24);
 expect(()=>wordPressArchivePlan(giant)).toThrow();
 expect(()=>wordPressArchivePlan(fixture().subarray(1))).toThrow();
});

let base:string,dest:string,cache:string;
beforeEach(()=>{
 base=mkdtempSync(path.join(realpathSync.native(tmpdir()),'localdeck-wp-zip-'));
 dest=path.join(base,'staging');cache=path.join(base,'cache');
 mkdirSync(dest);mkdirSync(cache);
});
afterEach(()=>{
 vi.unstubAllGlobals();
 if(path.dirname(base)===realpathSync.native(tmpdir())&&path.basename(base).startsWith('localdeck-wp-zip-'))rmSync(base,{recursive:true,force:true});
});
it('requires a separate, empty staging directory before network access',async()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 await expect(unpackWordPress(path.join(dest,'cache'),dest)).rejects.toThrow();
 writeFileSync(path.join(dest,'index.php'),'keep');
 await expect(unpackWordPress(cache,dest)).rejects.toThrow();
 expect(readFileSync(path.join(dest,'index.php'),'utf8')).toBe('keep');
 expect(fetch).not.toHaveBeenCalled();
});
it('does not execute, extract, replace or redownload a modified cache',async()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 const file=path.join(cache,'wordpress-'+wordpressVersion+'.zip');
 writeFileSync(file,fixture());
 await expect(unpackWordPress(cache,dest)).rejects.toThrow(/cache/);
 expect(fetch).not.toHaveBeenCalled();
 expect(readFileSync(file)).toEqual(fixture());
 expect(readdirSync(dest)).toEqual([]);
});
it('refuses partial responses and only downloads the HTTPS release with no redirects',async()=>{
 const fetch=vi.fn(async()=>new Response('short',{status:206}));
 vi.stubGlobal('fetch',fetch);
 await expect(unpackWordPress(cache,dest)).rejects.toThrow();
 expect(fetch).toHaveBeenCalledWith('https://wordpress.org/wordpress-'+wordpressVersion+'.zip',
  expect.objectContaining({credentials:'omit',redirect:'error'}));
 expect(readdirSync(cache)).toEqual([]);
 expect(readdirSync(dest)).toEqual([]);
});
it.skipIf(!process.env.LOCALDECK_WP_ARCHIVE_TEST)('checks the full download hash before caching, then installs offline',async()=>{
 const filename='wordpress-'+wordpressVersion+'.zip';
 const bytes=readFileSync(path.resolve('.validation','apps-wordpress-'+wordpressVersion,filename));
 const fetch=vi.fn(async()=>new Response(bytes));vi.stubGlobal('fetch',fetch);
 bytes[128]^=1;
 await expect(unpackWordPress(cache,dest)).rejects.toThrow(/WordPress/);
 expect(readdirSync(cache)).toEqual([]);
 expect(readdirSync(dest)).toEqual([]);
 bytes[128]^=1;
 await unpackWordPress(cache,dest);
 expect(readFileSync(path.join(cache,filename)).equals(bytes)).toBe(true);
 expect(readFileSync(path.join(dest,'wp-includes','version.php'),'utf8')).toContain("'"+wordpressVersion+"'");
 expect(readdirSync(dest)).not.toContain('wp-config.php');
 expect(fetch).toHaveBeenCalledTimes(2);
},60000);
it.skipIf(!process.env.LOCALDECK_WP_ARCHIVE_TEST)('validates and extracts the official archive without network access',async()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 await unpackWordPress(path.resolve('.validation','apps-wordpress-'+wordpressVersion),dest);
 expect(fetch).not.toHaveBeenCalled();
 expect(readFileSync(path.join(dest,'wp-includes','version.php'),'utf8')).toContain("'"+wordpressVersion+"'");
 expect(readdirSync(dest)).not.toContain('wp-config.php');
},60000);
