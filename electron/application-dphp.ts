import {execFile} from 'node:child_process';
import {lstatSync} from 'node:fs';
import path from 'node:path';
import type {Setup} from './application-setup.js';
import {plainPath} from './removal-safety.js';

// Only called with a verified distribution in a private, not yet published directory.
// Avoid environment variables, command line secrets, temporary answers or installer logs.
const begin=String.raw`
ob_start();
$ld=json_decode(stream_get_contents(STDIN),true,16,JSON_THROW_ON_ERROR);
$ldUrl=parse_url($ld['url']);
$ldSecure=$ldUrl['scheme']==='https';
$ldPort=$ldUrl['port']??($ldSecure?443:80);
$ldHost=$ldUrl['host'].(isset($ldUrl['port'])?':'.$ldUrl['port']:'');
$ldPath=rtrim($ldUrl['path']??'', '/');
$ldRoot=str_replace('\\','/',$ld['directory']);
if (!chdir($ldRoot)) exit(20);
$_SERVER['HTTP_HOST']=$ldHost;
$_SERVER['SERVER_NAME']=$ldUrl['host'];
$_SERVER['SERVER_PORT']=(string)$ldPort;
$_SERVER['REMOTE_ADDR']=$_SERVER['SERVER_ADDR']='127.0.0.1';
$_SERVER['REQUEST_METHOD']='GET';
$_SERVER['SERVER_PROTOCOL']='HTTP/1.1';
$_SERVER['REQUEST_SCHEME']=$ldUrl['scheme'];
if ($ldSecure) $_SERVER['HTTPS']='on';
$_SERVER['DOCUMENT_ROOT']=$ldRoot;
$_SERVER['REQUEST_URI']=$_SERVER['PHP_SELF']=$_SERVER['SCRIPT_NAME']=$ldPath.'/index.php';
$_SERVER['SCRIPT_FILENAME']=$ldRoot.'/index.php';
try {
 $db=new PDO('mysql:host=127.0.0.1;port='.$ld['port'].';dbname='.$ld['database'].';charset=utf8mb4',$ld['dbUser'],$ld['dbPassword']);
 if($db->query('SHOW FULL TABLES')->fetchColumn()!==false) exit(21);
} catch(Throwable $e){exit(22);}
`;
const end=String.raw`
while(ob_get_level()>0){if(!@ob_end_clean())break;}
fwrite(STDOUT,"LOCALDECK_READY\n");
`;

export function installPhp(app:'Drupal'|'phpBB',input:Setup,required:string[],script:string){
 const url=new URL(input.url);
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||
    !/^(?:127\.0\.0\.1|localhost|(?:[a-z0-9][a-z0-9-]{0,62}\.)+(?:local|test|localhost))$/.test(url.hostname)||
    !/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]*$/i.test(url.pathname)||/[\x00-\x20\\?#@]|\/\.{1,2}(?:\/|$)/.test(input.url))
    throw Error('Gebruik het lokale projectadres en eventueel een submap.');
 if(!/^[a-z0-9_-]{1,64}$/i.test(input.database)||/^(mysql|sys|information_schema|performance_schema)$/i.test(input.database)||
    !/^[a-z0-9_-]{1,32}$/i.test(input.dbUser)||/^root$/i.test(input.dbUser)||input.dbPassword.length<12||
    !Number.isInteger(input.port)||input.port<1||input.port>65535)throw Error('Gebruik een aparte lokale database voor '+app+'.');
 const php=plainPath(input.php),directory=plainPath(input.directory);
 for(const file of required){
  const st=lstatSync(plainPath(path.join(directory,file)),{throwIfNoEntry:false});
  if(!st?.isFile()||st.nlink!==1)throw Error('Het '+app+'-pakket is onvolledig.');
 }
 const args=['-d','auto_prepend_file=','-d','auto_append_file=','-d','display_errors=0','-d','log_errors=0',
  '-d','allow_url_fopen=0','-d','memory_limit=512M','-d','disable_functions=mail','-r',begin+script+end];
 return new Promise<void>((resolve,reject)=>{
  const child=execFile(php,args,{cwd:path.dirname(php),windowsHide:true,encoding:'utf8',timeout:240000,maxBuffer:2**20},(err,out)=>{
   if(!err&&out.trim()==='LOCALDECK_READY')return resolve();
   const errors:Record<number,string>={
    20:'De tijdelijke installatiemap ontbreekt.',
    21:app+' wordt uitsluitend in een lege database geïnstalleerd.',
    22:app+' kan de lokale MySQL-database niet bereiken.',
    23:'Controleer de PHP-versie en uitbreidingen voor '+app+'.',
    24:app+' kon het beheeraccount niet bevestigen.',
    25:'Kies een korter phpBB-wachtwoord: tekens zoals & en dubbele aanhalingstekens tellen meerdere keren mee.'
   };
   reject(Error(errors[Number(err?.code)]||'Controleer het installatiepakket en de PHP-instellingen voor '+app+'.'));
  });
  child.stdin?.on('error',()=>{});
  child.stdin?.end(JSON.stringify(input));
 });
}
