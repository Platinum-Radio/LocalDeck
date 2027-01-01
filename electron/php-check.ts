import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {lstat,readFile,readdir} from 'node:fs/promises';
import {phpFor} from './catalog-options.js';
import {inspectStack} from './site-insights.js';
import {plainPath} from './removal-safety.js';
import {phpIniPlan,phpLocalFile} from './php-ini.js';
import type {PhpConfig,PhpScan} from './php-manager-types.js';
import type {Project,AppKind} from './types.js';

const execute=promisify(execFile);
const cliOptions=(dir:string)=>({
 cwd:dir,windowsHide:true,timeout:8500,maxBuffer:256*1024,encoding:'utf8' as const,
 env:{...process.env,PHPRC:'',PHP_INI_SCAN_DIR:'',XDEBUG_MODE:'off',XDEBUG_CONFIG:''}
});

// PHP stable versions only. Return undefined for unsupported Composer syntax,
// rather than treating an unfamiliar expression as safe or incompatible.
function numberOf(parts:number[]){
 return parts[0]*1_000_000+(parts[1]??0)*1000+(parts[2]??0);
}
function testPart(target:number,part:string){
 if(/^[*x]$/i.test(part))return true;
 const match=/^(\^|~|>=?|<=?|!=|==?)?v?(\d{1,3}(?:\.\d{1,3}){0,2})(\.[x*])?$/i.exec(part);
 if(!match)return;
 const [,op,value,wild]=match,parts=value.split('.').map(Number),n=numberOf(parts);
 if(wild){
  if(parts.length>2||op&&!['!=','=','=='].includes(op))return;
  return (target>=n&&target<n+(parts.length===1?1000000:1000))!==(op==='!=');
 }
 switch(op){
  case '>':return target>n;
  case '>=':return target>=n;
  case '<':return target<n;
  case '<=':return target<=n;
  case '!=':return target!==n;
  case '~':return target>=n&&Math.floor(target/(parts.length===3?1000:1e6))===Math.floor(n/(parts.length===3?1000:1e6));
  case '^':{
   const block=parts[0]||parts.length===1?1e6:parts[1]||parts.length===2?1000:1;
   return target>=n&&Math.floor(target/block)===Math.floor(n/block);
  }
  default:return target===n;
 }
}
export function satisfiesPhp(version:string,range:string):boolean|undefined{
 if(!/^\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$/.test(version)||!range||range.length>256)return;
 const target=numberOf(version.split('.').map(Number));
 let unknown=false;
 for(const raw of range.split(/\|{1,2}/)){
  const group=raw.trim().replace(/@(?:stable|dev|beta|RC|alpha)$/i,'');
  const dash=/^v?(\d{1,3}(?:\.\d{1,3}){0,2})\s+-\s+v?(\d{1,3}(?:\.\d{1,3}){0,2})$/.exec(group);
  if(dash){
   const upper=dash[2].split('.').map(Number);
   if(target>=numberOf(dash[1].split('.').map(Number))&&target<numberOf(upper)+[0,1e6,1000,1][upper.length])return true;
   continue;
  }
  const tests=group.replace(/([<>=!~^])\s+/g,'$1').split(/[,\s]+/).map(x=>testPart(target,x));
  if(tests.every(x=>x===true))return true;
  if(!tests.includes(false))unknown=true;
 }
 return unknown?undefined:false;
}

type Requirements={ranges:Set<string>;excluded:Set<string>;modules:Set<string>;unknown:boolean;moduleVersions:boolean};
const normal=(name:string)=>name.toLowerCase().replaceAll('-','_').replaceAll(' ','_');
function collect(data:unknown,req:Requirements,conflict=false){
 if(!data||typeof data!=='object'||Array.isArray(data))return;
 for(const [name,value] of Object.entries(data)){
  if(name.toLowerCase()==='php'){
   if(typeof value==='string'&&value.length<=256&&/^[0-9.!=<>~^|,\s*vx@+-]+$/i.test(value))(conflict?req.excluded:req.ranges).add(value.trim());
   else req.unknown=true;
  }
  if(!conflict&&/^ext-[a-z0-9_-]{1,48}$/i.test(name)){
   req.modules.add(normal(name.slice(4)));
   if(value!=='*')req.moduleVersions=true;
  }
 }
}
async function composer(root:string,req:Requirements){
 for(const file of ['composer.json','composer.lock']){
  try{
   const name=plainPath(path.join(root,file)),stat=await lstat(name);
   if(!stat.isFile()||stat.nlink!==1||stat.size>6*1024*1024){req.unknown=true;continue}
   const data=JSON.parse((await readFile(name,'utf8')).replace(/^\uFEFF/,''));
   collect(data.require,req);collect(data.conflict,req,true);collect(data.platform,req);
   if(file==='composer.lock'&&Array.isArray(data.packages)){
    for(const pkg of data.packages){
     collect(pkg?.require,req);collect(pkg?.conflict,req,true);
    }
   }
  }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')req.unknown=true}
 }
}

