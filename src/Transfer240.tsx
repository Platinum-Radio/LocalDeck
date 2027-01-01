import {useState} from 'react';
import {CheckCircle2,Copy,Database,FileArchive,FolderOpen,LoaderCircle,ShieldCheck} from 'lucide-react';
import {newProjectFolder} from '../electron/project-folder';
import {effectiveLanguage} from './i18n';
import type {TransferResult} from '../electron/transfer240';
import './transfer240.css';

type Props={state:AppState;projectId?:string;onDone:(next:AppState,id:string)=>void;onCancel:()=>void};
export function Transfer240({state,projectId,onDone,onCancel}:Props){
 const locale=effectiveLanguage(state.settings.language);
 const t=(nl:string,en:string,de:string,fr:string,es:string)=>({nl,en,de,fr,es}[locale]||en);
 const source=state.projects.find(p=>p.id===projectId),dup=projectId!==undefined;
 const [name,setName]=useState(source?source.name.replace(/\.(?:local|test|localhost)$/i,'')+' '+t('kopie','copy','Kopie','copie','copia'):'');
 const [php,setPhp]=useState(state.settings.defaultPhpVersion);
 const [selection,setSelection]=useState<TransferResult['selection']>();
 const [done,setDone]=useState<TransferResult>();
 const [includeSql,include]=useState(false),[confirmed,confirm]=useState(false);
 const [busy,work]=useState(false),[error,fail]=useState('');
 const {valid,slug,taken,destination}=newProjectFolder(name,state.settings.projectsDirectory,state.projects);
 const conflict=taken||state.projects.some(p=>p.domain===slug+'.local'||p.localAliases?.some(a=>a.domain===slug+'.local'));
 const enabled=valid&&!conflict&&/^[a-z][a-z0-9-]{0,60}[a-z0-9]$/.test(slug);
 const label=t('Projectnaam','Project name','Projektname','Nom du projet','Nombre del proyecto');
 const create=t('Website dupliceren','Duplicate site','Website duplizieren','Dupliquer le site','Duplicar sitio');
 const load=t('Website importeren','Import site','Website importieren','Importer le site','Importar sitio');
 const sql=t('SQL-bestand kiezen','Choose SQL file','SQL-Datei wählen','Choisir un fichier SQL','Elegir archivo SQL');
 const cancel=t('Annuleren','Cancel','Abbrechen','Annuler','Cancelar');
 const choose=async(kind?:'folder'|'zip'|'sql')=>{
  if(busy)return;
  work(true);fail('');
  try{
   const next=await window.localdeck.transfer240(kind?{action:'choose',kind,token:selection?.token}:
    {action:'create',projectId,token:selection?.token,name,php,includeSql,confirmed});
   if(next.cancelled)return;
   if(next.selection){
    setSelection(next.selection);confirm(false);include(false);
    if(kind!=='sql')setName(next.selection.name);
   }else if(next.next&&next.projectId){
    if(next.routingPending)setDone(next);
    else onDone(next.next,next.projectId);
   }
  }catch(e){fail(String(e instanceof Error?e.message:e).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/,''))}
  finally{work(false)}
 };
 if(done?.next&&done.projectId)return <div className="transfer240">
  <p role="status">{t('Website opgeslagen. Controleer het adres en SSL bij Domeinen & PHP.','Site saved. Verify the domain and SSL in Domains & PHP.','Gespeichert. Domain und SSL unter Domains & PHP prüfen.','Site enregistré. Vérifiez le domaine et SSL.','Sitio guardado. Comprueba el dominio y SSL.')}</p>
  <button type="button" className="primary" onClick={()=>onDone(done.next!,done.projectId!)}>OK</button>
 </div>;
 return <div className="transfer240" translate="no" aria-busy={busy}>
  {dup?<div className="x240-hint"><Copy/><span>{source?.name} · {source?.siteUrl||source?.domain}</span></div>:
   <div className="x240-row">
    <button className="ghost" type="button" disabled={busy} onClick={()=>choose('folder')}><FolderOpen/>{t('Map kiezen','Choose folder','Ordner wählen','Choisir un dossier','Elegir carpeta')}</button>
    <button className="ghost" type="button" disabled={busy} onClick={()=>choose('zip')}><FileArchive/>ZIP</button>
    {selection&&<button className="ghost" type="button" disabled={busy} onClick={()=>choose('sql')}><Database/>{sql}</button>}
   </div>}
  {selection&&<div className="x240-hint"><CheckCircle2/><span>{selection.name} · {selection.template} · /{selection.root} · {selection.count} {t('items','items','Einträge','éléments','elementos')}{selection.sqlName?' · '+selection.sqlName:''}</span></div>}
  {selection?.embedded&&!selection.sqlName&&<label className="x240-check"><input type="checkbox" checked={includeSql} disabled={busy} onChange={e=>{include(e.target.checked);confirm(false)}}/>{t('Ingesloten SQL-export importeren','Import embedded SQL dump','Enthaltene SQL-Datei importieren','Importer le fichier SQL inclus','Importar el archivo SQL incluido')}</label>}
  {selection&&!selection.sqlName&&!selection.embedded&&<small>{t('SQL is optioneel. Alleen een UTF-8-export van MySQL-tabellen en rijen.','SQL is optional. UTF-8 MySQL tables and rows only.','Optional: UTF-8-MySQL-Tabellen und Zeilen.','SQL facultatif : tables et lignes MySQL UTF-8.','SQL opcional: tablas y filas MySQL en UTF-8.')}</small>}
  {(source||selection)&&<>
   <div className="x240-row"><label>{label}<input disabled={busy} value={name} onChange={e=>setName(e.target.value)} maxLength={150}/></label>
    {!dup&&<label>PHP<select disabled={busy} value={php} onChange={e=>setPhp(e.target.value)}>{state.phpVersions.filter(v=>v.installed).map(v=><option key={v.version}>{v.version}</option>)}</select></label>}
   </div>
   <div className="x240-hint"><ShieldCheck/><span>{enabled?<><strong>{slug}.local</strong><br/>{destination}</>:conflict?t('Naam al in gebruik','Already in use','Bereits vergeben','Déjà utilisé','En uso'):t('2–62 tekens, begin met een letter','2–62 characters, starting with a letter','2–62 Zeichen, Buchstabe zuerst','2–62 caractères, lettre au début','2–62 caracteres, empieza por una letra')}</span></div>
   <label className="x240-check"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>confirm(e.target.checked)}/>
    {t('Ik vertrouw deze websitecode. Gebruik een nieuwe map en een aparte database indien gekoppeld.','I trust this site’s code. Use a new folder and a separate database if linked.','Ich vertraue dem Code. Neuer Ordner und ggf. eigene Datenbank.','Je fais confiance au code du site. Nouveau dossier et base séparée si liée.','Confío en el código del sitio. Nueva carpeta y base independiente si está vinculada.')}</label>
  </>}
  {error&&<p role="alert">{error}</p>}
  <div className="x240-row x240-end">
   <button className="ghost" type="button" disabled={busy} onClick={()=>{if(selection)void window.localdeck.transfer240({action:'cancel'}).catch(()=>{});onCancel()}}>{cancel}</button>
   <button className="primary" type="button" disabled={!enabled||!confirmed||busy||!(source||selection)} onClick={()=>choose()}>{busy?<LoaderCircle className="spin"/>:dup?<Copy/>:<FileArchive/>}{dup?create:load}</button>
  </div>
 </div>;
}
