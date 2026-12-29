import {useState} from 'react';
import {AlertTriangle, ArrowDownAZ, Code2, Database, ExternalLink, FolderOpen, Globe2, LoaderCircle, LockKeyhole, Plus, Search, Settings2, Trash2, X} from 'lucide-react';
import type {StateAction} from './ControlCenter';
import type {DeckTool} from './DeckHome';
import './websites.css';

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

function siteAddress(site: Project, apachePort: number) {
  const secure = site.secure && site.certificate?.status === 'active';
  const port = site.profile?.isolated
    ? (secure ? site.profile.httpsPort : site.profile.httpPort)
    : (secure ? 443 : apachePort);
  const suffix = port && port !== (secure ? 443 : 80) ? ':' + port : '';
  return {secure, host: site.domain + suffix};
}

export function Websites({state, action, create, showTool, manage, remove, missing}: WebsitesProps) {
  const t = (nl: string, en: string) => state.settings.language === 'en' ? en : nl;
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('name');
  const [opening, setOpening] = useState('');
  const [configuring,setConfiguring] = useState(false);
  async function enableHttps() {
    if(configuring)return;
    setConfiguring(true);
    try { await action(()=>window.localdeck.enableLocalHttps()); }
    finally { setConfiguring(false); }
  }
  const apachePort = state.services.find(service => service.id === 'apache')?.port ?? 80;
  const filter = query.trim().toLowerCase();
  const total = state.projects.length;
  const sites = state.projects.filter(site =>
    [site.name, site.domain, databaseName(site), 'PHP ' + site.phpVersion].some(value => value.toLowerCase().includes(filter))
  ).sort((a, b) => {
    const byName = a.name.localeCompare(b.name, state.settings.language, {numeric: true, sensitivity: 'base'});
    if (sort === 'recent') return (b.lastOpenedAt || '').localeCompare(a.lastOpenedAt || '') || byName;
    if (sort === 'new') return b.createdAt.localeCompare(a.createdAt) || byName;
    return byName;
  });

  async function open(site: Project, kind: 'site' | 'folder') {
    if (opening) return;
    setOpening(site.id + ':' + kind);
    try {
      await action(async () => {
        const result: unknown = await window.localdeck.openProject(site.id, kind);
        if (kind === 'folder' && typeof result === 'string' && result) throw new Error(result);
        return window.localdeck.getState();
      }, kind === 'site' ? {pending: {title: t('Website starten', 'Starting website'), message: site.name, tone: 'info'}} : undefined);
    } finally {
      setOpening('');
    }
  }

  return <section className="ld13 ws-library" translate="no" aria-labelledby="ws-title">
    <div className="ws-toolbar">
      <h2 id="ws-title">{t('Alle websites', 'All websites')} <span aria-live="polite">{filter ? sites.length + ' / ' : ''}{total}</span></h2>
      <button className="ghost" onClick={()=>showTool('trash','')}><Trash2/>{t('Prullenbak','Trash')}</button>
      {total > 0 && <>
        <div className="ws-search">
          <Search aria-hidden="true"/>
          <input value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => {if (event.key === 'Escape') setQuery('')}}
            aria-label={t('Websites doorzoeken', 'Search websites')} placeholder={t('Zoek naam, domein, database of PHP…', 'Search name, domain, database or PHP…')}/>
          {query && <button type="button" aria-label={t('Zoekveld wissen', 'Clear search')} onClick={() => setQuery('')}><X/></button>}
        </div>
        <label className="ws-sort">
          <ArrowDownAZ aria-hidden="true"/>
          <select aria-label={t('Sorteren op', 'Sort by')} value={sort} onChange={event => setSort(event.target.value)}>
            <option value="name">{t('Naam A–Z', 'Name A–Z')}</option>
            <option value="recent">{t('Laatst geopend', 'Recently opened')}</option>
            <option value="new">{t('Nieuwste eerst', 'Newest first')}</option>
          </select>
        </label>
      </>}
    </div>

    {state.installation.status==='installed' && !state.settings.simulationMode && <details className="ws-https">
      <summary>{t('Lokaal HTTPS · optioneel','Local HTTPS · optional')}</summary>
      <p>{t('HTTP werkt zonder certificaat. Voor lokaal HTTPS vraagt Windows mogelijk om een basiscertificaat van mkcert te vertrouwen. Dit is niet nodig voor updates.','HTTP works without a certificate. Local HTTPS may prompt Windows to trust a mkcert root certificate. Updates do not require it.')}</p>
      <button className="ghost" disabled={configuring||state.services.some(s=>s.pending)} onClick={enableHttps}>
        <LockKeyhole/>{configuring?t('Bezig…','Working…'):t('HTTPS instellen of vernieuwen','Set up or renew HTTPS')}
      </button>
    </details>}
    {sites.length > 0 ? <div className="ws-list">
      <div className="ws-head" aria-hidden="true">
        <span>Website</span><span>{t('Omgeving', 'Environment')}</span><span>Database</span><span>{t('Acties', 'Actions')}</span>
      </div>
      <ul>
        {sites.map(site => {
          const {secure, host} = siteAddress(site, apachePort);
          const absent = missing?.has(site.id);
          const database = databaseName(site);
          const dbLabel = database || t('Niet gekoppeld', 'Not linked');
          const folderLabel = t('Map openen', 'Open folder') + ': ' + site.name;
          const nameParts = site.name.trim().split(/[\s._-]+/).filter(Boolean);
          const initials = nameParts.length > 1 ? nameParts[0][0] + nameParts[nameParts.length - 1][0] : site.name.slice(0, 2);
          const color = Array.from(site.domain).reduce((sum, char) => sum + char.charCodeAt(0), 0) % 4;
          const label = (nl: string, en: string) => t(nl, en) + ': ' + site.name;
          return <li key={site.id} className="ws-row" data-missing={absent}>
            <div className="ws-identity">
              <span className="ws-mark" data-color={color} aria-hidden="true">{initials.toUpperCase()}</span>
              <div>
                <h3 title={site.name}>{site.name}</h3>
                <span title={host}>{host}</span>
              </div>
            </div>
            <div className="ws-environment">
              <span>PHP {site.phpVersion}</span>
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
              <button type="button" className="ghost ws-folder" aria-label={folderLabel} disabled={!!opening}
                title={state.settings.privacyMode ? folderLabel : folderLabel + '\n' + site.path} onClick={() => void open(site, 'folder')}>
                {opening === site.id + ':folder' ? <LoaderCircle className="spin"/> : <FolderOpen/>}
              </button>
              <button type="button" className="ws-remove" aria-label={label('Website verwijderen', 'Delete website')} disabled={!!opening}
                title={label('Website verwijderen', 'Delete website')} onClick={() => remove(site)}>
                <Trash2/>{t('Verwijderen', 'Delete')}
              </button>
            </div>}
          </li>;
        })}
      </ul>
    </div> : <div className="d13-blank">
      {total ? <Search/> : <Globe2/>}
      <h3>{total ? t('Geen websites gevonden', 'No websites found') : t('Nog geen websites', 'No websites yet')}</h3>
      {total ? <button className="ghost" type="button" onClick={() => setQuery('')}><X/>{t('Zoekopdracht wissen', 'Clear search')}</button>
        : <button className="primary" type="button" onClick={create}><Plus/>{t('Website toevoegen', 'Add website')}</button>}
    </div>}
  </section>;
}
