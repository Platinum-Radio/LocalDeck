import {beforeEach,afterEach,expect,it,vi} from 'vitest';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,existsSync,realpathSync,rmSync} from 'node:fs';
import {RuntimeManager} from './runtime.js';
import {planRename,executeRename} from './rename.js';
import {testApache} from './rename-routes.js';
vi.mock('./rename-routes.js',async original=>({...await original<typeof import('./rename-routes.js')>(),testApache:vi.fn(async()=>{})}));
let base:string,root:string,sites:string,source:string,data:string,runtime:RuntimeManager,id:string;
const hooks={lock:vi.fn(),stop:()=>runtime.setRenameApache(false),start:()=>runtime.setRenameApache(true),hosts:vi.fn(async()=>{throw Error('Geen Windows-mutaties in deze test')})};
const preview=()=>planRename(runtime,id,'Nieuwe site.nl');
const apply=(token:string)=>executeRename(runtime,id,'Nieuwe site.nl',token,hooks);
beforeEach(()=>{
 base=mkdtempSync(path.join(realpathSync.native(tmpdir()),'localdeck-rename-integration-'));
 root=path.join(base,'runtime');sites=path.join(base,'websites');source=path.join(sites,'demo');data=path.join(base,'data','demo');
 mkdirSync(sites);mkdirSync(path.join(root,'apache','conf'),{recursive:true});
 writeFileSync(path.join(root,'apache','conf','httpd-localdeck.conf'),'# test');
 runtime=new RuntimeManager(root,{projectsDirectory:sites,webRootDirectory:sites,folderMode:true,allowSimulation:false});
 mkdirSync(path.join(source,'public'),{recursive:true});mkdirSync(data,{recursive:true});
 writeFileSync(path.join(data,'test.txt'),'privé');
 writeFileSync(path.join(source,'.env'),'APP_URL=http://demo.localhost/');
 const added=runtime.addProject({name:'Demo',domain:'demo.localhost',path:source,siteDataDirectory:'demo',documentRoot:path.join(source,'public'),phpVersion:runtime.snapshot().settings.defaultPhpVersion,secure:false},true);
 id=added.projects.find(p=>p.name==='Demo')!.id;
});
afterEach(()=>{
 if(path.dirname(base)===realpathSync.native(tmpdir())&&path.basename(base).startsWith('localdeck-rename-integration-'))rmSync(base,{recursive:true,force:true});
});
it('moves managed folders and preserves the same project identity, document root and settings',async()=>{
 const plan=await preview();
 expect(existsSync(source)).toBe(true);
 const result=await apply(plan.fingerprint);
 const project=result.projects.find(p=>p.id===id)!;
 expect(project.domain).toBe('nieuwe-site.localhost');
 expect(project.documentRoot).toBe(path.join(sites,'nieuwe-site','public'));
 expect(readFileSync(path.join(project.path,'.env'),'utf8')).toContain('nieuwe-site.localhost');
 expect(readFileSync(path.join(base,'data','nieuwe-site','test.txt'),'utf8')).toBe('privé');
 expect(existsSync(source)).toBe(false);
 expect(runtime.projectRemovalPlan(id).paths).toEqual([project.path]);
 expect(hooks.hosts).not.toHaveBeenCalled();
});
it('rolls back files and metadata when Apache rejects the result',async()=>{
 const plan=await preview();
 vi.mocked(testApache).mockRejectedValueOnce(Error('syntax'));
 await expect(apply(plan.fingerprint)).rejects.toThrow('syntax');
 expect(runtime.snapshot().projects.find(p=>p.id===id)?.path).toBe(source);
 expect(readFileSync(path.join(source,'.env'),'utf8')).toBe('APP_URL=http://demo.localhost/');
 expect(readFileSync(path.join(data,'test.txt'),'utf8')).toBe('privé');
 expect(existsSync(plan.after.path)).toBe(false);
 expect((await preview()).fingerprint).toEqual(plan.fingerprint);
});
it('rejects stale previews and existing destination folders',async()=>{
 const plan=await preview();
 writeFileSync(path.join(source,'.env'),'APP_URL=http://demo.localhost/extra');
 await expect(apply(plan.fingerprint)).rejects.toThrow(/gewijzigd/);
 mkdirSync(plan.after.path);
 await expect(preview()).rejects.toThrow(/bestaat al/);
 expect(existsSync(path.join(root,'rename-history'))).toBe(false);
});
