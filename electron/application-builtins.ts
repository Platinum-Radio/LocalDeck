import {writeFileSync} from 'node:fs';
import path from 'node:path';
import type {AppKind} from './types.js';

const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const theme=`
*{box-sizing:border-box}body{margin:0;background:#f6f7fa;color:#17233a;font:16px/1.6 system-ui,sans-serif}
main{width:min(1100px,92%);margin:56px auto}h1{font-size:clamp(34px,6vw,78px);letter-spacing:-.055em;line-height:1.04;margin:16px 0 32px;overflow-wrap:anywhere}
h2{font-size:19px;margin:0 0 10px}p{margin:6px 0;color:#526078}small{font-size:12px;font-weight:700;letter-spacing:.14em;color:#5342be}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:18px;margin:28px 0}
section,details{background:white;border:1px solid #dfe4ed;padding:24px;border-radius:20px;overflow-wrap:anywhere}
summary{font-weight:650;cursor:pointer}details{margin:12px 0}details[open] summary{margin-bottom:14px}
input,button,select{font:inherit;border:1px solid #d3dae6;border-radius:10px;padding:10px 14px;min-width:0}input{flex:1}
button{color:white;background:#5444c5;cursor:pointer;border:none}button:hover{background:#4330a0}
form,.row{display:flex;flex-wrap:wrap;gap:8px}article{padding:14px;margin:10px 0;background:#f1f3f9;border-radius:12px}
article p{color:#17233a;white-space:pre-wrap}article :is(button,select){padding:4px 8px;font-size:13px}
article button{background:#fff;color:#aa3047}article button:hover{background:#ffdae2}
.art{aspect-ratio:1.5;border-radius:13px;margin-bottom:16px;background:radial-gradient(circle at 30% 20%,#ffcdb2 5%,transparent 55%),linear-gradient(140deg,#fbd0d5,#c15377,#4b419f)}
section:nth-child(2) .art{filter:hue-rotate(95deg)}section:nth-child(3) .art{filter:hue-rotate(210deg)}
`;
const portfolio=`<p>Welkom in mijn portfolio. Hier vind je een selectie van mijn werk.</p>
<div class="grid">${['Identiteit','Fotografie','Webdesign'].map((name,i)=>'<section><div class="art"></div><small>PROJECT 0'+(i+1)+'</small><h2>'+name+'</h2><p>Beschrijf hier het idee, het proces en het resultaat.</p></section>').join('')}</div>
<p>Contact · <a href="mailto:hallo@example.com">hallo@example.com</a></p>`;
const knowledge=`<div class="row"><input type="search" aria-label="Zoeken" placeholder="Zoek in de kennisbank…" id="query"></div>
<p id="count" aria-live="polite"></p>
<details open><summary>Hoe voeg ik een artikel toe?</summary>Kopieer een volledig details-blok in index.html. Zet de titel in de summary en voeg hieronder je eigen tekst toe.</details>
<details><summary>Waar bewerk ik deze pagina?</summary>Ga in LocalDeck naar Websites, kies Bewerken bij je project en open index.html in de map van deze toepassing.</details>
<details><summary>Hoe kan ik de kennisbank delen?</summary>De pagina werkt zonder database. Je kunt de toepassingsmap naar een eigen webserver kopiëren.</details>
<script>
const input=document.querySelector('#query');
function filter(){
 let n=0;const words=input.value.toLowerCase().trim().split(/\\s+/);
 for(const entry of document.querySelectorAll('details')){
  entry.hidden=!words.every(word=>entry.textContent.toLowerCase().includes(word));if(!entry.hidden)n++;
 }
 document.querySelector('#count').textContent=n+' resultaten';
}
input.addEventListener('input',filter);filter();
</script>`;
const board=`<form><input id="task" placeholder="Nieuwe taak…" aria-label="Nieuwe taak" required maxlength="200"><button>Toevoegen</button></form>
<p id="info" role="status">Taken worden alleen in deze browser voor dit adres opgeslagen.</p><div class="grid"></div>
<script>
const key='localdeck-board:'+location.pathname.replace(/index.html$/,''),columns=['Te doen','Bezig','Klaar'];
const task=document.querySelector('#task'),grid=document.querySelector('.grid'),info=document.querySelector('#info');
let items=[];
try{items=JSON.parse(localStorage.getItem(key)||'[]');if(!Array.isArray(items))throw Error()}catch{items=[];info.textContent='Opslag is niet beschikbaar.'}
function add(parent,type,text){
 const el=document.createElement(type);el.textContent=text;parent.appendChild(el);return el;
}
function save(){
 try{localStorage.setItem(key,JSON.stringify(items))}catch{info.textContent='Niet opgeslagen. Controleer je browseropslag.'}
 render();
}
function render(){
 grid.replaceChildren();
 columns.forEach((name,n)=>{
  const area=add(grid,'section','');add(area,'h2',name);
  items.forEach((item,index)=>{
   if(!item||item.status!==n)return;
   const card=add(area,'article','');add(card,'p',item.text);
   const actions=add(card,'div','');actions.className='row';
   const select=add(actions,'select','');select.setAttribute('aria-label','Taakstatus');
   columns.forEach((title,v)=>{add(select,'option',title).value=v});
   select.value=n;select.onchange=()=>{item.status=Number(select.value);save()};
   add(actions,'button','Verwijder').onclick=()=>{if(confirm('Taak verwijderen?')){items.splice(index,1);save()}};
  });
 });
}
document.querySelector('form').onsubmit=e=>{e.preventDefault();if(!task.value.trim())return;items.push({text:task.value.trim(),status:0});task.value='';task.focus();save()};render();
</script>`;
export function writeBuiltin(directory:string,kind:Extract<AppKind,'portfolio'|'board'|'knowledge'>,title:string){
 // Migrated sites can have DirectoryIndex index.php only; keep the HTML portable.
 writeFileSync(path.join(directory,'index.php'),"<?php readfile(__DIR__ . '/index.html');\n",{flag:'wx'});
 const body={portfolio,knowledge,board}[kind];
 const tag={portfolio:'PORTFOLIO',knowledge:'KENNISBANK',board:'TAKENBORD'}[kind];
 writeFileSync(path.join(directory,'index.html'),`<!doctype html>
<html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)}</title><style>${theme}</style>
<main><small>${tag}</small><h1>${escape(title)}</h1>${body}</main></html>`,{flag:'wx'});
}
