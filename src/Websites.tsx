import {PhpSwitch} from './PhpSwitch';
import {CronShortcut} from './CronShortcut';
import {useRef, useState} from 'react';
import {Star,FolderArchive,ChevronDown,GripVertical,ChevronLeft,ChevronRight,Copy,Activity,ArrowUp,ArrowDown,Package,AlertTriangle, ArrowDownAZ, Code2, Database, ExternalLink, FolderOpen, Globe2, LoaderCircle, LockKeyhole, Plus, Search, Settings2, TextCursorInput, Trash2, X} from 'lucide-react';
import {RenameProject, renameLabels} from './RenameProject';
import {effectiveLanguage} from './i18n';
import type {StateAction} from './ControlCenter';
import type {DeckTool} from './DeckHome';
import './websites.css';
import {groupName} from './deckPreferences';
import {matchesSite,moveSite,orderedSites,useSiteLibrary} from './home240Library';
import {useSiteHealth} from './home240Health';

interface WebsitesProps {
  state: AppState;
  action: StateAction;
  create: () => void;
  showTool: (tool: DeckTool, projectId: string) => void;
  manage: (id: string) => void;
  remove: (project: Project) => void;
  missing?: ReadonlySet<string>;
}

function databaseName(site: Project) {
  return site.profile?.databaseName || site.profile?.env?.DB_DATABASE || '';
}

