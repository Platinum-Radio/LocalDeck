import type {Setup} from './application-setup.js';
import {installPhp} from './application-dphp.js';
import {existsSync,lstatSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {plainPath} from './removal-safety.js';

// Drupal's non-interactive installer, using the same schema as core's InstallCommand.
const bootstrap=String.raw`
if (PHP_VERSION_ID < ($ld['webLayout'] ? 80500 : 80300) || !extension_loaded('gd') || !extension_loaded('mbstring')) exit(23);
define('MAINTENANCE_MODE','install');
$ldProbe=$db;
$class_loader=require 'autoload.php';
if (!copy('sites/default/default.settings.php','sites/default/settings.php')) exit(20);
// Drupal writes a deny-all .htaccess into its temporary directory at setup.
// Keep that directory project-local, outside web/, even after a move.
if ($ld['webLayout']) {
 if (!mkdir('../.localdeck-tmp',0700) || file_put_contents('sites/default/settings.php',
   "\n\$settings['file_temp_path'] = dirname(__DIR__, 3) . '/.localdeck-tmp';\n",FILE_APPEND)===false) exit(20);
}
require_once 'core/includes/install.core.inc';
$driver='Drupal\\mysql\\Driver\\Database\\mysql';
$database=['database'=>$ld['database'],'username'=>$ld['dbUser'],'password'=>$ld['dbPassword'],
 'host'=>'127.0.0.1','port'=>(string)$ld['port'],'prefix'=>''];
$parameters=[
 'interactive'=>false,'site_path'=>'sites/default',
 'parameters'=>['profile'=>'standard','langcode'=>'en'],
 'forms'=>[
   'install_settings_form'=>['driver'=>$driver,$driver=>$database],
   'install_configure_form'=>['site_name'=>$ld['title'],'site_mail'=>$ld['email'],
    'account'=>['name'=>$ld['username'],'mail'=>$ld['email'],'pass'=>['pass1'=>$ld['password'],'pass2'=>$ld['password']]],
    'enable_update_status_module'=>null,'enable_update_status_emails'=>null],
 ],
];
install_drupal($class_loader,$parameters);
// The standard profile otherwise defaults to /admin/welcome, which is 403
// for the first visitor because CLI installation doesn't create a web session.
$site=Drupal::configFactory()->getEditable('system.site');
if($site->get('page.front')==='/admin/welcome')$site->set('page.front','/user/login')->save();
$admin=$ldProbe->query('SELECT name,mail,pass,status FROM users_field_data WHERE uid=1')->fetch(PDO::FETCH_ASSOC);
if(!$admin || !$admin['status'] || $admin['name']!==$ld['username'] || $admin['mail']!==$ld['email'] ||
 !Drupal::service('password')->check($ld['password'],$admin['pass'])) exit(24);
`;

// Drupal 12 keeps Composer dependencies outside its web/ document root.
// LocalDeck also supports nested installs, so route both mounts here.
const webOnly=String.raw`Options -Indexes
<IfModule !mod_rewrite.c>
 Require all denied
</IfModule>
<IfModule mod_rewrite.c>
 RewriteEngine On
 RewriteRule ^(?:vendor|recipes|composer\.(?:json|lock))(?:/|$) - [F,NC]
 RewriteRule ^$ web/index.php [L]
 RewriteRule ^(?!web(?:/|$))(.*)$ web/$1 [L]
</IfModule>
`;

export async function setupDrupal(input:Setup):Promise<void>{
 const webLayout=existsSync(plainPath(path.resolve(input.directory,'web','index.php')));
 const directory=webLayout?path.join(input.directory,'web'):input.directory;
 const destination=webLayout?path.join(input.destination,'web'):input.destination;
 // Drupal refuses a Windows install if generated Twig paths could exceed MAX_PATH.
 if([directory,destination].some(dir=>Buffer.byteLength(path.resolve(dir,'sites/default/files'))>120))
  throw Error('Drupal vereist een korter mappad. Kies een korte projectmap en submap dicht bij de hoofdmap van de schijf.');
 const config=plainPath(path.join(directory,'sites','default','settings.php'));
 if(existsSync(config))throw Error('Drupal is al ingesteld.');
 if(webLayout){
  // Apache internally rewrites /site/... to /site/web/... . Keep the actual
  // entry point for Composer, but expose the requested mount to HttpFoundation.
  const index=plainPath(path.join(directory,'index.php'));
  const stat=lstatSync(index);
  if(!stat.isFile()||stat.nlink!==1||stat.size>8192)throw Error('Ongeldig Drupal-startbestand.');
  const php=readFileSync(index,'utf8'),hook="require_once 'autoload_runtime.php';";
  if(php.split(hook).length!==2)throw Error('Onverwacht Drupal-startbestand.');
  // Symfony Runtime loads the front controller twice. Strip the internal
  // segment only once, including when the user's application is named "web".
  const mount=String.raw`if (!defined('LOCALDECK_DRUPAL_MOUNT')) {
  define('LOCALDECK_DRUPAL_MOUNT', TRUE);
  foreach (['SCRIPT_NAME','PHP_SELF'] as $name) {
    if (isset($_SERVER[$name])) $_SERVER[$name] = preg_replace('~/web/index\.php$~D', '/index.php', $_SERVER[$name]);
  }
}
`;
  writeFileSync(path.join(input.directory,'.htaccess'),webOnly,{flag:'wx'});
  writeFileSync(index,php.replace(hook,()=>mount+hook));
 }
 const parameters={...input,directory,destination,webLayout};
 await installPhp('Drupal',parameters,['autoload.php','core/includes/install.core.inc','sites/default/default.settings.php'],bootstrap);
 if(!readFileSync(config,'utf8').includes(input.database))throw Error('De Drupal-configuratie ontbreekt.');
 const sites=webLayout?'/web/sites/default/':'/sites/default/';
 writeFileSync(path.join(input.directory,'.gitignore'),sites+'settings.php\n'+sites+'files/\n'+(webLayout?'/.localdeck-tmp/\n':''),{flag:'wx'});
}
