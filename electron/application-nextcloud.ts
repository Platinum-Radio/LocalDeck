import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {lstatSync} from 'node:fs';
import {get} from 'node:http';
import {createServer} from 'node:net';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {plainPath} from './removal-safety.js';

// Apache image from https://hub.docker.com/_/nextcloud. Pin the multi-platform
// index (not a mutable tag) and keep old containers bound to their own image.
export const nextcloudVersion='35.0.4';
const image='docker.io/library/nextcloud@sha256:8c1f902eaa3790823facb734357a6697d606ef483a19a9db2b4999635085cfe1';
const pipe='npipe:////./pipe/dockerDesktopLinuxEngine';
const ownerKey='nl.localdeck.nextcloud';
export interface NextcloudBinding{id:string;port:number}
export interface NextcloudRequest{projectId:string;title:string;username:string;password:string;email:string}
type Run=(args:string[],input?:string,timeout?:number)=>Promise<string>;
const unavailable=()=>Error('Start Docker Desktop met de lokale Linux-engine (28 of hoger) voor Nextcloud.');
const mismatch=()=>Error('De Docker-opslag of container hoort niet bij deze installatie. Controleer Nextcloud.');
const commandError=()=>Error('De lokale Docker-opdracht is niet gelukt. Controleer Docker Desktop en de vrije ruimte.');
function cli():Run{
 const e=process.env;
 if(process.platform!=='win32'||(e.DOCKER_HOST&&e.DOCKER_HOST!==pipe)||
    (e.DOCKER_CONTEXT&&!['desktop-linux','default'].includes(e.DOCKER_CONTEXT))||
    e.DOCKER_CONFIG||e.DOCKER_TLS_VERIFY||e.DOCKER_CERT_PATH)throw unavailable();
 const exe=plainPath(path.join(e.ProgramW6432||e.ProgramFiles||'C:\\Program Files','Docker','Docker','resources','bin','docker.exe'));
 if(!lstatSync(exe,{throwIfNoEntry:false})?.isFile())throw unavailable();
 const cwd=path.dirname(exe);
 // No inherited Docker endpoint, project environment or app credentials.
 const env={SystemRoot:e.SystemRoot,USERPROFILE:e.USERPROFILE,LOCALAPPDATA:e.LOCALAPPDATA,
  APPDATA:e.APPDATA,TEMP:e.TEMP,TMP:e.TMP,PATH:cwd+';'+path.join(e.SystemRoot||'C:\\Windows','System32')};
 return (args,input,timeout=30000)=>new Promise((resolve,reject)=>{
  const selected=args[0]==='context'?args:['--host',pipe,...args];
  const proc=execFile(exe,selected,{cwd,env,encoding:'utf8',timeout,windowsHide:true,maxBuffer:4*1024*1024},
   (err,output)=>err?reject(commandError()):resolve(output.trim()));
  proc.stdin?.on('error',()=>reject(commandError()));
  proc.stdin?.end(input);
 });
}

async function connect(){
 try{
  const run=cli();
  const context=await run(['context','inspect','--format','{{.Endpoints.docker.Host}}'],undefined,4000);
  if(![pipe,'npipe:////./pipe/docker_engine'].includes(context))throw unavailable();
  const info=await run(['info','--format','{{.OperatingSystem}}|{{.OSType}}|{{.ServerVersion}}'],undefined,5500);
  // Earlier Docker releases could expose a localhost-published port to LAN peers.
  const match=info.match(/^Docker Desktop\|linux\|([0-9]+)\./);
  if(!match||Number(match[1])<28)throw unavailable();
  return run;
 }catch{throw unavailable()}
}
export async function nextcloudAvailable(){try{await connect();return true}catch{return false}}

