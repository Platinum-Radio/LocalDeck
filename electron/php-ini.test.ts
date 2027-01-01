import path from 'node:path';
import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {buildPhpIni,phpIniPlan,validateConfig} from './php-ini.js';
import type {PhpConfig} from './php-manager-types.js';

const config:PhpConfig={version:'8.5',memory:256,upload:64,timeout:120,follow:false,errors:false,xdebug:false,extensions:{},ini:''};
const scratch=path.resolve('.run-work');
const source='[PHP]\r\nextension=curl\r\nextension="php_mbstring.dll" ; plugin\r\n;extension=gd\r\nextension=exif\r\nauto_prepend_file=ignored.php\r\n';
let dir:string;
beforeEach(()=>{
 mkdirSync(scratch,{recursive:true});
 dir=mkdtempSync(path.join(scratch,'php settings '));
 mkdirSync(path.join(dir,'ext'));
 writeFileSync(path.join(dir,'php.ini'),source);
 for(const name of ['curl','mbstring','exif','gd','xdebug-3.5.0-8.5-nts-vs17-x86_64'])writeFileSync(path.join(dir,'ext','php_'+name+'.dll'),'fixture');
});
afterEach(()=>{
 if(path.dirname(dir)===scratch&&path.basename(dir).startsWith('php settings '))rmSync(dir,{recursive:true});
});
describe('Per-site PHP settings',()=>{
 it('starts from the active modules, not arbitrary directives and never edits the shared INI',()=>{
  const text=buildPhpIni(dir,{...config,version:'8.5.13',ini:'max_input_vars = 5000\r\ndate.timezone=Europe/Amsterdam\n; comment',extensions:{curl:false,gd:true}});
  expect(text).toContain('memory_limit=256M');
  expect(text).toContain('upload_max_filesize=64M');
  expect(text).toContain('post_max_size=72M');
  expect(text).toContain('max_execution_time=120');
  expect(text).toContain('display_errors=Off');
  expect(text).toContain('extension=gd');
  expect(text).toContain('extension=mbstring');
  expect(text).toContain('extension=exif');
  expect(text.indexOf('extension=exif')).toBeGreaterThan(text.indexOf('extension=mbstring'));
  expect(text).toContain('user_ini.filename=""');
  expect(text).toContain('date.timezone=Europe/Amsterdam');
  expect(text).toContain('max_input_vars=5000');
  expect(text).not.toMatch(/auto_prepend|xdebug|extension=curl/);
  expect(readFileSync(path.join(dir,'php.ini'),'utf8')).toBe(source);
 });
 it('restricts Xdebug to local, explicit triggers, and rejects unavailable extensions',()=>{
  const text=buildPhpIni(dir,{...config,xdebug:true});
  expect(text).toContain('zend_extension=php_xdebug-3.5.0-8.5-nts-vs17-x86_64.dll');
  expect(text).toContain('xdebug.client_host=127.0.0.1');
  expect(text).toContain('xdebug.start_with_request=trigger');
  expect(text).toContain('xdebug.discover_client_host=0');
  expect(phpIniPlan(dir,{...config,extensions:{intl:true}}).missing).toEqual(['intl']);
  expect(()=>buildPhpIni(dir,{...config,extensions:{intl:true}})).toThrow(/intl/);
 });
 it('rejects invalid numbers, paths, directives and substitutions, including additional lines',()=>{
  for(const patch of [{memory:1},{memory:Infinity},{upload:0},{timeout:1.5},{follow:1},{xdebug:'yes'},{version:'8.5.1.2'},
   {version:'../8.2'},{extensions:{'../file':true}},{extensions:{constructor:false}},{extensions:{curl:'On'}},{ini:'a'.repeat(2049)}]){
   expect(()=>validateConfig({...config,...patch} as PhpConfig)).toThrow();
  }
  for(const ini of ['zend_extension=php_xdebug.dll','auto_prepend_file=a.php','extension_dir=C:/sites','allow_url_include=On',
   'extension=ffi','[PATH=folder]','max_input_vars=5000\nextension=dummy','precision=3; php','max_input_vars=5000\nMAX_INPUT_VARS=50',
   'xdebug.client_host=127.0.0.2','date.timezone=$'+'{MAIL}','date.timezone=../../tmp'])expect(()=>validateConfig({...config,ini})).toThrow();
 });
});
