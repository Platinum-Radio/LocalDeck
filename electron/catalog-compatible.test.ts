import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {crc32} from 'node:zlib';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

const sha=(body:Buffer)=>createHash('sha256').update(body).digest('hex');
const hash='f'.repeat(64);
const parent=realpathSync.native(tmpdir());
let root:string;
beforeEach(()=>{
 vi.resetModules();
 vi.stubGlobal('fetch',vi.fn(async()=>{throw Error('Network disabled')}));
 root=mkdtempSync(path.join(parent,'localdeck-patch-'));
});
afterEach(()=>{
 vi.unstubAllGlobals();
 if(path.dirname(root)===parent&&/^localdeck-patch-[A-Za-z0-9]{6}$/.test(path.basename(root))&&realpathSync.native(root)===root)
  rmSync(root,{recursive:true});
});

it('holds both previous installers until approved with the exact tested package',async()=>{
 const a=await import('./application-archives.js');
 const {symfony82Release}=await import('./application-dev.js');
 const {phpFor}=await import('./catalog-options.js');
 const c=await import('./catalog-channel.js');
 const enabled=new Set(['drupal','symfony']);
 const tested={drupal:a.drupal12Release,symfony:symfony82Release};
 expect(a.releases.drupal.version).toBe('11.5.1');
 expect(a.releases.symfony.version).toBe('7.4.99');
 for(const [id,pin] of Object.entries(tested)){
  expect(a.activateArchive(id,pin.version,hash,pin.size)).toBe(false);
  expect(a.activateArchive(id,pin.version,pin.sha,pin.size+1)).toBe(false);
 }
 const publish=(approved:boolean)=>c.useChannel(c.parseChannel({schema:1,revision:'a'.repeat(64),
  apps:Object.fromEntries(Object.entries(tested).map(([id,p])=>[id,approved
   ?{active:p.version,sha:p.sha,size:p.size}
   :{active:a.releases[id as 'drupal'|'symfony'].version,latest:p.version}]))}),enabled);
 publish(false);
 expect(a.releases.drupal.version).toBe('11.5.1');
 expect(a.releases.symfony.version).toBe('7.4.99');
 publish(true);
 expect(a.releases.drupal).toEqual(tested.drupal);
 expect(a.releases.symfony).toEqual(tested.symfony);
 expect(phpFor('drupal','8.3',['8.3','8.5'],a.releases.drupal.version)).toBe('8.5');
 expect(a.activateArchive('drupal','12.0.2',hash,1000)).toBe(true);
 expect(a.releases.drupal.prefix).toBe('drupal-12.0.2/');
 expect(a.activateArchive('drupal','12.0.1',tested.drupal.sha,tested.drupal.size)).toBe(false);
 expect(a.activateArchive('drupal','11.5.2',hash,1000)).toBe(false);
 expect(a.activateArchive('symfony','8.3.99',hash,1000)).toBe(false);
});
it('derives only fixed provider URLs and package prefixes for stable patches',async()=>{
 const a=await import('./application-archives.js');
 const next={
  joomla:'6.2.3',drupal:'11.5.2',phpbb:'3.3.21',kanboard:'1.2.61',
  grav:'2.2.49',dokuwiki:'2026-07-14e',piwigo:'16.5.1',yourls:'1.10.7',osticket:'1.18.6',
  flarum:'2.1.2',mediawiki:'1.47.3',woocommerce:'11.4.3',opencart:'4.1.0.5',
  dolibarr:'24.0.5',matomo:'6.0.2',humhub:'1.19.7'
 };
 for(const id of Object.keys(next) as (keyof typeof next)[]){
  const pinned=a.releases[id],version=next[id];
  const source=pinned.source.replaceAll(pinned.version,version);
  expect(a.archiveSource(id,pinned.version)).toBe(pinned.source);
  expect(a.compatibleVersion(id,pinned.version,version)).toBe(true);
  expect(a.archiveSource(id,version)).toBe(source);
  expect(a.activateArchive(id,version,hash,200_000_000)).toBe(true);
  expect(a.releases[id]).toEqual({version,sha:hash,size:200_000_000,source,prefix:pinned.prefix.replaceAll(pinned.version,version)});
  expect(a.activateArchive(id,version,hash,200_000_000)).toBe(true);
  expect(a.activateArchive(id,version,hash,1)).toBe(false);
  expect(a.activateArchive(id,pinned.version,pinned.sha,pinned.size)).toBe(false);
  expect(a.archiveSource(id,pinned.version)).toBeUndefined();
 }
 expect(a.activateArchive('joomla-lts','5.4.13',hash,1000)).toBe(true);
 expect(a.joomlaLts.source).toBe('https://github.com/joomla/joomla-cms/releases/download/5.4.13/Joomla_5.4.13-Stable-Full_Package.zip');
 expect(a.releases.joomla.version).toBe('6.2.3');
 expect(fetch).not.toHaveBeenCalled();
});

