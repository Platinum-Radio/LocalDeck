import {describe,it,expect} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import type {Project} from './types.js';
import {activatePhp,installSiteHandlers,managerDir,managerHandlers} from './php-routing.js';
import {originalPhp} from './php-manager.js';

describe('PHP Manager routing',()=>{
 it('switches the managed alias, retains custom files and keeps the original copy',()=>{
  const base=path.resolve('.validation');
  mkdirSync(base,{recursive:true});
  const root=mkdtempSync(path.join(base,'pm-handler-'));
  try{
   const conf=path.join(root,'apache','conf');
   mkdirSync(conf,{recursive:true});
   const original=['ServerName app.local',' ScriptAlias /__localdeck_php__/ "D:/example/php/"',
    ' <Directory "D:/example/php">',' Options ExecCGI',' Require ip 127.0.0.1 ::1',' </Directory>',
    ' AddHandler app-php .php',' SetEnv TEMP "D:/tmp"',' Action app-php "/__localdeck_php__/php-cgi.exe"'].join('\r\n');
   const file=path.join(conf,'app.local.conf'),external=path.join(conf,'extra.local.conf');
   writeFileSync(file,original);writeFileSync(external,original);
   const p={id:'a',phpVersion:'8.5',localAliases:[{domain:'app.local',configHash:createHash('sha256').update(original).digest('hex')},
    {domain:'extra.local',configHash:'other'}]} as Project;
   const targets=[{version:'8.5',dir:path.join(root,'php')},{version:'8.6.1',dir:path.join(root,'php-8.6.1')}];
   const include=installSiteHandlers(root,p,targets);
   expect(readFileSync(file,'utf8')).toContain(include);
   expect(readFileSync(file,'utf8')).toContain('SetEnv TEMP');
   expect(readFileSync(file,'utf8')).not.toContain('Action app-php');
   expect(readFileSync(external,'utf8')).toBe(original);
   const site=managerDir(root,p.id);
   expect(readFileSync(path.join(site,'app.local.before-php.conf'),'utf8')).toBe(original);
   activatePhp(root,p.id,'8.6.1',targets[1].dir);
   expect(readFileSync(path.join(site,'active'),'utf8')).toBe('8.6.1');
   expect(installSiteHandlers(root,p,targets)).toBe(include);
   expect(readFileSync(path.join(site,'active'),'utf8')).toBe('8.5');
   expect(originalPhp(p,'8.5',root).follow).toBe(false);
  }finally{if(path.dirname(root)===base&&/^pm-handler-\w{6}$/.test(path.basename(root)))rmSync(root,{recursive:true})}
 });
 it('rejects bad version and path fragments',()=>{
  expect(()=>managerDir(path.resolve('.'),'../site')).toThrow();
  expect(()=>managerHandlers('a',[{version:'8.5\nbad',dir:'b'}])).toThrow();
  expect(()=>managerHandlers('a',[{version:'8.5',dir:'bad"'}])).toThrow();
 });
});
