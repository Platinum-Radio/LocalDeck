import {useEffect,useRef,useState} from 'react';
import {projectDatabases} from './home240';

export interface SiteProbe{
 ok:boolean;healthy?:boolean;backend?:boolean;criticalErrors?:number;stack?:string[];
 https:boolean;ms:number;folder:boolean;database:boolean;php:boolean;status:number;
}
export interface SiteReport{probe?:SiteProbe;at:string;route:string}
export const failedProbe=(result?:SiteReport)=>!!result&&!(result.probe?.healthy??result.probe?.ok);

// At most two requests even when scanning an entire library. All-site checks
// happen only on explicit request; normal dashboard cards check on visibility.
const slots=[Promise.resolve(),Promise.resolve()];
let cursor=0;
function schedule(run:()=>Promise<void>){
 const slot=cursor++%slots.length;
 slots[slot]=slots[slot].then(run,run);
 return slots[slot];
}
export function useSiteHealth(state:AppState,sites:Project[],missing:ReadonlySet<string>,scan:boolean){
 const {services,settings}=state;
 const enabled=!settings.privacyMode&&!settings.simulationMode&&services.some(s=>s.id==='apache'&&s.status==='running'&&s.health==='healthy');
 const [reports,update]=useState<Map<string,SiteReport>>(()=>new Map());
 const [checking,mark]=useState<Set<string>>(()=>new Set());
 const [awake,setAwake]=useState(()=>!document.hidden);
 const pending=useRef(new Set<string>());
 const mounted=useRef(false),current=useRef(new Set<string>());
 useEffect(()=>{
  mounted.current=true;
  const sync=()=>setAwake(!document.hidden);
  document.addEventListener('visibilitychange',sync);
  return ()=>{mounted.current=false;document.removeEventListener('visibilitychange',sync)};
 },[]);
 const allDatabases=new Set(state.databases.map(d=>d.name));
 const servicesKey=[!!state.databaseSync?.checkedAt,!!state.databaseSync?.failed,
  ...services.filter(s=>['apache','mysql','php'].includes(s.id)).map(s=>[s.pid,s.health,s.port].join(':'))].join('|');
 const routes=new Map<string,string>();
 for(const p of sites){
  const dbs=projectDatabases(p);
  routes.set(p.id,[servicesKey,p.siteUrl,p.domain,p.phpVersion,...dbs.map(name=>name+':'+allDatabases.has(name))].join('|'));
 }
 current.current=new Set(enabled?sites.filter(p=>!missing.has(p.id)).map(p=>p.id):[]);
 const canCheck=(id:string)=>current.current.has(id);
 const report=(id:string)=>{
  const result=reports.get(id);
  return canCheck(id)&&result?.route===routes.get(id)?result:undefined;
 };
 function check(id:string,force=false){
  const route=routes.get(id);
  if(!route||!canCheck(id)||pending.current.has(id)||(!force&&report(id)))return;
  pending.current.add(id);
  mark(prev=>new Set(prev).add(id));
  return schedule(async()=>{
   try{
    if(!mounted.current||document.hidden||!current.current.has(id))return;
    const probe=await window.localdeck.smart230({kind:'health240',id}).catch(()=>undefined) as SiteProbe|undefined;
    if(mounted.current)update(prev=>new Map(prev).set(id,{probe,route,at:new Date().toLocaleTimeString()}));
   }finally{
    pending.current.delete(id);
    if(mounted.current)mark(prev=>{const next=new Set(prev);next.delete(id);return next});
   }
  });
 }
 // Pump from the current candidates, not a 200-item queue that survives a page change.
 useEffect(()=>{
  if(!scan||!awake||!enabled)return;
  for(const p of sites){
   if(pending.current.size>=2)break;
   check(p.id);
  }
 });
 const outstanding=sites.filter(p=>canCheck(p.id)&&!report(p.id)).length;
 const known=new Map(state.projectHealth.map(h=>[h.projectId,h.status]));
 const needsReview=(p:Project)=>{
  if(missing.has(p.id))return true;
  const live=report(p.id);
  if(live)return failedProbe(live);
  return (known.has(p.id)&&known.get(p.id)!=='ok')||
   (!!state.databaseSync?.checkedAt&&projectDatabases(p).some(name=>!allDatabases.has(name)));
 };
 return {enabled,awake,check,report,checking,needsReview,outstanding,refresh:()=>update(new Map())};
}
export type HealthFeed=ReturnType<typeof useSiteHealth>;
