import {execFileSync,spawn} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {expect,it} from 'vitest';
import {plainPath} from './removal-safety.js';
import {unpackApplication} from './application-archives.js';
import {prepareApplicationPhp} from './application-php.js';
import type {Setup} from './application-setup.js';
import {cmsInstallers,cmsReleases} from './application-cms.js';
type Kind=keyof typeof cmsInstallers;

it('refuses unsuitable logins, database credentials and off-site targets',async()=>{
 const input:Setup={php:'',directory:path.resolve('electron'),url:'https://demo.localhost/',title:'Demo',username:'editor',
  email:'editor@example.org',password:randomBytes(20).toString('hex'),database:'lddemo',dbUser:'ldtest',dbPassword:'',port:27512,
  destination:'',privateDirectory:''};
 await expect(cmsInstallers.osticket({...input,username:'admin'})).rejects.toThrow('gebruikersnaam');
 await expect(cmsInstallers.grav({...input,username:'x'})).rejects.toThrow('Grav');
 await expect(cmsInstallers.dokuwiki({...input,username:'Name'})).rejects.toThrow('DokuWiki');
 for(const setup of Object.values(cmsInstallers)){
  await expect(setup({...input,url:'https://example.org/'})).rejects.toThrow('websiteadres');
  await expect(setup({...input,password:'€'.repeat(25)})).rejects.toThrow('72 bytes');
 }
 for(const setup of [cmsInstallers.piwigo,cmsInstallers.yourls,cmsInstallers.osticket]){
  await expect(setup({...input,dbUser:'root'})).rejects.toThrow('eigen databasegebruiker');
 }
});

