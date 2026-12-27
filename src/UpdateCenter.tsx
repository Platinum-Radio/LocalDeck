import {ArrowRight, CalendarDays, CheckCircle2, Download, ExternalLink, FileKey2, History, Layers3, PackageCheck, RefreshCw, RotateCcw, ShieldCheck, Sparkles} from 'lucide-react';
import {updateDownloadOptions, type StateAction} from './ControlCenter';
import {updateChannelNotice} from './updateChannelNotice';
import {useState} from 'react';
import releaseInfo from '../electron/release-info.json';
import './updates20.css';

const versionDate = (value: string | undefined, language: AppSettings['language']) => {
  if (!value) return language === 'en' ? 'Date unavailable' : 'Datum onbekend';
  try {return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'nl-NL', {day: 'numeric', month: 'long', year: 'numeric'}).format(new Date(value));}
  catch {return value;}
};

const formatBytes = (bytes: number | undefined, language: AppSettings['language']) => {
  if (!bytes) return language === 'en' ? 'Calculated on release' : 'Berekend bij publicatie';
  return new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'nl-NL', {style: 'unit', unit: 'megabyte', maximumFractionDigits: 1}).format(bytes / 1024 / 1024);
};

type UpdateProps={state:AppState;action:StateAction};

function InstalledNotes({release,english}:{release:typeof releaseInfo.release;english:boolean}){
  const changes=english?release.changesEn||release.changes:release.changes;
  const groups=[
    {name:english?'Workspace':'Werkruimte',test:/dashboard|widget/i,Icon:Layers3},
    {name:english?'Projects & recovery':'Projecten & herstel',test:/capsul|omgeving|environment|trash|prullenbak/i,Icon:RotateCcw},
    {name:english?'Development':'Ontwikkelen',test:/studio|wordpress|editor/i,Icon:Sparkles},
    {name:english?'Servers & tools':'Servers & tools',test:/server|monitor|diagnos|package|pakket/i,Icon:PackageCheck},
    {name:english?'Updates & delivery':'Updates & uitrollen',test:/.*/,Icon:ShieldCheck}
  ];
  return <section className="uc20-notes">
    <div><span className="eyebrow">{releaseInfo.localOnly?(english?'LOCAL PREVIEW':'LOKALE PREVIEW'):(english?'INSTALLED VERSION':'GEÏNSTALLEERDE VERSIE')} · v{release.version}</span>
      <h3>{english?release.titleEn||release.title:release.title}</h3>
      <p>{english?release.notesEn||release.notes:release.notes}</p>
    </div>
    <div className="uc20-grid">
      {groups.map(({name,Icon},index)=>{
        const lines=changes.filter(line=>groups.findIndex(group=>group.test.test(line))===index);
        return lines.length>0&&<article key={name}><strong><Icon/>{name}</strong>{lines.map(line=><p key={line}>{line}</p>)}</article>;
      })}
    </div>
  </section>;
}

