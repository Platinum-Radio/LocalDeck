import {useEffect,useState} from 'react';
import {ArrowUpFromLine,Brush,CheckCircle2,History,Loader2,ScanSearch,ShieldCheck} from 'lucide-react';
import {effectiveLanguage,localeFor} from './i18n';
import './hosting230.css';

type Target={host:string;login:string;folder:string;port:number};
type Change={name:string;kind:'add'|'remove'|'replace';bytes:number};
type Plan={kind:'clean'|'publish'|'restore'|'rollback';target?:Target;files:Change[];skipped:number;unchanged:number;conflicts:string[];token:string};
type Entry={id:string;when:string;kind:'clean'|'publish';target?:Target;count:number};
const address=(t:Target)=>t.login+'@'+t.host+':'+t.port+t.folder;
const size=(n:number)=>n>=1048576?(n/1048576).toFixed(1)+' MiB':n>=1024?Math.ceil(n/1024)+' KiB':n+' B';

export default function Hosting230({state,tool}:{state:AppState;action?:unknown;tool?:'clean'|'hosting'}){
 const lang=effectiveLanguage(state.settings.language);
 const t=(nl:string,en:string,de?:string,fr?:string,es?:string)=>({nl,en,de,fr,es}[lang]??en);
 const [clean,setClean]=useState(tool==='clean');
 const [project,setProject]=useState(state.projects[0]?.id||'');
 const [target,setTarget]=useState<Target>({host:'',login:'',port:22,folder:'/public_html'});
 const [plan,setPlan]=useState<Plan>();
 const [archive,setArchive]=useState<Entry[]>([]);
 const [checked,select]=useState<string[]>([]);
 const [busy,wait]=useState<'preview'|'apply'>();
 const [confirmed,confirm]=useState(false);
 const [message,notify]=useState(''),[error,fail]=useState('');
 const api=window.localdeck.hosting230;
 const reset=()=>{setPlan(undefined);select([]);confirm(false);notify('');fail('')};
 const refresh=async()=>{
  try{setArchive(await api({action:'history'}))}
  catch{fail(t('Herstelgeschiedenis niet beschikbaar.','Recovery history unavailable.'))}
 };
 useEffect(()=>{void refresh()},[]);
 useEffect(()=>{setClean(tool==='clean');reset()},[tool]);
 const run=async(request:{action:string;[key:string]:unknown})=>{
  const commit=request.action==='apply';
  if(!commit)reset();
  wait(commit?'apply':'preview');notify('');fail('');
  try{
   const result=await api(request);
   if(commit){
    reset();
    notify(result.cancelled?t('Geannuleerd','Cancelled','Abgebrochen','Annulé','Cancelado'):
     t('Verwerkt','Processed','Verarbeitet','Traités','Procesados')+': '+result.changed+
      (result.checkpoint?' · '+t('Herstelpunt gemaakt','Recovery point created','Wiederherstellungspunkt erstellt','Point de restauration créé','Punto de restauración creado')+' ('+size(result.archived)+')':''));
   }else setPlan(result);
  }catch(e){
   setPlan(undefined);
   fail(String(e).replace(/^Error: Error invoking remote method '[^']+': (Error: )?/i,'')+
    (commit?' '+t('Controleer de herstelpunten; een deel kan al verwerkt zijn.','Check recovery points; some changes may already have been made.'):''));
  }finally{if(commit)await refresh();wait(undefined)}
 };
 const update=(patch:Partial<Target>)=>{reset();setTarget({...target,...patch})};
 const labels={
  publish:t('Publiceren','Publish','Veröffentlichen','Publier','Publicar'),
  rollback:t('Server herstellen','Restore server','Server wiederherstellen','Restaurer le serveur','Restaurar servidor'),
  clean:t('Archiveren en opruimen','Archive and clean','Archivieren und bereinigen','Archiver et nettoyer','Archivar y limpiar'),
  restore:t('Lokaal herstellen','Restore locally','Lokal wiederherstellen','Restaurer localement','Restaurar localmente')
 };
 const kinds={
  add:t('Nieuw','New','Neu','Nouveau','Nuevo'),
  remove:t('Verwijderen','Remove','Entfernen','Supprimer','Eliminar'),
  replace:t('Vervangen','Replace','Ersetzen','Remplacer','Reemplazar')
 };
 const points=archive.filter(a=>clean===(a.kind==='clean'));
 const selected=new Set(checked);
 const available=!!state.projects.find(p=>p.id===project);
 return <section className="hc230">
  <div className="hc230-bar">
   <button className={clean?'ghost':'primary'} disabled={!!busy} aria-pressed={!clean} onClick={()=>{setClean(false);reset()}}><ArrowUpFromLine/> Hosting Connect</button>
   <button className={clean?'primary':'ghost'} disabled={!!busy} aria-pressed={clean} onClick={()=>{setClean(true);reset()}}><Brush/> Smart Cleaner</button>
  </div>
  <article>
   <div className="hc230-bar"><h2>{clean?t('Veilig ruimte vrijmaken','Free up space safely','Speicherplatz freigeben','Libérer de l’espace','Liberar espacio'):t('Website publiceren','Publish a website','Website veröffentlichen','Publier un site','Publicar un sitio')}</h2>
   <span className="hc230-pill"><ShieldCheck/>{clean?'30+ '+t('dagen','days','Tage','jours','días'):'SFTP · OpenSSH'}</span></div>
   {clean?<p>{t('Selecteer oude installatielogs, afgebroken downloads of dubbele installatiebestanden. Actieve onderdelen, websites en databases blijven staan. De gecomprimeerde herstelkopie gebruikt ook schijfruimte.','Select old installation logs, interrupted downloads or duplicate staging files. Active components, sites and databases are untouched. The compressed recovery copy also takes up disk space.')}</p>:<>
    <p>{t('De eerste stap leest alleen lokale en externe bestanden. Gebruik een bestaande servermap, een vertrouwde host in known_hosts en een standaardsleutel of Windows SSH-agent. Geen wachtwoord nodig.','The first step only reads local and remote files. Use an existing server directory, a trusted host in known_hosts, and a default key or Windows SSH agent. No password required.')}</p>
    <div className="hc230-form">
     <label>Website<select disabled={!!busy} value={available?project:''} onChange={e=>{reset();setProject(e.target.value)}}>
      <option value="" disabled>{t('Kies een website','Select a site','Website wählen','Choisir un site','Elegir sitio')}</option>
      {state.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
     </select></label>
     <label>Host<input disabled={!!busy} value={target.host} autoComplete="off" placeholder="sftp.example.com" onChange={e=>update({host:e.target.value.trim()})}/></label>
     <label>{t('Poort','Port','Port','Port','Puerto')}<input type="number" min={1} max={65535} disabled={!!busy} value={target.port||''} onChange={e=>update({port:Number(e.target.value)})}/></label>
     <label>{t('Gebruiker','User','Benutzer','Utilisateur','Usuario')}<input autoComplete="off" disabled={!!busy} value={target.login} placeholder="web" onChange={e=>update({login:e.target.value.trim()})}/></label>
     <label className="hc230-folder">{t('Servermap','Server folder','Serverordner','Dossier du serveur','Carpeta del servidor')}<input disabled={!!busy} value={target.folder} onChange={e=>update({folder:e.target.value})}/></label>
    </div>
    <p>{t('Alleen webbestanden uit de publieke map. Geen SQL, .env of standaardconfiguratie. Controleer zelf op privégegevens en PHP-ondersteuning. Maximaal 8 MiB per bestand, 64 MiB totaal, 1.000 bestanden.','Only web files in the document root. No SQL, .env or standard configuration. Check for private data and PHP support yourself. Limits: 8 MiB per file, 64 MiB total, 1,000 files.')}</p>
   </>}
   <div className="hc230-bar">
    <button className="primary" disabled={!!busy||!clean&&(!available||!target.host||!target.login||!target.folder||!target.port)} onClick={()=>void run(clean?{action:'scan'}:{action:'inspect',connect:true,target,projectId:project})}><ScanSearch/>
     {clean?t('Lokale scan','Scan locally','Lokal prüfen','Analyse locale','Analizar localmente'):t('Verbinden en vergelijken','Connect and compare','Verbinden und vergleichen','Connecter et comparer','Conectar y comparar')}</button>
    {busy==='preview'&&<button className="ghost" onClick={()=>void api({action:'cancel'}).catch(()=>{})}>{t('Annuleren','Cancel','Abbrechen','Annuler','Cancelar')}</button>}
   </div>
   {busy&&<p role="status"><Loader2 className="spin"/> {busy==='preview'?t('Controleren…','Checking…','Prüfen…','Vérification…','Comprobando…'):t('Bezig. Sluit LocalDeck niet af.','Working. Do not close LocalDeck.')}</p>}
   {message&&<p role="status"><CheckCircle2/> {message}</p>}
   {error&&<p role="alert">{error}</p>}
  </article>
  {plan&&<article>
   <div className="hc230-bar"><h3>{t('Voorvertoning','Preview','Vorschau','Aperçu','Vista previa')} · {labels[plan.kind]}</h3>
    <span className="hc230-pill">{plan.files.length} {t('verschillen','differences','Unterschiede','différences','diferencias')}</span>
   </div>
   {plan.target&&<code>{address(plan.target)}</code>}
   <p>{plan.unchanged} {t('ongewijzigd','unchanged','unverändert','inchangés','sin cambios')} · {plan.skipped} {t('uitgesloten','excluded','ausgeschlossen','exclus','excluidos')}</p>
   {plan.conflicts.length>0&&<details><summary>{t('Overgeslagen: tussentijds gewijzigd','Skipped: changed since backup')} ({plan.conflicts.length})</summary>{plan.conflicts.map(name=><p key={name}>{name}</p>)}</details>}
   {!!plan.files.length&&<>
    <label className="hc230-check"><input type="checkbox" disabled={!!busy} checked={selected.size===plan.files.length} onChange={e=>{select(e.target.checked?plan.files.map(f=>f.name):[]);confirm(false)}}/>{t('Alles selecteren','Select all','Alle auswählen','Tout sélectionner','Seleccionar todo')}</label>
    <div className="hc230-files">
     {plan.files.map(f=><label key={f.name} className="hc230-check"><input type="checkbox" checked={selected.has(f.name)} disabled={!!busy} onChange={e=>{select(e.target.checked?[...checked,f.name]:checked.filter(n=>n!==f.name));confirm(false)}}/><code>{f.name}</code><span>{kinds[f.kind]}</span><small>{size(f.bytes)}</small></label>)}
    </div>
    <p>{selected.size} · {size(plan.files.reduce((n,f)=>n+(selected.has(f.name)?f.bytes:0),0))} · {plan.kind==='rollback'?t('Nieuwe bestanden worden verwijderd, gewijzigde bestanden teruggezet.','New files will be removed; changed files will be restored.'):plan.kind==='restore'?t('Bestaande bestanden worden nooit overschreven.','Existing files are never overwritten.'):t('Vooraf wordt een versleuteld herstelpunt gemaakt op deze pc.','An encrypted recovery point is created on this PC first.')}</p>
    <div className="hc230-bar">
     <label className="hc230-check"><input type="checkbox" disabled={!!busy||!selected.size} checked={confirmed} onChange={e=>confirm(e.target.checked)}/>{t('Ik heb de selectie en het doel gecontroleerd.','I checked the selection and destination.','Auswahl und Ziel geprüft.','Sélection et destination vérifiées.','He verificado la selección y el destino.')}</label>
     <button className="primary" disabled={!!busy||!confirmed||!selected.size} onClick={()=>void run({action:'apply',token:plan.token,files:checked,confirmed:true})}>{labels[plan.kind]}</button>
    </div>
   </>}
  </article>}
  <article>
   <div className="hc230-bar"><History/><h3>{t('Herstelpunten','Recovery points','Wiederherstellungspunkte','Points de restauration','Puntos de restauración')} · {points.length}</h3></div>
   <p>{t('Alleen toegankelijk met hetzelfde Windows-account. Controleer een herstelpunt voor je het terugzet.','Requires the same Windows account. Review a recovery point before restoring it.')}</p>
   {points.map(point=><div className="hc230-bar hc230-entry" key={point.id}>
    <span>{new Date(point.when).toLocaleString(localeFor(lang))} · {point.count} {point.target&&<code>{address(point.target)}</code>}</span>
    <button className="ghost" disabled={!!busy} onClick={()=>void run({action:'preview-recovery',connect:!!point.target,id:point.id})}>{point.target?t('Vergelijk met server','Compare with server','Mit Server vergleichen','Comparer au serveur','Comparar con servidor'):t('Herstel bekijken','Preview restore','Vorschau','Aperçu','Vista previa')}</button>
   </div>)}
  </article>
 </section>;
}
