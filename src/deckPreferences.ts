// The renderer stores only explicit display choices, never a project, IPC
// response or arbitrary serializable value. Keep the existing theme encoding.
export function readTheme(){
  try{
    const raw=localStorage.getItem('deck13:theme');
    if(raw==='"light"')return 'light';
    if(raw==='"system"')return 'system';
  }catch{/* Storage is optional. */}
  return 'dark';
}
export function writeTheme(theme:string){
  try{localStorage.setItem('deck13:theme',theme==='light'?'"light"':theme==='system'?'"system"':'"dark"')}catch{}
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
