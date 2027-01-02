import {randomUUID,X509Certificate} from 'node:crypto';
import path from 'node:path';
import {existsSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {request as http} from 'node:http';
import {request as https} from 'node:https';
import type {TLSSocket} from 'node:tls';
import {setTimeout as delay} from 'node:timers/promises';
import {plainPath} from './removal-safety.js';
import {readCheckedFile} from './safe-fs.js';
import {technicalSiteUrl} from './site-address.js';
import {validProjectDomain} from './project-domain.js';
import type {AppState} from './types.js';

const changed=()=>Error('De Apache-routes zijn tussentijds gewijzigd. Controleer de configuratie.');
const read=(file:string)=>readCheckedFile(file,16*1024*1024);
function replace(file:string,previous:Buffer|undefined,bytes:Buffer){
 const tmp=plainPath(file+'.'+randomUUID()+'.tmp');
 writeFileSync(tmp,bytes,{flag:'wx',flush:true});
 try{
  if(previous?!read(file).equals(previous):existsSync(file))throw changed();
  renameSync(tmp,plainPath(file));
 }catch(e){try{unlinkSync(tmp)}catch{}throw e}
}

// A project is persisted before its certificate and hosts records are ready.
// Retain the last accepted vhosts across every intermediate regeneration.
export class ApacheRoutes {
 private pending?:{file:string;previous:Buffer;candidate:Buffer};
 get dirty(){return !!this.pending}
 write(file:string,text:string){
  const next=Buffer.from(text),original=existsSync(plainPath(file))?read(file):undefined;
  const prior=this.pending;
  if(prior&&(file!==prior.file||!original?.equals(prior.candidate)))throw changed();
  if(original?.equals(next))return;
  replace(file,original,next);
  const previous=prior?.previous??original;
  this.pending=previous&&!previous.equals(next)?{file,previous,candidate:next}:undefined;
 }
 checkpoint(){
  const target=this.pending;
  const check=()=>{
   if(this.pending!==target||target&&!read(target.file).equals(target.candidate))throw changed();
  };
  return {
   check,
   commit:()=>{check();this.pending=undefined},
   rollback:()=>{
    check();
    if(target)replace(target.file,target.candidate,target.previous);
    this.pending=undefined;
   }
  };
 }
}

// Exact-match local redirects identify the selected virtual host without
// executing a site's PHP, loading private pages or following redirects.
const marker='/__localdeck-route-241';
export function routeMarker(name:string){
 if(name!=='localhost'&&!validProjectDomain(name))throw Error('Ongeldige lokale hostnaam.');
 return 'RedirectMatch 302 "^'+marker+'$" "/__localdeck-ready/'+name+'"';
}

type Target={host:string;port:number;secure:boolean;alias?:boolean;certificate?:string};
export function routeTargets(state:Pick<AppState,'services'|'projects'|'settings'>,httpsPort:number){
 const certs=path.join(state.settings.dataDirectory,'certs');
 const port=state.services.find(s=>s.id==='apache')?.port??80;
 const targets:Target[]=[{host:'localhost',port,secure:false}];
 for(const p of state.projects){
  if(!validProjectDomain(p.domain)||!existsSync(p.documentRoot||p.path))continue;
  const url=new URL(technicalSiteUrl(p,port,httpsPort)),secure=url.protocol==='https:';
  const certificate=secure&&/^[a-zA-Z0-9_-]+$/.test(p.id)?path.join(certs,'projects',p.id,'certificate.pem'):undefined;
  targets.push({host:p.domain,secure,port:Number(url.port)||(secure?443:80),certificate});
  for(const a of p.localAliases??[]){
   if(validProjectDomain(a.domain)&&p.siteUrl==='https://'+a.domain+'/')
    targets.push({host:a.domain,port:443,secure:true,alias:true,certificate:path.join(certs,a.domain,'certificate.pem')});
  }
 }
 return targets;
}
export function probeRoute({host,port,secure,alias,certificate}:Target):Promise<boolean>{
 if((host!=='localhost'&&!validProjectDomain(host))||!Number.isInteger(port)||port<1||port>65535)return Promise.resolve(false);
 // Trust exactly the site's public leaf for this request. Keep TLS hostname,
 // chain and expiry checks enabled without changing the OS or Node trust store.
 let leaf:X509Certificate|undefined;
 if(secure){
  if(!certificate)return Promise.resolve(false);
  try{leaf=new X509Certificate(readCheckedFile(plainPath(certificate),65536))}catch{return Promise.resolve(false)}
 }
 return new Promise(resolve=>{
  const req=(secure?https:http)({
   hostname:'127.0.0.1',port,headers:{Host:host},method:'HEAD',agent:false,path:alias?'/':marker,
   ...(leaf?{servername:host,rejectUnauthorized:true,ca:leaf.toString(),allowPartialTrustChain:true}:{})
  },response=>{
   const cert=secure?(response.socket as TLSSocket).getPeerCertificate():undefined;
   const code=response.statusCode??0;
   response.resume();
   if(secure&&(!cert?.raw||!leaf?.raw.equals(cert.raw)))return finish(false);
   finish(alias?code>=200&&code<400:code===302&&!!response.headers.location?.endsWith('/__localdeck-ready/'+host));
  });
  const timer=setTimeout(()=>finish(false),2500);
  function finish(ok:boolean){clearTimeout(timer);req.destroy();resolve(ok)}
  req.on('error',()=>finish(false));
  req.end();
 });
}

export async function checkRoutes(targets:Target[],probe=probeRoute){
 let remaining=targets;
 for(const pause of [0,250,650]){
  if(pause)await delay(pause);
  const retry:Target[]=[];
  for(let i=0;i<remaining.length;i+=8){
   await Promise.all(remaining.slice(i,i+8).map(async site=>{if(!await probe(site))retry.push(site)}));
  }
  if(!retry.length)return;
  remaining=retry;
 }
 throw Error('Apache-route niet bereikbaar: '+remaining.map(t=>t.host).join(', ')+'.');
}

// A failed syntax test must never signal Apache. A failed post-check must
// reactivate the previous generation, but only after its file was restored.
export async function activateRoutes(routes:ApacheRoutes,steps:{
 prepare:()=>Promise<void>; register:()=>Promise<void>; undo:()=>Promise<void>;
 validate:()=>Promise<void>; reload?:()=>Promise<void>; verify:()=>Promise<void>;
}){
 let activated=false,point:ReturnType<ApacheRoutes['checkpoint']>|undefined;
 try{
  await steps.prepare();
  point=routes.checkpoint();
  await steps.validate();
  point.check();
  await steps.register();
  point.check();
  if(steps.reload){
   await steps.reload();
   activated=true;
   await steps.verify();
  }
  point.commit();
 }catch(error){
  const issues:string[]=[];
  let restored=false;
  try{(point??routes.checkpoint()).rollback();restored=true}catch{issues.push('Apache-configuratie')}
  try{await steps.undo()}catch{issues.push('Windows-hosts')}
  if(activated&&restored)try{await steps.reload!()}catch{issues.push('Apache herladen')}
  if(issues.length)throw Error(String(error)+' Herstel onvolledig: '+issues.join(', ')+'.');
  throw error;
 }
}
