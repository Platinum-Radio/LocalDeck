import type {Setup} from './application-setup.js';
import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync,lstatSync,readdirSync,writeFileSync} from 'node:fs';
import {rm} from 'node:fs/promises';
import {plainPath,treeIdentity} from './removal-safety.js';
import path from 'node:path';

const load=String.raw`
$ld=json_decode(stream_get_contents(STDIN),true,16,JSON_THROW_ON_ERROR);
chdir($ld['directory']);
$db=new PDO('mysql:host=127.0.0.1;port='.$ld['port'].';dbname='.$ld['database'].';charset=utf8mb4',$ld['dbUser'],$ld['dbPassword']);
$url=parse_url($ld['url']);
$domain=$url['host'].(isset($url['port'])?':'.$url['port']:'');
$uri=rtrim($url['path']??'','/').'/';
$ssl=$url['scheme']==='https'?'1':'0';
`;

// The release contains the English strings but the console installer requests
// a remote copy unless both its legacy and current translation caches exist.
const install=load+String.raw`
if(PHP_VERSION_ID<80100||PHP_VERSION_ID>=80600)exit(41);
if($db->query('SHOW TABLES')->fetchColumn()!==false)exit(42);
$db=null;
$zip=new ZipArchive();
if($zip->open('translations/sf-en-US.zip',ZipArchive::CREATE|ZipArchive::EXCL)!==true)exit(43);
$catalogs=glob('translations/default/*.xlf');
if(!$catalogs)exit(43);
foreach($catalogs as $file){
 if(!$zip->addFile($file,'en-US/'.basename($file)))exit(43);
}
if(!$zip->close()||!file_put_contents('translations/en.gzip',gzencode(file_get_contents('translations/sf-en-US.zip'))))exit(43);
$_SERVER['HTTP_HOST']=$domain;
$_SERVER['SERVER_PORT']=$url['port']??($ssl?443:80);
$_SERVER['REMOTE_ADDR']='127.0.0.1';
$_SERVER['SCRIPT_FILENAME']=realpath('install/index_cli.php');
$_SERVER['PHP_SELF']='/install/index_cli.php';
define('__PS_BASE_URI__',$uri);
$first=preg_match('/^[a-z]{2,32}$/i',$ld['username'])?$ld['username']:'Local';
$argv=['install/index_cli.php','--language=en','--all_languages=0','--domain='.$domain,'--base_uri='.$uri,
 '--db_server=127.0.0.1:'.$ld['port'],'--db_user='.$ld['dbUser'],'--db_password='.$ld['dbPassword'],
 '--db_name='.$ld['database'],'--prefix=ldp_','--db_clear=0','--db_create=0','--country=us',
 '--name='.$ld['title'],'--firstname='.$first,'--lastname=Admin','--email='.$ld['email'],
 '--password='.$ld['initial'],'--ssl='.$ssl,'--rewrite=0','--fixtures=0','--theme=classic',
 '--modules=ps_banner,ps_linklist,ps_mainmenu,ps_shoppingcart,ps_customersignin,ps_searchbar,ps_contactinfo,ps_featuredproducts,ps_categorytree,ps_currencyselector,ps_languageselector,ps_customeraccountlinks,ps_wirepayment,ps_cashondelivery,ps_customtext,ps_newproducts,ps_imageslider,ps_themecusto,contactform'];
$argc=count($argv);
$_SERVER['argv']=$argv;
$_SERVER['argc']=$argc;
require 'install/index_cli.php';
`;

// The console parser truncates passwords at '=', '|' or a backtick. Replace a
// random one-use password with the customer's bcrypt hash outside that parser.
const verify=load+String.raw`
$c=(require 'app/config/parameters.php')['parameters'];
if($c['database_name']!==$ld['database']||$c['database_user']!==$ld['dbUser']||$c['database_password']!==$ld['dbPassword']||$c['database_host']!=='127.0.0.1'||(int)$c['database_port']!==$ld['port'])exit(44);
$shop=$db->query('SELECT domain,domain_ssl,physical_uri FROM ldp_shop_url WHERE main=1 AND active=1')->fetch(PDO::FETCH_ASSOC);
if(!$shop||$shop['domain']!==$domain||$shop['domain_ssl']!==$domain||$shop['physical_uri']!==$uri)exit(45);
$get=$db->prepare('SELECT passwd FROM ldp_employee WHERE active=1 AND id_profile=1 AND email=?');
$get->execute([$ld['email']]);
if(!password_verify($ld['initial'],(string)$get->fetchColumn()))exit(46);
$set=$db->prepare('UPDATE ldp_employee SET passwd=? WHERE active=1 AND id_profile=1 AND email=?');
$set->execute([password_hash($ld['password'],PASSWORD_BCRYPT),$ld['email']]);
$get->execute([$ld['email']]);
if($set->rowCount()!==1||!password_verify($ld['password'],(string)$get->fetchColumn()))exit(47);
echo 'LOCALDECK_PRESTA_READY';
`;

