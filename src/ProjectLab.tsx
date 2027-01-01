import {useEffect, useRef, useState} from 'react';
import {domainInUse} from './projectDomains';
import {Archive, ArrowRight, Check, ChevronRight, Clock3, Copy, ExternalLink, FileClock, FileCode2, FolderOpen, Gauge, Globe2, Info, LoaderCircle, RefreshCw, ShieldCheck} from 'lucide-react';
import './project-lab.css';

type Props={state:AppState;projectId:string;tool:'time'|'wordpress'|'php'};
type Difference={file:string; kind:'new'|'removed'|'changed'; hash?:string; oldHash?:string};
type Preview={digest:string;changes:Difference[];same:number;wp:boolean;database:boolean;tables?:{saved:number;current?:number;added?:string[];missing?:string[]}};
type Result={folder:string;database?:string;tables?:number;id?:string;url?:string};
type Version={version:string;installed:boolean;errors:number;warnings:number;checked:number;issues:{file:string;line:number;message:string;warning:boolean}[]};
type Matrix={total:number;offset:number;next:number|null;versions:Version[]};
type Extension={name:string;slug:string;version:string;active?:boolean};
type WP={installed:boolean;version:string;debug:boolean|null;configured:boolean;database:string|null;matchesDatabase:boolean;plugins:Extension[];themes:Extension[];
  maintenance:{status:'off'|'active'|'expired'|'external';until:number|null};
  urls:{key:string;current:string;proposed:string;changed:boolean}[];overrides:boolean};

export function ProjectLab(props:Props){
  return <Session key={props.projectId+':'+props.tool} {...props}/>;
}