it('rejects invalid pins, unsupported installers and other release lines without side effects',async()=>{
 const a=await import('./application-archives.js'),wp=await import('./application-package.js');
 const snapshot=()=>JSON.stringify([a.releases,a.joomlaLts,wp.wordpressVersion,wp.wordpressSha,wp.wordpressSize]);
 const before=snapshot();
 for(const [id,version] of [
  ['moodle','5.3.3'],['nextcloud','35.0.5'],['prestashop','9.2.3'],['laravel','13.11.1'],['symfony','7.4.100'],
  ['__proto__','1.2.3'],['constructor','1.2.3'],['wordpress-nl','7.2.1'],['wordpress','7.2.0'],
  ['wordpress','7.2.01'],['wordpress','7.2.1-rc.1'],['wordpress','7.3.1'],['wordpress','7.2.1/../latest'],
  ['drupal','11.5.2?query'],['drupal','11.5.10000'],['drupal','11.6.1'],['drupal','11.5.2.1'],
  ['joomla','5.4.13'],['joomla-lts','6.2.3'],['opencart','4.1.1.0'],['opencart','4.1.5'],
  ['dokuwiki','2026-07-15a'],['dokuwiki','2026-07-14E'],['dokuwiki','2026-07-14cc'],['dokuwiki','2026-07-14b']
 ]){
  expect(a.archiveSource(id,version)).toBeUndefined();
  expect(a.activateArchive(id,version,hash,1024)).toBe(false);
 }
 for(const [id,version] of [['drupal','11.5.2'],['wordpress','7.2.1'],['joomla-lts','5.4.13']]){
  for(const size of [0,-5,1.1,200_000_001,NaN,Infinity])expect(a.activateArchive(id,version,hash,size)).toBe(false);
  for(const sum of [hash.toUpperCase(),hash.slice(1),hash+'f','x'.repeat(64)])expect(a.activateArchive(id,version,sum,1000)).toBe(false);
 }
 expect(a.activateArchive('wordpress','7.2',hash,1000)).toBe(false);
 expect(snapshot()).toBe(before);
 expect(fetch).not.toHaveBeenCalled();
});

