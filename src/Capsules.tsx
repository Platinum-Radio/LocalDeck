import {useState} from 'react';
import {domainInUse,installSuffix} from './projectDomains';
import {effectiveLanguage} from './i18n';
import {Archive,ArrowRight,Box,CheckCircle2,Database,ExternalLink,FolderOpen,GitBranch,KeyRound,LockKeyhole,PackageOpen,ShieldCheck} from 'lucide-react';
import './capsules.css';

type Props={state:AppState;projectId:string;tool:'capsules'|'environments'};
type Preview={token:string;name:string;php:string;created:string;privateData:boolean;database?:string;files:number;bytes:number;foreign:boolean};
type Result={projectId?:string;file?:string;bytes:number;files:number;sha256?:string;domain?:string;folder?:string;database?:string;privateDir?:string;offline?:boolean;port?:number;routingPending?:boolean;transfer?:boolean;tables?:number;indexChecked?:boolean};
const slugOf=(name:string)=>name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').replace(/^(?=\d)/,'site-').slice(0,46)||'site';
const size=(n:number)=>n<1024*1024?Math.ceil(n/1024)+' KiB':(n/1024**2).toFixed(1)+' MiB';

export function Capsules(props:Props){
  return <Session key={props.tool+props.projectId} {...props}/>;
}

