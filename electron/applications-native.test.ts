import {execFileSync,spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {copyFileSync,cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {expect,it,vi} from 'vitest';
import {RuntimeManager} from './runtime.js';
import {appTarget,installApplication} from './applications.js';
import {handleApplicationTask} from './catalog-tasks.js';
import {wordpressVersion} from './application-package.js';
import {plainPath} from './removal-safety.js';

// Offline opt-in test: only the prebuilt binaries and pinned distribution are
// read. A new MySQL datadir, port, credentials and website exist for this test
// only. The PHP verification boots the installed site *after* publication.
it.runIf(process.platform==='win32'&&process.env.LOCALDECK_APPLICATION_NATIVE==='1')('installs WordPress in a real project with a separate schema and working administrator',async()=>{
 const work=realpathSync.native('.run-work');
 const src=plainPath(path.resolve('LocalDeck-Startklaar/runtime'));
 const archive='wordpress-'+wordpressVersion+'.zip';
 const zip=plainPath(path.resolve('.validation','apps-wordpress-'+wordpressVersion,archive));
 if(!existsSync(zip))throw Error('Missing local WordPress fixture: '+archive);
 const root=mkdtempSync(path.join(work,'ld230-nativeapps-'));
 const runtime=path.join(root,'runtime'),sites=path.join(root,'websites'),site=path.join(sites,'demo');
 const cache=path.join(runtime,'applications','cache'),bin=path.join(src,'mysql','bin');
 const data=path.join(runtime,'mysql-data'),port=27461,client=path.join(runtime,'mysql','bin');
 const opts={windowsHide:true,stdio:'pipe' as const,encoding:'utf8' as const,timeout:15000};
 const secret=randomBytes(30).toString('hex')+'aA1!';
 const env={...process.env,MYSQL_PWD:secret};
 const args=['--no-defaults','--no-login-paths','--protocol=TCP','-h127.0.0.1','-P'+port,'-uroot'];
 const sql=(q:string)=>execFileSync(path.join(bin,'mysql.exe'),[...args,'-N','-B'],{...opts,env,input:q+';\n'}).trim();
 let server:ReturnType<typeof spawn>|undefined,active=false;
 try{
  for(const d of [site,cache,client])mkdirSync(d,{recursive:true});
  copyFileSync(zip,path.join(cache,archive));
  for(const name of readdirSync(bin))if(/(?:\.dll$|^mysql(?:dump)?\.exe$)/i.test(name))
   copyFileSync(plainPath(path.join(bin,name)),path.join(client,name));
  cpSync(plainPath(path.join(src,'php')),path.join(runtime,'php'),{recursive:true,errorOnExist:true,force:false,filter:p=>Boolean(plainPath(p))});
  writeFileSync(path.join(runtime,'my.ini'),'[client]\nport='+port+'\n');
  const marker=randomBytes(14).toString('hex');
  writeFileSync(path.join(site,'index.html'),marker);
  writeFileSync(path.join(site,'.env'),'DB_DATABASE=existing\n');
  const projectId='nativeapp01';
  writeFileSync(path.join(runtime,'state.json'),JSON.stringify({
   services:[{id:'mysql',port}],settings:{autoBackup:false,defaultPhpVersion:'8.5'},
   projects:[{id:projectId,name:'Demo',domain:'demo.localhost',path:site,phpVersion:'8.5',createdAt:new Date().toISOString(),
    secure:false,profile:{isolated:false,databaseName:'existing',databaseEngine:'mysql',env:{DB_DATABASE:'existing'}}}]
  }));
  const init=path.join(root,'init.sql');
  writeFileSync(init,[
   "CREATE USER 'root'@'127.0.0.1' IDENTIFIED BY '"+secret+"';",
   "GRANT ALL ON *.* TO 'root'@'127.0.0.1' WITH GRANT OPTION;",
   'CREATE DATABASE existing CHARACTER SET utf8mb4;',
   'CREATE TABLE existing.marker (v VARCHAR(100) PRIMARY KEY) ENGINE=InnoDB;',
   "INSERT INTO existing.marker VALUES ('"+marker+"');",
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
  vi.spyOn(RuntimeManager.prototype,'runDiagnostics').mockImplementation(async function(this:RuntimeManager){return this.snapshot()});
  const app=new RuntimeManager(runtime,{allowSimulation:false,folderMode:true,projectsDirectory:sites,webRootDirectory:sites});
  vi.spyOn(app as unknown as {mysqlPassword:()=>string},'mysqlPassword').mockReturnValue(secret);
  vi.spyOn(app,'getDatabasePassword').mockReturnValue(secret);
  // The fixture owns the MySQL process. Ownership checks read the service
  // record directly rather than the UI snapshot, so set the actual test PID.
  const internal=(app as unknown as {state:ReturnType<typeof app.snapshot>}).state;
  Object.assign(internal.services.find(s=>s.id==='mysql')!,{status:'running',health:'healthy',pid:server.pid});
  const primary=app.recycleDatabases().find(d=>d.name==='existing')!;
  expect(primary?.id).toBeTruthy();
  const input={kind:'wordpress' as const,projectId,title:'My LocalDeck Site',slug:'blog',
   username:'editor',email:'editor@example.test',password:randomBytes(20).toString('hex')+"aA!4'\\tool"};
  const dest=path.join(site,input.slug);
  const phases:string[]=[];
  const state=await installApplication(app,input,p=>phases.push(p));
  expect(phases).toEqual(['unpack','database','configure','publish']);
  const p=state.projects.find(x=>x.id===projectId)!;
  const url=new URL(input.slug,p.siteUrl).href;
  const item=p.installedApps![0],db=item.database!;
  expect(item).toMatchObject({kind:'wordpress',title:input.title,version:wordpressVersion,slug:'blog'});
  expect(db.name).toMatch(/^wpblog[a-f0-9]{16}$/);
  expect(p.linkedDatabases).toEqual([db]);
  expect(p.profile?.databaseName).toBe('existing');
  expect(app.recycleDatabases().find(d=>d.name===db.name)?.id).toBe(db.id);
  const account='ldwp'+db.name.slice(-16);
  expect(sql("SELECT JSON_UNQUOTE(JSON_EXTRACT(ATTRIBUTE,'$.localdeckApp')) FROM information_schema.USER_ATTRIBUTES WHERE USER='"+account+"' AND HOST='127.0.0.1'")).toBe(db.id);
  const conf=readFileSync(path.join(dest,'wp-config.php'),'utf8');
  for(const entry of [db.name,account,'127.0.0.1:'+port,url])expect(conf.includes("'"+entry+"'")).toBe(true);
  for(const text of [conf,readFileSync(path.join(runtime,'state.json'),'utf8'),JSON.stringify(state)]){
   expect(text.includes(input.password)||text.includes(secret)).toBe(false);
  }
  expect(sql("SELECT option_value FROM "+db.name+".wp_options WHERE option_name='siteurl'")).toBe(url);
  expect(sql("SELECT user_login FROM "+db.name+".wp_users")).toBe(input.username);
  const check=String.raw`
    $input = json_decode(stream_get_contents(STDIN), true, 16, JSON_THROW_ON_ERROR);
    define('DISABLE_WP_CRON', true);
    define('AUTOMATIC_UPDATER_DISABLED', true);
    define('WP_HTTP_BLOCK_EXTERNAL', true);
    $_SERVER['HTTP_HOST'] = $_SERVER['SERVER_NAME'] = $input['host'];
    $_SERVER['REQUEST_METHOD'] = 'GET';
    $_SERVER['REQUEST_URI'] = $_SERVER['PHP_SELF'] = $input['path'];
    require $input['dest'] . '/wp-load.php';
    $user = get_user_by('login', $input['name']);
    if (!$user || !user_can($user,'manage_options') ||
        !wp_check_password($input['pw'], $user->user_pass, $user->ID) ||
        wp_check_password('wrong', $user->user_pass, $user->ID)) exit(23);
    echo 'OK';
  `;
  const php=app.applicationPhp('8.5');
  const login=execFileSync(php,['-d','display_errors=0','-d','log_errors=0','-d','allow_url_fopen=0','-r',check],
   {...opts,cwd:path.dirname(php),input:JSON.stringify({name:input.username,pw:input.password,dest,host:p.domain,path:'/blog/index.php'})});
  expect(login).toBe('OK');
  await expect(installApplication(app,input)).rejects.toThrow(/in gebruik/);
  const savedUserCount=sql("SELECT COUNT(*) FROM mysql.user WHERE User LIKE 'ldwp%'");
  expect(savedUserCount).toBe('1');
  // Fail after WordPress has populated its schema and the temporary directory
  // has been moved. The failed install must leave no account, link or files.
  const register=vi.spyOn(app,'registerApplication').mockImplementationOnce(()=>{throw Error('test-publish')});
  await expect(installApplication(app,{...input,slug:'rollback'})).rejects.toThrow(/test-publish/);
  register.mockRestore();
  expect(existsSync(path.join(site,'rollback'))).toBe(false);
  expect(sql("SELECT COUNT(*) FROM mysql.user WHERE User LIKE 'ldwp%'")).toBe(savedUserCount);
  expect(app.snapshot().projects.find(x=>x.id===projectId)?.linkedDatabases).toEqual([db]);
  expect(readFileSync(path.join(dest,'wp-config.php'),'utf8')===conf).toBe(true);
  expect(readFileSync(path.join(site,'index.html'),'utf8')).toBe(marker);
  expect(readFileSync(path.join(site,'.env'),'utf8')).toBe('DB_DATABASE=existing\n');
  expect(sql('SELECT v FROM existing.marker')).toBe(marker);
  expect(app.recycleDatabases().map(d=>d.name).sort()).toEqual(['existing',db.name]);
  expect(app.projectRemovalPlan(projectId).databaseNames.sort()).toEqual(['existing',db.name]);
  // A fresh project installs into the website itself, never a second slug folder.
  const fresh={...input,projectId:'$new',newProject:'Studio',slug:'studio',title:'Studio',username:'studio-admin',
   password:randomBytes(20).toString('hex')+"aA!4'\\tool"};
  const created=await installApplication(app,fresh),folder=path.join(sites,'studio');
  const studio=created.projects.find(project=>project.domain==='studio.localhost')!;
  expect(studio).toMatchObject({name:'Studio',path:folder,documentRoot:folder,profile:{isolated:false},
   installedApps:[{kind:'wordpress',slug:'studio',root:true,title:'Studio'}]});
  const target=appTarget(created,studio.id,'studio',app.sharedHttpsPort,true);
  expect(target.dest).toBe(folder);
  expect(target.url).toBe(studio.siteUrl);
  expect(new URL(target.url).hostname).toBe('studio.localhost');
  expect(new URL(target.url).pathname).toBe('/');
  expect(existsSync(path.join(folder,'studio'))).toBe(false);
  const studioDb=studio.installedApps![0].database!;
  expect(studioDb.name).toMatch(/^wpstudio[a-f0-9]{16}$/);
  expect(studio.profile?.databaseName).toBe(studioDb.name);
  expect(studio.profile?.env.DB_DATABASE).toBe(studioDb.name);
  expect(sql("SELECT option_value FROM "+studioDb.name+".wp_options WHERE option_name='siteurl'")).toBe(new URL(target.url).origin);
  const user='ldwp'+studioDb.name.slice(-16);
  const grants=sql("SHOW GRANTS FOR '"+user+"'@'127.0.0.1'").split(/\r?\n/);
  expect(grants).toHaveLength(2);
  expect(grants.some(line=>line.startsWith('GRANT USAGE ON *.* TO '))).toBe(true);
  expect(grants.some(line=>line.includes(' ON `'+studioDb.name+'`.* TO ')&&line.includes('SELECT')&&!line.includes('WITH GRANT OPTION'))).toBe(true);
  const freshConfig=readFileSync(path.join(folder,'wp-config.php'),'utf8');
  expect(freshConfig.includes("'"+user+"'")).toBe(true);
  expect(freshConfig.includes(fresh.password)||freshConfig.includes(secret)).toBe(false);
  const rootLogin=execFileSync(php,['-d','display_errors=0','-d','log_errors=0','-d','allow_url_fopen=0','-r',check],
   {...opts,cwd:path.dirname(php),input:JSON.stringify({name:fresh.username,pw:fresh.password,dest:folder,host:studio.domain,path:'/index.php'})});
  expect(rootLogin).toBe('OK');
  await expect(installApplication(app,fresh)).rejects.toThrow(/bestaat al/);
  expect(sql("SELECT COUNT(*) FROM mysql.user WHERE User LIKE 'ldwp%'")).toBe('2');
  expect(app.projectRemovalPlan(studio.id).databaseNames).toEqual([studioDb.name]);
  // Clone a standalone site with an existing file, custom option and login.
  writeFileSync(path.join(folder,'wp-content','fixture.txt'),marker);
  sql("INSERT INTO "+studioDb.name+".wp_options (option_name,option_value) VALUES ('ld_fixture','"+marker+"');"+
   "INSERT INTO "+studioDb.name+".wp_usermeta (user_id,meta_key,meta_value) VALUES (1,'session_tokens','test-only')");
  await handleApplicationTask(app,{op:'clone',id:studio.id,slug:'studio',target:'kopie'});
  const copy=app.snapshot().projects.find(x=>x.domain==='kopie.localhost')!;
  const duplicate=copy.installedApps![0].database!;
  expect(duplicate.name).toMatch(/^wpkopie[a-f0-9]{16}$/);
  expect(duplicate.id).not.toBe(studioDb.id);
  expect(copy.profile?.databaseName).toBe(duplicate.name);
  expect(app.checkApplicationOwner(copy.id,'kopie')).toBe(true);
  expect(readFileSync(path.join(copy.path,'wp-content','fixture.txt'),'utf8')).toBe(marker);
  expect(sql("SELECT option_value FROM "+duplicate.name+".wp_options WHERE option_name='ld_fixture'")).toBe(marker);
  expect(sql("SELECT COUNT(*) FROM "+duplicate.name+".wp_usermeta WHERE meta_key='session_tokens'")).toBe('0');
  expect(sql("SELECT option_value FROM "+duplicate.name+".wp_options WHERE option_name='siteurl'")).toBe(new URL(copy.siteUrl!).origin);
  const copyLogin=execFileSync(php,['-d','display_errors=0','-d','log_errors=0','-d','allow_url_fopen=0','-r',check],
   {...opts,cwd:path.dirname(php),input:JSON.stringify({name:fresh.username,pw:fresh.password,dest:copy.path,host:copy.domain,path:'/index.php'})});
  expect(copyLogin).toBe('OK');
  sql("UPDATE "+duplicate.name+".wp_options SET option_value='copy' WHERE option_name='ld_fixture'");
  expect(sql("SELECT option_value FROM "+studioDb.name+".wp_options WHERE option_name='ld_fixture'")).toBe(marker);
  expect(sql("SELECT COUNT(*) FROM "+studioDb.name+".wp_usermeta WHERE meta_key='session_tokens'")).toBe('1');
  expect(readFileSync(path.join(folder,'wp-config.php'),'utf8')===freshConfig).toBe(true);
  await expect(handleApplicationTask(app,{op:'remove',id:studio.id,slug:'studio'})).rejects.toThrow(/hoofdproject/);
  const vault=path.join(runtime,'applications','backups');
  await handleApplicationTask(app,{op:'backup',id:studio.id,slug:'studio'});
  const first=readdirSync(vault);
  expect(first).toHaveLength(1);
  expect(readFileSync(path.join(vault,first[0],'website','wp-config.php'),'utf8')===freshConfig).toBe(true);
  expect(readFileSync(path.join(vault,first[0],'database.sql'),'utf8').includes(marker)).toBe(true);
  await handleApplicationTask(app,{op:'remove',id:projectId,slug:input.slug});
  const archived=readdirSync(vault).filter(x=>!first.includes(x));
  expect(archived).toHaveLength(1);
  expect(readFileSync(path.join(vault,archived[0],'website','wp-config.php'),'utf8')===conf).toBe(true);
  expect(readFileSync(path.join(vault,archived[0],'database.sql'),'utf8').includes(input.username)).toBe(true);
  expect(existsSync(dest)).toBe(false);
  expect(sql("SELECT COUNT(*) FROM mysql.user WHERE User='"+account+"'")).toBe('0');
  expect(app.recycleDatabases().map(d=>d.name).sort()).toEqual(['existing',studioDb.name,duplicate.name].sort());
  expect(app.projectRemovalPlan(projectId).databaseNames).toEqual(['existing']);
  expect(readFileSync(path.join(site,'index.html'),'utf8')).toBe(marker);
  expect(readFileSync(path.join(site,'.env'),'utf8')).toBe('DB_DATABASE=existing\n');
  expect(sql('SELECT v FROM existing.marker')).toBe(marker);
  expect(readdirSync(path.join(runtime,'applications','work'))).toEqual([]);
 }finally{
  vi.restoreAllMocks();
  if(active&&server&&server.exitCode===null){
   const ended=once(server,'exit');
   execFileSync(path.join(bin,'mysqladmin.exe'),[...args,'shutdown'],{...opts,env});
   await Promise.race([ended,delay(5000)]);
  }
  if((!server||server.exitCode!==null)&&path.dirname(root)===work&&/^ld230-nativeapps-[a-z0-9]{6}$/i.test(path.basename(root))&&realpathSync.native(root)===root)
   rmSync(root,{recursive:true,maxRetries:3});
  else if(server?.exitCode===null)throw Error('Check isolated server PID '+server.pid+' before cleanup');
 }
},240000);
