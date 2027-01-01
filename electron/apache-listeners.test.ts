import {describe,expect,it,onTestFinished} from 'vitest';
import {mkdtempDisposableSync,realpathSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {additionalListeners,apacheListenPorts} from './apache-listeners.js';

function directory(){
 const fixture=mkdtempDisposableSync(path.join(realpathSync.native(tmpdir()),'localdeck-listeners-'));
 onTestFinished(()=>fixture.remove());
 return fixture.path;
}

describe('Apache listeners',()=>{
 it('hergebruikt de HTTPS-listeners van een alias naast meerdere gedeelde en geïsoleerde websites',()=>{
  const dir=directory();
  const main=['Listen 127.0.0.1:80','Listen [::1]:80','IncludeOptional conf/localdeck-vhosts.conf',
   'IncludeOptional conf/oud.local.conf','Include "conf/studio.local.conf"',''].join('\r\n');
  writeFileSync(path.join(dir,'studio.local.conf'),'Listen 127.0.0.1:443 https\r\nListen [::1]:443 https\r\n<VirtualHost *:443>');
  writeFileSync(path.join(dir,'oud.local.conf'),'<VirtualHost *:443>');
  writeFileSync(path.join(dir,'localdeck-vhosts.conf'),'Listen 10080\nListen 9090');
  const generated=additionalListeners(main,dir,[10081,443,80,10080,443,10081]);
  expect(generated.split('\n')).toEqual(['Listen 127.0.0.1:10080','Listen [::1]:10080','Listen 127.0.0.1:10081','Listen [::1]:10081']);
  expect(apacheListenPorts(main,dir,generated)).toEqual([80,443,10080,10081]);
 });
 it('vult alleen het ontbrekende loopbackadres aan en telt wildcardpoorten één keer',()=>{
  const dir=directory();
  const main='Listen 80\nListen *:443 https\nListen 127.0.0.1:8080\nListen [::1]:9001\nListen [::]:9443 https';
  const extra=additionalListeners(main,dir,[80,443,8080,9001,9443]);
  expect(extra).toBe('Listen [::1]:8080\nListen 127.0.0.1:9001');
  expect(apacheListenPorts(main,dir,extra)).toEqual([80,443,8080,9001,9443]);
 });
 it('telt alleen echte Listen-regels en volgt geen geneste, vrije of ontbrekende includes',()=>{
  const dir=directory();
  writeFileSync(path.join(dir,'alias.local.conf'),' Include conf/unwanted.local.conf\n listen [::1]:8443 https');
  writeFileSync(path.join(dir,'unwanted.local.conf'),'Listen 4080');
  writeFileSync(path.join(dir,'custom.conf'),'Listen 4081');
  const main=['# Listen 9001','<VirtualHost *:9080>','Listen 0','Listen 65536','Listen 81','IncludeOptional conf/missing.local.conf',
   'IncludeOptional conf/custom.conf','Include conf/*.local.conf','Include conf/sub/../unwanted.local.conf',
   'IncludeOptional conf/alias.local.conf'].join('\n');
  expect(apacheListenPorts(main,dir,'Listen 127.0.0.1:10080')).toEqual([81,8443,10080]);
 });
 it('weigert doorverwijzingen in het configuratiepad',()=>{
  const dir=directory(),redirect=path.join(dir,'redirect');
  symlinkSync(directory(),redirect,process.platform==='win32'?'junction':'dir');
  expect(()=>apacheListenPorts('IncludeOptional conf/studio.local.conf',redirect,'')).toThrow(/Koppeling/);
 });
});
