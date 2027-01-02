import {it,expect} from 'vitest';
import {mkdtempDisposableSync,realpathSync,writeFileSync,mkdirSync,readFileSync,readdirSync,renameSync} from 'node:fs';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {RuntimeManager} from './runtime.js';
import {welcomeConfig} from './site-welcome.js';

function setup(){
 const temp=mkdtempDisposableSync(path.join(realpathSync.native(tmpdir()),'localdeck welcome-'));
 const dir=temp.path,conf=path.join(dir,'apache','conf'),sites=path.join(dir,'sites');
 mkdirSync(conf,{recursive:true});
 mkdirSync(path.join(dir,'apache','modules'));
 writeFileSync(path.join(dir,'apache','modules','mod_headers.so'),'fixture');
 const runtime=new RuntimeManager(dir,{folderMode:true,projectsDirectory:sites,webRootDirectory:sites});
 runtime.updateSettings({language:'nl'});
 const root=path.join(sites,'test');mkdirSync(root);
 const site=runtime.addProject({name:'<test>',domain:'test.local',path:root,secure:false,template:'custom',phpVersion:'8.5'}).projects.at(-1)!;
 writeFileSync(path.join(root,'.env.localdeck'),'NOT_PUBLIC=fixture');
 runtime.refreshProjectConfiguration();
 const dev=path.join(dir,'dev-pages',site.id);
 const config=()=>readFileSync(path.join(conf,'localdeck-vhosts.conf'),'utf8');
 return {temp,dir,site,runtime,root,config,dev};
}

it('zet alleen voor lege websites een tijdelijke pagina buiten de websitemap',()=>{
 const {temp,root,dev,site,config,runtime}=setup();
 try{
  expect(readdirSync(root).sort()).toEqual(['.env.localdeck','.localdeck.json','.localdeck.lock.json','.localdeck.yml']);
  expect(config()).toContain('DirectoryIndex index.php index.html /__localdeck-welcome.html');
  expect(config()).toContain('Options -Indexes');
  expect(config()).toContain('LoadModule headers_module');
  const page=()=>readFileSync(path.join(dev,'welcome.html'),'utf8');
  expect(page()).toContain('Je lokale website is klaar');
  expect(page()).not.toContain('<test>');
  expect(page()).not.toContain(root);
  expect(page()).not.toContain('NOT_PUBLIC');
  expect(welcomeConfig(site,dev,'en')).toBeTruthy();
  expect(page()).toContain('Your local site is ready');
  expect(welcomeConfig({...site,template:'wordpress'},dev,'nl')).toBe('');
  writeFileSync(path.join(root,'assets.js'),'/* app */');
  runtime.refreshProjectConfiguration();
  expect(config()).not.toContain('__localdeck-welcome');
  expect(config()).not.toContain('LoadModule headers_module');
 }finally{temp.remove()}
});

const apache=process.env.LOCALDECK_WELCOME_APACHE;
it.skipIf(!apache)('Apache toont de welkomstpagina uitsluitend op / en laat nieuwe indexen en .htaccess voorrang krijgen',async()=>{
 const {temp,dir,root,config,site}=setup();
 try{
  const server=createServer().listen(0,'127.0.0.1');
  await once(server,'listening');
  const port=(server.address() as {port:number}).port;
  server.close();await once(server,'close');
  const conf=path.join(dir,'welcome.conf'),httpd=path.join(apache!,'bin','httpd.exe');
  const slash=(s:string)=>s.replaceAll('\\','/');
  const modules=['dir','actions','cgi','alias','mime','log_config','authz_core','authz_host','autoindex'];
  const vhosts=config();
  // An unrelated project or tool may leave a file above the site. Its
  // directives must never run for this project. The site's own rules below
  // must still take effect.
  writeFileSync(path.join(path.dirname(root),'.htaccess'),'InvalidParentDirective On\n');
  const host=vhosts.split('<VirtualHost ').find(x=>x.includes('ServerName test.local'))!.split('</VirtualHost>')[0];
  writeFileSync(conf,[
   'ServerRoot "'+slash(apache!)+'"','DefaultRuntimeDir "'+slash(dir)+'"','PidFile "'+slash(dir)+'/welcome.pid"',
   'Listen 127.0.0.1:'+port,...modules.map(name=>'LoadModule '+name+'_module modules/mod_'+name+'.so'),
   vhosts.match(/<IfModule !headers_module>[\s\S]+?<\/IfModule>/)![0],
   'ServerName localhost','ErrorLog "'+slash(dir)+'/err.log"','LogFormat "%s" localdeck',
   'DocumentRoot "'+slash(root)+'"','<Directory "'+slash(root)+'">','Options Indexes FollowSymLinks','</Directory>',
   '<VirtualHost *:'+port+'>',host.slice(host.indexOf('\n')),'</VirtualHost>',''
  ].join('\n'));
  execFileSync(httpd,['-t','-f',conf],{cwd:dir,windowsHide:true});
  const proc=spawn(httpd,['-X','-f',conf],{cwd:dir,windowsHide:true,stdio:'ignore'});
  try{
   const get=(uri='/')=>fetch('http://127.0.0.1:'+port+uri,{signal:AbortSignal.timeout(3000)});
   await delay(1100);
   expect(proc.exitCode).toBeNull();
   const res=await get('/?check=1');
   expect(res.status,res.status===200?undefined:readFileSync(path.join(dir,'logs',site.id+'-error.log'),'utf8').slice(-1100)).toBe(200);
   expect(await res.text()).toContain('Je lokale website is klaar');
   expect(res.headers.get('cache-control')).toBe('no-store');
   expect(res.headers.get('x-localdeck-welcome')).toBe('1');
   expect((await get('/__localdeck-welcome.html')).status).toBeGreaterThanOrEqual(400);
   expect((await get('/.localdeck.json')).status).toBe(403);
   expect((await get('/.env.localdeck')).status).toBe(403);
   expect((await get('/unrelated')).status).toBe(404);
   mkdirSync(path.join(root,'nested'));
   expect((await get('/nested/')).status).toBe(403);
   writeFileSync(path.join(root,'index.html'),'custom');
   const ownPage=await get();
   expect(ownPage.headers.has('x-localdeck-welcome')).toBe(false);
   expect(await ownPage.text()).toBe('custom');
   renameSync(path.join(root,'index.html'),path.join(root,'custom.html'));
   writeFileSync(path.join(root,'.htaccess'),'DirectoryIndex custom.html\n');
   expect(await (await get()).text()).toBe('custom');
   writeFileSync(path.join(root,'.htaccess'),'Options -Indexes\n');
   expect((await get()).status).toBe(403);
  }finally{
   if(proc.exitCode===null){const exited=once(proc,'exit');proc.kill();await exited}
  }
 }finally{temp.remove()}
},20000);
