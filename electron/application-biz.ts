import type {Setup} from './application-setup.js';
import {setupWordPress,validateWordPressSettings} from './application-wordpress.js';
import {plainPath} from './removal-safety.js';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {existsSync,readFileSync,writeFileSync,lstatSync} from 'node:fs';
import {rm} from 'node:fs/promises';

export const bizReleases={
 woocommerce:{"version":"11.4.2","source":"https://downloads.wordpress.org/plugin/woocommerce.11.4.2.zip","prefix":"woocommerce/","sha":"33b13884501c8365cbb413b7071604e2f0fa7e0bf9de7054b567f4e440498a79","size":18026802},
 opencart:{"version":"4.1.0.4","source":"https://github.com/opencart/opencart/releases/download/4.1.0.4/opencart-4.1.0.4.zip","prefix":"upload/","sha":"cdef537f5a0a7e1b4ddbe16f589dd2e80b10150a09bfbe93ce76ef2d5c3218c0","size":32816480},
 dolibarr:{"version":"24.0.4","source":"https://codeload.github.com/Dolibarr/dolibarr/zip/refs/tags/24.0.4","prefix":"dolibarr-24.0.4/htdocs/","sha":"89aae5ba6a4b12a0cd8ecd59b0a6ba717f028bb5e192b8f495cc5405d31e9a14","size":93906115},
 matomo:{"version":"6.0.1","source":"https://builds.matomo.org/matomo-6.0.1.zip","prefix":"matomo/","sha":"8974c283700efacd0f8ee5eafcc66d7a1297515ab04fbfe978b25e30f8770257","size":29047590},
 humhub:{"version":"1.19.6","source":"https://download.humhub.com/downloads/install/humhub-1.19.6.zip","prefix":"humhub-1.19.6/","sha":"1c184d621718dd22c9217aebc5b4cec047e15cf30aceec01dc0fd914b2f818cd","size":65887322},
} as const;

// Work in a fresh verified staging tree. Secrets are sent over stdin only,
// never through a web installer, external cli arguments or local answer file.
const bootstrap=String.raw`
ob_start();
$ld=json_decode(stream_get_contents(STDIN),true,16,JSON_THROW_ON_ERROR);
chdir($ld['directory']);
$ldDb=new PDO('mysql:host=127.0.0.1;port='.$ld['port'].';dbname='.$ld['database'].';charset=utf8mb4',$ld['dbUser'],$ld['dbPassword']);
$ldUrl=parse_url($ld['url']);
$ldSecure=$ldUrl['scheme']==='https';
$ldPath=rtrim($ldUrl['path']??'', '/');
$ldHost=$ldUrl['host'].(isset($ldUrl['port'])?':'.$ldUrl['port']:'');
$_SERVER['HTTPS']=$ldSecure?'on':'off';
$_SERVER['HTTP_HOST']=$ldHost;
$_SERVER['SERVER_NAME']=$ldUrl['host'];
$_SERVER['SERVER_PORT']=(string)($ldUrl['port']??($ldSecure?443:80));
$_SERVER['REMOTE_ADDR']=$_SERVER['SERVER_ADDR']='127.0.0.1';
$_SERVER['REQUEST_METHOD']='GET';
$_SERVER['REQUEST_URI']=$_SERVER['SCRIPT_NAME']=$_SERVER['PHP_SELF']=$ldPath.'/index.php';
$_SERVER['SCRIPT_FILENAME']=getcwd().'/index.php';
$ldLang=($ld['locale']??'en')==='nl';
`;

