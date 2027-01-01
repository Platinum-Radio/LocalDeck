import type {Setup} from './application-setup.js';
import {installPhp} from './application-dphp.js';
import {releases} from './application-archives.js';
import {existsSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {plainPath,treeIdentity} from './removal-safety.js';

// Use the distribution's CLI input adapter directly: no installer YAML containing
// administrator credentials ever enters the web tree or a temporary file.
const bootstrap=(version:string)=>String.raw`
if (PHP_VERSION_ID<80200 || !extension_loaded('mysqli') || !extension_loaded('mbstring')) exit(23);
$ldProbe=$db;
define('IN_PHPBB',true);
define('IN_INSTALL',true);
define('PHPBB_ENVIRONMENT','production');
define('PHPBB_VERSION','${version}');
$phpbb_root_path=$ldRoot.'/';
$phpEx='php';
require 'install/startup.php';
$phpbb_installer_container->get('request')->enable_super_globals();
$config=$phpbb_installer_container->get('config');
$language=$phpbb_installer_container->get('language');
$language->add_lang(['common','acp/common','acp/board','install','posting','cli']);
$factory=$phpbb_installer_container->get('installer.helper.iohandler_factory');
$factory->set_environment('cli');
$io=$factory->get();
$stdout=new Symfony\Component\Console\Output\NullOutput();
$io->set_style(new Symfony\Component\Console\Style\SymfonyStyle(new Symfony\Component\Console\Input\ArrayInput([]),$stdout),$stdout);
// phpBB's web login uses request/type_cast_helper while the CLI bypasses it.
$cast=new phpbb\request\type_cast_helper();
$cast->set_var($ldPassword,$ld['password'],'string',true);
$cast->set_var($ldTitle,$ld['title'],'string',true);
if (utf8_strlen($ldPassword)>30) exit(25);
$settings=[
 'admin_name'=>$ld['username'],'admin_pass1'=>$ldPassword,'admin_pass2'=>$ldPassword,'board_email'=>$ld['email'],
 'default_lang'=>'en','board_name'=>$ldTitle,'board_description'=>'',
 'dbms'=>'mysqli','dbhost'=>'127.0.0.1','dbport'=>(string)$ld['port'],'dbuser'=>$ld['dbUser'],'dbpasswd'=>$ld['dbPassword'],
 'dbname'=>$ld['database'],'table_prefix'=>'phpbb_','email_enable'=>false,'smtp_delivery'=>false,
 'cookie_secure'=>$ldSecure,'server_protocol'=>$ldUrl['scheme'].'://','server_name'=>$ldUrl['host'],
 'force_server_vars'=>false,'server_port'=>$ldPort,'script_path'=>$ldPath?:'/','install-extensions'=>[],
];
foreach(['admin','board','database','email','server'] as $form)$settings['submit_'.$form]='submit';
foreach($settings as $key=>$value)$io->set_input($key,$value);
$installer=$phpbb_installer_container->get('installer.installer.install');
$installer->set_iohandler($io);
$installer->run();
$admin=$ldProbe->query('SELECT username,user_email,user_password FROM phpbb_users WHERE user_type=3 AND user_id=2')->fetch(PDO::FETCH_ASSOC);
if(!$admin || $admin['username']!==$ld['username'] || $admin['user_email']!==$ld['email'] ||
 !password_verify($ldPassword,$admin['user_password']) || is_file('cache/install_lock')) exit(24);
`;

export async function setupPhpBB(input:Setup):Promise<void>{
 if(input.username.length<3||input.username.length>20||input.password.length>30||input.password.length<12)
  throw Error('phpBB vereist 3–20 tekens voor de gebruikersnaam en 12–30 tekens voor het wachtwoord.');
 const dir=plainPath(input.directory),config=plainPath(path.join(dir,'config.php'));
 if(existsSync(config)&&readFileSync(config,'utf8').trim())throw Error('phpBB is al ingesteld.');
 // Check the installed distribution, not just its advertised archive name,
 // before declaring PHPBB_VERSION for the CLI installer.
 const constants=readFileSync(plainPath(path.join(dir,'includes','constants.php')),'utf8');
 const version=/^@?define\('PHPBB_VERSION',\s*'(3\.3\.\d{1,4})'\);/m.exec(constants)?.[1];
 if(!version||version!==releases.phpbb.version)throw Error('De phpBB-versie komt niet overeen met het gecontroleerde pakket.');
 await installPhp('phpBB',input,['install/startup.php','index.php','phpbb/class_loader.php','includes/constants.php'],bootstrap(version));
 if(!readFileSync(config,'utf8').includes('PHPBB_INSTALLED'))throw Error('De phpBB-configuratie ontbreekt.');
 for(const rel of ['install','cache/installer','cache/production']){
  const target=plainPath(path.join(dir,rel));
  if(existsSync(target)){treeIdentity(target);rmSync(target,{recursive:true,maxRetries:3})}
 }
 writeFileSync(path.join(dir,'.gitignore'),'/config.php\n/cache/\n',{flag:'wx'});
}
