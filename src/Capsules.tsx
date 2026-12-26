import {useState} from 'react';
import {Archive,ArrowRight,Box,CheckCircle2,Database,ExternalLink,FolderOpen,GitBranch,KeyRound,LockKeyhole,PackageOpen,ShieldCheck} from 'lucide-react';
import './capsules.css';

type Props={state:AppState;projectId:string;tool:'capsules'|'environments'};
type Preview={token:string;name:string;php:string;created:string;privateData:boolean;database?:string;files:number;bytes:number;foreign:boolean};
type Result={projectId?:string;file?:string;bytes:number;files:number;sha256?:string;domain?:string;folder?:string;database?:string;privateDir?:string;offline?:boolean;port?:number;routingPending?:boolean};
const slugOf=(name:string)=>name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').replace(/^(?=\d)/,'site-').slice(0,46)||'site';
const size=(n:number)=>n<1024*1024?Math.ceil(n/1024)+' KiB':(n/1024**2).toFixed(1)+' MiB';

export function Capsules(props:Props){
  return <Session key={props.tool+props.projectId} {...props}/>;
}

function Session({state,projectId,tool}:Props){
  const en=state.settings.language==='en',t=(nl:string,english:string)=>en?english:nl;
  const source=state.projects.find(p=>p.id===projectId),clone=tool==='environments';
  const [creating,setCreating]=useState(!!source),[kind,setKind]=useState<'test'|'acceptance'>('test');
  const [password,secret]=useState(''),[repeat,verify]=useState(''),[slug,name]=useState(slugOf(source?.domain.split('.')[0]||'site')+'-test');
  const [preview,inspect]=useState<Preview>(),[result,report]=useState<Result>(),[error,warn]=useState('');
  const [busy,working]=useState(''),[confirmed,trust]=useState(false);
  const importing=!creating&&!clone,choosing=importing&&!preview;
  const db=source?.profile?.databaseName||source?.profile?.env.DB_DATABASE;
  const label=clone?t('Omgeving maken','Create environment'):creating?t('Capsule bewaren','Save capsule'):choosing?t('Openen en controleren','Open and inspect'):t('Als website importeren','Import as website');
  const passwordValid=clone||(password.trim().length>=12&&(!creating||password===repeat));
  const destination=clone||!!preview;
  const invalid=destination&&(!/^[a-z][a-z0-9-]{0,60}[a-z0-9]$/.test(slug)||state.projects.some(p=>p.domain===slug+'.localhost'));
  const ready=!busy&&passwordValid&&(importing||!!source)&&(choosing||confirmed);
  const reset=()=>{trust(false);inspect(undefined);report(undefined);warn('');secret('');verify('')};
  function showError(e:unknown){warn((e instanceof Error?e.message:String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/,''))}
  async function submit(offline=false){
    if(!ready)return;
    warn('');working(choosing?t('Authenticiteit controleren…','Checking integrity…'):t('Bezig, laat LocalDeck open…','Working, keep LocalDeck open…'));report(undefined);
    try{
      const answer=await window.localdeck.studio('capsules',{action:offline?'extract':clone?'clone':creating?'export':choosing?'inspect':'import',
        projectId,kind,confirmed,password,slug,token:preview?.token});
      if(answer.cancelled)return;
      if(choosing){
        inspect(answer);name(slugOf(answer.name)+'-import');trust(false);
      }else{reset();report(answer)}
    }catch(e){showError(e);trust(false)}
    finally{working('')}
  }
  const header=clone?t('Onafhankelijke omgeving','Independent environment'):creating?t('Versleutelde capsule','Encrypted capsule'):t('Capsule openen','Open capsule');
  return <section className="cp20">
    <article>
      <header><span>{clone?<GitBranch/>:<LockKeyhole/>}</span><div><h3>{header}</h3>
        <p>{clone?t('Een eigen website, projectpoorten en zo nodig een aparte database.','A separate site, dedicated ports and a new database when linked.'):t('Eén .localdeck-bestand · AES-256-GCM','One .localdeck file · AES-256-GCM')}</p></div></header>
      <fieldset disabled={!!busy}>
        <div className="cp20-mode">
          {clone?(['test','acceptance'] as const).map(mode=><button type="button" key={mode} aria-pressed={kind===mode}
            onClick={()=>{reset();setKind(mode);name(slugOf(source?.domain.split('.')[0]||'site')+'-'+(mode==='acceptance'&&!en?'acceptatie':mode))}}>
            {mode==='test'?'Test':t('Acceptatie','Acceptance')}</button>):
            [true,false].map(flag=><button type="button" disabled={flag&&!source} key={String(flag)} aria-pressed={flag===creating}
              onClick={()=>{reset();setCreating(flag)}}>{flag?<><Archive/>{t('Exporteren','Export')}</>:<><PackageOpen/>{t('Importeren','Import')}</>}</button>)}
        </div>
        {!clone&&<div className="cp20-fields">
          <label>{t('Wachtzin · minimaal 12 tekens','Passphrase · 12 characters minimum')}
            <input maxLength={512} type="password" autoComplete="new-password" value={password}
              onChange={event=>{secret(event.target.value);inspect(undefined);trust(false);report(undefined)}}/></label>
          {creating&&<label>{t('Herhaal wachtzin','Repeat passphrase')}
            <input maxLength={512} type="password" autoComplete="new-password" value={repeat} onChange={event=>verify(event.target.value)}/></label>}
          {creating&&repeat&&repeat!==password&&<p role="alert">{t('De wachtzinnen verschillen.','Passphrases do not match.')}</p>}
        </div>}
        {preview&&<div className="cp20-brief">
          <b><ShieldCheck/> {preview.name}</b>
          <p>PHP {preview.php} · {new Date(preview.created).toLocaleDateString(en?'en-GB':'nl-NL')} · {preview.files} items · {size(preview.bytes)}</p>
          <p>{preview.database?'MySQL · '+preview.database:t('Geen database','No database')} {preview.privateData&&t(' · privégegevens',' · private data')}</p>
          {preview.foreign&&<p>{t('De database komt niet uit deze installatie. Pak de bestanden en SQL offline uit voor controle. Er wordt geen SQL uitgevoerd.','This installation did not create the dump. Extract files and SQL offline for review. No SQL will run.')}</p>}
        </div>}
        {destination&&!preview?.foreign&&<label>{t('Nieuw lokaal adres','New local address')}
          <span className="cp20-address"><input maxLength={62} spellCheck={false} value={slug}
            onChange={e=>{name(e.target.value.toLowerCase());trust(false);report(undefined)}}/><b>.localhost</b></span>
          {invalid&&<small>{t('Kies een vrije naam (2–62 tekens). Begin met een letter.','Choose an unused name (2–62 characters), starting with a letter.')}</small>}</label>}
        {!choosing&&<label className="cp20-consent"><input type="checkbox" checked={confirmed} onChange={e=>trust(e.target.checked)}/>
          {clone?t('Ik maak een onafhankelijke kopie en controleer eigen koppelingen vóór gebruik.','Create an independent copy. I will check custom connections before use.'):
          creating?t('Ik begrijp dat ook .env, gegevens en sleutels in projectbestanden kunnen staan.','I understand project files may include .env, data and keys.'):
          t('Ik vertrouw de afzender en de code in deze capsule.','I trust the sender and the code in this capsule.')}</label>}
        <div className="cp20-actions">
          {!preview?.foreign&&<button type="button" className="primary" disabled={!ready||invalid} onClick={()=>void submit()}>{label}<ArrowRight/></button>}
          {preview&&<><button type="button" className={preview.foreign?'primary':'ghost'} disabled={!ready} onClick={()=>void submit(true)}><Box/>{t('Offline uitpakken','Extract offline')}</button>
            <button type="button" className="ghost" onClick={reset}>{t('Ander bestand','Another file')}</button></>}
        </div>
      </fieldset>
      {busy&&<p role="status">{busy}</p>}
      {error&&<p role="alert">{error}</p>}
    </article>
    <div className="cp20-aside">
      {result&&<article className="cp20-result" role="status">
        <h3><CheckCircle2/>{result.offline?t('Offline uitgepakt','Extracted offline'):result.file?t('Capsule bewaard','Capsule saved'):t('Website toegevoegd','Site added')}</h3>
        {result.domain&&<b>{result.domain}:{result.port}</b>}
        {result.routingPending&&<p role="alert">{t('Routering nog niet actief. Open de website om het opnieuw te proberen.','Routing is pending. Open the site to retry configuration.')}</p>}
        <code>{result.file||result.folder}</code>
        {result.sha256&&<><p>{result.files} items · {size(result.bytes)}</p><details><summary>SHA-256</summary><code>{result.sha256}</code></details></>}
        {result.database&&<p>MySQL · {result.database}</p>}
        {result.privateDir&&<p>{t('Privémap','Private folder')}: {result.privateDir}</p>}
        {result.projectId&&<div className="cp20-actions">{(['folder','site'] as const).map(key=><button key={key} type="button" className="ghost" onClick={()=>void window.localdeck.openProject(result.projectId!,key).catch(showError)}>
          {key==='folder'?<><FolderOpen/>{t('Map','Folder')}</>:<><ExternalLink/>{t('Open website','Open site')}</>}</button>)}</div>}
      </article>}
      <article>
        <h3>{importing?<><KeyRound/>{t('Lokale controle','Local verification')}</>:<><Box/>{source?.name||t('Kies een website','Select a site')}</>}</h3>
        {!importing&&source&&<>
          <p>{source.domain} · PHP {source.phpVersion}{source.siteDataDirectory&&t(' · privémap',' · private directory')}</p>
          <p><Database/> {db?'MySQL · '+db:t('Geen database gekoppeld','No database linked')}</p>
          {db&&<p>{t('Start MySQL. Alleen tabellen; geen views, routines of triggers.','Start MySQL. Tables only; no views, routines or triggers.')}</p>}
        </>}
        {importing&&<p>{t('Controleer eerst de inhoud. Gebruik dezelfde wachtzin. De controle blijft vijf minuten geldig.','Inspect the contents first using the original passphrase. The preview is valid for five minutes.')}</p>}
        {!clone&&<p>{t('De wachtzin wordt niet opgeslagen en kan niet worden hersteld. Alleen lokale databasekopieën worden automatisch teruggezet.','The passphrase is not stored and cannot be recovered. Only local database copies restore automatically.')}</p>}
        {destination&&<p>{t('Standaard WordPress en .env krijgen een nieuwe databasegebruiker. Controleer eigen configuratie en externe API’s voordat je de site opent.','Standard WordPress and .env get a new database account. Check custom settings and external APIs before opening the site.')}</p>}
        <p>{t('Max. 256 MiB en 24.000 items, waarvan maximaal 128 MiB SQL. Zonder .git, node_modules, LocalDeck-manifesten of koppelingen.','Limit: 256 MiB and 24,000 items, including up to 128 MiB SQL. Excludes .git, node_modules, LocalDeck manifests and links.')}</p>
      </article>
    </div>
  </section>;
}