const validProject=(s:string)=>typeof s==='string'&&/^[a-z0-9][a-z0-9_-]{0,99}$/i.test(s);
function names(projectId:string,binding:NextcloudBinding){
 if(!validProject(projectId)||!binding||typeof binding.id!=='string'||!/^[a-f0-9]{32}$/.test(binding.id)||
    !Number.isInteger(binding.port)||binding.port<1024||binding.port>65535)throw mismatch();
 const service='localdeck-nc-'+binding.id,volume=service+'-data';
 const owner=projectId+':'+binding.id;
 return {service,volume,owner,label:ownerKey+'='+owner,url:'http://127.0.0.1:'+binding.port+'/'};
}
type Names=ReturnType<typeof names>;
async function ownedVolume(run:Run,n:Names){
 const result=await run(['volume','inspect','--format','{{json .}}',n.volume]);
 try{
  const v=JSON.parse(result);
  if(v.Name!==n.volume||v.Labels?.[ownerKey]!==n.owner||v.Driver!=='local'||Object.keys(v.Options||{}).length)throw mismatch();
 }catch{throw mismatch()}
}
async function inspect(run:Run,n:Names,port:number){
 const result=await run(['container','inspect','--format','{{json .}}',n.service]);
 try{
  const c=JSON.parse(result),bindings=c.HostConfig.PortBindings,ports=bindings['80/tcp'];
  const source=c.Config.Image.replace(/^(docker\.io\/)?(library\/)?/,'');
  if(!/^[a-f0-9]{64}$/.test(c.Id)||c.Config.Labels?.[ownerKey]!==n.owner||
     c.Name!=='/'+n.service||source!==image.slice('docker.io/library/'.length)||
     c.HostConfig.Privileged||c.HostConfig.NetworkMode!=='bridge'||c.HostConfig.PublishAllPorts||
     Object.keys(bindings).length!==1||ports.length!==1||ports[0].HostIp!=='127.0.0.1'||ports[0].HostPort!==String(port)||
     c.Mounts.length!==1||c.Mounts[0].Type!=='volume'||c.Mounts[0].Name!==n.volume||
     c.Mounts[0].Destination!=='/var/www/html')throw mismatch();
  return {id:String(c.Id),running:c.State.Running===true};
 }catch{throw mismatch()}
}
function localPort():Promise<number>{
 return new Promise((resolve,reject)=>{
  const server=createServer();
  server.once('error',()=>reject(commandError()));
  server.listen(0,'127.0.0.1',()=>{
   const address=server.address();
   server.close(()=>address&&typeof address!=='string'?resolve(address.port):reject(commandError()));
  });
 });
}
function healthy(n:Names):Promise<boolean>{
 return new Promise(resolve=>{
  const req=get(n.url+'status.php',{timeout:2000,agent:false},response=>{
   let body='';
   response.on('data',data=>{body+=data;if(body.length>8192)response.destroy()});
   response.on('error',()=>resolve(false));
   response.on('end',()=>{
    try{
     const s=JSON.parse(body);
     resolve(response.statusCode===200&&s.installed===true&&s.maintenance===false&&s.productname==='Nextcloud');
    }catch{resolve(false)}
   });
   response.on('close',()=>resolve(false));
  });
  req.on('timeout',()=>req.destroy());req.on('error',()=>resolve(false));
 });
}
async function ready(run:Run,n:Names,b:NextcloudBinding){
 const current=await inspect(run,n,b.port);
 if(!current.running)await run(['container','start',current.id]);
 for(let i=0;i<60;i++){
  if(await healthy(n)){
   const active=await inspect(run,n,b.port);
   if(active.running&&active.id===current.id)return n.url;
   throw mismatch();
  }
  await delay(500);
 }
 throw Error('Nextcloud reageert nog niet op het lokale adres. Controleer Docker Desktop.');
}
// Bootstrap on a private volume in one-off containers with no network. Do
// not expose the web installer. Do not pass real passwords to Docker argv,
// inspectable container env, logs, or OCC argument lists, even in the guest.
// The user:resetpassword command accepts NC_PASS in its own PHP process.
const occ=[
 '$p=json_decode(stream_get_contents(STDIN), true, 8, JSON_THROW_ON_ERROR);',
 'if(isset($p["password"]))putenv("NC_PASS=".$p["password"]);',
 '$argv=array_merge(["occ","--no-interaction"],$p["args"]);',
 'if(in_array("maintenance:install",$argv,true))$argv[]="--admin-pass=".bin2hex(random_bytes(32))."Aa1!";',
 'unset($p);$_SERVER["argv"]=$argv;$_SERVER["argc"]=count($argv);',
 'require "/var/www/html/console.php";',
].join('');
async function initialize(run:Run,n:Names,input:NextcloudRequest,mount:string){
 const args=['run','--name',n.service+'-init','--rm','--label',n.label,'--pull=never',
  '--network=none','--log-driver=none','--mount',mount,'--workdir','/var/www/html'];
 // Official entrypoint initializes the volume and assigns ownership before
 // executing "true". No admin variables, exposed ports or host directories.
 await run([...args,'-e','NEXTCLOUD_UPDATE=1',image,'true'],undefined,240000);
 const command=(options:string[],password?:string)=>run([...args,'-i','--user','www-data','--entrypoint','php',image,'-r',occ],
  JSON.stringify({args:options,password}),120000);
 await command(['maintenance:install','--database=sqlite','--admin-user='+input.username,'--admin-email='+input.email]);
 await command(['user:resetpassword','--password-from-env',input.username],input.password);
 await command(['config:system:set','trusted_domains','0','--value=127.0.0.1']);
 await command(['config:system:set','overwrite.cli.url','--value='+n.url]);
 await command(['config:app:set','theming','name','--value='+input.title]);
}

