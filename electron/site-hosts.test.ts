import {describe,it,expect} from 'vitest';
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {planLocalHosts,syncManagedFile,syncSiteHosts} from './site-hosts.js';

describe('Website openen zonder script',()=>{
 it('hergebruikt handmatige regels, .localhost en .test met DNS',()=>{
  const text='# eigenaar é\r\n127.0.0.1 depitstraat.local # handmatig\r\n';
  expect(planLocalHosts(text,['depitstraat.local','faboo.localhost','one.test'],false)).toBe(text);
 });
 it('weigert niet-lokale bestemmingen, onbeheerde inhoud, beschadigde blokken en ongeldige namen',()=>{
  for(const text of ['127.0.0.1 app.local\n192.0.2.1 APP.local','# LocalDeck BEGIN\n127.0.0.1 other.invalid\n# LocalDeck END','# LocalDeck BEGIN\n# LocalDeck BEGIN\n# LocalDeck END','\0'])
    expect(()=>planLocalHosts(text,['app.local'],true)).toThrow();
  for(const name of ['bad.net','site.local\nexample.local','-app.test','*.local'])expect(()=>planLocalHosts('',[name],true)).toThrow();
 });
 it('werkt één beheerd blok bij en bewaart de eerste kopie byte voor byte',()=>{
  const dir=mkdtempSync(path.join(realpathSync.native(tmpdir()),'ld-hosts-'));
  try{
   const file=path.join(dir,'hosts');
   const start=Buffer.from('# \xe9\n# LocalDeck BEGIN\r\n127.0.0.1 old.local\r\n# LocalDeck END\r\n127.0.0.1 faboo.local\n','latin1');
   writeFileSync(file,start);
   const names=['imagegenerator.local','depitstraat.local','faboo.local'];
   expect(syncManagedFile(file,names,true)).toBe(true);
   const actual=readFileSync(file,'latin1');
   expect(actual).toBe('# \xe9\n# LocalDeck BEGIN\r\n127.0.0.1 imagegenerator.local\r\n::1 imagegenerator.local\r\n127.0.0.1 depitstraat.local\r\n::1 depitstraat.local\r\n# LocalDeck END\r\n127.0.0.1 faboo.local\n');
   expect(planLocalHosts(actual,names,true)).toBe(actual);
   expect(syncManagedFile(file,names.slice(1),true)).toBe(true);
   expect(readFileSync(file+'.localdeck.bak')).toEqual(start);
  }finally{rmSync(dir,{recursive:true,force:true})}
 });
 it('raakt Windows niet in simulatiemodus',async()=>{
  await syncSiteHosts({settings:{simulationMode:true},projects:[]} as Parameters<typeof syncSiteHosts>[0],async()=>{throw Error('script')});
 });
});
