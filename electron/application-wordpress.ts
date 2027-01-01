import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync, lstatSync, readFileSync, unlinkSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {plainPath, treeIdentity} from './removal-safety.js';

export interface WordPressSetup {
  locale?:'nl'|'en';
  php:string; directory:string; url:string; title:string;
  username:string; password:string; email:string;
  database:string; dbUser:string; dbPassword:string; port:number;
}

function localAddress(raw:string) {
  let url:URL;
  try {url=new URL(raw)} catch {throw Error('Ongeldig lokaal WordPress-adres.')}
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash ||
      !/^(?:127\.0\.0\.1|localhost|(?:[a-z0-9][a-z0-9-]{0,62}\.)+(?:local|test|localhost))$/.test(url.hostname) ||
      !/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]*$/i.test(url.pathname) ||
      /[\x00-\x20\\?#@]|\/\.{1,2}(?:\/|$)/.test(raw)) {
    throw Error('Gebruik het lokale projectadres en eventueel een submap.');
  }
  return url.href.replace(/\/$/,'');
}

const clean=(value:string,min:number,max:number)=>typeof value==='string' && value.length>=min &&
  value.length<=max && value.trim()===value && !/[\u0000-\u001f\u007f]/.test(value);

export function validateWordPressSettings(settings:Pick<WordPressSetup,'title'|'username'|'password'|'email'>) {
  const {title,username,password,email}=settings;
  if (!clean(title,1,120) || /[<>]/.test(title)) throw Error('Kies een sitenaam van 1–120 tekens zonder < of >.');
  if (!clean(username,1,60) || !/^[a-z0-9_.@-]+$/i.test(username)) throw Error('Kies een gebruikersnaam van 1–60 letters, cijfers of . _ @ -.');
  if (!clean(password,12,256)) throw Error('Kies een wachtwoord van 12–256 tekens zonder spaties aan het begin of einde.');
  if (!clean(email,5,100) || !/^[a-z0-9_+.'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)) throw Error('Vul een geldig e-mailadres in.');
}

export function configuration(input:WordPressSetup,url:string) {
  const literal=(value:string)=>"'"+value.replaceAll('\\','\\\\').replaceAll("'","\\'")+"'";
  const settings:Record<string,string>={
    DB_NAME:input.database,DB_USER:input.dbUser,DB_PASSWORD:input.dbPassword,
    DB_HOST:'127.0.0.1:'+input.port,DB_CHARSET:'utf8mb4',DB_COLLATE:'',
    WP_HOME:url,WP_SITEURL:url,WP_ENVIRONMENT_TYPE:'local',
  };
  for (const suffix of ['KEY','SALT']) {
    for (const key of ['AUTH','SECURE_AUTH','LOGGED_IN','NONCE']) {
      settings[key+'_'+suffix]=randomBytes(48).toString('base64');
    }
  }
  return [
    '<?php',
    ...Object.entries(settings).map(([k,v])=>"define('"+k+"', "+literal(v)+");"),
    "$table_prefix = 'wp_';",
    "define('WP_DEBUG', false);",
    "if (!defined('ABSPATH')) define('ABSPATH', __DIR__ . '/');",
    "require_once ABSPATH . 'wp-settings.php';",
    ''
  ].join('\n');
}

// Only static code is sent as a PHP argument. The private payload arrives on stdin;
// no request to a web installer, temporary PHP script or mail is needed.
const bootstrap=String.raw`
ob_start();
if (PHP_VERSION_ID < 80200 || !extension_loaded('mysqli') || !extension_loaded('mbstring') || !extension_loaded('hash')) exit(20);
$ld = json_decode(stream_get_contents(STDIN), true, 16, JSON_THROW_ON_ERROR);
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
try {
    $ldDb = new mysqli('127.0.0.1', $ld['dbUser'], $ld['dbPassword'], $ld['database'], $ld['port']);
    if ($ldDb->query('SHOW FULL TABLES')->num_rows !== 0) exit(21);
    $ldDb->close();
} catch (Throwable $e) { exit(22); }
unset($ld['dbPassword'], $ldDb);

define('WP_INSTALLING', true);
define('DISABLE_WP_CRON', true);
define('AUTOMATIC_UPDATER_DISABLED', true);
define('WP_HTTP_BLOCK_EXTERNAL', true);
define('WP_DISABLE_FATAL_ERROR_HANDLER', true);

$ldUrl = parse_url($ld['url']);
$ldSecure = $ldUrl['scheme'] === 'https';
$ldPath = ($ldUrl['path'] ?? '') . '/wp-admin/install.php';
$_SERVER['HTTPS'] = $ldSecure ? 'on' : 'off';
$_SERVER['SERVER_NAME'] = $ldUrl['host'];
$_SERVER['HTTP_HOST'] = $ldUrl['host'] . (isset($ldUrl['port']) ? ':' . $ldUrl['port'] : '');
$_SERVER['SERVER_PORT'] = (string) ($ldUrl['port'] ?? ($ldSecure ? 443 : 80));
$_SERVER['REQUEST_METHOD'] = 'GET';
$_SERVER['REQUEST_URI'] = $_SERVER['SCRIPT_NAME'] = $_SERVER['PHP_SELF'] = $ldPath;
$_SERVER['SCRIPT_FILENAME'] = $ld['directory'] . '/wp-admin/install.php';
$_SERVER['REMOTE_ADDR'] = '127.0.0.1';
require $ld['directory'] . '/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/upgrade.php';

add_filter('pre_http_request', static fn() => new WP_Error('local_install'), PHP_INT_MAX);
add_filter('pre_wp_mail', '__return_false', PHP_INT_MAX);
add_filter('flush_rewrite_rules_hard', '__return_false', PHP_INT_MAX);
if (!is_email($ld['email']) || !validate_username($ld['username']) || sanitize_user($ld['username'], true) !== $ld['username']) exit(23);
if (is_blog_installed()) exit(21);
$ldInstall = wp_install($ld['title'], $ld['username'], $ld['email'], false, '', $ld['password'],($ld['locale']??'en')==='nl'?'nl_NL':'en_US');
wp_installing(false);
wp_cache_flush();
$ldUser = get_user_by('login', $ld['username']);
if (!$ldUser || $ldUser->ID !== (int)$ldInstall['user_id'] ||
    $ldUser->user_email !== $ld['email'] || !user_can($ldUser, 'manage_options') ||
    !wp_check_password($ld['password'], $ldUser->user_pass, $ldUser->ID) ||
    get_option('home') !== $ld['url'] || get_option('siteurl') !== $ld['url'] ||
    !wp_get_theme()->exists() || !is_blog_installed()) exit(24);
ob_end_clean();
fwrite(STDOUT, "LOCALDECK_WORDPRESS_READY");
`;

function install(php:string,payload:string) {
  const messages:Record<number,string>={
    20:'WordPress heeft PHP 8.2 of hoger met mysqli, mbstring en hash nodig.',
    21:'WordPress wordt uitsluitend in een lege database geïnstalleerd.',
    22:'WordPress kan de nieuwe MySQL-database niet bereiken.',
    23:'Controleer de WordPress-gebruikersnaam en het e-mailadres.',
    24:'WordPress kon het adres, thema of beheeraccount na installatie niet bevestigen.'
  };
  return new Promise<void>((resolve,reject)=>{
    const args=[
      '-d','auto_prepend_file=', '-d','auto_append_file=', '-d','display_errors=0', '-d','log_errors=0',
      '-d','allow_url_fopen=0', '-d','memory_limit=256M','-d','disable_functions=mail',
      '-r', bootstrap
    ];
    const child=execFile(php,args,{
      cwd:path.dirname(php),windowsHide:true,encoding:'utf8',timeout:90000,maxBuffer:16384
    },(error,stdout)=>{
      if (!error && stdout==='LOCALDECK_WORDPRESS_READY') return resolve();
      const reason=typeof error?.code==='number' ? messages[error.code] : undefined;
      reject(Error(reason||'De lokale WordPress-installatie is mislukt. Controleer PHP en het installatiepakket.'));
    });
    child.stdin!.on('error',()=>{ /* Closing early is handled by the process callback. */ });
    child.stdin!.end(payload,'utf8');
  });
}

// The caller owns an unpublished staging directory from a verified clean package,
// a fresh schema and its dedicated login. The caller also owns rollback of the schema.
export async function setupWordPress(input:WordPressSetup):Promise<void> {
  validateWordPressSettings(input);
  const url=localAddress(input.url);
  if (!clean(input.database,1,64) || !/^[a-z0-9_-]+$/i.test(input.database) ||
      /^(sys|mysql|information_schema|performance_schema)$/i.test(input.database) ||
      !clean(input.dbUser,1,32) || !/^[a-z0-9_-]+$/i.test(input.dbUser) || /^root$/i.test(input.dbUser) ||
      !clean(input.dbPassword,12,256) || !Number.isInteger(input.port) || input.port<1 || input.port>65535) {
    throw Error('Gebruik een aparte lokale WordPress-database met eigen inloggegevens.');
  }
  const directory=plainPath(input.directory),php=plainPath(input.php);
  if (!/^php(?:\.exe)?$/i.test(path.basename(php)) || !lstatSync(php,{throwIfNoEntry:false})?.isFile()) {
    throw Error('De gekozen PHP-versie is niet beschikbaar.');
  }
  treeIdentity(directory);
  const config=plainPath(path.join(directory,'wp-config.php'));
  if (['wp-config.php','.maintenance','wp-content/mu-plugins','wp-content/db.php','wp-content/object-cache.php','wp-content/install.php']
       .some(file=>existsSync(path.join(directory,file)))) throw Error('WordPress vereist een schoon installatiepakket.');
  for (const file of ['wp-load.php','wp-settings.php','wp-admin/includes/upgrade.php','wp-includes/version.php']) {
    const stat=lstatSync(path.join(directory,file),{throwIfNoEntry:false});
    if (!stat?.isFile() || stat.nlink!==1) throw Error('Het WordPress-pakket is onvolledig.');
  }
  const source=configuration(input,url);
  writeFileSync(config,source,{encoding:'utf8',flag:'wx',mode:0o600});
  try {
    const {title,username,password,email,database,dbUser,dbPassword,port}=input;
    await install(php,JSON.stringify({directory,url,title,username,password,email,database,dbUser,dbPassword,port,locale:input.locale}));
    writeFileSync(plainPath(path.join(directory,'.gitignore')),
      '/wp-config.php\n/wp-content/debug.log\n/.maintenance\n',{encoding:'utf8',flag:'wx'});
  } catch (error) {
    // Never remove a pre-existing, linked, or subsequently edited config file.
    try {
      if (lstatSync(plainPath(config)).nlink===1 && readFileSync(config,'utf8')===source) unlinkSync(config);
    } catch { /* The owning transaction also removes its private staging directory. */ }
    throw error;
  }
}
