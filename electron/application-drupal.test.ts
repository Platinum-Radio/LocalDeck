import {execFileSync,spawn} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {appendFileSync,cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {expect,it} from 'vitest';
import {plainPath} from './removal-safety.js';
import {setupDrupal} from './application-drupal.js';
import {setupPhpBB} from './application-phpbb.js';

const packages=[
 {id:'phpbb',name:'phpbb-3.3.20.zip',sum:'8542a2ac407051ebaa21546902baa8c6dda67736a5315eec0c2561a95dd68689',prefix:'phpBB3',setup:setupPhpBB},
 {id:'drupal',name:'drupal-11.5.1.zip',sum:'b5fd91403436e377d96fd0969b32931cd921815bbc1abc56585dbf87271e9419',prefix:'drupal-11.5.1',setup:setupDrupal}
];

it('refuses invalid phpBB administrator lengths before creating any files',async()=>{
 await expect(setupPhpBB({username:'a',password:'short'} as Parameters<typeof setupPhpBB>[0])).rejects.toThrow(/phpBB/);
});

it('prevents Windows path errors in Drupal generated files even after the site moves',async()=>{
 await expect(setupDrupal({directory:'test',destination:'a'.repeat(120)} as Parameters<typeof setupDrupal>[0])).rejects.toThrow(/korter mappad/);
});

it('rejects an unexpected Drupal 12 web controller without rewriting files or running PHP',async()=>{
 const parent=realpathSync.native(tmpdir()),root=mkdtempSync(path.join(parent,'ld12-'));
 try{
  const web=path.join(root,'web'),index=path.join(web,'index.php'),source='<?php echo "unexpected";';
  mkdirSync(web);
  writeFileSync(index,source);
  const test={directory:root,destination:root} as Parameters<typeof setupDrupal>[0];
  if(Buffer.byteLength(path.join(web,'sites/default/files'))>120)await expect(setupDrupal(test)).rejects.toThrow(/korter mappad/);
  else await expect(setupDrupal(test)).rejects.toThrow(/Onverwacht Drupal-startbestand/);
  expect(readFileSync(index,'utf8')).toBe(source);
  expect(existsSync(path.join(root,'.htaccess'))).toBe(false);
 }finally{
  if(path.dirname(root)===parent&&/^ld12-[a-zA-Z0-9]{6}$/.test(path.basename(root))&&realpathSync.native(root)===root)
   rmSync(root,{recursive:true,maxRetries:3});
 }
});

it.runIf(process.platform==='win32'&&process.env.LOCALDECK_DRUPAL_PHPBB_NATIVE==='1')('installs Drupal and phpBB in isolated project folders with local MySQL accounts',async()=>{
 const work=realpathSync.native('.run-work');
 const src=plainPath(path.resolve('LocalDeck-Startklaar/runtime'));
 const root=mkdtempSync(path.join(work,'ldbb-'));
 const bin=path.join(src,'mysql','bin'),data=path.join(root,'mysql-data'),port=27467;
 const opts={windowsHide:true,stdio:'pipe' as const,encoding:'utf8' as const,timeout:15000};
 const secret=randomBytes(30).toString('hex')+'aA1!';
 const env={...process.env,MYSQL_PWD:secret};
 const args=['--no-defaults','--no-login-paths','--protocol=TCP','-h127.0.0.1','-P'+port,'-uroot'];
 const sql=(q:string)=>execFileSync(path.join(bin,'mysql.exe'),[...args,'-N','-B'],{...opts,env,input:q+';\n'}).trim();
 let server:ReturnType<typeof spawn>|undefined,active=false;
 try{
  const phpRoot=path.join(root,'php'),php=path.join(phpRoot,'php.exe');
  cpSync(plainPath(path.join(src,'php')),phpRoot,{recursive:true,errorOnExist:true,force:false});
  appendFileSync(path.join(phpRoot,'php.ini'),'\n[PHP]\nextension=gd\nextension=fileinfo\nextension=intl\nextension=exif\nextension=sodium\n');
  const init=path.join(root,'init.sql');
  writeFileSync(init,[
   "CREATE USER 'root'@'127.0.0.1' IDENTIFIED BY '"+secret+"';",
   "GRANT ALL ON *.* TO 'root'@'127.0.0.1' WITH GRANT OPTION;",
  ].join('\n')+'\n',{mode:0o600,flag:'wx'});
  const flags=['--no-defaults','--basedir='+path.dirname(bin),'--datadir='+data,'--skip-log-bin','--innodb-redo-log-capacity=64M'];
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
  const fails:string[]=[];
  for(const item of packages){
   const zip=plainPath(path.resolve('.validation',item.name));
   expect(createHash('sha256').update(readFileSync(zip)).digest('hex')).toBe(item.sum);
   const privateDirectory=path.join(root,'p'+item.id[0]),directory=path.join(privateDirectory,'s');
   const destination=path.join(root,item.id);
   mkdirSync(privateDirectory);
   execFileSync('tar.exe',['-xf',zip,'-C',privateDirectory],{...opts,timeout:120000});
   renameSync(path.join(privateDirectory,item.prefix),directory);
   const database='demo'+item.id,dbUser='u'+item.id,dbPassword=randomBytes(32).toString('hex')+'aA1!';
   sql('CREATE DATABASE '+database+' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;'+
    "CREATE USER '"+dbUser+"'@'127.0.0.1' IDENTIFIED BY '"+dbPassword+"';"+
    "GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, INDEX, ALTER, LOCK TABLES, REFERENCES, CREATE TEMPORARY TABLES ON "+database+".* TO '"+dbUser+"'@'127.0.0.1'");
   const input={php,directory,url:'https://demo.localhost:10443/'+item.id+'/',title:'Demo & Test',username:'demoUser',
    password:randomBytes(8).toString('hex')+"aA1!'&",email:'admin@example.org',database,dbUser,dbPassword,port,destination,privateDirectory};
   try{
    await item.setup(input);
    renameSync(directory,destination);
    expect(existsSync(path.join(destination,'index.php'))).toBe(true);
    if(item.id==='phpbb'){
     expect(existsSync(path.join(destination,'install'))).toBe(false);
     expect(sql("SELECT config_value FROM demophpbb.phpbb_config WHERE config_name='script_path'")).toBe('/phpbb');
    }
    expect(Number(sql("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='"+database+"'"))).toBeGreaterThan(30);
    // Verify a fresh PHP process can render the moved site, without the staging folder.
    const web=spawn(php,['-d','display_errors=0','-d','log_errors=0','-d','disable_functions=mail',
     '-S','127.0.0.1:27468','-t',destination],{cwd:phpRoot,windowsHide:true,stdio:'ignore'});
    try{
     let response:Response|undefined;
     for(let i=0;i<30&&web.exitCode===null;i++){
      await delay(200);
      try{
       response=await fetch('http://127.0.0.1:27468/',{redirect:'manual',signal:AbortSignal.timeout(60000)});
       break;
      }catch{/* server startup */}
     }
     const body=await response?.text();
     const login=await fetch('http://127.0.0.1:27468/'+(item.id==='phpbb'?'ucp.php?mode=login':'user/login'),{redirect:'manual',signal:AbortSignal.timeout(60000)});
     const page=await login.text();
     expect(login.status).toBe(200);
     expect(page.includes('type="password"')).toBe(true);
     expect(response?.status).toBe(200);
     expect(body?.includes('Demo &amp; Test')).toBe(true);
    }finally{
     if(web.exitCode===null){const exited=once(web,'exit');web.kill();await exited}
    }
   }catch(error){fails.push(item.id+': '+(error as Error).message.slice(0,125))}
  }
  expect(fails).toEqual([]);
 }finally{
  if(active&&server&&server.exitCode===null){
   const ended=once(server,'exit');
   execFileSync(path.join(bin,'mysqladmin.exe'),[...args,'shutdown'],{...opts,env});
   await Promise.race([ended,delay(5000)]);
  }
  if((!server||server.exitCode!==null)&&path.dirname(root)===work&&/^ldbb-[a-z0-9]{6}$/i.test(path.basename(root))&&realpathSync.native(root)===root)
   rmSync(root,{recursive:true,maxRetries:3});
  else if(server?.exitCode===null)throw Error('Check isolated server PID '+server.pid+' before cleanup');
 }
},360000);
