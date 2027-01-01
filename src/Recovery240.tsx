import {lazy,useEffect,useState} from 'react';
import {Archive,Database,HardDrive,RotateCcw,FileKey2,Trash2,PackageOpen,RefreshCw} from 'lucide-react';
import type {StateAction} from './ControlCenter';
import type {inspectSpace} from '../electron/workspace-insights';
const Trash=lazy(()=>import('./Trash').then(m=>({default:m.Trash})));
type Space=Awaited<ReturnType<typeof inspectSpace>>;
type Props={state:AppState;action:StateAction;passport:()=>void;snapshots:React.ReactNode;data:React.ReactNode};
const format=(n:number)=>n>=2**30?(n/2**30).toFixed(2)+' GB':n>=2**20?(n/2**20).toFixed(1)+' MB':Math.ceil(n/1024)+' KB';
export default function Recovery240({state,action,passport,snapshots,data}:Props){
 const en=state.settings.language==='en',t=(nl:string,english:string)=>en?english:nl;
 const [view,setView]=useState('points'),[space,setSpace]=useState<Space>(),[failed,fail]=useState(false);
 const [busy,work]=useState(false);
 useEffect(()=>{
  if(view!=='storage')return;
  let alive=true;fail(false);setSpace(undefined);
  window.localdeck.studio('overview',{action:'space'}).then(v=>{if(alive)setSpace(v)},()=>{if(alive)fail(true)});
  return()=>{alive=false};
 },[view]);
 const sections=[
  ['points',Archive,t('Herstelpunten','Restore points'),state.snapshots.length],
  ['sql',Database,t('Databaseback-ups','Database backups'),state.backups.length],
  ['trash',Trash2,t('Prullenbak','Recycle bin')],
  ['storage',HardDrive,t('Schijfruimte','Storage')],
  ['portable',PackageOpen,t('Verhuizen','Migration')]
 ] as const;
 const fields=[['mysql','MySQL'],['backups',t('Back-ups en herstelpunten','Backups and restore points')],['logs',t('Logbestanden','Logs')],['temp',t('Tijdelijk en cache','Temp and cache')]] as const;
 const total=space?fields.reduce((n,[id])=>n+space[id],0):0;
 return <div className="recovery240">
  <div className="recoveryHeading"><div><small>LOCALDECK</small><h2>{t('Herstelcentrum','Recovery center')}</h2></div>
   <button className="primary" onClick={passport}><FileKey2/>Project Passport</button></div>
  <div className="recTabs" role="group" aria-label={t('Herstelopties','Recovery options')}>
   {sections.map(([key,Icon,title,count])=><button type="button" className="ghost" key={key} aria-pressed={key===view} onClick={()=>setView(key)}><Icon/>{title}{count!==undefined&&<b>{count}</b>}</button>)}
  </div>
  {view==='points'&&snapshots}
  {view==='portable'&&data}
  {view==='trash'&&<Trash state={state}/>}
  {view==='storage'&&<section className="panel recPanel">
    <h3>{t('Lokale opslag','Local storage')}{space?' · '+format(total):''}</h3>
    <p>{t('Alleen deze onderdelen in de runtime-map worden gemeten. Er wordt niets verwijderd.','Only these items in the runtime folder are measured. No files are removed.')}</p>
    {!space?<p role="status">{failed?t('Meting mislukt','Could not measure storage'):t('Meten…','Measuring…')}</p>:
    fields.map(([id,label])=><div key={id} className="recLine"><span>{label}</span><meter aria-label={label} min={0} value={space[id]} max={total||1}/><strong>{format(space[id])}</strong></div>)}
    {space?.partial&&<p>{t('Gedeeltelijke meting: sommige bestanden zijn overgeslagen.','Partial result: some files were skipped.')}</p>}
    <button className="ghost" onClick={()=>void action(()=>window.localdeck.exportDiagnostics())}><FileKey2/>{t('Diagnose zonder namen, paden of logregels','Diagnostics without names, paths or logs')}</button>
  </section>}
  {view==='sql'&&<section className="panel recPanel">
   <div className="recoveryHeading"><h3>{t('Databaseback-ups','Database backups')}</h3>
   <button className="ghost" disabled={busy} onClick={()=>void action(()=>window.localdeck.refreshBackups())}><RefreshCw/>{t('Vernieuwen','Refresh')}</button></div>
   {!state.backups.length&&<p>{t('Nog geen databaseback-ups.','No database backups yet.')}</p>}
   {[...state.backups].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(b=>
    <div key={b.id} className="recLine"><b translate="no">{state.settings.privacyMode?'••••':b.database}</b><span>{new Date(b.createdAt).toLocaleString(en?'en-GB':'nl-NL')} · {b.size}</span>
     <button className="ghost" disabled={busy||state.settings.privacyMode} onClick={async()=>{
      if(!confirm(t('Huidige database vervangen door deze back-up?','Replace current database with this backup?')+'\n'+b.database+' · '+b.createdAt))return;
      work(true);try{await action(()=>window.localdeck.restoreBackup(b.id))}finally{work(false)}
     }}><RotateCcw/>{t('Herstellen','Restore')}</button></div>)}
  </section>}
 </div>;
}