// Stored test entry. No PHP is run and no external archives are requested.
function zip(name:string,body:Buffer){
 const filename=Buffer.from(name),header=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22);
 header.writeUInt32LE(0x04034b50);header.writeUInt32LE(crc32(body),14);
 header.writeUInt32LE(body.length,18);header.writeUInt32LE(body.length,22);header.writeUInt16LE(filename.length,26);
 central.writeUInt32LE(0x02014b50);header.copy(central,6,4,30);
 end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);
 end.writeUInt32LE(central.length+filename.length,12);end.writeUInt32LE(header.length+filename.length+body.length,16);
 return Buffer.concat([header,filename,body,central,filename,end]);
}
it('verifies dynamic Drupal bytes and extracts only the updated prefix',async()=>{
 const a=await import('./application-archives.js');
 const data=zip('drupal-11.5.2/index.php',Buffer.from('fixture'));
 expect(a.activateArchive('drupal','11.5.2',sha(data),data.length)).toBe(true);
 const cache=path.join(root,'cache'),stage=path.join(root,'stage');
 mkdirSync(stage);
 const request=vi.fn(async()=>new Response(data));vi.stubGlobal('fetch',request);
 await expect(a.fetchArchive('drupal',cache,'11.5.1')).rejects.toThrow();
 expect(request).not.toHaveBeenCalled();
 await a.unpackApplication('drupal',cache,stage,'11.5.2');
 expect(readFileSync(path.join(stage,'index.php'),'utf8')).toBe('fixture');
 expect(request).toHaveBeenCalledWith('https://ftp.drupal.org/files/projects/drupal-11.5.2.zip',
  expect.objectContaining({credentials:'omit',redirect:'manual'}));
 const file=path.join(cache,'drupal-11.5.2.zip');
 data[0]^=1;writeFileSync(file,data);
 await expect(a.fetchArchive('drupal',cache)).rejects.toThrow();
 expect(request).toHaveBeenCalledTimes(1);
});
it('never mixes an in-flight download with a newer catalog pin',async()=>{
 const a=await import('./application-archives.js');
 const data=zip('drupal-11.5.2/index.php',Buffer.from('fixture'));
 expect(a.activateArchive('drupal','11.5.2',sha(data),data.length)).toBe(true);
 const cache=path.join(root,'cache'),stage=path.join(root,'stage');
 mkdirSync(stage);
 vi.stubGlobal('fetch',vi.fn(async()=>{
  a.activateArchive('drupal','11.5.3',hash,1000);
  return new Response(data);
 }));
 await expect(a.unpackApplication('drupal',cache,stage)).rejects.toThrow(/gewijzigd/);
 expect(readdirSync(cache)).toEqual(['drupal-11.5.2.zip']);
 expect(readdirSync(stage)).toEqual([]);
});
it('uses a single WordPress pin for the cache, download and local preview, preserving language and ZIP checks',async()=>{
 const a=await import('./application-archives.js'),wp=await import('./application-package.js');
 const cache=path.join(root,'applications','cache'),stage=path.join(root,'stage');
 mkdirSync(stage);
 const image=Buffer.from('preview'),data=zip('wordpress/wp-content/themes/twentytwentyfive/screenshot.png',image);
 expect(a.activateArchive('wordpress','7.2.1',sha(data),data.length)).toBe(true);
 expect([wp.wordpressVersion,wp.wordpressSize,wp.wordpressSha]).toEqual(['7.2.1',data.length,sha(data)]);
 expect(a.language.version).toBe('7.2');
 const request=vi.fn(async()=>new Response(data));vi.stubGlobal('fetch',request);
 expect(await wp.verifiedZip(cache)).toEqual(data);
 expect(request).toHaveBeenCalledWith('https://wordpress.org/wordpress-7.2.1.zip',
  expect.objectContaining({credentials:'omit',redirect:'error'}));
 expect(await a.cachedPreview(root,'wordpress')).toBe('data:image/png;base64,'+image.toString('base64'));
 await expect(wp.unpackWordPress(cache,stage)).rejects.toThrow(/WordPress/);
 expect(readdirSync(stage)).toEqual([]);
 data[0]^=1;writeFileSync(path.join(cache,'wordpress-7.2.1.zip'),data);
 expect(await a.cachedPreview(root,'wordpress')).toBeUndefined();
 await expect(wp.verifiedZip(cache)).rejects.toThrow(/cache/);
 expect(request).toHaveBeenCalledTimes(1);
});

it('checks phpBB distribution constants before passing the patch version to its installer',async()=>{
 const a=await import('./application-archives.js');
 expect(a.activateArchive('phpbb','3.3.21',hash,1000)).toBe(true);
 const installPhp=vi.fn(async()=>{writeFileSync(path.join(root,'config.php'),'PHPBB_INSTALLED')});
 vi.doMock('./application-dphp.js',()=>({installPhp}));
 try{
  const {setupPhpBB}=await import('./application-phpbb.js');
  const input={username:'Example',password:'Example-Test-Only',directory:root} as Parameters<typeof setupPhpBB>[0];
  mkdirSync(path.join(root,'includes'));
  const file=path.join(root,'includes','constants.php');
  writeFileSync(file,"@define('PHPBB_VERSION', '3.3.20');");
  await expect(setupPhpBB(input)).rejects.toThrow(/versie/);
  expect(installPhp).not.toHaveBeenCalled();
  writeFileSync(file,"@define('PHPBB_VERSION', '3.3.21');");
  await setupPhpBB(input);
  expect(installPhp).toHaveBeenCalledWith('phpBB',input,expect.any(Array),expect.stringContaining("define('PHPBB_VERSION','3.3.21');"));
 }finally{vi.doUnmock('./application-dphp.js')}
});
