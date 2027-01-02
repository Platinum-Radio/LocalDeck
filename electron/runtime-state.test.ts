import {it,expect,vi} from 'vitest';
import {fsyncSync} from 'node:fs';
import {existsSync,linkSync,mkdtempDisposableSync,readFileSync,readdirSync,realpathSync,statSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {RuntimeStateError,RuntimeStateStore} from './runtime-state.js';
import {RuntimeManager} from './runtime.js';

vi.mock('node:fs',async original=>{
 const fs=await original<typeof import('node:fs')>();
 return {...fs,fsyncSync:vi.fn(fs.fsyncSync)};
});

function setup(){
 const folder=mkdtempDisposableSync(path.join(realpathSync.native(tmpdir()),'localdeck-state-'));
 const file=path.join(folder.path,'state.json'),mirror=path.join(folder.path,'state.recovery.json');
 const open=()=>new RuntimeStateStore(file);
 return {folder,file,mirror,open,[Symbol.dispose]:()=>folder.remove()};
}
const original={projects:[{id:'p',name:'Demo',domain:'demo.local',path:'sample'}],databases:[{id:'db',name:'demo'}],settings:{language:'nl'}};

it('accepts a legacy partial BOM file and updates its mirror, skipping unchanged writes',()=>{
 using env=setup();
 writeFileSync(env.file,'\uFEFF{"settings":{"language":"en"}}');
 const store=env.open();
 expect(store.load()).toEqual({settings:{language:'en'}});
 expect(store.save(original)).toBe(true);
 const version=statSync(env.file,{bigint:true});
 expect(store.save(original)).toBe(true);
 expect(statSync(env.file,{bigint:true}).ino).toBe(version.ino);
 expect(readFileSync(env.mirror)).toEqual(readFileSync(env.file));
 expect(env.open().load()).toEqual(original);
 expect(readdirSync(env.folder.path).sort()).toEqual(['state.json','state.recovery.json']);
});
it('does not silently recreate missing state or revive removed sites from an older mirror',()=>{
 using env=setup();
 const store=env.open();
 expect(store.load()).toBeNull();
 store.save(original);
 const removed={...original,projects:[],databases:[]};
 store.save(removed);
 expect(JSON.parse(readFileSync(env.mirror,'utf8'))).toEqual(removed);
 unlinkSync(env.file);
 expect(()=>env.open().load()).toThrow(RuntimeStateError);
 expect(()=>store.save(original)).toThrow(RuntimeStateError);
 expect(existsSync(env.file)).toBe(false);
});
it('refuses to overwrite a newer revision until the second owner reloads it',()=>{
 using env=setup();
 const first=env.open(),second=env.open();
 first.load();second.load();
 first.save(original);
 expect(()=>second.save({settings:{language:'en'}})).toThrow(/Workspace changed/);
 expect(second.load()).toEqual(original);
 const next={...original,settings:{language:'en'}};
 expect(second.save(next)).toBe(true);
 expect(()=>first.save(original)).toThrow(/Workspace changed/);
 expect(first.load()).toEqual(next);
 expect(first.save(original)).toBe(true);
 expect(JSON.parse(readFileSync(env.mirror,'utf8'))).toEqual(original);
});
it('preserves the original bytes and never exposes bad JSON in an error',()=>{
 using env=setup();
 const store=env.open();
 store.load();store.save(original);
 const saved=readFileSync(env.mirror);
 for(const input of ['{"password":"do-not-show"', 'null','{}','[]','{"projects":[null]}','{"databases":{}}',
                     '{"projects":[{}]}','{"serviceIntent":{"mysql":"no"}}','{"update":{"history":"invalid"}}',
                     '{"settings":"invalid"}',Buffer.from([0x7b,0x22,0xff,0x22,0x7d])]){
  writeFileSync(env.file,input);
  expect(()=>new RuntimeManager(env.folder.path,{folderMode:true})).toThrow(RuntimeStateError);
  expect(()=>env.open().load()).not.toThrow(/do-not-show/);
  expect(()=>store.save(original)).toThrow(RuntimeStateError);
  expect(readFileSync(env.file)).toEqual(Buffer.from(input));
  expect(readFileSync(env.mirror)).toEqual(saved);
 }
});
it('protects linked files and separates a mirror failure from a committed write',()=>{
 using env=setup();
 const store=env.open(),other=path.join(env.folder.path,'other');
 store.load();
 writeFileSync(other,'not a state file');
 linkSync(other,env.mirror);
 expect(store.save(original)).toBe(false);
 expect(env.open().load()).toEqual(original);
 expect(readFileSync(other,'utf8')).toBe('not a state file');
 unlinkSync(env.mirror);
 expect(store.save(original)).toBe(true);
 expect(readFileSync(env.file)).toEqual(readFileSync(env.mirror));
 unlinkSync(env.file);
 linkSync(other,env.file);
 expect(()=>store.save(original)).toThrow(RuntimeStateError);
 expect(()=>env.open().load()).toThrow(RuntimeStateError);
 expect(readFileSync(other,'utf8')).toBe('not a state file');
});
it('treats a discontinued installation with an unfinished legacy save as existing data',()=>{
 using env=setup();
 writeFileSync(env.file+'.tmp',JSON.stringify(original));
 expect(()=>env.open().load()).toThrow(RuntimeStateError);
 expect(existsSync(env.file)).toBe(false);
});
it('leaves the previous workspace and its recovery copy intact if flushing an update fails',()=>{
 using env=setup();
 const store=env.open();
 store.load();
 store.save(original);
 vi.mocked(fsyncSync).mockImplementationOnce(()=>{throw Error('ENOSPC')});
 expect(()=>store.save({settings:{language:'en'}})).toThrow(/Workspace not saved/);
 expect(env.open().load()).toEqual(original);
 expect(readFileSync(env.mirror)).toEqual(readFileSync(env.file));
 expect(readdirSync(env.folder.path).sort()).toEqual(['state.json','state.recovery.json']);
});
