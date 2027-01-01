import {execFile} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,mkdirSync,unlinkSync,lstatSync} from 'node:fs';
import path from 'node:path';
import type {Setup} from './application-setup.js';
import {plainPath} from './removal-safety.js';

export const symfony82Release={version:'8.2.99',size:1819,sha:'61f004d2ddcc8cc3cd1db2f3207b97139e86fbd109b113f9d06dec63242ac218',prefix:'skeleton-c09ba996b2e25e23f1cb8e1ea6c9ec6e9239ecbc/',
 source:'https://codeload.github.com/symfony/skeleton/zip/c09ba996b2e25e23f1cb8e1ea6c9ec6e9239ecbc'} as const;
export const devReleases={
 flarum:{version:'2.1.1',size:27116197,sha:'431258ad2ddf5e168662b01e615eaf6e8b57bd96d2a377668359697d30b974fb',prefix:'',
   source:'https://github.com/flarum/installation-packages/releases/download/v2.1.1/flarum-v2.1.1-php8.5.zip'},
 moodle:{version:'5.3.2',size:157972265,sha:'aa9450af7b1d17c352b177f2bade6a52d525fcfde3c2d98be781240757b6effb',prefix:'moodle/',
   source:'https://packaging.moodle.org/stable503/moodle-5.3.2.zip'},
 laravel:{version:'13.11.0',size:60134,sha:'98d13dd21453bb7502bbb95550a9cdf638962af7c2828c31e764098f312bc25e',prefix:'laravel-06d016a364a37430eec9cbc52209adce3d7667ce/',
   source:'https://codeload.github.com/laravel/laravel/zip/06d016a364a37430eec9cbc52209adce3d7667ce'},
 symfony:{version:'7.4.99',size:1812,sha:'d78bbb78ea8ad43e768c8beabb8e27e82c5711c07a66a692bd4f7dd03a36dd04',prefix:'skeleton-bf1abda299403468285fd4fa0514d916991c9120/',
   source:'https://codeload.github.com/symfony/skeleton/zip/bf1abda299403468285fd4fa0514d916991c9120'},
 mediawiki:{version:'1.47.2',size:125368630,sha:'10a8a57343092e7df4ee411a8b9a090ffe5bf06976f782bc0f9814bb1043f0e9',prefix:'mediawiki-1.47.2/',
   source:'https://releases.wikimedia.org/mediawiki/1.47/mediawiki-1.47.2.zip'}
} as const;
export const devInstallers={flarum,mediawiki,moodle,laravel,symfony};

// All scripts run against a verified archive in the private staging directory.
// Never pass application secrets on the process command line. Flarum requires
// a file; create it in staging and remove it before the site is published.
const file=(s:Setup,name:string)=>plainPath(path.join(s.directory,name));
function create(s:Setup,name:string,source:string){
 const target=file(s,name);
 mkdirSync(plainPath(path.dirname(target)),{recursive:true});
 writeFileSync(target,source,{encoding:'utf8',mode:0o600,flag:'wx'});
}
function read(s:Setup,name:string){
 const target=file(s,name),st=lstatSync(target);
 if(!st.isFile()||st.nlink!==1||st.size>1024*1024)throw Error('Ongeldig configuratiebestand.');
 return readFileSync(target,'utf8');
}
function replace(s:Setup,name:string,value:string){
 read(s,name);
 writeFileSync(file(s,name),value,'utf8');
}

