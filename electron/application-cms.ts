import {execFile} from 'node:child_process';
import {existsSync,lstatSync,unlinkSync,writeFileSync} from 'node:fs';
import {rm} from 'node:fs/promises';
import path from 'node:path';
import type {Setup} from './application-setup.js';
import {plainPath,treeIdentity} from './removal-safety.js';
import {validateWordPressSettings} from './application-wordpress.js';

export const cmsReleases={
  "grav": {
    "version": "2.2.48",
    "size": 24033399,
    "sha": "f31309f217b042c85db563cd0c0cb47cd42db5f3a066422952902b18c2a82e5a",
    "prefix": "grav-admin/",
    "source": "https://github.com/getgrav/grav/releases/download/2.2.48/grav-admin-v2.2.48.zip"
  },
  "dokuwiki": {
    "version": "2026-07-14d",
    "size": 6433669,
    "sha": "1bc11d4f76bd5c25ec08661a174e884361894ba7e19eb56fcc0fd5a4a7fa1a75",
    "prefix": "dokuwiki-2026-07-14d/",
    "source": "https://github.com/dokuwiki/dokuwiki/releases/download/release-2026-07-14d/dokuwiki-2026-07-14d.zip"
  },
  "piwigo": {
    "version": "16.5.0",
    "size": 19952693,
    "sha": "09bffe6274c19fdfe007ce52af9a09e9f453ac86ee965a9bb58df4ed86a1e1fa",
    "prefix": "piwigo/",
    "source": "https://piwigo.org/download/dlcounter.php?code=16.5.0"
  },
  "yourls": {
    "version": "1.10.6",
    "size": 5813679,
    "sha": "e1cc803e94c14115cd0013413a2768b45d1544417ec6ec0d22223000850b7b69",
    "prefix": "YOURLS-1.10.6/",
    "source": "https://codeload.github.com/YOURLS/YOURLS/zip/refs/tags/1.10.6"
  },
  "osticket": {
    "version": "1.18.5",
    "size": 51889679,
    "sha": "f4babd1a60e83710a3e5b78ac2c53ab48b5d84ff1a0b73722a20269ede89f27b",
    "prefix": "upload/",
    "source": "https://github.com/osTicket/osTicket/releases/download/v1.18.5/osTicket-v1.18.5.zip"
  }
} as const;
type Kind=keyof typeof cmsReleases;
const specs={
 grav:{entry:'user/plugins/admin2/admin2.yaml',configuration:'user/accounts/',admin:'admin/'},
 dokuwiki:{entry:'install.php',configuration:'conf/local.php',admin:'doku.php?do=admin'},
 piwigo:{entry:'install.php',configuration:'local/config/database.inc.php',admin:'admin.php'},
 yourls:{entry:'yourls-loader.php',configuration:'user/config.php',admin:'admin/'},
 osticket:{entry:'setup/inc/class.installer.php',configuration:'include/ost-config.php',admin:'scp/'}
};
// Run distribution code only in an empty, pre-verified staging area. Secrets
// are sent to the short-lived PHP process through stdin, never argv or a web form.
const start=String.raw`
ob_start(static function($html){return '';});
$ld=json_decode(stream_get_contents(STDIN),true,16,JSON_THROW_ON_ERROR);
$ldRoot=str_replace('\\','/',$ld['directory']);
if (!chdir($ldRoot)) exit(20);
$ldSite=parse_url($ld['url']);
$ldHost=$ldSite['host'].(isset($ldSite['port'])?':'.$ldSite['port']:'');
$ldTLS=$ldSite['scheme']==='https';
$ldPath=rtrim($ldSite['path']??'', '/');
$ldEntry=$ld['entry'];
$_SERVER['HTTP_HOST']=$ldHost;
$_SERVER['SERVER_NAME']=$ldSite['host'];
$_SERVER['SERVER_PORT']=(string)($ldSite['port']??($ldTLS?443:80));
$_SERVER['REMOTE_ADDR']=$_SERVER['SERVER_ADDR']='127.0.0.1';
$_SERVER['REQUEST_METHOD']='GET';
$_SERVER['REQUEST_URI']=$_SERVER['PHP_SELF']=$_SERVER['SCRIPT_NAME']=$ldPath.'/'.$ldEntry;
$_SERVER['SCRIPT_FILENAME']=$ldRoot.'/'.$ldEntry;
$_SERVER['DOCUMENT_ROOT']=$ldRoot;
$_SERVER['SERVER_PROTOCOL']='HTTP/1.1';
$_SERVER['SERVER_SOFTWARE']='Apache/2.4';
$_SERVER['HTTP_USER_AGENT']='LocalDeck Setup';
$_SERVER['HTTP_ACCEPT_LANGUAGE']=$ld['locale'];
if ($ldTLS) $_SERVER['HTTPS']='on';
if($ld['sql']){
 $ldDb=new PDO('mysql:host=127.0.0.1;port='.$ld['port'].';dbname='.$ld['database'].';charset=utf8mb4',$ld['dbUser'],$ld['dbPassword']);
 if($ldDb->query('SHOW TABLES')->fetchColumn()!==false)exit(21);
 $ldDbHost='127.0.0.1:'.$ld['port'];
}
`;
const end=String.raw`
fwrite(STDOUT,"LOCALDECK:OK");
`;
const programs:Record<Kind,string>={
 grav:String.raw`
require 'vendor/autoload.php';
$ldAccount=['email'=>$ld['email'],'fullname'=>$ld['username'],'title'=>'Administrator',
 'state'=>'enabled','language'=>$ld['locale'],'hashed_password'=>Grav\Common\User\Authentication::create($ld['password']),
 'access'=>['site'=>['login'=>true],'api'=>['login'=>true,'super'=>true]]];
$ldFile='user/accounts/'.$ld['username'].'.yaml';
$ldTitle=['title'=>$ld['title'],'author'=>['name'=>$ld['username'],'email'=>$ld['email']]];
if(file_exists($ldFile)||!file_put_contents($ldFile,Symfony\Component\Yaml\Yaml::dump($ldAccount,6,2))||
 !file_put_contents('user/config/site.yaml',Symfony\Component\Yaml\Yaml::dump($ldTitle,6,2)))exit(23);
$ldRead=Symfony\Component\Yaml\Yaml::parseFile($ldFile);
if(!Grav\Common\User\Authentication::verify($ld['password'],$ldRead['hashed_password']))exit(24);
`,
 dokuwiki:String.raw`
$_POST=['l'=>$ld['locale'],'submit'=>'1','d'=>[
 'title'=>$ld['title'],'acl'=>1,'superuser'=>$ld['username'],'fullname'=>$ld['username'],
 'email'=>$ld['email'],'password'=>$ld['password'],'confirm'=>$ld['password'],'policy'=>1,'allowreg'=>0,'license'=>'0']];
require 'install.php';
if(!is_file('conf/users.auth.php')||!is_file('conf/acl.auth.php'))exit(23);
$ldHash=null;
foreach(file('conf/users.auth.php',FILE_IGNORE_NEW_LINES) as $ldLine){
 $ldParts=explode(':',$ldLine);
 if($ldParts[0]===$ld['username']&&($ldParts[4]??'')==='admin,user')$ldHash=$ldParts[1];
}
if(!$ldHash||!(new dokuwiki\PassHash())->verify_hash($ld['password'],$ldHash))exit(24);
`,
 yourls:String.raw`
$ldKeys=['YOURLS_DB_USER'=>$ld['dbUser'],'YOURLS_DB_PASS'=>$ld['dbPassword'],'YOURLS_DB_NAME'=>$ld['database'],
 'YOURLS_DB_HOST'=>$ldDbHost,'YOURLS_DB_PREFIX'=>'yourls_','YOURLS_SITE'=>rtrim($ld['url'],'/'),
 'YOURLS_LANG'=>'','YOURLS_UNIQUE_URLS'=>true,'YOURLS_PRIVATE'=>true,'YOURLS_URL_CONVERT'=>36,
 'YOURLS_COOKIEKEY'=>bin2hex(random_bytes(36)),'YOURLS_DEBUG'=>false];
$ldConfig="<?php\n";
foreach($ldKeys as $ldKey=>$ldValue)$ldConfig.="define('$ldKey',".var_export($ldValue,true).");\n";
$ldAccount=[$ld['username']=>'phpass:'.str_replace('$','!',password_hash($ld['password'],PASSWORD_DEFAULT))];
$ldConfig.='$yourls_user_passwords = '.var_export($ldAccount,true).";\n";
if(!file_put_contents('user/config.php',$ldConfig))exit(23);
define('YOURLS_ADMIN',true);
define('YOURLS_INSTALLING',true);
require 'includes/load-yourls.php';
if(!yourls_create_htaccess()||yourls_is_installed())exit(23);
$ldResult=yourls_create_sql_tables();
if(!empty($ldResult['error'])||!$ldDb->query("SELECT option_value FROM yourls_options WHERE option_name='version'")->fetchColumn())exit(23);
if(!yourls_check_password_hash($ld['username'],$ld['password']))exit(24);
`,
 piwigo:String.raw`
$_GET['language']=$ld['locale']==='nl'?'nl_NL':'en_UK';
// Use a disposable token for the legacy installer's first save and immediately
// set the actual password through the distribution's own hash/verify API.
$ldOneUse=bin2hex(random_bytes(32));
$_POST=['install'=>'1','prefix'=>'piwigo_','dbhost'=>$ldDbHost,
 'dbuser'=>$ld['dbUser'],'dbpasswd'=>$ld['dbPassword'],'dbname'=>$ld['database'],
 'admin_name'=>$ld['username'],'admin_mail'=>$ld['email'],'admin_pass1'=>$ldOneUse,'admin_pass2'=>$ldOneUse];
require 'install.php';
if(!is_file('local/config/database.inc.php')||!empty($errors))exit(23);
$ldDb->prepare("UPDATE piwigo_config SET value=? WHERE param='gallery_title'")->execute([$ld['title']]);
$ldDb->prepare('UPDATE piwigo_users SET password=? WHERE id=1')->execute([pwg_password_hash($ld['password'])]);
$ldUser=$ldDb->query('SELECT username,password FROM piwigo_users WHERE id=1')->fetch(PDO::FETCH_ASSOC);
if(!$ldUser||$ldUser['username']!==$ld['username']||!pwg_password_verify($ld['password'],$ldUser['password']))exit(24);
`,
 osticket:String.raw`
if(!copy('include/ost-sampleconfig.php','include/ost-config.php')||!chdir('setup'))exit(23);
require 'setup.inc.php';
require INC_DIR.'class.installer.php';
define('OSTICKET_CONFIGFILE','../include/ost-config.php');
$installer=new Installer(OSTICKET_CONFIGFILE);
$ldSystem=strcasecmp($ld['email'],'support@example.test')===0?'helpdesk@example.test':'support@example.test';
$ldArgs=['name'=>$ld['title'],'helpdesk_url'=>$ld['url'],'email'=>$ldSystem,'fname'=>'Local','lname'=>'Admin',
 'admin_email'=>$ld['email'],'username'=>$ld['username'],'passwd'=>$ld['password'],'passwd2'=>$ld['password'],
 'prefix'=>'ost_','dbhost'=>$ldDbHost,'dbname'=>$ld['database'],'dbuser'=>$ld['dbUser'],'dbpass'=>$ld['dbPassword'],
 'lang_id'=>'en_US','timezone'=>'Europe/Amsterdam'];
if(!$installer->install($ldArgs))exit(23);
$ldUser=$ldDb->query('SELECT username,passwd FROM ost_staff WHERE isadmin=1')->fetch(PDO::FETCH_ASSOC);
if(!$ldUser||$ldUser['username']!==$ld['username']||!Passwd::cmp($ld['password'],$ldUser['passwd']))exit(24);
`
};
function validate(kind:Kind,input:Setup){
 validateWordPressSettings(input);
 if(Buffer.byteLength(input.password)>72)throw Error('Gebruik maximaal 72 bytes voor het wachtwoord.');
 if(kind==='grav'&&!/^[a-z0-9_-]{3,16}$/.test(input.username))throw Error('Grav: gebruik 3–16 kleine letters, cijfers, streepjes of underscores voor je gebruikersnaam.');
 if(kind==='dokuwiki'&&!/^[a-z0-9][a-z0-9._-]*$/.test(input.username))throw Error('DokuWiki: gebruik een gebruikersnaam in kleine letters zonder @.');
 if(kind==='osticket'&&(!/^[a-z0-9._-]{2,32}$/i.test(input.username)||/^(?:admin|admins|username|osticket|\d+)$/i.test(input.username)))
  throw Error('osTicket: kies een unieke gebruikersnaam van 2–32 tekens, bijvoorbeeld helpdeskbeheer.');
 const url=new URL(input.url);
 if(!/^https?:$/.test(url.protocol)||url.username||url.password||url.search||url.hash||
   !/^(?:localhost|127\.0\.0\.1|(?:[a-z0-9-]+\.)+(?:local|test|localhost))$/i.test(url.hostname)||
   !/^\/(?:[a-z0-9_-]+\/)*$/i.test(url.pathname))throw Error('Controleer het lokale websiteadres.');
 const sql=kind!=='grav'&&kind!=='dokuwiki';
 if(sql&&(!/^[a-z0-9_]{1,63}$/i.test(input.database)||!/^[a-z0-9_]{1,32}$/i.test(input.dbUser)||/^root$/i.test(input.dbUser)||
   !/^[a-z0-9!]{12,128}$/i.test(input.dbPassword)||!Number.isInteger(input.port)||input.port<1||input.port>65535))
   throw Error('De toepassing heeft een eigen databasegebruiker nodig.');
 return sql;
}

