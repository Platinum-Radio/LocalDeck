import {execFileSync,spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {expect,it} from 'vitest';
import {setupWordPress,validateWordPressSettings} from './application-wordpress.js';
import {unpackWordPress,wordpressVersion} from './application-package.js';
import {plainPath} from './removal-safety.js';

const input={php:'',directory:'',title:'Mijn café & blog',url:'https://demo.localhost:12001/nieuws/',
 username:'editor.test',email:'beheer+nieuws@example.test',password:randomBytes(18).toString('base64')+"'\\!",
 database:'ldwpdemo',dbUser:'ldwpowner',dbPassword:'local-aA1!'+randomBytes(22).toString('hex'),port:27449};

it('validates administrator settings before creating any files',()=>{
 expect(()=>validateWordPressSettings(input)).not.toThrow();
 for(const fields of [{username:'user/site'},{email:'bad'},{title:'<b>bad'},{username:' a'},{password:'123'},{password:'\n'+input.password}]) {
   expect(()=>validateWordPressSettings({...input,...fields})).toThrow();
 }
});
it('refuses remote destinations, system schemas, privileged logins and invalid ports',async()=>{
 for(const url of ['https://outside.example/','https://user@site.local/','https://www.localhost/../admin','ftp://site.test','https://demo.localhost:99999','https://site.test?arg=123']){
   await expect(setupWordPress({...input,url})).rejects.toThrow(/adres/);
 }
 for(const fields of [{database:'mysql'},{database:'other; db'},{dbUser:'root'},{port:0},{port:65536}]){
   await expect(setupWordPress({...input,...fields})).rejects.toThrow(/database/);
 }
});
it('never overwrites a configuration or runs PHP against a partial package',async()=>{
 const base=realpathSync.native(tmpdir()),directory=mkdtempSync(path.join(base,'ld-wp-config-'));
 try{
   const php=path.join(directory,'php.exe'),config=path.join(directory,'wp-config.php');
   writeFileSync(php,'fixture');
   await expect(setupWordPress({...input,php,directory})).rejects.toThrow(/onvolledig/);
   expect(existsSync(config)).toBe(false);
   writeFileSync(config,'old config');
   await expect(setupWordPress({...input,php,directory})).rejects.toThrow(/schoon/);
   expect(readFileSync(config,'utf8')).toBe('old config');
 }finally{
   if(path.dirname(directory)===base&&/^ld-wp-config-[a-z0-9]{6}$/i.test(path.basename(directory))&&realpathSync.native(directory)===directory)
     rmSync(directory,{recursive:true});
 }
});

// Optional offline integration creates a fresh test-only datadir. It never uses an
// installed MySQL service, existing credentials or an existing database directory.
it.runIf(process.platform==='win32'&&process.env.LOCALDECK_WP_NATIVE_TEST==='1')('installs the verified package with a working admin, URL and fresh tables in isolated MySQL',async()=>{
 const work=realpathSync.native('.run-work');
 const source=plainPath(path.resolve('LocalDeck-Startklaar/runtime'));
 const cache=plainPath(path.resolve('.validation','apps-wordpress-'+wordpressVersion));
 if(!existsSync(path.join(cache,'wordpress-'+wordpressVersion+'.zip')))throw Error('Offline WordPress package is absent.');
 const root=mkdtempSync(path.join(work,'ld230-wpsetup-'));
 const directory=path.join(root,'site'),php=path.resolve('LocalDeck-Startklaar/runtime/php/php.exe');
 const bin=path.join(source,'mysql','bin'),data=path.join(root,'mysql-data');
 const {port,database,dbUser,dbPassword}=input;
 const opts={windowsHide:true,stdio:'pipe' as const,encoding:'utf8' as const,timeout:15000};
 const env={...process.env,MYSQL_PWD:'Temporary!1a'+randomBytes(20).toString('hex')};
 const args=['--no-defaults','--no-login-paths','--protocol=TCP','-h127.0.0.1','-P',String(port),'-uldwpcheck'];
 const sql=(q:string)=>execFileSync(path.join(bin,'mysql.exe'),[...args,'-N','-B'],{...opts,env,input:q+';\n'}).trim();
 let server:ReturnType<typeof spawn>|undefined,active=false;
 try{
   mkdirSync(directory);
   await unpackWordPress(cache,directory);
   const init=path.join(root,'init.sql');
   const setup=[
     "CREATE DATABASE "+database+" CHARACTER SET utf8mb4;",
     "CREATE USER '"+dbUser+"'@'127.0.0.1' IDENTIFIED BY '"+dbPassword+"';",
     "GRANT ALL PRIVILEGES ON "+database+".* TO '"+dbUser+"'@'127.0.0.1';",
     "CREATE USER 'ldwpcheck'@'127.0.0.1' IDENTIFIED BY '"+env.MYSQL_PWD+"';",
     "GRANT SELECT ON "+database+".* TO 'ldwpcheck'@'127.0.0.1';",
     "GRANT SHUTDOWN ON *.* TO 'ldwpcheck'@'127.0.0.1';"
   ];
   writeFileSync(init,setup.join('\n')+'\n',{mode:0o600,flag:'wx'});
   const flags=['--no-defaults','--basedir='+path.dirname(bin),'--datadir='+data,'--skip-log-bin','--innodb-redo-log-capacity=64M'];
   execFileSync(path.join(bin,'mysqld.exe'),[...flags,'--initialize','--log-error='+path.join(root,'mysql-init.log')],{...opts,timeout:60000});
   server=spawn(path.join(bin,'mysqld.exe'),[...flags,'--init-file='+init,'--port='+port,
    '--bind-address=127.0.0.1','--skip-name-resolve','--mysqlx=OFF','--event-scheduler=OFF','--skip-replica-start','--console'],{windowsHide:true,stdio:'ignore'});
   for(let i=0;i<80&&server.exitCode===null;i++){
     await delay(250);
     try{
       const address=sql('SELECT @@port, REPLACE(@@datadir,CHAR(92),CHAR(47))');
       if(address.toLowerCase()===String(port)+'\t'+data.replaceAll('\\','/').toLowerCase()+'/'){active=true;break}
     }catch{ /* starting */ }
   }
   expect(active).toBe(true);
   await setupWordPress({...input,php,directory});
   const config=readFileSync(path.join(directory,'wp-config.php'),'utf8');
   expect(config.includes(input.password)).toBe(false);
   expect(config.includes(input.url.slice(0,-1))).toBe(true);
   expect(readFileSync(path.join(directory,'.gitignore'),'utf8').trim().split('\n')).toEqual([
     '/wp-config.php','/wp-content/debug.log','/.maintenance'
   ]);
   expect(sql("SELECT COUNT(*) FROM ldwpdemo.wp_users")).toBe('1');
   expect(sql("SELECT option_value FROM ldwpdemo.wp_options WHERE option_name='siteurl'")).toBe(input.url.slice(0,-1));
   const other=path.join(root,'other');
   mkdirSync(other);
   await unpackWordPress(cache,other);
   await expect(setupWordPress({...input,php,directory:other})).rejects.toThrow(/lege database/);
   expect(existsSync(path.join(other,'wp-config.php'))).toBe(false);
 }finally{
   if(active&&server&&server.exitCode===null){
     const ended=once(server,'exit');
     execFileSync(path.join(bin,'mysqladmin.exe'),[...args,'shutdown'],{...opts,env});
     await Promise.race([ended,delay(5000)]);
   }
   if((!server||server.exitCode!==null)&&path.dirname(root)===work&&/^ld230-wpsetup-[a-z0-9]{6}$/i.test(path.basename(root))&&realpathSync.native(root)===root)
     rmSync(root,{recursive:true,maxRetries:3});
   else if(server?.exitCode===null)throw Error('Check isolated server PID '+server.pid+' before cleanup');
 }
},150000);
