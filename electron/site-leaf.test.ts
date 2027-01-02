import {execFileSync} from 'node:child_process';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {ensureSiteLeaves,siteLeafReady} from './site-leaf.js';
import {createServer} from 'node:https';
import {probeRoute} from './apache-routes.js';

const scratch=fileURLToPath(new URL('../.run-work',import.meta.url));
const pkg=fileURLToPath(new URL('../runtime-packages/mkcert.exe',import.meta.url));
const site={id:'site-1',domain:'nieuw.local',secure:true};
let root:string,certs:string,dir:string,marker:string;
beforeEach(()=>{
 mkdirSync(scratch,{recursive:true});
 root=mkdtempSync(path.join(scratch,'site-leaf-'));
 certs=path.join(root,'certs');
 marker=path.join(certs,'local-ca-trusted.json');
 dir=path.join(certs,'projects',site.id);
 mkdirSync(certs);
});
afterEach(()=>{
 vi.unstubAllEnvs();
 if(root&&path.dirname(root)===scratch&&/^site-leaf-[a-zA-Z0-9]{6}$/.test(path.basename(root)))rmSync(root,{recursive:true});
});

describe('project HTTPS without a PowerShell script',()=>{
 it('does not bootstrap trust or generate certificates for HTTP projects',async()=>{
  await ensureSiteLeaves(root,[site]);
  expect(readdirSync(certs)).toEqual([]);
  writeFileSync(marker,'{}');
  await ensureSiteLeaves(root,[{...site,secure:false}]);
  expect(existsSync(dir)).toBe(false);
 });
 it('rejects unsafe IDs and external names',async()=>{
  writeFileSync(marker,'{}');
  for(const entry of [{...site,id:'../unsafe'},{...site,id:'COM1'},{...site,domain:'example.org'}]){
   expect(siteLeafReady(root,entry.id,entry.domain)).toBe(false);
   await expect(ensureSiteLeaves(root,[entry])).rejects.toThrow();
  }
  expect(existsSync(path.dirname(dir))).toBe(false);
 });
 it('keeps damaged or incomplete credentials for explicit repair',async()=>{
  writeFileSync(marker,'{}');
  mkdirSync(dir,{recursive:true});
  writeFileSync(path.join(dir,'private-key.pem'),'existing');
  await expect(ensureSiteLeaves(root,[site])).rejects.toThrow(/bestaande/);
  expect(readFileSync(path.join(dir,'private-key.pem'),'utf8')).toBe('existing');
 });
 it.runIf(process.platform==='win32'&&existsSync(pkg))('uses only an existing issuer, stages a valid leaf once and keeps it unchanged',async()=>{
  const ca=path.join(root,'isolated-ca'),exe=path.join(root,'tools','mkcert.exe');
  mkdirSync(path.dirname(exe));
  copyFileSync(pkg,exe);
  vi.stubEnv('CAROOT',ca);
  writeFileSync(marker,'{}');
  await expect(ensureSiteLeaves(root,[site])).rejects.toThrow(/CA/);
  expect(readdirSync(path.dirname(dir))).toEqual([]);
  expect(existsSync(path.join(ca,'rootCA.pem'))).toBe(false);
  // Generate a disposable CA in the fixture only; never use -install.
  execFileSync(exe,['-cert-file','sample.pem','-key-file','sample-key.pem','sample.local'],
   {cwd:root,env:{...process.env,CAROOT:ca},windowsHide:true,timeout:15000,stdio:'pipe'});
  await ensureSiteLeaves(root,[site]);
  expect(siteLeafReady(root,site.id,site.domain)).toBe(true);
  expect(siteLeafReady(root,site.id,'other.local')).toBe(false);
  const cert=path.join(dir,'certificate.pem'),original=readFileSync(cert);
  const server=createServer({cert:original,key:readFileSync(path.join(dir,'private-key.pem'))},(req,res)=>{
   res.writeHead(302,{Location:'/__localdeck-ready/'+req.headers.host});res.end();
  });
  await new Promise<void>((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  try{
   const address=server.address();
   if(!address||typeof address==='string')throw Error('Missing test port');
   const target={host:site.domain,port:address.port,secure:true,certificate:cert};
   expect(await probeRoute(target)).toBe(true);
   expect(await probeRoute({...target,host:'other.local'})).toBe(false);
   expect(await probeRoute({...target,certificate:undefined})).toBe(false);
   expect(await probeRoute({...target,certificate:path.join(root,'sample.pem')})).toBe(false);
  }finally{await new Promise<void>(ok=>server.close(()=>ok()))}
  await ensureSiteLeaves(root,[site]);
  expect(readFileSync(cert).equals(original)).toBe(true);
  expect(readdirSync(path.dirname(dir))).toEqual([site.id]);
  copyFileSync(path.join(root,'sample-key.pem'),path.join(dir,'private-key.pem'));
  expect(siteLeafReady(root,site.id,site.domain)).toBe(false);
  await ensureSiteLeaves(root,[site],true);
  expect(siteLeafReady(root,site.id,site.domain)).toBe(true);
  await ensureSiteLeaves(root,[{...site,domain:'changed.local'}],true);
  expect(siteLeafReady(root,site.id,'changed.local')).toBe(true);
  expect(siteLeafReady(root,site.id,site.domain)).toBe(false);
 },40000);
});
