import path from 'node:path';
import {existsSync,readFileSync,lstatSync,renameSync,mkdirSync,writeFileSync} from 'node:fs';
import {createHash,randomUUID,X509Certificate} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import type {Project} from './types.js';
import {localRouteMatches,loopbackHost} from './alias-route.js';
import {plainPath,treeIdentity} from './removal-safety.js';
import {projectAlias} from './site-address.js';
import {requiresHostsEntry} from './project-domain.js';
const execute=promisify(execFile);
const digest=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex');
const read=(file:string)=>readFileSync(plainPath(file),'utf8');
const hostfile=()=>path.join(process.env.SystemRoot||'C:\\Windows','System32','drivers','etc','hosts');
export type RenameUndo=()=>void|Promise<void>;
export type HostRunner=(args:string[])=>Promise<string>;
type HostChange={old:string[];next:string};
export type Routes=ReturnType<typeof inspectRoutes>;
export function hostPlan(source:string,old:string[],next:string){
 if(!old.length||old.length===1&&old[0]===next)return;
 if(old.includes(next)||old.some(name=>!loopbackHost(source,name)))throw Error('Controleer de lokale domeinkoppelingen in Windows.');
 for(const line of source.split(/\r?\n/)){
  const [addr,...names]=line.split('#')[0].trim().toLowerCase().split(/\s+/);
  if(names.includes(next))throw Error('Het nieuwe domein bestaat al in het Windows-hostsbestand.');
  if(names.some(n=>old.includes(n))&&(names.length!==1||!['127.0.0.1','::1'].includes(addr)))throw Error('Een bestaande hostsregel is gedeeld.');
 }
 return {old,next};
}
export function inspectRoutes(root:string,before:Project,after:Project,hostsMode:boolean){
 const old=(before.localAliases||[]).map(a=>a.domain);
 const target=after.localAliases?.[0]?.domain;
 const conf=plainPath(path.join(root,'apache','conf'));
 const mainFile=path.join(conf,'httpd-localdeck.conf');
 const main=read(mainFile);
 const cert=plainPath(path.join(root,'certs','projects',before.id));
 const issue=before.secure&&before.domain!==after.domain&&existsSync(path.join(cert,'certificate.pem'));
 if(issue)treeIdentity(cert);
 const changeAlias=!!target&&!old.includes(target);
 const hostChanges:HostChange[]=[];
 const changePrimary=before.domain!==after.domain&&requiresHostsEntry(before.domain,hostsMode);
 const hosts=changeAlias||changePrimary?readFileSync(hostfile()):Buffer.alloc(0);
 let nextConf='',nextMain=main,modified=false;
 const oldFiles:{file:string;hash:string;ssl:string}[]=[];
 if(changeAlias){
  const primary=projectAlias(before)||old[0];
  const destination=plainPath(path.join(conf,target+'.conf'));
  if(existsSync(destination)||existsSync(plainPath(path.join(root,'certs',target)))||main.toLowerCase().includes('conf/'+target+'.conf'))throw Error('Er bestaat al een lokaal domein of certificaat met deze naam.');
  for(const name of old){
   if(!/^[a-z0-9][a-z0-9-]{0,62}\.local$/.test(name))throw Error('Ongeldig lokaal domein.');
   const file=plainPath(path.join(conf,name+'.conf')),source=read(file);
   const names=Array.from(source.matchAll(/^\s*ServerName\s+(\S+)/gmi));
   if(!localRouteMatches(source,main,before,name)||!names.length||names.some(m=>m[1]!==name)||/^\s*ServerAlias\s/im.test(source)||lstatSync(file).nlink!==1)
    throw Error('Niet-eigen of gedeelde Apache-koppeling: '+name);
   const ssl=plainPath(path.join(root,'certs',name));
   treeIdentity(ssl);
   oldFiles.push({file,hash:digest(source),ssl});
   if(digest(source)!==before.localAliases?.find(a=>a.domain===name)?.configHash)modified=true;
   const pattern=new RegExp('^([ \\t]*Include(?:Optional)?[ \\t]+"?conf/)'+name.replace('.','\\.')+'(\\.conf"?[ \\t]*)\\r?$','gmi');
   if((main.match(pattern)||[]).length!==1)throw Error('Controleer de Apache Include-regels.');
   nextMain=nextMain.replace(pattern,part=>name===primary?part.replace(name,target):'');
   if(name===primary){
    const from=before.path.replaceAll('\\','/'),to=after.path.replaceAll('\\','/');
    const escape=(s:string)=>s.replace(/[.*+?^\x24{}()|[\]\\]/g,'\\$&');
    nextConf=source.replace(new RegExp(escape(from)+'(?=/|"|\\s|$)','gi'),()=>to)
      .replaceAll(name,target);
    if(before.siteDataDirectory&&after.siteDataDirectory){
     nextConf=nextConf.replace(new RegExp('/data/'+escape(before.siteDataDirectory)+'(?=/|"|\\s|$)','gi'),()=>'/data/'+after.siteDataDirectory);
    }
    if(!localRouteMatches(nextConf,nextMain,after,target))throw Error('De Apache-koppeling kan niet veilig worden aangepast.');
   }else if(/^\s*Listen\s+/im.test(source))throw Error('De tweede domeinkoppeling beheert eigen luisterpoorten.');
  }
  after.localAliases=[{domain:target,configHash:digest(nextConf)}];
  const change=hostPlan(hosts.toString('utf8'),old,target);if(change)hostChanges.push(change);
 }
 if(changePrimary){
  const change=hostPlan(hosts.toString('utf8'),[before.domain],after.domain);if(change)hostChanges.push(change);
 }
 return {cert,issue,oldFiles,mainFile,nextMain,mainHash:digest(main),conf,nextConf,hostChanges,hostHash:digest(hosts),modified};
}
export function keepMove(from:string,to:string,undo:RenameUndo[]){
 if(from===to)return;
 plainPath(from);plainPath(to);
 if(!existsSync(from)||existsSync(to))throw Error('Bron ontbreekt of de doelnaam is al bezet: '+path.basename(to));
 renameSync(from,to);
 undo.push(()=>{
  if(existsSync(plainPath(from)))throw Error('De oorspronkelijke naam is inmiddels bezet.');
  renameSync(plainPath(to),from)
 });
}
export async function newLeaf(root:string,dir:string,name:string,id?:string){
 mkdirSync(dir);
 const cert=path.join(dir,'certificate.pem'),key=path.join(dir,'private-key.pem');
 try{
  const tool=plainPath(path.join(root,'tools','mkcert.exe'));
  const ca=(await execute(tool,['-CAROOT'],{windowsHide:true,timeout:10000,cwd:root})).stdout.trim();
  if(!path.isAbsolute(ca)||!existsSync(plainPath(path.join(ca,'rootCA-key.pem'))))throw Error();
  const issuer=new X509Certificate(readFileSync(plainPath(path.join(ca,'rootCA.pem'))));
  await execute(tool,['-cert-file',cert,'-key-file',key,name],
   {windowsHide:true,timeout:25000,cwd:root});
  const leaf=new X509Certificate(readFileSync(cert));
  if(!leaf.checkHost(name)||!leaf.verify(issuer.publicKey))throw Error();
  if(id)writeFileSync(path.join(dir,'certificate.json'),JSON.stringify({
   projectId:id,domain:name,generatedAt:new Date().toISOString(),renewAfter:new Date(Date.now()+450*86400000).toISOString()
  }),{flag:'wx'})
 }catch{throw Error('Lokaal SSL-certificaat kon niet worden gemaakt. Controleer mkcert en de bestaande lokale CA.')}
}
export async function applyRoutes(root:string,plan:Routes,after:Project,dir:string,undo:RenameUndo[],hosts:HostRunner){
 const target=after.localAliases?.[0]?.domain;
 if(plan.issue){
  const fresh=path.join(dir,'next-project-ssl');
  await newLeaf(root,fresh,after.domain,after.id);
  keepMove(plan.cert,path.join(dir,'project-ssl'),undo);
  keepMove(fresh,plan.cert,undo);
 }
 if(plan.nextConf&&target){
  const fresh=path.join(dir,'next-alias-ssl');
  await newLeaf(root,fresh,target);
  const updated=path.join(dir,'next-main.conf'),alias=path.join(dir,'next-site.conf');
  writeFileSync(updated,plan.nextMain,{flag:'wx'});
  writeFileSync(alias,plan.nextConf,{flag:'wx'});
  if(plan.mainHash!==digest(read(plan.mainFile)))throw Error('Apache is gewijzigd.');
  for(const entry of plan.oldFiles){
   if(entry.hash!==digest(read(entry.file)))throw Error('Lokale koppeling is gewijzigd.');
   keepMove(entry.file,path.join(dir,path.basename(entry.file)),undo);
   if(existsSync(entry.ssl))keepMove(entry.ssl,path.join(dir,'ssl-'+path.basename(entry.ssl)),undo);
  }
  keepMove(fresh,path.join(root,'certs',target),undo);
  keepMove(alias,path.join(plan.conf,target+'.conf'),undo);
  keepMove(plan.mainFile,path.join(dir,'original-main.conf'),undo);
  keepMove(updated,plan.mainFile,undo);
 }
 let hash=plan.hostHash;
 for(const {old,next} of plan.hostChanges){
  const args=['-Ticket',randomUUID(),'-ExpectedHash',hash,'-OldNames',old.join(','),'-NewName',next];
  await hosts(args);
  undo.push(async()=>{await hosts([...args,'-Undo'])});
  const data=readFileSync(hostfile());
  if(!loopbackHost(data.toString('utf8'),next))throw Error('Nieuwe host is niet ingesteld.');
  hash=digest(data);
 }
}
export async function testApache(root:string){
 try{
  await execute(plainPath(path.join(root,'apache','bin','httpd.exe')),['-t','-f',path.join(root,'apache','conf','httpd-localdeck.conf')],
   {windowsHide:true,timeout:12000,cwd:path.join(root,'apache')})
 }catch{throw Error('De Apache-configuratie is niet geldig.')}
}
