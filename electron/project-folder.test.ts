import {describe,expect,it} from 'vitest';
import path from 'node:path';
import {mkdtempDisposableSync,readFileSync,readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {newProjectFolder,projectSlug} from './project-folder.js';

describe('Projectwizard: naam en map',()=>{
 it.each([
  [' Mijn  Nieuwe   Website ','mijn-nieuwe-website'],
  ['Tést Café.local','test-cafe'],
  ['Webpagina.TEST','webpagina'],
  ['Een Proef.localhost','een-proef'],
  ['project-123','project-123'],
 ])('gebruikt dezelfde naam voor map en domein: %s',(name,slug)=>{
  const result=newProjectFolder(name,'D:\\Lokale sites\\',[]);
  expect(result).toEqual({slug,destination:'D:\\Lokale sites\\'+slug,valid:true,taken:false});
  expect(result.destination).toBe(path.win32.join('D:\\Lokale sites',projectSlug(name)));
 });
 it('volgt de gekozen bovenliggende map en vergelijkt Windows-paden onafhankelijk van hoofdletters',()=>{
  const projects=[{path:'D:\\Sites\\Mijn-Website\\'}];
  expect(newProjectFolder('Mijn Website','d:/sites/',projects).taken).toBe(true);
  expect(newProjectFolder('Mijn Website','E:\\',projects)).toMatchObject({destination:'E:\\mijn-website',taken:false});
  expect(newProjectFolder('Mijn Website','',projects).destination).toBe('');
 });
 it.each(['   ','...','NUL','com1.local','prn','lpt9','a'.repeat(64)])('weigert ongeldige mapnaam %s',name=>{
  expect(newProjectFolder(name,'D:\\websites',[])).toMatchObject({valid:false,destination:''});
 });
 it.skipIf(process.platform!=='win32')('maakt de getoonde PHP-map exact één keer aan, ook bij spaties in het pad',()=>{
  const base=mkdtempDisposableSync(path.join(tmpdir(),'LocalDeck maptest '));
  try{
   const folder=newProjectFolder('Mijn Nieuwe Site.local',base.path,[]);
   execFileSync('pwsh.exe',['-NoProfile','-NonInteractive','-File',path.resolve('scripts/scaffold-project.ps1'),
    '-Template','php','-RuntimeDir',base.path,'-ParentDir',base.path,'-Slug',folder.slug],{windowsHide:true});
   expect(readdirSync(base.path)).toEqual([folder.slug]);
   expect(readFileSync(path.join(folder.destination,'index.php'),'utf8')).toContain('<?php');
  }finally{base.remove()}
 },15000);
});
