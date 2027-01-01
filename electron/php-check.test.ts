import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {satisfiesPhp,checkPhp} from './php-check.js';
import {buildPhpIni} from './php-ini.js';
import type {Project} from './types.js';
import type {PhpConfig} from './php-manager-types.js';

describe('PHP Manager preflight',()=>{
 it('distinguishes common Composer operator ranges from unverified constraints',()=>{
  for(const r of ['^7.4 || ^8.1','>=8.2 <9','>= 8.3, <= 8.5.13','8.5.*','~8.4','~8.5.0','8.4 - 8.5','!=8.5.1','>=8.2|^7','*']){
   expect(satisfiesPhp('8.5.13',r),r).toBe(true);
  }
  for(const r of ['~8.4.0','^7.4 || >=8.6','>=8.1, !=8.5.13','<8.5','8.5.12','8.2 - 8.5.12','8.4.*'])expect(satisfiesPhp('8.5.13',r),r).toBe(false);
  for(const r of ['dev-branch','>=8.3 <unknown','^',''])expect(satisfiesPhp('8.5.13',r)).toBeUndefined();
 });
 const zip=path.resolve('runtime-packages','php.zip');
 for(const version of ['8.2','8.3','8.4','8.6']){
  const archive=path.resolve('runtime-packages','php-'+version+'.zip');
  it.runIf(process.platform==='win32'&&existsSync(archive))('tests the PHP '+version+' runtime with a clean site and a pinned Composer requirement',async()=>{
   const scratch=path.resolve('.run-work');
   mkdirSync(scratch,{recursive:true});
   const dir=mkdtempSync(path.join(scratch,'isolated php '));
   try{
    const root=path.join(dir,'site');
    mkdirSync(root);
    execFileSync('tar.exe',['-xf',archive,'-C',dir,'php.exe','php-cgi.exe','php8ts.dll','ext/php_mysqli.dll'],{windowsHide:true,timeout:15000});
    const config:PhpConfig={version,memory:256,upload:64,timeout:120,follow:true,errors:false,xdebug:false,extensions:{mysqli:true},ini:''};
    const project={path:root,id:'example',phpVersion:version,name:'test'} as Project;
    writeFileSync(path.join(dir,'php.ini'),'[PHP]\n');
    writeFileSync(path.join(root,'index.php'),"<?php throw new Exception('never execute');");
    writeFileSync(path.join(root,'lib.php'),"<?php function example() { mysql_query(''); }");
    writeFileSync(path.join(root,'composer.json'),JSON.stringify({require:{php:version+'.*','ext-mysqli':'*'}}));
    const scan=await checkPhp(dir,project,config,[version],true,false);
    expect(scan.blocked).toEqual([]);
    expect(scan.recommended).toBe(version);
    expect(scan.warnings.join()).toContain('mysql_query()');
    expect(scan.checked).toBe(2);
   }finally{
    if(path.dirname(dir)===scratch&&path.basename(dir).startsWith('isolated php '))rmSync(dir,{recursive:true});
   }
  },30000);
 }
 it.runIf(process.platform==='win32'&&existsSync(zip))('lints isolated PHP sources without running them and checks modules, INI and Composer',async()=>{
  const scratch=path.resolve('.run-work');
  mkdirSync(scratch,{recursive:true});
  const dir=mkdtempSync(path.join(scratch,'private php '));
  try{
   const root=path.join(dir,'site'),php=path.join(dir,'php.exe'),main=path.join(root,'index.php');
   mkdirSync(root);
   execFileSync('tar.exe',['-xf',zip,'-C',dir,'php.exe','php-cgi.exe','php8ts.dll','ext/php_mysqli.dll'],{windowsHide:true,timeout:15000});
   const config:PhpConfig={version:'8.5',memory:256,upload:64,timeout:120,follow:false,errors:false,xdebug:false,extensions:{},ini:'max_input_vars=5000'};
   const project={path:root,id:'example',phpVersion:'8.4',name:'test'} as Project;
   writeFileSync(path.join(dir,'php.ini'),'[PHP]\nextension=mysqli\nauto_prepend_file=ignored.php\n');
   writeFileSync(main,"<?php file_put_contents(__DIR__ . '/executed.txt', 'should never run');");
   writeFileSync(path.join(root,'composer.json'),JSON.stringify({require:{php:'^8.5','ext-mysqli':'*'}}));
   const generated=path.join(dir,'profile.ini');
   writeFileSync(generated,buildPhpIni(dir,config));
   const actual=execFileSync(php,['-c',generated,'-r','echo ini_get("memory_limit"),":",ini_get("max_input_vars"),":",(int)extension_loaded("mysqli");'],
    {windowsHide:true,encoding:'utf8',cwd:dir,env:{...process.env,PHP_INI_SCAN_DIR:''}});
   expect(actual).toBe('256M:5000:1');
   const versions=['8.4','8.5','8.6'];
   const scan=await checkPhp(dir,project,config,versions,false,true);
   expect(scan.blocked).toEqual([]);
   expect(scan.checked).toBe(1);
   expect(scan.extensions.find(x=>x.name==='mysqli')).toMatchObject({enabled:true,available:true});
   const off=await checkPhp(dir,project,{...config,extensions:{mysqli:false}},versions,false,false);
   expect(off.blocked.join()).toContain('mysqli');
   mkdirSync(path.join(root,'src'));
   writeFileSync(path.join(root,'src','bad.php'),'<?php if ( ) {}');
   writeFileSync(path.join(root,'src','old.php'),'<?php /* mysql_query(); */ $obj->each(); mysql_connect();');
   writeFileSync(path.join(root,'composer.lock'),JSON.stringify({packages:[{require:{php:'>=8.6'}}]}));
   const deep=await checkPhp(dir,project,config,versions,true,true);
   expect(deep.checked).toBe(3);
   expect(deep.warnings.join()).toContain('mysql_connect()');
   expect(deep.warnings.join()).not.toContain('mysql_query()');
   expect(deep.warnings.join()).not.toContain('each()');
   expect(deep.recommended).toBe('8.6');
   expect(deep.blocked.join()).toContain('Composer');
   expect(deep.blocked.join()).toContain('bad.php');
   expect(existsSync(path.join(root,'executed.txt'))).toBe(false);
   expect(readFileSync(path.join(dir,'php.ini'),'utf8')).toContain('ignored.php');
  }finally{
   if(path.dirname(dir)===scratch&&path.basename(dir).startsWith('private php '))rmSync(dir,{recursive:true});
  }
 },30000);
});