async function setup(kind:Kind,input:Setup){
 const sql=validate(kind,input);
 const php=plainPath(input.php),directory=plainPath(input.directory),spec=specs[kind];
 const local=(relative:string)=>plainPath(path.join(directory,relative));
 const config=local(spec.configuration+(kind==='grav'?input.username+'.yaml':''));
 if(path.basename(php).toLowerCase()!=='php.exe'||!lstatSync(php).isFile()||!lstatSync(local(spec.entry)).isFile()||
   existsSync(config)||kind!=='piwigo'&&existsSync(local('.gitignore')))throw Error('Geen lege, geldige toepassingsmap beschikbaar.');
 const entry=kind==='osticket'?'setup/install.php':kind==='grav'?'index.php':kind==='yourls'?'admin/install.php':'install.php';
 const options={directory,sql,entry,locale:input.locale==='nl'?'nl':'en',url:input.url,title:input.title,username:input.username,
  password:input.password,email:input.email,database:input.database,dbUser:input.dbUser,dbPassword:input.dbPassword,port:input.port};
 const phpRoot=path.dirname(php);
 const extensions=['curl','mysqli','pdo_mysql','mbstring','openssl','zip','gd','fileinfo','intl','sodium','exif'];
 const args=['-n','-d','extension_dir='+path.join(phpRoot,'ext'),...extensions.flatMap(e=>['-d','extension='+e]),
  '-d','memory_limit=512M','-d','display_errors=0','-d','log_errors=0','-d','allow_url_fopen=0','-d','default_socket_timeout=3',
  '-d','date.timezone=Europe/Amsterdam','-d','disable_functions=mail,curl_exec,curl_multi_exec,pfsockopen,stream_socket_client'+(kind==='dokuwiki'?'':',fsockopen'),
  '-r',start+programs[kind]+end];
 const {SystemRoot,TEMP,TMP}=process.env;
 await new Promise<void>((resolve,reject)=>{
  const child=execFile(php,args,{windowsHide:true,timeout:180000,maxBuffer:2**20,encoding:'utf8',cwd:phpRoot,
   env:{SystemRoot,TEMP,TMP,OPENSSL_CONF:path.join(phpRoot,'extras','ssl','openssl.cnf')}},(error,out)=>{
    if(!error&&out==='LOCALDECK:OK')return resolve();
    const code=Number(error?.code||0);
    if(code===21)return reject(Error('Kies een lege database voor de installatie.'));
    if(code===24)return reject(Error('De beheerder kon niet worden gecontroleerd.'));
    reject(Error('De installatie van '+kind+' is mislukt. Controleer de PHP-versie en invoer ('+code+').'));
   });
  child.stdin?.on('error',()=>{});
  child.stdin?.end(JSON.stringify(options));
 });
 if(!lstatSync(plainPath(config)).isFile())throw Error('De toepassing heeft geen configuratie opgeslagen.');
 if(kind==='osticket'){
  const folder=local('setup');
  treeIdentity(folder);
  await rm(folder,{recursive:true,maxRetries:3});
 }
 if(kind==='piwigo'||kind==='dokuwiki')unlinkSync(local('install.php'));
 if(kind==='yourls')writeFileSync(local('index.php'),"<?php header('Location: admin/'); exit;\n",{flag:'wx'});
 const ignore:Record<Kind,string>={grav:'/user/accounts/\n/user/data/\n/cache/',dokuwiki:'/conf/users.auth.php\n/conf/local.php\n/data/',
  piwigo:'/local/config/\n/_data/',osticket:'/include/ost-config.php',yourls:'/user/config.php'};
 // Piwigo already excludes local/* and _data in its distribution.
 if(kind!=='piwigo')writeFileSync(local('.gitignore'),ignore[kind]+'\n',{flag:'wx'});
 return spec.admin;
}

export const cmsInstallers={
 grav:(input:Setup)=>setup('grav',input),
 dokuwiki:(input:Setup)=>setup('dokuwiki',input),
 piwigo:(input:Setup)=>setup('piwigo',input),
 yourls:(input:Setup)=>setup('yourls',input),
 osticket:(input:Setup)=>setup('osticket',input)
};
