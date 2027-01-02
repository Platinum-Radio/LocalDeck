import {useEffect,useRef,useState} from 'react';
import {blankLibrary,readPins,readSiteLibrary,writePin,type SiteLibrary,type SiteView} from './deckPreferences';
import {projectDatabases} from './home240';

export function useSiteLibrary(projects:Project[]){
 const ids=JSON.stringify(projects.map(p=>p.id));
 const [loaded,ready]=useState(''),[pins,setPins]=useState<string[]>([]),[library,setLibrary]=useState(blankLibrary);
 const [failed,fail]=useState(false);
 const save=useRef<(value:SiteLibrary)=>boolean>(()=>false);
 useEffect(()=>{
  let live=true;
  const keys:string[]=JSON.parse(ids);
  void Promise.all([readSiteLibrary(keys),readPins(keys)]).then(([result,pinned])=>{
   if(!live)return;
   save.current=result.save;
   setLibrary(result.library);setPins(pinned);ready(ids);
  });
  return ()=>{live=false};
 },[ids]);
 const initialized=loaded===ids;
 useEffect(()=>{
  if(!initialized)return;
  void window.localdeck.pins240?.(pins.filter(id=>!library.archived.has(id))).catch(()=>{});
 },[pins,library.archived,initialized]);
 function change(update:Partial<SiteLibrary>){
  if(!initialized)return;
  const next={...library,...update};
  setLibrary(next);fail(!save.current(next));
  if(update.archived)window.dispatchEvent(new Event('ld240:archived'));
 }
 function favorite(id:string){
  if(!initialized)return;
  const pin=!pins.includes(id);
  setPins(pin?[...pins,id]:pins.filter(key=>key!==id));void writePin(id,pin);
 }
 function move(id:string,group:string){
  const assignment=new Map(library.assignment);
  if(group)assignment.set(id,group);else assignment.delete(id);
  change({assignment,groups:library.groups.map(g=>g.id===group?{...g,collapsed:false}:g)});
 }
 function archive(id:string){
  const archived=new Set(library.archived);
  if(archived.has(id))archived.delete(id);else archived.add(id);
  change({archived});
 }
 return {initialized,failed,pins,library,change,favorite,move,archive};
}

export function recentSites(projects:Project[]){
 return projects.slice().sort((a,b)=>(b.lastOpenedAt||'').localeCompare(a.lastOpenedAt||'')||b.createdAt.localeCompare(a.createdAt));
}
export function orderedSites(projects:Project[],order:string[]){
 const index=new Map(order.map((id,i)=>[id,i]));
 return recentSites(projects).sort((a,b)=>(index.get(a.id)??Infinity)-(index.get(b.id)??Infinity));
}
export function moveSite(order:string[],from:string,to:string){
 const src=order.indexOf(from),dest=order.indexOf(to);
 if(src===dest||src<0||dest<0)return order;
 const result=order.slice();
 result.splice(src,1);result.splice(dest,0,from);
 return result;
}
export function matchesSite(site:Project,filter:string){
 const terms=filter.trim().toLowerCase().split(/\s+/);
 if(!terms[0])return true;
 const fields=[site.name,site.siteUrl||'',site.domain,...projectDatabases(site),'PHP '+site.phpVersion].map(value=>value.toLowerCase());
 return terms.every(term=>fields.some(value=>value.includes(term)));
}

// Never multiply the height of the home page by the size of the library.
// Paginate in place so searching and browsing keep the current filters.
// In mixed mode the pinned shelf stays put and only the rows below it turn.
export function homeSections(sites:Project[],pins:string[],view:SiteView,manual=false,requestedPage=0){
 const count=sites.length;
 const mode=view==='smart'?count<=2?'cards':count<=6?'compact':'mixed':view;
 const pinned=new Set(pins);
 const favorites=sites.filter(site=>pinned.has(site.id));
 const recent=!favorites.length;
 const highlighted=mode==='mixed'?(recent?(manual?sites:recentSites(sites)):favorites).slice(0,4):[];
 const picked=new Set(highlighted.map(site=>site.id));
 const rest=sites.filter(site=>!picked.has(site.id));
 const capacity=mode==='list'||mode==='mixed'?5:mode==='cards'?4:6;
 const sorted=mode==='mixed'||mode==='list'?rest:rest.sort((a,b)=>Number(pinned.has(b.id))-Number(pinned.has(a.id)));
 const pages=Math.max(1,Math.ceil(sorted.length/capacity));
 const page=Number.isSafeInteger(requestedPage)?Math.max(0,Math.min(pages-1,requestedPage)):0;
 const offset=page*capacity,visible=sorted.slice(offset,offset+capacity);
 return {mode,highlighted,recent,visible,remaining:sorted.length-offset-visible.length,page,pages};
}
