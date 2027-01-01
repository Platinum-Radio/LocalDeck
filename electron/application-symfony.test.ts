import {execFileSync,spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {copyFileSync,cpSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {expect,it} from 'vitest';
import {releases,unpackApplication} from './application-archives.js';
import {devInstallers,devReleases,symfony82Release} from './application-dev.js';
import {prepareApplicationPhp} from './application-php.js';
import {plainPath} from './removal-safety.js';

async function freePort(){
 const srv=createServer();
 srv.listen(0,'127.0.0.1');
 await once(srv,'listening');
 const address=srv.address();
 srv.close();
 await once(srv,'close');
 if(!address||typeof address==='string')throw Error('Geen tijdelijke poort beschikbaar.');
 return address.port;
}

it('distinguishes the immutable Symfony project tag from framework updates',()=>{
 const pkg=symfony82Release;
 expect(devReleases.symfony.version).toBe('7.4.99');
 expect(pkg.version).toBe('8.2.99');
 expect(pkg.prefix).toBe('skeleton-'+pkg.source.split('/').pop()+'/');
 expect(pkg.sha).toMatch(/^[a-f0-9]{64}$/);
});

// Explicit opt-in: needs Internet, the bundled PHP/MySQL/Composer and a fresh,
// private datadir. Never connect to a user's configured database or HTTP port.
for(const pin of [symfony82Release,devReleases.symfony])
it.runIf(process.platform==='win32'&&process.env.LOCALDECK_SYMFONY_NATIVE==='1')('installs, relocates and serves Symfony '+pin.version+' with a scoped MySQL account',async()=>{
 const work=plainPath(path.resolve('.validation'));
 const src=plainPath(path.resolve('LocalDeck-Startklaar/runtime'));
 const root=mkdtempSync(path.join(work,'s82-'));
 const bin=path.join(src,'mysql','bin'),data=path.join(root,'db'),init=path.join(root,'init.sql');
 const stage=path.join(root,'stage'),dest=path.join(root,'demo'),privateDirectory=path.join(root,'apps');
 const phpRoot=path.join(root,'php'),php=path.join(phpRoot,'php.exe'),mysqld=path.join(bin,'mysqld.exe');
 const flags=['--no-defaults','--basedir='+path.dirname(bin),'--datadir='+data,'--skip-log-bin','--innodb-redo-log-capacity=64M'];
 const secret=randomBytes(30).toString('hex')+'aA1!',dbPassword=randomBytes(30).toString('hex')+'aA1!';
 const env={...process.env,MYSQL_PWD:secret};
 const port=await freePort();
 const args=['--no-defaults','--no-login-paths','--protocol=TCP','-h127.0.0.1','-P'+port,'-uroot'];
 const opts={windowsHide:true,stdio:'pipe' as const,encoding:'utf8' as const,timeout:15000};
 const sql=(q:string)=>execFileSync(path.join(bin,'mysql.exe'),[...args,'-N','-B'],{...opts,env,input:q+';\n'}).trim();
 let server:ReturnType<typeof spawn>|undefined,active=false;
 try{
  mkdirSync(stage);mkdirSync(privateDirectory);
  cpSync(plainPath(path.join(src,'php')),phpRoot,{recursive:true,errorOnExist:true,force:false,filter:p=>Boolean(plainPath(p))});
  copyFileSync(plainPath(path.join(src,'composer.phar')),path.join(root,'composer.phar'));
  prepareApplicationPhp(php,'symfony');
  const saved=releases.symfony;
  try{
   releases.symfony=pin;
   await unpackApplication('symfony',path.join(privateDirectory,'cache'),stage,pin.version);
  }finally{releases.symfony=saved}
  writeFileSync(init,[
   "CREATE USER 'root'@'127.0.0.1' IDENTIFIED BY '"+secret+"';",
   "GRANT ALL ON *.* TO 'root'@'127.0.0.1' WITH GRANT OPTION;",
   'CREATE DATABASE demo CHARACTER SET utf8mb4;',
   "CREATE USER 'demouser'@'127.0.0.1' IDENTIFIED BY '"+dbPassword+"';",
   "GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, INDEX, ALTER ON demo.* TO 'demouser'@'127.0.0.1';"
  ].join('\n')+'\n',{mode:0o600,flag:'wx'});
  execFileSync(mysqld,[...flags,'--initialize','--log-error='+path.join(root,'init.log')],{...opts,timeout:60000});
  server=spawn(mysqld,[...flags,'--init-file='+init,'--port='+port,'--bind-address=127.0.0.1',
   '--skip-name-resolve','--mysqlx=OFF','--event-scheduler=OFF','--skip-replica-start','--console'],{windowsHide:true,stdio:'ignore'});
  for(let i=0;i<80&&server.exitCode===null;i++){
   await delay(250);
   try{
    const address=sql('SELECT @@port, REPLACE(@@datadir,CHAR(92),CHAR(47))');
    if(address.toLowerCase()===String(port)+'\t'+data.replaceAll('\\','/').toLowerCase()+'/'){active=true;break}
   }catch{/* server startup */}
  }
  expect(active).toBe(true);
  const webPort=await freePort();
  await devInstallers.symfony({php,port,directory:stage,url:'http://demo.localhost:'+webPort+'/',title:'Demo & Test',
   username:'',email:'',password:'',database:'demo',dbUser:'demouser',dbPassword,destination:dest,privateDirectory});
  renameSync(stage,dest);
  const lock=JSON.parse(readFileSync(path.join(dest,'composer.lock'),'utf8'));
  const framework=lock.packages.find((p:{name:string})=>p.name==='symfony/framework-bundle').version;
  expect(framework).toMatch(pin===symfony82Release?/^v8\.2\.\d+$/:/^v7\.4\.\d+$/);
  const options=['-c',path.join(phpRoot,'php.ini'),'-d','extension_dir='+path.join(phpRoot,'ext')];
  const cli=execFileSync(php,[...options,'bin/console','--version'],{...opts,cwd:dest});
  expect(cli.replace('Symfony v','Symfony ')).toContain('Symfony '+framework.slice(1));
  const web=spawn(php,[...options,'-S','127.0.0.1:'+webPort,'-t',path.join(dest,'public')],{cwd:dest,windowsHide:true,stdio:'ignore'});
  try{
   let response:Response|undefined;
   for(let i=0;i<30&&web.exitCode===null;i++){
    await delay(200);
    try{response=await fetch('http://127.0.0.1:'+webPort+'/',{redirect:'manual',signal:AbortSignal.timeout(30000)});break}
    catch{/* server startup */}
   }
   expect(response?.status).toBe(200);
   expect(await response!.text()).toContain('<title>Demo &amp; Test</title>');
   console.log('Framework '+framework+'; MySQL '+sql('SELECT VERSION()')+'; HTTP '+response!.status);
  }finally{
   if(web.exitCode===null){const exit=once(web,'exit');web.kill();await exit}
  }
 }finally{
  if(active&&server&&server.exitCode===null){
   const ended=once(server,'exit');
   execFileSync(path.join(bin,'mysqladmin.exe'),[...args,'shutdown'],{...opts,env});
   await Promise.race([ended,delay(5000)]);
  }
  if(server&&server.exitCode===null){const ended=once(server,'exit');server.kill();await ended}
  if(path.dirname(root)===work&&/^s82-[a-z0-9]{6}$/i.test(path.basename(root))&&realpathSync.native(root)===root)
   rmSync(root,{recursive:true,maxRetries:3});
 }
},720000);
