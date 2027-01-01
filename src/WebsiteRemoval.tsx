import {useEffect,useRef,useState} from 'react';
import {AlertTriangle,Archive,ArrowRight,Database,FolderOpen,HardDrive,LockKeyhole,RefreshCw,ShieldCheck,Trash2,X} from 'lucide-react';
import type {WebsiteIssue, WebsiteRemoval} from '../electron/types';
import type {StateAction} from './ControlCenter';
import {clearWebsiteCache} from './DeckHome';
import './website-removal.css';

const issueKey=(issue:WebsiteIssue)=>issue.id+':'+JSON.stringify(issue.present);
const message=(error:unknown)=>String(error instanceof Error?error.message:error).replace(/^Error invoking remote method '[^']+': (Error: )?/i,'');

export function useMissingWebsites(ready:boolean,paused:boolean){
 const [issues,setIssues]=useState<WebsiteIssue[]>([]);
 const [later,defer]=useState<string[]>([]);
 useEffect(()=>{
  if(!ready||paused)return;
  let alive=true,timer=0;
  async function check(first=false){
   try{
    const next=await window.localdeck.scanWebsites();
    if(alive&&Array.isArray(next)){
     setIssues(old=>JSON.stringify(next)===JSON.stringify(old)?old:next);
     defer(old=>old.some(key=>!next.some(i=>issueKey(i)===key))?old.filter(key=>next.some(i=>issueKey(i)===key)):old);
    }
   }catch{/* Retry when a busy or temporarily unavailable folder can be read again. */}
   finally{if(alive)timer=window.setTimeout(()=>void check(),first?1800:3500)}
  }
  void check(true);
  return()=>{alive=false;window.clearTimeout(timer)};
 },[ready,paused]);
 return {issues,visible:issues.filter(item=>!later.includes(issueKey(item))),dismiss:()=>defer(issues.map(issueKey))};
}

export function MissingWebsites({state,items,review,close}:{state:AppState;items:WebsiteIssue[];review:(p:Project)=>void;close:()=>void}){
 const en=state.settings.language==='en',t=(nl:string,eng:string)=>en?eng:nl;
 const active=items.filter(item=>state.projects.some(p=>p.id===item.id));
 const issue=active.find(item=>item.present?.length)??active.find(item=>item.databases.length)??active[0];
 if(!issue)return null;
 const site=state.projects.find(p=>p.id===issue.id)!;
 return <section className="ld13 ws-alert" role="status" translate="no">
  <AlertTriangle/><div><b>{t('Map ontbreekt: ','Missing folder: ')}{site.name}{active.length>1&&t(' · nog ',' · ')+(active.length-1)+t(' andere',' more')}</b>
   <p>{issue.present?.length?t('Database '+issue.present.join(', ')+' bestaat nog. Wil je die ook verwijderen?','Database '+issue.present.join(', ')+' still exists. Delete it too?'):
    issue.present===null?t('Controleer in MySQL of de gekoppelde database nog bestaat.','Check whether the linked database still exists in MySQL.'):
    t('Er is niets gewist. Controleer de resterende gegevens bij Websites.','Nothing was deleted. Review the remaining data under Websites.')}</p>
  </div>
  <button className="ghost" onClick={()=>review(site)}>{t('Controleren','Review')}<ArrowRight/></button>
  <button className="ws-dismiss" onClick={close} title={t('Later bekijken bij Websites','Review later under Websites')} aria-label={t('Later bekijken','Review later')}><X/></button>
 </section>;
}

