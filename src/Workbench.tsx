import {useEffect,useMemo,useRef,useState} from 'react';
import {ArrowUp,Braces,ChevronRight,Code2,Database,ExternalLink,Eye,FilePlus2,FileText,Folder,GitCompareArrows,Globe2,Play,RefreshCw,Save,Search,Square,Terminal,X} from 'lucide-react';
import './workbench.css';

type Props={state:AppState;projectId:string;tool:'editor'|'servers'};
type Translator=(nl:string,en:string)=>string;
type Tools={t:Translator;id:string;projectKey:string;name:string};
type Entry={file:string;name:string;kind:'dir'|'file'|'db'};
type Draft={file:string;rev:string;base:string;text:string};
type Hit={file:string;line:number;snippet:string;rev:string};
type Delta={kind:'add'|'remove';line:number;value:string};
type Status={installed:Record<string,string>;optional:string;entries:string[];sqlites:string[];run:null|{running:boolean;port:number;engine:string;message:string;pid:number};truncated:boolean};
type SqlInfo={path:string;tables:string[];columns:string[];rows:string[][]};
type Lint={ok:boolean;engine:string;message?:string};
type Viewport='desktop'|'tablet'|'mobile';
// Keep unsaved tabs in memory only, even when switching projects or tools.
const drafts=new Map<string,Draft[]>();
export function discardDrafts(ids:string[]){
 for(const key of drafts.keys())if(ids.some(id=>key.startsWith(id+':')))drafts.delete(key);
}
const errorText=(e:unknown)=>String(e instanceof Error?e.message:e).replace(/^Error invoking remote method '[^']+': (Error: )?/i,'');
function useJob(id:string){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),lock=useRef(false);
 const call=(action:string,data:Record<string,unknown>={})=>window.localdeck.studio('workbench',{...data,action,projectId:id});
 const run=async(fn:()=>Promise<void>)=>{
  if(lock.current)return;
  lock.current=true;setBusy(true);setError('');
  try{await fn()}catch(err){setError(errorText(err))}finally{setBusy(false);lock.current=false}
 };
 return {call,run,busy,error};
}
function tokens(text:string){
 if(text.length>90000)return text+'\n';
 const pieces=text.split(/(\/\/[^\n]*|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\$[\w]+|<\/?[\w:-]+|\b(?:function|echo|class|const|let|var|interface|export|import|public|protected|private|return|if|else|throw|new|true|false|null|async|await|extends|use|namespace|foreach|while|for)\b|\b\d+(?:\.\d+)?\b)/g);
 if(pieces.length>22000)return text+'\n';
 return <>{pieces.map((p,i)=>i%2?<span key={i} className={'wb-syn-'+(/^\/|^<!--/.test(p)?'comment':/^["']/.test(p)?'value':/^\$|^\d/.test(p)?'var':'tag')}>{p}</span>:p)}{'\n'}</>;
}
const emptyDraft:Draft={file:'',rev:'',text:'',base:''};
const parent=(s:string)=>s.split('/').slice(0,-1).join('/');
function Editor({t,id,projectKey,name}:Tools){
 const {call,run,busy,error}=useJob(id);
 const [tabs,setTabs]=useState<Draft[]>(()=>drafts.get(projectKey)||[]);
 const [active,setActive]=useState(tabs[0]?.file||'');
 const doc=tabs.find(d=>d.file===active)||emptyDraft;
 const [lint,setLint]=useState<Lint|null>(null);
 const [viewport,setViewport]=useState<Viewport>('desktop');
 const [dir,setDir]=useState(parent(doc.file)),[entries,setEntries]=useState<Entry[]>([]),[limited,setLimited]=useState(false);
 const [find,setFind]=useState(''),[replacement,setReplacement]=useState(''),[hits,setHits]=useState<Hit[]|null>(null),[newName,setNewName]=useState('');
 const [creating,setCreating]=useState(false),[showView,setShowView]=useState(false),[preview,setPreview]=useState(''),[diff,setDiff]=useState<{lines:Delta[];truncated:boolean}|null>(null),[banner,setBanner]=useState('');
 const area=useRef<HTMLTextAreaElement>(null),paint=useRef<HTMLPreElement>(null);
 const mounted=useRef(false);
 useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[]);
 const dirty=doc.text!==doc.base;
 const highlighted=useMemo(()=>tokens(doc.text),[doc.text]);
 function sync(all:Draft[],file:string){
  if(!mounted.current)return;
  setTabs(all);setActive(file);setBanner('');setDiff(null);
  const pending=all.filter(d=>d.text!==d.base);
  if(pending.length)drafts.set(projectKey,pending);else drafts.delete(projectKey);
 }
 function saves(next:Draft){
  sync(tabs.some(d=>d.file===next.file)?tabs.map(d=>d.file===next.file?next:d):[...tabs,next],next.file);
 }
 function close(item:Draft){
  if(item.text!==item.base&&!window.confirm(t('Wijzigingen verwerpen in ','Discard changes in ')+item.file+'?'))return;
  const remaining=tabs.filter(d=>d!==item);
  sync(remaining,item===doc?remaining.at(-1)?.file||'':active);
 }
 function checkRoom(){
  if(tabs.length>=12)throw Error(t('Sluit eerst een tabblad (maximaal 12).','Close a tab first (maximum 12).'));
 }
 async function list(folder:string){
  const res=await call('list',{dir:folder});setDir(folder);setEntries(res.items);setLimited(res.truncated);setHits(null);
 }
 useEffect(()=>{void run(()=>list(dir))},[id]);
 useEffect(()=>{
  setLint(null);
  if(!/\.(?:json|phtml|php[34578]?)$/i.test(doc.file))return;
  let valid=true;
  const timer=setTimeout(()=>void call('lint',{file:doc.file,text:doc.text})
   .then((r:Lint)=>{if(valid)setLint(r)})
   .catch(err=>{if(valid)setLint({ok:false,engine:'Lint',message:errorText(err)})}),650);
  return ()=>{valid=false;clearTimeout(timer)};
 },[doc.file,doc.text,id]);
 useEffect(()=>{
  if(area.current){area.current.scrollTop=0;area.current.scrollLeft=0}
 },[doc.file]);
 const select=(at:number,length:number)=>requestAnimationFrame(()=>{
  const el=area.current;if(!el||at<0)return;
  el.focus();el.setSelectionRange(at,at+length);
  el.scrollTop=Math.max(0,(el.value.slice(0,at).split('\n').length-3)*20);
 });
 async function load(file:string,match?:string,reload=false){
  const tab=tabs.find(d=>d.file===file);
  if(!tab)checkRoom();
  if(reload&&tab&&tab.text!==tab.base&&!window.confirm(t('Wijzigingen verwerpen en opnieuw laden?','Discard changes and reload?')))return;
  const r=tab&&!reload?tab:await call('read',{file});
  saves(tab&&!reload?tab:{file,text:r.text,base:r.text,rev:r.rev});setCreating(false);
  if(match)select(r.text.indexOf(match),match.length);
 }
 async function create(){
  if(!newName.trim())return;
  const file=(dir?dir+'/':'')+newName.trim();
  if(tabs.some(d=>d.file===file))throw Error(t('Dit bestand is al geopend.','This file is already open.'));
  checkRoom();
  const r=await call('create',{file,text:''});saves({file,text:r.text,base:r.text,rev:r.rev});
  setCreating(false);setNewName('');await list(dir);
 }
 async function renderPreview(size:Viewport=viewport){
  if(!mounted.current)return;
  setViewport(size);
  setShowView(true);setPreview('');
  const image=await window.localdeck.studio('overview',{action:'preview',projectId:id,viewport:size});
  setPreview(image);
 }
 const save=()=>run(async()=>{
  if(!doc.file||!dirty)return;
  const r=await call('write',{file:doc.file,text:doc.text,rev:doc.rev});
  saves({...doc,text:r.text,base:r.text,rev:r.rev});setBanner(t('Opgeslagen','Saved'));
  if(showView)await renderPreview();
 });
 const count=find&&doc.file?doc.text.split(find).length-1:0;
 const findNext=()=>{
  const el=area.current;if(!el||!find)return;
  const start=doc.text.indexOf(find,el.selectionEnd);select(start<0?doc.text.indexOf(find):start,find.length);
 };
 const replace=(all:boolean)=>{
  if(!find||!count)return;
  let text:string;
  if(all){
   if(doc.text.length+count*(replacement.length-find.length)>512*1024){setBanner(t('Resultaat is te groot.','Result too large.'));return}
   text=doc.text.split(find).join(replacement);
  }else{
   const pos=area.current?.selectionStart||0;
   let at=doc.text.indexOf(find,pos);if(at<0)at=doc.text.indexOf(find);
   text=doc.text.slice(0,at)+replacement+doc.text.slice(at+find.length);
   select(at,replacement.length);
  }
  saves({...doc,text});
 };
 return <div className="wb">
  <div className="wb-bar">
   <strong><Code2/>Website Studio · {name}</strong>
   <button disabled={busy} onClick={()=>void run(()=>call('terminal'))}><Terminal/>{t('Terminal openen','Open terminal')}</button>
   <button disabled={busy||!doc.file||dirty} title={t('Vergelijk het opgeslagen bestand met Git HEAD','Compare the saved file with Git HEAD')} onClick={()=>void run(async()=>setDiff((await call('git',{file:doc.file})).summary))}><GitCompareArrows/>Git</button>
   <button className={showView?'selected':''} disabled={busy} onClick={()=>showView?setShowView(false):void run(renderPreview)}><Eye/>{t('Voorbeeld','Preview')}</button>
   <button className="accent" disabled={busy||!dirty} onClick={()=>void save()}><Save/>{t('Opslaan','Save')}</button>
  </div>
  {error&&<p role="alert" className="wb-error">{error}</p>}
  {tabs.length>0&&<div className="wb-tabs" aria-label={t('Geopende bestanden','Open files')}>
   {tabs.map(d=><div key={d.file} className={d===doc?'active':''}>
    <button disabled={busy} aria-pressed={d===doc} onClick={()=>void run(()=>load(d.file))} title={d.file}>{d.text!==d.base?'● ':''}{d.file.split('/').pop()}</button>
    <button disabled={busy} aria-label={t('Sluiten: ','Close: ')+d.file} onClick={()=>close(d)}><X/></button>
   </div>)}
  </div>}
  <div className="wb-find">
   <input aria-label={t('Zoeken','Find')} placeholder={t('Zoek letterlijk…','Find text…')} value={find} onChange={e=>{setFind(e.target.value);setHits(null)}} onKeyDown={e=>{if(e.key==='Enter')findNext()}}/>
   <button disabled={!count} onClick={findNext}>{count} · {t('Volgende','Next')}</button>
   <button disabled={busy||!find.trim()} onClick={()=>void run(async()=>{const r=await call('search',{query:find});setHits(r.hits);setLimited(r.truncated)})}><Search/>{t('In project','In project')}</button>
   <input aria-label={t('Vervanging','Replacement')} value={replacement} placeholder={t('Vervangen door…','Replace with…')} onChange={e=>setReplacement(e.target.value)}/>
   <button disabled={busy||!count} onClick={()=>replace(false)}>{t('Vervang','Replace')}</button>
   <button disabled={busy||!count} onClick={()=>replace(true)}>{t('Alle in bestand','All in file')}</button>
  </div>
  <div className={'wb-layout'+(showView?' split':'')}>
   <div className="wb-tree">
    <div className="wb-tools">
     <button title={t('Map omhoog','Go up')} disabled={busy||(!dir&&!hits)} onClick={()=>void run(()=>list(hits?dir:parent(dir)))}><ArrowUp/></button>
     <small title={dir||'/'}>{hits?t('Resultaten','Results'):dir||'/'}</small>
     <button title={t('Nieuw bestand','New file')} disabled={busy} onClick={()=>setCreating(!creating)}><FilePlus2/></button>
     <button title={t('Ververs','Refresh')} disabled={busy} onClick={()=>void run(()=>list(dir))}><RefreshCw/></button>
    </div>
    {creating&&<form className="wb-add" onSubmit={e=>{e.preventDefault();void run(create)}}><input placeholder="index.php" aria-label={t('Bestandsnaam','File name')} value={newName} onChange={e=>setNewName(e.target.value)}/><button disabled={busy||!newName.trim()}>+</button></form>}
    {hits?hits.map(h=><button className="wb-hit" key={h.file} disabled={busy} onClick={()=>void run(()=>load(h.file,find))}><b>{h.file}:{h.line}</b><small>{h.snippet}</small></button>):
     entries.map(e=><button key={e.file} className={'wb-entry '+(doc.file===e.file?'selected':'')} title={e.kind==='db'?t('Open via Servers → SQLite','Open via Servers → SQLite'):e.file} disabled={busy||e.kind==='db'} onClick={()=>void run(()=>e.kind==='dir'?list(e.file):load(e.file))}>
      {e.kind==='dir'?<Folder/>:e.kind==='db'?<Database/>:<FileText/>}<span>{e.name}</span>{e.kind==='dir'&&<ChevronRight/>}
     </button>)}
    {!(hits||entries).length&&<p>{busy?'…':t('Geen resultaten','No results')}</p>}
    {limited&&<p>{t('Limiet bereikt. Verfijn je zoekopdracht.','Limit reached. Refine your search.')}</p>}
   </div>
   <div className="wb-code">
    <div className="wb-tools">
     <small title={doc.file}>{dirty?'● ':''}{doc.file||t('Open een codebestand','Open a source file')}</small>
     {banner&&<em>{banner}</em>}
     {doc.file&&<button disabled={busy} title={t('Opnieuw van schijf laden','Reload from disk')} onClick={()=>void run(()=>load(doc.file,undefined,true))}><RefreshCw/></button>}
    </div>
    {doc.file?<div className="wb-buffer">
     <pre ref={paint} aria-hidden>{highlighted}</pre>
     <textarea aria-label={doc.file} ref={area} spellCheck={false} autoCorrect="off" autoCapitalize="off" readOnly={busy} wrap="off" value={doc.text}
      onScroll={e=>{if(paint.current){paint.current.scrollTop=e.currentTarget.scrollTop;paint.current.scrollLeft=e.currentTarget.scrollLeft}}}
      onChange={e=>saves({...doc,text:e.target.value})}
      onKeyDown={e=>{
       if(e.ctrlKey&&e.key.toLowerCase()==='s'){e.preventDefault();void save()}
       if(!busy&&e.key==='Tab'&&!e.shiftKey){e.preventDefault();const el=e.currentTarget;el.setRangeText('  ',el.selectionStart,el.selectionEnd,'end');saves({...doc,text:el.value})}
      }}/>
    </div>:<div className="wb-empty"><Braces/><b>{t('Kies links een bestand.','Choose a file on the left.')}</b><span>{t('UTF-8 · tot 512 KiB. Verborgen bestanden en externe koppelingen zijn uitgesloten.','UTF-8 · up to 512 KiB. Hidden files and linked paths are excluded.')}</span></div>}
    <div className="wb-foot">{busy?t('Bezig…','Working…'):dirty?t('Concept in deze sessie · Ctrl+S om op te slaan','Draft in this session · Ctrl+S to save'):doc.file?'UTF-8 · '+doc.text.split('\n').length+' '+t('regels','lines'):t('Alleen lokale bestanden','Local files only')}
     {lint&&<span role="status" className={lint.ok?'wb-valid':'wb-invalid'}>{lint.engine} · {lint.ok?t('Syntax in orde','Syntax OK'):lint.message}</span>}
    </div>
   </div>
   {showView&&<div className="wb-preview">
    <div className="wb-tools">
     <select disabled={busy} aria-label={t('Schermbreedte','Viewport width')} value={viewport} onChange={e=>void run(()=>renderPreview(e.target.value as Viewport))}>
      <option value="desktop">Desktop · 1440</option><option value="tablet">Tablet · 820</option><option value="mobile">{t('Mobiel','Mobile')} · 390</option>
     </select>
     <button title={t('Voorbeeld vernieuwen','Refresh preview')} disabled={busy} onClick={()=>void run(renderPreview)}><RefreshCw/></button>
    </div>
    {preview?<img src={preview} alt={t('Lokale website','Local website')}/>:<p>{busy?t('Laden…','Loading…'):t('Start Apache en PHP, klik dan op verversen.','Start Apache and PHP, then refresh.')}</p>}
    <p>{t('Startpagina zonder scripts. Ververst automatisch na opslaan.','Homepage with scripts disabled. Auto-refreshes on save.')}</p>
   </div>}
  </div>
  {diff&&<div className="wb-delta">
   <div className="wb-tools"><small>Git HEAD → {doc.file}</small><button title={t('Sluiten','Close')} onClick={()=>setDiff(null)}><X/></button></div>
   {!diff.lines.length&&<p>{t('Geen verschillen.','No differences.')}</p>}
   {diff.lines.map((l,i)=><div key={i} className={l.kind}>{l.kind==='add'?'+':'−'} {l.line} {l.value}</div>)}
   {diff.truncated&&<p>{t('Voorbeeld ingekort.','Preview truncated.')}</p>}
  </div>}
 </div>;
}

function Servers({t,id,name}:Tools){
 const {call,run,busy,error}=useJob(id);
 const [status,setStatus]=useState<Status>(),[engine,setEngine]=useState<'node'|'python'|'caddy'|'nginx'>('node'),[entry,setEntry]=useState('server.js'),[port,setPort]=useState(3100);
 const isScript=engine==='node'||engine==='python';
 const candidates=(files:string[],kind:string)=>files.filter(f=>kind==='python'?f.endsWith('.py'):f.endsWith('js'));
 const [db,setDb]=useState(':local'),[sql,setSql]=useState<SqlInfo>(),[client,setClient]=useState<'postgres'|'maria'>('postgres'),[dbPort,setDbPort]=useState(5432),[user,setUser]=useState('postgres'),[password,setPassword]=useState(''),[dbs,setDbs]=useState<string[]>();
 const refresh=async(first=false)=>{
  const data:Status=await call('status');setStatus(data);
  if(first){setEntry(candidates(data.entries,'node')[0]||'server.js');if(data.sqlites.length)setDb(data.sqlites[0]);if(!data.installed.postgres&&data.installed.maria)pickClient('maria')}
 };
 useEffect(()=>{void run(()=>refresh(true))},[id]);
 const pickClient=(v:'postgres'|'maria')=>{setClient(v);setDbPort(v==='postgres'?5432:3306);setUser(v==='postgres'?'postgres':'root');setPassword('');setDbs(undefined)};
 const installed=status?.installed||{},running=status?.run?.running;
 const begin=()=>run(async()=>{
  const warning=isScript?entry+'\n'+t('Dit voert projectcode uit met je Windows-rechten. Start alleen vertrouwde code. Het project moet HOST=127.0.0.1 en PORT respecteren.','This runs project code with your Windows permissions. Only start trusted code that honors HOST=127.0.0.1 and PORT.'):t('De lokale server kan PHP-code uit deze projectmap uitvoeren. Vertrouw je het project?','The local server can execute PHP from this project. Do you trust this project?');
  if(!window.confirm(name+' · '+engine+' :'+port+'\n\n'+warning))return;
  try{await call('start',{engine,port,entry,confirm:true})}finally{await refresh()}
 });
 const inspect=(table?:string,create=false)=>run(async()=>{
  const result=await call('sqlite',{file:db,table,create});
  setSql(result);if(create)await refresh();
 });
 return <div className="wb">
  <div className="wb-bar"><strong><Globe2/>{name}</strong><button disabled={busy} onClick={()=>void run(()=>refresh())}><RefreshCw/>{busy?'…':t('Vernieuwen','Refresh')}</button></div>
  {error&&<p role="alert" className="wb-error">{error}</p>}
  <div className="wb-cards">
   <section>
    <h3>{t('Extra projectserver','Additional project server')}</h3>
    <p>{t('Los van Apache, één per project. Nginx en Caddy gebruiken de actieve PHP-pool van dit project.','Independent of Apache, one per project. Nginx and Caddy use this project’s running PHP pool.')}</p>
    {running?<div className="wb-row"><strong>{status?.run?.engine} · :{status?.run?.port}</strong><button disabled={busy} onClick={()=>void run(()=>call('open'))}><ExternalLink/>{t('Openen','Open')}</button><button disabled={busy} onClick={()=>void run(async()=>{await call('stop');await refresh()})}><Square/>{t('Stoppen','Stop')}</button></div>:<>
     <div className="wb-row">{(['node','python','nginx','caddy'] as const).map(s=><button key={s} onClick={()=>{
      setEngine(s);setPort({node:3100,python:8100,nginx:8181,caddy:8182}[s]);setEntry(candidates(status?.entries||[],s)[0]||(s==='python'?'app.py':'server.js'));
     }} className={engine===s?'selected':''}><i className={installed[s]?'ok':''}/>{{node:'Node.js',python:'Python',nginx:'Nginx',caddy:'Caddy'}[s]}</button>)}</div>
     <p className="wb-path">{installed[engine]||t('Niet gevonden. Plaats een vertrouwde lokale installatie in ','Not found. Place a trusted local installation in ')+status?.optional+'\\'+engine+'\\'+engine+'.exe'}</p>
     {isScript&&<p>{t('Gebruik de omgevingsvariabelen HOST en PORT.','Use the HOST and PORT environment variables.')} {engine==='python'&&'Python -I -B'}</p>}
     <div className="wb-row">{isScript&&<label>{t('Startbestand','Entry file')}<input value={entry} onChange={e=>setEntry(e.target.value)} list="wb-entries"/><datalist id="wb-entries">{candidates(status?.entries||[],engine).map(e=><option key={e}>{e}</option>)}</datalist></label>}
     <label>{t('Poort','Port')}<input type="number" min={1024} max={65535} value={port} onChange={e=>setPort(Number(e.target.value))}/></label>
     <button disabled={busy||!installed[engine]} className="accent" onClick={()=>void begin()}><Play/>{t('Starten','Start')}</button></div>
    </>}
    {status?.run&&!running&&<p>{t('Laatste sessie gestopt.','Previous session stopped.')}</p>}
   </section>
   <section>
    <h3>MariaDB · PostgreSQL</h3>
    <p>{t('Bekijk databases op een al draaiende lokale server. Je wachtwoord wordt niet opgeslagen.','List databases on a running local server. Your password is not stored.')}</p>
    <div className="wb-row"><select aria-label="Client" value={client} onChange={e=>pickClient(e.target.value as 'maria'|'postgres')}><option value="postgres">PostgreSQL</option><option value="maria">MariaDB</option></select>
     <label>{t('Poort','Port')}<input type="number" value={dbPort} onChange={e=>setDbPort(Number(e.target.value))}/></label></div>
    <p className="wb-path">{installed[client]||t('Lokale client ontbreekt: ','Missing local client: ')+status?.optional+(client==='maria'?'\\mariadb\\bin\\mariadb.exe':'\\postgres\\bin\\psql.exe')}</p>
    <div className="wb-row"><input aria-label={t('Gebruiker','User')} placeholder={t('Gebruiker','User')} value={user} onChange={e=>setUser(e.target.value)}/>
     <input aria-label={t('Wachtwoord','Password')} type="password" autoComplete="off" placeholder={t('Wachtwoord','Password')} value={password} onChange={e=>setPassword(e.target.value)}/>
     <button disabled={busy||!installed[client]} onClick={()=>void run(async()=>{setDbs(undefined);setPassword('');setDbs((await call('databases',{engine:client,port:dbPort,user,password})).databases)})}>{t('Verbinden','Connect')}</button></div>
    {dbs&&<p>{dbs.join(' · ')||t('Geen databases.','No databases.')}</p>}
   </section>
   <section className="wb-wide">
    <h3>SQLite</h3>
    <p>{t('Bestaande projectdatabases worden alleen gelezen. De aparte testdatabase staat buiten de webmap. Maximaal 40 rijen en 24 kolommen per tabel.','Existing project databases are read-only. The separate test database lives outside the web root. Up to 40 rows and 24 columns are shown.')}</p>
    <div className="wb-row"><select aria-label="SQLite" value={db} onChange={e=>{setDb(e.target.value);setSql(undefined)}}><option value=":local">{t('Eigen testdatabase','Local test database')}</option>{status?.sqlites.filter(s=>s!==':local').map(f=><option key={f}>{f}</option>)}</select>
     {db===':local'&&!status?.sqlites.includes(':local')?<button disabled={busy||!status} onClick={()=>void inspect(undefined,true)}><Database/>{t('Aanmaken','Create')}</button>:<button disabled={busy} onClick={()=>void inspect()}><Database/>{t('Tabellen','Tables')}</button>}
    </div>
    {sql&&<><p className="wb-path">{sql.path}</p><div className="wb-row">{sql.tables.length?sql.tables.map(s=><button key={s} disabled={busy} onClick={()=>void inspect(s)}>{s}</button>):<span>{t('Deze database is leeg.','This database is empty.')}</span>}</div>
     {!!sql.columns.length&&<div className="wb-table"><table><thead><tr>{sql.columns.map(c=><th key={c}>{c}</th>)}</tr></thead><tbody>{sql.rows.map((row,i)=><tr key={i}>{row.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table></div>}
    </>}
   </section>
  </div>
 </div>;
}
export function Workbench({state,projectId,tool}:Props){
 const t:Translator=(nl,en)=>state.settings.language==='en'?en:nl;
 const project=state.projects.find(p=>p.id===projectId);
 if(!project)return <p>{t('Kies eerst een project.','Choose a project first.')}</p>;
 if(state.settings.privacyMode)return <p>{t('Schakel privacymodus uit om projectdetails te bekijken.','Turn off privacy mode to view project details.')}</p>;
 const props={t,id:project.id,projectKey:project.id+':'+project.path,name:project.name};
 return tool==='editor'?<Editor key={props.projectKey} {...props}/>:<Servers key={props.projectKey} {...props}/>;
}
