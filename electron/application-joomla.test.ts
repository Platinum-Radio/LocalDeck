import {execFileSync,spawn} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {expect,it} from 'vitest';
import {plainPath} from './removal-safety.js';
import {setupJoomla} from './application-joomla.js';
import {setupPrestaShop} from './application-prestashop.js';
import type {Setup} from './application-setup.js';

it('rejects invalid input before executing a CMS or writing to a database',async()=>{
 const input:Setup={php:'',directory:path.resolve('electron'),url:'https://demo.localhost/',title:'Demo',username:'editor',
  email:'editor@example.org',password:randomBytes(20).toString('hex'),database:'lddemo',dbUser:'ldtest',dbPassword:'',port:27464,
  destination:'',privateDirectory:''};
 await expect(setupJoomla({...input,username:'x'})).rejects.toThrow('gebruikersnaam');
 await expect(setupPrestaShop({...input,title:'This=would be truncated'})).rejects.toThrow('winkelnaam');
 for(const setup of [setupJoomla,setupPrestaShop]){
  await expect(setup({...input,password:'€'.repeat(25)})).rejects.toThrow('72 bytes');
  await expect(setup({...input,dbUser:'root'})).rejects.toThrow('eigen databasegebruiker');
 }
});

// Opt in on Windows with LOCALDECK_JP_TEST = joomla / prestashop / prestashop-root.
// Only the pinned official download in .validation is required; no network access.
const mode=process.env.LOCALDECK_JP_TEST;
it.runIf(mode==='joomla'||mode==='prestashop'||mode==='prestashop-root')('bootstraps the supported official CMS in an isolated MySQL cluster',async()=>{
 const work=realpathSync.native('.run-work');
 const src=plainPath(path.resolve('LocalDeck-Startklaar/runtime'));
 const root=mkdtempSync(path.join(work,'ld230-jp-'));
 const php=path.join(src,'php','php.exe');
 const site=path.join(root,'stage'),bin=path.join(src,'mysql','bin');
 const data=path.join(root,'mysql-data'),port=mode==='joomla'?27464:mode==='prestashop'?27465:27466;
 const opts={windowsHide:true,stdio:'pipe' as const,encoding:'utf8' as const,timeout:15000};
 const secret=randomBytes(30).toString('hex')+'aA1!';
 const env={...process.env,MYSQL_PWD:secret};
 const args=['--no-defaults','--no-login-paths','--protocol=TCP','-h127.0.0.1','-P'+port,'-uroot'];
 const sql=(q:string)=>execFileSync(path.join(bin,'mysql.exe'),[...args,'-N','-B'],{...opts,env,input:q+';\n'}).trim();
 let server:ReturnType<typeof spawn>|undefined,active=false;
 try{
  mkdirSync(site);
  const pkg=mode==='joomla'?'.validation/joomla-6.2.2.zip':'.validation/prestashop-9.2.2.zip';
  let zip=plainPath(path.resolve(pkg));
  if(mode!=='joomla'){
   expect(createHash('sha256').update(readFileSync(zip)).digest('hex')).toBe('05bc1506ff79b280ee25c4f30e995521354d865042054ebb64235b916fc9ba6b');
   execFileSync('tar.exe',['-xf',zip,'-C',root,'prestashop.zip'],{...opts,timeout:120000});
   zip=plainPath(path.join(root,'prestashop.zip'));
  }
  expect(createHash('sha256').update(readFileSync(zip)).digest('hex')).toBe(mode==='joomla'?
   '1866010a481cd5c089ab14c839849dcc345427343f0b372ad402a92a23ef6263':
   '0649acf99df8baffb1482d74b0625637590cf3cd8de0ee6081d5924b5f7a6dcc');
  execFileSync('tar.exe',['-xf',zip,'-C',site],{...opts,timeout:120000});
  const input:Setup={php,directory:site,url:'https://demo.localhost:12445/blog/',title:'My LocalDeck Site',username:'editor',email:'localtest@example.org',password:randomBytes(20).toString('hex')+"aA!4'\\tool",database:'lddemo',dbUser:'ldtest',dbPassword:randomBytes(32).toString('hex')+'aA1!',port,destination:path.join(root,'blog'),privateDirectory:path.join(root,'private')};
  if(mode==='prestashop-root'){
   input.url='https://demo.localhost/';
   input.password+='=|';
  }
  const init=path.join(root,'init.sql');
  writeFileSync(init,[
   "CREATE USER 'root'@'127.0.0.1' IDENTIFIED BY '"+secret+"';",
   "GRANT ALL ON *.* TO 'root'@'127.0.0.1' WITH GRANT OPTION;",
   'CREATE DATABASE lddemo CHARACTER SET utf8mb4;',
   "CREATE USER 'ldtest'@'127.0.0.1' IDENTIFIED BY '"+input.dbPassword+"';",
   "GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, INDEX, ALTER, LOCK TABLES, REFERENCES, CREATE TEMPORARY TABLES ON lddemo.* TO 'ldtest'@'127.0.0.1';"
  ].join('\n')+'\n',{mode:0o600,flag:'wx'});
  const flags=['--no-defaults','--basedir='+path.dirname(bin),'--datadir='+data,'--skip-log-bin','--innodb-redo-log-capacity=64M','--innodb-flush-log-at-trx-commit=2'];
  const mysqld=path.join(bin,'mysqld.exe');
  execFileSync(mysqld,[...flags,'--initialize','--log-error='+path.join(root,'mysql-init.log')],{...opts,timeout:60000});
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
  if(mode==='joomla'){
   await setupJoomla(input);
   renameSync(site,input.destination);
   expect(existsSync(path.join(input.destination,'installation'))).toBe(false);
   expect(sql("SELECT username FROM lddemo.ldj_users")).toBe('editor');
   const cfg=readFileSync(path.join(input.destination,'configuration.php'),'utf8');
   expect(cfg.includes(input.password)).toBe(false);
   expect(cfg.includes('__DIR__')).toBe(true);
  }else{
   const admin=await setupPrestaShop(input);
   renameSync(site,input.destination);
   expect(existsSync(path.join(input.destination,'install'))).toBe(false);
   expect(existsSync(path.join(input.destination,admin,'index.php'))).toBe(true);
   expect(sql("SELECT email FROM lddemo.ldp_employee WHERE active=1")).toBe(input.email);
   expect(sql("SELECT domain FROM lddemo.ldp_shop_url")).toBe(new URL(input.url).host);
   expect(sql("SELECT physical_uri FROM lddemo.ldp_shop_url")).toBe(new URL(input.url).pathname);
   expect(sql("SELECT name FROM lddemo.ldp_shop")).toBe(input.title);
   expect(sql("SELECT value FROM lddemo.ldp_configuration WHERE name='PS_SSL_ENABLED'")).toBe('1');
  }
 }finally{
  if(active&&server&&server.exitCode===null){
   const ended=once(server,'exit');
   execFileSync(path.join(bin,'mysqladmin.exe'),[...args,'shutdown'],{...opts,env});
   await Promise.race([ended,delay(5000)]);
  }
  if((!server||server.exitCode!==null)&&path.dirname(root)===work&&/^ld230-jp-[a-z0-9]{6}$/i.test(path.basename(root))&&realpathSync.native(root)===root)
   rmSync(root,{recursive:true,maxRetries:3});
  else if(server?.exitCode===null)throw Error('Check isolated server PID '+server.pid+' before cleanup');
 }
},720000);
