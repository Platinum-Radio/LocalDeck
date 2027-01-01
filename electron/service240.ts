import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {lstatSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';
import {matchesServiceOwner,type WindowsPortOwner} from './service-monitor.js';
import {plainPath} from './removal-safety.js';
import type {ServiceId,ServiceState} from './types.js';

type AppService=Exclude<ServiceId,'mysql'>;
export interface ServiceEndpoint {id:AppService;port:number;exe:string;version?:string}
export interface ResumedService extends ServiceEndpoint {
 pid:number;creationTicks:string;rootPid:number;rootTicks:string;
}

function receiptPath(dir:string,endpoint:ServiceEndpoint){
 if(endpoint.id==='php'&&!/^8\.[2-6]$/.test(endpoint.version??''))throw Error('PHP-versie onbekend');
 return path.join(dir,'service-'+endpoint.id+(endpoint.id==='php'?'-'+endpoint.version:'')+'-session.json');
}
const validPid=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
const validTicks=(value:unknown):value is string=>typeof value==='string'&&/^[1-9]\d{16,18}$/.test(value);

// Identity is issued only from a successfully probed spawn; an installation
// path, executable name, matching port, or PID in isolation is not proof.
export function serviceIdentity(endpoint:ServiceEndpoint,spawnPid:number,owner:WindowsPortOwner):ResumedService|undefined{
 if(!validPid(spawnPid)||!validPid(owner.pid)||!validTicks(owner.creationTicks)||owner.address!=='127.0.0.1'||
   !matchesServiceOwner(owner,endpoint.exe,spawnPid))return;
 const rootTicks=owner.pid===spawnPid?owner.creationTicks:owner.parentCreationTicks;
 if(!validTicks(rootTicks))return;
 return {...endpoint,pid:owner.pid,creationTicks:owner.creationTicks,rootPid:spawnPid,rootTicks};
}

export function writeServiceReceipt(dir:string,endpoint:ServiceEndpoint,spawnPid:number,owner:WindowsPortOwner){
 const receipt=serviceIdentity(endpoint,spawnPid,owner);
 if(!receipt)return;
 const file=receiptPath(dir,endpoint),temporary=file+'.'+randomUUID()+'.tmp';
 writeFileSync(temporary,JSON.stringify(receipt),{flag:'wx'});
 renameSync(temporary,file);
}

export function matchesReceipt(item:ResumedService,owner?:WindowsPortOwner):boolean{
 if(!owner||owner.pid!==item.pid||owner.creationTicks!==item.creationTicks||
    !matchesServiceOwner(owner,item.exe,item.rootPid))return false;
 return item.rootPid===item.pid?item.rootTicks===item.creationTicks:owner.parentCreationTicks===item.rootTicks;
}

export function previousService(dir:string,endpoint:ServiceEndpoint,owner?:WindowsPortOwner):ResumedService|undefined{
 if(owner?.address!=='127.0.0.1')return;
 try{
  const file=receiptPath(dir,endpoint),info=lstatSync(file);
  if(!info.isFile()||info.size>4096)return;
  const saved=JSON.parse(readFileSync(file,'utf8'));
  if(saved.id!==endpoint.id||saved.port!==endpoint.port||saved.version!==endpoint.version||
   typeof saved.exe!=='string'||saved.exe.toLowerCase()!==endpoint.exe.toLowerCase())return;
  const {pid,creationTicks,rootPid,rootTicks}=saved;
  if(!validPid(pid)||!validPid(rootPid)||!validTicks(creationTicks)||!validTicks(rootTicks))return;
  const receipt={...endpoint,pid,creationTicks,rootPid,rootTicks};
  if(matchesReceipt(receipt,owner))return receipt;
 }catch{/* No trustworthy launch receipt: leave the port alone. */}
}

// Open and pin all handles before stopping any service. CIM timestamps are
// truncated to microseconds. Never taskkill a recovered PID or arbitrary tree.
const pinTargets=[
 "$ErrorActionPreference='Stop'",
 '$targets=ConvertFrom-Json -InputObject $env:LOCALDECK_RECOVERED_TARGETS',
 '$handles=@{}',
 'function Pin([int]$number,[string]$exe,[long]$stamp){',
 ' $process=Get-Process -Id $number -ErrorAction Stop',
 ' $null=$process.Handle',
 ' $actual=$process.StartTime.ToUniversalTime().Ticks',
 ' if($process.Path -ne $exe -or ($actual-($actual%10)) -ne $stamp -or $process.HasExited){throw "Identity changed"}',
 ' $handles[$number]=$process',
 '}',
 'foreach($item in $targets){',
 ' Pin $item.rootPid $item.exe $item.rootTicks',
 ' if($item.pid -ne $item.rootPid){Pin $item.pid $item.exe $item.creationTicks}',
 '}'
];

// Apache's WinNT MPM owns ap<PID>_shutdown (mpm_winnt.c, setup_signal_names).
// Pin the verified parent through the signal and wait for it to drain workers
// and remove its PID file. Never signal a PID read from a file, or kill on timeout.
const closeApache=[
 ...pinTargets,
 '$parent=$handles[[int]$item.rootPid]',
 '$eventHandle=[System.Threading.EventWaitHandle]::OpenExisting(("ap"+$item.rootPid+"_shutdown"))',
 'try{',
 ' if($parent.HasExited -or !$eventHandle.Set()){throw "Shutdown unavailable"}',
 ' if(!$parent.WaitForExit(35000) -or $parent.ExitCode -ne 0){throw "Apache did not stop cleanly"}',
 '}finally{$eventHandle.Dispose()}'
].join('\n');
const closeVerified=[
 ...pinTargets,
 'foreach($item in $targets){$proc=$handles[[int]$item.rootPid];if(!$proc.HasExited){$proc.Kill()}}',
 'foreach($proc in $handles.Values){if(!$proc.HasExited){$proc.Kill()};if(!$proc.WaitForExit(3000)){throw "Timeout"}}'
].join('\n');

export async function stopResumedServices(items:ResumedService[],owners:Map<number,WindowsPortOwner>){
 const apache=items.some(item=>item.id==='apache');
 if(!items.length||(apache&&items.length!==1)||process.platform!=='win32'||items.some(item=>{
  const owner=owners.get(item.port);
  return !['apache','php','phpmyadmin','mail','redis'].includes(item.id)||!matchesReceipt(item,owner)||owner?.address!=='127.0.0.1';
 }))throw Error('De eerder gestarte service is niet meer aantoonbaar van LocalDeck. Er is niets gestopt.');
 const ps=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
 try{
  await promisify(execFile)(ps,['-NoLogo','-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',apache?closeApache:closeVerified],
   {timeout:apache?40000:14000,windowsHide:true,env:{...process.env,LOCALDECK_RECOVERED_TARGETS:JSON.stringify(items)}});
 }catch{
  if(apache)throw Error('Apache kon niet normaal afsluiten. Controleer het logboek en probeer het opnieuw. Er is niets geforceerd gestopt.');
  throw Error('De eerder gestarte service kon niet veilig worden afgesloten. Controleer de servicestatus.');
 }
}

// Eco mode must not shut down web, database, cache or mail infrastructure.
// Only expendable PHP processes with no active dependents may sleep.
export function idleTargets(services:ServiceState[]){
 const ready=(id:ServiceId)=>services.some(item=>item.id===id&&item.status==='running'&&item.health==='healthy'&&!item.pending);
 const inactive=(id:ServiceId)=>services.some(item=>item.id===id&&item.status==='stopped'&&!item.pending);
 const targets:('php'|'phpmyadmin')[]=[];
 if(ready('phpmyadmin'))targets.push('phpmyadmin');
 if(ready('php')&&inactive('phpmyadmin')&&inactive('apache'))targets.push('php');
 return targets;
}

// Only known non-secret loopback profiles qualify. Keep the last working
// copy next to its source, never in the website or an exported backup.
// Older LocalDeck profiles only pinned the classic protocol. Keep X available
// to local clients, including when a previously registered service reads my.ini.
export function localMysqlProfile(content:string){
 const lines=content.split('\n');
 let server=-1,inside=false,disabled=false,found=false;
 for(let i=0;i<lines.length;i++){
  const line=lines[i].replace(/^\uFEFF/,'').trim();
  if(line.startsWith('[')){
   inside=/^\[mysqld\]\s*(?:[#;].*)?$/i.test(line);
   if(inside)server=i;
  }else if(inside){
   if(/^(?:mysqlx\s*=\s*(?:off|false|0)|skip[-_]mysqlx)\s*(?:[#;].*)?$/i.test(line))disabled=true;
   if(/^(?:loose[-_])?mysqlx[-_]bind[-_]address\s*=/i.test(line)){
    found=true;
    lines[i]=lines[i].replace(/^([^=]+=[ \t]*)[^#;\r]*?([ \t]*(?:[#;].*)?\r?)$/,(_,prefix,suffix)=>prefix+'127.0.0.1'+suffix);
   }
  }
 }
 if(disabled||server===-1)return content;
 if(!found)lines.splice(server+1,0,'mysqlx-bind-address=127.0.0.1'+(lines[server].endsWith('\r')?'\r':''));
 return lines.join('\n');
}
type Profile='apache'|'mysql';
const profilePath=(dir:string,id:Profile)=>id==='mysql'?path.join(dir,'my.ini'):path.join(dir,'apache','conf','httpd-localdeck.conf');
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
function standardProfile(dir:string,id:Profile,bytes:Buffer){
 const lines=bytes.toString('utf8').replace(/^\uFEFF/,'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 const local=(part:string)=>path.join(dir,part).replaceAll('\\','/');
 if(id==='mysql'){
  return lines.includes('bind-address=127.0.0.1')&&lines.includes('basedir='+local('mysql'))&&lines.includes('datadir='+local('mysql-data'))&&
   lines.every(line=>line==='basedir='+local('mysql')||line==='datadir='+local('mysql-data')||
    /^(?:\[(?:mysqld|client)\]|mysqlx=OFF|(?:mysqlx-)?bind-address=127\.0\.0\.1|port=\d{1,5}|user=root|(?:character-set-server|collation-server|innodb_redo_log_capacity)=[\w-]+)$/.test(line));
 }
 const localDirectives=new Set(['ServerRoot "'+local('apache')+'"','DocumentRoot "'+local('www')+'"',
  '<Directory "'+local('www')+'">','ErrorLog "'+local('apache-error.log')+'"','SSLSessionCache "shmcb:'+local('sslcache')+'(512000)"',
  'LogFormat "%h %l %u %t \\"%r\\" %>s %b" combined','LogFormat "%h %l %u %t \\"%r\\" %>s %b %D" localdeck']);
 return lines.includes('ServerRoot "'+local('apache')+'"')&&lines.includes('# LocalDeck HTTP loopback')&&
  lines.some(line=>/^Listen 127\.0\.0\.1:\d+$/.test(line))&&lines.every(line=>
   /^(?:# LocalDeck HTTP loopback|Listen (?:127\.0\.0\.1|\[::1\]):\d{1,5}|LoadModule \w+ modules\/mod_\w+\.so|ServerName localhost|IncludeOptional conf\/localdeck-vhosts\.conf|Require all granted|Options Indexes FollowSymLinks|AllowOverride All|DirectoryIndex index.php index.html|<\/Directory>)$/.test(line)||
   localDirectives.has(line));
}
export function cacheServiceProfile(dir:string,id:Profile){
 const file=plainPath(profilePath(dir,id)),info=lstatSync(file);
 if(!info.isFile()||info.size>32000)return;
 const bytes=readFileSync(file);
 if(!standardProfile(dir,id,bytes))return;
 const copy=plainPath(file+'.last-good.json'),temp=copy+'.'+randomUUID()+'.tmp';
 const record=JSON.stringify({file,digest:digest(bytes),data:bytes.toString('base64')});
 if(lstatSync(copy,{throwIfNoEntry:false})?.size===Buffer.byteLength(record)&&readFileSync(copy,'utf8')===record)return;
 writeFileSync(temp,record,{flag:'wx',mode:0o600});
 renameSync(temp,copy);
}
export function restoreMissingProfile(dir:string,id:Profile,port:number){
 try{
  const file=plainPath(profilePath(dir,id));
  if(lstatSync(file,{throwIfNoEntry:false}))return false;
  const copy=plainPath(file+'.last-good.json'),info=lstatSync(copy);
  if(!info.isFile()||info.size>65536)return false;
  const saved=JSON.parse(readFileSync(copy,'utf8'));
  if(saved.file!==file||typeof saved.data!=='string')return false;
  const bytes=Buffer.from(saved.data,'base64');
  if(digest(bytes)!==saved.digest||!standardProfile(dir,id,bytes))return false;
  const ports=[...bytes.toString('utf8').matchAll(id==='apache'?/^Listen (?:127\.0\.0\.1|\[::1\]):(\d+)$/gm:/^port=(\d+)$/gm)];
  if(!ports.length||ports.some(match=>Number(match[1])!==port))return false;
  writeFileSync(file,bytes,{flag:'wx',mode:0o600});
  return true;
 }catch{return false}
}
