import {afterEach,describe,expect,it,vi} from 'vitest';
import {link,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {readBounded} from './capsule-format.js';
import {readCompact,readPins,readTheme,writeCompact,writePin,writeTheme} from '../src/deckPreferences';

afterEach(()=>vi.unstubAllGlobals());

describe('Bounded reads',()=>{
  it('accepts regular files, enforces size, rejects hard links and preserves ENOENT',async()=>{
    const parent=await realpath(tmpdir());
    const dir=await mkdtemp(path.join(parent,'ld-read-'));
    const file=path.join(dir,'sample');
    try{
      await expect(readBounded(file,4)).rejects.toMatchObject({code:'ENOENT'});
      await writeFile(file,'test',{flag:'wx'});
      expect((await readBounded(file,4)).toString()).toBe('test');
      await expect(readBounded(file,3)).rejects.toThrow();
      await link(file,path.join(dir,'second'));
      await expect(readBounded(file,4)).rejects.toThrow();
    } finally {
      if(path.dirname(dir)===parent && /^ld-read-[a-zA-Z0-9]{6}$/.test(path.basename(dir)) && await realpath(dir)===dir)
        await rm(dir,{recursive:true});
    }
  });
});

it('migrates favorite flags without storing project or IPC data as preferences',async()=>{
  const id='00000000-0000-4000-8000-111111111111';
  const store=new Map([['deck13:pins',JSON.stringify([id])]]);
  vi.stubGlobal('localStorage',{
    getItem:(key:string)=>store.get(key)??null,
    setItem:(key:string,value:string)=>store.set(key,value),
    removeItem:(key:string)=>store.delete(key)
  });
  expect(await readPins([id,'other'])).toEqual([id]);
  expect(store.has('deck13:pins')).toBe(false);
  expect([...store.keys()][0]).toMatch(/^deck20:pin:[0-9a-f]{64}$/);
  await writePin('another',true);
  await writePin(id,false);
  await writePin('invalid/path',true);
  expect(await readPins([id,'another'])).toEqual(['another']);
  writeCompact(true);
  writeTheme('system');
  expect(readCompact()).toBe(true);
  expect(readTheme()).toBe('system');
  writeTheme('not-a-theme');
  expect(readTheme()).toBe('dark');
  expect([...store.values()].sort()).toEqual(['"dark"','1','true']);
});
