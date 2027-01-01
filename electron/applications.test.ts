import {afterEach,beforeEach,expect,it} from 'vitest';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {RuntimeManager} from './runtime.js';
import {applicationInput,appTarget,installApplication,newTarget} from './applications.js';
import {inspectRenameConfig} from './rename-config.js';

let base:string,root:string,sites:string,site:string,runtime:RuntimeManager,id:string;
beforeEach(()=>{
 base=mkdtempSync(path.join(realpathSync.native(tmpdir()),'localdeck-apps-'));
 root=path.join(base,'runtime');sites=path.join(base,'websites');site=path.join(sites,'demo');
 mkdirSync(sites);mkdirSync(path.join(root,'apache','conf'),{recursive:true});
 runtime=new RuntimeManager(root,{projectsDirectory:sites,webRootDirectory:sites,folderMode:true,allowSimulation:false});
});
function existingProject(){
 mkdirSync(path.join(site,'public'),{recursive:true});
 writeFileSync(path.join(site,'public','index.php'),'original');
 const state=runtime.addProject({name:'Demo',domain:'demo.localhost',path:site,documentRoot:path.join(site,'public'),phpVersion:runtime.snapshot().settings.defaultPhpVersion,secure:false});
 id=state.projects.find(p=>p.name==='Demo')!.id;
}
afterEach(()=>{
 if(path.dirname(base)===realpathSync.native(tmpdir())&&path.basename(base).startsWith('localdeck-apps-'))rmSync(base,{recursive:true,force:true});
});
it('refuses traversal, reserved Windows names and malformed requests before any side effects',async()=>{
 existingProject();
 for(const slug of ['..','a/b','a\\b','CON','prn','lpt2','com5','a.','-a','abc:foo','a\n','wp-admin','nul','phpmyadmin']){
  await expect(installApplication(runtime,{projectId:id,kind:'knowledge',slug,title:'Example'})).rejects.toThrow();
 }
 expect(()=>applicationInput({kind:'wordpress',projectId:id,slug:'demo',title:'WordPress',username:'root',email:'not-an-email',password:'x'})).toThrow();
 expect(existsSync(path.join(root,'applications'))).toBe(false);
});
it('keeps the original project and supports multiple self-contained installations under its document root',async()=>{
 existingProject();
 for(const kind of ['portfolio','board','knowledge'] as const){
  const input={kind,slug:kind,title:'A & B',projectId:id};
  const state=await installApplication(runtime,input);
  const target=appTarget(state,id,kind,443,true);
  expect(target.url).toMatch(new RegExp('/'+kind+'/$'));
  expect(readFileSync(path.join(site,'public',kind,'index.html'),'utf8')).toContain('A &amp; B');
  expect(existsSync(path.join(target.dest,'index.php'))).toBe(true);
  await expect(installApplication(runtime,input)).rejects.toThrow(/gebruik/);
 }
 expect(readFileSync(path.join(site,'public','index.php'),'utf8')).toBe('original');
 const reloaded=new RuntimeManager(root,{projectsDirectory:sites,webRootDirectory:sites,folderMode:true,allowSimulation:false});
 expect(reloaded.snapshot().projects.find(p=>p.id===id)?.installedApps).toHaveLength(3);
 expect(reloaded.snapshot().databases).toHaveLength(0);
});
it('plans URL updates in nested WordPress installations on rename',async()=>{
 existingProject();
 const p=runtime.snapshot().projects.find(project=>project.id===id)!;
 p.installedApps=[{slug:'blog',kind:'wordpress',title:'Demo',installedAt:'now',version:'7'}];
 const dest=path.join(p.documentRoot!,'blog');mkdirSync(dest);
 writeFileSync(path.join(dest,'wp-config.php'),"define('WP_HOME', 'http://demo.localhost/blog');");
 const to={...p,name:'Next',domain:'next.localhost',path:path.join(sites,'next'),documentRoot:path.join(sites,'next','public')};
 expect((await inspectRenameConfig(p,to)).files).toContain('website/public/blog/wp-config.php');
});
it('uses the selected local domain for a new application and validates subsequent installation URLs',async()=>{
 const input={kind:'portfolio' as const,projectId:'$new',newProject:'Studio',slug:'studio',title:'Studio'};
 runtime.updateSettings({localDomainSuffix:'local'});
 const state=await installApplication(runtime,input);
 const project=state.projects[0];
 expect(project.domain).toBe('studio.local');
 expect(appTarget(state,project.id,'studio',443,true).url).toBe(project.siteUrl);
 expect(new URL(appTarget(state,project.id,'blog',443).url).hostname).toBe('studio.local');
 project.siteUrl='http://elsewhere.local/';
 expect(()=>appTarget(state,project.id,'blog',443)).toThrow(/websiteadres/);
 project.domain='studio.local.example.org';
 project.siteUrl='http://studio.local.example.org/';
 expect(()=>appTarget(state,project.id,'blog',443)).toThrow(/websiteadres/);
});
it('keeps localhost as the fallback and refuses occupied local aliases',()=>{
 existingProject();
 const state=runtime.snapshot();
 const input={kind:'portfolio' as const,projectId:'$new',newProject:'Studio',slug:'studio',title:'Studio'};
 state.settings.localDomainSuffix='test';
 expect(newTarget(state,input,'studio',true,443).url).toBe('https://studio.localhost/');
 state.settings.localDomainSuffix='local';
 state.projects[0].localAliases=[{domain:'Studio.local',configHash:'fixture'}];
 expect(()=>newTarget(state,input,'studio',true,443)).toThrow(/bestaat al/);
});
it('creates a website at its project root from an empty list and prevents duplicates',async()=>{
 expect(runtime.snapshot().projects).toHaveLength(0);
 const input={kind:'portfolio' as const,projectId:'$new',newProject:'Studio',slug:'studio',title:'Studio & Co'};
 const state=await installApplication(runtime,input),folder=path.join(sites,input.slug);
 expect(state.projects).toHaveLength(1);
 const project=state.projects[0];
 expect(project).toMatchObject({name:'Studio',domain:'studio.localhost',path:folder,documentRoot:folder,
  profile:{isolated:false},installedApps:[{kind:'portfolio',slug:'studio',root:true,title:input.title}]});
 const target=appTarget(state,project.id,'studio',runtime.sharedHttpsPort,true);
 expect(target.dest).toBe(folder);
 expect(target.url).toBe(project.siteUrl);
 expect(new URL(target.url).hostname).toBe('studio.localhost');
 expect(new URL(target.url).pathname).toBe('/');
 expect(existsSync(path.join(folder,'index.php'))).toBe(true);
 expect(existsSync(path.join(folder,'studio'))).toBe(false);
 await expect(installApplication(runtime,input)).rejects.toThrow(/bestaat al/);
 await expect(installApplication(runtime,{...input,newProject:'studio',slug:'studio-2'})).rejects.toThrow(/bestaat al/);
 expect(existsSync(path.join(sites,'studio-2'))).toBe(false);
 expect(readFileSync(path.join(folder,'index.html'),'utf8')).toContain('Studio &amp; Co');
 const reloaded=new RuntimeManager(root,{projectsDirectory:sites,webRootDirectory:sites,folderMode:true,allowSimulation:false});
 expect(reloaded.snapshot().projects).toHaveLength(1);
 expect(appTarget(reloaded.snapshot(),project.id,'studio',reloaded.sharedHttpsPort,true).url).toBe(target.url);
});
