import {lazy,Suspense,useEffect,useState,useRef} from 'react';
import {readCompact,readPins,readTheme,writeCompact,writePin,writeTheme} from './deckPreferences';
import releaseInfo from '../electron/release-info.json';
import {Archive,Boxes,Trash2,GitFork,Sparkles, Activity, Database as DatabaseIcon, Mail, Bell, Box, Camera, ChevronRight, CircleCheck, Code2, ExternalLink, FileCheck2, Gauge, History, Layers, LayoutGrid, Moon, Play, Plus, Rocket, Search, Server, Star, Sun, Terminal, X} from 'lucide-react';
import type {StateAction} from './ControlCenter';
const ProjectLab=lazy(()=>import('./ProjectLab').then(m=>({default:m.ProjectLab})));
const Workbench=lazy(()=>import('./Workbench').then(m=>({default:m.Workbench})));
const Delivery=lazy(()=>import('./Delivery').then(m=>({default:m.Delivery})));

import {LiveStrip} from './LiveStrip';
import {DatabaseSync} from './DatabaseSync';
import './deck20.css';
const Capsules=lazy(()=>import('./Capsules').then(m=>({default:m.Capsules})));
const Trash=lazy(()=>import('./Trash').then(m=>({default:m.Trash})));
const Hub20=lazy(()=>import('./Hub20').then(m=>({default:m.Hub20})));
export const tools=[
 ['editor','Website Studio','Website Studio',Code2],['time','Time Machine','Time Machine',History],['wordpress','WordPress','WordPress',Layers],
 ['php','PHP-test','PHP checks',Gauge],['servers','Extra servers','Extra servers',Server],['deploy','Uitrol voorbereiden','Prepare deployment',Rocket],
 ['release','Release Manager','Release Manager',FileCheck2],['maintenance','Offline pakketbeheer','Offline package manager',Box],
 ['capsules','Capsules','Capsules',Archive],['environments','Omgevingen','Environments',GitFork],['trash','Prullenbak','Trash',Trash2],
 ['monitor','Monitor','Monitor',Activity],['assistant','Doctor Pro','Doctor Pro',Sparkles],['catalog','Extensies','Extensions',Boxes]
] as const;
export type DeckTool=typeof tools[number][0];
type Select=(tool:DeckTool,projectId:string)=>void;
type Basic={state:AppState;select:Select;create:()=>void};
export function useDeckTheme(){
 const [theme,set]=useState<string>(readTheme);
 useEffect(()=>{
  const media=matchMedia('(prefers-color-scheme: light)');
  const apply=()=>document.documentElement.dataset.deckTheme=theme==='system'?(media.matches?'light':'dark'):theme;
  apply();writeTheme(theme);media.addEventListener('change',apply);return()=>media.removeEventListener('change',apply);
 },[theme]);
 return {theme,set};
}
export function StudioHub({state,select,tool,projectId,create}:Basic&{tool:DeckTool;projectId:string}){
 const en=state.settings.language==='en';
 const id=state.projects.find(p=>p.id===projectId)?.id??state.projects[0]?.id??'';
 const global=['release','maintenance','servers','trash','capsules','catalog','assistant','monitor'].includes(tool);
 const groups=[['editor','time','wordpress','php','environments'],['servers','monitor','assistant','catalog'],['capsules','trash','deploy','maintenance','release']];
 const active=groups.findIndex(keys=>keys.includes(tool));
 const groupNames=en?['Website','Servers & tools','Transfer & recovery']:['Website','Servers & tools','Overdracht & herstel'];
 return <div className="ld13">
  <div className="d13-tools">
   <div className="d13-title"><label>{en?'Current project':'Actief project'}<select aria-label={en?'Current project':'Actief project'} value={id} onChange={e=>select(tool,e.target.value)}>{!id&&<option>—</option>}{state.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><button className="ghost" onClick={create}><Plus/>{en?'New project':'Nieuw project'}</button></div>
   <div className="d20-groups">{groups.map((keys,k)=><button type="button" key={k} aria-pressed={active===k} onClick={()=>select(keys[0] as DeckTool,id)}>{groupNames[k]}</button>)}</div>
   <div className="d13-tabs">{groups[active].map(key=>tools.find(tool=>tool[0]===key)!).map(([key,nl,eng,Icon])=><button type="button" key={key} aria-pressed={tool===key} onClick={()=>select(key,id)}><Icon/>{en?eng:nl}</button>)}</div>
  </div>
  <Suspense fallback={<p role="status">{en?'Loading tools…':'Gereedschap laden…'}</p>}>
  {!id&&!global?<section className="panel d13-blank"><Layers/><h3>{en?'Create a project to use this tool':'Maak eerst een project voor deze functie'}</h3><button className="primary" onClick={create}><Plus/>{en?'Create project':'Maak project'}</button></section>
  :tool==='php'||tool==='time'||tool==='wordpress'?<ProjectLab key={id+tool} state={state} projectId={id} tool={tool}/>
  :tool==='editor'||tool==='servers'?<Workbench key={id+tool} state={state} projectId={id} tool={tool}/>
  :tool==='capsules'||tool==='environments'?<Capsules key={tool+id} state={state} projectId={id} tool={tool}/>
  :tool==='trash'?<Trash state={state}/>
  :tool==='monitor'||tool==='catalog'||tool==='assistant'?<Hub20 key={tool+id} state={state} projectId={id} tool={tool} select={select}/>
  :<Delivery key={id+tool} state={state} projectId={id} tool={tool}/>}
  </Suspense>
 </div>
}

type Meter={cpu:number;ram:number;io:number};
const previews=new Map<string,string>();
export function clearWebsiteCache(ids:string[]){
 for(const id of ids)previews.delete(id);
 for(const id of ids)void writePin(id,false);
 void import('./Workbench').then(({discardDrafts})=>discardDrafts(ids));
}
export function DeckHome({state,action,select,navigate,theme,create,missing,review}:Basic&{action:StateAction;missing:ReadonlySet<string>;review:(p:Project)=>void;navigate:(p:'databases'|'projects'|'updates'|'services'|'logs'|'doctor')=>void;theme:ReturnType<typeof useDeckTheme>}){
 const en=state.settings.language==='en',t=(nl:string,eng:string)=>en?eng:nl;
 const [pins,setPins]=useState<string[]>([]),[compact,setCompact]=useState<boolean>(readCompact);
 const projectIds=JSON.stringify(state.projects.map(p=>p.id));
 useEffect(()=>{
   let live=true;
   void readPins(JSON.parse(projectIds)).then(ids=>{if(live)setPins(ids)});
   return ()=>{live=false};
 },[projectIds]);
 const [query,search]=useState(''),[alerts,toggle]=useState(false),[busy,setBusy]=useState(''),[error,setError]=useState('');
 const [meter,setMeter]=useState<{readings:Record<number,Meter>;freeGB:number}>();
 const running=state.services.filter(s=>s.status==='running');
 const changing=state.services.some(s=>s.pending||s.status==='starting');
 const issues=state.services.filter(s=>s.error||s.status==='error');
 const logs=state.logs.filter(l=>l.level!=='info').slice(0,12);
 const projects=[...state.projects].sort((a,b)=>Number(pins.includes(b.id))-Number(pins.includes(a.id))||(b.lastOpenedAt||b.createdAt).localeCompare(a.lastOpenedAt||a.createdAt)).filter(p=>(p.name+' '+p.domain+' '+p.phpVersion).toLowerCase().includes(query.trim().toLowerCase()));
 useEffect(()=>{
  let alive=true, timer=0;
  async function poll(){
   try{if(!document.hidden){const result=await window.localdeck.studio('overview',{action:'metrics'});if(alive)setMeter(result)}}
   catch{if(alive)setMeter(undefined)}
   if(alive)timer=window.setTimeout(poll,6500)
  }
  void poll();return()=>{alive=false;clearTimeout(timer)};
 },[running.map(s=>s.pid).join(',')]);
 const attempted=useRef(new Set<string>());
 const shot=async(id:string,silent=false)=>{
  setBusy(id);setError('');try{const data=await window.localdeck.studio('overview',{action:'preview',projectId:id});if(previews.size>=20)previews.delete(previews.keys().next().value!);previews.set(id,data)}
  catch(e){if(!silent)setError(t('Voorbeeld niet beschikbaar. Controleer Apache, de projectpoort en eventuele redirects.','Preview unavailable. Check Apache, the project port and redirects.'))}finally{setBusy('')}
 };
 const apache=running.find(s=>s.id==='apache');
 const captureId=projects.slice(0,8).find(p=>!missing.has(p.id)&&!previews.has(p.id)&&!attempted.current.has(p.id))?.id;
 useEffect(()=>{
  if(!apache){attempted.current.clear();return}
  if(!captureId||busy||compact||state.settings.privacyMode||document.hidden)return;
  const timer=setTimeout(()=>{attempted.current.add(captureId);void shot(captureId,true)},950);
  return()=>clearTimeout(timer);
 },[apache?.pid,captureId,busy,compact,state.settings.privacyMode]);
 const launch=(p:Project)=>void action(async()=>{await window.localdeck.openProject(p.id,'site');return window.localdeck.getState()},{pending:{title:t('Project starten','Starting project'),message:p.name,tone:'info'}});
 return <div className={'ld13 d13-home'+(compact?' compact':'')}>
  <div className="d13-title">
   <div className="d13-stat"><span className="d13-tag">v{state.update.currentVersion}{releaseInfo.localOnly?' · PREVIEW':''}</span><span>{running.length}/{state.services.length} {t('actief','running')}</span>{meter&&<span>{meter.freeGB} GB {t('vrij','free')}</span>}</div>
   <div className="d13-stat">
    <label className="d13-theme">{theme.theme==='light'?<Sun/>:<Moon/>}<select aria-label={t('Thema','Theme')} value={theme.theme} onChange={e=>theme.set(e.target.value)}><option value="dark">{t('Donker','Dark')}</option><option value="light">{t('Licht','Light')}</option><option value="system">Windows</option></select></label>
    <button className="ghost" aria-pressed={compact} onClick={()=>{writeCompact(!compact);setCompact(!compact)}}><LayoutGrid/>{compact?t('Tegels','Tiles'):t('Lijst','List')}</button>
    <button className="ghost" aria-expanded={alerts} onClick={()=>toggle(!alerts)}><Bell/>{t('Meldingen','Activity')} {issues.length||''}</button>
   </div>
  </div>
  {alerts&&<section className="panel d13-feed"><div className="d13-title"><h3>{t('Recente gebeurtenissen','Recent events')}</h3><button className="ghost" onClick={()=>navigate('logs')}><Terminal/>{t('Logboek','Logs')}</button></div>
   {!logs.length&&<p>{t('Er zijn nog geen meldingen.','No notifications yet.')}</p>}{logs.map(l=><div key={l.id}><time>{new Date(l.at).toLocaleTimeString()}</time><b>{l.source}</b><span>{state.settings.privacyMode?'••••':l.message}</span></div>)}</section>}
  <LiveStrip state={state} readings={meter?.readings} select={select} projectId={projects[0]?.id||''}/>
  <section className="d13-pulse">
   <div className="d13-title"><h3><Activity/> {t('Services','Services')}</h3><div className="d13-stat">
    <button className="ghost" onClick={()=>select('monitor',projects[0]?.id||'')}><Activity/>Monitor</button>
    <button className="ghost" onClick={()=>navigate('services')}>{t('Beheer','Manage')}<ChevronRight/></button>
    <button className="primary" disabled={changing} onClick={()=>void action(()=>window.localdeck.toggleAll(!running.length))}>{changing?t('Bezig…','Working…'):running.length?t('Alles stoppen','Stop all'):t('Alles starten','Start all')}</button>
   </div></div>
   <div className="d13-grid">{state.services.map(s=>{
    const m=s.pid&&meter?.readings?.[s.pid],on=s.status==='running';
    const progress=s.pending==='stop'?t('Stoppen…','Stopping…'):s.pending==='start'||s.status==='starting'?t('Starten…','Starting…'):'';
    return <article key={s.id} aria-busy={!!progress} data-status={progress?'starting':s.error?'error':s.status}>
     <button title={progress||s.error||s.description} disabled={!!progress} onClick={()=>void action(()=>window.localdeck.toggleService(s.id,!on))}><span className="d13-light"/><b>{s.name}</b><span className="d13-switch" data-on={on}/></button>
     <small aria-live="polite">:{s.port} · {progress||(on?t('Aan','On'):s.error?t('Controleer','Check'):t('Uit','Off'))}</small>
     {!compact&&<small title={t('Hoofdproces: CPU · werkgeheugen · I/O per seconde','Main process: CPU · RAM · I/O per second')}>{m?m.cpu.toFixed(1)+'% · '+Math.round(m.ram)+' MB · '+Math.round(m.io)+' KB/s':on?'CPU · RAM · I/O …':s.version}</small>}
    </article>
   })}</div>
   {issues.map(s=><button key={s.id} className="d13-warning" onClick={()=>navigate('doctor')}>{s.name} · {s.error||s.status} <ChevronRight/></button>)}
  </section>
  <section className="d13-pulse home-catalog">
   <div className="d13-title">
    <h3><DatabaseIcon/> Databases ({state.databases.length})</h3>
    <div className="d13-stat">
     <DatabaseSync state={state} action={action}/>
     <button className="ghost" onClick={()=>navigate('databases')}>{t('Beheer','Manage')}<ChevronRight/></button>
    </div>
   </div>
   {!state.settings.privacyMode&&state.databases.length>0&&<ul>{state.databases.map(db=>
    <li key={db.id}><DatabaseIcon/>{db.name}</li>
   )}</ul>}
  </section>
  <div className="d13-title"><div><h2>{t('Mijn websites','My sites')}</h2><p>{t('Favorieten bovenaan, daarna recent geopend.','Favorites first, then recently opened.')}</p></div>
   <div className="d13-stat"><button type="button" className="ghost" onClick={()=>navigate('projects')}><LayoutGrid/>{t('Alle websites','All websites')} ({state.projects.length})<ChevronRight/></button><label className="d13-search"><Search/><input placeholder={t('Zoek naam, domein of PHP…','Search name, domain or PHP…')} value={query} onChange={e=>search(e.target.value)}/>{query&&<button aria-label="Reset" onClick={()=>search('')}><X/></button>}</label></div></div>
  {error&&<p role="alert" className="d13-warning">{error}</p>}
  <div className="d13-projects">{projects.map(p=>{
   const pin=pins.includes(p.id),image=state.settings.privacyMode?null:previews.get(p.id);
   return <article className="d13-project" key={p.id}>
    {!compact&&<div className="d13-image">{image?<img alt={p.name} src={image}/>:<span>{p.name.slice(0,2).toUpperCase()}</span>}
    {!missing.has(p.id)&&!state.settings.privacyMode&&<button title={t('Lokaal voorbeeld maken zonder scripts','Capture local preview without scripts')} disabled={!!busy} onClick={()=>void shot(p.id)}><Camera/>{busy===p.id?'…':t('Voorbeeld','Preview')}</button>}</div>}
    <div className="d13-project-body"><div className="d13-title"><h3>{p.name}</h3><button className="d13-pin" aria-label={t('Favoriet','Favorite')} aria-pressed={pin} onClick={()=>{const n=pin?pins.filter(x=>x!==p.id):[...pins,p.id];void writePin(p.id,!pin);setPins(n)}}><Star fill={pin?'currentColor':'none'}/></button></div>
    <p>{p.domain} · PHP {p.phpVersion}</p>
    {missing.has(p.id)?<button className="ghost" onClick={()=>review(p)}>{t('Map ontbreekt · Controleren','Missing folder · Review')}<ChevronRight/></button>:<div className="d13-stat"><button className="primary" onClick={()=>launch(p)}><Play/>{t('Openen','Open')}</button><button className="ghost" onClick={()=>select('editor',p.id)}><Code2/>Editor</button><button className="ghost" title="Time Machine" aria-label="Time Machine" onClick={()=>select('time',p.id)}><History/></button></div>}</div>
   </article>})}
   {projects.length>0&&projects.length<3&&!query&&<div className="d13-links">
    <h3>{t('Snel openen','Quick access')}</h3>
    <button onClick={()=>void action(()=>window.localdeck.openTool('apache'))}><ExternalLink/><span>localhost:{state.services.find(s=>s.id==='apache')?.port}</span><ChevronRight/></button>
    <button onClick={()=>void action(()=>window.localdeck.openTool('phpmyadmin'))}><DatabaseIcon/><span>phpMyAdmin</span><ChevronRight/></button>
    <button onClick={()=>void action(()=>window.localdeck.openTool('mail'))}><Mail/><span>{t('Mailbeheer','Mail management')}</span><ChevronRight/></button>
    <button onClick={()=>navigate('updates')}><Box/><span>{t('Updates bekijken','View updates')}</span><ChevronRight/></button>
   </div>}
   {projects.length===1&&!query&&!compact&&<div className="d13-links d13-try">
    <h3>{t('Test je website','Test your site')}</h3>
    <p>{t('Maak eerst een herstelpunt. Bewerk daarna het voorbeeld en vergelijk je wijzigingen.','Take a snapshot, edit the example, then compare your changes.')}</p>
    <button onClick={()=>select('time',projects[0].id)}><History/><span>Time Machine</span><ChevronRight/></button>
    <button onClick={()=>select('environments',projects[0].id)}><GitFork/><span>{t('Testomgeving','Test environment')}</span><ChevronRight/></button>
   </div>}
   {!projects.length&&<div className="d13-blank"><Layers/><p>{query?t('Geen zoekresultaten','No results'):t('Maak je eerste lokale website.','Create your first local site.')}</p><button className="ghost" onClick={query?()=>search(''):create}>{query?'Reset':t('Nieuw project','New project')}</button></div>}
  </div>
  <div className="d13-tabs d13-shortcuts">{tools.slice(2).filter(([id])=>id!=='monitor'&&id!=='assistant').map(([id,nl,eng,Icon])=><button key={id} onClick={()=>select(id,projects[0]?.id||'')}><Icon/>{en?eng:nl}</button>)}
   {(!projects.length||projects.length>=3||query)&&<><button onClick={()=>void action(()=>window.localdeck.openTool('apache'))}><ExternalLink/>Localhost</button><button onClick={()=>void action(()=>window.localdeck.openTool('phpmyadmin'))}><ExternalLink/>phpMyAdmin</button><button onClick={()=>void action(()=>window.localdeck.openTool('mail'))}><ExternalLink/>{t('Mailbeheer','Mail management')}</button></>}
   <button onClick={()=>select('assistant',projects[0]?.id||'')}><CircleCheck/>Doctor Pro</button>
  </div>
 </div>
}
