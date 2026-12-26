import {useState} from 'react';
const ids=['JSON','URL','SHA-256','CSV'];
const key='deck20:extensions';
function installed():string[]{
 try{const items=JSON.parse(localStorage.getItem(key)||'[]');if(Array.isArray(items))return ids.filter(x=>items.includes(x))}catch{}
 return [];
}
export function csv(text:string){
 const rows=JSON.parse(text);
 if(!Array.isArray(rows)||!rows.length||rows.length>10000||!rows.every(x=>x&&typeof x==='object'&&!Array.isArray(x)))throw Error('[{"key":"value"}]');
 const fields=Array.from(new Set(rows.flatMap(r=>Object.keys(r))));
 if(!fields.length||fields.length*rows.length>100000)throw Error('1 – 100 000 cells');
 const quote=(x:any)=>{
  let value=typeof x==='object'&&x?JSON.stringify(x):String(x??'');
  if(/^\s*[=+@-]/.test(value))value="'"+value;
  return '"'+value.replaceAll('"','""')+'"';
 };
 return [fields.map(quote),...rows.map(r=>fields.map(k=>quote(Object.hasOwn(r,k)?r[k]:'')))].map(row=>row.join(',')).join('\r\n');
}
export function Extensions({en}:{en:boolean}){
 const [active,set]=useState(installed),[tool,choose]=useState(''),[input,edit]=useState(''),[output,print]=useState(''),[pending,wait]=useState(false);
 const t=(nl:string,eng:string)=>en?eng:nl;
 const descriptions=[t('Controleren en opmaken','Validate and format'),t('Parameters uitlezen','Inspect parameters'),t('Tekst controleren','Hash text'),'JSON → CSV'];
 const transform=async()=>{
  wait(true);print('');
  try{
   if(tool==='SHA-256'){
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input));
    print(Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join(''));return;
   }
   if(tool==='CSV'){print(csv(input));return}
   if(tool==='URL'){
    const url=new URL(input);
    print(JSON.stringify({protocol:url.protocol,host:url.host,path:url.pathname,parameters:Array.from(url.searchParams)},null,2));return;
   }
   print(JSON.stringify(JSON.parse(input),null,2));
  }catch(e){print(String(e))}finally{wait(false)}
 };
 const open=(name:string)=>{choose(name);edit('');print('')};
 return <>
  <div className="h20-cards">{ids.map((x,i)=>{
   const on=active.includes(x);
   return <div className="h20-box" key={x}><b>{x}</b><p>{descriptions[i]}</p><div className="d13-stat">
    <button className="ghost" disabled={pending} onClick={()=>{
     const list=on?active.filter(a=>a!==x):[...active,x];set(list);localStorage.setItem(key,JSON.stringify(list));if(!on||tool===x)open(on?'':x)
    }}>{on?t('Uitzetten','Disable'):t('Aanzetten','Enable')}</button>
    {on&&<button className="primary" disabled={pending} onClick={()=>open(x)}>Open</button>}
   </div></div>
  })}</div>
  {tool&&<div className="h20-box">
   <h3>{tool}</h3>
   <textarea aria-label={tool} disabled={pending} rows={5} maxLength={500000} placeholder={tool==='CSV'?'[{"id":1}]':t('Plak je tekst hier…','Paste your text here…')} value={input} onChange={e=>{edit(e.target.value);print('')}}/>
   <div className="d13-stat"><button className="primary" onClick={()=>void transform()} disabled={pending||!input}>{descriptions[ids.indexOf(tool)]}</button><button className="ghost" disabled={pending} onClick={()=>open('')}>{t('Wissen en sluiten','Clear and close')}</button></div>
   {output&&<pre>{output}</pre>}
  </div>}
 </>
}
