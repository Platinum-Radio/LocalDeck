import {useEffect,useRef,useState} from 'react';
import {AlertCircle,ArrowRight,Check,CheckCircle2,ChevronRight,Clock3,Code2,FileArchive,History,LoaderCircle,Plus,RefreshCw,RotateCcw,Save,ScanSearch,Settings2,ShieldCheck,Timer,X} from 'lucide-react';
import type {PhpConfig,PhpRequest,PhpResult,PhpScan} from '../electron/php-manager-types';
import './php-manager.css';

type Props={state:AppState;id:string;sync:(next:AppState)=>void;close:()=>void};
type Tab='version'|'settings'|'history'|'install';
type Feedback={text:string;error?:boolean};
type CheckResult={key:string;deep:boolean;report?:PhpScan;error?:string};
type Copy=(nl:string,en:string)=>string;
const clean=(e:unknown)=>String(e instanceof Error?e.message:e)
 .replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i,'').split(/\r?\n\s*at /)[0];
const versionName=(version:string)=>/^PHP\s/i.test(version)?version:'PHP '+version;
const valid=(n:number,min:number,max:number)=>Number.isInteger(n)&&n>=min&&n<=max;
const allowed=(c:PhpConfig)=>valid(c.memory,32,4096)&&valid(c.upload,1,1024)&&valid(c.timeout,1,1800)&&c.ini.length<=2048;
const manager=(request:PhpRequest)=>window.localdeck.phpManager(request);

