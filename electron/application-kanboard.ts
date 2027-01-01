import {execFile} from 'node:child_process';
import {existsSync, lstatSync, readFileSync, unlinkSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {Setup} from './application-setup.js';
import {validateWordPressSettings} from './application-wordpress.js';
import {plainPath, treeIdentity} from './removal-safety.js';

// app/common.php runs the official migrations, including creation of the stock
// admin. Never expose this staging directory before verifying its replacement.
const bootstrap=String.raw`
ob_start();
$code=21;
try {
  $ld=json_decode(stream_get_contents(STDIN),true,16,JSON_THROW_ON_ERROR);
  if (!chdir($ld['directory']) || PHP_VERSION_ID < 80100) exit(21);
  foreach (['pdo_mysql','gd','mbstring','openssl','dom','SimpleXML','xml'] as $name)
    if (!extension_loaded($name)) exit(21);

  $code=22;
  $db=new PDO('mysql:host=127.0.0.1;port='.$ld['port'].';dbname='.$ld['database'].';charset=utf8mb4',
              $ld['dbUser'],$ld['dbPassword'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
  if ($db->query('SHOW TABLES')->fetchColumn()!==false) exit(22);
  if (!filter_var($ld['email'],FILTER_VALIDATE_EMAIL)) exit(23);

  $code=24;
  require $ld['directory'].'/app/common.php';
  $users=$db->query('SELECT id, username, role FROM users')->fetchAll(PDO::FETCH_ASSOC);
  if (count($users)!==1 || $users[0]['username']!=='admin' || $users[0]['role']!=='app-admin') exit(24);
  $id=(int)$users[0]['id'];
  $code=25;
  if (!$container['userModel']->update(['id'=>$id,'username'=>$ld['username'],
      'password'=>$ld['password'],'email'=>$ld['email']])) exit(25);

  $auth=new Kanboard\Auth\DatabaseAuth($container);
  $auth->setUsername($ld['username']);
  $auth->setPassword($ld['password']);
  if (!$auth->authenticate()) exit(25);
  $auth->setUsername('admin');
  $auth->setPassword('admin');
  if ($auth->authenticate()) exit(25);
  $user=$container['userModel']->getByUsername($ld['username']);
  if ((int)$user['id']!==$id || $user['role']!=='app-admin' || $user['email']!==$ld['email']) exit(25);

  $code=26;
  $settings=$container['configModel'];
  if (!$settings->save(['application_url'=>$ld['url']])) exit(26);
  $settings->generateMissingTokens();
  if ($settings->getAll()['application_url']!==$ld['url']) exit(26);
  // Kanboard has no site-title setting. Give the first board this name instead.
  $project=$container['projectModel']->create(['name'=>$ld['title']],$id,true);
  if (!$project) exit(26);
  $row=$container['projectModel']->getById($project);
  if ((int)$row['owner_id']!==$id || $row['name']!==$ld['title']) exit(26);
  ob_end_clean();
  echo 'LOCALDECK_KANBOARD_READY';
} catch (Throwable $e) { exit($code); }
`;

const errors:Record<number,string>={
  21:'Kanboard vereist PHP 8.1 of hoger met onder andere GD, mbstring en PDO MySQL.',
  22:'Kanboard vereist een bereikbare, lege lokale MySQL-database.',
  23:'Vul een geldig e-mailadres voor de beheerder van Kanboard in.',
  24:'Kanboard kon de databasetabellen niet aanmaken.',
  25:'Kanboard kon het nieuwe beheeraccount niet bevestigen.',
  26:'Kanboard kon het eerste bord of het lokale adres niet instellen.'
};

function install(php:string,payload:string){
  return new Promise<void>((resolve,reject)=>{
    const args=['-d','auto_prepend_file=','-d','auto_append_file=','-d','display_errors=0','-d','log_errors=0',
      '-d','allow_url_fopen=0','-d','disable_functions=mail','-d','memory_limit=384M','-r',bootstrap];
    // Do not let an inherited DATABASE_URL override the dedicated local schema.
    const {SystemRoot,TEMP,TMP}=process.env;
    const child=execFile(php,args,{cwd:path.dirname(php),env:{SystemRoot,TEMP,TMP},windowsHide:true,
      encoding:'utf8',timeout:120000,maxBuffer:16384},(error,stdout)=>{
      if (!error && stdout==='LOCALDECK_KANBOARD_READY') return resolve();
      const reason=typeof error?.code==='number' ? errors[error.code] : undefined;
      reject(Error(reason||'Installatie van Kanboard mislukt. Controleer PHP en het installatiepakket.'));
    });
    child.stdin!.on('error',()=>{ /* Handled by the process callback. */ });
    child.stdin!.end(payload,'utf8');
  });
}

export async function setupKanboard(input:Setup):Promise<void>{
  validateWordPressSettings(input);
  const {username,password,email,title,database,port,dbUser,dbPassword}=input;
  if (Buffer.byteLength(password,'utf8')>72) throw Error('Kanboard: gebruik een wachtwoord van maximaal 72 bytes.');
  if (!/^[a-z0-9_-]{1,64}$/i.test(database)|| /^(sys|mysql|information_schema|performance_schema)$/i.test(database)||
      !/^[a-z0-9_-]{1,32}$/i.test(dbUser)||/^root$/i.test(dbUser)||!/^[^\x00-\x1f\x7f]{12,256}$/.test(dbPassword)||
      !Number.isInteger(port)||port<1||port>65535) throw Error('Gebruik een aparte lokale Kanboard-database.');
  const url=new URL(input.url).href.replace(/\/?$/,'/');
  if (!/^https?:\/\/(?:127\.0\.0\.1|localhost|(?:[a-z0-9-]+\.)+(?:local|test|localhost))(?::\d+)?\/(?:[a-z0-9_-]+\/)*$/i.test(url))
    throw Error('Gebruik een lokaal Kanboard-adres.');
  const directory=plainPath(input.directory),php=plainPath(input.php);
  if (!/^php(?:\.exe)?$/i.test(path.basename(php))||!lstatSync(php,{throwIfNoEntry:false})?.isFile())
    throw Error('PHP is niet beschikbaar voor Kanboard.');
  treeIdentity(directory);
  for (const file of ['app/common.php','app/Schema/Mysql.php','vendor/autoload.php','index.php','data/.htaccess']) {
    const stat=lstatSync(path.join(directory,file),{throwIfNoEntry:false});
    if (!stat?.isFile()||stat.nlink!==1) throw Error('Het Kanboard-pakket is onvolledig.');
  }
  if (['config.php','data/config.php','.gitignore'].some(file=>existsSync(path.join(directory,file))))
    throw Error('Kanboard vereist een schoon installatiepakket.');

  const config=plainPath(path.join(directory,'config.php'));
  const literal=(s:string)=>"'"+s.replaceAll('\\','\\\\').replaceAll("'","\\'")+"'";
  const source=['<?php',"define('DB_DRIVER','mysql');","define('DB_HOSTNAME','127.0.0.1');",
    "define('DB_PORT',"+port+");","define('DB_NAME',"+literal(database)+");",
    "define('DB_USERNAME',"+literal(dbUser)+");","define('DB_PASSWORD',"+literal(dbPassword)+");",
    "define('DB_RUN_MIGRATIONS',true);","define('PLUGIN_INSTALLER',false);",''].join('\n');
  writeFileSync(config,source,{encoding:'utf8',flag:'wx',mode:0o600});
  try {
    await install(php,JSON.stringify({directory,url,title,username,password,email,database,dbUser,dbPassword,port}));
    writeFileSync(path.join(directory,'.gitignore'),'/config.php\n/data/*\n!/data/.htaccess\n',{flag:'wx'});
  } catch (error) {
    try {
      if (lstatSync(plainPath(config)).nlink===1 && readFileSync(config,'utf8')===source) unlinkSync(config);
    } catch { /* The owning transaction also removes this private staging directory and schema. */ }
    throw error;
  }
}
