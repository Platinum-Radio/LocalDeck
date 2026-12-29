import {useEffect,useState} from 'react';
import {RefreshCw, ShieldCheck} from 'lucide-react';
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
   }finally{setBusy(null)}
 }
 useEffect(()=>{void run('status')},[]);
 const issues=result?.issues??[];
 const problems=issues.length>0;
 return <section className="trust22" aria-busy={!!busy}>
   <header><span><ShieldCheck/></span><div><h3>{t('Programmabestanden','Application files')}</h3>
   <p>{t('Controle van het programma, zonder je websites of databases te lezen.','Application checks never read your websites or databases.')}</p></div>
   </header>
   <div className="trust22-stats" aria-live="polite">
    <article><small>{t('Lokale bestanden','Local files')}</small>
    <strong data-state={problems?'bad':result?'ok':''}>{problems?issues.length+t(' afwijkingen',' issues'):result?result.checked+t(' gecontroleerd',' checked'):'—'}</strong></article>
   </div>
   {problems&&<details open><summary>{t('Bestanden bekijken','Review files')}</summary>{issues.map(i=><div key={i.file}><code>{i.file}</code> · {en?i.reason:({missing:'ontbreekt',unsafe:'niet veilig leesbaar',index:'lijst ontbreekt of wijkt af',changed:'gewijzigd'})[i.reason]}</div>)}</details>}
   <footer>
    <button className="ghost" disabled={!!busy} onClick={()=>void run('scan')}><RefreshCw/>{t('Lokaal controleren','Scan files')}</button>
   </footer>
   {busy&&<p role="status"><RefreshCw className="spin"/>{t('Bezig met controleren…','Checking…')}</p>}
   {error&&<p role="alert">{error}</p>}
 </section>;
}