function OfflineOverview({state,action}:UpdateProps){
  const t=(nl:string,en:string)=>state.settings.language==='en'?en:nl;
  const [busy,setBusy]=useState('');
  const pack=state.engineeringReports.find(r=>r.kind==='component-pack');
  const packages=state.runtimePackages,available=packages.filter(pkg=>pkg.installed);
  const verified=available.filter(pkg=>pkg.verified).length;
  async function run(op:'inspect'|'verify'){
    if(busy)return;
    setBusy(op);
    try{
      if(op==='inspect')await action(()=>window.localdeck.inspectComponentPack());
      else await action(async()=>{
        await window.localdeck.refreshOfflineRuntime();
        return window.localdeck.verifyRuntimePackages();
      },{pending:{title:t('Pakketten controleren','Checking packages'),message:t('SHA-256 wordt lokaal berekend.','Computing SHA-256 locally.')},
        success:next=>{
          const count=next.runtimePackages.filter(p=>p.verified).length;
          const ok=count>0&&count===next.runtimePackages.length&&next.offlineRuntime.status==='ready';
          return {tone:ok?'success':'warning',title:ok?t('Alle bestanden komen overeen','All files match'):t('Controleer de pakketlijst','Review the package list'),
            message:count+' / '+next.runtimePackages.length+t(' pakketten gecontroleerd en akkoord.',' packages verified successfully.')};
        }});
    }finally{setBusy('')}
  }
  return <section className="uc20-offline" aria-busy={!!busy}>
    <div className="uc20-row">
      <div><h3>{t('Offline componenten','Offline components')}</h3>
        <p>{available.length} / {packages.length||state.offlineRuntime.requiredPackages} {t('aanwezig','present')} · {verified} {t('met geldige SHA-256','with matching SHA-256')}</p>
      </div>
      <button className="ghost" disabled={!!busy} onClick={()=>void run('verify')}>{busy==='verify'?<RefreshCw className="spin"/>:<ShieldCheck/>}{t('SHA-256 controleren','Verify SHA-256')}</button>
      <button className="ghost" disabled={!!busy} onClick={()=>void run('inspect')}><FileKey2/>{t('Pakket inspecteren','Inspect pack')}</button>
    </div>
    <div className="uc20-chips">{available.filter(pkg=>/^(apache|mysql|php|phpmyadmin|redis|mailpit)$/i.test(pkg.id)||pkg.id==='php-'+state.settings.defaultPhpVersion).map(pkg=>
      <span key={pkg.id}>{pkg.id.startsWith('php-')?'PHP':pkg.name} <b>{pkg.version}</b></span>)}</div>
    <details>
      <summary>{t('Alle versies en controles','All versions and checks')}</summary>
      {!packages.length&&<p>{t('Geen lokaal pakketmanifest gevonden.','No local package manifest found.')}</p>}
      {packages.map(pkg=><div key={pkg.id} className="uc20-file">
        <span>{pkg.name}</span><b>{pkg.version}</b>
        <span data-ok={pkg.verified}>{!pkg.installed?t('Ontbreekt','Missing'):pkg.verified?'✓ SHA-256':pkg.actualSha256||/wijkt af/i.test(pkg.detail)?t('Controle mislukt','Check failed'):t('Nog niet gecontroleerd','Not yet checked')}</span>
        {pkg.actualSha256&&<code title="SHA-256">{pkg.actualSha256}</code>}
      </div>)}
    </details>
    <p>{t('Inspectie controleert de archiefpaden en of het manifest aanwezig is. De digitale handtekening wordt pas bij installatie gecontroleerd.','Inspection checks archive paths and manifest presence without installing. Digital signature verification is deferred until installation.')}</p>
    {pack&&<div className="uc20-report" role="status"><strong>{pack.title} · {versionDate(pack.createdAt,state.settings.language)}</strong>
      {pack.checks.filter(c=>c.id!=='signature').map(c=><span key={c.id} data-ok={c.status==='ok'}>{c.id==='archive'?t('Archief','Archive'):'Manifest'} {c.status==='ok'?'✓':t('· probleem','· issue')}</span>)}
    </div>}
  </section>;
}

