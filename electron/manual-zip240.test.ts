import {expect,it,vi} from 'vitest';
import type {RuntimeManager} from './runtime.js';
import {checkLocalZip} from './smart230.js';

const stubs=vi.hoisted(()=>({
 verify:vi.fn((_exe:string,_args:string[],_options:unknown,done:(error:null)=>void)=>done(null)),
 prepare:vi.fn(),choose:vi.fn()
}));
vi.mock('electron',()=>({app:{getVersion:()=>'2.4.0'},dialog:{showOpenDialog:stubs.choose}}));
vi.mock('node:child_process',async importOriginal=>({
 ...await importOriginal<typeof import('node:child_process')>(),execFile:stubs.verify
}));
vi.mock('node:fs/promises',async importOriginal=>({
 ...await importOriginal<typeof import('node:fs/promises')>(),lstat:async()=>({isSymbolicLink:()=>false})
}));
vi.mock('./trust-scan.js',()=>({inspectInstallation:async()=>({checked:20,issues:[]})}));
vi.mock('./maintenance.js',()=>({prepareFolderUpdate:stubs.prepare}));

it('verifies a selected ZIP without applying it or quitting a manual-only release',async()=>{
 const runtime={snapshot:()=>({settings:{runtimeMode:'application'}})} as RuntimeManager;
 const file='C:\\Downloads/LocalDeck-2.4.1-Windows-x64.zip',hash='e'.repeat(64),quit=vi.fn();
 stubs.choose.mockResolvedValueOnce({canceled:false,filePaths:[file]});
 const result=await checkLocalZip(runtime,'C:\\LocalDeck',hash,quit);
 expect(result).toEqual({version:'2.4.1',checkedOnly:true});
 expect(stubs.verify).toHaveBeenCalledOnce();
 const args=stubs.verify.mock.calls[0][1];
 expect(args).toContain(file);
 expect(args).toContain(hash);
 expect(args).not.toContain('-Apply');
 expect(stubs.prepare).not.toHaveBeenCalled();
 expect(quit).not.toHaveBeenCalled();
});
