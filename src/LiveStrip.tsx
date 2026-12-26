import {useEffect,useState} from 'react';
import {Activity,Cpu,Database,MemoryStick,GripVertical} from 'lucide-react';
import type {DeckTool} from './DeckHome';
const all=['cpu','ram','mysql'] as const;
type Key=typeof all[number];
type Row={cpu:number;ram:number;mysql:number};
const layout=()=>{
 try{const a=JSON.parse(localStorage.getItem('deck20:layout')||'null');if(Array.isArray(a)&&a.length===3&&all.every(k=>a.includes(k)))return a as Key[]}catch{}
 return [...all];
};
function trace(samples:number[]){
 const max=Math.max(1,...samples);
 return samples.map((x,i)=>[100-(samples.length-i-1)*100/23,29-x*25/max].join(',')).join(' ');
}
export function LiveStrip({state,select,readings,projectId}:{state:AppState;readings?:Record<number,{cpu:number;ram:number}>;select:(tool:DeckTool,id:string)=>void;projectId:string}){
 const en=state.settings.language==='en';
 const [points,set]=useState<Row[]>([]),[order,arrange]=useState<Key[]>(layout);
 const mysql=state.services.find(s=>s.id==='mysql'&&s.status==='running')?.pid;
 const rows=Object.values(readings||{});
 useEffect(()=>{
  if(!readings)return;
  set(prev=>[...prev.slice(-23),{cpu:rows.reduce((n,x)=>n+x.cpu,0),ram:rows.reduce((n,x)=>n+x.ram,0),mysql:mysql?readings[mysql]?.ram||0:0}]);
 },[readings]);
 const move=(a:string,b:Key)=>{
  const i=order.indexOf(a as Key),j=order.indexOf(b);
  if(i===-1||i===j)return;
  const next=order.slice();next.splice(j,0,next.splice(i,1)[0]);arrange(next);
  try{localStorage.setItem('deck20:layout',JSON.stringify(next))}catch{}
 };
 const current=points.at(-1);
 const hint=en?'Drag or use arrow keys to rearrange':'Sleep of gebruik de pijltjestoetsen om te verplaatsen';
 return <div className="d20-strip" translate="no">{order.map((k,i)=>{
  const Icon=k==='cpu'?Cpu:k==='ram'?MemoryStick:Database;
  const available=!!current&&(k==='mysql'?mysql&&readings?.[mysql]:rows.length>0);
  const pts=trace(points.map(s=>s[k]));
  return <article key={k} className={'d20-'+k} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();move(e.dataTransfer.getData('text/deck-widget'),k)}}>
   <button type="button" className="d20-grab" draggable title={hint} aria-label={hint+' '+k} onKeyDown={e=>{if(['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();move(k,order[(i+(e.key==='ArrowRight'?1:2))%3])}}} onDragStart={e=>e.dataTransfer.setData('text/deck-widget',k)}><GripVertical/></button>
   <button type="button" className="d20-reading" title={en?'Local service processes · Open monitor':'Lokale serviceprocessen · Monitor openen'} onClick={()=>select('monitor',projectId)}>
    <span><Icon/>{k==='cpu'?'CPU':k==='ram'?'RAM':'MySQL · RAM'}</span>
    <strong>{available?current![k].toFixed(k==='cpu'?1:0)+(k==='cpu'?' %':' MB'):'—'}</strong>
    {available&&points.length>1?<svg viewBox="0 0 100 32" preserveAspectRatio="none"><polygon points={'0,32 '+pts+' 100,32'} fill="currentColor" opacity=".08"/><polyline points={pts} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth="1.7"/></svg>:<Activity/>}
   </button>
  </article>
 })}</div>
}
