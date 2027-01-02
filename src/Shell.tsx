import {connectRequest} from '../electron/connect';
import {domainInUse} from './projectDomains';
import {newProjectFolder} from '../electron/project-folder';
import {NewSitePhp,phpEvent} from './PhpSwitch';
import {cronEvent} from './CronShortcut';
import {lazy, Suspense, useEffect, useState, useRef} from 'react';
import {actionError} from './actionFeedback';
import {watchWorkspace} from './workspaceFeed';
import releaseInfo from '../electron/release-info.json';
import {
  Activity, AlertTriangle, Archive, Beaker, CheckCircle2, ChevronRight, Code2, Command,
  Database, FolderInput, FolderOpen, GitFork, Globe2, Info, LayoutDashboard, ListChecks, LayoutGrid,
  Mail, Network, PackageOpen, Plus, Radio, RefreshCw, Server, Settings, ShieldCheck,
  Sparkles, Stethoscope, Terminal, Webhook, Wrench, X, Zap,
} from 'lucide-react';
import type {LucideIcon} from 'lucide-react';
import type {ActionFeedback,StateAction} from './ControlCenter';
import {ControlLogs} from './Notifications';
const ControlDashboard=lazy(()=>import('./ControlCenter').then(m=>({default:m.ControlDashboard})));
const ControlDatabases=lazy(()=>import('./ControlCenter').then(m=>({default:m.ControlDatabases})));
const ControlMail=lazy(()=>import('./ControlCenter').then(m=>({default:m.ControlMail})));
const ControlProjects=lazy(()=>import('./ControlCenter').then(m=>({default:m.ControlProjects})));
const ControlRuntime=lazy(()=>import('./ControlCenter').then(m=>({default:m.ControlRuntime})));
const ControlServices=lazy(()=>import('./ControlCenter').then(m=>({default:m.ControlServices})));
const FirstRunPopup=lazy(()=>import('./ControlCenter').then(m=>({default:m.FirstRunPopup})));
const CatalogPage=lazy(()=>import('./AdvancedCenter').then(m=>({default:m.CatalogPage})));
const DatabaseWorkbench=lazy(()=>import('./AdvancedCenter').then(m=>({default:m.DatabaseWorkbench})));
const MailSettings=lazy(()=>import('./AdvancedCenter').then(m=>({default:m.MailSettings})));
const ProjectProfiles=lazy(()=>import('./AdvancedCenter').then(m=>({default:m.ProjectProfiles})));
const PhpManager=lazy(()=>import('./PhpManager'));
const RuntimeExtras=lazy(()=>import('./AdvancedCenter').then(m=>({default:m.RuntimeExtras})));
const SecurityPage=lazy(()=>import('./AdvancedCenter').then(m=>({default:m.SecurityPage})));
const SnapshotsPage=lazy(()=>import('./AdvancedCenter').then(m=>({default:m.SnapshotsPage})));
const TasksPage=lazy(()=>import('./AdvancedCenter').then(m=>({default:m.TasksPage})));
const CronManager=lazy(()=>import('./CronManager'));
const InspectorPage=lazy(()=>import('./ProjectStudio').then(m=>({default:m.InspectorPage})));
const StudioPage=lazy(()=>import('./ProjectStudio').then(m=>({default:m.StudioPage})));
const DatabaseUsersPanel=lazy(()=>import('./OperationsCenter').then(m=>({default:m.DatabaseUsersPanel})));
const MailRetentionPanel=lazy(()=>import('./OperationsCenter').then(m=>({default:m.MailRetentionPanel})));
const OperationsCenter=lazy(()=>import('./OperationsCenter').then(m=>({default:m.OperationsCenter})));
const ActionCenterPage=lazy(()=>import('./EngineeringCenter').then(m=>({default:m.ActionCenterPage})));
const ApiStudioPage=lazy(()=>import('./EngineeringCenter').then(m=>({default:m.ApiStudioPage})));
const AutomationPage=lazy(()=>import('./EngineeringCenter').then(m=>({default:m.AutomationPage})));
const QualityLabPage=lazy(()=>import('./EngineeringCenter').then(m=>({default:m.QualityLabPage})));
const DebugInbox=lazy(()=>import('./EaseCenter').then(m=>({default:m.DebugInbox})));
const LocalDeckFix=lazy(()=>import('./EaseCenter').then(m=>({default:m.LocalDeckFix})));
const ProjectWorkspace=lazy(()=>import('./EaseCenter').then(m=>({default:m.ProjectWorkspace})));
import {type EasePage} from './EaseCenter';
const SettingsCenter=lazy(()=>import('./SettingsCenter').then(m=>({default:m.SettingsCenter})));
const UpdateCenter=lazy(()=>import('./UpdateCenter').then(m=>({default:m.UpdateCenter})));
const OfflineOverview=lazy(()=>import('./UpdateCenter').then(m=>({default:m.OfflineOverview})));
const TrustCenter=lazy(()=>import('./TrustCenter').then(m=>({default:m.TrustCenter})));
import {DeckHome, StudioHub, tools, type DeckTool, useDeckTheme} from './DeckHome';
import {workspaceStatus} from './home240';
import {Appearance240,useLook240} from './Appearance240';
import {PanelLeft,Palette,Copy,FileArchive} from 'lucide-react';
const Transfer240=lazy(()=>import('./Transfer240').then(m=>({default:m.Transfer240})));
import './window-grip.css';
import {importantNotifications} from '../electron/notifications';
const Websites=lazy(()=>import('./Websites').then(m=>({default:m.Websites})));
const Applications=lazy(()=>import('./Applications'));
import {MissingWebsites,ProjectRemovalDialog,useMissingWebsites} from './WebsiteRemoval';
import {effectiveLanguage, installDocumentTranslations, languageName, saveUiLanguage, translateText} from './i18n';
// Also supplies theme variables and shared dashboard controls.
import './smart230.css';
const Smart230=lazy(()=>import('./Smart230').then(m=>({default:m.Smart230})));
const Zip230=lazy(()=>import('./Smart230').then(m=>({default:m.Zip230})));
const Preferences230=lazy(()=>import('./Smart230').then(m=>({default:m.Preferences230})));
import {Power,Send,Route} from 'lucide-react';
const Data230=lazy(()=>import('./Data230'));
const Recovery240=lazy(()=>import('./Recovery240'));
import {activeSiteIds} from './deckPreferences';
import './workspace-polish.css';
const Hosting230=lazy(()=>import('./Hosting230'));

