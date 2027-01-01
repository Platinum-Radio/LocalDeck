import path from 'node:path';
import {existsSync,renameSync,mkdirSync,writeFileSync,unlinkSync} from 'node:fs';
import {readCheckedFile} from './safe-fs.js';
import {randomUUID,createHash} from 'node:crypto';
import {plainPath} from './removal-safety.js';
import type {Project} from './types.js';
import type {PhpConfig} from './php-manager-types.js';
import {buildPhpIni} from './php-ini.js';

export const phpKey=(v:string)=>/^8\.\d{1,2}(?:\.\d{1,3})?$/.test(v);
export function managerDir(root:string,id:string){
 if(!/^[a-z0-9][a-z0-9_-]{0,99}$/i.test(id))throw Error('PHP Manager: project-ID.');
 return plainPath(path.join(root,'php-manager','sites',id));
}
export function atomicText(file:string,content:string){
 const target=plainPath(file);
 try{if(readCheckedFile(target,16*1024*1024).toString('utf8')===content)return}
 catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
 const tmp=target+'.'+randomUUID()+'.tmp';
 writeFileSync(tmp,content,{flag:'wx'});
 try{renameSync(tmp,target)}catch(error){unlinkSync(tmp);throw error}
}
const slash=(s:string)=>s.replaceAll('\\','/');
function confPath(value:string){
 if(/["'\x00-\x1f$%]/.test(value))throw Error('PHP Manager: ongeldig pad.');
 return slash(value);
}
export function siteIni(root:string,id:string,version:string){
 if(!phpKey(version))throw Error('PHP Manager: ongeldige versie.');
 return path.join(managerDir(root,id),version+'.ini');
}
export function activatePhp(root:string,id:string,version:string,dir:string,cfg?:PhpConfig){
 const site=managerDir(root,id),ini=siteIni(root,id,version);
 mkdirSync(site,{recursive:true});
 if(cfg)atomicText(ini,buildPhpIni(dir,cfg));
 atomicText(path.join(site,'active'),version+(cfg?':custom':''));
}
// Apache reads a private selector per request. A selector can only select
// registered handlers, not a path or a command.
export function managerHandlers(site:string,versions:{version:string;dir:string}[]){
 const rules:string[]=[],branches:string[]=[];
 const marker=confPath(site)+'/active';
 for(const {version,dir} of versions){
  if(!phpKey(version))throw Error('PHP Manager: version.');
  const folder=confPath(dir);
  rules.push(`<Directory "${folder}">
 Options ExecCGI
 <Files "php-cgi.exe">
  Require local
 </Files>
</Directory>`);
  for(const custom of [false,true]){
   const handler='ldphp-'+version.replaceAll('.','-')+(custom?'-custom':'');
   const url='/__'+handler+'__/php-cgi.exe';
   const condition=branches.length?'ElseIf':'If';
   const check=`file('${marker}') == '${version}${custom?':custom':''}'`;
   rules.push(`ScriptAlias ${url} "${folder}/php-cgi.exe"
<Location "${url}">
 Require local
 SetEnv PHP_INI_SCAN_DIR ""
 SetEnv PHPRC "${custom?confPath(site)+'/'+version+'.ini':folder}"
</Location>
Action ${handler} "${url}"`);
   branches.push(` <${condition} "${check}">
  SetHandler ${handler}
 </${condition}>`);
  }
 }
 return `Alias "/__ld_runtime.php" "${confPath(site)}/probe.php"
<Directory "${confPath(site)}">
 AllowOverride None
 Require local
</Directory>
`+rules.join('\n')+`\n<FilesMatch "(?i)\\.php$">
${branches.join('\n')}
 <Else>
  Require all denied
 </Else>
</FilesMatch>\n`;
}
const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
export function installSiteHandlers(root:string,p:Project,versions:{version:string;dir:string}[]){
 const site=managerDir(root,p.id),file=path.join(site,'handlers.conf');
 const include=`Include "${confPath(file)}"`;
 const current=versions.find(v=>v.version===p.phpVersion);
 if(!current)throw Error('PHP '+p.phpVersion+' ontbreekt.');
 mkdirSync(site,{recursive:true});
 atomicText(path.join(site,'probe.php'),"<?php header('Content-Type: text/plain'); header('Cache-Control: no-store'); echo 'LocalDeck:',PHP_VERSION,':',ini_get('memory_limit');");
 atomicText(file,managerHandlers(site,versions));
 activatePhp(root,p.id,p.phpVersion,current.dir,p.phpConfig);
 // Older local aliases have an independent, fingerprinted Apache fragment.
 for(const a of p.localAliases??[]){
  if(!/^[a-z0-9][a-z0-9-]{0,62}\.local$/.test(a.domain))continue;
  const conf=plainPath(path.join(root,'apache','conf',a.domain+'.conf'));
  if(!existsSync(conf))continue;
  const src=readCheckedFile(conf,16*1024*1024).toString('utf8');
  if(src.includes(include)||digest(src)!==a.configHash)continue;
  const block=/^[ \t]*ScriptAlias \/__localdeck_php__\/ "[^"\n]+"\s*<Directory "[^"\n]+">\s*Options ExecCGI\s*Require (?:ip 127\.0\.0\.1 ::1|all granted)\s*<\/Directory>\s*AddHandler ([\w-]+) \.php[ \t]*\r?$/gm;
  const matches=[...src.matchAll(block)];
  if(matches.length!==1)continue;
  const old=matches[0][1],after=src.replace(block,()=>`    ${include}`);
  const updated=after.replace(new RegExp('^[ \\t]*Action '+old+' "/__localdeck_php__/php-cgi\\.exe"[ \\t]*\\r?$','m'),'');
  if(updated===after)continue;
  const saved=path.join(site,a.domain+'.before-php.conf');
  if(!existsSync(saved))atomicText(saved,src);
  if(readCheckedFile(conf,16*1024*1024).toString('utf8')!==src)throw Error('Apache-configuratie gewijzigd.');
  atomicText(conf,updated);
  a.configHash=digest(updated);
 }
 return include;
}
