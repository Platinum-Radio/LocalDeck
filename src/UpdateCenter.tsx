import {AlertCircle, CheckCircle2, ExternalLink, FileKey2, RefreshCw, ShieldCheck, Sparkles} from 'lucide-react';
import type {StateAction} from './ControlCenter';
import {useState} from 'react';
import './updates20.css';

const versionDate = (value: string | undefined, language: AppSettings['language']) => {
  if (!value) return language === 'en' ? 'Date unavailable' : 'Datum onbekend';
  try {return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'nl-NL', {day: 'numeric', month: 'long', year: 'numeric'}).format(new Date(value));}
  catch {return value;}
};

type UpdateProps={state:AppState;action:StateAction};

export function OfflineOverview({state,action}:UpdateProps){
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
  const {update, settings} = state;
  const t = (nl:string, en:string) => settings.language === 'en' ? en : nl;
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const checking = pending || update.status === 'checking';
  const status = checking ? 'checking' : failed ? 'error' : update.status;
  const available = status === 'available' && !!update.latestVersion;
  const checkedAt = update.checkedAt ? new Date(update.checkedAt) : null;
  const Icon = available ? Sparkles : status === 'current' ? CheckCircle2 : status === 'error' ? AlertCircle : RefreshCw;
  const title = checking ? t('Zoeken naar updates…', 'Checking for updates…')
    : available ? t('LocalDeck ' + update.latestVersion + ' is beschikbaar', 'LocalDeck ' + update.latestVersion + ' is available')
    : status === 'current' ? t('Je bent up-to-date', 'You’re up to date')
    : status === 'error' ? t('Controle mislukt', 'Check failed')
    : t('Is er een nieuwe versie?', 'Is there a new version?');
  const message = checking ? t('De versie op LocalDeck.nl wordt opgehaald.', 'Getting the latest version from LocalDeck.nl.')
    : available ? t('Kies de EXE of ZIP op de downloadpagina. Je installeert de update zelf.', 'Choose the EXE or ZIP on the downloads page and install it yourself.')
    : status === 'error' ? t('Controleer je internetverbinding en probeer het opnieuw.', 'Check your internet connection and try again.')
    : status === 'current' ? t('Er is geen nieuwere versie beschikbaar.', 'No newer version is available.')
    : t('LocalDeck controleert alleen op jouw verzoek en downloadt niets automatisch.', 'LocalDeck only checks when you ask and never downloads updates automatically.');

  async function check() {
    if (checking) return;
    setPending(true);
    setFailed(false);
    try {
      const completed = await action(() => window.localdeck.checkUpdates(true));
      setFailed(!completed);
    } finally {
      setPending(false);
    }
  }

  return <section className="versionCheck" data-status={status} aria-labelledby="check-title">
    <div className="versionCheckIcon" aria-hidden="true"><Icon className={checking ? 'spin' : ''}/></div>
    <div className="versionCheckContent">
      <span className="versionCheckInstalled">{t('Geïnstalleerd', 'Installed')} · LocalDeck {update.currentVersion}</span>
      <div role="status" aria-atomic="true">
        <h2 id="check-title">{title}</h2>
        <p>{message}</p>
      </div>
      <div className="versionCheckActions">
        <button type="button" className={available ? 'ghost' : 'primary'} disabled={checking} onClick={() => void check()}>
          <RefreshCw aria-hidden="true"/>{t('Check voor updates', 'Check for updates')}
        </button>
        {available && <button type="button" className="primary" onClick={() => void action(() => window.localdeck.openUpdatesWebsite())}>
          <ExternalLink aria-hidden="true"/>{t('Open downloadpagina', 'Open downloads page')}
        </button>}
      </div>
      {!checking && !failed && checkedAt && Number.isFinite(checkedAt.getTime()) &&
        <small>{t('Laatste controle', 'Last checked')}: <time dateTime={checkedAt.toISOString()}>{checkedAt.toLocaleString(settings.language === 'en' ? 'en-GB' : 'nl-NL', {dateStyle:'medium', timeStyle:'short'})}</time></small>}
    </div>
  </section>;
}