type Page = EasePage | 'workbench' | 'smart' | 'publish' | 'applications';
type CreationKind = 'new' | 'existing' | 'git' | 'import' | 'duplicate' | 'apps';
type ProjectCreationTemplate = 'static' | 'api' | 'php' | 'wordpress' | 'laravel' | 'symfony' | 'drupal';
type ActionNotice = Omit<ActionFeedback, 'tone'> & {id: number; tone: 'success' | 'info' | 'warning' | 'error'};
interface NavigationItem {id: Page; label: string; icon: LucideIcon; simple: boolean}

const navigation: NavigationItem[] = [
  {id: 'dashboard', label: 'Overzicht', icon: LayoutDashboard, simple: true},
  {id: 'projects', label: 'Websites', icon: Globe2, simple: true},
  {id: 'applications',label:'Toepassingen',icon:LayoutGrid,simple:true},
  {id: 'smart', label: 'Domeinen & PHP', icon: Route, simple: true},
  {id: 'services', label: 'Services', icon: Server, simple: true},
  {id: 'databases', label: 'Databases', icon: Database, simple: true},
  {id: 'mail', label: 'E-mail', icon: Mail, simple: true},
  {id: 'snapshots', label: 'Back-ups', icon: Archive, simple: true},
  {id: 'publish', label: 'Publiceren', icon: Send, simple: true},
  {id: 'workbench', label: 'Gereedschappen', icon: Beaker, simple: true},
  {id: 'doctor', label: 'LocalDeck Fix', icon: Stethoscope, simple: true},
  {id: 'updates', label: 'Updates', icon: RefreshCw, simple: true},
  {id: 'settings', label: 'Instellingen', icon: Settings, simple: true},
  {id: 'studio', label: 'Project Studio', icon: GitFork, simple: false},
  {id: 'automation', label: 'Automatisering', icon: Network, simple: false},
  {id: 'actions', label: 'Action Center', icon: Zap, simple: false},
  {id: 'quality', label: 'Quality Lab', icon: Beaker, simple: false},
  {id: 'api', label: 'API & Webhooks', icon: Webhook, simple: false},
  {id: 'logs', label: 'Meldingen', icon: Terminal, simple: true},
  {id: 'tasks', label: 'Taken', icon: ListChecks, simple: true},
  {id: 'security', label: 'Beveiliging', icon: ShieldCheck, simple: false},
  {id: 'catalog', label: 'Catalogus', icon: PackageOpen, simple: false},
  {id: 'runtime', label: 'Installatie', icon: Wrench, simple: false},
  {id: 'inspector', label: 'Debug Inbox', icon: Activity, simple: false},

];

const sections240:{title:string;pages:Page[]}[]=[
 {title:'Werkruimte',pages:['dashboard','projects','applications']},
 {title:'Server',pages:['services','databases','mail','smart']},
 {title:'Beheer',pages:['snapshots','publish','workbench','doctor']},
 {title:'Geavanceerd',pages:['studio','automation','actions','quality','api','tasks','security','catalog','runtime','inspector']},
 {title:'Systeem',pages:['logs','updates','settings']}
];
const subtitles: Record<Page, string> = {
  smart: 'Controleer je lokale adres, test PHP en bekijk wijzigingen direct.',
  publish: 'Hosting Connect · SFTP & Smart Cleaner',
  workbench: 'Projectgereedschap en lokale tests.',
  dashboard: 'Alles instellen en bedienen vanuit één werkplek.',
  projects: 'Open, bewerk en beheer je lokale websites.',
  applications: 'Installeer een toepassing in een nieuw of bestaand project.',
  studio: 'Git, blueprints, branchomgevingen en reproduceerbare runtimes.',
  services: 'Kies app-modus of echte Windows-services.',
  automation: 'Startprofielen, afhankelijkheden, poortbindingen, queues en schedulers.',
  actions: 'Duurzame voortgang, resultaten, herstelpunten, annuleren en opnieuw uitvoeren.',
  quality: 'Rehearsals, release gates, performance, browser-, dependency- en migratiecontroles.',
  api: 'OpenAPI, lokale requests, testdata, webhookopvang en reproduceerbare replays.',
  databases: 'Databases, tabellen, veilige SQL, gebruikers, import, export en back-ups.',
  snapshots: 'Herstelpunten voor projectbestanden en gekoppelde databases.',
  tasks: 'Composer-, Node-, test- en eigen projectopdrachten.',
  mail: 'Lokale testadressen, Mailbeheer Pro en configureerbare SMTP-routes.',
  doctor: 'Eén controle- en herstelplek voor LocalDeck en al je projecten.',
  updates: 'Controleer of er een nieuwere versie van LocalDeck is.',
  security: 'Lokale beveiligingscontroles en herstel.',
  catalog: 'Templates, adapters, migratie en overdraagbare profielen.',
  runtime: 'Ingebouwde offline runtime, PHP-versies, extensies en herstel.',
  inspector: 'Requests, PHP, SQL, taken, webhooks en logs in één inbox.',
  logs: 'Belangrijke meldingen en het volledige logboek.',
  settings: 'Gedrag, domeinen, back-ups, privacy en webbeheer.',
};

function badgeFor(id: Page, state: AppState) {
  if (id === 'projects') return state.projects.length;
  if (id === 'actions') return state.actionOperations.filter(item => item.status === 'running').length;
  if (id === 'logs') return importantNotifications(state).length;
  if (id === 'snapshots') return state.snapshots.length;
  if (id === 'security') return state.securityFindings.filter(item => !item.resolved).length;
  if (id === 'doctor') return state.projectHealth.filter(report => report.status !== 'ok').length;
  if (id === 'updates') return state.update.status === 'available' ? 1 : 0;
  if (id === 'databases') return state.databases.length;
  if (id === 'inspector') return state.inspectorEvents.filter(item => item.severity !== 'info').length;
  return 0;
}

