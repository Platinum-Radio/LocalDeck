import {expect,it,vi} from 'vitest';
import {EventEmitter} from 'node:events';
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {RuntimeManager} from './runtime.js';
import {catalogView} from './catalog-store.js';
import {appRequirements} from '../src/appReadiness240';

const launch=vi.hoisted(()=>vi.fn());
vi.mock('node:child_process',async importOriginal=>({
 ...await importOriginal<typeof import('node:child_process')>(),
 spawn:launch,spawnSync:()=>({status:1})
}));
vi.mock('./catalog-bundle.json',()=>({default:[]}));

it('makes bundled PHP available to the catalog in the first session without a restart',async()=>{
 const base=realpathSync.native(tmpdir()),root=mkdtempSync(path.join(base,'ld-first240-'));
 try{
  vi.spyOn(RuntimeManager.prototype,'runDiagnostics').mockImplementation(function(this:RuntimeManager){
   return Promise.resolve(this.snapshot());
  });
  const runtime=new RuntimeManager(root,{allowSimulation:false});
  const before=runtime.snapshot();
  const wordpress=catalogView(before,true).cards.find(c=>c.id==='wordpress')!;
  expect(before.settings.autoCatalogSync).toBe(false);
  expect(before.phpVersions.filter(v=>v.installed)).toHaveLength(0);
  expect(appRequirements(before,wordpress).missing).toContain('PHP 8.5');
  const child=Object.assign(new EventEmitter(),{stdout:new EventEmitter(),stderr:new EventEmitter()});
  launch.mockReturnValueOnce(child);
  const pending=runtime.installRuntime('fixture.ps1');
  for(const name of ['runtime.json','apache/bin/httpd.exe','mysql/bin/mysqld.exe','phpmyadmin/index.php',
    'mailpit/mailpit.exe','redis/redis-server.exe','php/php.exe','php/php-cgi.exe','php-8.4/php.exe','php-8.4/php-cgi.exe']){
   const file=path.join(root,name);
   mkdirSync(path.dirname(file),{recursive:true});
   writeFileSync(file,name==='runtime.json'?'{}':'');
  }
  child.emit('exit',0);
  const next=await pending;
  expect(next.installation.status).toBe('installed');
  expect(next.phpVersions.filter(v=>v.installed).map(v=>v.version)).toEqual(['8.4','8.5']);
  expect(next.phpVersions.filter(v=>v.active).map(v=>v.version)).toEqual(['8.5']);
  expect(appRequirements(next,wordpress).missing).toEqual([]);
  expect(next.components.find(c=>c.id==='php-8.4')?.installed).toBe(true);
  runtime.updateSettings({autoCatalogSync:true,firstRunComplete:true});
  const restart=new RuntimeManager(root,{allowSimulation:false}).snapshot();
  expect(restart.phpVersions).toEqual(next.phpVersions);
  expect(restart.settings).toMatchObject({autoCatalogSync:true,autoUpdateCheck:false});
 }finally{
  vi.restoreAllMocks();
  if(path.dirname(root)===base&&/^ld-first240-[A-Za-z0-9]{6}$/.test(path.basename(root))&&realpathSync.native(root)===root)
   rmSync(root,{recursive:true,maxRetries:3});
 }
});
