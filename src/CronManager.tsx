import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Activity,CalendarClock,ChevronDown,Clock3,History,LoaderCircle,Pause,Pencil,Play,Plus,RefreshCw,Save,Terminal,Trash2,X} from 'lucide-react';
import type {CronInput,CronJob,CronPlan,CronRequest,CronResult,CronRun} from '../electron/cron-types';
import {PhpSwitch} from './PhpSwitch';
import './cron-manager.css';

type Props={state:AppState;selected:string;select:(id:string)=>void;children:ReactNode};
type Copy=(nl:string,en:string)=>string;
type Action=Omit<CronRequest,'projectId'>;
const errorText=(error:unknown)=>String(error instanceof Error?error.message:error)
 .replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i,'').split(/\r?\n\s*at /)[0];
const emptyJob=():CronInput=>({name:'',file:'',enabled:true,timeout:120,
 plan:{kind:'interval',minutes:15,time:'09:00',weekday:1,expression:'*/15 * * * *'}});
const weekdays=(t:Copy)=>[t('Zondag','Sunday'),t('Maandag','Monday'),t('Dinsdag','Tuesday'),t('Woensdag','Wednesday'),
 t('Donderdag','Thursday'),t('Vrijdag','Friday'),t('Zaterdag','Saturday')];
const describe=(p:CronPlan,t:Copy)=>p.kind==='daily'?t('Dagelijks','Daily')+' · '+p.time:
 p.kind==='weekly'?weekdays(t)[p.weekday]+' · '+p.time:
 p.kind==='cron'?p.expression:p.minutes===1?t('Elke minuut','Every minute'):t('Elke ','Every ')+p.minutes+' min';
const runStatus=(t:Copy):Record<CronRun['status'],string>=>({
 success:t('Geslaagd','Success'),failed:t('Mislukt','Failed'),timeout:t('Tijd verstreken','Timed out'),
 cancelled:t('Geannuleerd','Cancelled'),skipped:t('Overgeslagen','Skipped')
});

export default function CronManager({state,selected,select,children}:Props){
 const en=state.settings.language==='en';
 const t:Copy=(nl,english)=>en?english:nl;
 const [cron,show]=useState(true);
 const project=state.projects.find(p=>p.id===selected)||state.projects[0];
 return <>
  <div className="cr240-tabs" translate="no" role="group" aria-label={t('Taken','Tasks')}>
   <button type="button" aria-pressed={cron} onClick={()=>show(true)}><CalendarClock/>{t('Cronjobs','Cron jobs')}</button>
   <button type="button" aria-pressed={!cron} onClick={()=>show(false)}><Terminal/>{t('Handmatige taken','Manual tasks')}</button>
  </div>
  {!cron?children:state.settings.privacyMode?<p className="panel" translate="no">{t('Privacymodus actief.','Privacy mode enabled.')}</p>:
   project?<Scheduler key={project.id} state={state} project={project} select={select} t={t}/>:
   <p className="panel" translate="no">{t('Voeg eerst een website toe.','Create a website first.')}</p>}
 </>;
}

