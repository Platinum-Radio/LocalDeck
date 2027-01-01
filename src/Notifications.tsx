import {useState} from 'react';
import {AlertTriangle, Bell, CheckCircle2, ChevronLeft, ChevronRight, RefreshCw, Terminal, Trash2} from 'lucide-react';
import {importantNotifications, notificationLimit, type ImportantNotification} from '../electron/notifications';
import type {StateAction} from './ControlCenter';
import {effectiveLanguage, localeFor, type UiLanguage} from './i18n';
import './notifications.css';

function labels(language:UiLanguage){
 const t=(nl:string,en:string,de:string,fr:string,es:string)=>({nl,en,de,fr,es})[language];
 return {
  title:t('Belangrijke meldingen','Important notifications','Wichtige Meldungen','Notifications importantes','Notificaciones importantes'),
  open:t('Meldingen en logboek','Notifications and log','Meldungen und Protokoll','Notifications et journal','Notificaciones y registro'),
  empty:t('Geen belangrijke meldingen.','No important notifications.','Keine wichtigen Meldungen.','Aucune notification importante.','No hay notificaciones importantes.'),
  active:t('Actief','Active','Aktiv','Actif','Activa'),
  service:t('Controleer deze service.','Check this service.','Diesen Dienst überprüfen.','Vérifiez ce service.','Comprueba este servicio.'),
  critical:t('Kritiek','Critical','Kritisch','Critique','Crítico'),
  error:t('Fout','Error','Fehler','Erreur','Error'),
  warning:t('Waarschuwing','Warning','Warnung','Avertissement','Aviso'),
  previous:t('Vorige','Previous','Zurück','Précédent','Anterior'),
  next:t('Volgende','Next','Weiter','Suivant','Siguiente'),
  log:t('Volledig logboek','Full log','Vollständiges Protokoll','Journal complet','Registro completo'),
  all:t('Alle bronnen','All sources','Alle Quellen','Toutes les sources','Todas las fuentes'),
  search:t('Zoeken in het logboek','Search log','Protokoll durchsuchen','Rechercher dans le journal','Buscar en el registro'),
  collect:t('Services inlezen','Read service logs','Dienstprotokolle laden','Lire les journaux des services','Leer registros de servicios'),
  clear:t('Wissen','Clear','Leeren','Effacer','Borrar'),
  noResults:t('Geen gebeurtenissen gevonden.','No events found.','Keine Ereignisse gefunden.','Aucun événement trouvé.','No se encontraron eventos.'),
  privacy:t('Logboek verborgen in privacymodus.','Log hidden in privacy mode.','Protokoll im Datenschutzmodus verborgen.','Journal masqué en mode privé.','Registro oculto en modo privado.'),
 };
}

function timestamp(value:string, language:UiLanguage){
 const time=new Date(value);
 return Number.isFinite(time.getTime())?time.toLocaleTimeString(localeFor(language)):'—';
}

type Props={items:ImportantNotification[];settings:AppSettings;openAll?:()=>void};
export function Notifications({items,settings,openAll}:Props){
 const language=effectiveLanguage(settings.language),copy=labels(language);
 const [page,setPage]=useState(0);
 const total=Math.ceil(items.length/notificationLimit);
 const current=Math.max(0,Math.min(page,total-1));
 const start=current*notificationLimit;
 return <section className="panel ld-notifications" aria-label={copy.title}>
  <div className="ld-alertHead">
   <h3><Bell aria-hidden="true"/>{copy.title}{items.length>0&&<small>{items.length}</small>}</h3>
   {openAll&&<button type="button" className="ghost" onClick={openAll}>{copy.open}<ChevronRight aria-hidden="true"/></button>}
  </div>
  {!items.length?<p className="ld-clear"><CheckCircle2 aria-hidden="true"/>{copy.empty}</p>:
   <ol className="ld-alerts">
    {items.slice(start,start+notificationLimit).map(item=><li key={item.id} data-level={item.level}>
     <span className="ld-severity"><AlertTriangle aria-hidden="true"/>{copy[item.level]}</span>
     <div>
      <b translate="no">{settings.privacyMode?'••••':item.source}</b>
      {item.occurrences>1&&<small> ×{item.occurrences}</small>}
      {settings.privacyMode?null:item.message.length>145?
       <details><summary>{item.message.slice(0,142)}…</summary><p>{item.message}</p></details>:
       <p>{item.message||copy.service}</p>}
     </div>
     {item.at?<time dateTime={item.at}>{timestamp(item.at,language)}</time>:<small>{copy.active}</small>}
    </li>)}
   </ol>}
  {total>1&&<div className="ld-alertFoot">
   <small>{start+1}–{Math.min(start+notificationLimit,items.length)} / {items.length}</small>
   {!openAll&&<>
    <button className="ghost" type="button" disabled={!current} onClick={()=>setPage(current-1)}><ChevronLeft/>{copy.previous}</button>
    <button className="ghost" type="button" disabled={current===total-1} onClick={()=>setPage(current+1)}>{copy.next}<ChevronRight/></button>
   </>}
  </div>}
 </section>;
}

// Render the combined service history only when requested. Its source, search,
// refresh and clear controls do not change the rules for the notifications bell.
export function ControlLogs({state,action}:{state:AppState;action:StateAction}){
 const language=effectiveLanguage(state.settings.language),copy=labels(language);
 const [open,setOpen]=useState(false),[source,setSource]=useState(''),[query,setQuery]=useState('');
 const visible=open&&!state.settings.privacyMode;
 const sources=visible?[...new Set(state.logs.map(log=>log.source))]:[];
 const current=sources.includes(source)?source:'';
 const match=query.trim().toLowerCase();
 const logs=visible?state.logs.filter(log=>(!current||log.source===current)&&(!match||log.message.toLowerCase().includes(match))):[];
 return <div className="ld13 ld-notificationPage">
  <Notifications settings={state.settings} items={importantNotifications(state)}/>
  <details className="panel ld-logBook" onToggle={event=>setOpen(event.currentTarget.open)}>
   <summary><Terminal aria-hidden="true"/> {copy.log}</summary>
   {state.settings.privacyMode?<p>{copy.privacy}</p>:visible&&<>
    <div className="ld-logControls">
     <select aria-label={copy.all} value={current} onChange={event=>setSource(event.target.value)}>
      <option value="">{copy.all}</option>
      {sources.map(item=><option translate="no" key={item} value={item}>{item}</option>)}
     </select>
     <input type="search" aria-label={copy.search} value={query} onChange={event=>setQuery(event.target.value)} placeholder={copy.search}/>
     <button type="button" className="ghost" onClick={()=>void action(()=>window.localdeck.collectLogs())}><RefreshCw/>{copy.collect}</button>
     <button type="button" className="ghost" onClick={()=>void action(()=>window.localdeck.clearLogs())}><Trash2/>{copy.clear}</button>
     <small>{logs.length} / {state.logs.length}</small>
    </div>
    {!logs.length?<p>{copy.noResults}</p>:<div className="logList" translate="no">
     {logs.map(log=><div className={'log '+log.level} key={log.id}><i/><time dateTime={log.at}>{timestamp(log.at,language)}</time><b>{log.source}</b><span>{log.message}</span></div>)}
    </div>}
   </>}
  </details>
 </div>;
}
