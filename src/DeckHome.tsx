import {lazy,Suspense,useEffect,useState,useRef,useCallback} from 'react';
import {readSiteView,saveSiteView,readTheme,writePin,writeTheme,type SiteView} from './deckPreferences';
import {homeSections,orderedSites,matchesSite,moveSite,useSiteLibrary} from './home240Library';
import {previewable,useSiteHealth} from './home240Health';
import {ChevronLeft,PanelsTopLeft,Star,SlidersHorizontal,LoaderCircle,Globe} from 'lucide-react';
import {homeCopy,readLayout,saveLayout,workspaceStatus,type LayoutEntry,type Widget} from './home240';
import {HomeCard} from './home240Card';
import {LayoutEditor} from './home240Layout';
import {Archive,Boxes,Trash2,GitFork,Sparkles,Activity,Database as DatabaseIcon,Mail,Bell,Box,ChevronRight,CircleCheck,Code2,ExternalLink,FileCheck2,Gauge,History,Layers,LayoutGrid,Moon,Plus,Rocket,Search,Server,Sun,X} from 'lucide-react';
import {importantNotifications} from '../electron/notifications';
import {Notifications} from './Notifications';
import type {StateAction} from './ControlCenter';
const ProjectLab=lazy(()=>import('./ProjectLab').then(m=>({default:m.ProjectLab})));
const Workbench=lazy(()=>import('./Workbench').then(m=>({default:m.Workbench})));
const Delivery=lazy(()=>import('./Delivery').then(m=>({default:m.Delivery})));

