import {useEffect,useRef,useState,type FormEvent} from 'react';
import {domainInUse,installSuffix,newSiteAddress} from './projectDomains';
import {ArrowUpRight,Blocks,Cloud,Droplet,ListChecks,MessagesSquare,ShoppingBag,BookOpen,Check,Columns3,Database,Download,Eye,EyeOff,Folder,Images,LayoutGrid,LoaderCircle,Plus,Search,Settings2,History,Star,X} from 'lucide-react';
import type {AppKind,ApplicationPhase,InstalledApplication} from '../electron/types';
import type {StateAction} from './ControlCenter';
import {effectiveLanguage,translateText} from './i18n';
import {applicationUpgrade,framework,needsNetwork,popularCards,requiredSpaceMiB,knownKind,needsLogin,sqlApp,wpApp,type CatalogCard,type CatalogView} from '../electron/catalog-options';
import './applications.css';
import {appDocumentation,appRequirements,recentlyChanged,spaceAvailable} from './appReadiness240';
import {HardDrive,RefreshCw,ShieldCheck,WifiOff,PackageCheck,Clock3} from 'lucide-react';

type Upgrade={current:string;target:string;admin:boolean;sameMajor:boolean};
type Task={project:Project;item:InstalledApplication;op:'remove'|'backup'|'clone'|'update';upgrade?:Upgrade};
const builtin=(kind:AppKind)=>['board','portfolio','knowledge'].includes(kind);
function OfficialGuide({kind,en}:{kind:AppKind;en:boolean}){
 const url=appDocumentation[kind];
 return url?<a className="ac-guide" href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"><BookOpen/>{en?'Official documentation':'Officiële documentatie'}<ArrowUpRight/></a>:null;
}
function Space({kind,en,free}:{kind:AppKind;en:boolean;free?:number}){
 const mb=requiredSpaceMiB(kind);
 if(!mb)return null;
 return <span className="ac-space" data-low={!spaceAvailable(kind,free)}><HardDrive/>{en?'Free space required: ':'Benodigde vrije ruimte: '}{mb} MiB{free!==undefined&&!spaceAvailable(kind,free)?(en?' · insufficient':' · onvoldoende'):''}</span>
}

