import path from 'node:path';
import {readdir,lstat,realpath} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {compareVersions} from './versions.js';
import {validProjectDomain} from './project-domain.js';

export function zipVersion(name:string,hash:string,current:string){
 const match=/^LocalDeck-((?:0|[1-9]\d{0,6})\.(?:0|[1-9]\d{0,6})\.(?:0|[1-9]\d{0,6}))-Windows-x64\.zip$/i.exec(path.basename(name));
 if(!match||!/^[a-f0-9]{64}$/i.test(hash))throw Error('Kies de originele LocalDeck ZIP en controleer de SHA-256.');
 if(compareVersions(match[1],current)<=0)throw Error('Kies een nieuwere versie.');
 return match[1];
}
export function localOrigins(url:string,aliases:string[]){
 const base=new URL(url);
 if(!validProjectDomain(base.hostname)||!['http:','https:'].includes(base.protocol)||base.username||base.password)throw Error('Onbekend lokaal adres.');
 const allowed=new Set([base.origin]);
 for(const alias of aliases){
  if(validProjectDomain(alias)){
   allowed.add('https://'+alias.toLowerCase());allowed.add('http://'+alias.toLowerCase());
  }
 }
 return allowed;
}
export function validOrigin(url:string,allowed:Set<string>){
 try{const u=new URL(url);return !u.username&&!u.password&&allowed.has(u.origin)}catch{return false}
}
export function localDomain(domain:string){
 const normalized=domain.trim().toLowerCase();
 if(!validProjectDomain(normalized))throw Error('Kies een lokale naam met .localhost, .local of .test');
 return normalized;
}
export function score(input:{ok:boolean;https:boolean;ms:number;folder:boolean;database:boolean;php:boolean}){
 return (input.folder?15:0)+(input.ok?35:0)+(input.ok&&input.https?15:0)+(input.ok&&input.ms<800?10:0)+(input.database?15:0)+(input.php?10:0);
}
const exec=promisify(execFile);
export async function comparePhp(folder:string,runtimeDir:string,versions:string[],stop:()=>boolean=()=>false){
 if((await lstat(folder)).isSymbolicLink()||path.resolve(await realpath(folder)).toLowerCase()!==path.resolve(folder).toLowerCase())throw Error('Geen mapkoppelingen.');
 const files:string[]=[];
 let folders=0;
 const walk=async(dir:string)=>{
  if(++folders>5000||stop())throw Error('Scan afgebroken.');
  for(const item of await readdir(dir,{withFileTypes:true})){
   if(item.name.startsWith('.')||item.isSymbolicLink()||['vendor','node_modules','cache','storage'].includes(item.name))continue;
   const file=path.join(dir,item.name);
   if(item.isDirectory())await walk(file);
   else if(item.isFile()&&/\.(php|phtml|inc)$/i.test(item.name)){
    if(files.length>=1500||(await lstat(file)).size>8*1024*1024)throw Error('Scanlimiet: 1500 PHP-bestanden, maximaal 8 MB per bestand.');
    files.push(file)
   }
  }
 };
 await walk(folder);
 if(!files.length)throw Error('Geen PHP-bronbestanden gevonden.');
 const results=[];
 for(const version of new Set(versions)){
  if(!/^8\.[2-6]$/.test(version))continue;
  const binary=path.join(runtimeDir,version==='8.5'?'php':'php-'+version,'php.exe');
  const errors:string[]=[];
  let checked=0;
  try{
   const info=await exec(binary,['-n','-v'],{windowsHide:true,timeout:6000,cwd:runtimeDir});
   if(!info.stdout.startsWith('PHP '+version+'.'))throw Error();
  }catch{results.push({version,checked,errors:['Geen passende PHP CLI']});continue}
  // PHP 8.3+ can lint a batch. No site code, php.ini, Composer or database is invoked.
  for(let i=0;i<files.length;){
   if(stop())throw Error('Scan afgebroken.');
   const batch=[files[i++]];
   while(version!=='8.2'&&i<files.length&&batch.length<30&&batch.join('').length<4800)batch.push(files[i++]);
   try{
    await exec(binary,['-n','-l',...batch],{windowsHide:true,timeout:20000,cwd:runtimeDir});
    checked+=batch.length;
   }catch{
    for(const file of batch){
     if(stop())throw Error('Scan afgebroken.');
     try{await exec(binary,['-n','-l',file],{windowsHide:true,timeout:6000,cwd:runtimeDir})}
     catch(e:any){
      const line=/on line (\d+)/i.exec(String(e.stdout)+String(e.stderr));
      errors.push(path.relative(folder,file)+(line?' : '+line[1]:''))
     }
     checked++;
    }
   }
  }
  results.push({version,checked,errors})
 }
 return results;
}
