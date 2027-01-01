import {readCheckedFile} from './safe-fs.js';
import path from 'node:path';
import {plainPath} from './removal-safety.js';

// Only direct LocalDeck alias includes, never globs, recursive includes or
// arbitrary paths. The generated vhosts are replaced, so don't read old ones.
function aliasConfigs(main:string,confDir:string){
 const configs:string[]=[];
 const includes=/^[ \t]*Include(?:Optional)?[ \t]+(["']?)conf[\\/]([a-z0-9][a-z0-9-]{0,62}\.local\.conf)\1[ \t]*(?:#.*)?$/gim;
 for(const match of main.matchAll(includes)){
  const file=plainPath(path.join(confDir,match[2]));
  try{configs.push(readCheckedFile(file,1024*1024).toString('utf8'))}
  catch(err){if((err as NodeJS.ErrnoException).code!=='ENOENT')throw err}
 }
 return configs;
}

function listeners(main:string,confDir:string,generated=''){
 const ports=new Map<number,Set<string>>();
 for(const config of [main,generated,...aliasConfigs(main,confDir)]){
  for(const line of config.split(/\r?\n/)){
   const match=line.trim().match(/^Listen\s+(?:(\*|\[[a-f0-9:.]+\]|[\d.]+):)?(\d{1,5})(?:\s+[\w.-]+)?\s*(?:#.*)?$/i);
   if(!match)continue;
   const port=Number(match[2]);
   if(port<1||port>65535)continue;
   const addresses=ports.get(port)??new Set<string>();
   addresses.add(match[1]||'*');
   ports.set(port,addresses);
  }
 }
 return ports;
}

const ascending=(a:number,b:number)=>a-b;

export function additionalListeners(main:string,confDir:string,extraPorts:Iterable<number>):string{
 const configured=listeners(main,confDir);
 const lines:string[]=[];
 for(const port of [...new Set(extraPorts)].sort(ascending)){
  const bound=configured.get(port);
  if(bound?.has('*')||bound?.has('[::]'))continue;
  if(!bound?.has('127.0.0.1')&&!bound?.has('0.0.0.0'))lines.push('Listen 127.0.0.1:'+port);
  if(!bound?.has('[::1]'))lines.push('Listen [::1]:'+port);
 }
 return lines.join('\n');
}

export function apacheListenPorts(main:string,confDir:string,generated:string):number[]{
 return [...listeners(main,confDir,generated).keys()].sort(ascending);
}