const cmsModules:Partial<Record<AppKind,string[]>>={
 wordpress:['mysqli'],woocommerce:['mysqli'],joomla:['json','mbstring','simplexml'],
 drupal:['dom','gd','pdo','xml','mbstring'],phpbb:['json','mbstring'],
 prestashop:['curl','gd','intl','mbstring','pdo_mysql','zip'],
 laravel:['ctype','curl','dom','fileinfo','mbstring','openssl','pdo','tokenizer','xml'],
 symfony:['ctype','iconv'],moodle:['intl','mbstring','zip']
};
const known:Record<string,AppKind>={
 WordPress:'wordpress',Laravel:'laravel',Symfony:'symfony',Joomla:'joomla',Drupal:'drupal',phpBB:'phpbb',PrestaShop:'prestashop'
};
function requirementsFit(version:string,req:Requirements){
 return ![...req.ranges].some(range=>satisfiesPhp(version,range)===false)&&
  ![...req.excluded].some(range=>satisfiesPhp(version,range)===true);
}
const minor=(v:string)=>v.split('.').slice(0,2).join('.');
async function checkRequirements(project:Project,root:string,scan:PhpScan,version:string,versions:string[],loaded:Set<string>,en:boolean){
 const req:Requirements={ranges:new Set(),excluded:new Set(),modules:new Set(),unknown:false,moduleVersions:false};
 const apps=new Map<AppKind,string>();
 const stack=await inspectStack(project);
 for(const label of stack.labels)if(Object.hasOwn(known,label))apps.set(known[label],'');
 const roots=new Set([root]);
 for(const app of project.installedApps??[]){
  if(app.kind==='nextcloud'||app.kind==='package'&&app.packageMode==='static')continue;
  apps.set(app.kind,app.version);
  if(!app.root&&/^[a-z0-9_-]{1,90}$/i.test(app.slug)&&roots.size<16)roots.add(path.join(root,app.slug));
 }
 for(const folder of roots)await composer(folder,req);
 for(const kind of apps.keys())for(const m of cmsModules[kind]??[])req.modules.add(m);
 if(apps.size)scan.notes.push((en?'Detected: ':'Herkend: ')+[...apps.keys()].join(', '));
 const conflicts=[...req.ranges].filter(range=>satisfiesPhp(version,range)===false);
 for(const range of req.excluded)if(satisfiesPhp(version,range)===true)conflicts.push('!('+range+')');
 if(conflicts.length)scan.blocked.push((en?'Composer requires PHP ':'Composer vereist PHP ')+conflicts.slice(0,5).join(' & '));
 if(req.unknown||[...req.ranges,...req.excluded].some(r=>satisfiesPhp(version,r)===undefined))scan.warnings.push(en?'Some Composer requirements could not be verified.':'Niet alle Composer-eisen konden worden gecontroleerd.');
 if(req.moduleVersions)scan.warnings.push(en?'Extension availability checked, not individual DLL versions.':'Beschikbaarheid van extensies gecontroleerd, niet de afzonderlijke DLL-versies.');
 const missing=[...req.modules].filter(m=>!loaded.has(m));
 if(missing.length)scan.blocked.push((en?'Required extensions missing: ':'Benodigde extensies ontbreken: ')+missing.slice(0,24).join(', '));
 const preferred=(v:string)=>[...apps].every(([kind,pin])=>{
  const selected=phpFor(kind,minor(v),[minor(v)],pin);
  return !selected||selected===minor(v);
 });
 if(!preferred(version))scan.warnings.push(en?'This PHP branch is outside the LocalDeck installation profile for this app.':'Deze PHP-reeks valt buiten het LocalDeck-installatieprofiel voor deze toepassing.');
 const candidates=versions.filter(v=>requirementsFit(v===scan.recommended?version:v,req)).sort((a,b)=>b.localeCompare(a,'en',{numeric:true}));
 const matches=candidates.filter(preferred);
 const choices=matches.length?matches:candidates;
 scan.recommended=choices.includes(project.phpVersion)?project.phpVersion:choices[0]??'';
 if(req.ranges.size&&!conflicts.length)scan.notes.push(en?'Composer PHP constraints checked.':'PHP-versie getoetst aan Composer.');
}

