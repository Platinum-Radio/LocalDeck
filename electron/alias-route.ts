import {existsSync,readFileSync} from 'node:fs';
import path from 'node:path';
import type {Project} from './types.js';
import {projectAlias} from './site-address.js';
import {requiresHostsEntry} from './project-domain.js';

export function projectDomainConfigured(domain:string,dnsMode:string){
 if(!requiresHostsEntry(domain,dnsMode==='hosts'))return true;
 try{
  const file=path.join(process.env.SystemRoot||'C:\\Windows','System32','drivers','etc','hosts');
  return loopbackHost(readFileSync(file,'utf8'),domain.toLowerCase());
 }catch{return false}
}

export function loopbackHost(hosts:string,domain:string){
 const ips=hosts.split(/\r?\n/).flatMap(line=>{
  const [addr,...names]=line.split('#')[0].trim().toLowerCase().split(/\s+/);
  return names.includes(domain)?[addr]:[];
 });
 return ips.length>0&&ips.every(ip=>ip==='127.0.0.1'||ip==='::1');
}
export function localRouteMatches(conf:string,main:string,project:Project,domain:string){
 const block=conf.match(/<VirtualHost\s+[^>\s]+:443\s*>([\s\S]*?)<\/VirtualHost>/i)?.[1];
 if(!block)return false;
 const root=block.match(/^\s*DocumentRoot\s+"([^"]+)"/im)?.[1];
 const name=block.match(/^\s*ServerName\s+(\S+)/im)?.[1];
 const entries=main.split(/\r?\n/).map(line=>line.trim().replace(/"/g,'').split(/\s+/));
 return !!root&&name===domain&&path.resolve(root).toLowerCase()===path.resolve(project.documentRoot||project.path).toLowerCase()
   &&/^\s*SSLEngine\s+on\s*$/im.test(block)
   &&entries.some(([op,file])=>/^Include(?:Optional)?$/i.test(op)&&file==='conf/'+domain+'.conf');
}

// Only aliases already assigned to this project, on the loopback interface and
// backed by the matching TLS vhost, qualify. Never change host files here.
export class LocalRoutes {
 private cache=new Map<string,{key:string;until:number;domain?:string}>();
 constructor(private runtime:string){}
 verified(project:Project){
  const domain=projectAlias(project);
  if(!domain)return;
  const key=domain+'\n'+(project.documentRoot||project.path);
  const old=this.cache.get(project.id);
  if(old&&old.key===key&&old.until>Date.now())return old.domain;
  const value=this.active(project,domain)?domain:undefined;
  this.cache.set(project.id,{key,domain:value,until:Date.now()+5000});
  return value;
 }
 private active(project:Project,domain:string){
  try{
   const read=(...parts:string[])=>readFileSync(path.join(...parts),'utf8');
   const dir=path.join(this.runtime,'apache','conf');
   return loopbackHost(read(process.env.SystemRoot||'C:\\Windows','System32','drivers','etc','hosts'),domain)
    &&localRouteMatches(read(dir,domain+'.conf'),read(dir,'httpd-localdeck.conf'),project,domain)
    &&existsSync(path.join(this.runtime,'certs',domain,'certificate.pem'))
    &&existsSync(path.join(this.runtime,'certs',domain,'private-key.pem'));
  }catch{return false}
 }
}
