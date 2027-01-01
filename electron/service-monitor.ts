import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFileSync} from 'node:fs';
import {createConnection} from 'node:net';
import path from 'node:path';
import type {ServiceId} from './types.js';

const execute = promisify(execFile);
const windowsPath = (file:string) => path.win32.normalize(file).replace(/[\\/]+$/, '').toLowerCase();
export interface WindowsPortOwner {
  pid:number;
  name?:string;
  path?:string;
  parentPid?:number;
  parentPath?:string;
  grandparentPath?:string;
  address?:string;
  creationTicks?:string;
  parentCreationTicks?:string;
  connected?:boolean;
}

// One hidden, read-only snapshot for all six services. Never collect command lines,
// environment variables or credentials. Query the process tree as MySQL launches a
// separate monitor process on Windows; the listening PID isn't always the spawn PID.
const discoverListeners = [
  "$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)",
  '$processes=@{};Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,ExecutablePath,CreationDate | ForEach-Object {$processes[[int]$_.ProcessId]=$_}',
  '$lines=& "$env:SystemRoot\\System32\\netstat.exe" -ano -p tcp',
  'if($LASTEXITCODE -ne 0){throw "netstat"}',
  '$connected=@{};foreach($line in $lines){if($line -match "^\\s*TCP\\s+\\S+:(\\d+)\\s+\\S+:[1-9]\\d*\\s+\\S+\\s+[1-9]\\d*\\s*$"){$connected[[int]$Matches[1]]=$true}}',
  '$bindings=foreach($line in $lines){',
  'if($line -notmatch "^\\s*TCP\\s+(\\S+):(\\d+)\\s+\\S+:0\\s+\\S+\\s+(\\d+)\\s*$"){continue}',
  '$address=$Matches[1];$port=[int]$Matches[2];$owner=[int]$Matches[3];$p=$processes[$owner];$parent=$processes[[int]$p.ParentProcessId];$grand=$processes[[int]$parent.ParentProcessId]',
  '$ticks=if($p.CreationDate){$p.CreationDate.ToUniversalTime().Ticks.ToString()}else{$null}',
  '$pticks=if($parent.CreationDate){$parent.CreationDate.ToUniversalTime().Ticks.ToString()}else{$null}',
  '[pscustomobject]@{port=$port;address=$address;pid=$owner;name=$p.Name;path=$p.ExecutablePath;parentPid=$p.ParentProcessId;parentPath=$parent.ExecutablePath;grandparentPath=$grand.ExecutablePath;creationTicks=$ticks;parentCreationTicks=$pticks;connected=$connected.ContainsKey($port)}',
  '}',
  'ConvertTo-Json -InputObject @($bindings) -Compress'
].join('\n');

export async function readWindowsListeners():Promise<Map<number,WindowsPortOwner>> {
  if(process.platform!=='win32')return new Map();
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const {stdout}=await execute(ps,['-NoLogo','-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',discoverListeners],{timeout:8000,windowsHide:true,encoding:'utf8',maxBuffer:4*1024*1024});
  const result=new Map<number,WindowsPortOwner>();
  const entries: Array<WindowsPortOwner & {port:number}>=JSON.parse(stdout.replace(/^\uFEFF/,''));
  for(const entry of entries){
    if(!Number.isInteger(entry.pid)||!Number.isInteger(entry.port)||entry.port<1)continue;
    const previous=result.get(entry.port);
    // A listener explicitly bound to loopback wins over one on a different NIC.
    if(!previous||entry.address==='127.0.0.1'||(entry.address==='0.0.0.0'&&previous.address!=='127.0.0.1'))result.set(entry.port,entry);
  }
  return result;
}

export function matchesServiceOwner(owner:WindowsPortOwner|undefined,exe:string,managedPid?:number,wrapperPath?:string):boolean {
  if(!owner?.pid||!owner.path||windowsPath(owner.path)!==windowsPath(exe))return false;
  if(managedPid){
    return owner.pid===managedPid||Boolean(owner.parentPid===managedPid&&owner.parentPath&&windowsPath(owner.parentPath)===windowsPath(exe));
  }
  if(!wrapperPath||!owner.parentPath)return false;
  return windowsPath(owner.parentPath)===windowsPath(wrapperPath)||
    Boolean(windowsPath(owner.parentPath)===windowsPath(exe)&&owner.grandparentPath&&windowsPath(owner.grandparentPath)===windowsPath(wrapperPath));
}

export function protocolMatches(id:ServiceId,buffer:Buffer){
  if(id==='mysql')return buffer.length>=6&&buffer[3]===0&&buffer[4]===10;
  if(id==='php')return buffer.length>=8&&buffer[0]===1&&buffer[1]===10&&buffer.readUInt16BE(2)===0;
  if(id==='redis')return buffer.subarray(0,7).toString('ascii')==='+PONG\r\n';
  return /^HTTP\/1\.[01] [1-4]\d\d\b/.test(buffer.subarray(0,16).toString('ascii'));
}