const publicOnly=String.raw`Options -Indexes
<IfModule !mod_rewrite.c>
 Require all denied
</IfModule>
<IfModule mod_rewrite.c>
 RewriteEngine On
 RewriteRule ^$ public/index.php [L]
 RewriteRule ^(?!public(?:/|$))(.*)$ public/$1 [L]
</IfModule>
`;
function guard(s:Setup,required:string[]){
 const u=new URL(s.url);
 if(!/^https?:$/.test(u.protocol)||!/^([a-z0-9-]+\.)+(?:local|test|localhost)$/.test(u.hostname)||
    u.username||u.password||u.search||u.hash||!/^\/(?:[a-z0-9-]+\/)*$/.test(u.pathname)||
    !/^[a-z0-9_]{1,63}$/i.test(s.database)||!/^[a-z0-9_]{1,32}$/i.test(s.dbUser)||
    /^(mysql|sys|information_schema|performance_schema)$/i.test(s.database)||/^root$/i.test(s.dbUser)||
    !Number.isInteger(s.port)||s.port<1||s.port>65535||!s.dbPassword||s.dbPassword.length<12||
    !/^php\.exe$/i.test(path.basename(s.php)))throw Error('Ongeldig project of lokale database.');
 plainPath(s.php);
 for(const name of required){
  const st=lstatSync(file(s,name),{throwIfNoEntry:false});
  if(!st?.isFile()||st.nlink!==1)throw Error('Er ontbreekt een bestand in het installatiepakket: '+name);
 }
}
function php(s:Setup,args:string[],input:object,label:string,composer=false){
 const dir=path.dirname(s.php);
 const environment:NodeJS.ProcessEnv={SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,
  Path:dir+';'+path.join(process.env.SystemRoot||'C:\\Windows','System32'),OPENSSL_CONF:path.join(dir,'extras','ssl','openssl.cnf')};
 if(composer){
  environment.COMPOSER_HOME=plainPath(path.join(s.privateDirectory,'composer-home'));
  environment.COMPOSER_CACHE_DIR=plainPath(path.join(s.privateDirectory,'composer-cache'));
  environment.COMPOSER_NO_INTERACTION='1';
 }
 return new Promise<void>((resolve,reject)=>{
  const child=execFile(s.php,['-c',path.join(dir,'php.ini'),'-d','extension_dir='+path.join(dir,'ext'),
    '-d','memory_limit=1024M','-d','max_input_vars=5000','-d','auto_prepend_file=','-d','auto_append_file=',
    '-d','log_errors=0','-d','display_errors=0','-d','disable_functions=mail',...args],{
    cwd:s.directory,env:environment,windowsHide:true,encoding:'utf8',timeout:composer?480000:420000,maxBuffer:8*1024*1024
   },err=>{
    if(!err)return resolve();
    reject(Error(composer?'Composer kon de pakketten niet installeren. Controleer internet, PHP en de pakketcache.':
     label+' kon niet worden ingericht. Controleer PHP, de gebruikersnaam en de database-instellingen.'));
   });
  child.stdin?.on('error',()=>{});
  child.stdin?.end(JSON.stringify(input));
 });
}
const start=String.raw`
$ld=json_decode(stream_get_contents(STDIN),true,32,JSON_THROW_ON_ERROR);
$db=new PDO('mysql:host=127.0.0.1;port='.$ld['port'].';dbname='.$ld['database'].';charset=utf8mb4',$ld['dbUser'],$ld['dbPassword']);
`;
async function cli(s:Setup,script:string,args:string[],label:string){
 await php(s,['-r',start+String.raw`
 if ($db->query('SHOW FULL TABLES')->fetchColumn()!==false)exit(24);
 $argv=$_SERVER['argv']=$ld['args']; $argc=$_SERVER['argc']=count($argv);
 $_SERVER['SCRIPT_FILENAME']=realpath($argv[0]); $_SERVER['SCRIPT_NAME']=$_SERVER['PHP_SELF']=$argv[0];
 require $argv[0];
 `],{...s,args:[script,...args]},label);
}
const baseUrl=(s:Setup)=>s.url.replace(/\/$/,'');
const username=(s:Setup)=>{if(!/^[a-z0-9_-]{1,50}$/i.test(s.username))throw Error('Gebruik letters, cijfers, streepjes of underscores voor de gebruikersnaam.');};

