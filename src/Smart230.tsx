import {actionError} from './actionFeedback';
import {PhpSwitch,PhpAdd} from './PhpSwitch';
import {useEffect,useState} from 'react';
import type {Stack} from '../electron/site-insights';
import {domainInUse} from './projectDomains';
import {technicalSiteUrl} from '../electron/site-address';
import {effectiveLanguage,type UiLanguage} from './i18n';
import {ArrowRight,ExternalLink,Globe2,Code2,RefreshCw,ShieldCheck,FileArchive,RotateCcw,LoaderCircle} from 'lucide-react';
import type {StateAction} from './ControlCenter';
import './smart230.css';
type Check={score:number;ms:number;ok:boolean;php:boolean;folder:boolean;database:boolean;https:boolean;error:string;databaseName?:string;status:number;pathTaken:string[];backend?:boolean;healthy:boolean;criticalErrors?:number};
type SiteInfo=Stack&{plan?:{key:string;automatic:boolean;running:boolean;label:string}};
type PHP={version:string;checked:number;errors:string[]};

export function Smart230({state,selected,select,fix}:{state:AppState;selected:string;select:(id:string)=>void;fix:()=>void}){
 const p=state.projects.find(x=>x.id===selected)||state.projects[0];
 if(!p)return <section className="panel"><h3>PHP Manager 2.0</h3><p>{state.settings.language==='en'?'Create a website to configure PHP per site.':'Maak een website om PHP per website in te stellen.'}</p><PhpAdd state={state}/></section>;
 return <div className="sm230">
 <div className="sm230bar"><label>Website<select value={p.id} onChange={e=>select(e.currentTarget.value)}>{state.projects.map(item=><option key={item.id} value={item.id}>{state.settings.privacyMode?'••••':item.name}</option>)}</select></label>
 <PhpSwitch state={state} project={p} expanded/>
 <span>Database: {state.settings.privacyMode?'••••':p.profile?.databaseName||'—'}</span></div>
 {state.settings.privacyMode?<p>Privacy aan</p>:<Tools key={p.id+p.domain+p.siteUrl+p.phpVersion} locale={effectiveLanguage(state.settings.language)} http={state.services.find(s=>s.id==='apache')?.port} p={p} projects={state.projects} fix={fix} simulated={state.settings.simulationMode}/>}
 </div>
}
function Tools({p,projects,fix,locale,http,simulated}:{p:Project;projects:Project[];fix:()=>void;locale:UiLanguage;http?:number;simulated:boolean}){
 const t=(nl:string,en:string,de:string,fr:string,es:string)=>({nl,en,de,fr,es})[locale];
 const [domain,set]=useState(p.domain),[pending,run]=useState(''),[error,fail]=useState('');
 const changed=domain.trim()!==''&&domain.trim().toLowerCase()!==p.domain;
 const aliasBlocked=changed&&domain.trim().toLowerCase().endsWith('.local')&&!!p.localAliases?.length;
 const taken=changed&&domainInUse(projects,domain);
 const [result,show]=useState<Check>(),[versions,list]=useState<PHP[]>();
 const en=locale!=='nl';
 async function execute(kind:string){
  if(pending)return;
  run(kind);fail('');
  if(kind==='probe')show(undefined);
  if(kind==='php')list(undefined);
  try{
   const output=await window.localdeck.smart230({kind,id:p.id,domain});
   if(kind==='probe')show(output);
   if(kind==='php')list(output);
  }catch(e){fail(actionError(e,en?'en':'nl'))}finally{run('')}
 }
 const spinner=(kind:string)=>pending===kind?<LoaderCircle className="spin"/>:null;
 const address=p.siteUrl||technicalSiteUrl(p,http);
 const technical=technicalSiteUrl(p,http);
 const aliases=p.localAliases?.filter(a=>'https://'+a.domain+'/'!==address).map(a=>a.domain)||[];
 return <>
 <section className="sm230hero">
 <div><small>{t('WEBSITE','WEBSITE','WEBSEITE','SITE WEB','SITIO WEB')}</small><h2>{p.name}</h2>
 <p className="site230address">{address}</p></div>
 <div className="sm230score"><b>{result?.score??'—'}</b><span>/ 100</span></div>
 <div className="sm230actions">
 <button className="primary" disabled={!!pending} onClick={()=>execute('probe')}>{spinner('probe')||<Globe2/>}Adres testen</button>
 <button className="ghost" disabled={!!pending} onClick={()=>execute('preview')}>{spinner('preview')||<RefreshCw/>}Live voorbeeld</button>
 <button className="ghost" disabled={!!pending} onClick={()=>void window.localdeck.openProject(p.id,'site').catch(e=>fail(actionError(e,en?'en':'nl')))}><ExternalLink/>Openen</button>
 </div>
 <p>Start zo nodig de lokale services. Het voorbeeld vernieuwt na opslaan.</p>
 </section>
 {error&&<div className="sm230warn" role="alert">{error} <button className="ghost" onClick={fix}>Probleem oplossen</button></div>}
 {result&&<HealthReport result={result} p={p} en={en} fix={fix}/>}
 {!simulated&&<StackPanel p={p} en={en}/>}
 <div className="sm230grid">
 <section className="panel"><h3><Globe2/>{t('Verbinding','Connection','Verbindung','Connexion','Conexión')}</h3>
 <details className="sm230row"><summary>{t('Technische details','Technical details','Technische Details','Détails techniques','Detalles técnicos')}</summary>
 {technical!==address&&<p>{t('Interne route','Internal route','Interne Route','Route interne','Ruta interna')}: {technical}</p>}
 {aliases.length>0&&<p>Alias: {aliases.join(' · ')}</p>}
 {result&&result.pathTaken.length>1&&<p>{result.pathTaken.join(' → ')}</p>}
 {p.localAliases?.length?<p>Gebruik Project hernoemen om het bestaande .local-adres te wijzigen.</p>:<p>Gebruik .local, .localhost of .test. De projectmap en database blijven staan.</p>}
 <label>{t('Intern domein','Internal domain','Interne Domain','Domaine interne','Dominio interno')}<input maxLength={253} value={domain} onChange={e=>set(e.currentTarget.value)} spellCheck={false} aria-invalid={taken||aliasBlocked}/></label>
 {taken&&!aliasBlocked&&<p role="alert">Dit domein is al in gebruik.</p>}
 <button className="ghost" disabled={!!pending||!changed||taken||aliasBlocked} onClick={()=>execute('rename')}>{spinner('rename')||<ArrowRight/>}Domein wijzigen</button>
 </details></section>
 <section className="panel"><h3><Code2/>{en?'Compare PHP versions':'PHP-versies vergelijken'}</h3>
 <p>Syntaxiscontrole zonder uitvoering. Geen functietest. Exclusief vendor, cache, storage en node_modules.</p>
 <button className="ghost" disabled={!!pending} onClick={()=>execute('php')}>{spinner('php')||<ShieldCheck/>}PHP vergelijken</button>
 {versions?.map(v=><details key={v.version} className="sm230row"><summary>PHP {v.version} · {v.checked} {v.errors.length?' · ! '+v.errors.length:' ✓'}</summary>{v.errors.map(e=><div key={e}>{e}</div>)}</details>)}
 </section>
 </div>
 </>
}
function HealthReport({result:r,p,en,fix}:{result:Check;p:Project;en:boolean;fix:()=>void}){
 const t=(nl:string,english:string)=>en?english:nl;
 const checks:Array<[string,boolean|undefined,string]>=[
  ['HTTP',r.ok,(r.status||'—')+' · '+r.ms+' ms'],
  ['HTTPS',!p.secure&&!r.https?undefined:r.https,r.https?t('Certificaat geverifieerd','Certificate verified'):t('Niet bevestigd','Not verified')],
  [t('Projectmap','Project folder'),r.folder,r.folder?t('Gevonden','Found'):t('Ontbreekt','Missing')],
  ['PHP '+p.phpVersion,r.php,'FastCGI + CLI'],
  ['MySQL',r.databaseName?r.database:undefined,r.databaseName||t('Niet gekoppeld','Not linked')],
  [t('Achterliggende app','Backend'),r.backend,r.backend===undefined?t('Geen statusroute herkend','No known status endpoint'):'ImageGenerator · /api/status'],
  [t('Fouten · 15 min','Errors · 15 min'),r.criticalErrors===undefined?undefined:r.criticalErrors===0,r.criticalErrors===undefined?t('Geen log beschikbaar','No log available'):String(r.criticalErrors)]
 ];
 return <section className="panel" role="status">
  <h3><ShieldCheck/>{r.healthy?t('Websitecontrole geslaagd','Website checks passed'):t('Controle nodig','Needs attention')}</h3>
  <div className="sm24-checks">{checks.map(([name,ok,detail])=><div key={name} data-result={ok===undefined?'skip':ok?'ok':'fail'}>
   <b>{ok===undefined?'—':ok?'✓':'!'}</b><div>{name}<small translate="no">{detail}</small></div>
  </div>)}</div>
  <p>{t('MySQL controleert de gekoppelde databases via een alleen-lezen query, niet de gebruikerslogin van de website. Foutentelling: recente regels uit de Apache-projectlogboeken.','MySQL checks linked database names with a read-only query, not the site login. Errors are counted in recent Apache site logs.')}</p>
  {!r.healthy&&<div className="sm230warn">{r.backend===false?t('Open de website om de lokale studio te starten en test daarna opnieuw.','Open the site to start the local studio, then run the checks again.'):r.error||t('Controleer de gemarkeerde onderdelen.','Check the highlighted items.')}<button onClick={fix} className="ghost">Probleem oplossen</button></div>}
 </section>
}
function StackPanel({p,en}:{p:Project;en:boolean}){
 const t=(nl:string,english:string)=>en?english:nl;
 const [info,setInfo]=useState<SiteInfo>(),[key,choose]=useState(''),[port,setPort]=useState(''),[error,fail]=useState(''),[busy,wait]=useState(false);
 const selected=info?.recipes.find(r=>r.key===key)||info?.recipes[0];
 const plan=info?.plan;
 useEffect(()=>{
  let live=true;
  const load=()=>{if(!document.hidden)void window.localdeck.smart230({kind:'insights',id:p.id}).then((data:SiteInfo)=>{if(live)setInfo(data)}).catch(e=>{if(live)fail(actionError(e,en?'en':'nl'))})};
  load();
  const timer=plan?window.setInterval(load,10000):0;
  return ()=>{live=false;window.clearInterval(timer)};
 },[p.id,p.path,p.phpVersion,!!plan]);
 async function change(action:'once'|'auto'|'stop'|'refresh'){
  if(busy)return;
  wait(true);fail('');
  try{
   const next=await window.localdeck.smart230({kind:action==='refresh'?'insights':'companion',id:p.id,action,key:selected?.key,port:port?Number(port):selected?.port});
   setInfo(next);if(action==='refresh'){choose('');setPort('')}
  }catch(e){fail(actionError(e,en?'en':'nl'))}
  finally{wait(false)}
 }
 return <section className="panel">
  <div className="sm230bar"><h3><Code2/>{t('Projectherkenning','Project detection')}</h3>
   <button type="button" className="ghost" disabled={busy} onClick={()=>change('refresh')}><RefreshCw/>{t('Opnieuw scannen','Rescan')}</button>
  </div>
  {info&&<div className="sm230badges">{(info.labels.length?info.labels:[t('Niet herkend','Not recognized')]).map(label=><span className="good" translate="no" key={label}>{label}</span>)}</div>}
  {info?.publicFolder&&<p>{t('Aanbevolen documenthoofdmap: ','Suggested document root: ')}<code>/{info.publicFolder}</code></p>}
  {info?.imageGenerator&&<p>{t('Deze website start de studio zelf bij het openen. De monitor controleert /api/status zonder de studio zelf te starten.','This site starts the studio when opened. The monitor checks /api/status without starting the studio.')}</p>}
  {error&&<div className="sm230warn" role="alert">{error}</div>}
  {info&&(selected||plan)?<>
   <h3>{t('Achtergrondproces','Background process')}</h3>
   {plan?<div className="sm230warn"><div><b>{plan.running?t('Actief','Running'):plan.automatic?t('Start bij openen','Starts on open'):t('Gestopt','Stopped')}</b><p translate="no">{plan.label}</p></div>
    <button className="ghost" disabled={busy} onClick={()=>change('stop')}>{t('Stop en ontkoppel','Stop and unlink')}</button></div>:
    <div className="sm24-process">
     <label>{t('Startprofiel','Launch profile')}<select value={selected?.key} onChange={e=>{choose(e.target.value);setPort('')}}>{info.recipes.map(r=><option translate="no" key={r.key} value={r.key}>{r.kind==='queue'?'Laravel · queue:work':r.kind==='vite'?'npm · Vite':(r.kind==='node'?'Node.js':'Python')+' · '+r.entry}</option>)}</select></label>
     {selected?.port&&<label>{t('Lokale poort','Local port')}<input type="number" min="1024" max="65535" value={port||selected.port} onChange={e=>setPort(e.target.value)}/></label>}
     <div className="sm230actions"><button type="button" className="ghost" disabled={busy} onClick={()=>change('once')}>{t('Nu starten','Start now')}</button>
      <button type="button" className="primary" disabled={busy} onClick={()=>change('auto')}>{t('Bij openen starten','Start on open')}</button></div>
    </div>}
   <p>{t('Alleen na bevestiging, voor deze sessie. De taak stopt bij afsluiten van LocalDeck. Python en Node.js moeten op HOST=127.0.0.1 en PORT luisteren.','Confirmation is required for this session. The process stops when you quit LocalDeck. Python and Node.js must listen on HOST=127.0.0.1 and PORT.')}</p>
  </>:!info?.imageGenerator&&info?<p>{t('Geen ondersteund achtergrondproces gevonden. De bestanden blijven ongewijzigd.','No supported background process found. Files are left unchanged.')}</p>:null}
 </section>
}
export function Preferences230({state,action}:{state:AppState;action:StateAction}){
 const {settings}=state,en=settings.language==='en';
 const selected=settings.resumeLastServices?(settings.resumeSitesOnly?'sites':'last'):'manual';
 return <section className="sm230 panel sm230bar">
 <div><h3><RotateCcw/>{en?'Startup behavior':'Opstartgedrag'}</h3><p>{en?'Applies after a normal exit in app mode. Crash recovery has separate settings.':'Na normaal afsluiten in app-modus. Crashherstel heeft eigen instellingen.'}</p></div>
 <select aria-label={en?'Startup behavior':'Opstartgedrag'} value={selected} disabled={settings.runtimeMode!=='application'} onChange={event=>{
  const choice=event.currentTarget.value;
  void action(()=>window.localdeck.updateSettings({resumeLastServices:choice!=='manual',resumeSitesOnly:choice==='sites'}));
 }}>
  <option value="last">{en?'Resume previous services':'Laatste services hervatten'}</option>
  <option value="sites">{en?'Website dependencies only':'Alleen voor websites benodigde services'}</option>
  <option value="manual">{en?'On demand':'Bij gebruik'}</option>
 </select>
 </section>
}
export function Zip230({state}:{state:AppState}){
 const en=state.settings.language==='en';
 const [hash,set]=useState(''),[busy,run]=useState(false),[msg,show]=useState('');
 async function check(){
  run(true);show('');
  try{
   const result=await window.localdeck.smart230({kind:'zip',hash});
   if(result)show('✓ '+result.version+(result.checkedOnly?(en?' · ZIP checked. Nothing was installed.':' · ZIP gecontroleerd. Er is niets geïnstalleerd.'):''))
  }catch(e){show(actionError(e,en?'en':'nl'))}finally{run(false)}
 }
 return <div className="sm230 panel"><h3><FileArchive/>{en?'Check a ZIP file':'ZIP-bestand controleren'}</h3>
 <p>{en?'In folder mode, check a newer ZIP against the SHA-256 on the official download page. This is not a digital signature. You install the update yourself.':'Controleer in mapmodus een nieuwere ZIP met de SHA-256 van de officiële downloadpagina. Dit is geen digitale handtekening. Je installeert de update zelf.'}</p>
 <label>{en?'Publisher SHA-256':'SHA-256 van de uitgever'}<input spellCheck={false} value={hash} placeholder="SHA-256" onChange={e=>set(e.currentTarget.value.trim())}/></label>
 <button className="ghost" disabled={busy||!state.settings.folderMode||!/^[a-f0-9]{64}$/i.test(hash)} onClick={check}>{busy?<LoaderCircle className="spin"/>:<ShieldCheck/>}{en?'Check local ZIP file':'Controleer lokaal ZIP-bestand'}</button>
 <p role="status">{msg}</p></div>
}
