import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {existsSync, lstatSync, realpathSync, readFileSync, readdirSync, writeFileSync, renameSync, unlinkSync, linkSync, mkdirSync} from 'node:fs';
import type {Project} from './types.js';

export const fileLimit=512*1024;
const textExtension=/\.(?:php[34578]?|phtml|py|html?|css|scss|less|sass|[cm]?[jt]sx?|vue|svelte|sql|md|txt|xml|json|ya?ml|ini|twig|blade|csv|toml|graphql|conf|map)$/i;
const databaseExtension=/\.(sqlite3?|db)$/i;
const privateName=/^(?:wp-config\.php|auth\.json|credentials(?:\..*)?|secrets?(?:\..*)?|private(?:\..*)?|id_(rsa|ed25519)|node_modules|vendor|\.git|\.svn|\.hg|\.idea|\.vscode|\.env.*|\.localdeck.*|\.user\.ini|\.htpasswd)$/i;
export const hash=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
export const dbFile=(s:string)=>databaseExtension.test(s);
function fail(reason='Unsafe project path / Ongeldig projectpad'):never{throw Error(reason)}
const reserved=/^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*|$)/i;
export function segments(file:unknown,allowEmpty=false){
 if(typeof file!=='string'||file.length>1024)fail();
 if(!file&&allowEmpty)return [];
 const parts=file.split('/');
 if(parts.length>32||parts.some(s=>!s||s.length>235||s.startsWith('.')||/[.| ]$/.test(s)||reserved.test(s)||privateName.test(s)||/[\x00-\x1f\\:*?<>"|~]/.test(s)))fail();
 return parts;
}
function noAlias(p:string){
 const stat=lstatSync(p);
 if(stat.isSymbolicLink()||(!stat.isDirectory()&&(!stat.isFile()||stat.nlink!==1)))fail();
 if(path.relative(realpathSync.native(p),path.resolve(p))!=='')fail();
 return stat;
}
export function rootOf(project:Project){
 const root=path.resolve(project.path);
 if(!path.isAbsolute(project.path)||root===path.parse(root).root||root.startsWith('\\\\')||!noAlias(root).isDirectory())fail();
 return root;
}
export function checked(root:string,file:unknown,kind:'file'|'dir'|'db'|'new'='file'){
 const parts=segments(file,kind==='dir');
 let target=root;
 for(let i=0;i<parts.length;i++){
  target=path.join(target,parts[i]);
  if(i<parts.length-1||kind==='dir'){if(!noAlias(target).isDirectory())fail();continue}
  if(!(kind==='db'?databaseExtension:textExtension).test(parts[i]))fail('Unsupported file / Dit bestandstype wordt niet ondersteund.');
  if(kind==='new'){if(existsSync(target))fail('Already exists / Bestand bestaat al.');continue}
  const stat=noAlias(target);
  if(!stat.isFile()||(kind!=='db'&&stat.size>fileLimit))fail('Text files up to 512 KiB / Tekstbestanden tot 512 KiB.');
 }
 return target;
}
function decode(b:Buffer){
 if(b.length>fileLimit||b.includes(0))fail('Not a small text file / Geen klein tekstbestand.');
 const source=b.toString('utf8');
 if(!Buffer.from(source).equals(b))fail('Only UTF-8 / Alleen UTF-8.');
 return {text:source.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n'),crlf:source.includes('\r\n'),bom:source.startsWith('\uFEFF'),rev:hash(b)};
}
export function listFiles(root:string,dir:unknown){
 const folder=checked(root,dir,'dir'),items=[];
 let truncated=false;
 for(const entry of readdirSync(folder,{withFileTypes:true})){
  if(items.length>=1200){truncated=true;break}
  const file=dir?String(dir)+'/'+entry.name:entry.name;
  try{
   segments(file);
   if(entry.isSymbolicLink())continue;
   if(entry.isDirectory())items.push({file,name:entry.name,kind:'dir'});
   else if(entry.isFile()&&(textExtension.test(entry.name)||dbFile(entry.name)))items.push({file,name:entry.name,kind:dbFile(entry.name)?'db':'file'});
  }catch{continue}
 }
 return {items:items.sort((a,b)=>Number(b.kind==='dir')-Number(a.kind==='dir')||a.name.localeCompare(b.name)),truncated};
}
export function readText(root:string,file:unknown){
 return decode(readFileSync(checked(root,file)));
}
export function saveText(root:string,file:unknown,content:unknown,revision:unknown,newFile=false){
 if(typeof content!=='string'||content.includes('\0')||Buffer.byteLength(content)>fileLimit)fail('Invalid text or over 512 KiB / Ongeldige tekst of meer dan 512 KiB.');
 const target=checked(root,file,newFile?'new':'file');
 const prev=newFile?undefined:readText(root,file);
 if(prev&&prev.rev!==revision)fail('Changed on disk — reload before saving / Bestand extern gewijzigd; herlaad eerst.');
 const next=Buffer.from((prev?.bom?'\uFEFF':'')+(prev?.crlf?content.replace(/\r?\n/g,'\r\n'):content));
 const parsed=decode(next);
 // Sibling temporary file allows an atomic replacement. Never overwrite the contents of a linked inode.
 const temp=path.join(path.dirname(target),'.ld-'+randomUUID()+'.tmp');
 writeFileSync(temp,next,{flag:'wx',mode:0o600,flush:true});
 try{
  if(newFile){checked(root,file,'new');linkSync(temp,target)}
  else{
   if(readText(root,file).rev!==revision)fail('Conflict: changed on disk / Bestand extern gewijzigd.');
   renameSync(temp,target);
  }
 }finally{if(existsSync(temp))unlinkSync(temp)}
 return parsed;
}
export async function searchFiles(root:string,query:unknown,onlyDb=false){
 if(!onlyDb&&(typeof query!=='string'||!query.trim()||query.length>256||/[\r\n]/.test(query)))fail('Search for a single line / Zoek op één regel.');
 const hits:{file:string;line:number;snippet:string;rev:string}[]=[];
 const queue=[''];let seen=0,totalBytes=0,truncated=false;
 search:while(queue.length){
  const dir=queue.shift()!;
  let listing;
  try{listing=listFiles(root,dir)}catch{continue}
  if(listing.truncated)truncated=true;
  for(const entry of listing.items){
   if(++seen>3000||totalBytes>24*1024*1024||hits.length>=120){truncated=true;break search}
   if(seen%30===0)await new Promise<void>(r=>setImmediate(r));
   if(entry.kind==='dir'){queue.push(entry.file);continue}
   if(onlyDb){if(entry.kind==='db')hits.push({file:entry.file,line:0,snippet:'',rev:''});continue}
   if(entry.kind!=='file')continue;
   try{
    const {text,rev}=readText(root,entry.file);totalBytes+=Buffer.byteLength(text);
    const index=text.indexOf(String(query));
    if(index<0)continue;
    const before=text.slice(0,index),line=1+(before.match(/\n/g)?.length||0);
    hits.push({file:entry.file,line,rev,snippet:text.slice(Math.max(before.lastIndexOf('\n')+1,index-45),index+95).split('\n')[0].trim()});
   }catch{continue}
  }
 }
 return {hits,truncated,seen};
}
export function systemTool(candidates:string[]){
 for(const p of candidates){
  // Git for Windows commonly hard-links its launchers. These fixed install paths
  // are for execution only; project files still require a unique inode.
  try{if(path.isAbsolute(p)&&existsSync(p)&&lstatSync(p).isFile()&&path.relative(realpathSync.native(p),path.resolve(p))==='')return p}catch{continue}
 }
 return '';
}
const program=process.env.ProgramFiles||'C:\\Program Files';
export async function gitDifference(root:string,file:unknown){
 checked(root,file);
 const git=systemTool([path.join(program,'Git','cmd','git.exe'),path.join(program,'Git','bin','git.exe')]);
 if(!git)fail('Git for Windows not found / Git voor Windows ontbreekt.');
 const dotGit=path.join(root,'.git');
 if(!existsSync(dotGit)||!noAlias(dotGit).isDirectory())fail('No Git repository in project / Geen Git-repository in de projectmap.');
 const clean={SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,PATH:path.dirname(git),GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0',GIT_PAGER:'cat',GIT_NO_LAZY_FETCH:'1'};
 const run=(args:string[],cwd:string)=>promisify(execFile)(git,['--no-pager','-c','core.fsmonitor=false','-c','core.hooksPath=NUL',...args],{cwd,env:clean,encoding:'utf8',timeout:8500,maxBuffer:2*1024*1024,windowsHide:true});
 // Only read the committed blob. Avoid a working-tree diff that could run a repository-defined clean filter.
 let head='';
 try{head=(await run(['cat-file','blob','HEAD:'+file],root)).stdout}catch(error){
   if(!/does not exist in|exists on disk, but not in|invalid object name 'HEAD'/i.test(String((error as {stderr?:string}).stderr)))fail('Cannot read Git HEAD / Git HEAD niet leesbaar.');
 }
 return {summary:lineChanges(head.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n'),readText(root,file).text)};
}
// Bounded lookahead keeps large or generated files from freezing the main process.
export function lineChanges(left:string,right:string){
 const a=left?left.split('\n'):[],b=right?right.split('\n'):[];
 const lines:{kind:'remove'|'add';line:number;value:string}[]=[];
 let i=0,j=0;
 while((i<a.length||j<b.length)&&lines.length<500){
  if(i<a.length&&j<b.length&&a[i]===b[j]){i++;j++;continue}
  let da=0,db=0;
  outer:for(let distance=1;distance<=30;distance++){
   for(let p=0;p<=distance;p++){
    const q=distance-p;
    if(i+p<a.length&&j+q<b.length&&a[i+p]===b[j+q]){da=p;db=q;break outer}
   }
  }
  if(!da&&!db){da=Number(i<a.length);db=Number(j<b.length)}
  for(let n=0;n<da;n++)lines.push({kind:'remove',line:i+1,value:a[i++].slice(0,600)});
  for(let n=0;n<db;n++)lines.push({kind:'add',line:j+1,value:b[j++].slice(0,600)});
 }
 return {lines,truncated:i<a.length||j<b.length};
}
export function privateFolder(data:string,project:Project){
 const folder=path.join(data,'workbench',hash(project.id).slice(0,24));
 for(const dir of [path.join(data,'workbench'),folder]){
  if(!existsSync(dir))mkdirSync(dir);
  if(!noAlias(dir).isDirectory())fail();
 }
 return folder;
}