// Tokenize source only. The PHP snippet and symbol set are constant, file
// names are separate argv entries, and the output never includes source text.
// Polyfills and conditional calls are possible, so findings are advisory.
const symbolProbe=String.raw`$names=array_flip(explode(' ','mysql_connect mysql_query create_function each json_validate array_find array_find_key array_any array_all array_first array_last mb_str_pad mb_trim mb_ltrim mb_rtrim mb_strlen curl_init imagecreatefrompng mysqli_connect openssl_encrypt intl_get_error_code'));
$issues=[];$skipped=false;
foreach(array_slice($argv,1) as $index=>$file){
 $source=@file_get_contents($file,false,null,0,524289);
 if($source===false||strlen($source)>524288){$skipped=true;continue;}
 $prior=null;$pending=null;
 foreach(PhpToken::tokenize($source) as $t){
  if($t->isIgnorable())continue;
  if($pending&&$t->text==='('){$issues[$pending[0]]=$pending;if(count($issues)>=8)break 2;}
  $pending=null;
  if($t->is([T_STRING,T_NAME_FULLY_QUALIFIED])&&!$prior?->is([T_OBJECT_OPERATOR,T_NULLSAFE_OBJECT_OPERATOR,T_DOUBLE_COLON,T_FUNCTION,T_NEW])){
   $name=strtolower(ltrim($t->text,chr(92)));
   if(isset($names[$name])&&!function_exists($name))$pending=[$name,$index,$t->line];
  }
  $prior=$t;
 }
}
echo json_encode([array_values($issues),$skipped]);`;

async function symbols(root:string,php:string,flags:string[],files:string[],scan:PhpScan,en:boolean,deadline:number){
 let partial=false;
 for(let i=0;i<files.length;){
  if(Date.now()>deadline||scan.warnings.length>=12){partial=true;break}
  const batch=[files[i++]];
  while(i<files.length&&batch.length<30&&batch.join(' ').length<6000)batch.push(files[i++]);
  try{
   const {stdout}=await execute(php,[...flags,'-d','memory_limit=128M','-r',symbolProbe,'--',...batch],cliOptions(path.dirname(php)));
   const [issues,skipped]=JSON.parse(stdout);
   if(skipped)partial=true;
   for(const [name,index,line] of issues){
    if(scan.warnings.length>=12)break;
    scan.warnings.push(path.relative(root,batch[index])+':'+line+' · '+name+'() '+
     (en?'not built in or loaded; check polyfills.':'niet ingebouwd of geladen; controleer polyfills.'));
   }
  }catch{partial=true;break}
 }
 if(partial)scan.warnings.push(en?'Function review incomplete (limit per file: 512 KB).':'Functiecontrole onvolledig (limiet per bestand: 512 KB).');
}

// Only lint, never include the project's files or load its .user.ini. Short
// checks cover the entry points; the explicit scan covers bounded source trees.
async function syntax(root:string,php:string,flags:string[],scan:PhpScan,version:string,deep:boolean,en:boolean){
 const files:string[]=[];
 let folders=0,partial=false;
 const deadline=Date.now()+(deep?45000:6500);
 async function walk(dir:string,level=0){
  if(++folders>1500||level>20||Date.now()>deadline){partial=true;return}
  const children=await readdir(plainPath(dir),{withFileTypes:true});
  for(const entry of children){
   if(!entry.isFile()||entry.name.startsWith('.')||!/\.(?:php\d*|phtml|inc)$/i.test(entry.name))continue;
   if(!deep&&!/^(?:index|app|bootstrap|config|wp-config|autoload)\.php$/i.test(entry.name))continue;
   if(files.length>=(deep?1500:12)){partial=true;return}
   const file=plainPath(path.join(dir,entry.name)),st=await lstat(file);
   if(!st.isFile()||st.nlink!==1||st.size>8*1024*1024){partial=true;continue}
   files.push(file);
  }
  for(const entry of children){
   if(!entry.isDirectory()||entry.name.startsWith('.')||/^(?:node_modules|vendor|storage|cache)$/i.test(entry.name))continue;
   if(!deep&&(level>0||!/^(?:public|web|www|htdocs)$/i.test(entry.name)))continue;
   if(files.length>=(deep?1500:12)||folders>1500||Date.now()>deadline){partial=true;return}
   await walk(path.join(dir,entry.name),level+1);
  }
 }
 await walk(root);
 const batch=numberOf(version.split('.').map(Number))>=8_003_000;
 async function lint(items:string[]):Promise<void>{
  const args=[...flags,'-d','display_errors=1','-d','log_errors=0','-d','error_reporting=-1','-d','memory_limit=128M','-l',...items];
  try{
   const {stdout,stderr}=await execute(php,args,cliOptions(path.dirname(php)));
   if((stdout.match(/^No syntax errors detected in /gm)??[]).length!==items.length)throw Error();
   const diagnostics=(stdout+'\n'+stderr).match(/^(?:PHP )?(?:Deprecated|Warning|Notice):.*? on line \d+/gmi);
   if(diagnostics?.length&&scan.warnings.length<10){
    const file=items.find(f=>diagnostics[0].includes(f));
    const line=diagnostics[0].match(/ on line (\d+)$/i)?.[1];
    scan.warnings.push((en?'PHP warning or deprecation: ':'PHP-waarschuwing of verouderde code: ')+path.relative(root,file??items[0])+(line?':'+line:''));
   }
   scan.checked+=items.length;
  }catch(e){
   if(items.length>1){
    for(const f of items){
     if(scan.blocked.length>=12||Date.now()>deadline){partial=true;break}
     await lint([f]);
    }
    return;
   }
   const result=e as {stdout?:string;stderr?:string};
   const line=(String(result.stdout)+'\n'+String(result.stderr)).match(/on line (\d+)/i)?.[1];
   scan.blocked.push((en?'PHP lint failed: ':'PHP-syntaxcontrole mislukt: ')+path.relative(root,items[0])+(line?':'+line:''));
   scan.checked++;
  }
 }
 for(let i=0;i<files.length;){
  if(scan.blocked.length>=12||Date.now()>deadline){partial=true;break}
  const items=[files[i++]];
  while(batch&&i<files.length&&items.length<24&&items.join(' ').length<6000)items.push(files[i++]);
  await lint(items);
 }
 if(partial)scan.warnings.push(en?'Scan incomplete: file, size or time limit reached.':'Scan onvolledig: bestands-, grootte- of tijdlimiet bereikt.');
 if(deep)await symbols(root,php,flags,files,scan,en,deadline);
 scan.notes.push(deep?(en?'Static syntax and function checks, excluding vendor, cache and storage.':'Statische syntax- en functiecontrole, zonder vendor, cache en storage.'):(en?'Quick check: PHP entry points only.':'Snelle controle: alleen PHP-startbestanden.'));
}

