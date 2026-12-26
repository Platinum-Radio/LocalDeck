import {useEffect,useRef,useState} from 'react';
import {ArrowRight,ChevronLeft,ChevronRight,Copy,Database,GitCompareArrows,HardDrive,Network,Plus,RefreshCw,Save,Search,Table2,Trash2,X} from 'lucide-react';
import type {StateAction} from './ControlCenter';
import type {StudioCatalog,StudioDiff,StudioGrid,StudioRow} from '../electron/database-studio';
import './db-studio.css';

type Props={state:AppState;action:StateAction};
type Edit={row:StudioRow;index:number;text:string;isNull:boolean};
type RowForm={kind:'insert';values:(string|null)[]}|{kind:'delete';row:StudioRow;typed:string};
type Mode='grid'|'relations'|'compare'|'duplicate'|'sql';
const sqlName=(s:string)=>String.fromCharCode(96)+s+String.fromCharCode(96);
function describeColumn(definition:string|null){
 if(definition===null)return '—';
 const [type,nullable,initial,key,extra,collation,expression]=JSON.parse(definition);
 return [type,nullable==='YES'?'NULL':'NOT NULL',initial===null?'':'DEFAULT '+JSON.stringify(initial),key,extra,collation,expression].filter(Boolean).join(' · ');
}
const errorMessage=(e:unknown)=>String(e instanceof Error?e.message:e).replace(/^Error invoking remote method '[^']+': (Error: )?/i,'');