async function flarum(s:Setup){
 guard(s,['flarum','public/index.php','vendor/autoload.php']);username(s);
 if(existsSync(file(s,'config.php')))throw Error('Flarum is al geconfigureerd.');
 create(s,'.htaccess',publicOnly);
 const scratch='.ld-flarum-'+randomBytes(16).toString('hex')+'.json';
 create(s,scratch,JSON.stringify({
  debug:false,baseUrl:baseUrl(s),
  databaseConfiguration:{driver:'mysql',host:'127.0.0.1',port:s.port,database:s.database,username:s.dbUser,password:s.dbPassword,prefix:'ldf_'},
  adminUser:{username:s.username,password:s.password,email:s.email},settings:{forum_title:s.title}
 }));
 try{
  await cli(s,'flarum',['install','--file='+scratch,'--no-interaction'],'Flarum');
 }finally{unlinkSync(file(s,scratch))}
 if(!read(s,'config.php').includes(s.database))throw Error('Flarum-configuratie ontbreekt.');
 await php(s,['-r',start+String.raw`
 $row=$db->query('SELECT username,email,password FROM ldf_users WHERE id=1')->fetch(PDO::FETCH_ASSOC);
 if(!$row || $row['username']!==$ld['username'] || $row['email']!==$ld['email'] ||
    !password_verify($ld['password'],$row['password']))exit(25);
 `],s,'Flarum');
 return 'admin/';
}

async function mediawiki(s:Setup){
 guard(s,['maintenance/run.php','index.php','vendor/autoload.php']);username(s);
 if(existsSync(file(s,'LocalSettings.php')))throw Error('MediaWiki is al geconfigureerd.');
 if(/^-/.test(s.title)||/^-/.test(s.username))throw Error('Begin de naam niet met een streepje.');
 const url=new URL(s.url);
 await cli(s,'maintenance/run.php',['install','--dbtype=mysql','--dbserver=127.0.0.1:'+s.port,'--dbname='+s.database,
  '--dbuser='+s.dbUser,'--dbpass='+s.dbPassword,'--installdbuser='+s.dbUser,'--installdbpass='+s.dbPassword,
  '--server='+url.origin,'--scriptpath='+url.pathname.replace(/\/$/,''),'--lang='+('locale' in s&&s.locale==='nl'?'nl':'en'),
  '--pass='+s.password,s.title,s.username],'MediaWiki');
 if(!read(s,'LocalSettings.php').includes(s.database))throw Error('MediaWiki-configuratie ontbreekt.');
 await php(s,['-r',start+String.raw`
 $admin=$db->query("SELECT u.user_id,u.user_name FROM user u JOIN user_groups g ON g.ug_user=u.user_id WHERE g.ug_group='sysop'")->fetch(PDO::FETCH_ASSOC);
 if(!$admin||strcasecmp(str_replace(' ','_',$admin['user_name']),$ld['username'])!==0)exit(24);
 $st=$db->prepare('UPDATE user SET user_email=? WHERE user_id=?');
 $st->execute([$ld['email'],$admin['user_id']]);
 `],s,'MediaWiki');
 if(!existsSync(file(s,'.gitignore')))create(s,'.gitignore',"/LocalSettings.php\n/images/*\n");
 return 'index.php?title=Special:UserLogin';
}

async function moodle(s:Setup){
 guard(s,['admin/cli/install.php','public/index.php']);
 if(!/^[a-z0-9._-]{1,60}$/.test(s.username))throw Error('Gebruik voor Moodle kleine letters en cijfers in de gebruikersnaam.');
 if(existsSync(file(s,'config.php')))throw Error('Moodle is al geconfigureerd.');
 // Keep writable files outside Moodle's public/ root. The hidden folder also
 // travels with project deletion, backups and offline relocation.
 const storage='.localdeck-moodledata',data=file(s,storage).replaceAll('\\','/');
 create(s,'.htaccess',publicOnly);
 create(s,storage+'/.htaccess',"Require all denied\n");
 // The UI obtains explicit GPL consent before allowing this request.
 await cli(s,'admin/cli/install.php',['--lang=en','--non-interactive','--agree-license','--wwwroot='+baseUrl(s),
  '--dataroot='+data,'--dbtype=mysqli','--dbhost=127.0.0.1','--dbport='+s.port,'--dbname='+s.database,
  '--dbuser='+s.dbUser,'--dbpass='+s.dbPassword,'--prefix=ldm_','--fullname='+s.title,'--shortname='+s.title.slice(0,40),
  '--adminuser='+s.username,'--adminpass='+s.password,'--adminemail='+s.email],'Moodle');
 const cfg=read(s,'config.php');
 if(!cfg.includes(s.database)||!cfg.includes("'"+data+"'"))throw Error('Controleer de Moodle-configuratie.');
 replace(s,'config.php',cfg.replace("'"+data+"'", "__DIR__ . '/"+storage+"'"));
 await php(s,['-r',start+String.raw`
 $admin=$db->query('SELECT username,email,password FROM ldm_user WHERE id=2')->fetch(PDO::FETCH_ASSOC);
 if(!$admin||$admin['username']!==$ld['username']||$admin['email']!==$ld['email'])exit(24);
 `],s,'Moodle');
 create(s,'.gitignore','/config.php\n/'+storage+'/\n');
 return 'login/index.php';
}


