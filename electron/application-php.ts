import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync,writeFileSync} from 'node:fs';
import {readCheckedFile,updateCheckedFile} from './safe-fs.js';
import type {AppKind} from './types.js';
import {plainPath} from './removal-safety.js';

// Work on the selected LocalDeck PHP build only. Keep the original INI intact
// as a recovery copy; do not touch global php.ini, PATH or Windows settings.
export function prepareApplicationPhp(php:string,kind:AppKind){
 const requires:Partial<Record<AppKind,string[]>>={
  joomla:['gd','fileinfo','intl','sodium','pdo_mysql'],drupal:['gd','fileinfo','intl','exif','sodium','pdo_mysql'],
  phpbb:['gd','fileinfo','intl','exif','sodium','pdo_mysql'],kanboard:['gd','fileinfo','pdo_mysql'],
  prestashop:['gd','fileinfo','intl','exif','sodium','pdo_mysql']
 };
 const expanded=["grav","dokuwiki","piwigo","yourls","osticket","woocommerce","opencart","dolibarr","matomo","humhub","flarum","laravel","symfony","mediawiki","moodle"].includes(kind);
 const needed=expanded?['mbstring','curl','mysqli','pdo_mysql','zip','gd','fileinfo','intl','exif','sodium','openssl']:requires[kind];
 if(!needed)return;
 const root=path.dirname(plainPath(php)),ini=plainPath(path.join(root,'php.ini'));
 if(!existsSync(php))throw Error('PHP-configuratie niet beschikbaar.');
 const maxIni=16*1024*1024;
 const before=readCheckedFile(ini,maxIni),source=before.toString('latin1');
 const modules=()=>{
  const text=execFileSync(php,['-c',ini,'-m'],{cwd:root,timeout:12000,windowsHide:true,encoding:'utf8',stdio:'pipe'});
  return text.toLowerCase().split(/\r?\n/);
 };
 const current=modules(),enable=needed.filter(n=>!current.includes(n));
 const limit=Number([...source.matchAll(/^\s*memory_limit\s*=\s*(\d+)M\s*$/gim)].at(-1)?.[1]);
 const time=Number([...source.matchAll(/^\s*max_execution_time\s*=\s*(\d+)\s*$/gim)].at(-1)?.[1]);
 const extend=(kind==='prestashop'||expanded)&&time>0&&time<240;
 const raise=(kind==='prestashop'||expanded)&&limit>0&&limit<512;
 const vars=Number([...source.matchAll(/^\s*max_input_vars\s*=\s*(\d+)\s*$/gim)].at(-1)?.[1]||1000);
 const inputs=kind==='moodle'&&vars<5000;
 if(!enable.length&&!raise&&!extend&&!inputs)return;
 for(const n of enable)if(!existsSync(plainPath(path.join(root,'ext','php_'+n+'.dll'))))throw Error('PHP-module ontbreekt: '+n);
 const backup=ini+'.app-'+randomUUID()+'.bak';
 writeFileSync(backup,before,{flag:'wx',mode:0o600});
 const settings=enable.map(n=>'extension='+n);
 if(raise)settings.push('memory_limit=512M');
 if(inputs)settings.push('max_input_vars=5000');
 if(extend)settings.push('max_execution_time=240');
 const next=source+'\r\n[PHP]\r\n; LocalDeck applications\r\n'+settings.join('\r\n')+'\r\n';
 // Compare and write through one checked handle, including during rollback.
 // Latin-1 keeps arbitrary bytes from an existing Windows INI unchanged.
 const replace=(expected:string,value:string)=>updateCheckedFile(ini,maxIni,current=>{
  if(current!==expected)throw Error('PHP-instellingen zijn intussen gewijzigd.');
  return value;
 },'latin1');
 const restore=()=>replace(next,source);
 replace(source,next);
 try{
  const updated=modules();
  if(!needed.every(n=>updated.includes(n)))throw Error();
 }catch{
  restore();
  throw Error('Niet alle benodigde PHP-modules konden worden gestart.');
 }
 return restore;
}