export async function checkPhp(dir:string,project:Project,config:PhpConfig,versions:string[],deep:boolean,en:boolean):Promise<PhpScan>{
 const plan=phpIniPlan(dir,config);
 const result:PhpScan={blocked:[],warnings:[],notes:[],recommended:config.version,checked:0,
  extensions:plan.inventory,xdebugAvailable:!!plan.xdebug};
 if(plan.missing.length)result.blocked.push((en?'Missing DLLs: ':'Ontbrekende DLL’s: ')+plan.missing.join(', '));
 const php=path.join(dir,'php.exe'),root=plainPath(project.path);
 if(!phpLocalFile(php)||!phpLocalFile(path.join(dir,'php-cgi.exe'))){
  result.recommended='';
  result.blocked.push(en?'Missing PHP CLI or FastCGI.':'PHP CLI of FastCGI ontbreekt.');
  return result;
 }
 const shortTags=plan.ini.match(/^short_open_tag=(?:on|1)$/im)?'On':'Off';
 const flags=['-n','-d','short_open_tag='+shortTags,'-d','extension_dir='+plan.ext,...plan.modules.flatMap(m=>['-d',m])];
 let version:string|undefined;
 const loaded=new Set<string>();
 try{
  const [build,probe]=await Promise.all([
   execute(php,['-n','-v'],cliOptions(dir)),
   execute(php,[...flags,'-m'],cliOptions(dir))
  ]);
  version=/^PHP (\d+\.\d+\.\d+)\s/.exec(build.stdout)?.[1];
  if(!version||!(version===config.version||minor(version)===config.version))throw Error();
  result.notes.push('PHP '+version);
  for(const line of probe.stdout.split(/\r?\n/)){
   if(/^[a-z][a-z0-9_ -]{0,50}$/i.test(line))loaded.add(normal(line));
  }
  if(!loaded.has('core'))throw Error();
  const failed=plan.inventory.filter(item=>item.enabled&&item.available&&!loaded.has(item.name)).map(m=>m.name);
  if(config.xdebug&&plan.xdebug&&!loaded.has('xdebug')){failed.push('xdebug');result.xdebugAvailable=false}
  if(failed.length||/warning|unable to load|fatal error/i.test(probe.stderr+probe.stdout)){
   result.blocked.push((en?'Unable to load extensions':'Extensies laden mislukt')+(failed.length?': '+failed.join(', '):'.'));
  }
 }catch{
  result.recommended='';
  result.blocked.push(en?'Cannot verify the selected PHP build.':'De gekozen PHP-build kon niet worden gecontroleerd.');
  return result;
 }
 await checkRequirements(project,root,result,version,versions,loaded,en);
 await syntax(root,php,flags,result,version,deep,en);
 if(result.blocked.length&&result.recommended===config.version)result.recommended='';
 return result;
}