function Session({state,projectId,tool}:Props){
  const [busy,setBusy]=useState(''), [error,setError]=useState(''), [note,setNote]=useState('');
  const [report,setReport]=useState<Matrix>(), [wp,setWp]=useState<WP>(), [snapId,setSnapId]=useState('');
  const [preview,setPreview]=useState<Preview>(), [result,setResult]=useState<Result>(), [filter,setFilter]=useState('');
  const [confirm,setConfirm]=useState<{title:string;description:string;run:()=>Promise<void>}>(), [newName,setNewName]=useState('');
  const [cap,setCap]=useState(40);
  const mounted=useRef(true);
  const project=state.projects.find(p=>p.id===projectId),en=state.settings.language==='en';
  const t=(nl:string,english:string)=>en?english:nl;
  const call=(action:string,data:Record<string,unknown>={})=>window.localdeck.studio('projects',{action,projectId,...data});
  const snapshots=state.snapshots.filter(s=>s.projectId===projectId);
  const selected=snapshots.find(s=>s.id===snapId);
  async function run(label:string,fn:()=>Promise<void>){
    if(busy)return;
    setBusy(label);setError('');setNote('');setConfirm(undefined);
    try{await fn()}catch(err){setError((err instanceof Error?err.message:String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/,''))}
    finally{setBusy('')}
  }
  useEffect(()=>{
    mounted.current=true;
    if(tool==='wordpress'&&projectId)void run(t('WordPress lezen','Reading WordPress'),async()=>setWp(await call('wp-info')));
    if(tool==='time'&&projectId)void window.localdeck.refreshSnapshots().catch(()=>{});
    return ()=>{mounted.current=false};
  },[tool,projectId]);
  async function snapshot(description:string){
    const before=(await window.localdeck.getState()).snapshots;
    const after=await window.localdeck.createSnapshot(projectId,description);
    const snap=after.snapshots.find(s=>s.projectId===projectId&&!before.some(b=>s.id===b.id));
    if(!snap)throw new Error(t('Herstelpunt niet opgeslagen.','Snapshot was not saved.'));
    return snap.id;
  }
  async function inspect(id:string){
    setSnapId(id);setPreview(undefined);setResult(undefined);setFilter('');setCap(40);
    setPreview(await call('inspect',{snapshotId:id}));
  }
  async function scan(){
    setReport(undefined);
    let offset:number|null=0,combined:Matrix|undefined;
    while(offset!==null&&mounted.current){
      const page:Matrix=await call('scan',{offset});
      if(!combined)combined=page;
      else {
        if(combined.total!==page.total)throw new Error(t('Bestandslijst gewijzigd. Start de test opnieuw.','Files changed. Restart the test.'));
        combined={...page,versions:page.versions.map(v=>{
          const prev=combined!.versions.find(x=>x.version===v.version)!;
          return {...v,checked:v.checked+prev.checked,errors:v.errors+prev.errors,warnings:v.warnings+prev.warnings,issues:[...prev.issues,...v.issues].slice(0,80)};
        })};
      }
      setReport(combined);offset=page.next;
      if(offset!==null)setBusy(t('PHP controleren','Checking PHP')+' · '+offset+' / '+page.total);
    }
  }
  function ask(title:string,description:string,run:()=>Promise<void>){setNote('');setError('');setConfirm({title,description,run})}
  const filtered=preview?.changes.filter(row=>row.file.toLowerCase().includes(filter.toLowerCase()))||[];
  const lock=!!busy||!!confirm;
  const slug=newName.trim().toLowerCase().replace(/\.(?:local|localhost|test)$/,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,50).replace(/-$/,'');
  const newDomain=slug+'.'+state.settings.localDomainSuffix;
  const taken=domainInUse(state.projects,newDomain);
  const startWordPress=()=>{
    if(!slug||taken)return;
    ask(t('WordPress downloaden','Download WordPress'),t('Download de laatste WordPress-kern vanaf wordpress.org naar een nieuwe projectmap. Rond de database- en accountconfiguratie af in de lokale WordPress-installatiewizard.','Download the WordPress core from wordpress.org into a new project folder. Finish the database and account setup in the local WordPress installer.'),async()=>{
      await window.localdeck.scaffoldProject({name:slug,template:'wordpress',parentDir:state.settings.projectsDirectory,domain:newDomain,phpVersion:state.settings.defaultPhpVersion});
      setNote(t('Project toegevoegd. Kies het nieuwe project om de WordPress-installatie af te ronden.','Project added. Select the new project to finish the WordPress installation.'));setNewName('');
    });
  };
  if(!project&&tool!=='wordpress')return <p className="lab130-note">{t('Kies eerst een bestaand project.','Select an existing project first.')}</p>;
  const wpOpen=(page:string)=>void run(t('WordPress openen','Opening WordPress'),async()=>{await call('wp-open',{page})});
  const maintenance=wp?.maintenance;
  const maintenanceOn=maintenance?.status==='active'&&Number(maintenance.until)>Date.now();
  const wordpressNew=<div className="lab130-row">
    <input aria-label={t('Projectnaam','Project name')} value={newName} maxLength={50} placeholder={t('Nieuwe WordPress-site','New WordPress site')} onChange={e=>setNewName(e.target.value)}/>
    {slug&&<small>{taken?'Dit domein is al in gebruik.':<span translate="no">{newDomain}</span>}</small>}
    <button className="ghost" onClick={startWordPress} disabled={lock||!slug||taken}><Globe2/>{t('Nieuw project','New project')}</button>
  </div>;
  return <section className="lab130">
    <div className="lab130-head"><div className="lab130-mark">{tool==='time'?<Clock3/>:tool==='php'?<FileCode2/>:<Globe2/>}</div>
      <div><h3>{tool==='time'?'Time Machine':tool==='php'?t('PHP-compatibiliteit','PHP compatibility'):'WordPress Manager'}</h3>
      <small>{project?.name||'WordPress'}{project?' · '+(project.siteUrl ?? project.domain):''}</small></div>
      {tool==='time'?<button className="primary" disabled={lock} onClick={()=>void run(t('Herstelpunt maken','Creating snapshot'),async()=>{await inspect(await snapshot('Time Machine'))})}><Archive/>{t('Herstelpunt maken','Create snapshot')}</button>:
      tool==='php'?<button className="primary" disabled={lock} onClick={()=>void run(t('PHP controleren','Checking PHP'),scan)}><Gauge/>{t('Alle versies testen','Test all versions')}</button>:
      project?<button className="ghost" disabled={lock} onClick={()=>void run(t('Vernieuwen','Refreshing'),async()=>setWp(await call('wp-info')))}><RefreshCw/>{t('Vernieuwen','Refresh')}</button>:null}
    </div>
    {busy&&<div className="lab130-note" role="status"><LoaderCircle className="lab130-spin"/>{busy}…</div>}
    {error&&<div className="lab130-note bad" role="alert">{error}</div>}
    {note&&<div className="lab130-note good" role="status"><Check/>{note}</div>}
    {confirm&&<div className="lab130-confirm" role="alertdialog" aria-label={confirm.title}><strong>{confirm.title}</strong><p>{confirm.description}</p><div className="lab130-row">
      <button className="ghost" onClick={()=>setConfirm(undefined)}>{t('Annuleren','Cancel')}</button><button className="primary" onClick={()=>void run(confirm.title,confirm.run)}>{t('Bevestigen','Confirm')}<ArrowRight/></button></div></div>}
    {tool==='php'&&<>
      <p>{t('Controleer de PHP-syntaxis met de geïnstalleerde versies, zonder de website uit te voeren of je actieve PHP-versie te veranderen. Vendor, cache en node_modules tellen niet mee. Dit is geen functionele browsertest.','Check syntax with the installed PHP versions without executing the site or switching the active PHP runtime. Vendor, cache and node_modules are excluded. This is not a functional browser test.')}</p>
      {report?.total===0&&<div className="lab130-note"><Info/>{t('Geen PHP-bestanden gevonden.','No PHP files found.')}</div>}
      <div className="lab130-grid">{state.phpVersions.map(info=>{
        const row=report?.versions.find(v=>v.version===info.version), installed=row?.installed??info.installed;
        return <article key={info.version} className={'lab130-tile '+(!installed||!row?.checked?'':row.errors?'bad':row.warnings?'warn':'good')}>
          <strong>PHP {info.version}</strong><small>{info.version===project?.phpVersion?t('Projectversie','Project version'):!installed?t('Niet geïnstalleerd','Not installed'):t('Beschikbaar','Available')}</small>
          <b>{!installed?'—':!row?.checked?t('Niet getest','Not tested'):row.errors?row.errors+t(' fouten',' errors'):row.warnings?row.warnings+t(' meldingen',' warnings'):t('Syntax in orde','Syntax OK')}</b>
          {!!row?.checked&&<small>{row.checked}/{report?.total} {t('bestanden','files')}</small>}</article>;
      })}</div>
      {report?.versions.filter(v=>v.issues.length).map(v=><details open key={v.version}><summary>PHP {v.version} · {v.errors} {t('fouten','errors')} · {v.warnings} {t('meldingen','warnings')}</summary>
        {v.issues.map((issue,i)=><div className="lab130-line" key={i}><code>{issue.file}:{issue.line}</code><span>{issue.message}</span></div>)}
        {v.errors+v.warnings>v.issues.length&&<p>{t('De eerste 80 meldingen worden getoond.','Showing the first 80 issues.')}</p>}</details>)}
    </>}
    {tool==='time'&&<>
      <p>{t('Kies een herstelpunt. LocalDeck controleert het archief en vergelijkt je bestanden. De originele website en de gedeelde mailbox blijven ongemoeid bij het maken van een kopie.','Choose a snapshot. LocalDeck checks the archive and compares files. Making a copy leaves your original site and the shared mailbox untouched.')}</p>
      {!snapshots.length?<div className="lab130-note"><FileClock/>{t('Nog geen herstelpunten voor dit project.','No snapshots for this project yet.')}</div>:
        <div className="lab130-list">{snapshots.map(s=><button type="button" className={s.id===snapId?'picked':''} key={s.id} disabled={lock} onClick={()=>void run(t('Archief controleren','Checking archive'),()=>inspect(s.id))}><Clock3/><span>{s.description||s.projectName}<small>{new Date(s.createdAt).toLocaleString(en?'en-GB':'nl-NL')} · {s.size}{s.includesDatabase?' · MySQL':''}</small></span><ChevronRight/></button>)}</div>}
      {selected&&preview&&<>
        {preview.tables&&<details><summary>MySQL · {preview.tables.saved} {t('tabellen in herstelpunt','tables in snapshot')}{preview.tables.current!==undefined?' · '+preview.tables.current+' '+t('nu','now'):''}</summary>
          {preview.tables.current===undefined?<p>{t('Start MySQL en koppel de juiste lokale projectdatabase om tabelnamen te vergelijken.','Start MySQL and link the matching local project database to compare table names.')}</p>:
          <><p>{t('Alleen tabelnamen worden vergeleken, geen rijen of kolommen.','Only table names are compared, not rows or columns.')}</p>
            <div className="lab130-line"><span>{t('Sindsdien toegevoegd','Added since')}</span><code>{preview.tables.added?.join(', ')||'—'}</code></div>
            <div className="lab130-line"><span>{t('Nu ontbrekend','Missing now')}</span><code>{preview.tables.missing?.join(', ')||'—'}</code></div></>}
        </details>}
        <div className="lab130-row"><ShieldCheck/><strong>{preview.same} {t('gelijk','unchanged')} · {preview.changes.length} {t('verschillen','differences')}</strong>
          <button className="ghost" disabled={lock} onClick={()=>ask(t('Testkopie maken','Create a test copy'),preview.wp?t('Maak een afzonderlijke WordPress-site en MySQL-database met nieuwe inloggegevens. WordPress-mail en cron staan uit; externe plugins kunnen eigen verbindingen gebruiken. Open alleen vertrouwde kopieën.','Create a separate WordPress site and MySQL database with new credentials. WordPress mail and cron are disabled; plugins can make their own connections. Only open trusted copies.'):t('Maak een aparte herstelmap en, indien aanwezig, een eigen MySQL-database. De kopie wordt niet uitgevoerd of automatisch gekoppeld; controleer eerst eventuele vaste databasegegevens in je code.','Create a separate recovery folder and a new MySQL database when present. The copy is not run or connected automatically; check your code for hard-coded credentials first.'),async()=>setResult(await call('copy',{snapshotId:snapId,digest:preview.digest,confirm:true})))}><Copy/>{t('Testkopie maken','Create test copy')}</button></div>
        {result&&<div className="lab130-confirm"><strong>{t('Kopie gereed','Copy ready')}</strong><p>{result.folder}</p>{result.database&&<small>MySQL · {result.database} · {result.tables} {t('tabellen','tables')}</small>}
          {result.id&&<div className="lab130-row"><button className="ghost" disabled={lock} onClick={()=>void run(t('Kopie openen','Opening copy'),async()=>window.localdeck.openProject(result.id!,'site'))}><ExternalLink/>{t('Open testsite','Open test site')}</button></div>}</div>}
        {preview.changes.length>0&&<input placeholder={t('Verschillen filteren','Filter differences')} aria-label={t('Bestanden filteren','Filter files')} value={filter} onChange={e=>setFilter(e.target.value)}/>}
        {filtered.slice(0,cap).map(row=><div className="lab130-line" key={row.file}><span>{row.kind==='changed'?t('Gewijzigd','Changed'):row.kind==='removed'?t('Verwijderd','Removed'):t('Nieuw','New')}</span><code>{row.file}</code>
          {row.kind!=='new'&&<button className="ghost" disabled={lock} onClick={()=>ask(t('Eén bestand terugzetten','Restore one file'),row.file+' — '+t('De huidige versie wordt eerst apart bewaard. Alleen dit bestand wordt teruggezet.','The current version is backed up first. Only this file will be restored.'),async()=>{
            const saved=await call('restore-file',{...row,digest:preview.digest,snapshotId:snapId,confirm:true});
            await inspect(snapId);setNote(t('Hersteld. Herstelgegevens: ','Restored. Recovery data: ')+saved.recovery);
          })}>{t('Terugzetten','Restore')}</button>}</div>)}
        {filtered.length>cap&&<button className="ghost" onClick={()=>setCap(n=>n+80)}>{t('Meer resultaten','More results')}</button>}
      </>}
    </>}
    {tool==='wordpress'&&<>
      {!wp?.installed?<>{!busy&&<p>{t('Geen WordPress-kern in deze projectmap. Selecteer een WordPress-project of maak een nieuwe site.','No WordPress core found in this project folder. Select a WordPress project or create a new site.')}</p>}{wordpressNew}</>:<>
        <div className="lab130-grid">{[['WordPress',wp.version],['Plugins',wp.plugins.length],[t('Thema’s','Themes'),wp.themes.length],['WP_DEBUG',wp.debug===null?'—':wp.debug?'On':'Off']].map(([label,count])=><article className="lab130-tile" key={label}><small>{label}</small><strong>{count}</strong></article>)}</div>
        <div className="lab130-row">
          <button className="primary" disabled={lock} onClick={()=>wpOpen(wp.configured?'admin':'install')}><ExternalLink/>{wp.configured?t('WP Admin · inloggen','WP Admin · sign in'):t('Installatie afronden','Complete installation')}</button>
          {wp.configured&&<><button className="ghost" disabled={lock} onClick={()=>wpOpen('profile')}>{t('Wachtwoord wijzigen','Change password')}</button>
          <button className="ghost" disabled={lock} onClick={()=>wpOpen('reset')}>{t('Herstellink aanvragen','Request reset link')}</button>
          <button className="ghost" disabled={lock||wp.debug===null} onClick={()=>ask(t('Debugmodus wijzigen','Change debug mode'),t('Er wordt eerst een herstelpunt gemaakt. Alleen WP_DEBUG wordt gewijzigd in wp-config.php.','A snapshot is created before changing only WP_DEBUG in wp-config.php.'),async()=>{
            const id=await snapshot('WordPress · WP_DEBUG'); setWp(await call('wp-change',{debug:!wp.debug,confirm:true,snapshotId:id}));
          })}>{wp.debug?t('Debug uit','Disable debug'):t('Debug aan','Enable debug')}</button></>}
        </div>
        {wp.configured&&<>
          {maintenance&&<div className="lab130-row">
            {maintenance.status==='external'?<p>{t('Er is een extern onderhoudsbestand. LocalDeck laat dit intact.','External maintenance file detected. LocalDeck will leave it untouched.')}</p>:<>
             <button className="ghost" disabled={lock} onClick={()=>{
               const enable=maintenance.status==='off';
               ask(enable?t('Onderhoud inschakelen','Enable maintenance'):t('Onderhoudsbestand verwijderen','Remove maintenance file'),
                enable?t('Bezoekers en beheerders zien tijdelijk de WordPress-onderhoudspagina. Na tien minuten verloopt de blokkade automatisch.','Visitors and administrators will see the WordPress maintenance screen. The lock expires automatically after ten minutes.'):
                 t('Alleen het eigen .maintenance-bestand van LocalDeck wordt verwijderd.','Only the .maintenance file created by LocalDeck will be removed.'),
                async()=>setWp(await call('wp-maintenance',{enable,until:maintenance.until,confirm:true})));
             }}><Clock3/>{maintenance.status==='off'?t('Onderhoud · 10 min','Maintenance · 10 min'):maintenanceOn?t('Onderhoud uit','End maintenance'):t('Onderhoudsbestand opruimen','Clean up maintenance file')}</button>
             {maintenance.until&&<small>{maintenanceOn?t('Onderhoud tot ','Maintenance until ')+new Date(maintenance.until).toLocaleTimeString():t('Onderhoud verlopen','Maintenance expired')}</small>}
            </>}
          </div>}
          <details><summary>{t('URL-migratie · alleen voorbeeld','URL migration · preview only')} · {wp.urls.filter(u=>u.changed).length} {t('verschillen','differences')}</summary>
            <p>{t('Vergelijkt home en siteurl met je lokale domein. Paden blijven behouden. De database wordt niet gewijzigd.','Compare home and siteurl to your local domain. Paths are preserved. No changes are made to the database.')}</p>
            {wp.overrides&&<p>{t('Let op: wp-config.php bevat een URL- of multisite-instelling die deze waarden kan overschrijven.','Note: wp-config.php contains a URL or multisite setting that may override these values.')}</p>}
            {!wp.urls.length&&<p>{t('Geen URL’s beschikbaar. Controleer of WordPress is geïnstalleerd en de gekoppelde MySQL-database draait.','No URLs available. Check that WordPress is installed and the linked MySQL database is running.')}</p>}
            {wp.urls.map(u=><div key={u.key} className="lab130-line"><strong>{u.key}</strong><small>{u.current}</small>{u.changed?<small>→ {u.proposed}</small>:<small>✓ {t('Gelijk','Match')}</small>}</div>)}
          </details>
          <p>{t('WP Admin gebruikt je bestaande browsersessie. Ben je uitgelogd, dan vraagt WordPress om je gegevens. LocalDeck slaat geen WordPress-wachtwoord op. Herstelmail vind je bij lokale mailopvang in Mailbeheer.','WP Admin reuses your browser session. When signed out, WordPress asks you to sign in. LocalDeck never stores a WordPress password. For local mail capture, see Mail Management for the reset link.')}</p>
          {!wp.matchesDatabase&&<div className="lab130-note"><Info/>{wp.database&&!project?.profile?.databaseName?<button className="ghost" disabled={lock} onClick={()=>ask(t('Lokale database koppelen','Link local database'),wp.database+' — '+t('Deze database wordt gekoppeld aan herstelpunten én projectverwijdering. Bevestig alleen als de database bij dit project hoort.','This database will be linked to snapshots and project removal. Only confirm if it belongs to this project.'),async()=>setWp(await call('wp-link',{confirm:true})))}>{t('Koppel database','Link database')} · {wp.database}</button>:t('Geen overeenkomstige lokale database. Controleer DB_HOST, de MySQL-poort en je projectprofiel.','No matching local database. Check DB_HOST, MySQL port and project profile.')}</div>}
          <div className="lab130-row">
            <button className="ghost" disabled={lock||!wp.matchesDatabase} onClick={()=>ask(t('Testkopie maken','Create test copy'),t('Maak een herstelpunt, een nieuwe lokale database en een nieuwe testsite. WordPress-mail en cron staan uit; open alleen vertrouwde kopieën.','Create a snapshot, new database and new test site. WordPress mail and cron are disabled; only open trusted copies.'),async()=>{
              const id=await snapshot('WordPress · test');const check=await call('inspect',{snapshotId:id});setResult(await call('copy',{snapshotId:id,digest:check.digest,confirm:true}));
            })}><Copy/>{t('Testkopie maken','Create test copy')}</button>
            <button className="ghost" disabled={lock||!wp.matchesDatabase||maintenanceOn} onClick={()=>ask(t('Updates voorbereiden','Prepare updates'),t('Maak en controleer eerst een herstelpunt met database. Kies daarna in WordPress welke updates je wilt installeren.','Create and verify a snapshot including the database. Then choose which updates to install in WordPress.'),async()=>{
              const snapshotId=await snapshot('WordPress · updates');await call('wp-open',{page:'updates',snapshotId});
            })}><Archive/>{t('Back-up + Updates','Backup + Updates')}</button>
          </div>
          {result?.id&&<div className="lab130-note good"><Check/>{result.database} · {result.tables} {t('tabellen','tables')}<button className="ghost" disabled={lock} onClick={()=>void run('WordPress',()=>window.localdeck.openProject(result.id!,'site'))}><FolderOpen/>{t('Open testsite','Open test site')}</button></div>}
        </>}
        {(['plugins','themes'] as const).map(kind=><details key={kind}><summary>{kind==='plugins'?'Plugins':t('Thema’s','Themes')} · {wp[kind].length}</summary>
          {wp[kind].map(item=><div key={item.slug} className="lab130-line"><strong>{item.name}</strong><small>{item.version}{item.active!==undefined?' · '+(item.active?t('Actief','Active'):t('Inactief','Inactive')):''}</small>
            <button className="ghost" disabled={lock||!wp.configured} onClick={()=>ask(item.name,wp.matchesDatabase?t('Maak eerst een herstelpunt. In WP Admin kun je daarna dit onderdeel activeren, uitschakelen of bijwerken.','Create a snapshot first. Then activate, deactivate or update this item in WP Admin.'):t('Geen database gekoppeld. Open dit onderdeel zonder automatisch herstelpunt in WP Admin?','No linked database. Open this item in WP Admin without an automatic snapshot?'),async()=>{
              if(wp.matchesDatabase)await snapshot('WordPress · '+kind);
              await call('wp-open',{page:kind,slug:item.slug});
            })}>{item.active===false?t('Activeren in WP','Activate in WP'):t('Beheer in WP','Manage in WP')}<ExternalLink/></button></div>)}
          <button className="ghost" disabled={lock||!wp.configured} onClick={()=>wpOpen(kind)}>{t('Beheren in WordPress','Manage in WordPress')}<ExternalLink/></button></details>)}
        {wordpressNew}
      </>}
    </>}
  </section>;
}