export default function PhpManager({state,id,sync,close}:Props){
 const en=state.settings.language==='en';
 const t:Copy=(nl,english)=>en?english:nl;
 const project=state.projects.find(p=>p.id===id);
 const hidden=state.settings.privacyMode;
 const name=hidden?'••••':project?.name;
 const modal=useRef<HTMLDialogElement>(null),body=useRef<HTMLDivElement>(null);
 const [tab,view]=useState<Tab>(id?'version':'install');
 const [data,setData]=useState<PhpResult>();
 const [draft,setDraft]=useState<PhpConfig>();
 const [notice,feedback]=useState<Feedback>();
 const [hash,setHash]=useState('');
 const [result,display]=useState<CheckResult>();
 const [inventory,remember]=useState<{version:string;report:PhpScan}>();
 const [refresh,repeat]=useState(0);
 const [deep,setDeep]=useState(false);
 const [review,selectRevision]=useState('');
 const [operation,busy]=useState<PhpRequest['op']>();
 const locked=useRef(false);
 const [now,tick]=useState(Date.now);
 const trial=!!data?.trialUntil;
 const end=Date.parse(data?.trialUntil||'');
 const seconds=trial&&Number.isFinite(end)?Math.max(0,Math.ceil((end-now)/1000)):0;
 const trialEnding=trial&&seconds===0;
 const validHash=/^[a-f0-9]{64}$/i.test(hash.trim());
 const inspecting=tab==='version'||tab==='settings';
 const key=draft?JSON.stringify(draft):'';
 const changed=!!draft&&!!data&&key!==JSON.stringify(data.current);
 const sample=result&&result.key===key&&result.deep===deep?result:undefined;
 const report=sample?.report;
 const invalid=!!draft&&!allowed(draft);
 const checkable=!!id&&!!draft&&!!project&&!invalid&&!trial&&inspecting;
 const loading=checkable&&!sample;
 const ready=!!report&&!report.blocked.length&&changed&&checkable&&!operation;
 const revision=data?.history.find(x=>x.at===review);
 const installed=data?.versions||[];
 const label=(v:string)=>versionName(installed.find(vv=>vv.version===v)?.label||v);
 const format=(at:string)=>new Date(at).toLocaleString(en?'en-GB':'nl-NL',{dateStyle:'medium',timeStyle:'short'});
 const change=(fields:Partial<PhpConfig>)=>{
  setDraft(current=>current?{...current,...fields}:current);
  feedback(undefined);setDeep(false);display(undefined);
 };
 const choose=(v:string)=>{
  if(!data)return;
  change({follow:v==='',version:v||data.defaultVersion});
 };
 const scan=(full:boolean)=>{display(undefined);setDeep(full);repeat(x=>x+1)};
 useEffect(()=>{
  const dialog=modal.current!;
  dialog.showModal();
  return ()=>dialog.close();
 },[]);
 useEffect(()=>{body.current?.scrollTo(0,0)},[tab]);
 useEffect(()=>{
  if(!id)return;
  let live=true;
  const timer=window.setTimeout(()=>{
   void manager({op:'info',id}).then(info=>{
    if(live){setData(info);setDraft(info.current);tick(Date.now())}
   }).catch(error=>{if(live)feedback({text:clean(error),error:true})});
  },0);
  return ()=>{live=false;window.clearTimeout(timer)};
 },[id]);
 useEffect(()=>{
  if(!checkable||operation||sample||!draft)return;
  let live=true;
  const timer=window.setTimeout(()=>{
   void manager({op:'scan',id,config:draft,deep}).then(info=>{
    if(!live)return;
    if(info.scan)remember({version:draft.version,report:info.scan});
    display({key,deep,report:info.scan});
   }).catch(error=>{
    if(live)display({key,deep,error:clean(error)});
   });
  },deep?0:320);
  return ()=>{live=false;window.clearTimeout(timer)};
 },[id,checkable,operation,key,deep,refresh,sample]);
 useEffect(()=>{
  if(!trial||trialEnding)return;
  const timer=window.setInterval(()=>tick(Date.now()),1000);
  return ()=>window.clearInterval(timer);
 },[trial,trialEnding]);
 useEffect(()=>{
  if(!trialEnding||operation)return;
  let live=true;
  const timer=window.setTimeout(()=>{
   void manager({op:'info',id}).then(info=>{
    if(!live)return;
    if(info.trialUntil){tick(Date.now());repeat(x=>x+1);return}
    setData(info);setDraft(info.current);scan(false);
    feedback({text:t('Proef beëindigd. De eerdere instellingen zijn teruggezet.','Trial finished. Previous settings restored.')});
    void window.localdeck.getState().then(sync).catch(()=>{});
   }).catch(error=>{if(live)feedback({text:clean(error),error:true})});
  },1200);
  return ()=>{live=false;window.clearTimeout(timer)};
 },[id,trialEnding,operation,refresh]);
 async function run(op:Exclude<PhpRequest['op'],'scan'>){
  if(locked.current)return;
  locked.current=true;busy(op);feedback(undefined);
  try{
   const next=await manager({op,id,...(op==='restore'?{at:review}:op==='install'?{hash:hash.trim()}:
    op==='trial'||op==='apply'?{config:draft}:{})});
   if(!next)return;
   setData(next);tick(Date.now());selectRevision('');
   if(op==='install'){
    setHash('');
    if(!draft)setDraft(next.current);
   }else{
    setDraft(next.current);
    view('version');
   }
   scan(false);
   const messages={
    info:'',trial:t('Proef actief op je website.','Trial running on your site.'),
    undo:t('Vorige instellingen teruggezet.','Previous settings restored.'),
    apply:t('PHP-instellingen opgeslagen.','PHP settings saved.'),
    restore:t('PHP-profiel hersteld.','PHP profile restored.'),
    install:''
   };
   const text=next.message||messages[op];
   if(text)feedback({text});
   if(op!=='info')await window.localdeck.getState().then(sync);
  }catch(error){feedback({text:clean(error),error:true})}
  finally{locked.current=false;busy(undefined)}
 }
 const leave=()=>{if(!locked.current)close()};
 const switchTab=(next:Tab)=>{view(next);selectRevision('');feedback(undefined)};
 const active=!!project||!id;
 const icon=<LoaderCircle className="spin"/>;
 const working=operation==='install'?t('PHP controleren en toevoegen…','Verifying and adding PHP…'):
  operation==='info'?t('Profiel laden…','Loading profile…'):t('PHP wordt gecontroleerd en ingesteld…','Checking and configuring PHP…');
 return <dialog ref={modal} className="php240" role="dialog" aria-modal="true" translate="no" aria-labelledby="php240-title"
  onCancel={e=>{e.preventDefault();leave()}}>
  <div className="php240-header">
   <div className="php240-logo"><Code2/></div>
   <div className="php240-title"><h2 id="php240-title">PHP Manager <span>2.0</span></h2>
    <p>{id?name:t('Lokale PHP-versies','Local PHP versions')}{project&&!hidden&&' · '+(project.siteUrl||project.domain)}</p>
   </div>
   <button type="button" className="php240-dismiss" disabled={!!operation} aria-label={t('Sluiten','Close')} onClick={leave}><X/></button>
  </div>
  {id&&data&&<div className="php240-tabs" role="group" aria-label="PHP Manager">
   {([['version',t('Versie','Version'),Code2],['settings',t('Instellingen','Settings'),Settings2],
     ['history',t('Geschiedenis','History'),History],['install',t('PHP toevoegen','Add PHP'),Plus]] as const).map(([item,title,Icon])=>
    <button type="button" key={item} disabled={!!operation} aria-pressed={tab===item} onClick={()=>switchTab(item)}><Icon/>{title}</button>)}
  </div>}
  {trial&&<div className="php240-trial">
   <Timer/><strong>{t('Tijdelijke versie','Trial version')} · {label(data!.current.version)}</strong>
   <span>{trialEnding?t('Terugzetten…','Restoring…'):Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')}</span>
   <button className="ghost" type="button" disabled={!!operation} onClick={()=>void run('undo')}><RotateCcw/>{t('Proef stoppen','End trial')}</button>
  </div>}
  <div className="php240-body" ref={body}>
   {!active?<p role="alert">{t('Deze website is niet meer beschikbaar.','This site is no longer available.')}</p>:
   tab==='install'?<AddRuntime t={t} hash={hash} setHash={value=>{setHash(value);feedback(undefined)}} disabled={!!operation||trial}/>:
   !data||!draft?<div className="php240-load">
    {notice?.error?<button className="ghost" type="button" disabled={!!operation} onClick={()=>void run('info')}><RefreshCw/>{t('Opnieuw laden','Reload')}</button>:
    <>{icon}{t('PHP-profiel laden…','Loading PHP profile…')}</>}
   </div>:
   tab==='history'?<div className="php240-history">
    <h3>{t('Eerdere instellingen','Previous settings')}</h3>
    <p>{t('Alleen de PHP-versie en instellingen worden teruggezet. Je websitebestanden en database blijven staan.','Only the PHP version and settings will be restored. Your site files and database are kept.')}</p>
    {!data.history.length&&<div className="php240-load"><History/>{t('Nog geen wijzigingen opgeslagen.','No saved changes yet.')}</div>}
    {data.history.map(({at,config})=><button type="button" key={at} aria-pressed={review===at} disabled={!!operation||trial} onClick={()=>selectRevision(review===at?'':at)}>
     <Clock3/><span>{format(at)}</span><strong>{label(config.version)} · {config.follow?t('Standaard','Default'):t('Vast','Fixed')}</strong>
     {review===at?<Check/>:<ChevronRight/>}
    </button>)}
    {revision&&<p>{revision.config.memory} MB · {t('Upload','Upload')} {revision.config.upload} MB · {revision.config.timeout} s · Xdebug {revision.config.xdebug?t('aan','on'):t('uit','off')}</p>}
   </div>:
   <fieldset disabled={!!operation||trial} className="php240-main">
    {tab==='version'?<>
     <div className="php240-choice">
      <label>{t('Actieve versie','Current version')}<strong>{label(data.current.version)}</strong></label>
      <ArrowRight/>
      <label>{t('Gebruik voor deze website','Use for this site')}
       <select value={draft.follow?'':draft.version} onChange={e=>choose(e.currentTarget.value)}>
        <option value="">{t('Standaard volgen','Follow default')} · {label(data.defaultVersion)}</option>
        <optgroup label={t('Versie vastzetten','Pin to version')}>
         {installed.map(v=><option key={v.version} value={v.version}>{label(v.version)}{v.version.split('.').length>2?t(' · Geïmporteerd',' · Imported'):''}{v.version===report?.recommended?t(' · Aanbevolen',' · Recommended'):''}</option>)}
         {!draft.follow&&!installed.some(v=>v.version===draft.version)&&<option disabled value={draft.version}>{label(draft.version)} · {t('Ontbreekt','Missing')}</option>}
        </optgroup>
       </select>
      </label>
     </div>
     <p>{draft.follow?t('Volgt de standaardversie van LocalDeck, ook na een wijziging.','Follows the LocalDeck default even if it changes.'):
      t('Deze website blijft op de gekozen versie, ook als je de standaard wijzigt.','This site stays on your selected version even if the default changes.')}</p>
     {!trial&&<CheckCard t={t} scan={report} loading={loading} error={sample?.error} deep={deep} check={scan} invalid={invalid}
      recommended={report?.recommended&&installed.some(v=>v.version===report.recommended)?label(report.recommended):undefined}/>}
     <p className="php240-caption"><Timer/>{t('Proef: de website gebruikt maximaal vijf minuten de gekozen instellingen. Daarna wordt de vorige configuratie hersteld.','Trial: the site uses the selected settings for up to five minutes, then the previous configuration returns.')}</p>
    </>:<SiteSettings t={t} config={draft} patch={change} scan={report??(inventory?.version===draft.version?inventory.report:undefined)} loading={loading} error={sample?.error} label={label(draft.version)}/>}
   </fieldset>}
  </div>
  {operation?<div className="php240-feedback" role="status">{icon}{working}</div>:
   notice?.text?<div className="php240-feedback" data-error={!!notice.error} role={notice.error?'alert':'status'}>{notice.error?<AlertCircle/>:<CheckCircle2/>}<span>{notice.text}</span></div>:
   tab==='settings'&&!trial&&(invalid||sample?.error||!!report?.blocked.length||!!report?.warnings.length)?
    <div className="php240-feedback" data-error={invalid||!!sample?.error||!!report?.blocked.length} role="status"><AlertCircle/>
     <span>{invalid?t('Controleer de ingevulde waarden.','Check the entered values.'):sample?.error||report?.blocked[0]||report?.warnings[0]}</span>
     <button type="button" className="ghost" onClick={()=>switchTab('version')}>{t('Controle','Review')}</button>
    </div>:null}
  <div className="php240-foot">
   <button className="ghost php240-leave" type="button" disabled={!!operation} onClick={leave}>
    {changed&&!trial?t('Annuleren','Cancel'):t('Sluiten','Close')}
   </button>
   {active&&(tab==='install'?
     <button className="primary" type="button" disabled={!validHash||!!operation||trial} onClick={()=>void run('install')}><FileArchive/>{t('ZIP kiezen en toevoegen','Choose ZIP and add')}</button>:
    tab==='history'?
     <button className="primary" type="button" disabled={!revision||!!operation||trial} onClick={()=>void run('restore')}><RotateCcw/>{revision?t('Herstel ','Restore ')+label(revision.config.version):t('Selectie herstellen','Restore selection')}</button>:
    trial?
     <button className="primary" type="button" disabled={!!operation||trialEnding} onClick={()=>void run('apply')}><Check/>{t('Versie behouden','Keep version')}</button>:
    data&&<>
     <button className="ghost" type="button" disabled={!ready} onClick={()=>void run('trial')}><Timer/>{t('5 min testen','Test for 5 min')}</button>
    <button className="primary" type="button" disabled={!ready} onClick={()=>void run('apply')}>
      {loading?icon:<Save/>}{t('Toepassen','Apply')}
     </button>
    </>)}
  </div>
 </dialog>;
}

function CheckCard({t,scan,loading,error,deep,check,invalid,recommended}:{
 t:Copy;scan?:PhpScan;loading:boolean;error?:string;deep:boolean;check:(deep:boolean)=>void;invalid:boolean;recommended?:string;
}){
 const stop=!!scan?.blocked.length||!!error||invalid;
 const notes=scan?[...scan.blocked,...scan.warnings,...scan.notes]:[];
 return <div className="php240-check" data-status={stop?'bad':loading?'loading':scan?.warnings.length?'notice':'ok'}>
  <div className="php240-row">
   {loading?<LoaderCircle className="spin"/>:stop||scan?.warnings.length?<AlertCircle/>:<ShieldCheck/>}
   <h3 aria-live="polite">{loading?t('Compatibiliteit controleren…','Checking compatibility…'):
    stop?t('Controle nodig','Review required'):scan?.warnings.length?t('Let op vóór het wisselen','Review before switching'):
    t('Geen blokkades gevonden','No blockers detected')}</h3>
   <button type="button" className="ghost" disabled={loading||invalid} onClick={()=>check(true)}>
    <ScanSearch/>{t('Code controleren','Check syntax')}
   </button>
  </div>
  {invalid?<p>{t('Controleer de waarden onder Instellingen.','Check the values under Settings.')}</p>:
   error?<p>{error}</p>:scan&&<>
    <div className="php240-facts">
     {recommended&&<span>{t('Advies','Recommended')}: <b>{recommended}</b></span>}
     <span>{t('Extensies','Extensions')}: <b>{scan.extensions.filter(x=>x.enabled).length}</b></span>
     {(deep||scan.checked>0)&&<span>{t('Bestanden getest','Files checked')}: <b>{scan.checked}</b></span>}
    </div>
    {!!notes.length&&<ul>{notes.map((line,i)=><li data-blocked={i<scan.blocked.length} key={i}>{line}</li>)}</ul>}
    <p>{t('Een syntaxiscontrole voert geen projectcode uit en vervangt geen test van de website.','A syntax check does not run project code or replace testing the website.')}</p>
   </>}
 </div>;
}

function SiteSettings({t,config,patch,scan,loading,error,label}:{
 t:Copy;config:PhpConfig;patch:(fields:Partial<PhpConfig>)=>void;scan?:PhpScan;loading:boolean;error?:string;label:string;
}){
 const field=(key:'memory'|'upload'|'timeout',title:string,min:number,max:number,unit:string)=>
  <label>{title}
   <div className="php240-number">
    <input type="number" min={min} max={max} step="1" value={config[key]||''} required
     onChange={e=>patch({[key]:Number(e.currentTarget.value)})} aria-invalid={!valid(config[key],min,max)}/>
    <span>{unit}</span>
   </div>
   <small>{min}–{max} {unit}</small>
  </label>;
 const override=(key:string,value:boolean)=>{
  const extensions={...config.extensions,[key]:value};
  patch({extensions});
 };
 const known=new Map(scan?.extensions.map(x=>[x.name,x]));
 const unknown=Object.keys(config.extensions).filter(name=>!known.has(name));
 return <>
  <div className="php240-row"><h3>{t('Alleen deze website','Only this site')}</h3><span>{label}</span></div>
  <div className="php240-fields">
   {field('memory',t('Geheugen','Memory'),32,4096,'MB')}
   {field('upload',t('Max. upload','Max. upload'),1,1024,'MB')}
   {field('timeout',t('Uitvoertijd','Execution time'),1,1800,'s')}
  </div>
  <div className="php240-toggles">
   <label><input type="checkbox" checked={config.errors} onChange={e=>patch({errors:e.currentTarget.checked})}/>
    {t('Fouten tonen','Display errors')}</label>
   <label><input type="checkbox" checked={config.xdebug} disabled={!scan?.xdebugAvailable&&!config.xdebug} onChange={e=>patch({xdebug:e.currentTarget.checked})}/>
    Xdebug {scan&&!scan.xdebugAvailable&&t(' · niet beschikbaar',' · unavailable')}</label>
  </div>
  <details>
   <summary>{t('PHP-extensies','PHP extensions')} {loading?'…':scan?' · '+scan.extensions.filter(x=>x.enabled).length:''}</summary>
   <div className="php240-modules">
    {scan?.extensions.map(x=><label key={x.name} data-unavailable={!x.available}>
     <input type="checkbox" checked={config.extensions[x.name]??x.enabled} disabled={!x.available&&!(config.extensions[x.name]??x.enabled)}
      onChange={e=>override(x.name,e.currentTarget.checked)}/>
     {x.name}{!x.available&&' –'}
    </label>)}
   </div>
   {!loading&&!scan?.extensions.length&&<p>{error||t('Geen selecteerbare extensies.','No selectable extensions.')}</p>}
   {unknown.length>0&&!!scan&&<p>{t('Niet gevonden','Not found')}: {unknown.join(', ')}</p>}
   <button type="button" className="ghost" disabled={!Object.keys(config.extensions).length} onClick={()=>patch({extensions:{}})}>
    <RotateCcw/>{t('Standaardextensies','Default extensions')}
   </button>
  </details>
  <details>
   <summary>{t('Extra php.ini-regels','Additional php.ini directives')}{config.ini.trim()?' · '+config.ini.trim().split('\n').length:''}</summary>
   <p>{t('Alleen toegestane opties, één per regel. Bijvoorbeeld:','Allowed options only, one per line. Examples:')}</p>
   <code>max_input_vars=5000 · date.timezone=Europe/Amsterdam</code>
   <textarea rows={4} maxLength={2048} spellCheck={false} aria-label="php.ini" value={config.ini}
    onChange={e=>patch({ini:e.currentTarget.value})} placeholder={'max_input_vars=5000\ndate.timezone=Europe/Amsterdam'}/>
  </details>
 </>;
}

function AddRuntime({t,hash,setHash,disabled}:{t:Copy;hash:string;setHash:(value:string)=>void;disabled:boolean}){
 return <fieldset className="php240-main" disabled={disabled}>
  <h3>{t('Lokale PHP-versie toevoegen','Add a local PHP version')}</h3>
  <ol className="php240-steps">
   <li>{t('Download de officiële Windows-ZIP voor x64, Non Thread Safe (NTS), vanaf php.net. Pak het bestand niet uit.','Download the official Windows x64 Non Thread Safe (NTS) ZIP from php.net. Do not extract the file.')}</li>
   <li>{t('Kopieer de bijbehorende SHA-256 van de officiële downloadpagina. Selecteer daarna het ZIP-bestand.','Copy the matching SHA-256 from the official download page, then select the ZIP file.')}</li>
  </ol>
  <label>SHA-256
   <input type="text" autoComplete="off" spellCheck={false} value={hash} placeholder={t('64 hexadecimale tekens','64 hexadecimal characters')}
    aria-invalid={!!hash&&!/^[a-f0-9]{64}$/i.test(hash.trim())} onChange={e=>setHash(e.currentTarget.value.trim())}/>
  </label>
  <p>{t('Toevoegen verandert de PHP-versie van bestaande websites niet.','Adding a version does not switch existing sites.')}</p>
 </fieldset>;
}