async function composer(s:Setup){
 const binary=plainPath(path.resolve(s.privateDirectory,'..','composer.phar'));
 if(!existsSync(binary)||!lstatSync(binary).isFile()||
   createHash('sha256').update(readFileSync(binary)).digest('hex')!=='dd158c0afd41d15fac89e1b4e47b5d42911fe316c3687cd5edac98319b25d028')
  throw Error('Herstel de meegeleverde LocalDeck Composer 2.11.2.');
 await php(s,[binary,'install','--no-dev','--no-plugins','--no-scripts','--no-ansi','--no-interaction',
  '--no-progress','--prefer-dist','--quiet'],{},'Composer',true);
 if(!existsSync(file(s,'vendor/autoload.php')))throw Error('Composer is niet volledig geïnstalleerd.');
}

async function laravel(s:Setup){
 guard(s,['composer.json','artisan','public/index.php','.env.example']);
 if(existsSync(file(s,'.env'))||existsSync(file(s,'vendor')))throw Error('Laravel is al geconfigureerd.');
 create(s,'.htaccess',publicOnly);
 await composer(s);
 // Framework migrations are executed separately, after the verified skeleton has
 // been installed with scripts and plugins disabled.
 const env:Record<string,string>={APP_NAME:JSON.stringify(s.title).replaceAll('$','\\$&'),APP_ENV:'local',APP_DEBUG:'false',
  APP_KEY:'base64:'+randomBytes(32).toString('base64'),APP_URL:baseUrl(s),
  DB_CONNECTION:'mysql',DB_HOST:'127.0.0.1',DB_PORT:String(s.port),DB_DATABASE:s.database,
  DB_USERNAME:s.dbUser,DB_PASSWORD:JSON.stringify(s.dbPassword).replaceAll('$','\\$&'),MAIL_MAILER:'log'};
 let source=read(s,'.env.example');
 for(const [key,value] of Object.entries(env)){
  const pattern=new RegExp('^(?:# )?'+key+'=.*$','m');
  source=pattern.test(source)?source.replace(pattern,()=>key+'='+value):source+'\n'+key+'='+value;
 }
 create(s,'.env',source+'\n');
 await cli(s,'artisan',['migrate','--force','--no-interaction'],'Laravel');
 await php(s,['-r',start+'if(!$db->query("SELECT COUNT(*) FROM migrations")->fetchColumn())exit(25);'],s,'Laravel');
}