// Loopback only, after validating identity. Never follow redirects, execute a
// project entrypoint, or supply database credentials to an unverified port.
export function probeService(id:ServiceId,port:number,timeoutMs=1600):Promise<boolean>{
  return new Promise(resolve=>{
    const socket=createConnection({host:'127.0.0.1',port});
    let received=Buffer.alloc(0);
    const finish=(ok:boolean)=>{clearTimeout(timer);socket.destroy();resolve(ok)};
    const timer=setTimeout(()=>finish(false),timeoutMs);
    socket.once('error',()=>finish(false));
    socket.once('end',()=>finish(false));
    socket.once('connect',()=>{
      if(id==='mysql')return; // protocol greeting is sent by MySQL
      if(id==='redis'){socket.write('PING\r\n');return}
      if(id==='php'){
        // FastCGI GET_VALUES asks for capacity; PHP ignores empty records.
        socket.write(Buffer.concat([Buffer.from([1,9,0,0,0,16,0,0,14,0]),Buffer.from('FCGI_MAX_CONNS')]));return;
      }
      const target=id==='apache'?'OPTIONS *':'HEAD /favicon.ico';
      socket.write(target+' HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
    });
    socket.on('data',data=>{
      received=Buffer.concat([received,Buffer.from(data).subarray(0,64)]);
      if(protocolMatches(id,received))finish(true);
      else if(received.length>=16)finish(false);
    });
  });
}

export function validateMysqlIdle(record:string,dir:string,port:number,listenerPid:number,readPid=(file:string)=>readFileSync(file,'utf8').trim()){
  const [sqlPort,datadir,pidFile,schema,self,clients,transactions,connections]=record.trimEnd().split('\t');
  const expected=path.win32.join(dir,'mysql-data');
  const pidPath=pidFile&&path.win32.resolve(expected,pidFile);
  if(sqlPort!==String(port)||!datadir||windowsPath(datadir)!==windowsPath(expected)||!pidFile||
    windowsPath(path.win32.dirname(pidPath))!==windowsPath(expected)||!pidFile.toLowerCase().endsWith('.pid')||readPid(pidPath)!==String(listenerPid))
    throw new Error('MySQL niet gestopt: datamap, poort of proces hoort niet bij deze LocalDeck-installatie.');
  if(schema!=='1'||self!=='1'||![clients,transactions,connections].every(value=>/^\d+$/.test(value)))
    throw new Error('MySQL blijft actief: de verbindingen en transacties konden niet betrouwbaar worden gecontroleerd.');
  if(clients!=='0'||transactions!=='0'||connections!=='1')
    throw new Error('MySQL blijft actief: '+Math.max(Number(clients),Number(connections)-1)+' andere verbinding(en), '+transactions+' open transactie(s). Sluit databaseclients en probeer het opnieuw.');
}

const usageQuery=[
  'SELECT @@global.port,@@global.datadir,@@global.pid_file,@@global.performance_schema,',
  '(SELECT COUNT(*) FROM performance_schema.threads WHERE PROCESSLIST_ID=CONNECTION_ID()),',
  "(SELECT COUNT(*) FROM performance_schema.processlist WHERE ID<>CONNECTION_ID() AND COALESCE(COMMAND,'')<>'Daemon'),",
  '(SELECT COUNT(*) FROM information_schema.innodb_trx),',
  "(SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME='Threads_connected')"
].join(' ');
export async function confirmIdleBeforeStop(checkIdle:()=>Promise<void>,assertOwner:()=>Promise<void>,stopWeb?:()=>Promise<void>){
  await checkIdle();
  await new Promise(resolve=>setTimeout(resolve,200));
  await checkIdle();
  await assertOwner();
  if(stopWeb){
    await stopWeb();
    await assertOwner();
    await checkIdle();
    await assertOwner();
  }
}
export async function stopMysqlGracefully(dir:string,port:number,listenerPid:number,password:string,assertOwner:()=>Promise<void>,stopWeb?:()=>Promise<void>){
  if(!password)throw new Error('MySQL blijft actief: de lokale databasegegevens konden niet veilig worden gelezen.');
  const bin=path.join(dir,'mysql','bin');
  const common=['--no-defaults','--no-login-paths','--protocol=TCP','--host=127.0.0.1','--port='+port,'--user=root','--connect-timeout=4'];
  const options={cwd:bin,env:{...process.env,MYSQL_PWD:password},windowsHide:true,encoding:'utf8' as const};
  // First establish that no database clients or transactions are active. When
  // quitting the workspace, drain Apache before a final independent check.
  await confirmIdleBeforeStop(async()=>{
    const {stdout}=await execute(path.join(bin,'mysql.exe'),[...common,'--skip-reconnect','--batch','--skip-column-names','--raw','-e',usageQuery],{...options,timeout:6500})
      .catch(()=>{throw new Error('MySQL blijft actief: de lokale server op poort '+port+' kon niet worden gecontroleerd.')});
    validateMysqlIdle(stdout,dir,port,listenerPid);
  },assertOwner,stopWeb);
  await execute(path.join(bin,'mysqladmin.exe'),[...common,'--shutdown-timeout=30','shutdown'],{...options,timeout:36000})
    .catch(()=>{throw new Error('MySQL-afsluiting niet bevestigd. Geen serverproces geforceerd gestopt. Controleer het logboek en probeer opnieuw.')});
}