async function run(input:Setup,label:string,script:string,empty=false,exits=false){
 const php=plainPath(input.php),root=path.dirname(php);
 const program=bootstrap+(empty?"if($ldDb->query('SHOW TABLES')->fetchColumn()!==false)exit(21);\n":"")+script+
  "\nfwrite(STDOUT,'LD_SETUP_OK');";
 return new Promise<void>((resolve,reject)=>{
  const args=['-d','auto_prepend_file=','-d','auto_append_file=','-d','display_errors=0','-d','log_errors=0',
    '-d','memory_limit=768M','-d','allow_url_fopen=0','-d','max_execution_time=0','-d','disable_functions=mail','-r',program];
  const {SystemRoot,TEMP,TMP}=process.env;
  const child=execFile(php,args,{cwd:root,windowsHide:true,env:{SystemRoot,TEMP,TMP,OPENSSL_CONF:path.join(root,'extras','ssl','openssl.cnf')},
    timeout:360000,encoding:'utf8',maxBuffer:2**21},(err,out)=>{
   if(!err&&(exits||out.includes('LD_SETUP_OK')))return resolve();
   reject(Error(label+': lokale installatie mislukt. Controleer de PHP-versie, de beheerdersnaam en het pakket.'));
  });
  child.stdin?.on('error',()=>{});
  child.stdin?.end(JSON.stringify(input));
 });
}
function clean(input:Setup,required:string,config:string){
 validateWordPressSettings(input);
 const root=plainPath(input.directory),u=new URL(input.url);
 if(!lstatSync(plainPath(path.join(root,required))).isFile()||existsSync(plainPath(path.join(root,config)))||
    !/^php(?:\.exe)?$/i.test(path.basename(input.php))||!lstatSync(plainPath(input.php)).isFile()||
    !/^[a-z0-9_]{1,64}$/i.test(input.database)||!/^[a-z0-9_]{1,32}$/i.test(input.dbUser)||/^root$/i.test(input.dbUser)||
    !Number.isInteger(input.port)||input.port<1||input.port>65535||input.dbPassword.length<12||
    !/^https?:$/.test(u.protocol)||!/^([a-z0-9-]+\.)*(?:localhost|local|test)$/.test(u.hostname)||
    !/^\/(?:[a-z0-9_-]+\/)*$/.test(u.pathname)||u.search||u.hash||u.username||u.password)
  throw Error('Gebruik een schone toepassing met een eigen lokale database en map.');
}
function ignore(input:Setup,content:string){
 const file=plainPath(path.join(input.directory,'.gitignore'));
 try{writeFileSync(file,content+'\n',{flag:'wx'})}
 catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error}
}

async function woocommerce(input:Setup){
 clean(input,'wp-content/plugins/woocommerce/woocommerce.php','wp-config.php');
 await setupWordPress(input);
 await run(input,'WooCommerce',String.raw`
define('DISABLE_WP_CRON',true);
define('AUTOMATIC_UPDATER_DISABLED',true);
define('WP_HTTP_BLOCK_EXTERNAL',true);
define('WP_DISABLE_FATAL_ERROR_HANDLER',true);
require 'wp-load.php';
require_once ABSPATH.'wp-admin/includes/plugin.php';
$admin=get_user_by('login',$ld['username']);
wp_set_current_user($admin->ID);
add_filter('pre_wp_mail','__return_true');
$plugin='woocommerce/woocommerce.php';
if(is_wp_error(activate_plugin($plugin))||!is_plugin_active($plugin))exit(32);
if(!get_option('woocommerce_version'))exit(33);
if(!get_option('wp_user_roles')['administrator']['capabilities']['manage_woocommerce'])exit(34);
update_option('woocommerce_allow_tracking','no');
`);
 return 'wp-admin/admin.php?page=wc-admin';
}

async function opencart(input:Setup){
 clean(input,'install/cli_install.php','config.php');
 if(input.username.length<3||input.username.length>20||input.email.length>96)throw Error('OpenCart: gebruik 3–20 tekens voor de gebruikersnaam en maximaal 96 voor het e-mailadres.');
 await run(input,'OpenCart',String.raw`
if(!copy('config-dist.php','config.php')||!copy('admin/config-dist.php','admin/config.php'))exit(34);
$argv=$_SERVER['argv']=['cli_install.php','install','--username',$ld['username'],'--email',$ld['email'],
 '--password',bin2hex(random_bytes(10)),'--http_server',$ld['url'],'--db_driver','mysqli','--db_hostname','127.0.0.1',
 '--db_username',$ld['dbUser'],'--db_password',$ld['dbPassword'],'--db_database',$ld['database'],'--db_port',(string)$ld['port']];
require 'install/cli_install.php';
if(!str_contains(ob_get_contents(),'SUCCESS!'))exit(35);
$ldDb->prepare('UPDATE oc_user SET password=? WHERE user_id=1 AND username=? AND email=?')->execute([password_hash($ld['password'],PASSWORD_DEFAULT),$ld['username'],$ld['email']]);
if(!password_verify($ld['password'],$ldDb->query('SELECT password FROM oc_user WHERE user_id=1')->fetchColumn()))exit(36);
$ldDb->prepare("UPDATE oc_setting SET value=? WHERE store_id=0 AND ".chr(96)."key".chr(96)." IN ('config_name','config_meta_title')")->execute([$ld['title']]);
$ldDb->prepare("UPDATE oc_setting SET value=? WHERE store_id=0 AND ".chr(96)."key".chr(96)."='config_email'")->execute([$ld['email']]);
foreach(['config.php','admin/config.php'] as $file){
 $source=str_replace("define('DIR_OPENCART', '".DIR_OPENCART."');","define('DIR_OPENCART', ".($file==='config.php'?'__DIR__':'dirname(__DIR__)')." . '/');",file_get_contents($file),$n);
 if($n!==1||!file_put_contents($file,$source))exit(37);
}
`,true);
 await rm(plainPath(path.join(input.directory,'install')),{recursive:true,maxRetries:3});
 ignore(input,'/config.php\n/admin/config.php\n/system/storage/');
 return 'admin/';
}

