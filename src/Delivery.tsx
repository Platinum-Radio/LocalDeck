import {useState} from 'react';
import releaseInfo from '../electron/release-info.json';
import {ArrowRight, Box, Database, Download, FileCheck2, FolderOpen, History, ListChecks, LockKeyhole, RefreshCw, ShieldCheck} from 'lucide-react';

type Plan={count:number;skipped:number;total:number;token:string;changes:{name:string;kind:string;bytes:number}[];untouched:string[];bytes:number;previous?:string;when?:string;rollback?:string;rollbackWhen?:string;
 folder:string;source:string;summary:string;checks:{ok:boolean;label:string}[];blocked:boolean;
 diffs:{name:string;line:number;removed:string[];added:string[];limited:boolean}[]};
type Report={version:string;checkedAt:string;score:number;checks:{file:string;ok:boolean}[];services:{name:string;status:string;health:string}[];packages:{name:string;version:string;verified:boolean;bytes:number}[];readiness:{label:string;status:string}[];history:{modified:string;status:string}[]};
const size=(n:number)=>n>1048576?(n/1048576).toFixed(1)+' MB':n>1024?Math.ceil(n/1024)+' KB':n+' B';
export function Delivery({state,tool,projectId}:{state:AppState;tool:'deploy'|'release'|'maintenance';projectId:string}){
 const en=state.settings.language==='en',t=(nl:string,eng:string)=>en?eng:nl;
 const [target,setTarget]=useState('SFTP'),[plan,setPlan]=useState<Plan>(),[report,setReport]=useState<Report>(),[message,notify]=useState(''),[busy,wait]=useState(false);
 const project=state.projects.find(p=>p.id===projectId);
 const [confirm,setConfirm]=useState(false);
 const run=async(action:string)=>{
  wait(true);notify('');setConfirm(false);
  try{
   if(tool==='deploy'){
    const call=(op:string)=>window.localdeck.studio('delivery',{action:op,target,projectId,previous:plan?.previous,token:plan?.token,confirm:op==='rollback'&&confirm?plan?.rollback:undefined});
    if(action!=='plan')await call(action);
    if(!['open','database'].includes(action))setPlan(await call('plan'));
    if(action==='stage')notify(t('Proefversie gecontroleerd en lokaal opgeslagen. Er is niets verstuurd.','Rehearsal verified and saved locally. Nothing was sent.'));
    if(action==='rollback')notify(t('Vorige vergelijking hersteld. Je project zelf is niet gewijzigd.','Restored the previous comparison. The project was not changed.'));
    if(action==='database')notify(t('Lokale SQL-back-up gemaakt onder Databases. Niet opgenomen in websitebestanden.','Local SQL backup saved under Databases, separate from the site files.'));
   }else if(action==='inspect'){await window.localdeck.inspectComponentPack()}
   else if(action==='import'){await window.localdeck.importComponentPack()}
   else if(action==='update'){await window.localdeck.checkUpdates(true)}
   else {setReport(await window.localdeck.studio('maintenance',{action}));if(action==='export')notify(t('Lokaal controleverslag opgeslagen.','Local report saved.'))}
  }catch(e){notify(String(e).replace(/^Error: Error invoking remote method '[^']+': (Error: )?/i,''))}
  finally{wait(false)}
 };
 const msg=message||busy?<div role="status" className="d13-warning">{busy?t('Bezig met controleren…','Checking…'):message}</div>:null;
 if(tool==='deploy')return <section className="d13-card">
  <div className="d13-title"><h2>{t('Uitrol voorbereiden','Prepare deployment')}</h2><span className="d13-tag">{t('LOKALE PROEF','LOCAL REHEARSAL')}</span></div>
  <p>{t('Vergelijk bestanden met de vorige lokale proefversie voor dit profiel. Geen serververbinding. Alleen nieuwe en gewijzigde bestanden worden klaargezet.','Compare files with the previous local rehearsal for this profile. No server connection. Only new and changed files are staged.')}</p>
  <div className="d13-stat"><select aria-label={t('Lokaal doelprofiel','Local target profile')} disabled={busy} value={target} onChange={e=>{setTarget(e.target.value);setPlan(undefined);setConfirm(false);notify('')}}>{['SFTP','FTPS','Plesk','DirectAdmin','GitHub'].map(o=><option key={o}>{o}</option>)}</select>
   <button className="primary" disabled={busy} onClick={()=>void run('plan')}><ListChecks/>{t('Bestanden vergelijken','Compare files')}</button>
   {project?.profile?.databaseName&&<button className="ghost" disabled={busy} onClick={()=>void run('database')}><Database/>{t('Losse SQL-back-up','Separate SQL backup')}</button>}</div>
  {msg}
  {plan&&<>
    <div className="d13-stat"><span className="d13-tag">{target}</span><code>{plan.source}</code><ArrowRight/><code>{plan.folder}/</code></div>
    <p>{plan.summary}</p>
    <div className="d13-stat">{plan.checks.map(check=><span key={check.label} style={{color:check.ok?'var(--jade)':'var(--soft)'}}>{check.ok?'✓':'⚠'} {check.label}</span>)}</div>
    <div className="d13-stat"><b>{plan.count} {t('bestanden','files')} · {size(plan.total)}</b><span>{plan.skipped} {t('uitgesloten','excluded')}</span><span>{plan.changes.length} {t('verschillen','changes')} · {size(plan.bytes)}</span></div>
    <p>{t('Onder andere .env, wp-config.php, sleutels en SQL-dumps zijn uitgesloten. Controleer altijd de overige bestanden op privégegevens.','Excludes .env, wp-config.php, keys and SQL dumps. Always check remaining files for sensitive data.')}</p>
    {plan.blocked&&<p role="alert">{t('Verklein eerst de bestanden van 100 MiB of meer.','Reduce files of 100 MiB or more first.')}</p>}
    {plan.changes.some(c=>c.kind==='replace')&&<div>
     <p>{t('Tekstvoorbeeld · maximaal acht kleine wijzigingen. Binaire, grote of mogelijk gevoelige bestanden blijven verborgen.','Text preview · up to eight small edits. Binary, large or potentially sensitive files stay hidden.')}</p>
     {plan.diffs.map(d=><details key={d.name} style={{paddingBlock:6}}>
      <summary style={{cursor:'pointer',overflowWrap:'anywhere'}}><code>{d.name}</code> · {t('regel','line')} {d.line}</summary>
      <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:200,overflow:'auto',fontSize:12,background:'var(--entry)',padding:12,borderRadius:8}}>
       {d.removed.map((s,i)=><div key={'r'+i} style={{color:'var(--soft)',background:'rgba(220,70,95,.12)'}}>{'− '+s}</div>)}
       {d.added.map((s,i)=><div key={'a'+i} style={{color:'var(--jade)',background:'rgba(35,185,118,.1)'}}>{'+ '+s}</div>)}
       {d.limited&&t('… ingekort','… truncated')}
      </pre>
     </details>)}
    </div>}
    {!!plan.changes.length&&<ul>{plan.changes.slice(0,250).map(item=><li key={item.name}>{item.kind==='new'?'+':'↻'} <code>{item.name}</code> · {size(item.bytes)}</li>)}{plan.changes.length>250&&<li>+ {plan.changes.length-250}</li>}</ul>}
    {!!plan.untouched.length&&<details><summary>{plan.untouched.length} {t('ontbreken lokaal, niet wissen','missing locally, do not delete')}</summary><ul>{plan.untouched.map(n=><li key={n}>{n}</li>)}</ul></details>}
    {plan.when&&<p>{t('Laatste proef: ','Last rehearsal: ')}{new Date(plan.when).toLocaleString()}</p>}
    <div className="d13-stat"><button className="primary" disabled={busy||plan.blocked||!plan.changes.length||confirm} onClick={()=>void run('stage')}><ArrowRight/>{t('Verschillen klaarzetten','Stage changes')}</button>
     {plan.previous&&<button className="ghost" disabled={busy} onClick={()=>void run('open')}><FolderOpen/>{t('Lokale map','Local folder')}</button>}
     {plan.rollback&&!confirm&&<button className="ghost" disabled={busy} onClick={()=>setConfirm(true)}><History/>{t('Vorige vergelijking','Previous baseline')}</button>}</div>
    {confirm&&plan.rollbackWhen&&<div className="d13-stat" role="group">
      <p>{t('Terug naar de lokale vergelijking van ','Restore the local baseline from ')}{new Date(plan.rollbackWhen).toLocaleString()}? {t('We controleren de bestanden en bewaren de huidige vergelijking. De website verandert niet.','Files will be verified and the current baseline preserved. The website will not change.')}</p>
      <button className="ghost" disabled={busy} onClick={()=>setConfirm(false)}>{t('Annuleren','Cancel')}</button>
      <button className="primary" disabled={busy} onClick={()=>void run('rollback')}><ShieldCheck/>{t('Controleer en herstel','Verify and restore')}</button>
    </div>}
  </>}
 </section>;
 const release=tool==='release';
 return <section className="d13-card">
  <div className="d13-title"><h2>{release?'Release Manager':t('Updatebeheer','Update tools')}</h2><span className="d13-tag">v{state.update.currentVersion}{releaseInfo.localOnly?' · PREVIEW':''}</span></div>
  <p>{release?t('Controleer de programmabestanden, services en offline pakketten. Je kunt de resultaten opslaan in een lokaal verslag.','Verify the application files, services and offline packages. You can save the results in a local report.'):t('Controleer de app en de losse pakketten. Bekijk beschikbare versies en wijzigingen in het updatecentrum.','Verify the app and individual packages. See available versions and release notes in the Update Center.')}</p>
  <div className="d13-stat"><button className="primary" disabled={busy} onClick={()=>void run('check')}><ShieldCheck/>{t('Installatie controleren','Verify installation')}</button>
   <button className="ghost" disabled={busy} onClick={()=>void run('export')}><Download/>{t('Verslag exporteren','Export report')}</button>
   {!release&&<><button className="ghost" disabled={busy} onClick={()=>void run('update')}><RefreshCw/>{t('Updates zoeken','Check for updates')}</button>
   <button className="ghost" disabled={busy} onClick={()=>void run('inspect')}><Box/>{t('Pakket inspecteren','Inspect pack')}</button>
   <button className="ghost" disabled={busy||!state.settings.trustedPackPublisher} onClick={()=>void run('import')}><FileCheck2/>{t('Ondertekend pakket importeren','Import signed pack')}</button></>}</div>
  {msg}
  {report&&<>
   <div className="d13-stat"><b>{report.packages.filter(p=>p.verified).length}/{report.packages.length} {t('pakketten geverifieerd','packages verified')}</b> · {new Date(report.checkedAt).toLocaleString()}</div>
   <ul>{!report.checks.length&&<li>{t('Geen lokaal referentiebestand voor programmabestanden.','No local reference for application files.')}</li>}{report.checks.map(c=><li key={c.file}>{c.ok?'✓':'!'} <code>{c.file}</code></li>)}</ul>
   {release&&<><h3>{t('Gereedheidscontrole','Readiness checks')} · {report.score}/100</h3><ul>{report.readiness.map(c=><li key={c.label}>{c.status==='ok'?'✓':'!'} {c.label} · {c.status}</li>)}</ul></>}
   <details open={!release}><summary>{t('Onderdelen en controlesommen','Components and checksums')}</summary><ul>{report.packages.map(p=><li key={p.name}>{p.verified?'✓':'!'} {p.name} · {p.version} · {size(p.bytes)}</li>)}</ul></details>
   {report.history.length>0&&<ul>{report.history.map(x=><li key={x.modified}>{new Date(x.modified).toLocaleString()} · {x.status}</li>)}</ul>}
  </>}
  <p><LockKeyhole/> {release?t('Het verslag blijft op deze computer. Er wordt niets naar de website of GitHub verstuurd.','The report stays on this computer. Nothing is sent to the website or GitHub.'):t('Alleen pakketten van de vertrouwde uitgever uit Instellingen kunnen worden geïmporteerd.','Only packs from the trusted publisher in Settings can be imported.')}</p>
 </section>
}
