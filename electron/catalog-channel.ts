import type {CatalogEntry} from './catalog-options.js';
import type {AppSettings} from './types.js';
import {normalizePackage,type NewPackage} from './catalog-package.js';
import {activateArchive} from './application-archives.js';

interface Item {active:string;latest?:string;sha?:string;size?:number;package?:NewPackage}
type Channel=Map<string,Item>;
const numbered=/^\d{1,5}(?:\.\d{1,5}){1,3}$/;
const version=(v:unknown):v is string=>typeof v==='string'&&(numbered.test(v)||/^20\d\d-\d\d-\d\d[a-z]?$/.test(v));
const higher=(a:string,b:string)=>a.localeCompare(b,'en',{numeric:true})>0;
let state:Channel|undefined;
let checked:string|undefined,unreachable=false;
export const channelStatus=()=>({checked,unreachable});
export const channelFailed=()=>{unreachable=true};
export const resetChannel=()=>{state=undefined;checked=undefined;unreachable=false};
export const latestAvailable=(id:string,v:string)=>{
 const next=state?.get(id)?.latest;
 return next&&higher(next,v)?next:undefined;
};
export function applyChannel(e:CatalogEntry){
 if(!state)return e;
 const row=state.get(e.id);
 if(!row)return;
 const old=e.package,next=row.package;
 if(old&&next&&old.mode===next.mode&&new URL(old.source).origin===new URL(next.source).origin&&
    numbered.test(old.version)&&numbered.test(next.version)&&higher(next.version,old.version)&&next.sha!==old.sha)
    return {...e,package:next};
 return e;
}

// Catalog sync is independent of the manual LocalDeck version check. Older
// workspaces have no opt-in flag and must stay offline until the user chooses.
export function catalogSyncAllowed(settings:Pick<AppSettings,'autoCatalogSync'|'firstRunComplete'|'privacyMode'|'simulationMode'>,manual=false){
 return !settings.privacyMode&&!settings.simulationMode&&settings.firstRunComplete===true&&
  (manual||settings.autoCatalogSync===true);
}

// Fetch only public metadata; no local project or install details leave the PC.
export async function fetchChannel():Promise<Channel>{
 const r=await fetch('https://localdeck.nl/api/catalog-versions.php',{
  redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(12000),
  headers:{Accept:'application/json','Accept-Encoding':'identity'}
 });
 const limit=512_000;
 if(r.status!==200||!r.body||!r.headers.get('content-type')?.toLowerCase().startsWith('application/json')||Number(r.headers.get('content-length'))>limit)throw Error('Geen cataloguscontrole.');
 const reader=r.body.getReader(),out=Buffer.alloc(limit);
 let n=0;
 try{for(;;){
   const {done,value}=await reader.read();if(done)break;
   if(value.length>limit-n)throw Error('Ongeldige catalogus.');
   out.set(value,n);n+=value.length;
 }}finally{await reader.cancel().catch(()=>{})}
 return parseChannel(JSON.parse(out.toString('utf8',0,n)));
}
export function parseChannel(input:unknown):Channel{
 const data=input as {schema:number;revision:string;apps:Record<string,Item>};
 function invalid():never{throw Error('Ongeldig catalogusoverzicht.')}
 if(data?.schema!==1||typeof data.revision!=='string'||!/^[a-f0-9]{64}$/.test(data.revision)||
   !data.apps||typeof data.apps!=='object'||Array.isArray(data.apps)||Object.keys(data.apps).length>151)invalid();
 const rows:Channel=new Map();
 for(const [id,r] of Object.entries(data.apps)){
  if(!/^[a-z][a-z0-9-]{0,44}$/.test(id)||!r||typeof r!=='object')invalid();
  if(id.startsWith('pkg-')){
   const pkg=normalizePackage(r.package);
   if(r.active!==pkg.version)invalid();
   rows.set(id,{active:pkg.version,package:pkg});
   continue;
  }
  if(!version(r.active)||r.latest!==undefined&&!version(r.latest)||r.package!==undefined)invalid();
  if(r.size!==undefined||r.sha!==undefined){
   if(typeof r.sha!=='string'||!/^[0-9a-f]{64}$/.test(r.sha)||typeof r.size!=='number'||
      !Number.isInteger(r.size)||r.size<1||r.size>200000000)invalid();
  }
  rows.set(id,{active:r.active,latest:r.latest,sha:r.sha,size:r.size});
 }
 return rows;
}
export function useChannel(rows:Channel,enabled:Set<string>){
 for(const [id,row] of rows){
   if(!enabled.has(id==='joomla-lts'?'joomla':id)||!row.sha||!row.size)continue;
   activateArchive(id,row.active,row.sha,row.size);
 }
 state=rows;
 checked=new Date().toISOString();
 unreachable=false;
}