async function matomo(input:Setup){
 clean(input,'core/bootstrap.php','config/config.ini.php');
 await run(input,'Matomo',String.raw`
define('PIWIK_ENABLE_DISPATCH',false);
define('PIWIK_ENABLE_ERROR_HANDLER',false);
require 'index.php';
$settings=[
 'database'=>['host'=>'127.0.0.1','port'=>$ld['port'],'username'=>$ld['dbUser'],'password'=>$ld['dbPassword'],
 'dbname'=>$ld['database'],'tables_prefix'=>'matomo_','adapter'=>'PDO\MYSQL','charset'=>'utf8mb4','collation'=>'utf8mb4_general_ci'],
 'General'=>['salt'=>bin2hex(random_bytes(24)),'trusted_hosts[]'=>$ldHost,'enable_internet_features'=>0]
];
$ini="; <?php exit; ?>\n";
foreach($settings as $section=>$values){
 $ini.="[".$section."]\n";
 foreach($values as $key=>$v)$ini.=$key.' = "'.addcslashes((string)$v,'\\"').'"'."\n";
}
if(!file_put_contents('config/config.ini.php',$ini))exit(40);
(new Piwik\Application\Environment(null))->init();
$config=Piwik\Config::getInstance();
Piwik\Plugin\Manager::getInstance()->loadPluginTranslations();
Piwik\Plugin\Manager::getInstance()->loadActivatedPlugins();
Piwik\DbHelper::createTables();
Piwik\DbHelper::createAnonymousUser();
Piwik\DbHelper::recordInstallVersion();
Piwik\Access::doAsSuperUser(function() use ($ld,$ldLang) {
 Piwik\Plugin\Manager::getInstance()->installLoadedPlugins();
 $updater=new Piwik\Updater();
 $updates=$updater->getComponentUpdates();
 if(!empty($updates))$updater->updateComponents($updates);
 Piwik\Updater::recordComponentSuccessfullyUpdated('core',Piwik\Version::VERSION);
 $users=Piwik\Plugins\UsersManager\API::getInstance();
 $users->addUser($ld['username'],$ld['password'],$ld['email']);
 (new Piwik\Plugins\UsersManager\UserUpdater())->setSuperUserAccessWithoutCurrentPassword($ld['username'],true);
 if($ldLang)Piwik\Plugins\LanguagesManager\API::getInstance()->setLanguageForUser($ld['username'],'nl');
 $id=Piwik\Plugins\SitesManager\API::getInstance()->addSite($ld['title'],$ld['url']);
 if(!$id)exit(41);
});
unset($config->General['installation_in_progress'],$config->General['installation_first_accessed']);
$config->forceSave();
$statement=$ldDb->prepare('SELECT superuser_access,password FROM matomo_user WHERE login=? AND email=?');
$statement->execute([$ld['username'],$ld['email']]);
$user=$statement->fetch();
if((int)$user['superuser_access']!==1||!password_verify(Piwik\Plugins\UsersManager\UsersManager::getPasswordHash($ld['password']),$user['password']))exit(42);
`,true);
 ignore(input,'/config/config.ini.php\n/tmp/');
 return 'index.php?module=Login';
}

