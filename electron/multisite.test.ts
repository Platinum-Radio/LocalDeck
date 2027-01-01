import {it,expect,vi} from 'vitest';
import {mkdtempDisposableSync,realpathSync,writeFileSync,mkdirSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {RuntimeManager} from './runtime.js';

it('twee .local-sites delen 80 en 443 met een bestaande HTTPS-alias',()=>{
 const tmp=mkdtempDisposableSync(path.join(realpathSync.native(tmpdir()),'localdeck-multisite-'));
 try{
  const dir=tmp.path,conf=path.join(dir,'apache','conf'),sites=path.join(dir,'sites');
  mkdirSync(conf,{recursive:true});
  writeFileSync(path.join(conf,'httpd-localdeck.conf'),'Listen 80\nServerName localhost\nIncludeOptional conf/legacy.local.conf\nIncludeOptional conf/localdeck-vhosts.conf\n');
  writeFileSync(path.join(conf,'legacy.local.conf'),'Listen 127.0.0.1:443 https\nListen [::1]:443 https\n');
  const rt=new RuntimeManager(dir,{folderMode:true,projectsDirectory:sites,webRootDirectory:sites});
  rt.updateSettings({localDomainSuffix:'local'});
  for(const name of ['studio','winkel']){
   const folder=path.join(sites,name);mkdirSync(folder);
   const p=rt.addProject({name,domain:name+'.local',path:folder,secure:true,template:'custom',phpVersion:'8.5'}).projects.at(-1)!;
   const certs=path.join(dir,'certs','projects',p.id);mkdirSync(certs,{recursive:true});
   for(const pem of ['certificate.pem','private-key.pem'])writeFileSync(path.join(certs,pem),'fixture');
  }
  const state=rt.refreshProjectConfiguration();
  expect(state.projects.map(p=>p.siteUrl)).toEqual(['https://studio.local/','https://winkel.local/']);
  const vhosts=readFileSync(path.join(conf,'localdeck-vhosts.conf'),'utf8');
  expect(vhosts).not.toMatch(/^Listen /m);
  for(const name of ['studio','winkel'])for(const port of [80,443])expect(vhosts).toContain('<VirtualHost *:'+port+'>\n ServerName '+name+'.local');
 }finally{tmp.remove()}
});

it('weigert een tweede Apache en verplaatst de poort niet bij herstel',async()=>{
 const tmp=mkdtempDisposableSync(path.join(realpathSync.native(tmpdir()),'localdeck-separate-'));
 try{
  const exe=path.join(tmp.path,'apache','bin','httpd.exe');
  mkdirSync(path.dirname(exe),{recursive:true});writeFileSync(exe,'fixture');
  const rt=new RuntimeManager(tmp.path,{allowSimulation:false});
  vi.spyOn(rt as any,'listenerSnapshot').mockResolvedValue(new Map([[80,{pid:888,name:'httpd.exe',path:exe}]]));
  await expect(rt.toggleService('apache')).rejects.toThrow(/draait al los.*888/);
  await expect(rt.validateServicePort('apache',81)).rejects.toThrow(/draait al los/);
  const state=await rt.repairAll();
  expect(state.services.find(s=>s.id==='apache')?.port).toBe(80);
  expect(state.repairActions.some(x=>x.status==='warning'&&x.detail.includes('888'))).toBe(true);
 }finally{tmp.remove()}
},15000);
