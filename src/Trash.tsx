import {useEffect,useRef,useState} from 'react';
import {Archive,CalendarClock,Database,FolderSearch,HardDrive,RefreshCw,RotateCcw,Trash2} from 'lucide-react';
import './trash.css';

type Item={id:string;name:string;domain:string;dir:string;bytes:number;created:string;due:number|null;database?:string;signature:string};
type Report={items:Item[];days:number;problems:string[];databases:string[];folders:string[];matches:string[]};
const size=(items:Item[])=>{
 const bytes=items.reduce((sum,item)=>sum+item.bytes,0);
 const index=Math.max(0,Math.min(3,Math.floor(Math.log(bytes||1)/Math.log(1024))));
 return (bytes/1024**index).toFixed(index?1:0)+' '+['B','KB','MB','GB'][index];
};
const expired=(item:Item)=>item.due!==null&&item.due<=Date.now();
const call=(action:string,data:Record<string,unknown>={})=>window.localdeck.studio('trash',{...data,action});

export function Trash({state}:{state:AppState}){
 const en=state.settings.language==='en',t=(nl:string,eng:string)=>en?eng:nl;
 const date=(time:string|number)=>new Date(time).toLocaleDateString(en?'en-GB':'nl-NL',{dateStyle:'medium'});
 const [view,setView]=useState<Report>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[note,setNote]=useState('');
 const [selection,select]=useState<Item[]>([]),[typed,type]=useState('');
 const modal=useRef<HTMLDialogElement>(null);
 async function perform(action:string,params:Record<string,unknown>={},success=''){
  setBusy(true);setError('');setNote('');
  try{
   const next=await call(action,params);
   setView(action==='restore'?await call('list'):next);
   setNote(success);
  }catch(e){setError((e instanceof Error?e.message:String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/i,''))}
  finally{setBusy(false)}
 }
 useEffect(()=>{void perform('list')},[]);
 function confirm(items:Item[]){select(items);type('');modal.current?.showModal()}
 function purge(){
  if(typed!=='DELETE'||!selection.length||busy)return;
  modal.current?.close();
  void perform('purge',{ids:selection.map(i=>i.id),signatures:Object.fromEntries(selection.map(i=>[i.id,i.signature])),confirmation:typed},t('Geselecteerde kopieën definitief gewist.','Selected copies permanently deleted.'));
 }
 const items=view?.items||[],due=items.filter(expired);
 return <section className="ld-bin" translate="no">
  <div className="ld-bin-top">
   <div><h2><Archive/>{t('Prullenbak','Recycle bin')}</h2><p>{t('Herstel een website of maak schijfruimte vrij.','Restore a website or free up disk space.')}</p></div>
   <button className="ghost" disabled={busy} onClick={()=>void perform('list')}><RefreshCw className={busy?'spin':''}/>{t('Vernieuwen','Refresh')}</button>
  </div>
  {error&&<p className="ld-bin-error" role="alert">{error}</p>}
  {busy?<p role="status">{t('Bezig…','Working…')}</p>:note&&<p className="ld-bin-success" role="status">{note}</p>}
  {view&&<>
   <div className="ld-bin-panel">
    <div className="ld-bin-top">
     <div><h3><HardDrive/>{size(items)} · {items.length} {t('websites','sites')}</h3>
      <p>{t('Vrij te maken na bevestiging','Reclaimable after confirmation')}</p>
     </div>
     <label><CalendarClock/>{t('Bewaartermijn','Retention')}
      <select value={view.days} disabled={busy} onChange={e=>void perform('retention',{days:Number(e.target.value)},t('Bewaartermijn aangepast.','Retention updated.'))}>
       {[7,14,30,60,90,0].map(n=><option key={n} value={n}>{n?n+t(' dagen',' days'):t('Onbeperkt','Forever')}</option>)}
      </select>
     </label>
    </div>
    <p>{t('Na de termijn markeren we de kopieën voor opruimen. Er wordt niets automatisch gewist. MySQL blijft intact; bij herstel gaat de SQL-kopie naar Back-ups.','Expired copies are marked for cleanup, never deleted automatically. MySQL stays intact; restoring moves the SQL copy to Backups.')}</p>
    {items.map(i=><article key={i.id}>
     <div><strong>{i.name}</strong> · {size([i])}
      <p>{i.domain} · {date(i.created)} {i.database&&<> · <Database/>{i.database}</>}</p>
      <p className={expired(i)?'ld-bin-due':''}>{expired(i)?t('Termijn verstreken','Expired'):i.due?t('Opruimen vanaf ','Review from ')+date(i.due):t('Onbeperkt bewaren','Keep indefinitely')}</p>
      <details><summary>{t('Opslaglocatie','Storage location')}</summary>{i.dir}</details>
     </div>
     <button className="ghost" disabled={busy} onClick={()=>void perform('restore',{id:i.id},i.name+t(' is teruggezet.',' restored.'))}><RotateCcw/>{t('Herstellen','Restore')}</button>
     <button className="ghost" disabled={busy} onClick={()=>confirm([i])}><Trash2/>{t('Wissen','Delete')}</button>
    </article>)}
    {!items.length&&<p className="ld-bin-empty">{t('Geen websites in de prullenbak. Kies bij Websites voor verwijderen en daarna “Naar prullenbak”.','No sites in the recycle bin. Select delete under Websites, then “Move to recycle bin”.')}</p>}
    {view.problems.map((issue,i)=><p key={i} className="ld-bin-error" role="alert">{issue}</p>)}
    {!!items.length&&<div className="ld-bin-actions">
     {!!due.length&&<button className="ghost" disabled={busy} onClick={()=>confirm(due)}>{t('Verlopen wissen','Clear expired')} · {size(due)}</button>}
     <button className="ghost" disabled={busy} onClick={()=>confirm(items)}><Trash2/>{t('Prullenbak legen','Empty bin')}</button>
    </div>}
   </div>
   <div className="ld-bin-panel">
    <h3><FolderSearch/>{t('Controle van koppelingen','Link review')}</h3>
    <p>{t('Suggesties op basis van de laatst bekende databases, mappen en LocalDeck-projectbestanden. Controleer ze zelf; deze items worden niet gewist.','Suggestions based on last-known databases, folders and project manifests. Review manually; these items are not deleted.')}</p>
    {[[t('Databases zonder website','Unlinked databases'),view.databases],[t('Losse mappen','Unlinked folders'),view.folders],[t('Mogelijk verplaatst of dubbel','Possible moves or duplicates'),view.matches]].map(([label,rows])=>
     <details key={String(label)}><summary>{label} · {rows.length}</summary><p>{(rows as string[]).join(' · ')||t('Geen gevonden','None found')}</p></details>)}
   </div>
  </>}
  <dialog ref={modal} aria-labelledby="bin-purge" onKeyDown={event=>event.stopPropagation()}>
   <h3 id="bin-purge"><Trash2/>{t('Definitief wissen?','Delete permanently?')}</h3>
   <p>{t('Dit wist de geselecteerde websitebestanden, privégegevens, SSL en SQL-kopieën. Herstel is daarna niet mogelijk. De actieve MySQL-databases blijven bestaan.','This permanently deletes selected site files, private data, SSL and SQL copies. It cannot be undone. Live MySQL databases are kept.')}</p>
   <ul>{selection.map(i=><li key={i.id}>{i.name} · {i.domain} · {date(i.created)}</li>)}</ul>
   <label>{t('Typ DELETE om te bevestigen','Enter DELETE to confirm')}<input autoComplete="off" value={typed} onChange={e=>type(e.target.value)}/></label>
   <div className="ld-bin-actions">
    <button className="ghost" onClick={()=>modal.current?.close()}>{t('Annuleren','Cancel')}</button>
    <button className="primary" disabled={typed!=='DELETE'||busy} onClick={purge}>{t('Wissen','Delete')} · {size(selection)}</button>
   </div>
  </dialog>
 </section>;
}