export function DatabaseStudio({state,action}:Props){
 const [id,setId]=useState('');
 const t=(nl:string,en:string)=>state.settings.language==='en'?en:nl;
 const db=state.databases.find(d=>d.id===id)||state.databases[0];
 const online=state.services.some(s=>s.id==='mysql'&&s.status==='running'&&s.pid);
 if(state.settings.privacyMode)return null;
 return <section className="panel full ds">
  <div className="ds-head"><h3><Database/> Database Studio</h3>
   {db&&<select aria-label="Database" value={db.id} onChange={e=>setId(e.target.value)}>{state.databases.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select>}
  </div>
  {!online||state.settings.simulationMode?<p>{t('Start lokale MySQL om je gegevens te bekijken.','Start local MySQL to browse your data.')}</p>:
   !db?<p>{t('Maak een database aan of vernieuw de lijst.','Create a database or refresh the list.')}</p>:
   <Browser key={db.id} db={db} state={state} action={action} t={t}/>}
 </section>;
}

function Browser({state,action,db,t}:Props&{db:AppState['databases'][number];t:(nl:string,en:string)=>string}){
 const [catalog,setCatalog]=useState<StudioCatalog>(),[grid,setGrid]=useState<StudioGrid>();
 const [filter,setFilter]=useState(''),[search,setSearch]=useState(''),[mode,setMode]=useState<Mode>('grid');
 const [busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [edit,setEdit]=useState<Edit>(),[target,setTarget]=useState(''),[other,setOther]=useState('');
 const [rowForm,setRowForm]=useState<RowForm>();
 const [diff,setDiff]=useState<StudioDiff[]>(),[fields,setFields]=useState<string[]>([]),[hint,setHint]=useState('');
 const lock=useRef(false);
 const call=(op:string,params:Record<string,unknown>={})=>window.localdeck.studio('database',{...params,databaseId:db.id,action:op});
 const run=async(label:string,job:()=>Promise<void>)=>{
  if(lock.current)return;
  lock.current=true;setBusy(label);setError('');setNotice('');
  try{await job()}catch(e){setError(errorMessage(e))}finally{lock.current=false;setBusy('')}
 };
 const loading=t('Laden…','Loading…');
 async function show(table:string,query='',offset=0,sort='',descending=false){
  const next:StudioGrid=await call('grid',{table,query,offset,sort,descending});
  setGrid(next);setSearch(query);setEdit(undefined);setRowForm(undefined);setFields([]);setHint('');setMode('grid');setTarget(table.slice(0,59)+'_copy');
 }
 async function refresh(next?:string){
  const data:StudioCatalog=await call('catalog');setCatalog(data);setDiff(undefined);
  if(next)await show(data.tables.find(d=>d.name.toLowerCase()===next.toLowerCase())?.name||next);
  else if(grid&&data.tables.some(d=>d.name===grid.table))await show(grid.table,grid.query,grid.offset,grid.sort,grid.descending);
  else {setGrid(undefined);setEdit(undefined);setRowForm(undefined);setMode('grid')}
 }
 useEffect(()=>{void run(loading,()=>refresh())},[db.id]);
 const tables=catalog?.tables.filter(d=>d.name.toLowerCase().includes(filter.toLowerCase()))||[];
 const navigate=(table:string)=>void run(loading,()=>show(table));
 const page=(offset:number)=>{if(grid)void run(loading,()=>show(grid.table,grid.query,offset,grid.sort,grid.descending))};
 const sort=(column:string)=>{if(grid)void run(loading,()=>show(grid.table,grid.query,0,column,column===grid.sort&&!grid.descending))};
 const pick=(m:Mode)=>{setMode(m);setEdit(undefined);setRowForm(undefined);setError('');setNotice('')};
 const list=state.databases.filter(d=>d.id!==db.id);
 const comparison=list.find(d=>d.id===other)||list[0];
 const activeTable=catalog?.tables.find(d=>d.name===grid?.table);
 const links=catalog?.links.filter(l=>!grid||l.from===grid.table||l.to===grid.table)||[];
 const sql=grid?'SELECT '+(fields.map(sqlName).join(', ')||'*')+'\nFROM '+sqlName(db.name)+'.'+sqlName(grid.table)+'\nORDER BY '+sqlName(grid.sort)+(grid.descending?' DESC':' ASC')+'\nLIMIT 25;':'';
 const save=()=>{
  if(!edit||!grid)return;
  const col=grid.columns[edit.index],key=edit.row.values[grid.keyIndex];
  if(!window.confirm(db.name+'.'+grid.table+' · '+grid.columns[grid.keyIndex].name+'='+key+'\n\n'+t('Eerst een back-up maken en daarna dit veld wijzigen: ','Back up, then change this field: ')+col.name+'?'))return;
  void run(t('Back-up en wijziging…','Backing up and updating…'),async()=>{
   await call('edit',{table:grid.table,column:col.name,key,before:edit.row.values[edit.index],after:edit.isNull?null:edit.text,confirm:true,digest:edit.row.digest,revision:grid.revision});
   setNotice(t('Veld bijgewerkt. Back-up gemaakt.','Field updated. Backup created.'));setEdit(undefined);
   await action(()=>window.localdeck.refreshBackups());
   await show(grid.table,grid.query,grid.offset,grid.sort,grid.descending);
  });
 };
 const sample=()=>{
  if(!window.confirm(t('Een back-up maken en de lege tabel localdeck_demo aanmaken in ','Back up, then create the empty localdeck_demo table in ')+db.name+'?'))return;
  void run(t('Tabel aanmaken…','Creating table…'),async()=>{
   const {created}=await call('sample',{confirm:true,databaseName:db.name});
   await action(()=>window.localdeck.refreshBackups());
   setFilter('');await refresh(created);
  });
 };
 const changeRow=()=>{
  if(!grid||!rowForm)return;
  const keyName=grid.columns[grid.keyIndex].name;
  const payload=rowForm.kind==='insert'?{values:rowForm.values}:{key:rowForm.row.values[grid.keyIndex],confirmKey:rowForm.typed,digest:rowForm.row.digest};
  if(rowForm.kind==='insert'&&!window.confirm(db.name+'.'+grid.table+'\n'+t('Eerst een back-up maken en dan één rij toevoegen?','Back up and add one row?')))return;
  void run(t('Back-up en wijziging…','Backing up and updating…'),async()=>{
   await call(rowForm.kind,{...payload,table:grid.table,confirm:true,revision:grid.revision});
   setRowForm(undefined);
   setNotice(rowForm.kind==='insert'?t('Rij toegevoegd. Back-up gemaakt.','Row added. Backup created.'):t('Rij verwijderd. Back-up gemaakt.','Row deleted. Backup created.'));
   await action(()=>window.localdeck.refreshBackups());
   if(rowForm.kind==='insert')await show(grid.table,'',0,keyName,true);
   else await show(grid.table,grid.query,grid.rows.length===1?Math.max(0,grid.offset-25):grid.offset,grid.sort,grid.descending);
  });
 };
 const setCell=(index:number,text:string|null)=>{
  if(rowForm?.kind==='insert')setRowForm({kind:'insert',values:rowForm.values.map((v,i)=>index===i?text:v)});
 };
 const duplicate=()=>{
  if(!grid||!window.confirm(t('Nieuwe tabel met alle rijen maken?','Create new table with all rows?')+'\n'+db.name+'.'+grid.table+' → '+target))return;
  void run(t('Kopiëren…','Copying…'),async()=>{
   await call('duplicate',{table:grid.table,target,confirm:true});
   setNotice(target+' · '+t('Kopie gemaakt','Copy created'));setFilter('');await refresh(target);
  });
 };
 return <>
  <fieldset disabled={!!busy} className="ds-actions">
   <button onClick={()=>void run(loading,()=>refresh())}><RefreshCw/>{t('Vernieuwen','Refresh')}</button>
   <button className={mode==='grid'?'picked':''} onClick={()=>pick('grid')}><Table2/>{t('Rijen','Rows')}</button>
   <button className={mode==='relations'?'picked':''} onClick={()=>pick('relations')}><Network/>{t('Relaties','Relations')} · {links.length}</button>
   <button className={mode==='compare'?'picked':''} disabled={!list.length} onClick={()=>pick('compare')}><GitCompareArrows/>{t('Vergelijken','Compare')}</button>
   <button className={mode==='sql'?'picked':''} disabled={!grid} onClick={()=>pick('sql')}>SQL</button>
   <button className={mode==='duplicate'?'picked':''} disabled={activeTable?.engine!=='InnoDB'} onClick={()=>pick('duplicate')}><Copy/>{t('Dupliceren','Duplicate')}</button>
   <button onClick={()=>void run(t('Back-up maken…','Backing up…'),async()=>{if(await action(()=>window.localdeck.backupDatabase(db.id)))setNotice(t('Back-up gemaakt.','Backup created.'))})}><HardDrive/>{t('Back-up','Backup')}</button>
  </fieldset>
  {busy&&<div role="status" className="ds-progress"><progress/>{busy}</div>}
  {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
  <fieldset disabled={!!busy} className="ds-layout">
   <div className="ds-tables">
    <input placeholder={t('Tabellen zoeken…','Find tables…')} aria-label={t('Tabellen zoeken','Find tables')} value={filter} onChange={e=>setFilter(e.target.value)}/>
    <div>{tables.map(table=><button key={table.name} title={table.name+' · '+table.engine} className={grid?.table===table.name?'picked':''} onClick={()=>navigate(table.name)}><span>{table.name}</span><small>≈{table.rows}</small></button>)}</div>
    {!tables.length&&!busy&&<p>{t('Geen tabellen gevonden.','No tables found.')}</p>}
    {!!catalog?.hidden&&<small>{t('Niet alle tabellen worden getoond.','Some tables are not shown.')}</small>}
   </div>
   <div className="ds-result">
    {mode!=='compare'&&grid&&<h4>{grid.table} <small>{activeTable?.engine} · {grid.columns.length} {t('kolommen','columns')}</small></h4>}
    {mode==='relations'&&<>
     {grid&&<button onClick={()=>setGrid(undefined)}>{t('Alle relaties tonen','Show all relations')}</button>}
     <div className="ds-links">{links.map((link,i)=><div key={i}>
      <button onClick={()=>navigate(link.from)}>{link.from}.{link.column}</button><ArrowRight/>
      <button onClick={()=>navigate(link.to)}>{link.to}.{link.target}</button>
     </div>)}</div>
     {!links.length&&<p>{t('Geen interne vreemde sleutels gevonden.','No internal foreign keys found.')}</p>}
    </>}
    {mode==='compare'&&comparison&&<>
     <div className="ds-actions"><b>{db.name} ↔</b>
      <select aria-label={t('Tweede database','Second database')} value={comparison.id} onChange={e=>{setOther(e.target.value);setDiff(undefined)}}>{list.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select>
      <button className="ds-primary" onClick={()=>void run(loading,async()=>setDiff(await call('compare',{otherId:comparison.id})))}>{t('Kolommen vergelijken','Compare columns')}</button>
     </div>
     <p>{t('Vergelijkt kolomdefinities, geen rijen.','Compares column definitions, not row data.')}</p>
     {diff&&<><b>{diff.length} {t('verschillen','differences')}</b>
      <div className="ds-scroll"><table><thead><tr><th>{t('Kolom','Column')}</th><th>{db.name}</th><th>{comparison.name}</th></tr></thead>
       <tbody>{diff.slice(0,250).map((d,i)=><tr key={i}><td>{d.table}.{d.column}</td><td>{describeColumn(d.left)}</td><td>{describeColumn(d.right)}</td></tr>)}</tbody></table></div>
      {diff.length>250&&<small>{t('Eerste 250 getoond.','Showing the first 250.')}</small>}</>}
    </>}
    {mode==='sql'&&grid&&<>
     <p>{t('Bouw een nieuwe SELECT voor de huidige tabel. Kies kolommen of laat leeg voor alle kolommen.','Build a new SELECT for this table. Pick columns or leave blank for all columns.')}</p>
     <input value={hint} placeholder={t('Kolom aanvullen…','Complete a column…')} aria-label={t('Kolom','Column')} onChange={e=>setHint(e.target.value)}/>
     <div className="ds-actions">{grid.columns.filter(c=>c.name.toLowerCase().includes(hint.toLowerCase())).map(c=><button className={fields.includes(c.name)?'picked':''} key={c.name} onClick={()=>{setFields(fields.includes(c.name)?fields.filter(f=>f!==c.name):[...fields,c.name]);setHint('')}}>{c.name}</button>)}</div>
     <pre>{sql}</pre>
     <button onClick={()=>void run('SQL…',async()=>{await navigator.clipboard.writeText(sql);setNotice(t('SQL gekopieerd.','SQL copied.'))})}><Copy/>{t('SQL kopiëren','Copy SQL')}</button>
    </>}
    {mode==='duplicate'&&grid&&<>
     <p>{t('Kopieert de structuur en rijen naar een nieuwe tabel. Triggers en vreemde sleutels worden niet gekopieerd.','Copies structure and rows to a new table. Triggers and foreign keys are not copied.')}</p>
     <div className="ds-actions"><input aria-label={t('Tabelnaam','Table name')} value={target} maxLength={64} onChange={e=>setTarget(e.target.value)}/>
      <button className="ds-primary" disabled={!/^[a-zA-Z_]\w{0,63}$/.test(target)||catalog?.tables.some(d=>d.name.toLowerCase()===target.toLowerCase())} onClick={duplicate}><Copy/>{t('Kopie maken','Create copy')}</button></div>
    </>}
    {mode==='grid'&&(!grid?catalog&&!catalog.tables.length&&!catalog.hidden?<div className="ds-editor">
     <b>{t('Nog geen tabellen','No tables yet')}</b>
     <p>{t('Probeer Database Studio met een lege InnoDB-tabel: id, title, notes.','Try Database Studio with an empty InnoDB table: id, title, notes.')}</p>
     <button onClick={sample}><Plus/>{t('Voorbeeldtabel aanmaken','Create sample table')}</button>
    </div>:<p>{t('Kies links een tabel om de rijen en kolommen te bekijken.','Select a table to browse rows and columns.')}</p>:<>
     <form className="ds-actions" onSubmit={e=>{e.preventDefault();void run(loading,()=>show(grid.table,search,0,grid.sort,grid.descending))}}>
      <input placeholder={t('Zoeken in rijen…','Search rows…')} aria-label={t('Filter','Filter')} maxLength={120} value={search} onChange={e=>setSearch(e.target.value)}/>
      <button><Search/>{t('Zoek','Search')}</button>
      {grid.writable&&grid.columns.some(c=>!c.auto)&&<button type="button" className="ds-primary" onClick={()=>{setEdit(undefined);setRowForm({kind:'insert',values:grid.columns.map(c=>c.auto||c.nullable?null:'')})}}><Plus/>{t('Nieuwe rij','New row')}</button>}
      <button type="button" disabled={!grid.offset} onClick={()=>page(Math.max(grid.offset-25,0))} aria-label={t('Vorige','Previous')}><ChevronLeft/></button>
      <small>{grid.rows.length?grid.offset+1:0}–{grid.offset+grid.rows.length}</small>
      <button type="button" disabled={!grid.hasMore} onClick={()=>page(grid.offset+25)} aria-label={t('Volgende','Next')}><ChevronRight/></button>
     </form>
     {rowForm?.kind==='insert'&&<div className="ds-editor">
      <b>{t('Nieuwe rij in ','New row in ')}{db.name}.{grid.table}</b>
      <div className="ds-fields">{grid.columns.map((col,i)=>col.auto?null:<div key={col.name}>
       <label>{col.name} · {col.type}
        <input disabled={rowForm.values[i]===null} value={rowForm.values[i]??''} maxLength={1024} onChange={e=>setCell(i,e.target.value)}/>
       </label>
       {col.nullable&&<label><input type="checkbox" checked={rowForm.values[i]===null} onChange={e=>setCell(i,e.target.checked?null:'')}/> NULL</label>}
      </div>)}</div>
      <div className="ds-actions">
       <button className="ds-primary" onClick={changeRow}><Save/>{t('Back-up en toevoegen','Back up and add')}</button>
       <button onClick={()=>setRowForm(undefined)}><X/>{t('Annuleren','Cancel')}</button>
      </div>
     </div>}
     {rowForm?.kind==='delete'&&<div className="ds-editor ds-delete" role="alert">
      <b>{t('Eén rij definitief verwijderen uit ','Permanently delete one row from ')}{db.name}.{grid.table}?</b>
      <p>{t('We maken eerst een back-up. Typ ter bevestiging de sleutel ','A backup will be created first. To confirm, type the key ')}{grid.columns[grid.keyIndex].name}: <strong>{rowForm.row.values[grid.keyIndex]}</strong></p>
      <div className="ds-actions">
       <input aria-label={t('Sleutel bevestigen','Confirm key')} autoComplete="off" maxLength={21} value={rowForm.typed} onChange={e=>setRowForm({...rowForm,typed:e.target.value})}/>
       <button disabled={rowForm.typed!==rowForm.row.values[grid.keyIndex]} onClick={changeRow}><Trash2/>{t('Rij verwijderen','Delete row')}</button>
       <button onClick={()=>setRowForm(undefined)}><X/>{t('Annuleren','Cancel')}</button>
      </div>
     </div>}
     {edit&&<div className="ds-editor">
      <b>{grid.columns[edit.index].name} · {grid.columns[edit.index].type}</b>
      <textarea maxLength={1024} disabled={edit.isNull} aria-label={grid.columns[edit.index].name} value={edit.text} onChange={e=>setEdit({...edit,text:e.target.value})}/>
      <div className="ds-actions">
       {grid.columns[edit.index].nullable&&<label><input type="checkbox" checked={edit.isNull} onChange={e=>setEdit({...edit,isNull:e.target.checked})}/> NULL</label>}
       <button className="ds-primary" disabled={edit.row.values[edit.index]===(edit.isNull?null:edit.text)} onClick={save}><Save/>{t('Back-up en opslaan','Back up and save')}</button>
       <button onClick={()=>setEdit(undefined)}><X/>{t('Annuleren','Cancel')}</button>
      </div>
     </div>}
     <div className="ds-scroll"><table><thead><tr>{grid.columns.map(col=><th key={col.name}>
      <button onClick={()=>sort(col.name)}>{col.primary?'PK · ':''}{col.name}{col.name===grid.sort?(grid.descending?' ↓':' ↑'):''}</button>
      <small>{col.type}</small>
     </th>)}{grid.writable&&<th>{t('Acties','Actions')}</th>}</tr></thead>
      <tbody>{grid.rows.map((row,i)=><tr key={i}>{grid.columns.map((col,j)=>{
       const cell=col.binary?'[binary]':row.values[j]===null?<i>NULL</i>:row.values[j]||<i>''</i>;
       const canEdit=col.editable&&!row.truncated[j]&&!row.truncated[grid.keyIndex];
       return <td key={col.name}>{canEdit?<button title={t('Bewerk','Edit')+' '+col.name} onClick={()=>{setRowForm(undefined);setEdit({row,index:j,text:row.values[j]??'',isNull:row.values[j]===null})}}>{cell}</button>:cell}{row.truncated[j]?'…':''}</td>;
      })}{grid.writable&&<td><button aria-label={t('Rij verwijderen: ','Delete row: ')+row.values[grid.keyIndex]} onClick={()=>{setEdit(undefined);setRowForm({kind:'delete',row,typed:''})}}><Trash2/></button></td>}</tr>)}</tbody>
     </table></div>
     {!grid.rows.length&&<p>{t('Geen rijen gevonden.','No rows found.')}</p>}
     <small>{grid.writable?t('Klik op een bewerkbaar veld. Ingekorte waarden en sleutels zijn alleen-lezen.','Click an editable field. Truncated values and keys are read-only.'):t('Alleen-lezen. Schrijven kan in eenvoudige InnoDB-tabellen met één gehele sleutel, zonder triggers of cascades.','Read-only. Writing requires a simple InnoDB table with an integer key, no triggers or cascading changes.')}</small>
    </>)}
   </div>
  </fieldset>
 </>;
}