export function ProjectRemovalDialog({project,state,action,close}:{project:Project;state:AppState;action:StateAction;close:()=>void}){
 const en=state.settings.language==='en',t=(nl:string,eng:string)=>en?eng:nl;
 const modal=useRef<HTMLDialogElement>(null),generation=useRef(0);
 const [plan,setPlan]=useState<WebsiteRemoval>(),[error,setError]=useState(''),[accepted,setAccepted]=useState(false);
 const [busy,setBusy]=useState(false),[checking,setChecking]=useState(true),[permanent,confirm]=useState(false);
 const load=async(start=false)=>{
  const turn=++generation.current;
  setAccepted(false);setChecking(true);setError('');setPlan(undefined);confirm(false);
  try{
   const next=await window.localdeck.projectRemovalPreview(project.id,start);
   if(turn===generation.current){setPlan(next);confirm(!next.missing&&(!!project.parentProjectId||next.projectIds.length!==1))}
  }catch(e){if(turn===generation.current)setError(message(e))}
  finally{if(turn===generation.current)setChecking(false)}
 };
 useEffect(()=>{
  const dialog=modal.current!;
  dialog.showModal();
  void load();
  return()=>{generation.current++;dialog.close()};
 },[project.id]);
 const blocked=!!plan?.sharedDatabases.length;
 const unknown=plan?.present===null;
 const clouds=state.projects.filter(p=>plan?.projectIds.includes(p.id))
  .flatMap(p=>p.installedApps?.filter(a=>a.kind==='nextcloud'||a.nextcloud)??[]);
 const hasCloud=clouds.length>0;
 const confirming=permanent||(hasCloud&&!plan?.missing);
 const deletionAllowed=!!plan&&!blocked&&(!plan.missing||!unknown);
 const recycle=!!plan&&!plan.missing&&!blocked&&!confirming&&!hasCloud;
 const finish=async(keep:boolean,archive=false)=>{
  if(!plan||plan.projectId!==project.id||checking||busy||(keep&&hasCloud)||(archive?!recycle:!keep&&(!deletionAllowed||!confirming||!accepted)))return;
  setBusy(true);setError('');
  const ok=await action(async()=>{
   try{
    if(archive)await window.localdeck.studio('trash',{action:'move',id:project.id,signature:plan.signature});
    const next=archive?await window.localdeck.getState():keep?await window.localdeck.forgetMissingProject(project.id,plan.signature):
     await window.localdeck.removeProject(project.id,accepted,plan.signature);
    if(next.projects.some(p=>p.id===project.id))throw Error(t('Website niet verwijderd.','Site not removed.'));
    clearWebsiteCache(plan.projectIds);
    return next;
   }catch(e){setError(message(e));throw e}
  },{success:{title:archive?t('Website naar prullenbak verplaatst','Site moved to recycle bin'):keep?t('Website uit overzicht gehaald','Site removed from list'):t('Website verwijderd','Website deleted'),
    message:archive?t('Terugzetten via Werkbank → Overdracht & herstel → Prullenbak.','Restore via Workbench → Transfer & recovery → Trash.'):keep?t('De overige bestanden en databases zijn bewaard.','Remaining files and databases were kept.'):plan.name+t(' en de bevestigde onderdelen zijn verwijderd.',' and the confirmed items have been deleted.')}});
  setBusy(false);
  if(ok)close();else{setPlan(undefined);setAccepted(false)}
 };
 return <dialog className="ld13 ws-confirm" ref={modal} aria-labelledby="ws-confirm-title" aria-describedby="ws-confirm-desc"
  translate="no" onCancel={e=>{e.preventDefault();if(!busy)close()}} onKeyDown={e=>e.stopPropagation()}>
  <div className="ws-confirm-heading">
   <span><AlertTriangle/>{plan?.missing?t('Map ontbreekt','Folder missing'):t('Website verwijderen','Delete website')}</span>
   <button type="button" disabled={busy} onClick={close} aria-label={t('Sluiten','Close')}><X/></button>
  </div>
  <h2 id="ws-confirm-title">{project.name}</h2>
  <p id="ws-confirm-desc">{!plan?t('Controle van mappen en koppelingen','Checking folders and links'):plan.missing?
   plan.present?.length?t('De map is verwijderd of verplaatst. De database bestaat nog. Wil je deze ook verwijderen?','The folder was removed or moved. The database still exists. Delete it too?'):
    t('De map is verwijderd of verplaatst. Wat wil je met de resterende gegevens doen?','The folder was removed or moved. What should happen to the remaining data?'):
   recycle?t('Naar de prullenbak verplaatsen? Je kunt de website later terugzetten via Werkbank.','Move to the recycle bin? You can restore the site later in Workbench.'):
   t('Dit zijn de onderdelen die LocalDeck definitief verwijdert.','These items will be permanently deleted by LocalDeck.')}</p>
  {checking&&<div className="ws-confirm-progress" role="status"><RefreshCw className="spin"/>{t('Bezig met controleren…','Checking…')}</div>}
  {plan&&<>
   <div className="ws-impact">
    <div><FolderOpen/><span><b>{t('Websitemappen','Website folders')}</b>{plan.paths.map(folder=><small key={folder}>{folder}{plan.missing&&folder===project.path&&t(' (ontbreekt)',' (missing)')}</small>)}</span></div>
    {!!plan.dataPaths.length&&<div><HardDrive/><span><b>{t('Privégegevens en uploads','Private data and uploads')}</b>{plan.dataPaths.map(folder=><small key={folder}>{folder}</small>)}</span></div>}
    <div><Database/><span><b>{t('MySQL-databases','MySQL databases')}</b>
     {!plan.databases.length?<small>{t('Geen MySQL-database gekoppeld','No MySQL database linked')}</small>:plan.databases.map(db=><small key={db}>{db} · {unknown?t('nog niet gecontroleerd','not checked yet'):plan.present?.includes(db)?t('bestaat nog','still exists'):t('niet meer aanwezig','no longer present')}</small>)}
     {unknown&&<button type="button" className="ghost" onClick={()=>void load(true)} disabled={busy}><RefreshCw/>{t('MySQL starten en controleren','Start MySQL and check')}</button>}
    </span></div>
    <div><LockKeyhole/><span><b>{t('Domeinen en SSL-certificaten','Domains and SSL certificates')}</b><small>{plan.domains.join(', ')}</small></span></div>
    <div><Archive/><span><b>{recycle?t('Blijft bewaard buiten de prullenbak','Kept outside the recycle bin'):t('Overige gegevens','Other data')}</b><small>{plan.snapshotCount} snapshots · {plan.backupCount} {t('databaseback-ups','database backups')} · {recycle?t('logboeken en eventuele MySQL-database','logs and any MySQL database'):t('logboeken, taken en lokale instellingen','logs, tasks and local settings')}</small></span></div>
   </div>
   {hasCloud&&<div className="ws-stop" role="alert">
    <b>Nextcloud · {clouds.map(a=>a.title).join(', ')}</b>{' '}
    {t('Definitief verwijderen wist ook de Docker-opslag met alle Nextcloud-bestanden, accounts en databases. De prullenbak is niet beschikbaar en de LocalDeck-back-up bevat deze gegevens niet. Maak eerst een aparte kopie.',
       'Permanent deletion also erases Docker storage, including all Nextcloud files, accounts and databases. The recycle bin is unavailable and LocalDeck backups do not include this data. Back it up separately first.')}
   </div>}
   {blocked&&<div className="ws-stop" role="alert">{t('Verwijderen geblokkeerd. Ook een andere website gebruikt: ','Deletion blocked. Another site also uses: ')}{plan.sharedDatabases.join(', ')}</div>}
   {recycle&&<p>{t('De prullenbak bewaart de website en een kopie van de hoofddatabase als die bestaat. De databases zelf blijven actief. Kies definitief verwijderen om alles samen te wissen.','The recycle bin keeps the site and a copy of the primary database if present. Live databases are kept. Choose permanent deletion to remove everything together.')}</p>}
   {plan.missing&&!confirming&&<p>{hasCloud?t('Kies ‘Later’ om de map eerst terug te zetten en Nextcloud te behouden.','Choose Later to restore the folder and keep Nextcloud.'):t('Kies ‘Bewaren’ om alleen de koppeling uit het overzicht te halen. Met ‘Later’ kun je de map eerst terugzetten.','Choose Keep to remove only the listing. Choose Later to restore the folder first.')}</p>}
   {confirming&&deletionAllowed&&<label className="ws-stop ws-consent">
    <input type="checkbox" checked={accepted} disabled={busy} onChange={event=>setAccepted(event.currentTarget.checked)}/>
    <span><b>{t('Ja, verwijder ','Yes, permanently delete ')}{plan.name}{t(' en alle hierboven genoemde onderdelen definitief.',' and all items listed above.')}</b>
     <small>{t('Dit kan niet ongedaan worden gemaakt. Bewaar zo nodig eerst een kopie buiten LocalDeck.','This cannot be undone. Save a copy outside LocalDeck first if needed.')}</small></span>
   </label>}
  </>}
  {error&&<div className="ws-stop" role="alert">{error}</div>}
  <div className="ws-confirm-actions">
   <button type="button" className="ghost" disabled={busy} onClick={close}>{plan?.missing&&!confirming?t('Later','Later'):t('Annuleren','Cancel')}</button>
   {!plan&&!checking&&<button type="button" className="ghost" onClick={()=>void load()}>{t('Opnieuw controleren','Check again')}</button>}
   {recycle&&<>
    <button type="button" className="ghost" disabled={busy} onClick={()=>confirm(true)}>{t('Definitief verwijderen…','Delete permanently…')}</button>
    <button type="button" className="primary" disabled={busy} onClick={()=>void finish(false,true)}><Archive/>{t('Naar prullenbak','Move to recycle bin')}</button>
   </>}
   {plan?.missing&&!confirming&&<>
    {!hasCloud&&<button type="button" className="ghost" disabled={busy} onClick={()=>void finish(true)}><ShieldCheck/>{t('Bewaren','Keep')}</button>}
    <button type="button" className="ws-wipe" disabled={busy||!deletionAllowed} onClick={()=>confirm(true)}><Trash2/>{plan.present?.length?t('Database en restanten verwijderen…','Delete database and remaining data…'):t('Restanten verwijderen…','Delete remaining data…')}</button>
   </>}
   {confirming&&plan&&<button type="button" className="ws-wipe" disabled={!deletionAllowed||busy||!accepted} onClick={()=>void finish(false)}><Trash2/>{t('Alles definitief verwijderen','Delete everything permanently')}</button>}
  </div>
  {busy&&<p role="status">{t('Wijzigingen toepassen…','Applying changes…')}</p>}
 </dialog>;
}
