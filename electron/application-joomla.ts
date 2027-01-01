import type {Setup} from './application-setup.js';
import {execFile} from 'node:child_process';
import {lstatSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {plainPath} from './removal-safety.js';
import path from 'node:path';

// Feed Joomla's own non-interactive installer an in-memory argv. Neither
// database nor administrator passwords go into the OS process command line.
const load=String.raw`
$ld=json_decode(stream_get_contents(STDIN),true,16,JSON_THROW_ON_ERROR);
$db=new PDO('mysql:host=127.0.0.1;port='.$ld['port'].';dbname='.$ld['database'].';charset=utf8mb4',$ld['dbUser'],$ld['dbPassword']);
chdir($ld['directory']);
`;
const install=load+String.raw`
if(PHP_VERSION_ID<80300||!extension_loaded('mysqli')||!extension_loaded('mbstring'))exit(31);
if($db->query('SHOW TABLES')->fetchColumn()!==false)exit(32);
$db=null;
$argv=['installation/joomla.php','install','--no-interaction','--no-ansi',
 '--site-name='.$ld['title'],'--admin-user='.$ld['username'],'--admin-username='.$ld['username'],
 '--admin-password='.$ld['password'],'--admin-email='.$ld['email'],'--db-type=mysqli',
 '--db-host=127.0.0.1:'.$ld['port'],'--db-user='.$ld['dbUser'],'--db-pass='.$ld['dbPassword'],
 '--db-name='.$ld['database'],'--db-prefix=ldj_','--db-encryption=0'];
$argc=count($argv);
$_SERVER['argv']=$argv;
$_SERVER['argc']=$argc;
$_SERVER['SCRIPT_FILENAME']=realpath('installation/joomla.php');
$_SERVER['PHP_SELF']='/installation/joomla.php';
require 'installation/joomla.php';
`;
const verify=load+String.raw`
require 'configuration.php';
$c=new JConfig();
$row=$db->query('SELECT u.username,u.email,u.password FROM ldj_users u JOIN ldj_user_usergroup_map m ON m.user_id=u.id WHERE m.group_id=8 AND u.block=0 LIMIT 1')->fetch(PDO::FETCH_ASSOC);
if(!$row||$row['username']!==$ld['username']||strcasecmp($row['email'],$ld['email'])!==0||!password_verify($ld['password'],$row['password']))exit(33);
if($c->db!==$ld['database']||$c->user!==$ld['dbUser']||$c->password!==$ld['dbPassword']||$c->host!=='127.0.0.1:'.$ld['port'])exit(34);
echo 'LOCALDECK_JOOMLA_READY';
`;

function run(input:Setup,program:string){
 return new Promise<void>((resolve,reject)=>{
  const child=execFile(input.php,['-d','memory_limit=512M','-d','auto_prepend_file=','-d','auto_append_file=',
   '-d','disable_functions=mail','-d','allow_url_fopen=0','-d','display_errors=0','-d','log_errors=0',
   '-r',program],{windowsHide:true,cwd:path.dirname(input.php),timeout:120000,maxBuffer:65536,encoding:'utf8'},(error,stdout)=>{
    if(!error&&(program===install?stdout.includes('Joomla has been installed'):stdout==='LOCALDECK_JOOMLA_READY'))return resolve();
    const messages:Record<number,string>={
     31:'Joomla vereist PHP 8.3 of hoger met mysqli en mbstring.',
     32:'Joomla vereist een lege database.',
     33:'Joomla kon de beheerdersgegevens niet bevestigen.',
     34:'Joomla kon de databasekoppeling niet bevestigen.'
    };
    const reason=typeof error?.code==='number'?messages[error.code]:undefined;
    reject(Error(reason||'Joomla kon niet worden geïnstalleerd. Controleer PHP en de beheerdersgegevens.'));
  });
  child.stdin!.on('error',()=>{});
  child.stdin!.end(JSON.stringify(input));
 });
}
export async function setupJoomla(input:Setup):Promise<void>{
 const root=plainPath(input.directory),config=plainPath(path.join(root,'configuration.php'));
 if(!/^[a-z0-9._@-]{2,60}$/i.test(input.username)||input.password.length<12||Buffer.byteLength(input.password)>72||input.password.includes('\0'))
  throw Error('Kies voor Joomla een gebruikersnaam van 2–60 tekens en wachtwoord van minimaal 12 tekens en maximaal 72 bytes.');
 if(!/^[a-z0-9_]+$/i.test(input.database)||input.dbUser.toLowerCase()==='root'||!Number.isInteger(input.port)||
    existsSync(config)||!lstatSync(plainPath(path.join(root,'installation','joomla.php')),{throwIfNoEntry:false})?.isFile())
   throw Error('Joomla vereist een schoon installatiepakket en een eigen databasegebruiker.');
 await run(input,install);
 if(!lstatSync(config,{throwIfNoEntry:false})?.isFile()||existsSync(plainPath(path.join(root,'installation'))))
  throw Error('Joomla heeft de installatie niet afgerond.');
 // Joomla records absolute paths in configuration.php. Resolve relative to the
 // final directory even if the LocalDeck project is subsequently relocated.
 const before=readFileSync(config,'utf8');
 const next=before.replace(/^([ \t]*public\s+\$(log_path|tmp_path)\s*=\s*)[^\r\n]*;[ \t]*$/gm,
  (_,prefix,field)=>prefix+"__DIR__ . '/"+(field==='log_path'?'administrator/logs':'tmp')+"';");
 if(!next.includes("__DIR__ . '/administrator/logs'")||!next.includes("__DIR__ . '/tmp'"))throw Error('Controleer de Joomla-mappen.');
 writeFileSync(config,next,'utf8');
 await run(input,verify);
 writeFileSync(plainPath(path.join(root,'.gitignore')),'/configuration.php\n/administrator/logs/\n/tmp/\n',{flag:'wx'});
}