import {LiveStrip} from './LiveStrip';
import {DatabaseSync} from './DatabaseSync';
import './deck20.css';
import './home240.css';
const Capsules=lazy(()=>import('./Capsules').then(m=>({default:m.Capsules})));
const Trash=lazy(()=>import('./Trash').then(m=>({default:m.Trash})));
const Hub20=lazy(()=>import('./Hub20').then(m=>({default:m.Hub20})));
export const tools=[
 ['editor','Website Studio','Website Studio',Code2],['time','Time Machine','Time Machine',History],['wordpress','WordPress','WordPress',Layers],
 ['php','PHP-test','PHP checks',Gauge],['servers','Extra servers','Extra servers',Server],['deploy','Uitrol voorbereiden','Prepare deployment',Rocket],
 ['release','Release Manager','Release Manager',FileCheck2],['maintenance','Offline pakketbeheer','Offline package manager',Box],
 ['capsules','Project Passport','Project Passport',Archive],['environments','Omgevingen','Environments',GitFork],['trash','Prullenbak','Trash',Trash2],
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
export function DeckHome({state,action,select,navigate,theme,create,missing,review,smart,manage}:Basic&{manage:(id:string)=>void;smart:(id:string)=>void;action:StateAction;missing:ReadonlySet<string>;review:(p:Project)=>void;navigate:(p:'databases'|'projects'|'updates'|'services'|'logs'|'doctor')=>void;theme:ReturnType<typeof useDeckTheme>}){
 const en=state.settings.language==='en',t=homeCopy(state.settings.language);
 const [layout,arrange]=useState(readLayout),[editing,edit]=useState(false);
 const widgets=layout.filter(w=>!w.hidden);
 const sitesShown=widgets.some(w=>w.id==='sites');
 const servicesShown=widgets.some(w=>w.id==='services');
 const monitorShown=widgets.some(w=>w.id==='monitor');
 const update=(next:LayoutEntry[])=>{arrange(next);saveLayout(next)};
 const summary=workspaceStatus(state);
 const names:Record<Widget,string>={
  sites:t('Mijn websites','My sites','Meine Websites','Mes sites','Mis sitios'),
  services:t('Services','Services','Dienste','Services','Servicios'),
  databases:t('Databases','Databases','Datenbanken','Bases de données','Bases de datos'),
  tools:t('Snel openen','Quick access','Schnellzugriff','Accès rapide','Acceso rápido'),
  monitor:t('Systeemmonitor','System monitor','Systemmonitor','Moniteur système','Monitor del sistema')
 };
 const {initialized,pins,library,change,favorite,archive,failed}=useSiteLibrary(state.projects);
 const [view,setView]=useState(readSiteView),[group,filterBy]=useState(''),[dragging,drag]=useState('');
 const [visibleIds,setVisible]=useState<Set<string>>(()=>new Set());
 const visibility=useCallback((id:string,inView:boolean)=>setVisible(prev=>{
  if(prev.has(id)===inView)return prev;
  const next=new Set(prev);
  if(inView)next.add(id);else next.delete(id);
  return next;
 }),[]);
 const [query,search]=useState(''),[alerts,toggle]=useState(false),[busy,setBusy]=useState(''),[error,setError]=useState('');
 const [requestedPage,goTo]=useState(0);
 const searchBox=useRef<HTMLInputElement>(null);
 const [meter,setMeter]=useState<{readings:Record<number,Meter>;freeGB:number}>();
 const running=state.services.filter(s=>s.status==='running');
 const changing=summary.pending;
 const issues=state.services.filter(s=>s.error||s.status==='error'||s.health==='unreachable');
 const notifications=importantNotifications(state);
 const order=orderedSites(state.projects,library.order);
 const all=initialized?order.filter(p=>!library.archived.has(p.id)):[];
 const filter=state.settings.privacyMode?'':query.trim().toLowerCase();
 const pool=all.filter(p=>matchesSite(p,filter));
 const reviewing=group==='problems'&&sitesShown;
 const health=useSiteHealth(state,pool,missing,reviewing);
 const projects=pool.filter(p=>!group||(group==='problems'?health.needsReview(p):group==='star'?pins.includes(p.id):
  group==='recent'?!!p.lastOpenedAt:library.assignment.get(p.id)===group));
 if(group==='recent')projects.sort((a,b)=>b.lastOpenedAt!.localeCompare(a.lastOpenedAt!));
 const {mode,highlighted,recent,visible,page,pages}=homeSections(projects,pins,group==='recent'||(view==='smart'&&(filter||reviewing))?'list':view,!!library.order.length,requestedPage);
 useEffect(()=>{if(initialized&&page!==requestedPage)goTo(page)},[initialized,page,requestedPage]);
 useEffect(()=>{if(state.settings.privacyMode){search('');filterBy('');goTo(0)}},[state.settings.privacyMode]);
 const compact=mode==='list'||mode==='mixed';
 const reset=()=>{search('');filterBy('');goTo(0);searchBox.current?.focus()};
 const drop=(id:string)=>{if(dragging&&dragging!==id)change({order:moveSite(order.map(p=>p.id),dragging,id)});drag('')};
 useEffect(()=>{
  if(!monitorShown&&(!servicesShown||compact))return;
  let alive=true, timer=0;
  async function poll(){
   try{if(!document.hidden){const result=await window.localdeck.studio('overview',{action:'metrics'});if(alive)setMeter(result)}}
   catch{if(alive)setMeter(undefined)}
   if(alive)timer=window.setTimeout(poll,document.hidden?30000:9500)
  }
  timer=window.setTimeout(poll,700);return()=>{alive=false;clearTimeout(timer)};
 },[running.map(s=>s.pid).join(','),monitorShown,servicesShown,compact]);
 const attempted=useRef(new Set<string>());
 const shot=async(id:string,silent=false,interactive=false)=>{
  setBusy(id);setError('');try{const data=await window.localdeck.studio('overview',{action:'preview',projectId:id,interactive});if(previews.size>=20)previews.delete(previews.keys().next().value!);previews.set(id,data)}
  catch(e){if(!silent)setError(t('Voorbeeld niet beschikbaar. Controleer Apache, de projectpoort en eventuele redirects.','Preview unavailable. Check Apache, the project port and redirects.','Vorschau nicht verfügbar. Apache, Port und Weiterleitungen prüfen.','Aperçu indisponible. Vérifiez Apache, le port et les redirections.','Vista previa no disponible. Revisa Apache, el puerto y las redirecciones.'))}finally{setBusy('')}
 };
 const apache=running.find(s=>s.id==='apache');
 // Starting a browser for an empty or broken page only wastes resources.
 // In resource saver mode the user can still explicitly request a preview.
 const captureId=state.settings.resourceSaver?undefined:[...highlighted,...(!compact?visible:[])].find(p=>
  visibleIds.has(p.id)&&!missing.has(p.id)&&!previews.has(p.id)&&!attempted.current.has(p.id)&&previewable(health.report(p.id)))?.id;
 useEffect(()=>{
  if(!apache){attempted.current.clear();return}
  if(!sitesShown||!captureId||busy||state.settings.privacyMode||!health.awake)return;
  const timer=setTimeout(()=>{attempted.current.add(captureId);void shot(captureId,true)},1700);
  return()=>clearTimeout(timer);
 },[apache?.pid,captureId,busy,health.awake,state.settings.privacyMode,sitesShown]);
 const card=(p:Project,row:boolean)=><HomeCard key={p.id} p={p} state={state} action={action} select={select} manage={manage} smart={smart}
   review={review} missing={missing.has(p.id)} compact={row} busy={!!busy} pin={pins.includes(p.id)}
   favorite={()=>favorite(p.id)} image={previews.get(p.id)} capture={interactive=>void shot(p.id,false,interactive)}
   health={health} visibility={visibility} archive={()=>archive(p.id)} dragging={dragging} onDrag={drag} drop={drop}/>;
 const manageLabel=t('Beheer','Manage','Verwalten','Gérer','Gestionar');
 const allSites=t('Alle websites','All sites','Alle Websites','Tous les sites','Todos los sitios');
 const settings=t('Indeling','Layout','Layout','Disposition','Diseño');
 const newProject=t('Nieuw project','New project','Neues Projekt','Nouveau projet','Nuevo proyecto');
 const contents={
  sites:<section className="h24-sites">
   <div className="d13-title h24-sitebar">
    <h2>{names.sites} <span>{filter||group?projects.length+' / ':''}{all.length}</span></h2>
    <div className="d13-stat">
     {!state.settings.privacyMode&&<div className="d13-search"><Search/><input ref={searchBox}
      aria-label={en?'Search sites by name, domain, database or PHP version':'Zoek websites op naam, domein, database of PHP-versie'}
      placeholder={en?'Site, database, PHP…':'Website, database, PHP…'} value={query}
      onKeyDown={e=>{if(e.key==='Escape'&&!e.nativeEvent.isComposing){search('');goTo(0)}}}
      onChange={e=>{search(e.target.value);goTo(0)}}/>
      {query&&<button aria-label={en?'Clear search':'Zoekopdracht wissen'} onClick={()=>{search('');goTo(0);searchBox.current?.focus()}}><X/></button>}</div>}
     <label className="d13-theme">
      <SlidersHorizontal/>
      <select aria-label={en?'Filter sites':'Websites filteren'} value={group} onChange={e=>{filterBy(e.target.value);goTo(0)}}>
       <option value="">{en?'All sites':'Alle sites'}</option>
       <option value="star">{en?'Favorites':'Favorieten'}</option>
       <option value="recent">{en?'Recently opened':'Laatst geopend'}</option>
       <option value="problems">{en?'Needs review':'Aandacht nodig'}</option>
       {!state.settings.privacyMode&&library.groups.map(g=><option translate="no" key={g.id} value={g.id}>{g.name}</option>)}
      </select>
     </label>
     <label className="d13-theme">
      <LayoutGrid/>
      <select aria-label={en?'Site view':'Websiteweergave'} value={view} onChange={e=>{const value=e.target.value as SiteView;setView(value);saveSiteView(value);goTo(0)}}>
       <option value="smart">{en?'Smart':'Slim'}</option>
       <option value="cards">{en?'Cards':'Kaarten'}</option>
       <option value="compact">Compact</option>
       <option value="list">{en?'List':'Lijst'}</option>
      </select>
     </label>
     <button className="ghost" onClick={()=>navigate('projects')}>{allSites}<ChevronRight/></button>
    </div>
   </div>
   {error&&<p role="alert" className="d13-warning">{error}</p>}
   {failed&&<p role="alert" className="d13-warning">{en?'Layout could not be saved.':'Indeling kon niet worden opgeslagen.'}</p>}
   {reviewing&&health.outstanding>0&&<p className="h24-scan" role="status"><LoaderCircle className="spin"/>{en?'Checking…':'Controleren…'} {pool.length-health.outstanding} / {pool.length}</p>}
   {reviewing&&!health.enabled&&<p>{en?'Live checks unavailable. Showing known issues.':'Live controle niet beschikbaar. Bekende problemen worden getoond.'}</p>}
   {reviewing&&health.enabled&&!health.outstanding&&<button className="ghost" onClick={health.refresh}><Activity/>{en?'Recheck':'Opnieuw controleren'}</button>}
   {highlighted.length>0&&<>
    <h3 className="h24-section">{recent?<History/>:<Star/>}{recent?(library.order.length?(en?'Custom order':'Eigen volgorde'):(en?'Recent & new':'Recent & nieuw')):(en?'Favorites':'Favorieten')}</h3>
    <div className="h24-grid h24-mini">{highlighted.map(p=>card(p,false))}</div>
   </>}
   {(pages>1||highlighted.length>0)&&<div className="h25-pages">
    {highlighted.length>0&&<h3 className="h24-section"><Globe/>{en?'Other sites':'Overige websites'}</h3>}
    {pages>1&&<div role="group" aria-label={en?'Browse sites':'Blader door websites'}>
     <button className="ghost" disabled={page===0} onClick={()=>goTo(page-1)} aria-label={en?'Previous page':'Vorige pagina'}><ChevronLeft/></button>
     <span role="status">{en?'Page':'Pagina'} {page+1} {en?'of':'van'} {pages}</span>
     <button className="ghost" disabled={page>=pages-1} onClick={()=>goTo(page+1)} aria-label={en?'Next page':'Volgende pagina'}><ChevronRight/></button>
    </div>}
   </div>}
   <div className={'h24-grid '+(compact?'h24-list':mode==='compact'?'h24-mini':'h24-large')}>
    {visible.map(p=>card(p,compact))}
    {!initialized&&<div className="d13-blank"><LoaderCircle className="spin"/></div>}
    {initialized&&!projects.length&&(!reviewing||!health.outstanding)&&<div className="d13-blank"><Layers/>
     <h3>{reviewing?(en?'No known issues':'Geen bekende problemen'):filter||group?(en?'No matching sites':'Geen zoekresultaten'):state.projects.length?(en?'All sites archived':'Alle websites gearchiveerd'):(en?'Create your first local site':'Maak je eerste lokale website')}</h3>
     <button className="primary" onClick={filter||group?reset:state.projects.length?()=>navigate('projects'):create}>{filter||group?(en?'Clear filters':'Filters wissen'):state.projects.length?allSites:newProject}</button>
    </div>}
   </div>
   {library.archived.size>0&&all.length>0&&<div className="h24-more-sites">
    <button className="ghost" onClick={()=>navigate('projects')}><Archive/>{library.archived.size} {en?'archived':'in archief'}<ChevronRight/></button>
   </div>}
  </section>,
  services:<section className="d13-pulse h24-services">
   <div className="d13-title"><h3><Activity/> {names.services}</h3><div className="d13-stat">
    <button className="ghost" onClick={()=>select('monitor',projects[0]?.id||'')}><Activity/>Monitor</button>
    <button className="ghost" onClick={()=>navigate('services')}>{manageLabel}<ChevronRight/></button>
    <button className="ghost" disabled={changing} onClick={()=>void action(()=>window.localdeck.toggleAll(!running.length))}>
     {changing?t('Bezig…','Working…','Aktiv…','En cours…','En curso…'):running.length?t('Alles stoppen','Stop all','Alle stoppen','Tout arrêter','Detener todo'):t('Alles starten','Start all','Alle starten','Tout démarrer','Iniciar todo')}
    </button>
   </div></div>
   <div className="d13-grid">{state.services.map(s=>{
    const m=s.pid&&meter?.readings?.[s.pid],on=s.status==='running';
    const progress=s.pending==='stop'?t('Stoppen…','Stopping…','Stoppen…','Arrêt…','Deteniendo…'):s.pending==='start'||s.status==='starting'?t('Starten…','Starting…','Starten…','Démarrage…','Iniciando…'):'';
    const fault=s.error||s.status==='error'||s.health==='unreachable';
    return <article key={s.id} aria-busy={!!progress} data-status={progress?'starting':fault?'error':s.status}>
     <button title={s.error||s.description} aria-pressed={on} disabled={!!progress} onClick={()=>void action(()=>window.localdeck.toggleService(s.id,!on))}><span className="d13-light"/><b>{s.name}</b><span className="d13-switch" data-on={on}/></button>
     <small aria-live="polite">:{s.port} · {progress||(fault?t('Controleer','Check','Prüfen','Vérifier','Revisar'):on?t('Aan','On','An','Actif','Activo'):t('Uit','Off','Aus','Arrêt','Inactivo'))}</small>
     {!compact&&<small title="CPU · RAM · I/O">{m?m.cpu.toFixed(1)+'% · '+Math.round(m.ram)+' MB · '+Math.round(m.io)+' KB/s':on?'CPU · RAM · I/O …':s.version}</small>}
    </article>
   })}</div>
  </section>,
  databases:<section className="d13-pulse home-catalog">
   <div className="d13-title">
    <h3><DatabaseIcon/> {names.databases} ({state.databases.length})</h3>
    <button className="ghost" onClick={()=>navigate('databases')}>{manageLabel}<ChevronRight/></button>
   </div>
   <DatabaseSync state={state} action={action}/>
   {!state.settings.privacyMode&&state.databases.length>0&&<ul>{state.databases.slice(0,5).map(db=>
    <li key={db.id}><button title="phpMyAdmin" translate="no" onClick={()=>void action(()=>window.localdeck.openTool('phpmyadmin',db.id))}><DatabaseIcon/>{db.name}<ExternalLink/></button></li>
   )}</ul>}
  </section>,
  monitor:<section aria-label={names.monitor}><LiveStrip state={state} readings={meter?.readings} select={select} projectId={projects[0]?.id||''}/></section>,
  tools:<section className="d13-pulse h24-tools">
   <h3><Boxes/>{names.tools}</h3>
   <div className="d13-tabs">
    <button onClick={()=>void action(()=>window.localdeck.openTool('apache'))}><ExternalLink/>Localhost</button>
    <button onClick={()=>void action(()=>window.localdeck.openTool('phpmyadmin'))}><DatabaseIcon/>phpMyAdmin</button>
    <button onClick={()=>void action(()=>window.localdeck.openTool('mail'))}><Mail/>{t('Mailbeheer','Mail management','E-Mail','Messagerie','Correo')}</button>
    <button onClick={()=>navigate('updates')}><Box/>{t('Updates','Updates','Updates','Mises à jour','Actualizaciones')}</button>
   </div>
   <details><summary>{t('Meer gereedschappen','More tools','Weitere Tools','Autres outils','Más herramientas')}</summary>
    <div className="d13-tabs">{tools.filter(([id])=>!['editor','monitor'].includes(id)).map(([id,nl,eng,Icon])=>
     <button key={id} onClick={()=>select(id,projects[0]?.id||'')}><Icon/>{en?eng:nl}</button>
    )}</div>
   </details>
  </section>
 };
 return <div className="ld13 d13-home h24">
  <div className="d13-title h24-toolbar">
   <div className="d13-stat">
    <button className="h24-summary" data-ready={summary.ready} onClick={()=>navigate('services')}>
     {summary.ready?<CircleCheck/>:<Activity/>}{summary.label}
    </button>
    <button className="h24-stat" onClick={()=>navigate('projects')}><Globe/>{state.projects.length} {en?'site':'website'}{state.projects.length===1?'':'s'}</button>
    <button className="h24-stat" onClick={()=>navigate('databases')}><DatabaseIcon/>{state.databases.length} {state.databases.length===1?'database':'databases'}</button>
    <button className="h24-stat" onClick={()=>navigate('services')}><Activity/>{running.length}/{state.services.length} services</button>
    {meter&&<span>{meter.freeGB} GB {t('vrij','free','frei','libres','libres')}</span>}
   </div>
   <div className="d13-stat">
    <label className="d13-theme">{theme.theme==='light'?<Sun/>:<Moon/>}
     <select aria-label={t('Thema','Theme','Design','Thème','Tema')} value={theme.theme} onChange={e=>theme.set(e.target.value)}>
      <option value="dark">{t('Donker','Dark','Dunkel','Sombre','Oscuro')}</option>
      <option value="light">{t('Licht','Light','Hell','Clair','Claro')}</option>
      <option value="graphite">{t('Antraciet','Graphite','Anthrazit','Anthracite','Antracita')}</option>
      <option value="ocean">{t('Diepblauw','Deep blue','Tiefblau','Bleu nuit','Azul oscuro')}</option>
      <option value="system">Windows</option>
     </select>
    </label>
    <button className="ghost" aria-expanded={editing} onClick={()=>edit(!editing)}><PanelsTopLeft/>{settings}</button>
    <button className="ghost" aria-expanded={alerts} onClick={()=>toggle(!alerts)}><Bell/>{t('Meldingen','Notifications','Meldungen','Notifications','Avisos')} {notifications.length||''}</button>
   </div>
  </div>
  {alerts&&<Notifications settings={state.settings} items={notifications} openAll={()=>navigate('logs')}/>}
  {!alerts&&issues.slice(0,2).map(s=><button key={s.id} className="d13-warning h24-warning" onClick={()=>navigate('doctor')}>
   <span>{s.name} · {s.error?.startsWith(s.name+': ')?s.error.slice(s.name.length+2):s.error||s.status}</span>
   <b>{t('Nu oplossen','Fix now','Jetzt beheben','Corriger','Resolver')}<ChevronRight/></b>
  </button>)}
  {editing&&<LayoutEditor t={t} layout={layout} update={update} names={names} done={()=>edit(false)}/>}
  <div className="h24-board">
   {widgets.map(w=><div key={w.id} className="h24-widget" data-wide={w.wide}>{contents[w.id]}</div>)}
  </div>
 </div>
}