export default function Shell() {
  const requestedPage = new URLSearchParams(window.location.search).get('page') as Page | null;
  const requestedTool=tools.find(([key])=>key===String(requestedPage))?.[0];
  const initialPage = requestedTool?'workbench':navigation.some(item => item.id === requestedPage) ? requestedPage! : 'dashboard';
  const [state, setState] = useState<AppState | null>(null);
  const [page, setPage] = useState<Page>(initialPage);
  const [tool,setTool]=useState<DeckTool>(requestedTool||'editor');
  const [selected,setSelected]=useState('');
  const theme=useDeckTheme();
  const look=useLook240();
  const [appearance,showAppearance]=useState(false);
  const [changingLanguage,setChangingLanguage]=useState(false);
  const [leaving,setLeaving]=useState('');
  useEffect(()=>window.localdeck.onShutdown?.(setLeaving),[]);
  const [folded,setFolded]=useState<string[]>(()=>{
    try {const ids=JSON.parse(localStorage.getItem('ld240.folded')||'[]');return sections240.filter(s=>Array.isArray(ids)&&ids.includes(s.title)).map(s=>s.title)}catch{return []}
  });
  const fold=(id:string)=>{
    const next=folded.includes(id)?folded.filter(v=>v!==id):[...folded,id];
    setFolded(next);try{localStorage.setItem('ld240.folded',JSON.stringify(next))}catch{}
  };
  const [duplicate,setDuplicate]=useState('');
  const showTool=(next:DeckTool,projectId:string)=>{setTool(next);setSelected(projectId);setPage('workbench')};
  const [projectModal, setProjectModal] = useState(false);
  const [phpSite,setPhpSite]=useState<string>();
  useEffect(()=>{
    const select=(event:Event)=>{
      const id=(event as CustomEvent<unknown>).detail;
      if(typeof id==='string'&&!document.querySelector('dialog[open],.backdrop'))setPhpSite(id);
    };
    window.addEventListener(phpEvent,select);
    return ()=>window.removeEventListener(phpEvent,select);
  },[]);
  useEffect(()=>{
    const open=(event:Event)=>{const id=(event as CustomEvent).detail;if(typeof id==='string'){setDuplicate(id);setProjectModal(true)}};
    window.addEventListener('ld240:duplicate',open);
    return ()=>window.removeEventListener('ld240:duplicate',open);
  },[]);
  const [connectKind,setConnectKind]=useState<ProjectCreationTemplate>();
  const [pendingConnect,queueConnect]=useState<import('../electron/connect').ConnectTemplate>();
  useEffect(()=>window.localdeck.listenConnect?.(kind=>queueConnect(kind)),[]);
  useEffect(()=>{
    if(!pendingConnect||!state||projectModal)return;
    const showRequest=()=>{
      if(document.querySelector('[role="dialog"], .backdrop'))return false;
      setConnectKind(pendingConnect);queueConnect(undefined);setProjectModal(true);
      return true;
    };
    if(showRequest())return;
    // Do not discard an incoming link or overwrite an unfinished wizard.
    const watch=new MutationObserver(()=>{if(showRequest())watch.disconnect()});
    watch.observe(document.body,{childList:true,subtree:true});
    return ()=>watch.disconnect();
  },[pendingConnect,!!state,projectModal]);
  const [managing,manage]=useState('');
  useEffect(()=>{
    const show=(event:Event)=>{
      const id=(event as CustomEvent<unknown>).detail;
      if(typeof id!=='string'||!id||document.querySelector('dialog[open],.backdrop'))return;
      manage('');setSelected(id);setPage('tasks');
    };
    window.addEventListener(cronEvent,show);
    return ()=>window.removeEventListener(cronEvent,show);
  },[]);
  const [removing,remove]=useState<Project|null>(null);
  const sync=useMissingWebsites(!!state&&state.installation.status==='installed',!!removing||projectModal);
  const missing=new Set(sync.issues.map(issue=>issue.id));
  const details=state?.projects.find(p=>p.id===managing&&!missing.has(p.id));
  const navigate=(next:Page)=>{manage('');setPage(next)};
  const review=(site:Project)=>{navigate('projects');remove(site)};
  const [palette, setPalette] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  useEffect(()=>{
    if(state||loadFailed)return;
    const timer=window.setTimeout(()=>setLoadFailed(true),12000);
    return ()=>window.clearTimeout(timer);
  },[!!state,loadFailed,attempt]);

  useEffect(()=>{if(state)document.title='LocalDeck '+state.update.currentVersion+(releaseInfo.localOnly?' Preview':'')},[state?.update.currentVersion]);
  useEffect(()=>{document.querySelector('.app>main')?.scrollTo({top:0});window.scrollTo(0,0)},[page,tool]);
  useEffect(()=>watchWorkspace<AppState>(document,{
    read:()=>window.localdeck.getState(),
    subscribe:callback=>window.localdeck.onStateChanged(callback),
    accept:setState, failed:()=>setLoadFailed(true)
  }),[attempt]);
  useEffect(()=>{
    let pending='';
    const display=()=>{
      if(!pending||document.hidden)return;
      setNotice({id:Date.now(),title:'Toepassing bijgewerkt in de catalogus',message:pending,tone:'success'});
      pending='';
    };
    const stop=window.localdeck.onCatalog?.(message=>{if(message){pending=message;display()}});
    document.addEventListener('visibilitychange',display);
    return ()=>{stop?.();document.removeEventListener('visibilitychange',display)};
  },[]);
  useEffect(()=>{if(state&&window.localdeck.studio)void window.localdeck.studio('overview',{action:'rendered'}).catch(()=>{});},[!!state]);
  useEffect(() => {if (!state) return; return installDocumentTranslations(state.settings.language);}, [state?.settings.language]);
  useEffect(() => {if (!notice||notice.tone==='error') return; const timer = window.setTimeout(() => setNotice(current => current?.id === notice.id ? null : current), 5600); return () => window.clearTimeout(timer);}, [notice]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if(document.querySelector('dialog[open]'))return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {event.preventDefault(); setPalette(value => !value);}
      else if (event.key === 'Escape') setPalette(false);
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, []);

  const showNotice = (feedback: ActionFeedback, tone = feedback.tone ?? 'success') => setNotice({id: Date.now(), title: feedback.title, message: feedback.message, tone});
  const action: StateAction = async (operation, options) => {
    if (options?.pending) showNotice(options.pending, 'info');
    try {
      if(!options?.pending)setNotice(current=>current?.tone==='error'?null:current);
      const next = await operation(); setState(next);
      if (options?.success) showNotice(typeof options.success === 'function' ? options.success(next) : options.success);
      return true;
    } catch (reason) {
      const language=state?.settings.language??'nl';
      setNotice({id:Date.now(),title:language==='en'?'Action not completed':'Actie niet uitgevoerd',
        message:actionError(reason,language),tone:'error'});
      return false;
    }
  };
  if (!state){
    const en=navigator.language.toLowerCase().startsWith('en');
    return loadFailed?<div className="loader" role="alert">
      {en?'Cannot load the workspace.':'De werkruimte kan niet worden geladen.'}
      <button className="primary" onClick={()=>{setLoadFailed(false);retry(n=>n+1)}}>{en?'Try again':'Opnieuw proberen'}</button>
    </div>:<div className="loader" role="status"><RefreshCw className="spin"/>{en?'Starting LocalDeck…':'LocalDeck starten…'}</div>;
  }
  const loading=<div className="loader" role="status"><RefreshCw className="spin"/>{state.settings.language==='en'?'Loading…':'Laden…'}</div>;

  const interfaceMode = state.settings.interfaceMode ?? 'simple';
  const desktopLanguage=effectiveLanguage(state.settings.language);
  const chooseLanguage=async(language:'nl'|'en')=>{
    if(changingLanguage||desktopLanguage===language)return;
    setChangingLanguage(true);
    try {await action(()=>saveUiLanguage(language))} finally {setChangingLanguage(false)}
  };
  const visibleNavigation = navigation.filter(item => interfaceMode === 'advanced' || item.simple);
  const status240=workspaceStatus(state);
  const current = navigation.find(item => item.id === page) ?? navigation[0];
  const NoticeIcon = notice?.tone === 'success' ? CheckCircle2 : notice?.tone === 'info' ? Info : AlertTriangle;
  const switchMode = (mode: 'simple' | 'advanced') => {
    if (mode === 'simple' && !current.simple) setPage('dashboard');
    void action(() => window.localdeck.updateSettings({interfaceMode: mode}), {success: {title: mode === 'simple' ? 'Eenvoudige modus actief' : 'Geavanceerde modus actief', message: mode === 'simple' ? 'Alle dagelijkse functies blijven direct bereikbaar.' : 'Alle ontwikkel- en kwaliteitstools zijn nu zichtbaar.', tone: 'info'}});
  };

  return (
    <div className={`app workspace240 interface-${interfaceMode} ${state.settings.privacyMode ? 'privacyMode' : ''} ${look.collapsed?'rail240':''} ${look.dense?'dense240':''}`}>
      <aside>
        <div className="brand"><div className="brandmark"><img src="./icon-512.png" alt="" /></div><div><b>LocalDeck</b><small>{state.update.currentVersion} · {releaseInfo.localOnly?'PREVIEW':'WINDOWS'}</small></div></div>
        <div className="railActions240">
          <button type="button" aria-expanded={!look.collapsed} title={look.collapsed?'Menu uitklappen':'Menu inklappen'} onClick={()=>look.collapse(!look.collapsed)}><PanelLeft/></button>
          <button type="button" aria-label="Uiterlijk" title="Uiterlijk" onClick={()=>showAppearance(true)}><Palette/></button>
          <div className="language240" role="group" aria-label="Taal / Language">
            {(['nl','en'] as const).map(language=><button key={language} type="button" lang={language} translate="no"
              aria-pressed={language===desktopLanguage} disabled={changingLanguage} title={languageName(language)}
              aria-label={languageName(language)} onClick={()=>void chooseLanguage(language)}>{language.toUpperCase()}</button>)}
          </div>
        </div>
        <nav aria-label="Hoofdnavigatie">
          {sections240.map(section=>{
           const items=section.pages.flatMap(id=>visibleNavigation.filter(item=>item.id===id));
           if(!items.length)return null;
           const expanded=look.collapsed||!folded.includes(section.title);
           return <div key={section.title} className="group240"><button type="button" className="navigationGroup" aria-expanded={expanded} onClick={()=>fold(section.title)}>{section.title}<ChevronRight/></button>{expanded&&items.map(item=>{
            const Icon=item.icon,badge=badgeFor(item.id,state);
            return <div className="navigationEntry" key={item.id}><button title={item.label} aria-label={item.label} aria-current={page===item.id?'page':undefined} className={page===item.id?'active':''} onClick={()=>navigate(item.id)}><Icon/><span>{item.label}</span>{badge?<i>{badge}</i>:null}</button></div>;
           })}</div>
          })}
        </nav>
        <div className="sidebarMode" role="group" aria-label="Interfacemodus"><button title="Eenvoudige modus" className={interfaceMode === 'simple' ? 'active' : ''} onClick={() => switchMode('simple')}><Sparkles /><span>Eenvoudig</span></button><button title="Geavanceerde modus" className={interfaceMode === 'advanced' ? 'active' : ''} onClick={() => switchMode('advanced')}><Settings /><span>Geavanceerd</span></button></div>
        <div className="runtime"><span><Radio />Uitvoermodus</span><strong className={state.settings.runtimeMode === 'windows-service' ? 'green' : 'amber'}>{state.settings.runtimeMode === 'windows-service' ? 'WINDOWS-SERVICE' : 'APP-MODUS'}</strong><small>{status240.ready?'Gereed':status240.label}{state.settings.folderMode ? ' · mapmodus' : ''}</small></div>
        <button className="sidebarWebsite" type="button" onClick={() => void action(() => window.localdeck.openWebsite())}><Globe2 /><span><b>LocalDeck.nl</b><small>Website & documentatie</small></span><ChevronRight /></button>
        <button type="button" className="quit230" onClick={()=>void window.localdeck.smart230({kind:'quit'})}><Power/>Volledig afsluiten</button>
      </aside>
      <main>
        <header><div><h1>{page==='dashboard'?'LocalDeck '+(state.settings.language==='en'?'Workspace':'Werkruimte'):current.label}</h1>{page!=='dashboard'&&<p>{subtitles[page]}</p>}</div><div className="headerActions"><div className={`health ${status240.ready ? 'online' : ''}`}><span />{status240.label}</div><button className="ghost commandButton" onClick={() => setPalette(true)}><Command />Ctrl K</button><button className="ghost privacyButton" title="Presentatie-/privacymodus" onClick={() => void action(() => window.localdeck.updateSettings({privacyMode: !state.settings.privacyMode}))}><ShieldCheck /><span>{state.settings.privacyMode ? 'Privacy aan' : 'Privacy'}</span></button><button className="ghost workspaceButton" onClick={() => void window.localdeck.openWorkspace()}><FolderOpen /><span>Websites-map</span></button><button className="ghost webControlButton" onClick={() => void action(() => window.localdeck.openTool('webcontrol'))}>Webbeheer</button><button className="primary" onClick={() => setProjectModal(true)}><Plus /><span>Nieuw project</span></button></div></header>
        <MissingWebsites state={state} items={sync.visible} review={review} close={sync.dismiss} />
        <Suspense fallback={loading}>
        {page === 'dashboard' ? state.installation.status==='installed'||state.settings.simulationMode?<DeckHome manage={id=>{setPage('projects');manage(id)}} smart={id=>{setSelected(id);navigate('smart')}} state={state} action={action} select={showTool} navigate={navigate} missing={missing} review={review} theme={theme} create={()=>setProjectModal(true)} />:<ControlDashboard state={state} action={action} openProject={()=>setProjectModal(true)} /> : null}
        {page === 'workbench' ? <StudioHub state={state} tool={tool} projectId={selected} select={showTool} create={()=>setProjectModal(true)} /> : null}
        {page==='smart'&&<Smart230 state={state} selected={selected} select={setSelected} fix={()=>navigate('doctor')}/>}
        {page==='applications'&&<Applications state={state} action={action} selected={selected} remove={remove} create={()=>setProjectModal(true)}/>}
        {page==='publish'&&<Hosting230 state={state} action={action}/>}
        {page === 'projects' && <>
          {details ? <>
            <div className="ws-manage">
              <button type="button" className="ghost" onClick={()=>manage('')}>← {state.settings.language==='en'?'All websites':'Alle websites'}</button>
              <button type="button" className="ghost" onClick={()=>showTool('time',details.id)}><Archive/>Time Machine</button>
              <button type="button" className="ghost" onClick={()=>showTool('capsules',details.id)}><PackageOpen/>Project Passport</button>
              <button type="button" className="primary" onClick={()=>showTool('editor',details.id)}><Code2/>Editor</button>
            </div>
            <ProjectWorkspace state={state} action={action} navigate={navigate} openProject={()=>setProjectModal(true)} selectedId={details.id} onSelect={manage}/>
          </> : <Websites state={state} action={action} create={()=>setProjectModal(true)} showTool={showTool} manage={manage} remove={remove} missing={missing}/>}
          {interfaceMode==='advanced'&&<details className="advancedDrawer"><summary><Settings/>Geavanceerd projectbeheer<ChevronRight/></summary>
            <ControlProjects state={state} action={action} openProject={()=>setProjectModal(true)}/><ProjectProfiles state={state} action={action}/>
          </details>}
        </>}
        {page === 'studio' ? <StudioPage state={state} action={action} /> : null}
        {page === 'services' ? <ControlServices state={state} action={action} /> : null}
        {page === 'automation' ? <AutomationPage state={state} action={action} /> : null}
        {page === 'actions' ? <ActionCenterPage state={state} action={action} /> : null}
        {page === 'quality' ? <QualityLabPage state={state} action={action} /> : null}
        {page === 'api' ? <ApiStudioPage state={state} action={action} /> : null}
        {page === 'databases' ? <><ControlDatabases state={state} action={action} /><DatabaseWorkbench state={state} /><DatabaseUsersPanel state={state} action={action} /></> : null}
        {page==='snapshots'&&<Recovery240 state={state} action={action} passport={()=>showTool('capsules',selected)} data={<Data230 state={state} action={action}/>} snapshots={<SnapshotsPage state={state} action={action}/>}/>}
        {page === 'tasks' ? <CronManager state={state} selected={selected} select={setSelected}><TasksPage state={state} action={action} /></CronManager> : null}
        {page === 'mail' ? <><ControlMail state={state} action={action} /><MailSettings state={state} action={action} /><MailRetentionPanel state={state} action={action} /></> : null}
        {page === 'doctor' ? <><div className="ld13"><div className="d13-stat"><button className="primary" onClick={()=>showTool('assistant',selected)}><Sparkles/>Doctor Pro</button><button className="ghost" onClick={()=>showTool('monitor',selected)}><Activity/>Monitor</button></div></div><LocalDeckFix state={state} action={action} />{interfaceMode === 'advanced' ? <details className="advancedDrawer"><summary><Settings />Technische diagnose en overdracht<ChevronRight /></summary><OperationsCenter state={state} action={action} /></details> : null}</> : null}
        {page === 'updates' ? <><UpdateCenter state={state} action={action} /><Zip230 state={state}/></> : null}
        {page === 'security' ? <SecurityPage state={state} action={action} /> : null}
        {page === 'catalog' ? <CatalogPage state={state} action={action} /> : null}
        {page === 'runtime' ? <><ControlRuntime state={state} action={action} /><RuntimeExtras state={state} action={action} />
          <div className="offlineChecks"><TrustCenter settings={state.settings} /><OfflineOverview state={state} action={action} /></div>
        </> : null}
        {page === 'inspector' ? <><DebugInbox state={state} action={action} />{interfaceMode === 'advanced' ? <details className="advancedDrawer"><summary><Activity />Technische inspector en resources<ChevronRight /></summary><InspectorPage state={state} action={action} /></details> : null}</> : null}
        {page === 'logs' ? <ControlLogs state={state} action={action} /> : null}
        {page === 'settings' ? <><Preferences230 state={state} action={action}/><SettingsCenter state={state} action={action} /></> : null}
        </Suspense>
      </main>
      {phpSite!==undefined&&<Suspense fallback={loading}><PhpManager key={phpSite} id={phpSite} state={state} sync={setState} close={()=>setPhpSite(undefined)}/></Suspense>}
      {removing&&<ProjectRemovalDialog key={removing.id} project={removing} state={state} action={action} close={()=>remove(null)}/>}
      {appearance&&<Appearance240 look={look} theme={theme} close={()=>showAppearance(false)}/>}
      {projectModal ? <ProjectPopup initial={connectKind} duplicateId={duplicate} state={state} action={action} browse={()=>navigate('applications')} transferred={(next,id)=>{setState(next);setSelected(id);navigate('projects');manage(id)}} close={() => {setProjectModal(false);setConnectKind(undefined);setDuplicate('')}} /> : null}
      {palette ? <CommandPalette tool={key=>showTool(key,selected)} state={state} navigate={next => {navigate(next); setPalette(false);}} action={action} openProject={() => {setProjectModal(true); setPalette(false);}} close={() => setPalette(false)} /> : null}
      {!state.settings.firstRunComplete&&<Suspense fallback={loading}><FirstRunPopup state={state} action={action} connect={pendingConnect}/></Suspense>}
      {leaving&&<Shutdown240 stage={leaving} en={state.settings.language==='en'}/>}
      {notice&&<div className={`actionToast ${notice.tone}`} role={notice.tone==='error'?'alert':'status'} aria-live={notice.tone==='error'?'assertive':'polite'}>
        <div className="actionToastIcon"><NoticeIcon/></div>
        <div style={{minWidth:0}}>
          <b>{notice.title}</b>
          <p style={{overflowWrap:'anywhere',maxHeight:'35vh',overflowY:'auto'}}>{notice.message}</p>
          {notice.tone==='error'&&<button className="resolve240 ghost" onClick={()=>{navigate('doctor');setNotice(null)}}>
            <Stethoscope/>{state.settings.language==='en'?'Troubleshoot':'Nu oplossen'}
          </button>}
        </div>
        <button aria-label={state.settings.language==='en'?'Dismiss notification':'Melding sluiten'} onClick={()=>setNotice(null)}><X/></button>
        {notice.tone!=='error'&&<span className="actionToastTimer"/>}
      </div>}
    </div>
  );
}