async function cleanupHelper(run:Run,n:Names){
 const name=n.service+'-init';
 const id=await run(['container','ls','--all','--no-trunc','--filter','name=^/'+name+'$','--filter','label='+n.label,'--format','{{.ID}}']);
 if(id){
  if(!/^[a-f0-9]{64}$/.test(id))throw mismatch();
  await run(['container','rm','--force',id]);
 }
}
export async function setupNextcloud(input:NextcloudRequest){
 const {username,password,email,title,projectId}=input;
 if(!validProject(projectId)||typeof username!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,59}$/.test(username)||
    typeof email!=='string'||email.length>100||!/^[a-z0-9_+.'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)||
    typeof password!=='string'||password.length<12||password.length>256||password.trim()!==password||
    typeof title!=='string'||!title.trim()||title.length>120||/[\0-\x1f\x7f]/.test(title+password))
  throw Error('Controleer de Nextcloud-beheerdersnaam, het wachtwoord en het e-mailadres.');
 const run=await connect();
 try{await run(['image','inspect','--format','{{.Id}}',image])}
 catch{
  try{await run(['image','pull','--quiet',image],undefined,600000)}
  catch{throw Error('Nextcloud kon niet worden opgehaald via Docker Hub. Controleer je internetverbinding en schijfruimte.')}
 }
 const binding={id:randomBytes(16).toString('hex'),port:await localPort()};
 const n=names(projectId,binding),mount='type=volume,source='+n.volume+',target=/var/www/html';
 let volume=false,service=false;
 const rollback=async()=>{
  if(!volume)return;
  await ownedVolume(run,n);
  if(service){
   const current=await inspect(run,n,binding.port);
   await run(['container','rm','--force',current.id]);service=false;
  }
  await cleanupHelper(run,n);
  await run(['volume','rm',n.volume]);volume=false;
 };
 try{
  await run(['volume','create','--driver','local','--label',n.label,n.volume]);
  await ownedVolume(run,n);volume=true;
  await initialize(run,n,input,mount);
  await run(['container','create','--name',n.service,'--label',n.label,'--pull=never','--restart=no',
   '--network=bridge','--mount',mount,'--publish','127.0.0.1:'+binding.port+':80',image]);
  service=true;
  await ready(run,n,binding);
  return {binding,rollback};
 }catch{
  try{await rollback()}catch{throw Error('Controleer het herstel in Docker Desktop: '+n.service)}
  throw Error('Nextcloud kon niet worden ingericht. Controleer Docker Desktop en kies een sterk, uniek wachtwoord.');
 }
}

async function managed(projectId:string,binding:NextcloudBinding){
 const n=names(projectId,binding);
 const run=await connect();
 await ownedVolume(run,n);
 return {n,run};
}
export async function openNextcloud(projectId:string,binding:NextcloudBinding){
 const {run,n}=await managed(projectId,binding);
 return ready(run,n,binding);
}
export async function stopNextcloud(projectId:string,binding:NextcloudBinding){
 const {run,n}=await managed(projectId,binding);
 const current=await inspect(run,n,binding.port);
 if(current.running)await run(['container','stop',current.id]);
}
export async function checkNextcloudRemoval(projectId:string,binding:NextcloudBinding){
 const {run,n}=await managed(projectId,binding);
 await inspect(run,n,binding.port);
}
export async function removeNextcloud(projectId:string,binding:NextcloudBinding){
 const {run,n}=await managed(projectId,binding);
 const current=await inspect(run,n,binding.port);
 if(current.running)await run(['container','stop',current.id]);
 await run(['container','rm',current.id]);
 await ownedVolume(run,n);
 await run(['volume','rm',n.volume]);
}