export function Websites({state, action, create, showTool, manage, remove, missing}: WebsitesProps) {
  const t = (nl: string, en: string) => state.settings.language === 'en' ? en : nl;
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('manual');
  const [opening, setOpening] = useState('');
  const [configuring,setConfiguring] = useState(false);
  const [renaming,setRenaming] = useState<Project>();
  const renameTrigger = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const locale = effectiveLanguage(state.settings.language);
  const labels = renameLabels(locale);
  async function enableHttps() {
    if(configuring)return;
    setConfiguring(true);
    try { await action(()=>window.localdeck.enableLocalHttps()); }
    finally { setConfiguring(false); }
  }
  const shelf=useSiteLibrary(state.projects);
  const {library,archive,favorite,pins,change,move,initialized}=shelf;
  const [scope,setScope]=useState('active'),[group,filterGroup]=useState('*');
  const [draft,setDraft]=useState<{id:string;name:string}>(),[editing,setEditing]=useState('');
  const [drag,grab]=useState(''),[target,over]=useState('');
  const [page,go]=useState(0);
  const privateMode=state.settings.privacyMode;
  const filter=privateMode?'':query.trim().toLowerCase();
  const total=state.projects.length;
  const ordered=orderedSites(state.projects,library.order);
  const currentGroup=(p:Project)=>library.assignment.get(p.id)||'';
  const pool=ordered.filter(p=>matchesSite(p,filter)&&(group==='*'||currentGroup(p)===group)&&
    (scope!=='problems'||!library.archived.has(p.id)));
  const health=useSiteHealth(state,pool,missing||new Set(),scope==='problems');
  const sites=pool.filter(p=>{
   if(scope==='archive')return library.archived.has(p.id);
   if(scope==='problems')return health.needsReview(p);
   if(scope==='star')return pins.includes(p.id)&&!library.archived.has(p.id);
   return scope==='all'||!library.archived.has(p.id);
  }).sort((a,b)=>{
    if(sort==='manual')return 0;
    const byName=a.name.localeCompare(b.name,state.settings.language,{numeric:true,sensitivity:'base'});
    if(sort==='recent')return (b.lastOpenedAt||'').localeCompare(a.lastOpenedAt||'')||byName;
    if(sort==='new')return b.createdAt.localeCompare(a.createdAt)||byName;
    return byName;
  });
  const grouping=library.groups.length>0&&group==='*'&&!privateMode&&!filter&&scope!=='problems';
  const [folded,fold]=useState(false);
  const ungrouped={id:'',name:t('Zonder groep','Ungrouped'),collapsed:grouping&&folded};
  const groupsForSelect=[ungrouped,...library.groups];
  const groups=grouping?[...library.groups,ungrouped]:[ungrouped];
  const bucket=new Map(groups.map(g=>[g.id,[] as Project[]]));
  for(const p of sites)bucket.get(grouping?currentGroup(p):'')?.push(p);
  const visible=groups.flatMap(g=>g.collapsed?[]:bucket.get(g.id)!);
  const size=20,pages=Math.ceil(visible.length/size),activePage=Math.min(page,Math.max(0,pages-1));
  const onPage=new Set(visible.slice(activePage*size,(activePage+1)*size).map(p=>p.id));
  const keys=ordered.map(p=>p.id);
  const clear=()=>{setQuery('');setScope('active');filterGroup('*');go(0)};
  const renameGroup=(id:string,name:string)=>{
    const groups=id?library.groups.map(g=>g.id===id?{...g,name}:g):
      [...library.groups,{name,id:crypto.randomUUID(),collapsed:false}];
    change({groups});setDraft(undefined);
    if(!id)clear();
  };
  const draftName=groupName(draft?.name);
  const validDraft=!!draftName&&!library.groups.some(g=>g.id!==draft?.id&&g.name.toLowerCase()===draftName.toLowerCase());
  function dissolve(id:string){
    const assignment=new Map([...library.assignment].filter(([,g])=>g!==id));
    change({groups:library.groups.filter(g=>g.id!==id),assignment});
    setDraft(undefined);if(group===id)filterGroup('*');
  }
  function reorder(from:string,to:string){
    const destination=state.projects.find(p=>p.id===to);
    if(!destination||from===to||!keys.includes(from))return;
    const assignment=new Map(library.assignment);
    if(grouping){
      const value=currentGroup(destination);
      if(value)assignment.set(from,value);else assignment.delete(from);
    }
    const displayed=new Set(sites.map(p=>p.id));
    const orderedIds=sort==='manual'?keys:[...displayed,...keys.filter(key=>!displayed.has(key))];
    change({order:moveSite(orderedIds,from,to),assignment});
    setSort('manual');
  }
  const endDrag=()=>{grab('');over('')};
  function dropZone(key:string,drop:()=>void){
    return {
     'data-over':!!drag&&target===key,
     onDragOver:(event:React.DragEvent)=>{if(drag){event.preventDefault();over(key)}},
     onDrop:(event:React.DragEvent)=>{if(drag){event.preventDefault();drop();endDrag()}}
    };
  }
  const projectLabel=(p:Project)=>privateMode?'••••':p.name;

  async function open(site: Project, kind: 'site' | 'folder') {
    if (opening) return;
    setOpening(site.id + ':' + kind);
    try {
      await action(async () => {
        const result: unknown = await window.localdeck.openProject(site.id, kind);
        if (kind === 'folder' && typeof result === 'string' && result) throw new Error(result);
        return window.localdeck.getState();
      }, kind === 'site' ? {pending: {title: t('Website starten', 'Starting website'), message: projectLabel(site), tone: 'info'}} : undefined);
    } finally {
      setOpening('');
    }
  }

  return <section className="ld13 ws-library" translate="no" aria-labelledby="ws-title">
    <div className="ws-toolbar">
      <h2 id="ws-title" ref={title} tabIndex={-1}>{t('Alle websites', 'All websites')} <span aria-live="polite">{sites.length!==total ? sites.length + ' / ' : ''}{total}</span></h2>
      <button className="ghost" onClick={()=>showTool('trash','')}><Trash2/>{t('Prullenbak','Trash')}</button>
      {total > 0 && <>
        {!privateMode&&<div className="ws-search">
          <Search aria-hidden="true"/>
          <input value={query} onChange={event=>{setQuery(event.target.value);go(0)}} onKeyDown={event => {if (event.key === 'Escape') setQuery('')}}
            aria-label={t('Websites doorzoeken', 'Search websites')} placeholder={t('Zoek naam, domein, database of PHP…', 'Search name, domain, database or PHP…')}/>
          {query && <button type="button" aria-label={t('Zoekveld wissen', 'Clear search')} onClick={() => setQuery('')}><X/></button>}
        </div>}
        <label className="ws-sort">
          <ArrowDownAZ aria-hidden="true"/>
          <select aria-label={t('Sorteren op', 'Sort by')} value={sort} onChange={event=>{
           const value=event.target.value;
           if(value==='reset'){change({order:[]});setSort('manual')}else setSort(value);
           go(0);
          }}>
            <option value="manual">{t('Eigen volgorde','Custom order')}</option>
            <option value="name">{t('Naam A–Z', 'Name A–Z')}</option>
            <option value="recent">{t('Laatst geopend', 'Recently opened')}</option>
            <option value="new">{t('Nieuwste eerst', 'Newest first')}</option>
            {library.order.length>0&&<option value="reset">{t('Eigen volgorde wissen','Reset custom order')}</option>}
          </select>
        </label>
      </>}
    </div>

    {total>0&&<div className="ws-shelf">
      <div className="ws-filters">
        <div className="ws-scope" role="group" aria-label={t('Websites weergeven','Show sites')}>
          {([
            ['active',t('Actief','Active')],['all',t('Alles','All')],['star',t('Favorieten','Favorites')],
            ['problems',t('Aandacht nodig','Needs review')],['archive',t('Archief','Archive')+' · '+library.archived.size]
          ] as const).map(([id,label])=><button type="button" aria-pressed={scope===id} key={id}
           onClick={()=>{setScope(id);go(0)}}>{label}</button>)}
        </div>
        {!privateMode&&library.groups.length>0&&<label className="ws-sort"><FolderOpen/>
          <select aria-label={t('Op groep filteren','Filter by group')} value={group} onChange={e=>{filterGroup(e.target.value);go(0)}}>
           <option value="*">{t('Alle groepen','All groups')}</option>
           {groupsForSelect.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>}
        {!privateMode&&library.groups.length<100&&<button className="ghost" disabled={!initialized} onClick={()=>setDraft({name:'',id:''})}>
          <Plus/>{t('Groep','Group')}
        </button>}
      </div>
      {draft&&!privateMode&&<form className="ws-edit-group" onSubmit={e=>{e.preventDefault();if(validDraft)renameGroup(draft.id,draftName)}}>
        <input autoFocus aria-label={t('Groepsnaam','Group name')} maxLength={48} value={draft.name}
         placeholder={t('Bijv. Klanten','e.g. Clients')} onKeyDown={e=>{if(e.key==='Escape')setDraft(undefined)}}
         onChange={e=>setDraft({...draft,name:e.target.value})}/>
        <button className="primary" type="submit" disabled={!validDraft||!initialized}>{draft.id?t('Opslaan','Save'):t('Groep maken','Create group')}</button>
        <button className="ghost" type="button" onClick={()=>setDraft(undefined)}>{t('Annuleren','Cancel')}</button>
        {draft.id&&<button className="ghost" type="button" onClick={()=>dissolve(draft.id)}>
          {t('Groep opheffen, websites behouden','Remove group, keep sites')}</button>}
        {draft.name&&!validDraft&&<small role="alert">{t('Kies een geldige, unieke naam.','Choose a valid, unique name.')}</small>}
      </form>}
      {scope==='archive'&&<p>{t('Archiveren verbergt een website op de werkruimte. Mappen, databases en adressen blijven intact.','Archiving only hides a site from the workspace. Its folder, databases and addresses stay intact.')}</p>}
      {shelf.failed&&<p role="alert">{t('Indeling kon niet worden opgeslagen.','Layout could not be saved.')}</p>}
      {scope==='problems'&&<p role="status">{!health.enabled?t('Live controle niet beschikbaar. Bekende problemen worden getoond.','Live checks unavailable. Showing known issues.'):
       health.outstanding>0?t('Controleren… ','Checking… ')+(pool.length-health.outstanding)+' / '+pool.length:
       t('Gecontroleerd: ','Checked: ')+pool.length}
       {health.enabled&&!health.outstanding&&<button type="button" className="ghost" onClick={health.refresh}><Activity/>{t('Opnieuw controleren','Recheck')}</button>}</p>}
    </div>}
    {state.installation.status==='installed' && !state.settings.simulationMode && <details className="ws-https">
      <summary>{t('Lokaal HTTPS · optioneel','Local HTTPS · optional')}</summary>
      <p>{t('HTTP werkt zonder certificaat. Voor lokaal HTTPS vraagt Windows mogelijk om een basiscertificaat van mkcert te vertrouwen. Dit is niet nodig voor updates.','HTTP works without a certificate. Local HTTPS may prompt Windows to trust a mkcert root certificate. Updates do not require it.')}</p>
      <button className="ghost" disabled={configuring||state.services.some(s=>s.pending)} onClick={enableHttps}>
        <LockKeyhole/>{configuring?t('Bezig…','Working…'):t('HTTPS instellen of vernieuwen','Set up or renew HTTPS')}
      </button>
    </details>}
    {!initialized?<div className="d13-blank"><LoaderCircle className="spin"/></div>:
     sites.length>0||grouping&&library.groups.length>0&&scope==='active'? <div className="ws-list">
      <div className="ws-head" aria-hidden="true">
        <span>Website</span><span>{t('Omgeving', 'Environment')}</span><span>Database</span><span>{t('Acties', 'Actions')}</span>
      </div>
      {groups.map(g=>{
        const entries=bucket.get(g.id)!;
        const rows=entries.filter(item=>onPage.has(item.id));
        if(!rows.length&&(!grouping||!g.collapsed&&entries.length>0||!entries.length&&!g.id&&!drag))return null;
        return <ul key={g.id} aria-label={grouping?g.name:undefined}>
         {grouping&&<li className="ws-group" {...dropZone('group:'+g.id,()=>{if(!g.id)fold(false);move(drag,g.id)})}>
          <button type="button" aria-expanded={!g.collapsed} onClick={()=>{
            if(g.id)change({groups:library.groups.map(item=>item.id===g.id?{...g,collapsed:!g.collapsed}:item)});
            else fold(!folded);
            go(0);
          }}>
           <ChevronDown/><FolderOpen/><strong>{g.name}</strong><span>{entries.length}</span>
          </button>
          {g.id&&<button type="button" title={t('Groep bewerken','Edit group')} onClick={()=>setDraft({name:g.name,id:g.id})}><Settings2/></button>}
         </li>}
        {rows.map(site=>{
          const name=projectLabel(site);
          const expanded=editing===site.id;
          const pos=entries.indexOf(site);
          const pin=pins.includes(site.id),archived=library.archived.has(site.id);

          const host = privateMode?'••••':site.siteUrl || site.domain;
          const secure = (site.siteUrl||site.domain).startsWith('https://');
          const absent = missing?.has(site.id);
          const database = databaseName(site);
          const dbLabel = privateMode?'••••':database || t('Niet gekoppeld', 'Not linked');
          const folderLabel = t('Map openen', 'Open folder') + ': ' + name;
          const label = (nl: string, en: string) => t(nl, en) + ': ' + name;
          return <li key={site.id} className="ws-row" data-missing={absent} {...dropZone(site.id,()=>reorder(drag,site.id))}>
            <div className="ws-identity">
              <span className="ws-grip" draggable title={t('Sleep om te ordenen of naar een groep te verplaatsen','Drag to reorder or move to a group')}
                onDragStart={e=>{grab(site.id);e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/localdeck-order','move')}} onDragEnd={endDrag}><GripVertical/></span>
              <button type="button" className="d13-pin" aria-pressed={pin} title={t('Favoriet','Favorite')} onClick={()=>favorite(site.id)}><Star fill={pin?'currentColor':'none'}/></button>
              <button type="button" className="ws-expand" aria-expanded={expanded} title={t('Projectdetails','Project details')} aria-label={label('Projectdetails','Project details')} onClick={()=>setEditing(expanded?'':site.id)}><ChevronDown/></button>
              <div>
                <h3 title={name}><button type="button" className="ws-name" aria-expanded={expanded} onClick={()=>setEditing(expanded?'':site.id)}>{name}</button></h3>
                <span title={host}>{archived?(t('Archief','Archive')+' · '):''}{health.needsReview(site)?'⚠ ':''}{host}</span>
              </div>
            </div>
            <div className="ws-environment">
              <PhpSwitch state={state} project={site} disabled={absent||!!opening||configuring}/>
              {absent ? <span className="ws-absent"><AlertTriangle/>{t('Map ontbreekt', 'Folder missing')}</span>
                : <span data-secure={secure}>{secure ? <LockKeyhole/> : <Globe2/>}{secure ? 'HTTPS' : 'HTTP'}</span>}
            </div>
            <span className="ws-database" data-linked={!!database} title={dbLabel}>
              {database && <Database aria-hidden="true"/>}<span>{dbLabel}</span>
            </span>
            {absent ? <div className="ws-actions">
              <button type="button" className="ghost ws-review" aria-label={label('Controleren', 'Review')} disabled={!!opening} onClick={() => remove(site)}>
                <AlertTriangle/>{t('Controleren', 'Review')}
              </button>
            </div> : <div className="ws-actions">
              <button type="button" className="primary" aria-label={label('Bewerken', 'Edit')} onClick={() => showTool('editor', site.id)}>
                <Code2/>{t('Bewerken', 'Edit')}
              </button>
              <button type="button" className="ghost" aria-label={label('Website openen', 'Open website')} disabled={!!opening}
                title={t('Start de benodigde services en open de website', 'Start the required services and open the website')} onClick={() => void open(site, 'site')}>
                {opening === site.id + ':site' ? <LoaderCircle className="spin"/> : <ExternalLink/>}{t('Openen', 'Open')}
              </button>
              <button type="button" className="ghost" aria-label={label('Beheren', 'Manage')} onClick={() => manage(site.id)}>
                <Settings2/>{t('Beheer', 'Manage')}
              </button>
              <button type="button" className="ghost" aria-label={labels.rename + ': ' + name}
                title={state.settings.privacyMode ? labels.privacy : labels.title}
                disabled={!!opening || configuring || state.settings.privacyMode || state.services.some(s=>s.pending)}
                onClick={event=>{renameTrigger.current=event.currentTarget;setRenaming(site)}}>
                <TextCursorInput aria-hidden="true"/>{labels.rename}
              </button>
              <button type="button" className="ghost ws-folder" aria-label={folderLabel} disabled={!!opening}
                title={state.settings.privacyMode ? folderLabel : folderLabel + '\n' + site.path} onClick={() => void open(site, 'folder')}>
                {opening === site.id + ':folder' ? <LoaderCircle className="spin"/> : <FolderOpen/>}
              </button>
              <button type="button" className="ws-remove" aria-label={label('Website verwijderen', 'Delete website')} disabled={!!opening}
                title={label('Website verwijderen', 'Delete website')} onClick={() => remove(site)}>
                <Trash2/>{t('Verwijderen', 'Delete')}
              </button>
            </div>}
          {expanded&&<div className="ws-detail" role="group" aria-label={t('Projectdetails','Project details')}>
            {!privateMode&&<span className="ws-path">{site.path}</span>}
            {!privateMode&&<label className="ws-sort"><FolderOpen/>
              <select aria-label={t('Verplaats naar groep','Move to group')} value={currentGroup(site)} onChange={event=>move(site.id,event.target.value)}>
                {groupsForSelect.map(option=><option key={option.id} value={option.id}>{option.name}</option>)}
              </select>
            </label>}
            <button type="button" className="ghost" title={t('Omhoog in eigen volgorde','Move up in custom order')} disabled={pos===0}
             onClick={()=>reorder(site.id,entries[pos-1].id)}><ArrowUp/></button>
            <button type="button" className="ghost" title={t('Omlaag in eigen volgorde','Move down in custom order')} disabled={pos===entries.length-1}
             onClick={()=>reorder(site.id,entries[pos+1].id)}><ArrowDown/></button>
            <button type="button" className="ghost" onClick={()=>archive(site.id)}><FolderArchive/>{archived?t('Uit archief halen','Unarchive'):t('Archiveren','Archive')}</button>
            {!absent&&<button type="button" className="ghost" onClick={()=>showTool('capsules',site.id)}><Package/>{t('Projectpaspoort','Project Passport')}</button>}
            {!absent&&<CronShortcut state={state} project={site}/>}
            {!absent&&<button type="button" className="ghost" onClick={()=>window.dispatchEvent(new CustomEvent('ld240:duplicate',{detail:site.id}))}><Copy/>{t('Dupliceren','Duplicate')}</button>}
            {!absent&&<button type="button" className="ghost" disabled={!health.enabled||health.checking.has(site.id)} onClick={()=>void health.check(site.id,true)}>
             <Activity/>{health.checking.has(site.id)?t('Controleren…','Checking…'):t('Controleren','Check')}</button>}
            {health.report(site.id)&&<span className="ws-path" data-issue={health.needsReview(site)}>{[
             health.needsReview(site)?t('Aandacht nodig','Needs review'):'OK',health.report(site.id)?.at,
             health.report(site.id)?.probe?.status?'HTTP '+health.report(site.id)?.probe?.status:'',
             health.report(site.id)?.probe?.backend===false?'Backend offline':'',
             health.report(site.id)?.probe?.criticalErrors?'Log: '+health.report(site.id)?.probe?.criticalErrors:'',
             health.report(site.id)?.probe?.stack?.join(' · ')
            ].filter(Boolean).join(' · ')}</span>}
          </div>}
          </li>;
        })}
       </ul>;
      })}
    </div> : <div className="d13-blank">
      {total ? <Search/> : <Globe2/>}
      <h3>{scope==='problems'?(health.outstanding?t('Controle loopt…','Checking…'):t('Geen bekende problemen','No known issues')):total ? t('Geen websites gevonden', 'No websites found') : t('Nog geen websites', 'No websites yet')}</h3>
      {total ? <button className="ghost" type="button" onClick={clear}><X/>{t('Filters wissen', 'Clear filters')}</button>
        : <button className="primary" type="button" onClick={create}><Plus/>{t('Website toevoegen', 'Add website')}</button>}
    </div>}
    {pages>1&&<div className="ws-pages">
      <button className="ghost" disabled={activePage===0} onClick={()=>go(activePage-1)}><ChevronLeft/>{t('Vorige','Previous')}</button>
      <span>{activePage+1} / {pages}</span>
      <button className="ghost" disabled={activePage>=pages-1} onClick={()=>go(activePage+1)}>{t('Volgende','Next')}<ChevronRight/></button>
    </div>}
    {renaming && <RenameProject key={renaming.id} site={renaming} locale={locale} action={action}
      close={changed=>{
        setRenaming(undefined);
        if(changed)setQuery('');
        requestAnimationFrame(()=>{
          const button=renameTrigger.current;
          if(button?.isConnected&&!button.disabled)button.focus();
          else title.current?.focus();
        });
      }}/>}
  </section>;
}
