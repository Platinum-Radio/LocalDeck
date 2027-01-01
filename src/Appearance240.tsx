import {useEffect,useRef,useState} from 'react';
import {Palette,X} from 'lucide-react';

function pref(key:string){
 try{return localStorage.getItem('ld240:'+key)}catch{return null}
}
function persist(key:string,value:string){
 try{localStorage.setItem('ld240:'+key,value)}catch{/* Rendering does not require persistent preferences. */}
}
const color=(value:string|null)=>value&&/^#[a-f0-9]{6}$/i.test(value)?value:'#7964f5';
export function useLook240(){
 const [collapsed,collapse]=useState(()=>pref('rail')==='1');
 const [dense,compact]=useState(()=>pref('dense')==='1');
 const [accent,tint]=useState(()=>color(pref('accent')));
 useEffect(()=>{
  document.documentElement.style.setProperty('--tone240',color(accent));
  persist('accent',color(accent));persist('rail',collapsed?'1':'0');persist('dense',dense?'1':'0');
 },[accent,collapsed,dense]);
 return {collapsed,collapse,dense,compact,accent,tint};
}
export function Appearance240({look,theme,close}:{look:ReturnType<typeof useLook240>;theme:{theme:string;set:(v:string)=>void};close:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=dialog.current!;el.showModal();return()=>el.close()},[]);
 return <dialog ref={dialog} className="look240" aria-labelledby="heading-look" onCancel={close}>
  <div><h2 id="heading-look"><Palette/> Uiterlijk</h2><button className="ghost" title="Sluiten" onClick={close}><X/></button></div>
  <label>Thema<select value={theme.theme} onChange={e=>theme.set(e.target.value)}>
   <option value="system">Windows</option><option value="light">Licht</option><option value="dark">Donker</option>
   <option value="graphite">Antraciet</option><option value="ocean">Diepblauw</option>
  </select></label>
  <label>Accentkleur<input type="color" value={look.accent} onChange={e=>look.tint(e.target.value)}/></label>
  <div className="swatches240">{['#7964f5','#1474eb','#057782','#19825b','#cf5830','#c44285'].map(v=>
   <button key={v} title={v} aria-pressed={look.accent===v} onClick={()=>look.tint(v)} style={{background:v}}/>)}</div>
  <label>Compacte weergave<input type="checkbox" checked={look.dense} onChange={e=>look.compact(e.target.checked)}/></label>
  <div><button className="ghost" onClick={()=>{look.tint('#7964f5');look.compact(false);look.collapse(false);theme.set('system')}}>Standaardwaarden</button>
  <button className="primary" onClick={close}>Gereed</button></div>
 </dialog>
}