const copy={
 addSite:'Nieuwe website of project toevoegen',newName:'Projectnaam',localName:'Lokale mapnaam',duplicate:'Deze website of map bestaat al. Kies een andere naam.',
 freshInfo:'Je kunt bij de installatie meteen een nieuw project aanmaken.',packageInfo:'LocalDeck controleert het installatiepakket en schakelt zo nodig lokale PHP-modules in.',
 shopLogin:'Meld je bij PrestaShop aan met je e-mailadres. De installatie kan enkele minuten duren.',
 cloudInfo:'Nextcloud gebruikt een apart Docker-volume met SQLite en een eigen lokaal adres. De eerste installatie vereist internet.',
 docker:'Start Docker Desktop met Linux-containers en Docker Engine 28 of hoger.',check:'Opnieuw controleren',
 shops:'Webwinkels',community:'Community',files:'Bestanden',
 joomlaText:'Bouw een website met menu’s, artikelen en meertalige inhoud.',
 drupalText:'Organiseer uitgebreide websites met eigen inhoudstypen, rollen en rechten.',
 forumText:'Start een forum met onderwerpen, gebruikersgroepen en moderatie.',
 shopText:'Beheer een webwinkel met producten, bestellingen en klanten.',
 cloudText:'Bewaar en deel bestanden via een eigen lokale cloud.',
 kanboardText:'Plan samen projecten met taakborden, deadlines en meerdere gebruikers.',
 catalog:'Catalogus',installed:'Geïnstalleerd',all:'Alles',search:'Zoek een toepassing…',none:'Geen toepassingen gevonden.',clear:'Filters wissen',
 cms:'Websites & blogs',design:'Portfolio',docs:'Documentatie',work:'Productiviteit',board:'Takenbord',knowledge:'Kennisbank',
 wpText:'Publiceer artikelen en pagina’s met een eigen WordPress-beheeromgeving.',portfolioText:'Laat je werk zien met een aanpasbare projectgalerij en contactlink.',
 knowledgeText:'Maak een doorzoekbare verzameling artikelen en veelgestelde vragen.',boardText:'Plan taken in drie kolommen. Je taken blijven in deze browser op dit adres.',
 static:'Zonder database',local:'Lokaal',install:'Installeren',website:'Website openen',admin:'Beheer openen',cancel:'Annuleren',close:'Sluiten',
 noSites:'Maak eerst een lokale website om toepassingen te installeren.',newSite:'Nieuwe website',privacy:'Schakel de privacymodus uit om toepassingen te beheren.',
 noApps:'Je hebt nog geen toepassingen geïnstalleerd.',browse:'Bekijk de catalogus',project:'Project',choose:'Kies een website',folder:'Nieuwe submap',title:'Sitenaam',
 user:'Gebruikersnaam',password:'Beheerderswachtwoord',email:'E-mailadres beheerder',min:'Minimaal 12 tekens',show:'Wachtwoord tonen',hide:'Wachtwoord verbergen',
 target:'Installatieadres',invalid:'Gebruik kleine letters, cijfers en streepjes.',inUse:'Deze submap wordt al gebruikt.',createDb:'Eigen database en gebruiker worden automatisch aangemaakt.',
 detail:'LocalDeck gebruikt het gecontroleerde pakket uit de cache of haalt het op bij WordPress.org.',safe:'Bestaande mappen worden nooit overschreven.',
 services:'Lokale diensten starten',unpack:'Pakket controleren en uitpakken',database:'Database koppelen',configure:'Toepassing inrichten',publish:'In project plaatsen',
 ready:'Installatie voltooid',original:'Installatieversie',failed:'De installatie is niet voltooid.',missing:'Dit project is niet meer beschikbaar.',exists:'Deze installatie staat al in dit project.',
 retry:'Probeer opnieuw',simulate:'Voor toepassingen is een lokale installatie van LocalDeck nodig.'
};
const projectSlug=(name:string)=>name.trim().toLowerCase().split('.')[0].normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').slice(0,40).replace(/^-+|-+$/g,'');
const appUrl=(project:Project,item:InstalledApplication)=>item.nextcloud?'http://127.0.0.1:'+item.nextcloud.port+'/':project.siteUrl+(item.root?'':item.slug+'/');
function Mark({entry}:{entry:CatalogCard}){
 const {kind}=entry;
 const Icon=({joomla:Blocks,drupal:Droplet,phpbb:MessagesSquare,prestashop:ShoppingBag,nextcloud:Cloud,kanboard:ListChecks,portfolio:Images,knowledge:BookOpen,board:Columns3} as Partial<Record<AppKind,typeof Images>>)[kind];
 const [failed,set]=useState(false);
 return <span aria-hidden="true" className={'ac-mark '+kind}>{!failed?<img src={entry.logo||'./app-logos/'+kind+'.png'} alt="" onError={()=>set(true)}/>:Icon?<Icon/>:<strong>{entry.name.slice(0,1)}</strong>}</span>;
}
interface Props{state:AppState;selected?:string;action:StateAction;create:()=>void;remove:(p:Project)=>void}
const detail=(reason:unknown)=>String(reason instanceof Error?reason.message:reason).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,'').split('\n')[0];
function Launch({project,item}:{project:Project;item:InstalledApplication}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function open(admin:boolean){
  if(busy)return;
  setBusy(true);setError('');
  try{await window.localdeck.openApplication(project.id,item.slug,admin)}
  catch(e){setError(detail(e))}
  finally{setBusy(false)}
 }
 return <div className="ac-launch">
  <button type="button" className="primary" disabled={busy} onClick={()=>void open(false)}><ArrowUpRight/>{copy.website}</button>
  {(needsLogin(item.kind)||!!item.adminPath)&&<button type="button" className="ghost" disabled={busy} onClick={()=>void open(true)}><Settings2/>{copy.admin}</button>}
  {error&&<p role="alert">{error}</p>}
 </div>
}
function Setup({state,selected,entry,action,close}:{state:AppState;selected?:string;entry:CatalogCard;action:StateAction;close:(done:boolean)=>void}){
 const en=state.settings.language==='en';
 const [version,setVersion]=useState(entry.version);
 const [online,isOnline]=useState(navigator.onLine);
 useEffect(()=>{
  const sync=()=>isOnline(navigator.onLine);
  window.addEventListener('online',sync);window.addEventListener('offline',sync);
  return ()=>{window.removeEventListener('online',sync);window.removeEventListener('offline',sync)};
 },[]);
 const kind=entry.kind,ref=useRef<HTMLDialogElement>(null),account=needsLogin(kind),cloud=kind==='nextcloud',sql=sqlApp(kind,entry.package?.mode);
 const [access,grant]=useState<import('../electron/types').PackageAccess>();
 const [restart,restartNeeded]=useState(false);
 const languages=wpApp(kind)||['grav','dokuwiki','piwigo','dolibarr','mediawiki'].includes(kind);
 const [language,setLanguage]=useState<'nl'|'en'>(languages&&effectiveLanguage(state.settings.language)==='nl'?'nl':'en');
 const sites=state.projects.filter(p=>!p.parentProjectId);
 const [id,choose]=useState(sites.find(p=>p.id===selected)?.id||(sites.length===0?'$new':sites.length===1?sites[0].id:''));
 const [siteTitle,name]=useState(''),[subfolder,folder]=useState<string>(entry.slug),[show,view]=useState(false);
 const [phase,setPhase]=useState<ApplicationPhase>(),[error,setError]=useState(''),[done,finish]=useState(false);
 const active=useRef(false);
 const fresh=id==='$new';
 const [projectName,setProjectName]=useState(''),[customSlug,setCustomSlug]=useState<string>(),[customTitle,setCustomTitle]=useState<string>();
 const [httpsPort,setHttpsPort]=useState<number|null>(null),[docker,ready]=useState<boolean>();
 const checkDocker=()=>{ready(undefined);void window.localdeck.nextcloudAvailable().then(ready,()=>ready(false))};
 useEffect(()=>{void window.localdeck.applicationHttps().then(setHttpsPort,()=>setHttpsPort(null));if(cloud)checkDocker()},[cloud]);
 const project=sites.find(p=>p.id===id);
 const slug=fresh?(customSlug??projectSlug(projectName)):subfolder;
 const title=fresh?(customTitle??projectName):siteTitle;
 const record=project?.installedApps?.find(app=>app.slug===slug);
 const domain=slug+installSuffix(state.settings);
 const duplicate=fresh&&(domainInUse(state.projects,domain)||state.projects.some(p=>
  p.name.toLowerCase()===projectName.trim().toLowerCase()||p.path.split(/[\\/]/).pop()?.toLowerCase()===slug||
  p.localAliases?.some(a=>a.domain.toLowerCase()===slug+'.local')));
 const reserved=/^(?:nul|prn|aux|con|com\d|lpt\d|phpmyadmin|cgi-bin|wp-admin|wp-includes|wp-content|server-status)$/i.test(slug)||fresh&&/^(localhost|localdeck|www|mysql|sys|admin|webmail|mailpit)$/i.test(slug);
 const valid=!reserved&&/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(slug);
 const http=state.services.find(s=>s.id==='apache')?.port||80;
 const url=project&&record?appUrl(project,record):!valid?'':fresh?newSiteAddress(domain,http,httpsPort):project?.siteUrl?project.siteUrl+slug+'/':'';
 const req240=appRequirements(state,{...entry,version},project?.phpVersion);
 const needsInternet=needsNetwork(entry,language,version);
 const canSubmit=(fresh?!!projectName.trim():!!project)&&!!title.trim()&&valid&&!duplicate&&!record&&(!cloud||docker)&&!req240.missing.length&&(online||!needsInternet);
 const steps:ApplicationPhase[]=sql?['services','unpack','database','configure','publish']:(account&&!cloud||kind==='package')?['services','unpack','configure','publish']:['services','configure','publish'];
 useEffect(()=>{
  const dialog=ref.current!;dialog.showModal();
  const off=window.localdeck.onApplicationPhase(current=>{if(active.current)setPhase(current)});
  return ()=>{off();dialog.close()};
 },[]);
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!canSubmit||active.current)return;
  const data=new FormData(event.currentTarget);
  const credentials=account?{username:String(data.get('username')).trim(),email:String(data.get('email')).trim(),password:String(data.get('password'))}:{};
  active.current=true;setPhase('services');setError('');
  try{
   const {next,access:details,restart:again}=await window.localdeck.installApplication({kind,catalogId:entry.id,packageSha:data.has('confirmPackage')?entry.package?.sha:undefined,locale:language,licenseAccepted:data.has('license'),version:String(data.get('version')||entry.version),projectId:id,slug,title:title.trim(),...credentials,...(fresh?{newProject:projectName.trim()}:{})});
   grant(details);restartNeeded(!!again);
   if(fresh){
    const added=next.projects.find(p=>p.domain===domain&&p.installedApps?.some(a=>a.root&&a.slug===slug));
    if(!added)throw Error(copy.missing);
    folder(slug);choose(added.id);
   }
   await action(async()=>next);
   finish(true);
  }catch(e){setError(detail(e))}
  finally{active.current=false;setPhase(undefined)}
 }
 return <dialog ref={ref} className="ac-setup" aria-labelledby="ac-title" onCancel={e=>{e.preventDefault();if(!active.current)close(done)}}>
  <div className="ac-head">
   <Mark entry={entry}/><div><small>{done?copy.ready:copy.install}</small><h2 id="ac-title">{entry.name}</h2></div>
   <button type="button" className="ghost" aria-label={copy.close} disabled={!!phase} onClick={()=>close(done)}><X/></button>
  </div>
  {done&&project&&record?<div className="ac-success">
   <Check/><h3 translate="no">{record.title}</h3><code>{url}</code>
   {restart&&<p role="alert">Start PHP en Apache opnieuw via Services.</p>}
   {entry.package&&<p>Bestanden geplaatst. Open de website om een eventuele eigen installatiewizard te voltooien.</p>}
   {access&&<details className="ac-access"><summary>Databasegegevens voor de wizard · alleen nu beschikbaar</summary>
     <p>Bewaar deze gegevens vóór het sluiten van dit venster.</p>
     <code translate="no">{access.host}:{access.port}<br/>{access.database}<br/>{access.dbUser}</code>
     <label>Databasewachtwoord<input readOnly value={access.dbPassword} type={show?'text':'password'} onFocus={e=>e.target.select()}/></label>
     <button className="ghost" type="button" onClick={()=>view(!show)}>{show?copy.hide:copy.show}</button>
   </details>}
   {record.database&&<span><Database/>{record.database.name}</span>}<Launch project={project} item={record}/>
  </div>:<form onSubmit={submit} autoComplete="off">
   {phase?<div className="ac-running" role="status" aria-live="polite">
    {steps.map((s,i)=><div key={s} className={phase===s?'now':''}>
     {i<steps.indexOf(phase)?<Check/>:s===phase?<LoaderCircle className="spin"/>:<span>{i+1}</span>}{copy[s]}
    </div>)}
   </div>:<>
    <div className="ac-fields">
     <label className={fresh?'ac-wide':''}>{copy.project}<select required value={id} onChange={e=>{choose(e.target.value);setError('')}}>
      <option value="">{copy.choose}</option>
      <option value="$new">{copy.addSite}</option>
      {sites.map(p=><option key={p.id} value={p.id} translate="no">{p.name}</option>)}
     </select></label>
     {!!req240.missing.length&&<p role="alert" className="ac-wide">Vereist voor deze website: {req240.missing.join(', ')}. Kies een ander project of wijzig de instellingen.</p>}
     {fresh&&<label>{copy.newName}<input autoFocus required value={projectName} onChange={e=>{setProjectName(e.target.value);setError('')}} maxLength={70}/></label>}
     <label>{fresh?copy.localName:copy.folder}<input value={slug} onChange={e=>{(fresh?setCustomSlug:folder)(e.target.value.toLowerCase());setError('')}} required spellCheck={false} aria-invalid={!!slug&&(!valid||duplicate||!!record)} maxLength={40}/></label>
     <label className="ac-wide">{copy.title}<input autoFocus={!fresh} required value={title} onChange={e=>(fresh?setCustomTitle:name)(e.target.value)} maxLength={kind==='prestashop'?64:120}/></label>
     {entry.package&&<div className="ac-wide ac-destination">
      <strong>Extern pakket · {entry.package.version}</strong>
      <code translate="no">{entry.package.source}</code>
      <details><summary>SHA-256</summary><code>{entry.package.sha}</code></details>
      <p>Na het uitpakken kan een eigen installatiewizard volgen.</p>
      <label className="ac-license"><input type="checkbox" name="confirmPackage" required/> Ik vertrouw de bron van dit pakket.</label>
     </div>}
     {entry.versions.length>1&&<label>Versie<select name="version" value={version} onChange={e=>setVersion(e.target.value)}>{entry.versions.map(v=><option key={v}>{v}</option>)}</select></label>}
     {languages&&<label className={entry.versions.length>1?'':'ac-wide'}>Installatietaal<select value={language} onChange={e=>setLanguage(e.target.value as 'nl'|'en')}><option value="nl">Nederlands</option><option value="en">English</option></select></label>}
     {kind==='moodle'&&<div className="ac-wide"><label className="ac-license"><input type="checkbox" name="license" required/> Ik ga akkoord met de Moodle-licentie (GNU GPL, moodledev.io/general/license).</label></div>}
     {account&&<>
      <label>{copy.user}<input name="username" required autoCapitalize="off" autoComplete="off" minLength={kind==='phpbb'?3:kind==='joomla'?2:1} maxLength={kind==='phpbb'?20:60} pattern={'[a-zA-Z0-9._@\\-]+'}/></label>
      <label>{copy.email}<input name="email" type="email" required autoComplete="off" maxLength={100}/></label>
      <label className="ac-wide">{copy.password}<span className="ac-password">
       <input name="password" type={show?'text':'password'} required autoComplete="new-password" minLength={12} maxLength={kind==='phpbb'?30:kind==='wordpress'?256:72} placeholder={copy.min}/>
       <button type="button" className="ghost" aria-label={show?copy.hide:copy.show} onClick={()=>view(!show)}>{show?<EyeOff/>:<Eye/>}</button>
      </span></label>
     </>}
    </div>
    <div className="ac-destination">
     <div><Folder/>{fresh&&!slug&&!projectName?copy.newName:reserved?'Mapnaam of adres niet beschikbaar.':!valid?copy.invalid:duplicate?copy.duplicate:record?copy.inUse:url?<code>{url}</code>:copy.choose}</div>
     {sql&&<div><Database/>{copy.createDb}</div>}
     <Space kind={entry.kind} en={en}/>
     {needsInternet&&!online&&<p role="alert">{en?'This selection requires internet. Connect or choose a cached package or language.':'Deze keuze vereist internet. Maak verbinding of kies een lokaal pakket of een andere taal.'}</p>}
     {req240.missing.length>0&&<p role="alert">{en?'This project requires: ':'Dit project vereist: '}{req240.missing.join(', ')}</p>}
     <p>{cloud?copy.cloudInfo:kind==='wordpress'?copy.detail:entry.php?copy.packageInfo:copy.safe}</p>
     {kind==='grav'&&<p>Gebruikersnaam: 3–16 kleine letters, cijfers, - of _.</p>}
     {kind==='osticket'&&<p>Kies een persoonlijke gebruikersnaam, niet admin of osticket.</p>}
     {kind==='opencart'&&<p>Gebruikersnaam: 3–20 tekens.</p>}
     {['moodle','dokuwiki'].includes(kind)&&<p>Gebruik kleine letters in je gebruikersnaam.</p>}
     {kind==='prestashop'&&<p>{copy.shopLogin}</p>}
     {cloud&&docker===false&&<div><p role="alert">{copy.docker}</p><button className="ghost" type="button" onClick={checkDocker}>{copy.check}</button></div>}
    </div>
    {error&&<p role="alert">{error}</p>}
    <div className="ac-footer">
     <button type="button" className="ghost" onClick={()=>close(false)}>{copy.cancel}</button>
     <button className="primary" type="submit" disabled={!canSubmit}><Download/>{copy.install}</button>
    </div>
   </>}
  </form>}
 </dialog>
}
export default function Applications({state,selected,action,create,remove}:Props){
 const [category,filter]=useState(''),[query,search]=useState(''),[page,tab]=useState('Catalogus'),[setup,show]=useState<CatalogCard>();
 useEffect(()=>{
  // The new-project wizard can also be opened while the catalog is mounted.
  try{
   const preset=window.sessionStorage.getItem('ld240.appCategory');
   if(preset==='cms'||preset==='shop'){
    window.sessionStorage.removeItem('ld240.appCategory');
    tab(copy.catalog);search('');
    filter(preset==='cms'?copy.cms:copy.shops);
    chooseMode('all');
   }
  }catch{/* No session storage: keep normal catalog navigation. */}
 });
 const [data,setData]=useState<CatalogView>(),[notice,say]=useState(''),[preview,peek]=useState<CatalogCard>();
 const [favorites,fav]=useState(()=>new Set((localStorage.getItem('applications.favorites')||'').split(',').filter(Boolean)));
 const [busy,working]=useState(false);
 const [pending,confirmAction]=useState<Task>();
 const [mode,chooseMode]=useState<'popular'|'recent'|'cached'|'compatible'|'all'>('popular');
 const [online,isOnline]=useState(navigator.onLine);
 const en=state.settings.language==='en';
 const t=(nl:string,english:string)=>en?english:nl;
 const locale=effectiveLanguage(state.settings.language);
 useEffect(()=>{
  const sync=()=>isOnline(navigator.onLine);
  window.addEventListener('online',sync);window.addEventListener('offline',sync);
  return ()=>{window.removeEventListener('online',sync);window.removeEventListener('offline',sync)};
 },[]);
 const projects=state.projects.filter(p=>!p.parentProjectId);
 const apps=projects.flatMap(p=>(p.installedApps||[]).filter(a=>knownKind(a.kind)).map(item=>({project:p,item})));
 const refresh=async()=>{try{setData(await window.localdeck.catalog())}catch(e){say(detail(e))}};
 useEffect(()=>window.localdeck.onCatalog?.(()=>void refresh()),[]);
 async function checkVersions(){
  working(true);
  try{
   const next=await window.localdeck.refreshCatalog();
   await refresh();say(next.unreachable?t('De versiebron is niet bereikbaar. De vorige catalogus blijft actief.','Version source unavailable. The previous catalog remains active.'):t('Catalogus gecontroleerd. Bestaande websites zijn niet gewijzigd.','Catalog checked. No existing sites have been changed.'));
  }catch(e){say(detail(e))}finally{working(false)}
 }
 useEffect(()=>{void refresh();const update=()=>{void refresh()};window.addEventListener('focus',update);return()=>window.removeEventListener('focus',update)},[]);
 const updates=page==='Updates',installed=page===copy.installed||updates,history=page==='Geschiedenis';
 const cards=data?.cards||[],active=cards.filter(c=>!c.hidden);
 const lookup=(i:InstalledApplication):CatalogCard=>cards.find(c=>c.id===i.catalogId)||(i.kind!=='package'?cards.find(c=>c.id===i.kind):undefined)||({
  id:i.catalogId||i.slug,kind:i.kind,name:i.packageName||i.title,slug:i.slug,category:'Archief',description:'',version:i.version,versions:[i.version],cached:false,size:0,hidden:true
 });
 const needle=query.trim().toLowerCase();
 const accepts=(c:CatalogCard,extra='')=>(!category||c.category===category)&&[c.name,c.category,c.description,extra].some(s=>translateText(s,locale).toLowerCase().includes(needle));
 const recent=recentlyChanged(data);
 const popular=page===copy.catalog&&mode==='popular'&&!category&&!needle;
 const ready=(card:CatalogCard)=>!appRequirements(state,card).missing.length&&spaceAvailable(card.kind,data?.freeBytes);
 const visible=(popular?popularCards(active):active).filter(c=>{
  if(!accepts(c))return false;
  if(page==='Favorieten')return favorites.has(c.id);
  if(mode==='recent')return recent.has(c.id);
  if(mode==='cached')return !needsNetwork(c,state.settings.language);
  if(mode==='compatible')return c.kind!=='nextcloud'&&ready(c);
  return true;
 });
 if(mode==='recent')visible.sort((a,b)=>(recent.get(b.id)||0)-(recent.get(a.id)||0));
 const observed=new Map(data?.observed?.map(row=>[row.projectId+':'+row.slug,row.version]));
 const installedApps=apps.map(({project,item})=>{
  const card=lookup(item),detected=observed.get(project.id+':'+item.slug);
  const current=detected||item.version,plan=applicationUpgrade(card,current);
  return {project,item,card,detected,upgrade:plan?{...plan,current}:undefined};
 });
 const updateCount=installedApps.filter(a=>a.upgrade).length;
 const shown=installedApps.filter(a=>(!updates||a.upgrade)&&accepts(a.card,a.project.name+' '+a.item.title+' '+a.item.slug));
 const reset=()=>{filter('');search('');chooseMode('popular')};
 const star=(id:string)=>{const ids=new Set(favorites);if(!ids.delete(id))ids.add(id);fav(ids);localStorage.setItem('applications.favorites',[...ids].join(','))};
 async function command(op:string,args:Record<string,string>={}){
  if(busy)return;working(true);say(op==='update'?t('Herstelpunt maken en controleren…','Creating and verifying a restore point…'):t('Bezig…','Working…'));
  try{
   const result=await window.localdeck.catalogTask({op,...args});
   if(result.next)await action(async()=>result.next!);
   say(result.message);confirmAction(undefined);await refresh();
  }catch(e){say(detail(e))}finally{working(false)}
 }
 if(state.settings.privacyMode||state.settings.simulationMode)return <div className="ac-blank">{state.settings.privacyMode?copy.privacy:copy.simulate}</div>;
 return <div className={popular?'ac ac-popular':'ac'}>
  <div className="ac-tools">
   <div className="ac-tabs">{[copy.catalog,'Favorieten',copy.installed,'Updates','Geschiedenis'].map(v=><button type="button" key={v} aria-pressed={page===v} onClick={()=>{tab(v);reset()}}>
    {v===copy.installed?<Folder/>:v===copy.catalog?<LayoutGrid/>:v==='Favorieten'?<Star/>:v==='Updates'?<RefreshCw/>:<History/>}{v}
    <small data-update={v==='Updates'&&updateCount>0}>{v===copy.installed?apps.length:v===copy.catalog?active.length:v==='Favorieten'?active.filter(c=>favorites.has(c.id)).length:v==='Updates'?updateCount:data?.history.length||0}</small>
   </button>)}</div>
   <button className="ghost" disabled={busy} onClick={()=>void command('import')}><Download/>ZIP importeren</button>
  </div>
  {notice&&<div className="ac-blank" role="status">{notice}{!busy&&<button className="ghost" aria-label={copy.close} onClick={()=>say('')}><X/></button>}</div>}
  {!online&&<div className="ac-banner"><WifiOff/><div><b>{t('Offline modus','Offline mode')}</b><p>{t('Gebruik lokale pakketten of importeer een gecontroleerde ZIP. Online versiecontrole is nu niet beschikbaar.','Use local packages or import a verified ZIP. Online version checks are unavailable.')}</p></div></div>}
  {updates&&<div className="ac-banner"><ShieldCheck/><div><b>{t('Jij beslist per website','You decide per site')}</b>
    <p>{t('Vergelijk met de goedgekeurde catalogus. Waar mogelijk lezen we de versie uit lokale bestanden, anders gebruiken we de installatieversie. Wijzigingen voer je zelf uit na de gecontroleerde back-up.','Compare against the approved catalog. We read local version markers when possible, otherwise we use the installation record. You apply changes yourself after a verified backup.')}</p></div>
    <button className="ghost" disabled={busy} onClick={()=>online?void checkVersions():void refresh()}><RefreshCw/>{t('Opnieuw controleren','Recheck')}</button></div>}
  {history?<div className="ac-log">{data?.history.length?data.history.map((e,i)=><div key={i}><strong>{e.name} · {e.version}</strong><span translate="no">{e.title}</span><span>{e.action} · {new Date(e.date).toLocaleString()}</span></div>):<p>Nog geen activiteiten.</p>}</div>:<>
   <div className="ac-filters">
    <label className="ac-search"><Search/><input type="search" aria-label={copy.search} placeholder={copy.search} value={query} onChange={e=>search(e.target.value)}/></label>
    {page===copy.catalog&&<>
     <button type="button" aria-pressed={popular} onClick={reset}>Populair</button>
     <button type="button" aria-pressed={mode==='recent'} onClick={()=>{chooseMode('recent');filter('')}}><Clock3/>{t('Recent bijgewerkt','Recently updated')}</button>
     <button type="button" aria-pressed={mode==='cached'} onClick={()=>{chooseMode('cached');filter('')}}><PackageCheck/>{t('Offline beschikbaar','Available offline')}</button>
     <button type="button" aria-pressed={mode==='compatible'} onClick={()=>{chooseMode('compatible');filter('')}}><Check/>{t('Compatibel','Compatible')}</button>
    </>}
    <select aria-label={t('Categorie','Category')} value={category} onChange={event=>{filter(event.currentTarget.value);if(mode==='popular')chooseMode('all')}}>
     <option value="">{t('Alle categorieën','All categories')}</option>
     {[...new Set((installed?installedApps.map(a=>a.card):active).map(c=>c.category))].map(group=><option key={group} value={group}>{group}</option>)}
    </select>
    {(category||query||mode!=='popular')&&<button type="button" onClick={reset} title={copy.clear} aria-label={copy.clear}><X/></button>}
   </div>
   {(page===copy.catalog||updates)&&<div className="ac-status">
    <span>{data?.unreachable?t('Versiebron niet bereikbaar','Version source unavailable'):data?.checked?t('Catalogus gecontroleerd','Catalog checked')+' · '+new Date(data.checked).toLocaleString(en?'en-GB':'nl-NL'):t('Lokale catalogus','Local catalog')}{data?.freeBytes!==undefined?' · '+Math.floor(data.freeBytes/1024**3)+' GiB '+t('vrij','free'):''}</span>
    <label className="ac-auto"><input type="checkbox" checked={state.settings.autoCatalogSync===true} disabled={busy}
     onChange={event=>{const autoCatalogSync=event.currentTarget.checked;void action(()=>window.localdeck.updateSettings({autoCatalogSync}))}}/>
     {t('Catalogus automatisch synchroniseren met LocalDeck.nl','Automatically sync catalog with LocalDeck.nl')}
    </label>
    {page===copy.catalog&&<button className="ghost" type="button" disabled={busy||!online} onClick={()=>void checkVersions()}>Nu controleren</button>}
   </div>}
   {!projects.length&&<div className="ac-blank">{copy.freshInfo}<button type="button" className="primary" onClick={create}><Plus/>{copy.newSite}</button></div>}
   {installed&&apps.length===0?<div className="ac-blank">{copy.noApps}<button className="ghost" onClick={()=>{tab(copy.catalog);reset()}}>{copy.browse}</button></div>
   :!(installed?shown:visible).length?<div className="ac-blank">{!data?'Laden…':updates&&!updateCount?t('Geen nieuwere versies gevonden in deze catalogus.','No newer versions found in this catalog.'):mode==='recent'&&!recent.size?t('Geen nieuwe catalogusversies geregistreerd in de afgelopen 30 dagen.','No catalog version changes recorded in the last 30 days.'):page==='Favorieten'&&!favorites.size?'Klik op het sterretje bij een toepassing om deze hier te bewaren.':copy.none}{(query||category||mode!=='popular')&&<button className="ghost" onClick={reset}>{copy.clear}</button>}</div>
   :<div className="ac-grid">
   {!installed?visible.map(item=>{
    const {kind}=item,requirements=appRequirements(state,item);
    return <article className="ac-card" key={item.id}>
     <div className="ac-head"><Mark entry={item}/><div><small>{item.category}</small><h2>{item.name}</h2></div>
      <button className="ac-star" aria-label={t('Favoriet: ','Favorite: ')+item.name} aria-pressed={favorites.has(item.id)} onClick={()=>star(item.id)}><Star/></button>
     </div>
     <p>{item.description}</p>
     {item.latest&&<small>{item.latest} {t('gevonden · nog niet vrijgegeven voor deze installatie','found · not approved for this installation yet')}</small>}
     {kind==='symfony'&&<small>Symfony {item.version.split('.').slice(0,2).join('.')}.x · versienummer hieronder is van het projectsjabloon</small>}
     <div className="ac-meta requirements240">
      <strong translate="no">{item.version}</strong>
      <span>{requirements.docker?'Docker 28+ · SQLite':[requirements.preferred?'PHP '+requirements.preferred:'',requirements.mysql?'MySQL':copy.static].filter(Boolean).join(' · ')}</span>
      <small data-warn={!!requirements.missing.length||requirements.docker}>{requirements.missing.length?t('Vereist: ','Requires: ')+requirements.missing.join(', '):requirements.docker?t('Docker wordt bij installatie gecontroleerd','Docker is checked during setup'):t('Vereiste versies aanwezig','Required versions available')}</small>
      <Space kind={kind} en={en} free={data?.freeBytes}/>
      <div className="ac-chipline">
       {recent.has(item.id)&&<span><Clock3/>{t('Bijgewerkt','Updated')}</span>}
       {!needsNetwork(item,state.settings.language)?<span><PackageCheck/>{builtin(kind)?t('Ingebouwd','Built in'):t('Lokaal pakket','Local package')}</span>:
        <span><Cloud/>{t('Internet nodig','Internet required')}</span>}
      </div>
     </div>
     <div className="ac-bottom">
      <button className="ghost" onClick={()=>peek(item)}>Details</button>
      <button className="primary" type="button" disabled={busy||!ready(item)} onClick={()=>show(item)}><Download/>{copy.install}</button>
     </div>
    </article>
   }):shown.map(({item,project,card,upgrade,detected})=>{
    const cloneable=!card.hidden&&['wordpress','portfolio','knowledge','board'].includes(item.kind);
    return <article className="ac-card" key={project.id+':'+item.slug}>
    <div className="ac-head"><Mark entry={card}/><div><small>{card.name} · <span translate="no">{project.name}</span></small><h2 translate="no">{item.title}</h2></div></div>
    <div className="ac-meta">
     <code>{appUrl(project,item)}</code>
     {item.database&&<span><Database/>{item.database.name}</span>}
     <span>{detected?t('Versie op schijf','Version on disk'):framework(item.kind)?t('Sjabloon bij installatie','Original template'):copy.original} {detected||item.version}</span>
     {card.hidden&&<span>Niet meer in de catalogus</span>}
     {upgrade&&<div className="ac-update">
       <strong>{upgrade.current} → {upgrade.target}</strong>
       <small>{!upgrade.sameMajor?t('Nieuwe hoofdversie · controleer de migratiehandleiding','New major release · review the migration guide'):t('Nieuwere catalogusversie','Newer catalog version')}</small>
       {item.nextcloud?<p>{t('Maak eerst een afzonderlijke back-up van het Docker-volume.','Back up the Docker volume separately first.')}</p>:
        <button className="primary" disabled={busy} onClick={()=>{say('');confirmAction({project,item,op:'update',upgrade})}}><ShieldCheck/>{t('Update voorbereiden','Prepare update')}</button>}
     </div>}
     <OfficialGuide kind={item.kind} en={en}/>
    </div>
    <Launch project={project} item={item}/>
    <div className="ac-launch">
     {!item.nextcloud&&<button className="ghost" disabled={busy} onClick={()=>void command('backup',{id:project.id,slug:item.slug})}>Back-up</button>}
     {cloneable&&<button className="ghost" disabled={busy} onClick={()=>confirmAction({project,item,op:'clone'})}>Klonen</button>}
     <button className="ghost" disabled={busy} onClick={()=>item.root?remove(project):confirmAction({project,item,op:'remove'})}>{item.root?'Website verwijderen':'Verwijderen'}</button>
    </div>
   </article>})}
  </div>}
  </>}
  {preview&&<Info card={preview} en={en} free={data?.freeBytes} canInstall={ready(preview)&&!busy} close={()=>peek(undefined)} install={()=>{peek(undefined);show(preview)}} cache={()=>{void command('cache',{kind:preview.kind,id:preview.id});peek(undefined)}}/>}
  {pending&&<ConfirmTask en={en} task={pending} notice={notice} busy={busy} close={()=>confirmAction(undefined)} run={(target)=>void command(pending.op,{id:pending.project.id,slug:pending.item.slug,...(pending.upgrade?{target:pending.upgrade.target,current:pending.upgrade.current,consent:'backup-and-review'}:{target})})}/>}
  {setup&&<Setup state={state} selected={selected} entry={setup} action={action} close={done=>{show(undefined);if(done){tab(copy.installed);reset();void refresh()}}}/>}
 </div>
}
function Info({card,close,install,cache,en,free,canInstall}:{card:CatalogCard;close:()=>void;install:()=>void;cache:()=>void;en:boolean;free?:number;canInstall:boolean}){
 const ref=useRef<HTMLDialogElement>(null);
 const [image,setImage]=useState(card.screenshot);
 useEffect(()=>{if(!card.screenshot)void window.localdeck.catalogPreview(card.kind).then(setImage).catch(()=>{})},[card]);
 useEffect(()=>ref.current?.showModal(),[]);
 return <dialog ref={ref} className="ac-setup" onCancel={close}>
  <div className="ac-head"><Mark entry={card}/><div><small>{card.category}</small><h2>{card.name} · {card.version}</h2></div><button className="ghost" onClick={close}><X/></button></div>
  <div className="ac-success">
   {image&&<img className="ac-shot" src={image} alt={card.name}/>}
   <p>{card.description}</p>
   {card.package&&<code translate="no">{card.package.source}</code>}
   <div className="ac-destination">
    <strong>{card.kind==='nextcloud'?'Docker Desktop 28+':card.php?'PHP '+card.php+(sqlApp(card.kind,card.package?.mode)?' · MySQL':en?' · No database':' · Zonder database'):'LocalDeck'}</strong>
    <span>{card.size?Math.ceil(card.size/1048576)+' MiB · ':''}{card.cached?'Lokaal beschikbaar':'Download bij installatie'}</span>
    <Space kind={card.kind} en={en} free={free}/>
    {framework(card.kind)&&<p>{en?'Composer needs internet to fetch dependencies even when the template is cached.':'Composer vereist internet voor afhankelijkheden, ook bij een lokaal sjabloon.'}</p>}
    {wpApp(card.kind)&&!card.dutchCached&&<p>{en?'The Dutch translation is not cached yet.':'Het Nederlandse taalpakket is nog niet lokaal opgeslagen.'}</p>}
    <p>{copy.safe}</p>
   </div>
   <OfficialGuide kind={card.kind} en={en}/>
   <div className="ac-footer">{card.size>0&&<button className="ghost" onClick={cache}>{card.cached?'Pakket controleren':framework(card.kind)?en?'Cache template':'Sjabloon opslaan':'Offline opslaan'}</button>}<button className="primary" disabled={!canInstall} onClick={install}>{copy.install}</button></div>
  </div>
 </dialog>
}
function ConfirmTask({task,run,close,notice,busy,en}:{task:Task;run:(name:string)=>void;close:()=>void;notice:string;busy:boolean;en:boolean}){
 const ref=useRef<HTMLDialogElement>(null),[target,set]=useState(''),clone=task.op==='clone',remove=task.op==='remove';
 const [agreed,agree]=useState(false),t=(nl:string,english:string)=>en?english:nl;
 const plan=task.upgrade;
 useEffect(()=>ref.current?.showModal(),[]);
 return <dialog ref={ref} className="ac-setup" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
  <form onSubmit={e=>{e.preventDefault();if(!busy&&(!plan||agreed))run(target)}}>
   <h2 translate="no">{task.item.title} · {task.project.name}</h2>
   <code>{appUrl(task.project,task.item)}</code>
   {clone?<div className="ac-fields"><label className="ac-wide">Nieuwe projectmap<input required pattern="[a-z0-9][a-z0-9-]*" maxLength={40} value={target} onChange={e=>set(e.target.value)}/></label></div>:remove?<><p>De toepassingsmap en eventuele eigen database worden na een back-up verwijderd. Bij Nextcloud wordt ook het Docker-volume met alle documenten definitief gewist zonder back-up.</p><label><input type="checkbox" required/> Definitief verwijderen</label></>:plan&&<>
    <div className="ac-destination">
     <strong>{plan.current} → {plan.target}</strong>
     <p>{t('LocalDeck kopieert en controleert de toepassingsmap en de eventuele eigen MySQL-database. Je website wordt niet automatisch gewijzigd.','LocalDeck copies and verifies the application folder and any dedicated MySQL database. Your website will not be modified automatically.')}</p>
     <p>{plan.admin?t('Daarna opent het beheer. Controleer de versie en rond de update daar zelf af.','Administration will open next. Verify the version and complete the update there.'):t('Voer de migratie zelf uit volgens de documentatie van de uitgever.','Follow the publisher’s documentation to perform the migration yourself.')}</p>
     <OfficialGuide kind={task.item.kind} en={en}/>
    </div>
    <label className="ac-confirm"><input required type="checkbox" checked={agreed} disabled={busy} onChange={e=>agree(e.target.checked)}/>{t('Ik wil deze update voor dit project voorbereiden.','I want to prepare this update for this project.')}</label>
   </>}
   {notice&&<p role="status">{notice}</p>}
   <div className="ac-footer"><button type="button" className="ghost" disabled={busy} onClick={close}>Annuleren</button><button className="primary" disabled={busy||!!plan&&!agreed}>{clone?'Klonen':remove?'Verwijderen':plan?.admin?t('Back-up en beheer openen','Back up and open admin'):t('Back-up maken en controleren','Create and verify backup')}</button></div>
  </form>
 </dialog>
}