export function UpdateCenter({state, action}: UpdateProps) {
  const update = state.update;
  const language = state.settings.language;
  const english = language === 'en';
  const [changedAt,setChangedAt]=useState<string|null>(null);
  const [saving,setSaving]=useState(false);
  const stale=changedAt!==null&&changedAt===(update.checkedAt||'');
  const available = !stale&&update.status === 'available';
  const ahead = stale ? undefined : updateChannelNotice(update, english);
  const checking = update.status === 'checking';
  const {zip, canDownload:downloadAllowed, useGitHub, unavailable, downloadLabel} = updateDownloadOptions(update, state.settings);
  const canDownload=downloadAllowed&&!stale&&!saving;
  async function changeChannel(updateChannel:'stable'|'beta'){
    setSaving(true);
    try{
      if(await action(()=>window.localdeck.updateSettings({updateChannel})))setChangedAt(update.checkedAt||'');
    }finally{setSaving(false)}
  }
  const zipMode = Boolean(state.settings.folderMode);
  const automaticRecovery = state.settings.atomicUpdates && !zipMode;
  const releaseLabel = useGitHub ? 'GitHub Releases' : english ? 'Updates on LocalDeck.nl' : 'Updates op LocalDeck.nl';
  const installed=releaseInfo.release.version===update.currentVersion?releaseInfo.release:undefined;
  const history = (update.history ?? []).filter(r=>r.version!==installed?.version);
  const folderUpdate=zipMode&&!releaseInfo.localOnly&&state.settings.atomicUpdates&&state.settings.runtimeMode==='application'&&!state.settings.requireSignedUpdates;
  const folderNote=folderUpdate
    ? (english?'LocalDeck verifies the download first. If an in-place update is possible, you will be asked to confirm before any files change.':'LocalDeck controleert de download eerst. Als bijwerken in deze map mogelijk is, vraagt LocalDeck vóór de wijziging om bevestiging.')
    : (english?'The ZIP is downloaded and verified only. Your existing LocalDeck folder stays unchanged.':'De ZIP wordt alleen gedownload en gecontroleerd. Je bestaande LocalDeck-map blijft ongewijzigd.');
  const title = english ? update.titleEn || update.title : update.title;
  const notes = english ? update.notesEn || update.notes : update.notes;
  const updateComponents = update.components ?? [];
  const statusLabel = checking ? (english ? 'Checking…' : 'Controleren…') : available ? (english ? 'Update available' : 'Update beschikbaar') : update.status === 'error' ? (english ? 'Check failed' : 'Controle mislukt') : update.status === 'current' ? ahead?.label ?? (english ? 'Up to date' : 'Actueel') : (english ? 'Not checked yet' : 'Nog niet gecontroleerd');

  return <div className="updateCenter">
    <section className={`updateHero ${available ? 'available' : ''}`}>
      <div className="updateHeroIcon">{available ? <Sparkles /> : <RefreshCw className={checking ? 'spin' : ''} />}</div>
      <div className="updateHeroCopy">
        <span className="eyebrow">{english ? 'LOCALDECK UPDATE CENTER' : 'LOCALDECK UPDATECENTRUM'}</span>
        <h2>{available ? title || `LocalDeck ${update.latestVersion}` : english ? `You are using LocalDeck ${update.currentVersion}` : `Je gebruikt LocalDeck ${update.currentVersion}`}</h2>
        <p>{available ? notes || (english ? 'A new LocalDeck version is ready.' : 'Er staat een nieuwe LocalDeck-versie klaar.') : update.status === 'error' ? update.error : ahead?.message ?? (english ? 'View versions, changes, verification, and recovery from one place.' : 'Bekijk versies, wijzigingen, controle en herstel vanuit één plek.')}</p>
        {stale?<p role="status">{english?'Channel saved. Check for updates to load releases for this channel.':'Kanaal opgeslagen. Controleer op updates om de versies van dit kanaal te laden.'}</p>:update.source === 'github' ? <p>{english ? 'Checked through GitHub Releases.' : 'Gecontroleerd via GitHub Releases.'}</p> : null}
        {available && !canDownload && unavailable ? <p>{unavailable}</p> : null}
        <div className="updateHeroActions">
          <button className="primary" disabled={checking||saving} onClick={() => void action(() => window.localdeck.checkUpdates(true))}><RefreshCw className={checking ? 'spin' : ''} />{checking ? statusLabel : english ? 'Check for updates' : 'Controleren op updates'}</button>
          {canDownload ? <button className="ghost" onClick={() => void action(() => window.localdeck.downloadUpdate())}><Download />{downloadLabel}</button> : null}
          <button className="ghost" onClick={() => void action(() => window.localdeck.openUpdatesWebsite())}><ExternalLink />{releaseLabel}</button>
        </div>
      </div>
      <div className="updateVersionJump">{available?<><span>v{update.currentVersion}</span><ArrowRight /><strong>v{update.latestVersion}</strong></>:<strong className="uc20-current">v{update.currentVersion}{releaseInfo.localOnly?' · Preview':''}</strong>}<small className={stale?'idle':update.status}>{stale&&!checking?(english?'Check new channel':'Controleer nieuw kanaal'):statusLabel}</small></div>
    </section>

    <section className="trust210" aria-label="LocalDeck Trust" data-ok={Boolean(update.trust&&!stale&&!checking&&update.status!=='error')}>
      <ShieldCheck aria-hidden="true"/>
      <div><h3>LocalDeck Trust</h3>
        <p role="status">{checking ? statusLabel : update.status==='error' ? (english?'Verification failed. No update was accepted.':'Controle mislukt. Geen update geaccepteerd.') :
          !stale&&update.trust ? (english?'Verified release manifest':'Releasehandtekening gecontroleerd')+' · v'+update.latestVersion :
          (english?'Updates require the LocalDeck release key.':'Updates vereisen de releasesleutel van LocalDeck.')}</p>
        {!stale&&update.trust&&<details><summary>{english?'Verification details':'Controlegegevens'}</summary>
          <p>{english?'Approval valid until':'Goedkeuring geldig tot'} {versionDate(new Date(update.trust.expiresAt*1000).toISOString(),language)}</p>
          <small>SHA-256 · {english?'Public key':'Publieke sleutel'}</small><code>{update.trust.keyId}</code>
          <small>Git · {english?'Source':'Bron'}</small><code>{update.trust.sourceCommit}</code>
        </details>}
      </div>
      <span>{english?'Release signature ≠ Windows publisher':'Releasehandtekening ≠ Windows-uitgever'}</span>
    </section>
    <section className="updateFacts" aria-label={english ? 'Update status' : 'Updatestatus'}>
      <article><History /><label className="uc20-channel"><small>{english?'Update channel':'Updatekanaal'}</small>
        <select disabled={checking||saving} value={state.settings.updateChannel} onChange={e=>void changeChannel(e.target.value==='beta'?'beta':'stable')}>
          <option value="stable">{english?'Stable':'Stabiel'}</option><option value="beta">{english?'Beta':'Bèta'}</option>
        </select></label></article>
      <article><CalendarDays /><span><small>{english ? 'Last checked' : 'Laatst gecontroleerd'}</small><b>{!stale&&update.checkedAt ? versionDate(update.checkedAt, language) : (english ? 'Not yet' : 'Nog niet')}</b></span></article>
      <article><FileKey2 /><span><small>SHA-256</small><b>{!stale&&(zipMode ? zip?.sha256 : update.sha256) ? (english ? 'Published and verified on download' : 'Gepubliceerd en gecontroleerd bij download') : (english ? 'Available with a release' : 'Beschikbaar bij een release')}</b></span></article>
      <article><ShieldCheck /><span><small>{english ? 'Recovery' : 'Herstel'}</small><b>{zipMode ? (english ? 'Keep your current folder' : 'Bewaar je huidige map') : automaticRecovery ? (english ? 'Automatic restore point' : 'Automatisch herstelpunt') : (english ? 'Disabled' : 'Uitgeschakeld')}</b></span></article>
    </section>

    {canDownload ? <section className="panel updateAvailablePanel"><div><span className="eyebrow">{english ? 'READY TO DOWNLOAD' : 'KLAAR OM TE DOWNLOADEN'}</span><h3>LocalDeck {update.latestVersion}</h3><p>{zipMode ? folderNote : notes}</p></div><button className="primary" onClick={() => void action(() => window.localdeck.downloadUpdate())}><Download />{automaticRecovery ? (english ? 'Create restore point & download' : 'Herstelpunt maken & downloaden') : downloadLabel}</button></section> : null}

    {installed&&<InstalledNotes release={installed} english={english}/>}
    <OfflineOverview state={state} action={action}/>
    {!stale&&!ahead&&(!installed||available||updateComponents.length>0)&&<section className="updateComposition" aria-label={english ? 'Release composition' : 'Samenstelling van de release'}>
      <div className="updateCompositionIntro"><span><Layers3 /></span><div><small>{english ? 'SMART UPDATE INSIGHT' : 'SLIM UPDATE-INZICHT'}</small><h3>{english ? 'Know exactly what changes' : 'Zie precies wat er verandert'}</h3><p>{english ? 'LocalDeck separates the desktop app from the bundled server runtime, so every release is transparent before you install it.' : 'LocalDeck maakt onderscheid tussen de desktop-app en de ingebouwde serverruntime, zodat elke release vóór installatie helder is.'}</p></div></div>
      <div className="updateCompositionFacts">
        <article><PackageCheck /><span><small>{zipMode ? 'ZIP' : 'EXE'}</small><b>{formatBytes(zipMode && available ? zip?.packageBytes : update.packageBytes, language)}</b></span></article>
        <article><ShieldCheck /><span><small>{english ? 'Server runtime' : 'Serverruntime'}</small><b>{update.runtimeChanged === undefined ? (english ? 'Checked on release' : 'Controle bij publicatie') : update.runtimeChanged ? (english ? 'Updated' : 'Bijgewerkt') : (english ? 'Unchanged and verified' : 'Ongewijzigd en gecontroleerd')}</b></span></article>
        <article><Layers3 /><span><small>{english ? 'Strategy' : 'Strategie'}</small><b>{update.updateStrategy === 'application-only' ? (english ? 'App only' : 'Alleen app') : update.updateStrategy === 'component-aware' ? (english ? 'Component aware' : 'Componentbewust') : (english ? 'Complete package' : 'Compleet pakket')}</b></span></article>
      </div>
      {updateComponents.length ? <div className="updateComponentList">{updateComponents.map(component => <article key={component.id}><span className={component.status}>{component.status === 'added' ? '+' : component.status === 'unchanged' ? '✓' : '↑'}</span><div><b>{component.name}</b><small>{component.currentVersion && component.currentVersion !== component.targetVersion ? `${component.currentVersion} → ` : ''}{component.targetVersion}</small></div></article>)}</div> : null}
    </section>}

    <div className="updateSectionHeading"><div><span className="eyebrow">{english ? 'VERSION HISTORY' : 'VERSIEGESCHIEDENIS'}</span><h3>{english ? 'What changed in LocalDeck' : 'Wat is er gewijzigd in LocalDeck'}</h3></div><label className="updateAutoToggle"><input type="checkbox" checked={state.settings.autoUpdateCheck} onChange={event => void action(() => window.localdeck.updateSettings({autoUpdateCheck: event.target.checked}))} /><span />{english ? 'Check automatically' : 'Automatisch controleren'}</label></div>

    <section className="updateTimeline">
      {history.map(release => {
        const releaseTitle = english ? release.titleEn || release.title : release.title;
        const releaseNotes = english ? release.notesEn || release.notes : release.notes;
        const changes = english ? release.changesEn || release.changes : release.changes;
        const isCurrent = release.version === update.currentVersion;
        const isAvailable = available && release.version === update.latestVersion;
        return <article className={`updateReleaseCard ${isAvailable ? 'highlight' : ''}`} key={`${release.channel}-${release.version}`}>
          <div className="updateReleaseRail"><span /><i /></div>
          <div className="updateReleaseContent">
            <header><div><span className="updateReleaseVersion">v{release.version}</span>{isCurrent ? <em>{english ? 'INSTALLED' : 'GEÏNSTALLEERD'}</em> : null}{isAvailable ? <em className="available">{english ? 'AVAILABLE' : 'BESCHIKBAAR'}</em> : null}<em className="channel">{release.channel === 'beta' ? (english ? 'BETA' : 'BÈTA') : (english ? 'STABLE' : 'STABIEL')}</em></div><time>{versionDate(release.publishedAt, language)}</time></header>
            <h3>{releaseTitle}</h3><p>{releaseNotes}</p>
            {changes.length ? <ul>{changes.map((change, index) => <li key={index}><CheckCircle2 />{change}</li>)}</ul> : null}
          </div>
        </article>;
      })}
      {!history.length ? <section className="panel emptyState"><History /><h3>{english ? 'No version history loaded' : 'Nog geen versiegeschiedenis geladen'}</h3><p>{english ? 'Check the update feed to load published releases.' : 'Controleer de updatefeed om gepubliceerde versies te laden.'}</p></section> : null}
    </section>

    <section className="updateFooterActions">
      {!zipMode&&!stale ? <button className="ghost" disabled={!update.rollbackUrl} onClick={() => void action(() => window.localdeck.rollbackUpdate())}><RotateCcw />{english ? `Download previous version${update.rollbackVersion ? ` ${update.rollbackVersion}` : ''}` : `Vorige versie${update.rollbackVersion ? ` ${update.rollbackVersion}` : ''} downloaden`}</button> : null}
      <button className="ghost" onClick={() => void action(() => window.localdeck.openUpdatesWebsite())}><ExternalLink />{useGitHub ? releaseLabel : english ? 'Complete online changelog' : 'Volledig online wijzigingsoverzicht'}</button>
    </section>
  </div>;
}
