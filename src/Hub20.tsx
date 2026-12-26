import {useEffect,useState} from 'react';
import {Activity,Box,Blocks,ChevronRight,RefreshCw,ShieldCheck,Sparkles,Undo2} from 'lucide-react';
import type {DeckTool} from './DeckHome';
import {Extensions} from './Extensions';
import './hub20.css';

type Props={state:AppState;projectId:string;tool:'monitor'|'assistant'|'catalog';select:(key:DeckTool,id:string)=>void};
type Traffic={count:number;faults:number;bytes:number;p95:number|null;codes:string[];events:{at:string;method:string;route:string;status:number;ms:number;bytes:number}[];sql:{event:string;count:number;avg:number;max:number}[]|null};
type Change={id:string;from:number;to:number};
type Plan={changes:Change[];token:string;undo:Change[];blocked:string[]};
type Inventory={docker:boolean;tools:string[]};
const hint=(e:unknown)=>String(e).split('Error: ').pop()||'Error';
export function Hub20({state,tool,projectId,select}:Props){
 const en=state.settings.language==='en',t=(nl:string,eng:string)=>en?eng:nl;
 const [busy,working]=useState(false),[error,fail]=useState(''),[msg,notify]=useState('');
 const [data,show]=useState<Traffic>(),[live,tick]=useState(true),[filter,setFilter]=useState('');
 const [plan,preview]=useState<Plan>(),[models,list]=useState<string[]>([]),[model,pick]=useState(''),[reply,say]=useState('');
 const [inventory,detect]=useState<Inventory>(),[containers,setContainers]=useState<string[]>();
 const call=(action:string,extra={})=>window.localdeck.studio('hub',{action,projectId,...extra});
 const run=async(op:()=>Promise<void>)=>{
  fail('');notify('');working(true);try{await op()}catch(e){fail(hint(e))}finally{working(false)}
 };
 useEffect(()=>{
  let active=true,timer=0;
  if(tool==='catalog')void call('inventory').then(value=>{if(active)detect(value)}).catch(e=>fail(hint(e)));
  else {
   const poll=async()=>{
    try{if(!document.hidden){const result=await call('traffic');if(active)show(result)}}
    catch(e){if(active)fail(hint(e))}
    if(active&&live&&tool==='monitor')timer=window.setTimeout(poll,4200);
   };
   if(live||tool!=='monitor')void poll();
  }
  return()=>{active=false;clearTimeout(timer)};
 },[projectId,live,tool]);
 const status=<>{busy&&<p role="status">{t('Bezig…','Working…')}</p>}{error&&<p role="alert" className="d13-warning">{error}</p>}{msg&&<p role="status" className="h20-good">{msg}</p>}</>;
 const next=(key:DeckTool,label:string)=><button className="ghost" onClick={()=>select(key,projectId)}>{label}<ChevronRight/></button>;
 if(tool==='monitor'){
  const rows=data?.events.filter(r=>(r.method+' '+r.route+' '+r.status).toLowerCase().includes(filter.toLowerCase()))||[];
  return <section className="panel h20" translate="no">
   <div className="d13-title"><h2><Activity/>{t('Servermonitor','Server monitor')}</h2><div className="d13-stat">
    <button className="ghost" aria-pressed={live} onClick={()=>tick(!live)}>{live?'● Live · '+t('Pauzeren','Pause'):t('Hervatten','Resume')}</button>
    <button disabled={busy} className="ghost" onClick={()=>void run(async()=>show(await call('traffic')))}><RefreshCw/>{t('Nu ophalen','Refresh')}</button>
    {next('assistant','Doctor Pro')}
   </div></div>
   {status}
   <p>{t('Actieve website · laatste 256 kB, maximaal 2.000 verzoeken. De lijst toont de laatste 80.','Current website · last 256 KB, up to 2,000 requests. The list shows the latest 80.')}</p>
   <div className="h20-counters">{[[t('Verzoeken','Requests'),data?.count],[t('HTTP-fouten','HTTP errors'),data?.faults],['P95',data?.p95!=null?data.p95+' ms':'—'],[t('Verstuurd','Sent'),data?Math.round(data.bytes/1024)+' kB':'—']].map(([label,n])=><div key={label}><small>{label}</small><b>{n??'—'}</b></div>)}</div>
   <div className="d13-title"><h3>HTTP</h3><input type="search" value={filter} onChange={e=>setFilter(e.target.value)} placeholder={t('Route, status of methode','Route, status or method')}/></div>
   {rows.length?<div className="h20-list"><table><thead><tr><th>{t('Tijd','Time')}</th><th>Status</th><th>Route</th><th>ms</th></tr></thead><tbody>
    {rows.map((r,i)=><tr key={i}><td>{r.at.slice(12)}</td><td className={r.status<400?'h20-good':'h20-warn'}>{r.status}</td><td>{r.method} {r.route}</td><td>{r.ms}</td></tr>)}
   </tbody></table></div>:<p>{filter?t('Geen resultaten.','No matches.'):t('Open de website via LocalDeck en vernieuw de pagina om verkeer te zien.','Open the site from LocalDeck and refresh it to see traffic.')}</p>}
   <h3>{t('Recente foutcodes','Recent error codes')}</h3><p>{data?.codes.join(' · ')||t('Geen codes gevonden.','No codes found.')}</p>
   <h3>MySQL · {t('hele server sinds start','server-wide since start')}</h3>
   {data?.sql?.length?<div className="h20-list"><table><thead><tr><th>SQL</th><th>{t('Aantal','Count')}</th><th>{t('Gem.','Avg')} ms</th><th>Max ms</th></tr></thead><tbody>{data.sql.map(s=><tr key={s.event}><td>{s.event}</td><td>{s.count}</td><td>{s.avg}</td><td>{s.max}</td></tr>)}</tbody></table></div>:<p>{t('Start de eigen MySQL-service. Metingen vereisen Performance Schema.','Start the included MySQL service. Measurements require Performance Schema.')}</p>}
  </section>
 }
 if(tool==='assistant'){
  const errors=state.diagnostics.filter(s=>s.status!=='ok'),site=state.projectHealth.find(p=>p.projectId===projectId);
  const items=site?.checks.filter(s=>s.status!=='ok')||[];
  const changes=(edits:Change[],undo=false)=><ul>{edits.map(s=><li key={s.id}><b>{s.id}</b> {undo?s.to:s.from} → {undo?s.from:s.to}</li>)}</ul>;
  const apply=(op:'apply'|'undo')=>void run(async()=>{
   if(!window.confirm(t('Pas alleen de getoonde servicepoorten aan? Services blijven gestopt.','Change only the listed service ports? Services will stay stopped.')))return;
   preview(await call(op,{token:plan?.token,confirmed:true}));notify(t('Poorten bijgewerkt.','Ports updated.'));
  });
  const advice=data?.codes.map(c=>c.toLowerCase()).join(' ')||'';
  return <section className="panel h20" translate="no">
   <div className="d13-title"><h2><ShieldCheck/>Doctor Pro</h2>{next('monitor','Monitor')}</div>
   <p>{t('Controleer eerst de status. Bekijk welke poorten moeten veranderen en draai de laatste wijziging zo nodig terug in deze sessie.','Check health first. Preview port changes and undo the last change during this session.')}</p>
   <div className="d13-stat">
    <button className="primary" disabled={busy} onClick={()=>void run(async()=>preview(await call('diagnose')))}>{t('Problemen zoeken','Scan for issues')}</button>
    <button className="ghost" disabled={busy} onClick={()=>void run(async()=>preview(await call('diagnose',{standard:true})))}>{t('Controleer standaardpoorten','Check default ports')}</button>
   </div>
   {status}
   {plan&&<>
    {plan.blocked.length>0&&<p className="h20-warn">{t('Niet beschikbaar, niets gewijzigd: ','Unavailable, nothing changed: ')}{plan.blocked.join(', ')}</p>}
    {plan.changes.length>0&&<div className="h20-box"><h3>{t('Voorgestelde poorten','Suggested ports')}</h3>{changes(plan.changes)}<button className="ghost" disabled={busy} onClick={()=>apply('apply')}>{t('Toepassen','Apply')}</button></div>}
    {plan.undo.length>0&&<div className="h20-box">{changes(plan.undo,true)}<button className="ghost" disabled={busy} onClick={()=>apply('undo')}><Undo2/>{t('Vorige poorten herstellen','Restore previous ports')}</button></div>}
    <h3>{t('Aandachtspunten','Findings')} · {items.length+errors.length}</h3>
    {[...items,...errors].map((x,i)=><div className="h20-box" key={i}><b>{x.label}</b><p>{state.settings.privacyMode?x.status:x.detail}</p></div>)}
   </>}
   {!!advice&&<div className="h20-box"><h3>{t('Lokale foutanalyse','Local error analysis')}</h3>
    <p>{Array.from(new Set(data?.codes)).join(' · ')}</p>
    {/php/.test(advice)&&<p>{t('Controleer de PHP-versie, de extensies en de syntax met de PHP-test.','Check the PHP version, extensions and syntax with PHP checks.')}</p>}
    {/ah01630|ah01276/.test(advice)&&<p>{t('Controleer de ingestelde documentmap en of daar een index.php of index.html staat.','Verify the document root and the presence of index.php or index.html.')}</p>}
    {/ah010|ah011|ah024/.test(advice)&&<p>{t('Controleer de PHP-service en de poort voor deze website.','Check the PHP service and the site port.')}</p>}
    {next('php',t('PHP-test','PHP checks'))}
   </div>}
   <h3><Sparkles/>{t('Optioneel: lokaal AI-advies','Optional: local AI advice')}</h3>
   <p>{t('Vereist Ollama voor Windows met een lokaal model. Alleen servicestatus, poorten, aantallen en foutcodes worden lokaal doorgegeven. Geen logregels of bestanden. Het advies voert niets uit.','Requires Ollama for Windows and a local model. Only service status, ports, counters and error codes are passed locally. No log lines or files. Suggestions never run automatically.')}</p>
   <div className="d13-stat"><button className="ghost" disabled={busy} onClick={()=>void run(async()=>{const a=await call('models');list(a);pick(a[0]||'');if(!a.length)notify(t('Geen lokaal model.','No local model.'))})}>{t('Lokale modellen zoeken','Find local models')}</button>
    {!!models.length&&<><select value={model} onChange={e=>pick(e.target.value)}>{models.map(x=><option key={x}>{x}</option>)}</select><button disabled={busy} className="primary" onClick={()=>void run(async()=>say(await call('advice',{confirmed:true,model})))}>{t('Vraag advies','Get advice')}</button></>}
   </div>{reply&&<pre>{reply}</pre>}
  </section>
 }

 return <section className="panel h20" translate="no">
  <div className="d13-title"><h2><Blocks/>{t('Extensies','Extensions')}</h2>{next('maintenance',t('Pakketbeheer','Package manager'))}</div>
  <p>{t('Deze ingebouwde hulpmiddelen werken offline. Je kunt ze afzonderlijk aanzetten in deze werkruimte.','These built-in utilities work offline. Enable them individually in this workspace.')}</p>
  <Extensions en={en}/>
  <div className="d13-title"><h3><Box/>{t('Lokale koppelingen','Local integrations')}</h3>{next('servers',t('Servers beheren','Manage servers'))}</div>
  <p>{t('Een vinkje betekent dat de adapter een lokaal programma of client heeft gevonden. De databaseserver zelf kan apart nodig zijn.','A check means that a local binary or client was found. The database server itself may be required separately.')}</p>
  <div className="h20-cards">{[['node','Node.js'],['python','Python'],['nginx','Nginx'],['caddy','Caddy'],['maria',t('MariaDB-client','MariaDB client')],['postgres',t('PostgreSQL-client','PostgreSQL client')],['docker','Docker Desktop']].map(([key,title])=>{
   const ok=key==='docker'?inventory?.docker:inventory?.tools.includes(key);
   return <div key={key} className="h20-box"><b>{title}</b><p className={ok?'h20-good':''}>{ok?'✓ '+t('Gevonden','Detected'):inventory?t('Niet gevonden','Not found'):'…'}</p></div>
  })}</div>
  <div className="d13-stat"><button type="button" className="ghost" disabled={busy||!inventory?.docker} onClick={()=>void run(async()=>setContainers(await call('containers')))}>{t('Lokale Docker-containers bekijken','List local Docker containers')}</button></div>
  {status}
  {containers&&<pre>{containers.join('\n')||t('Geen containers.','No containers.')}</pre>}
 </section>
}