async function humhub(input:Setup){
 clean(input,'protected/yii','protected/config/dynamic.php');
 const start=String.raw`
chdir('protected');
$loader=require 'vendor/autoload.php';
$loader->addClassMap(['humhub\\services\\BootstrapService'=>getcwd().'/humhub/services/BootstrapService.php']);
`;
 await run(input,'HumHub DB',start+String.raw`
$cfg=['components'=>['db'=>['class'=>'yii\\db\\Connection','dsn'=>'mysql:host=127.0.0.1;port='.$ld['port'].';dbname='.$ld['database'],'username'=>$ld['dbUser'],'password'=>$ld['dbPassword'],'charset'=>'utf8mb4']]];
if(!file_put_contents('config/dynamic.php',"<?php return ".var_export($cfg,true).";\n"))exit(51);
$_SERVER['argv']=$argv=['yii','installer/install-db'];
(new humhub\services\BootstrapService())->runConsole();
`,true,true);
 for(const command of ["'installer/write-site-config',$ld['title'],$ld['email']","'installer/create-admin-account',$ld['username'],$ld['email'],$ld['password']","'installer/set-base-url',rtrim($ld['url'],'/')"]){
  await run(input,'HumHub',start+"\n$_SERVER['argv']=$argv=['yii',"+command+"];\n(new humhub\\services\\BootstrapService())->runConsole();",false,true);
 }
 await run(input,'HumHub',String.raw`
$q=$ldDb->prepare('SELECT p.password,p.salt FROM user_password p JOIN user u ON u.id=p.user_id WHERE u.username=? AND u.email=?');
$q->execute([$ld['username'],$ld['email']]);
$u=$q->fetch();
if(!$u||!password_verify($ld['password'].$u['salt'],$u['password']))exit(52);
if($ldLang)$ldDb->prepare("UPDATE user SET language='nl' WHERE username=?")->execute([$ld['username']]);
`);
 ignore(input,'/protected/config/dynamic.php\n/protected/runtime/');
 return 'index.php';
}

async function dolibarr(input:Setup){
 clean(input,'install/step1.php','conf/conf.php');
 writeFileSync(plainPath(path.join(input.directory,'conf','conf.php')),'',{flag:'wx'});
 const start=String.raw`
$root=str_replace('\\','/',getcwd());
$lng=$ldLang?'nl_NL':'en_US';
chdir('install');
`;
 await run(input,'Dolibarr configuratie',start+String.raw`
$argv=$_SERVER['argv']=['step1.php','set',$lng,$root,$root.'/.ld-documents',rtrim($ld['url'],'/'),'','','mysqli','127.0.0.1',$ld['database'],$ld['dbUser'],$ld['dbPassword'],(string)$ld['port'],'llx_','',''];
$argc=count($argv);
require 'step1.php';
`,true,true);
 await run(input,'Dolibarr database',start+String.raw`
$argv=$_SERVER['argv']=['step2.php','set',$lng];
$argc=count($argv);
require 'step2.php';
`,true,true);
 await run(input,'Dolibarr beheerder',start+String.raw`
$argv=$_SERVER['argv']=['step5.php','','',$lng,'set',$ld['username'],$ld['password'],$ld['password'],'1'];
$argc=count($argv);
require 'step5.php';
`,false,true);
 await run(input,'Dolibarr controle',String.raw`
$q=$ldDb->prepare('SELECT pass_crypted FROM llx_user WHERE login=? AND admin=1');
$q->execute([$ld['username']]);
if(!password_verify($ld['password'],$q->fetchColumn()))exit(61);
$ldDb->prepare('UPDATE llx_user SET email=? WHERE login=? AND admin=1')->execute([$ld['email'],$ld['username']]);
$ldDb->prepare("INSERT INTO llx_const(name,value,type,visible,entity) VALUES('MAIN_INFO_SOCIETE_NOM',?,'chaine',1,1) ON DUPLICATE KEY UPDATE value=?")->execute([$ld['title'],$ld['title']]);
if(!is_file('.ld-documents/install.lock'))exit(62);
if(!file_put_contents('.ld-documents/.htaccess',"Require all denied\n"))exit(63);
`);
 const conf=plainPath(path.join(input.directory,'conf','conf.php'));
 const s=readFileSync(conf,'utf8'),after=s.replaceAll(input.directory.replace(/\\/g,'/'),input.destination.replace(/\\/g,'/'));
 if(s===after)throw Error('Dolibarr: het pad kon niet worden ingesteld.');
 writeFileSync(conf,after);
 ignore(input,'/conf/conf.php\n/.ld-documents/');
 return 'admin/index.php';
}
export const bizInstallers={woocommerce,opencart,dolibarr,matomo,humhub};