function Shutdown240({stage,en}:{stage:string;en:boolean}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>dialog?.close()},[]);
 return <dialog ref={ref} className="shut240" aria-labelledby="shutdown-heading" onCancel={e=>e.preventDefault()}>
  <RefreshCw className="spin"/><h2 id="shutdown-heading">{en?'Closing LocalDeck':'LocalDeck afsluiten'}</h2>
  <div role="status">{en?'Finishing':'Afronden'} · <b translate="no">{stage}</b></div>
 </dialog>;
}

function CommandPalette({state, navigate, action, openProject, close, tool}: {tool:(key:DeckTool)=>void;state: AppState; navigate: (page: Page) => void; action: StateAction; openProject: () => void; close: () => void}) {
  const [query, setQuery] = useState(''); const needle = query.trim().toLowerCase(); const language = state.settings.language;
  const ids=JSON.stringify(state.projects.map(p=>p.id)),[active,allowed]=useState<string[]>([]);
  useEffect(()=>{let mounted=true;void activeSiteIds(JSON.parse(ids)).then(v=>{if(mounted)allowed(v)});return()=>{mounted=false}},[ids]);
  const sites=state.settings.privacyMode?[]:state.projects.filter(p=>active.includes(p.id)&&[p.name,p.siteUrl||p.domain].some(x=>x.toLowerCase().includes(needle)))
    .sort((a,b)=>(b.lastOpenedAt||'').localeCompare(a.lastOpenedAt||'')).slice(0,needle?10:4);
  const launch=(id:string)=>{close();void action(async()=>{await window.localdeck.openProject(id,'site');return window.localdeck.getState()})};
  const pages = navigation.filter(item => !needle || translateText(item.label, effectiveLanguage(language)).toLowerCase().includes(needle));
  const commands = [
    ...tools.map(([key,nl,en,icon])=>({id:'tool-'+key,label:(language==='en'?en:nl)+' · '+(language==='en'?'Workbench':'Werkbank'),icon,run:async()=>{tool(key);return true}})),
    // Site results are a separate, bounded list above commands.
    {id: 'all-start', label: 'Alle services starten', icon: Radio, run: () => action(() => window.localdeck.toggleAll(true))},
    {id: 'all-stop', label: 'Alle services stoppen', icon: X, run: () => action(() => window.localdeck.toggleAll(false))},
    {id: 'ports', label: 'Port Autopilot 2 uitvoeren', icon: Network, run: () => action(() => window.localdeck.inspectAllPorts())},
    {id: 'new-project', label: 'Nieuw project aanmaken', icon: Plus, run: async () => {openProject(); return true;}},
    {id: 'fix', label: 'LocalDeck Fix openen', icon: Stethoscope, run: async () => {navigate('doctor'); return true;}},
    {id: 'web', label: 'Webbeheer openen', icon: Globe2, run: () => action(() => window.localdeck.openTool('webcontrol'))},
    {id: 'website', label: 'LocalDeck.nl openen', icon: Globe2, run: () => action(() => window.localdeck.openWebsite())},
  ].filter(item => !needle || translateText(item.label, language).toLowerCase().includes(needle));
  return <div className="backdrop commandBackdrop" onMouseDown={event => event.target === event.currentTarget && close()}><section className="commandPalette" role="dialog" aria-modal="true" aria-label="Opdrachten zoeken"><div className="commandSearch"><Command /><input autoFocus value={query} onChange={event => setQuery(event.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing&&needle&&sites.length===1){e.preventDefault();launch(sites[0].id)}}} placeholder={language==="en"?"Search sites, pages or actions…":"Zoek website, pagina of actie…"} /><kbd>ESC</kbd></div><div className="commandResults">
    {sites.length>0&&<><small>{needle?'Websites':language==='en'?'Recently opened':'Recent geopend'}</small>
     {sites.map(p=><button key={p.id} onClick={()=>launch(p.id)}><Globe2/><span translate="no">{p.name} · {p.siteUrl||p.domain}</span><ChevronRight/></button>)}</>}
    <small>PAGINA'S</small>{pages.map(item => <button key={item.id} onClick={() => navigate(item.id)}><item.icon /><span>{translateText(item.label, effectiveLanguage(language))}</span><ChevronRight /></button>)}<small>SNELLE ACTIES</small>{commands.map(item => <button key={item.id} onClick={() => {void item.run(); close();}}><item.icon /><span>{translateText(item.label, effectiveLanguage(language))}</span><ChevronRight /></button>)}{!sites.length && !pages.length && !commands.length ? <p>Geen opdrachten gevonden.</p> : null}</div><footer><span>{state.projects.length} projecten · {state.services.filter(item => item.status === 'running').length} services actief</span><span><kbd>Ctrl</kbd> <kbd>K</kbd></span></footer></section></div>;
}