function Scheduler({state,project,select,t}:{state:AppState;project:Project;select:Props['select'];t:Copy}){
 const en=state.settings.language==='en';
 const [data,update]=useState<CronResult>();
 const [edit,editor]=useState<{job?:CronJob}>();
 const [work,busy]=useState(false);
 const [message,notify]=useState<{text:string;error?:boolean}>();
 const [loadError,issue]=useState('');
 const order=useRef(0),working=useRef(false);
 const [expanded,expand]=useState('');
 const running=!!data?.jobs.some(item=>item.running);
 const format=(at:string)=>new Date(at).toLocaleString(en?'en-GB':'nl-NL',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'});
 const list=async()=>{
  if(working.current)return;
  const token=++order.current;
  try{
   const next=await window.localdeck.cron({op:'list',projectId:project.id});
   if(order.current===token){update(next);issue('')}
  }catch(error){if(order.current===token)issue(errorText(error))}
 };
 useEffect(()=>{
  let stopped=false,timer=0;
  async function poll(){
   if(!document.hidden&&!edit)await list();
   if(!stopped)timer=window.setTimeout(poll,running?3000:30000);
  }
  timer=window.setTimeout(poll,0);
  const wake=()=>{if(!document.hidden&&!edit)void list()};
  document.addEventListener('visibilitychange',wake);
  return ()=>{stopped=true;order.current++;window.clearTimeout(timer);document.removeEventListener('visibilitychange',wake)};
 },[project.id,running,edit]);
 async function act(req:Action){
  if(working.current)return;
  working.current=true;order.current++;busy(true);notify(undefined);
  try{
   const next=await window.localdeck.cron({...req,projectId:project.id});
   update(next);issue('');
   if(req.op==='save'&&!next.cancelled)editor(undefined);
   if(next.message)notify({text:next.message});
  }catch(error){notify({text:errorText(error),error:true})}
  finally{working.current=false;busy(false)}
 }
 const start=(job?:CronJob)=>{notify(undefined);editor({job})};
 const close=()=>{if(!working.current){editor(undefined);notify(undefined)}};
 const status=runStatus(t);
 return <section className="cr240" translate="no" aria-busy={work}>
  <div className="cr240-toolbar">
   <label>Website<select value={project.id} disabled={!!edit||work} onChange={e=>select(e.currentTarget.value)}>
    {state.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
   </select></label>
   <PhpSwitch project={project} state={state} disabled={!!edit||work}/>
   <button className="ghost" type="button" disabled={work||!!edit} onClick={()=>void list()}
    title={t('Vernieuwen','Refresh')} aria-label={t('Vernieuwen','Refresh')}><RefreshCw/></button>
   <button className="primary" type="button" disabled={work||!!edit||!data} onClick={()=>start()}>
    <Plus/>{t('Nieuwe cronjob','New cron job')}
   </button>
  </div>
  <div className="cr240-note"><Clock3/><p>{t('Gebruikt de lokale tijd en PHP-versie van de website. Alleen actief zolang LocalDeck draait, ook in het systeemvak. Gemiste taken worden niet ingehaald.',
   'Uses local time and the site’s PHP version. Runs only while LocalDeck is open, including in the system tray. Missed runs are not replayed.')}</p></div>
  {loadError&&<p role="alert">{loadError}</p>}
  {message&&<p role={message.error?'alert':'status'}>{message.text}</p>}
  {!data&&!loadError&&<p role="status"><LoaderCircle className="spin"/> {t('Cronjobs laden…','Loading cron jobs…')}</p>}
  {data&&edit&&<Editor t={t} info={data} job={edit.job} work={work} close={close} submit={input=>void act({op:'save',id:edit.job?.id,input})}/>}
  {data&&!edit&&<>
   <h3>{t('Geplande taken','Scheduled jobs')} <span>({data.jobs.length})</span></h3>
   {!data.jobs.length&&<div className="cr240-empty">
    <CalendarClock/><strong>{t('Nog geen cronjobs','No cron jobs yet')}</strong>
    <p>{t('Laat een vertrouwd PHP-bestand bijvoorbeeld elk kwartier of iedere werkdag uitvoeren.',
     'Schedule a trusted PHP file to run every 15 minutes or every weekday, for example.')}</p>
   </div>}
   {data.jobs.map(job=>{
    const latest=job.runs[0];
    const visible=expanded===job.id;
    return <article className="cr240-job" key={job.id}>
     <div className="cr240-line">
      <div className="cr240-id"><h4>{job.name}</h4><code>{job.file}</code></div>
      <span className="cr240-state" data-on={job.enabled||job.running}>
       {job.running?<><LoaderCircle className="spin"/>{t('Bezig','Running')}</>:job.enabled?<><Activity/>{t('Actief','Enabled')}</>:<><Pause/>{t('Gepauzeerd','Paused')}</>}
      </span>
     </div>
     <div className="cr240-facts">
      <span><small>{t('Schema','Schedule')}</small>{describe(job.plan,t)}</span>
      <span><small>{t('Volgende uitvoering','Next run')}</small>{job.enabled&&job.nextAt?format(job.nextAt):'—'}</span>
      <span><small>{t('Laatste uitvoering','Last run')}</small>{latest?<b data-outcome={latest.status}>{status[latest.status]} · {format(latest.startedAt)}</b>:'—'}</span>
     </div>
     <div className="cr240-actions">
      <button type="button" className="ghost" disabled={work||job.running} onClick={()=>void act({op:'run',id:job.id})}><Play/>{t('Nu uitvoeren','Run now')}</button>
      <button type="button" className="ghost" disabled={work||job.running} onClick={()=>void act({op:'toggle',id:job.id,enabled:!job.enabled})}>
       {job.enabled?<Pause/>:<Activity/>}{job.enabled?t('Pauzeren','Pause'):t('Inschakelen','Enable')}
      </button>
      <button type="button" className="ghost" disabled={work||job.running} onClick={()=>start(job)}><Pencil/>{t('Bewerken','Edit')}</button>
      <button type="button" className="ghost" aria-expanded={visible} onClick={()=>expand(visible?'':job.id)}><History/>{t('Geschiedenis','History')}<ChevronDown/></button>
      <button type="button" className="ghost cr240-delete" disabled={work||job.running} title={t('Cronjob verwijderen','Delete cron job')}
       aria-label={t('Cronjob verwijderen','Delete cron job')+' · '+job.name} onClick={()=>void act({op:'remove',id:job.id})}><Trash2/></button>
     </div>
     {visible&&<div className="cr240-history">
      {!job.runs.length?<p>{t('Nog niet uitgevoerd.','No runs yet.')}</p>:job.runs.map((run,i)=>
       <div key={run.startedAt+i}><time dateTime={run.startedAt}>{format(run.startedAt)}</time>
        <b data-outcome={run.status}>{status[run.status]}</b><span>{run.message}{run.code!==undefined?' · '+t('Code ','Code ')+run.code:''}</span>
       </div>)}
     </div>}
    </article>;
   })}
  </>}
 </section>;
}

type EditProps={job?:CronJob;t:Copy;work:boolean;info:CronResult;close:()=>void;submit:(value:CronInput)=>void};
function Editor({job,t,work,info,close,submit}:EditProps){
 const [draft,set]=useState<CronInput>(()=>job?
  {name:job.name,file:job.file,enabled:job.enabled,timeout:job.timeout,plan:{...job.plan}}:emptyJob());
 const plan=draft.plan;
 const patch=(changes:Partial<CronInput>)=>set(value=>({...value,...changes}));
 const when=(changes:Partial<CronPlan>)=>set(value=>({...value,plan:{...value.plan,...changes}}));
 const relative=draft.file.trim().replaceAll('\\','/');
 const pathOK=!relative.startsWith('/')&&!relative.includes(':')&&relative.split('/').every(part=>part&&part!=='.'&&part!=='..')&&/\.php$/i.test(relative);
 const validExpression=/^[0-9*/,-]+(?:\s+[0-9*/,-]+){4}$/.test(plan.expression.trim());
 const valid=!!draft.name.trim()&&pathOK&&(plan.kind!=='cron'||validExpression);
 return <form className="cr240-edit" onSubmit={event=>{
  event.preventDefault();
  if(!work&&valid)submit({...draft,name:draft.name.trim(),file:relative,plan:{...plan,expression:plan.expression.trim()}});
 }}>
  <div className="cr240-line">
   <h3>{job?t('Cronjob bewerken','Edit cron job'):t('Nieuwe cronjob','New cron job')}</h3>
   <button type="button" className="ghost" disabled={work} aria-label={t('Sluiten','Close')} onClick={close}><X/></button>
  </div>
  <fieldset disabled={work}>
   <label>{t('Taaknaam','Job name')}
    <input required autoFocus value={draft.name} maxLength={80} onChange={e=>patch({name:e.currentTarget.value})}
     placeholder={t('Bijv. nieuws ophalen','E.g. update news')}/>
   </label>
   <label>{t('PHP-bestand in de websitemap','PHP file in the site folder')}
    <input required maxLength={1024} list="cr240-files" value={draft.file} spellCheck={false} onChange={e=>patch({file:e.currentTarget.value})}
     placeholder="scripts/cron.php" aria-invalid={!!draft.file&&!pathOK}/>
    <datalist id="cr240-files">{info.files.map(file=><option key={file} value={file}/>)}</datalist>
    <small>{!pathOK&&draft.file?t('Gebruik een relatief pad naar een .php-bestand.','Use a relative path to a .php file.'):
      info.truncated?t('Niet alle bestanden staan in de lijst. Je kunt het pad ook typen.','Some files are not listed. You can also type a path.'):
      t('Kies een PHP-bestand of typ een relatief pad.','Choose a PHP file or type a relative path.')}</small>
   </label>
   <label>{t('Frequentie','Frequency')}
    <select value={plan.kind} onChange={e=>when({kind:e.currentTarget.value as CronPlan['kind']})}>
     <option value="interval">{t('Elke … minuten','Every … minutes')}</option>
     <option value="daily">{t('Dagelijks','Daily')}</option>
     <option value="weekly">{t('Wekelijks','Weekly')}</option>
     <option value="cron">{t('Cron-expressie','Cron expression')}</option>
    </select>
   </label>
   {plan.kind==='interval'?<label>{t('Interval in minuten','Interval in minutes')}
    <input type="number" required min={1} max={10080} step={1} value={plan.minutes||''} onChange={e=>when({minutes:Number(e.currentTarget.value)})}/>
    <small>1–10 080 min</small>
   </label>:plan.kind==='cron'?<label>{t('Cron-expressie','Cron expression')}
    <input required maxLength={100} spellCheck={false} value={plan.expression} onChange={e=>when({expression:e.currentTarget.value})}
     aria-invalid={!validExpression} placeholder="0 9 * * 1-5"/>
    <small>{t('Minuut · uur · dag · maand · weekdag','Minute · hour · day · month · weekday')}<br/>
     <code>0 9 * * 1-5</code> · {t('ma–vr om 09:00','Mon–Fri at 09:00')}</small>
   </label>:<div className="cr240-when">
    {plan.kind==='weekly'&&<label>{t('Weekdag','Weekday')}
     <select value={plan.weekday} onChange={e=>when({weekday:Number(e.currentTarget.value)})}>
      {weekdays(t).map((day,i)=><option value={i} key={day}>{day}</option>)}
     </select>
    </label>}
    <label>{t('Lokale tijd','Local time')}
     <input type="time" required step={60} value={plan.time} onChange={e=>when({time:e.currentTarget.value})}/>
    </label>
   </div>}
   <label>{t('Tijdslimiet in seconden','Timeout in seconds')}
    <input required type="number" min={5} max={3600} step={1} value={draft.timeout||''} onChange={e=>patch({timeout:Number(e.currentTarget.value)})}/>
    <small>5–3600 s</small>
   </label>
   <label className="cr240-enable"><input type="checkbox" checked={draft.enabled} onChange={e=>patch({enabled:e.currentTarget.checked})}/>
    {t('Planning inschakelen','Enable schedule')}</label>
  </fieldset>
  <div className="cr240-actions">
   <p>{t('Gebruik alleen PHP-code die je vertrouwt.','Only run PHP code you trust.')}</p>
   <button type="button" className="ghost" disabled={work} onClick={close}>{t('Annuleren','Cancel')}</button>
   <button type="submit" className="primary" disabled={work||!valid}>{work?<LoaderCircle className="spin"/>:<Save/>}{t('Opslaan','Save')}</button>
  </div>
 </form>;
}
