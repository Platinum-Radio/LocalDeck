import {constants} from 'node:fs';
import {lstat,open,readdir} from 'node:fs/promises';
import {plainPath} from './removal-safety.js';
import path from 'node:path';
import {rootOf} from './workbench-files.js';
import type {Project} from './types.js';

const scriptNames=['server.js','server.mjs','server.cjs','app.js','index.js','app.py','server.py','main.py'] as const;
export type CompanionKind='node'|'python'|'vite'|'queue';
export interface Recipe {key:string; kind:CompanionKind; entry:string; port?:number}
export interface Stack {labels:string[]; recipes:Recipe[]; imageGenerator:boolean; publicFolder?:string}

// Inspect signatures only. Do not source config, import modules, follow aliases
// or execute project code to identify a framework. Never send file data to the UI.
export async function boundedText(file:string,tail=false){
 const handle=await open(plainPath(file),constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
 try{
  const stat=await handle.stat({bigint:true});
  if(!stat.isFile()||stat.nlink!==1n||stat.size>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Invalid local file.');
  const verify=async()=>{
   const named=await lstat(plainPath(file),{bigint:true});
   for(const current of [named,await handle.stat({bigint:true})]){
    if(!current.isFile()||current.nlink!==1n||current.dev!==stat.dev||current.ino!==stat.ino||
     current.size!==stat.size||current.mtimeNs!==stat.mtimeNs||current.ctimeNs!==stat.ctimeNs)throw Error('File changed.');
   }
  };
  await verify();
  const length=Number(stat.size),size=Math.min(length,tail?32768:131072);
  const buffer=Buffer.alloc(size);
  for(let offset=0;offset<size;){
   const {bytesRead}=await handle.read(buffer,offset,size-offset,(tail?length-size:0)+offset);
   if(!bytesRead)throw Error('Incomplete file.');
   offset+=bytesRead;
  }
  await verify();
  return buffer.toString('utf8').replace(/^\uFEFF/,'');
 }finally{await handle.close()}
}
function manifest(raw:string){
 try{return JSON.parse(raw)||{}}catch{return {}}
}
export function recognize(files:ReadonlySet<string>,dirs:ReadonlySet<string>,npm='',composer='',rewrite='',index=''):Stack{
 const labels=new Set<string>(),recipes:Recipe[]=[];
 const pkg=manifest(npm),dependencies={...pkg.dependencies,...pkg.devDependencies},requirements=manifest(composer).require||{};
 const has=(name:string)=>files.has(name);
 const imageGenerator=has('index.php')&&/http:\/\/127\.0\.0\.1:7855\/api\/status\b/.test(index)
  &&/^RewriteRule\s+\^studio.*\shttp:\/\/127\.0\.0\.1:7855\//im.test(rewrite);
 if(imageGenerator)labels.add('ImageGenerator');
 if(has('wp-settings.php')||has('wp-config.php')&&dirs.has('wp-includes'))labels.add('WordPress');
 if(has('artisan')||requirements['laravel/framework'])labels.add('Laravel');
 if(requirements['symfony/framework-bundle']||has('symfony.lock'))labels.add('Symfony');
 if(has('configuration.php')&&dirs.has('administrator'))labels.add('Joomla');
 if(requirements['drupal/core']||requirements['drupal/core-recommended']||dirs.has('core')&&dirs.has('sites')&&has('update.php'))labels.add('Drupal');
 if(has('occ')&&has('version.php'))labels.add('Nextcloud');
 if(has('common.php')&&dirs.has('phpbb'))labels.add('phpBB');
 if(has('init.php')&&dirs.has('classes')&&dirs.has('modules'))labels.add('PrestaShop');
 if(has('composer.json')||has('artisan')||has('index.php')||[...files].some(n=>/\.php$/i.test(n)))labels.add('PHP');
 if(has('package.json'))labels.add('Node.js');
 for(const [key,label] of Object.entries({react:'React',vue:'Vue',next:'Next.js',vite:'Vite',express:'Express'}))if(dependencies[key])labels.add(label);
 if(has('pyproject.toml')||has('requirements.txt')||has('manage.py'))labels.add('Python');
 for(const entry of scriptNames){
  if(!has(entry))continue;
  const python=entry.endsWith('.py');
  if(!python&&has('index.html')&&!has('package.json')&&!entry.startsWith('server.'))continue;
  labels.add(python?'Python':'Node.js');
  recipes.push({key:entry,kind:python?'python':'node',entry,port:python?8000:3000});
 }
 if(has('artisan'))recipes.push({kind:'queue',key:'laravel.queue',entry:'artisan'});
 // Never display or invoke arbitrary scripts supplied in package.json.
 if(pkg.scripts?.dev==='vite'&&dependencies.vite)recipes.push({kind:'vite',key:'npm.vite',entry:'package.json',port:5173});
 if(has('index.html')||has('index.htm'))labels.add('HTML');
 const publicFolder=dirs.has('public')&&(labels.has('Laravel')||labels.has('Symfony'))?'public':
  dirs.has('web')&&labels.has('Drupal')?'web':undefined;
 return {labels:[...labels],imageGenerator,recipes,publicFolder};
}

export async function inspectStack(p:Project){
 const root=rootOf(p),entries=await readdir(root,{withFileTypes:true});
 const files=new Set(entries.filter(i=>i.isFile()).map(i=>i.name)),dirs=new Set(entries.filter(i=>i.isDirectory()).map(i=>i.name));
 const read=async(name:string)=>files.has(name)?boundedText(path.join(root,name)).catch(()=>''):'';
 const [npm,composer,rewrite]=await Promise.all([read('package.json'),read('composer.json'),read('.htaccess')]);
 const index=rewrite.includes('127.0.0.1:7855')?await read('index.php'):'';
 return recognize(files,dirs,npm,composer,rewrite,index);
}

// Only report a count of recently dated errors, never log lines or paths.
export function recentErrors(log:string,now=Date.now(),since=0){
 let count=0;
 for(const line of log.split(/\r?\n/)){
  const match=/^\[(\w{3} \w{3} +\d{1,2} \d{2}:\d{2}:\d{2})(?:\.\d+)? (\d{4})\] \[(?:[a-z_]+:)?(?:emerg|alert|crit|error)\]/i.exec(line);
  if(!match)continue;
  const at=Date.parse(match[1]+' '+match[2]);
  if(at>=since&&at<=now&&now-at<=15*60*1000)count++;
 }
 return count;
}
export async function errorCount(dir:string,p:Project,since=0){
 const names=[p.id,...(p.localAliases||[]).map(a=>a.domain)].filter(name=>/^[a-z0-9][a-z0-9.-]{0,252}$/i.test(name));
 let count:number|undefined;
 for(const name of new Set(names)){
  try{
   const log=await boundedText(path.join(dir,'logs',name+'-error.log'),true);
   count=(count??0)+recentErrors(log,Date.now(),since);
  }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')return undefined}
 }
 return count;
}

export function linkedSchemas(p:Project){
 const env=p.profile?.env||{},local=/^(?:localhost|127\.0\.0\.1|::1)?$/i.test(env.DB_HOST?.trim()||'');
 const primary=local&&(env.DB_CONNECTION||p.profile?.databaseEngine||'mysql')==='mysql'?
  p.profile?.databaseName||env.DB_DATABASE:undefined;
 return [...new Set([primary,...(p.linkedDatabases||[]).map(d=>d.name),...(p.installedApps||[]).map(a=>a.database?.name)]
  .filter((name):name is string=>!!name))];
}

export function validGeneratorStatus(raw:string){
 const json=manifest(raw);
 return json.app==='ImageGenerator'&&json.online===true;
}
