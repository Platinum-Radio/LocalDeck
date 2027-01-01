import {it,expect} from 'vitest';
import {applicationAdmin,applicationInput,usesDatabase} from './applications.js';
import {safeZipName,releases} from './application-archives.js';
import type {ApplicationRequest,InstalledApplication} from './types.js';
const request:ApplicationRequest={kind:'joomla',projectId:'$new',slug:'studio',title:'Studio',newProject:'Studio',
 username:'siteadmin',password:'just a test sample',email:'local@example.test'};
it('accepts both installation destinations for every catalog entry',()=>{
 for(const kind of ['wordpress','joomla','drupal','phpbb','prestashop','nextcloud','kanboard','portfolio','knowledge','board'] as const){
  const fresh={...request,kind},sub={...fresh,newProject:undefined,projectId:'project-1'};
  for(const input of [fresh,sub]){
   expect(()=>applicationInput(input)).not.toThrow();
   if(usesDatabase(kind)||kind==='nextcloud')expect(()=>applicationInput({...input,password:''})).toThrow();
  }
  expect(usesDatabase(kind)).toBe(kind==='wordpress'||Object.hasOwn(releases,kind));
 }
});
it('rejects invalid accounts, project names, reserved filenames and unsafe admin paths',()=>{
 for(const partial of [{newProject:' '},{slug:'../x'},{slug:'con'},{kind:'phpbb' as const,username:'x'},
  {kind:'prestashop' as const,title:'test=bad'},{kind:'drupal' as const,password:'x'.repeat(73)}])
  expect(()=>applicationInput({...request,...partial})).toThrow();
 const shop:InstalledApplication={kind:'prestashop',installedAt:'',slug:'shop',title:'Shop',version:'9'};
 for(const adminPath of ['//example.com','../admin','https://example.com','bad?param',''])
  expect(()=>applicationAdmin({...shop,adminPath})).toThrow();
 expect(applicationAdmin({...shop,adminPath:'admin438ax'})).toBe('admin438ax/');
 for(const filename of ['../foo','a/../b','a//index.php','D:/site','a/.git/config','NUL','file.php:extra','a\\z','/a','a.'])
  expect(safeZipName(filename)).toBe(false);
 expect(safeZipName('sites/default/.htaccess')).toBe(true);
});
