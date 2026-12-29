import {describe,expect,it,vi} from 'vitest';
import {checkPublishedVersion,downloadsPage} from './manual-check.js';
import {readFileSync} from 'node:fs';

const reply=(value:unknown)=>Response.json(value);
const version=(v:string)=>({schemaVersion:1,version:v});
describe('On-demand version notice',()=>{
  it.each([['2.2.1','current'],['2.1.9','current'],['2.2.10','available'],['3.0.0','available']])(
    '%s is %s',async (v,status)=>{
      const request=vi.fn(async()=>reply(version(v)));
      expect(await checkPublishedVersion('2.2.1',request)).toEqual({status,latestVersion:v});
      expect(request).toHaveBeenCalledOnce();
      expect(request).toHaveBeenCalledWith('https://localdeck.nl/api/version.php',expect.objectContaining({
        credentials:'omit',cache:'no-store',redirect:'error',method:'GET'
      }));
    });
  it('only accepts a stable version number, never instructions or a URL',async()=>{
    for(const bad of [{...version('3.0.0'),downloadUrl:'https://example.test/a.exe'},null,{},'3.0.0',
      {schemaVersion:2,version:'3.0.0'},...['03.1.1','v3.0.0','3.0','3.1.1-rc.1','3.1.1\n','9'.repeat(90)+'.1.1'].map(version)]){
      await expect(checkPublishedVersion('2.2.1',async()=>reply(bad))).rejects.toThrow();
    }
  });
  it('fails closed on unavailable, unexpected or large replies',async()=>{
    for(const bad of [new Response('<html>'),new Response('Error',{status:503}),Response.redirect('https://example.test/'),
      new Response(' '.repeat(1025),{headers:{'content-type':'application/json'}}),
      Response.json(version('4.0.0'),{headers:{'content-length':'3000'}})]){
      await expect(checkPublishedVersion('2.2.1',async()=>bad)).rejects.toThrow();
    }
    await expect(checkPublishedVersion('2.2.1',async()=>{throw Error('offline')})).rejects.toThrow();
  });
  it('only opens a fixed official page',()=>{
    expect(downloadsPage('en')).toBe('https://localdeck.nl/downloads.php?lang=en');
    expect(downloadsPage('nl&redirect=x')).toBe('https://localdeck.nl/downloads.php?lang=nl');
  });
  it('does not expose in-app installation or automatic checks',()=>{
    const main=readFileSync('electron/main.ts','utf8');
    const bridge=readFileSync('electron/preload.ts','utf8');
    for(const code of [main,bridge])expect(code).not.toMatch(/update:(?:download|rollback)|resolveUpdateManifest|downloadVerifiedUpdate|prepareFolderUpdate|autoUpdateCheck/);
    expect(main).toContain('if(manual!==true)');
    expect(main).toContain("if(update.status==='available')");
  });
});