function ProjectPopup({state, action, close, initial,duplicateId,browse,transferred}: {initial?: ProjectCreationTemplate;state: AppState; action: StateAction; close: () => void; duplicateId:string;browse:()=>void;transferred:(next:AppState,id:string)=>void}) {
  const [kind, setKind] = useState<CreationKind>(duplicateId?'duplicate':'new'); const [name, setName] = useState('');
  const [source,pickSource]=useState(duplicateId||state.projects[0]?.id||'');
  const [folder, setFolder] = useState(state.settings.projectsDirectory); const [root, setRoot] = useState('');
  const [parentDir, setParentDir] = useState(state.settings.projectsDirectory);
  const [domain, setDomain] = useState(''); const [phpChoice, setPhp] = useState('');
  const php = phpChoice || state.settings.defaultPhpVersion;
  const [template, setTemplate] = useState<ProjectCreationTemplate>(initial || 'php');
  const [templateError,setTemplateError]=useState(false);
  async function importTemplate(file?:File) {
    if(!file)return;
    try {
      const proposed=file.size<=80&&file.name.toLowerCase().endsWith('.localdeck')?connectRequest([await file.text()]):null;
      if(!proposed){setTemplateError(true);return}
      setTemplate(proposed);setKind('new');setTemplateError(false);
    } catch {setTemplateError(true)}
  }
  const [connected,setConnected]=useState<boolean|null>(null);
  const [connectError,setConnectError]=useState(false);
  const [changing,setChanging]=useState(false);
  const setLinks=async(enable?:boolean)=>{
    if(!window.localdeck.connectSetting)return;
    setChanging(true);setConnectError(false);
    try {setConnected(await window.localdeck.connectSetting(enable))}
    catch {setConnectError(true)}
    finally {setChanging(false)}
  };
  useEffect(()=>{void setLinks()},[]);
  const [repository, setRepository] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const {slug, destination, valid, taken} = newProjectFolder(name, parentDir, state.projects);
  useEffect(() => {setDomain(slug ? `${slug}.${state.settings.localDomainSuffix}` : '');}, [slug, state.settings.localDomainSuffix]);
  const chooseFolder = async () => {
    const selected = await window.localdeck.chooseDirectory();
    if (!selected) return;
    if (kind === 'new') {setParentDir(selected); return;}
    setFolder(selected);
    if (kind === 'existing') {setRoot(selected); if (!name) setName(selected.split(/[\\/]/).filter(Boolean).at(-1) ?? 'Mijn website');}
  };
  const domainTaken = kind !== 'git' && domainInUse(state.projects, domain);
  const canSave = kind === 'git' ? Boolean(repository.trim() && folder)
    : Boolean(name.trim() && domain.trim() && !domainTaken && (kind === 'new' ? destination && !taken : folder));
  const save = async () => {
    if (!canSave) return;
    const saved = await action(async () => {
      let next: AppState;
      if (kind === 'git') next = await window.localdeck.cloneProject(repository.trim(), folder, name || undefined);
      else if (kind === 'existing') next = await window.localdeck.addProject({name, path: folder, documentRoot: root || folder, domain, phpVersion: php, phpFollow: !phpChoice, secure: true, template: 'custom'});
      else next = await window.localdeck.scaffoldProject({name: name.trim(), parentDir: parentDir.trim(), domain, phpVersion: php, phpFollow: !phpChoice, template});
      if(kind==='new'&&(template==='api'||template==='static'))return next;
      if (next.services.find(service => service.id === 'mysql')?.status !== 'running') next = await window.localdeck.toggleService('mysql');
      const project = [...next.projects].reverse().find(item => kind === 'git' ? item.repositoryUrl === repository.trim() || item.name === name : item.name === (kind === 'new' ? name.trim() : name) && item.domain === domain);
      return project ? window.localdeck.bootstrapProject(project.id) : next;
    }, {pending: {title: 'Project wordt ingericht', message: 'Map, runtime, domein, HTTPS, databaseprofiel en IDE-instellingen worden voorbereid.', tone: 'info'}, success: {title: 'Project is klaar', message: 'De volledige lokale ontwikkelomgeving is aangemaakt en gecontroleerd.'}});
    if (saved) close();
  };
  return <div className="backdrop" onMouseDown={event => event.target === event.currentTarget && close()}><section className="modal projectPopup smartProjectPopup" role="dialog" aria-modal="true" aria-label="Project toevoegen"><div className="modalHead"><div><span className="eyebrow"><Sparkles />SLIMME PROJECTWIZARD</span><h2>{initial?'LocalDeck Connect · '+({static:'HTML',api:'PHP API',php:'PHP',wordpress:'WordPress',symfony:'Symfony',laravel:'Laravel',drupal:'Drupal'}[template]):'Wat wil je maken?'}</h2><p>LocalDeck vult de technische instellingen automatisch in.</p></div><button className="iconButton" aria-label="Sluiten" onClick={close}><X /></button></div><div className="creationKinds"><button type="button" className={kind === 'new' ? 'active' : ''} onClick={() => setKind('new')}><Plus /><span><b>Nieuwe website</b><small>PHP of populair framework</small></span></button><button type="button" className={kind === 'existing' ? 'active' : ''} onClick={() => setKind('existing')}><FolderInput /><span><b>Bestaande map</b><small>Laat LocalDeck hem herkennen</small></span></button><button type="button" className={kind === 'git' ? 'active' : ''} onClick={() => setKind('git')}><GitFork /><span><b>Vanuit Git</b><small>Klonen en automatisch inrichten</small></span></button>
    <button type="button" className={kind==='apps'?'active':''} onClick={()=>setKind('apps')}><LayoutGrid/><span><b>Toepassing</b><small>Kiezen uit de catalogus</small></span></button>
    <button type="button" className={kind==='import'?'active':''} onClick={()=>setKind('import')}><FileArchive/><span><b>Importeren</b><small>ZIP, map en optioneel SQL</small></span></button>
    <button type="button" disabled={!state.projects.length} className={kind==='duplicate'?'active':''} onClick={()=>setKind('duplicate')}><Copy/><span><b>Dupliceren</b><small>Een zelfstandige kopie</small></span></button>
    </div>
    {kind==='import'||kind==='duplicate'?<>
     {kind==='duplicate'&&<label>Bronwebsite<select value={source} onChange={event=>pickSource(event.target.value)}>{state.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
     <Suspense fallback={<p>{state.settings.language==='en'?'Preparing…':'Voorbereiden…'}</p>}><Transfer240 key={kind+source} state={state} projectId={kind==='duplicate'?source:undefined} onDone={(next,id)=>{close();transferred(next,id)}} onCancel={close}/></Suspense>
    </>:kind==='apps'?<div className="startApp240"><p>Kies een toepassing, selecteer ‘Nieuwe website’ en vul de gegevens in. LocalDeck controleert de vereisten en koppelt de database waar nodig.</p>
    <button type="button" className="primary" onClick={()=>{close();browse()}}>Toepassing kiezen <ChevronRight/></button></div>:<>
    {kind === 'new' ? <label>{state.settings.language==='en'?'Development profile':'Ontwikkelprofiel'}<select value={template} onChange={event=>{
      const profile=event.target.value;
      if(profile==='cms'||profile==='shop'){
        try{window.sessionStorage.setItem('ld240.appCategory',profile)}catch{}
        close();browse();return;
      }
      setTemplate(profile as ProjectCreationTemplate);
    }}><option value="php">PHP-website (volledig offline)</option><option value="static">{state.settings.language==='en'?'Static HTML + CSS · offline':'Statische HTML + CSS · offline'}</option><option value="api">PHP API · JSON · offline</option><option value="cms">CMS · {state.settings.language==='en'?'catalog':'catalogus'}</option><option value="shop">Webshop · {state.settings.language==='en'?'catalog':'catalogus'}</option><option value="wordpress">WordPress</option><option value="laravel">Laravel</option><option value="symfony">Symfony</option><option value="drupal">Drupal</option></select></label> : null}{kind === 'git' ? <label>Git-adres<input autoFocus value={repository} onChange={event => setRepository(event.target.value)} placeholder="https://github.com/team/project.git" /></label> : <label>Projectnaam<input autoFocus value={name} onChange={event => setName(event.target.value)} placeholder="Mijn project" />{domain && !advanced && <small translate="no">{domain}</small>}</label>}{domainTaken && <p role="alert">Dit domein is al in gebruik.</p>}{kind === 'git' ? <label>Projectnaam <small>(optioneel)</small><input value={name} onChange={event => setName(event.target.value)} placeholder="Wordt uit het Git-adres gehaald" /></label> : null}
    {kind === 'new' ? <>
      <label htmlFor="website-destination">Websites-map
        <div className="inputAction">
          <input id="website-destination" readOnly translate="no" value={destination || parentDir} title={destination || parentDir}
            aria-invalid={taken || (!!name.trim() && !valid)} />
          <button type="button" title="Bovenliggende map kiezen" onClick={() => void chooseFolder()}><FolderOpen />Kiezen</button>
        </div>
      </label>
      {name.trim() && !valid && <p role="alert">Kies een geldige projectnaam voor de Windows-map.</p>}
      {taken && !domainTaken && <p role="alert">Deze map is al in gebruik. Kies een andere map; er wordt niets overschreven.</p>}
    </> : <label>{kind === 'existing' ? 'Bestaande projectmap' : 'Websites-map'}<div className="inputAction"><input value={folder} onChange={event => setFolder(event.target.value)} placeholder={state.settings.projectsDirectory} /><button type="button" onClick={() => void chooseFolder()}><FolderOpen />Kiezen</button></div></label>}
    {kind!=='git'&&<NewSitePhp state={state} value={phpChoice} select={setPhp}/>}
    <button className="advancedToggle" type="button" aria-expanded={advanced} onClick={() => setAdvanced(value => !value)}><Settings />Geavanceerde instellingen<ChevronRight /></button>{advanced && kind !== 'git' ? <div className="advancedProjectFields">
        {kind === 'new' && <label>Bovenliggende map<input value={parentDir} onChange={event => setParentDir(event.target.value)} placeholder={state.settings.projectsDirectory} /></label>}
        {kind === 'existing' ? <label>Document root<input value={root} onChange={event => setRoot(event.target.value)} placeholder={folder || 'Projectmap'} /></label> : null}<div><label>Lokaal domein<input value={domain} onChange={event => setDomain(event.target.value.trim().toLowerCase())} aria-invalid={domainTaken} placeholder={`project.${state.settings.localDomainSuffix}`} /><small>{domain.endsWith('.local') ? 'LocalDeck koppelt dit adres via het Windows hosts-bestand.' : '.localhost werkt zonder beheerderstoestemming.'}</small></label></div></div> : null}{advanced&&window.localdeck.connectSetting?<div className="wizardPromise"><ShieldCheck/><div><b>LocalDeck Connect{connected===true?(state.settings.language==='en'?' · Active':' · Actief'):null}</b><label>{state.settings.language==='en'?'Import template':'Sjabloon laden'}<input type="file" accept=".localdeck" onChange={event=>void importTemplate(event.currentTarget.files?.[0])}/></label>{templateError?<small role="alert">{state.settings.language==='en'?'Invalid LocalDeck template':'Ongeldig LocalDeck-sjabloon'}</small>:null}<p>{state.settings.language==='en'?'Website links only suggest a template. Creating a project can download dependencies and set up HTTPS and a database.':'Weblinks stellen alleen een sjabloon voor. Bij aanmaken kan LocalDeck pakketten downloaden, HTTPS en een database inrichten.'}</p>{connectError?<small role="alert">{state.settings.language==='en'?'Could not change link settings. You can still load a template.':'Koppeling wijzigen mislukt. Je kunt wel een sjabloon laden.'}</small>:null}{connected!==null?<button className="ghost" type="button" disabled={changing} onClick={()=>void setLinks(!connected)}>{state.settings.language==='en'?(connected?'Disable links':'Enable links'):(connected?'Koppeling uitschakelen':'Koppeling inschakelen')}</button>:null}</div></div>:null}<div className="wizardPromise"><ShieldCheck /><div><b>Automatisch startklaar</b><p>LocalDeck regelt de juiste PHP-versie, lokale URL, HTTPS, databaseprofiel, foutregistratie en IDE-integratie. Je hoeft niets te activeren of in te loggen.</p></div></div><div className="modalFoot"><button className="ghost" onClick={close}>Annuleren</button><button className="primary" disabled={!canSave} onClick={() => void save()}><Sparkles />Project maken en inrichten</button></div></>}</section></div>;
}