function run(input:Setup,program:string,initial:string){
 const phpDir=path.dirname(input.php);
 const extensions=['curl','mbstring','openssl','pdo_mysql','mysqli','zip','gd','intl','fileinfo','sodium','exif'];
 return new Promise<void>((resolve,reject)=>{
  const child=execFile(input.php,['-n','-d','extension_dir='+path.join(phpDir,'ext'),
   ...extensions.flatMap(ext=>['-d','extension='+ext]),'-d','memory_limit=1024M',
   '-d','disable_functions=mail,curl_init,curl_exec,curl_multi_exec,fsockopen,stream_socket_client,symlink',
   '-d','allow_url_fopen=0','-d','display_errors=0','-d','log_errors=0','-r',program],
   {windowsHide:true,cwd:phpDir,timeout:600000,maxBuffer:1024*1024,encoding:'utf8',
    env:{...process.env,OPENSSL_CONF:path.join(phpDir,'extras','ssl','openssl.cnf')}},(error,stdout)=>{
    if(!error&&(program===install?stdout.includes('-- Installation successful! --'):stdout.includes('LOCALDECK_PRESTA_READY')))return resolve();
    const messages:Record<number,string>={
     41:'PrestaShop vereist PHP 8.1 t/m 8.5.',
     42:'PrestaShop vereist een lege database.',
     43:'De Engelse taalbestanden voor PrestaShop konden niet worden voorbereid.',
     44:'PrestaShop kon de databasekoppeling niet bevestigen.',
     45:'PrestaShop kon de winkel-URL niet bevestigen.',
     46:'PrestaShop kon de beheerder niet bevestigen.',
     47:'PrestaShop kon het wachtwoord niet bevestigen.'
    };
    reject(Error((typeof error?.code==='number'?messages[error.code]:undefined)||'PrestaShop kon niet worden geïnstalleerd. Controleer PHP en de winkelgegevens.'));
  });
  child.stdin!.on('error',()=>{});
  child.stdin!.end(JSON.stringify({...input,initial}));
 });
}
export async function setupPrestaShop(input:Setup):Promise<string>{
 const root=plainPath(input.directory);
 const file=(relative:string)=>plainPath(path.join(root,relative));
 const adminPattern=/^admin[0-9]{3}[a-z0-9]{16}$/i;
 if(!input.title.trim()||input.title.length>64||/[<>{}=|\x60]/.test(input.title))
  throw Error('Kies voor PrestaShop een winkelnaam van 1–64 tekens zonder < > { } = | of een accent grave.');
 if(input.password.length<12||Buffer.byteLength(input.password)>72||input.password.includes('\0'))
  throw Error('Kies voor PrestaShop een wachtwoord van minimaal 12 tekens en maximaal 72 bytes.');
 if(!/^[a-z0-9_]+$/i.test(input.database)||input.dbUser.toLowerCase()==='root'||!Number.isInteger(input.port)||
    existsSync(file('app/config/parameters.php'))||readdirSync(root).some(n=>adminPattern.test(n))||
    !lstatSync(file('install/index_cli.php'),{throwIfNoEntry:false})?.isFile()||
    !lstatSync(file('admin/index.php'),{throwIfNoEntry:false})?.isFile())
   throw Error('PrestaShop vereist een schoon installatiepakket en een eigen databasegebruiker.');
 const initial=randomBytes(24).toString('hex')+'aA1!';
 await run(input,install,initial);
 await run(input,verify,initial);
 const renamed=readdirSync(root).filter(n=>adminPattern.test(n));
 const admin=renamed[0];
 if(renamed.length!==1||existsSync(file('admin'))||!lstatSync(file(admin+'/index.php'),{throwIfNoEntry:false})?.isFile())
  throw Error('PrestaShop heeft geen geldige beheerpagina aangemaakt.');
 // Symfony caches contain paths to staging and must be rebuilt on first use.
 for(const relative of ['install','var/cache/prod','var/cache/dev','var/cache/test']){
  const target=file(relative);
  if(!existsSync(target))continue;
  treeIdentity(target);
  await rm(target,{recursive:true,maxRetries:3});
 }
 for(const relative of ['translations/sf-en-US.zip','translations/en.gzip'])await rm(file(relative));
 writeFileSync(file('.gitignore'),'/app/config/parameters.php\n/var/cache/\n/var/logs/\n/var/sessions/\n',{flag:'wx'});
 return admin;
}