function Session({state,projectId,tool}:Props){
  const en=state.settings.language==='en',t=(nl:string,english:string)=>en?english:nl;
  const locale=effectiveLanguage(state.settings.language);
  const tr=(nl:string,en:string,de:string,fr:string,es:string)=>({nl,en,de,fr,es})[locale];
  const [move,setMove]=useState(true);
  const moveTitle=tr('Verhuisassistent','Migration assistant','Umzugsassistent','Assistant de migration','Asistente de migración');
  const source=state.projects.find(p=>p.id===projectId),clone=tool==='environments';
  const [creating,setCreating]=useState(!!source),[kind,setKind]=useState<'test'|'acceptance'>('test');
  const [password,secret]=useState(''),[repeat,verify]=useState(''),[slug,name]=useState(slugOf(source?.domain.split('.')[0]||'site')+'-test');
  const [preview,inspect]=useState<Preview>(),[result,report]=useState<Result>(),[error,warn]=useState('');
  const [busy,working]=useState(''),[confirmed,trust]=useState(false);
  const added=result?.projectId?state.projects.find(p=>p.id===result.projectId):undefined;
  const importing=!creating&&!clone,choosing=importing&&!preview;
  const db=source?.profile?.databaseName||source?.profile?.env?.DB_DATABASE||source?.linkedDatabases?.[0]?.name;
  const transfer=move&&creating&&!clone;
  const label=clone?t('Omgeving maken','Create environment'):transfer?tr('Testen en meenemen','Test and transfer','Prüfen und übertragen','Tester et transférer','Probar y transferir'):creating?t('Capsule bewaren','Save capsule'):choosing?t('Openen en controleren','Open and inspect'):t('Als website importeren','Import as website');
  const passwordValid=clone||(password.trim().length>=12&&(!creating||password===repeat));
  const destination=clone||!!preview;
  const suffix=clone?'.localhost':installSuffix(state.settings);
  const invalid=destination&&(!/^[a-z][a-z0-9-]{0,60}[a-z0-9]$/.test(slug)||domainInUse(state.projects,slug+suffix));
  const ready=!busy&&passwordValid&&(importing||!!source)&&(choosing||confirmed);
  const reset=()=>{trust(false);inspect(undefined);report(undefined);warn('');secret('');verify('')};
  function showError(e:unknown){warn((e instanceof Error?e.message:String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/,''))}
  async function submit(offline=false){
    if(!ready)return;
    warn('');working(choosing?t('Authenticiteit controleren…','Checking integrity…'):t('Bezig, laat LocalDeck open…','Working, keep LocalDeck open…'));report(undefined);
    try{
      const answer=transfer?await window.localdeck.data230({action:'move',projectId,password,confirm:confirmed}):await window.localdeck.studio('capsules',{action:offline?'extract':clone?'clone':creating?'export':choosing?'inspect':'import',
        projectId,kind,confirmed,password,slug,token:preview?.token});
      if(answer.cancelled)return;
      if(choosing){
        inspect(answer);name(slugOf(answer.name)+'-import');trust(false);
      }else{reset();report(answer)}
    }catch(e){showError(e);trust(false)}
    finally{working('')}
  }
  const header=clone?t('Onafhankelijke omgeving','Independent environment'):'Project Passport · '+(creating?t('Exporteren','Export'):t('Importeren','Import'));
  return <section className="cp20">
    <article>
      <header><span>{clone?<GitBranch/>:<LockKeyhole/>}</span><div><h3>{header}</h3>
        <p>{clone?t('Een eigen website, projectpoorten en zo nodig een aparte database.','A separate site, dedicated ports and a new database when linked.'):t('Eén .localdeck-bestand · AES-256-GCM','One .localdeck file · AES-256-GCM')}</p></div></header>
      <fieldset disabled={!!busy}>
        {!clone&&<p>{t('Neem je bestanden, PHP-profiel en een gekoppelde database mee. Bewaar de wachtzin apart. De doelcomputer gebruikt eigen lokale certificaten.','Transfer files, a PHP profile and a linked database. Store your passphrase separately. The destination uses its own local certificates.')}</p>}
        <div className="cp20-mode">
          {clone?(['test','acceptance'] as const).map(mode=><button type="button" key={mode} aria-pressed={kind===mode}
            onClick={()=>{reset();setKind(mode);name(slugOf(source?.domain.split('.')[0]||'site')+'-'+(mode==='acceptance'&&!en?'acceptatie':mode))}}>
            {mode==='test'?'Test':t('Acceptatie','Acceptance')}</button>):
            [true,false].map(flag=><button type="button" disabled={flag&&!source} key={String(flag)} aria-pressed={flag===creating}
              onClick={()=>{reset();setCreating(flag)}}>{flag?<><Archive/>{t('Exporteren','Export')}</>:<><PackageOpen/>{t('Importeren','Import')}</>}</button>)}
        </div>
        {!clone&&creating&&<label className="cp20-consent">
          <input type="checkbox" checked={move} onChange={event=>{setMove(event.target.checked);trust(false);report(undefined);warn('')}}/>
          <span><b>{moveTitle}</b> · {tr('Controleer bestanden, index.php indien aanwezig en de gekoppelde database vóór het bewaren.','Verify files, index.php if present, and the linked database before saving.','Vor dem Speichern Dateien, index.php (falls vorhanden) und Datenbank prüfen.','Vérifier les fichiers, index.php si présent et la base liée avant enregistrement.','Verificar los archivos, index.php si existe y la base vinculada antes de guardar.')}</span>
        </label>}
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
            onChange={e=>{name(e.target.value.toLowerCase());trust(false);report(undefined)}}/><b translate="no">{suffix}</b></span>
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
      {transfer&&<article>
        <h3><ShieldCheck/>{moveTitle}</h3>
        <p>1 · {tr('Kies een nieuw bestand buiten de werkruimte. De oorspronkelijke website blijft staan.','Choose a new file outside the workspace. The original site stays in place.','Neue Datei außerhalb des Arbeitsbereichs auswählen. Das Original bleibt erhalten.','Choisissez un nouveau fichier hors de l’espace de travail. Le site d’origine est conservé.','Elige un archivo nuevo fuera del espacio de trabajo. El original se conserva.')}</p>
        <p>2 · {tr('Importeer op de bestemming. SQL van een andere installatie pak je eerst offline uit voor controle.','Import at the destination. Extract SQL from other installations offline for review first.','Am Ziel importieren. Fremdes SQL zuerst offline entpacken und prüfen.','Importez sur la cible. Extrayez et vérifiez hors ligne le SQL externe.','Importa en el destino. Extrae y revisa sin conexión el SQL de otra instalación.')}</p>
        <p>3 · {tr('Controleer URL, database en HTTPS op de nieuwe locatie. Lokale certificaatsleutels worden niet uit de runtime meegenomen.','Check URL, database and HTTPS at the destination. Runtime certificate keys stay on this PC.','URL, Datenbank und HTTPS am Ziel prüfen. Lokale Schlüssel bleiben auf diesem PC.','Vérifiez URL, base et HTTPS. Les clés locales restent sur ce PC.','Comprueba URL, base y HTTPS. Las claves locales quedan en este PC.')}</p>
      </article>}
      {result&&<article className="cp20-result" role="status">
        <h3><CheckCircle2/>{result.offline?t('Offline uitgepakt','Extracted offline'):result.file?t('Capsule bewaard','Capsule saved'):t('Website toegevoegd','Site added')}</h3>
        {result.domain&&<b>{added?.name&&added.name+' · '}{added?.siteUrl ?? (result.port?'http://'+result.domain+':'+result.port+'/':result.domain)}</b>}
        {result.routingPending&&<p role="alert">{t('Routering nog niet actief. Open de website om het opnieuw te proberen.','Routing is pending. Open the site to retry configuration.')}</p>}
        <code>{result.file||result.folder}</code>
        {result.transfer&&<p><ShieldCheck/> {tr('Schijfkopie geverifieerd','Disk copy verified','Kopie geprüft','Copie vérifiée','Copia verificada')}{result.indexChecked&&' · index.php ✓'}{!!result.tables&&' · CHECK TABLE × '+result.tables}</p>}
        {result.sha256&&<><p>{result.files} items · {size(result.bytes)}</p><details><summary>SHA-256</summary><code>{result.sha256}</code></details></>}
        {result.database&&<p>MySQL · {result.database}</p>}
        {result.privateDir&&<p>{t('Privémap','Private folder')}: {result.privateDir}</p>}
        {result.projectId&&<div className="cp20-actions">{(['folder','site'] as const).map(key=><button key={key} type="button" className="ghost" onClick={()=>void window.localdeck.openProject(result.projectId!,key).catch(showError)}>
          {key==='folder'?<><FolderOpen/>{t('Map','Folder')}</>:<><ExternalLink/>{t('Open website','Open site')}</>}</button>)}</div>}
      </article>}
      <article>
        <h3>{importing?<><KeyRound/>{t('Lokale controle','Local verification')}</>:<><Box/>{source?.name||t('Kies een website','Select a site')}</>}</h3>
        {!importing&&source&&<>
          <p>{source.siteUrl ?? source.domain} · PHP {source.phpVersion}{source.siteDataDirectory&&t(' · privémap',' · private directory')}</p>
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