// Explicit opt-in; fixture archives are pre-downloaded and pinned. A private
// cluster on a separate port is initialized and shut down for the test only.
const mode=process.env.LOCALDECK_CMS_NATIVE;
it.runIf(mode&&process.platform==='win32')('configures CMS packages offline with real credentials in isolated test sites',async()=>{
 const work=realpathSync.native('.run-work');
 const src=plainPath(path.resolve('LocalDeck-Startklaar/runtime'));
 const root=mkdtempSync(path.join(work,'ldcms-'));
 const phpRoot=path.join(root,'php'),php=path.join(phpRoot,'php.exe'),websites=path.join(root,'websites');
 const bin=path.join(src,'mysql','bin');
 const data=path.join(root,'mysql-data'),port=27512;
 const opts={windowsHide:true,stdio:'pipe' as const,encoding:'utf8' as const,timeout:15000};
 const secret=randomBytes(30).toString('hex')+'aA1!';
 const env={...process.env,MYSQL_PWD:secret};
 const args=['--no-defaults','--no-login-paths','--protocol=TCP','-h127.0.0.1','-P'+port,'-uroot'];
 const sql=(q:string)=>execFileSync(path.join(bin,'mysql.exe'),[...args,'-N','-B'],{...opts,env,input:q+';\n'}).trim();
 let server:ReturnType<typeof spawn>|undefined,active=false;
 try{
  const dbPassword=randomBytes(32).toString('hex')+'aA1!';
  const init=path.join(root,'init.sql');
  writeFileSync(init,[
   "CREATE USER 'root'@'127.0.0.1' IDENTIFIED BY '"+secret+"';",
   "GRANT ALL ON *.* TO 'root'@'127.0.0.1' WITH GRANT OPTION;",
   ...['piwigo','osticket','yourls'].flatMap(k=>[
    'CREATE DATABASE ld'+k+' CHARACTER SET utf8mb4;',
    "CREATE USER 'ldtest"+k+"'@'127.0.0.1' IDENTIFIED BY '"+dbPassword+"';",
    "GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, INDEX, ALTER, LOCK TABLES, REFERENCES, CREATE TEMPORARY TABLES ON ld"+k+".* TO 'ldtest"+k+"'@'127.0.0.1';"
   ])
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
  const failures:string[]=[],installed:Kind[]=[],admins:Partial<Record<Kind,string>>={};
  mkdirSync(websites);
  cpSync(plainPath(path.join(src,'php')),phpRoot,{recursive:true,errorOnExist:true,force:false,filter:p=>Boolean(plainPath(p))});
  prepareApplicationPhp(php,'grav');
  for(const kind of Object.keys(cmsInstallers) as Kind[]){
   if(mode!=='all'&&!mode?.split(',').includes(kind))continue;
   try{
    const site=path.join(root,kind);
    mkdirSync(site);
    const pkg=cmsReleases[kind],zip=plainPath(path.resolve('.validation',kind+'-'+pkg.version+'.zip'));
    expect(createHash('sha256').update(readFileSync(zip)).digest('hex')).toBe(pkg.sha);
    if(process.env.LOCALDECK_CMS_QUICK==='1')execFileSync('tar.exe',['-xf',zip,'-C',site,'--strip-components','1',pkg.prefix],{...opts,timeout:120000});
    else await unpackApplication(kind,path.resolve('.validation'),site);
    const input:Setup={php,directory:site,url:'http://127.0.0.1:27131/'+kind+'/',title:'Test & Gallery',locale:'nl',
     username:'editor',email:'editor@example.org',password:randomBytes(20).toString('hex')+"aA!4'\\tool",database:'ld'+kind,
     dbUser:'ldtest'+kind,dbPassword,port,destination:path.join(websites,kind),privateDirectory:path.join(root,'private')};
    const admin=await cmsInstallers[kind](input);
    expect(admin).toBeTruthy();admins[kind]=admin;
    await expect(cmsInstallers[kind](input)).rejects.toThrow();
    renameSync(site,input.destination);
    installed.push(kind);
    expect(existsSync(path.join(input.destination,'index.php'))).toBe(true);
    expect(existsSync(path.join(input.destination,'install.php'))).toBe(false);
    if(kind==='yourls')expect(existsSync(path.join(input.destination,'.htaccess'))).toBe(true);
    if(kind==='osticket'){
     expect(existsSync(path.join(input.destination,'setup'))).toBe(false);
     expect(sql('SELECT username FROM ldosticket.ost_staff WHERE isadmin=1')).toBe(input.username);
    }
    if(kind==='piwigo')expect(sql("SELECT value FROM ldpiwigo.piwigo_config WHERE param='gallery_title'")).toBe(input.title);
   }catch(error){failures.push(kind+': '+String((error as Error).message).slice(0,200))}
  }
    const posix=(file:string)=>file.replaceAll('\\','/');
    const apache=posix(path.join(src,'apache')),httpd=path.join(apache,'bin','httpd.exe');
    const modules=readFileSync(path.join(apache,'conf','httpd-localdeck.conf'),'utf8').split(/\r?\n/).filter(x=>x.startsWith('LoadModule ')&&!x.includes('rewrite')&&!x.includes('access_compat')).join('\n');
    {
     const webroot=posix(websites),phpDir=posix(phpRoot);
     const conf=path.join(root,'apache.conf'),logs=posix(path.join(root,'err.log'));
     writeFileSync(conf,[
      'ServerRoot "'+apache+'"','DefaultRuntimeDir "'+posix(root)+'"','PidFile "'+posix(root)+'/ld.pid"',
      'Listen 127.0.0.1:27131',modules,'LoadModule rewrite_module modules/mod_rewrite.so','LoadModule access_compat_module modules/mod_access_compat.so',
      'ServerName localhost','ErrorLog "'+logs+'"','ErrorLogFormat "%M"',
      'DocumentRoot "'+webroot+'"','<Directory "'+webroot+'">','Options Indexes FollowSymLinks','AllowOverride All','Require all granted','</Directory>',
      '<VirtualHost *:27131>','ServerName 127.0.0.1','DocumentRoot "'+webroot+'"','DirectoryIndex index.php index.html',
      '<Directory "'+webroot+'">','AllowOverride All','Require all granted','<FilesMatch "^\\.">','Require all denied','</FilesMatch>','</Directory>',
      '<LocationMatch "(?i)(?:^|/)\\.(?!well-known(?:/|$))">','Require all denied','</LocationMatch>',
      'ScriptAlias /__localdeck_php__/ "'+phpDir+'/"','<Directory "'+phpDir+'">','Options ExecCGI','Require all granted','</Directory>',
      'AddHandler localdeck-php-8-5 .php','Action localdeck-php-8-5 "/__localdeck_php__/php-cgi.exe"','</VirtualHost>',''
     ].join('\n'));
     execFileSync(httpd,['-t','-f',conf],{...opts,cwd:root});
     const web=spawn(httpd,['-X','-f',conf],{cwd:root,windowsHide:true,stdio:'ignore',env:{...process.env,PHPRC:phpDir}});
     try{
      await delay(1100);
      if(web.exitCode!==null)throw Error('Isolated Apache did not start on test port 27131.');
      for(const kind of installed){
       for(const entry of ['',admins[kind]]){
        const res=await fetch('http://127.0.0.1:27131/'+kind+'/'+entry,{redirect:'manual',signal:AbortSignal.timeout(90000)});
        const page=await res.text();
        if(process.env.LOCALDECK_CMS_CHECK==='1')console.log(kind,entry,res.status,page.length);
        if(res.status>=400||res.status===200&&!page.trim()||/Fatal error|Uncaught Exception|SQLSTATE/i.test(page)){
          const logsTail=readFileSync(logs,'utf8').split(/\r?\n/).filter(x=>/Invalid command|AH00124|no such file|Options FollowSymLinks|PHP Warning:  PHP Startup/i.test(x)).slice(-1).map(x=>x.slice(0,125));
          failures.push('HTTP: '+kind+'/'+entry+' '+res.status+' '+page.length+' '+logsTail.join(' '));
        }
       }
      }
     }finally{
      if(web.exitCode===null){const exited=once(web,'exit');web.kill();await exited}
      await delay(1500);
     }
    }
  expect(failures).toEqual([]);
 }finally{
  if(active&&server&&server.exitCode===null){
   const ended=once(server,'exit');
   execFileSync(path.join(bin,'mysqladmin.exe'),[...args,'shutdown'],{...opts,env});
   await Promise.race([ended,delay(5000)]);
  }
  if((!server||server.exitCode!==null)&&path.dirname(root)===work&&/^ldcms-[a-z0-9]{6}$/i.test(path.basename(root))&&realpathSync.native(root)===root)
   rmSync(root,{recursive:true,maxRetries:3});
  else if(server?.exitCode===null)throw Error('Check isolated server PID '+server.pid+' before cleanup');
 }
},720000);
