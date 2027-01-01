// The renderer stores only explicit display choices, never a project, IPC
// response or arbitrary serializable value. Keep the existing theme encoding.
export function readTheme(){
  try{
    const raw=localStorage.getItem('deck13:theme');
    if(raw==='"light"')return 'light';
    if(raw==='"system"')return 'system';
    if(raw==='"graphite"')return 'graphite';
    if(raw==='"ocean"')return 'ocean';
  }catch{/* Storage is optional. */}
  return 'dark';
}
export function writeTheme(theme:string){
  try{localStorage.setItem('deck13:theme',theme==='light'?'"light"':theme==='system'?'"system"':theme==='graphite'?'"graphite"':theme==='ocean'?'"ocean"':'"dark"')}catch{}
}
export function readCompact(){
  try{return localStorage.getItem('deck13:compact')==='true'}catch{return false}
}
export function writeCompact(compact:boolean){
  try{localStorage.setItem('deck13:compact',compact?'true':'false')}catch{}
}

// Pin flags are indexed by a digest of a project ID, never by name or path.
async function pinKey(id:string){
  if(!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(id))throw Error('Invalid project identifier');
  const bytes=new TextEncoder().encode('LocalDeck/favorite/v1:'+id);
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return 'deck20:pin:'+Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
}

let migration:Promise<void>|undefined;
async function migrate(){
  const raw=localStorage.getItem('deck13:pins');
  if(!raw)return;
  let ids:unknown;
  try{ids=JSON.parse(raw)}catch{return}
  if(!Array.isArray(ids)||ids.length>10000)return;
  for(const id of ids){
    if(typeof id==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(id))
      localStorage.setItem(await pinKey(id),'1');
  }
  if(localStorage.getItem('deck13:pins')===raw)localStorage.removeItem('deck13:pins');
}
export async function readPins(ids:string[]){
  try{
    await (migration??=migrate());
    const flags=await Promise.all(ids.map(async id=>{
      try{return localStorage.getItem(await pinKey(id))==='1'}catch{return false}
    }));
    return ids.filter((_,index)=>flags[index]);
  }catch{return []}
}
export async function writePin(id:string,pinned:boolean){
  try{
    await (migration??=migrate());
    const key=await pinKey(id);
    if(pinned)localStorage.setItem(key,'1');
    else localStorage.removeItem(key);
  }catch{/* Keep the in-session choice if storage is unavailable. */}
}

export type SiteView='smart'|'cards'|'compact'|'list';
export function readSiteView():SiteView{
  try{
    const saved=localStorage.getItem('deck24:siteView');
    if(saved==='smart'||saved==='compact'||saved==='cards'||saved==='list')return saved;
  }catch{}
  return readCompact()?'list':'smart';
}
export function saveSiteView(view:SiteView){
  try{localStorage.setItem('deck24:siteView',view)}catch{}
}

// Keep only explicit display choices. No site names, file paths, web addresses,
// project IDs or service responses are persisted in the browser's storage.
export type SiteGroup={id:string;name:string;collapsed:boolean};
export type SiteLibrary={groups:SiteGroup[];assignment:Map<string,string>;archived:Set<string>;order:string[]};
export const blankLibrary=():SiteLibrary=>({groups:[],assignment:new Map(),archived:new Set(),order:[]});
const libraryKey='deck24:organization';
const validGroup=/^[a-f0-9-]{36}$/;
export const groupName=(s:unknown)=>typeof s==='string'&&s.trim().length<=48&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s)?s.trim():'';

async function siteIndex(ids:string[]){
  const entries=await Promise.all(ids.map(async id=>{
    try{return [id,(await pinKey(id)).slice('deck20:pin:'.length)] as const}catch{return [id,''] as const}
  }));
  return new Map(entries.filter(([,key])=>key));
}
export async function readSiteLibrary(ids:string[]){
  const keys=await siteIndex(ids),library=blankLibrary();
  const lookup=new Map([...keys].map(([id,digest])=>[digest,id]));
  try{
    const raw=localStorage.getItem(libraryKey);
    if(raw&&raw.length<=2500000){
      const {groups,positions}=JSON.parse(raw);
      if(Array.isArray(groups)&&Array.isArray(positions)){
        for(const entry of groups.slice(0,100)){
          const name=groupName(entry?.name);
          if(!name||typeof entry.id!=='string'||!validGroup.test(entry.id)||library.groups.some(g=>g.id===entry.id))continue;
          library.groups.push({id:entry.id,name,collapsed:entry.collapsed===true});
        }
        const seen=new Set<string>();
        for(const row of positions.slice(0,10000)){
          const id=lookup.get(row?.key);
          if(!id||seen.has(id))continue;
          seen.add(id);
          if(row.ordered===true)library.order.push(id);
          if(row.archived===true)library.archived.add(id);
          if(library.groups.some(g=>g.id===row.group))library.assignment.set(id,row.group);
        }
      }
    }
  }catch{/* Corrupt preferences never hide sites by default. */}
  function save(next:SiteLibrary){
    const ordered=new Set(next.order);
    const positions=[...new Set([...ordered,...next.archived,...next.assignment.keys()])]
      .filter(id=>keys.has(id)).map(id=>({key:keys.get(id),ordered:ordered.has(id),archived:next.archived.has(id),group:next.assignment.get(id)}));
    const groups=next.groups.map(({id,name,collapsed})=>({id,name:groupName(name),collapsed}));
    try{localStorage.setItem(libraryKey,JSON.stringify({groups,positions}));return true}catch{return false}
  }
  return {library,save};
}
export async function activeSiteIds(ids:string[]){
  const {library}=await readSiteLibrary(ids);
  return ids.filter(id=>!library.archived.has(id));
}
