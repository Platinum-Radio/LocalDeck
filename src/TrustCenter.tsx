import {useEffect,useState} from 'react';
import {ExternalLink, RefreshCw, ShieldCheck, Wrench, RotateCcw} from 'lucide-react';
import releaseInfo from '../electron/release-info.json';
import './trust-center.css';

type Result=Awaited<ReturnType<typeof window.localdeck.trustCenter>>;
type Action=Parameters<typeof window.localdeck.trustCenter>[0];
export function TrustCenter({settings}:{settings:AppSettings}){
 const en=settings.language==='en';
 const t=(nl:string,eng:string)=>en?eng:nl;
 const [result,setResult]=useState<Result>();
 const [busy,setBusy]=useState<Action|null>('status');
 const [error,setError]=useState('');
 async function run(action:Action){
   setBusy(action);setError('');
   try{setResult(await window.localdeck.trustCenter(action))}
   catch(e){
     setError(String(e).replace(/^.*?Error: (?:Error: )?/,''));
     if(action==='verify')setResult(r=>r?{...r,approved:false,policyUntil:undefined}:r);
   }finally{setBusy(null)}
 }
 useEffect(()=>{void run('status')},[]);
 const issues=result?.issues??[];
 const blocked=!!busy||!result?.installed||settings.requireSignedUpdates||settings.runtimeMode!=='application'||!settings.atomicUpdates||settings.simulationMode;
 const problems=issues.length>0;
 const verified=result?.approved&&!problems;
 return <section className="trust22" aria-busy={!!busy}>
   <header><span><ShieldCheck/></span><div><h3>LocalDeck Trust 2.0</h3>
   <p>{t('Controle van het programma, zonder je websites of databases te lezen.','Application checks never read your websites or databases.')}</p></div>
   <button className="ghost" disabled={!!busy} onClick={()=>void run('website')}><ExternalLink/>{t('Verificatiecentrum','Verification center')}</button></header>
   <div className="trust22-stats" aria-live="polite">
    <article><small>{t('Lokale bestanden','Local files')}</small>
    <strong data-state={problems?'bad':result?'ok':''}>{problems?issues.length+t(' afwijkingen',' issues'):result?result.checked+t(' gecontroleerd',' checked'):'—'}</strong></article>
    <article><small>{t('Ondertekende bestandslijst','Signed file inventory')}</small><strong data-state={verified?'ok':''}>{verified?t('Bevestigd','Verified'):t('Niet bevestigd','Not verified')}</strong></article>
    <article><small>{t('Intrekkingslijst','Revocations')}</small><strong data-state={result?.revoked?'bad':''}>{result?.revoked?t('Ingetrokken','Revoked'):result?.policyUntil?t('Geldig tot ','Valid until ')+new Date(result.policyUntil*1000).toLocaleDateString(en?'en-GB':'nl-NL'):t('Niet opgehaald','Not checked')}</strong></article>
   </div>
   {problems&&<details open><summary>{t('Bestanden bekijken','Review files')}</summary>{issues.map(i=><div key={i.file}><code>{i.file}</code> · {en?i.reason:({missing:'ontbreekt',unsafe:'niet veilig leesbaar',index:'lijst ontbreekt of wijkt af',changed:'gewijzigd'})[i.reason]}</div>)}</details>}
   <footer>
    <button className="ghost" disabled={!!busy} onClick={()=>void run('scan')}><RefreshCw/>{t('Lokaal controleren','Scan files')}</button>
    {!result?.store&&<>
     <button className="primary" disabled={!!busy} onClick={()=>void run('verify')}><ShieldCheck/>{t('Online verifiëren','Verify online')}</button>
     <button className="ghost" disabled={blocked||!problems||result?.revoked} onClick={()=>void run('repair')}><Wrench/>{t('Herstellen','Repair')}</button>
     <button className="ghost" disabled={blocked||problems} onClick={()=>void run('rollback')}><RotateCcw/>{t('Terug naar ','Roll back to ')}{releaseInfo.previousVersion}</button>
    </>}
   </footer>
   {busy&&<p role="status"><RefreshCw className="spin"/>{busy==='repair'||busy==='rollback'?t('Herstel voorbereiden…','Preparing recovery…'):t('Bezig met controleren…','Checking…')}</p>}
   {error&&<p role="alert">{error}</p>}
   <p>{result?.store?t('Deze installatie wordt door de Microsoft Store beheerd.','This installation is managed by Microsoft Store.'):
     blocked&&!busy?t('Herstel vereist programmamodus, herstelpunten en een ondersteunde installatie. Je beveiligingsinstellingen blijven behouden.','Recovery requires application mode, restore points and a supported installation. Security preferences are respected.'):
     t('Herstel en terugzetten vereisen een vrijgegeven pakket en actuele online goedkeuring. Trust is geen Windows-certificaat.','Recovery requires a published package and current online approval. Trust is not a Windows certificate.')}</p>
 </section>;
}