const kernel=String.raw`<?php
namespace App;
use Symfony\Bundle\FrameworkBundle\Kernel\MicroKernelTrait;
use Symfony\Component\HttpKernel\Kernel as BaseKernel;
final class Kernel extends BaseKernel { use MicroKernelTrait; }
`;
const http=String.raw`<?php
use Symfony\Component\HttpFoundation\Request;
require dirname(__DIR__).'/config/bootstrap.php';
$kernel = new App\Kernel($_SERVER['APP_ENV'], false);
$request = Request::createFromGlobals();
$response = $kernel->handle($request);
$response->send();
$kernel->terminate($request, $response);
`;
const home=String.raw`<?php
namespace App\Controller;
use Symfony\Component\HttpFoundation\Response;
final class HomeController
{
    public function __invoke(): Response
    {
        $site = htmlspecialchars($_SERVER['APP_NAME'] ?? 'LocalDeck', ENT_QUOTES, 'UTF-8');
        return new Response('<!doctype html><meta charset="utf-8"><title>'.$site.'</title><style>body{display:grid;place-items:center;height:100dvh;background:#101420;color:white;font:18px system-ui;margin:0}small{color:#baa8ff}</style><main><small>LocalDeck · Symfony</small><h1>'.$site.'</h1><code>src/Controller/HomeController.php</code></main>');
    }
}
`;
async function symfony(s:Setup){
 guard(s,['composer.json']);
 if(existsSync(file(s,'vendor'))||existsSync(file(s,'.env')))throw Error('Symfony is al geconfigureerd.');
 create(s,'.htaccess',publicOnly);
 // The official skeleton normally delegates project generation to Flex.
 // Generate the small application explicitly instead of running remote recipes.
 const def=JSON.parse(read(s,'composer.json'));
 // The .99 tag identifies the skeleton; Composer resolves the latest stable
 // framework patch on its matching major.minor line.
 const line=def.extra?.symfony?.require;
 if(def.name!=='symfony/skeleton'||(line!=='7.4.*'&&line!=='8.2.*'))throw Error('Onverwacht Symfony-pakket.');
 delete def.require['symfony/flex'];
 for(const key of Object.keys(def['flex-require']))if(key!=='symfony/runtime')def.require[key]=line;
 def.require['doctrine/dbal']='^4.3';
 delete def['flex-require'];delete def.scripts;delete def.config['allow-plugins'];
 replace(s,'composer.json',JSON.stringify(def,null,4)+'\n');
 create(s,'src/Kernel.php',kernel);
 create(s,'src/Controller/HomeController.php',home);
 create(s,'bin/console',String.raw`#!/usr/bin/env php
<?php
require dirname(__DIR__).'/config/bootstrap.php';
$kernel = new App\Kernel($_SERVER['APP_ENV'], false);
exit((new Symfony\Bundle\FrameworkBundle\Console\Application($kernel))->run());
`);
 create(s,'config/bootstrap.php',String.raw`<?php
require dirname(__DIR__).'/vendor/autoload.php';
(new Symfony\Component\Dotenv\Dotenv())->bootEnv(dirname(__DIR__).'/.env');
`);
 create(s,'config/bundles.php',String.raw`<?php
return [Symfony\Bundle\FrameworkBundle\FrameworkBundle::class => ['all'=>true]];
`);
 create(s,'config/packages/framework.yaml',"framework:\n    secret: '%env(APP_SECRET)%'\n    router:\n        utf8: true\n");
 create(s,'config/routes.yaml',"homepage:\n    path: /\n    controller: App\\Controller\\HomeController\n");
 create(s,'config/services.yaml',"services:\n    App\\Controller\\HomeController:\n        public: true\n");
 create(s,'public/index.php',http);
 create(s,'public/.htaccess',"Options -Indexes\nRewriteEngine On\nRewriteCond %{REQUEST_FILENAME} !-f\nRewriteCond %{REQUEST_FILENAME} !-d\nRewriteRule ^ index.php [L]\n");
 create(s,'.gitignore',"/.env.local\n/vendor/\n/var/\n");
 create(s,'.env',"APP_ENV=dev\nAPP_DEBUG=0\nAPP_NAME=LocalDeck\n");
 await composer(s);
 const dsn='mysql://'+s.dbUser+':'+encodeURIComponent(s.dbPassword)+'@127.0.0.1:'+s.port+'/'+s.database+'?charset=utf8mb4';
 create(s,'.env.local','APP_SECRET='+randomBytes(32).toString('hex')+'\nAPP_NAME='+JSON.stringify(s.title).replaceAll('$','\\$&')+'\nDATABASE_URL='+dsn+'\n');
 await php(s,['-r',String.raw`
 require 'config/bootstrap.php';
 $url=(new Doctrine\DBAL\Tools\DsnParser(['mysql'=>'pdo_mysql']))->parse($_SERVER['DATABASE_URL']);
 $connection=Doctrine\DBAL\DriverManager::getConnection($url);
 if($connection->fetchOne('SELECT DATABASE()')!==$url['dbname'])exit(25);
 $kernel=new App\Kernel('test',false);
 $response=$kernel->handle(Symfony\Component\HttpFoundation\Request::create('/'));
 if ($response->getStatusCode()!==200)exit(26);
 `],{},'Symfony');
}
