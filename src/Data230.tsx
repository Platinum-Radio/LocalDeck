import {useEffect,useState} from 'react';
import {Archive,ChevronLeft,ChevronRight,GitCompareArrows,History,LoaderCircle,ShieldCheck,Undo2} from 'lucide-react';
import type {StateAction} from './ControlCenter';
import {effectiveLanguage} from './i18n';
import './data230.css';

type Point={id:string;created:number};
type Review={key:string;revision:string;live:number;saved:number;changes:{id:string;kind:'missing'|'changed'|'extra'}[]};
type Props={state:AppState;action:StateAction};

export default function Data230({state}:Props){
 const locale=effectiveLanguage(state.settings.language);
 const t=(nl:string,en:string,de:string,fr:string,es:string)=>({nl,en,de,fr,es})[locale];
 const [database,select]=useState('');
 const ready=state.services.some(s=>s.id==='mysql'&&s.status==='running'&&s.health==='healthy'&&s.pid);
 const databases=state.databases.filter(d=>!/^ldtest[a-f0-9]{14}$/i.test(d.name)||state.projects.some(p=>p.profile?.databaseName===d.name));
 const current=databases.find(d=>d.id===database)||databases[0];
 if(!ready||state.settings.privacyMode||state.settings.simulationMode||!current){
  return <section className="dt230"><h2><History/> Database Time Machine</h2>
   <p>{t('Start lokale MySQL, kies een database en schakel privacymodus uit.','Start local MySQL, select a database and turn off privacy mode.','Starte MySQL, wähle eine Datenbank und deaktiviere den Datenschutzmodus.','Démarrez MySQL, sélectionnez une base et désactivez le mode privé.','Inicia MySQL, selecciona una base y desactiva el modo privado.')}</p>
  </section>;
 }
 return <Timeline key={current.id} database={current} databases={databases} select={select} locale={locale} t={t}/>;
}
type Db={id:string;name:string};
type Translate=(nl:string,en:string,de:string,fr:string,es:string)=>string;
function Timeline({database,databases,select,locale,t}:{database:Db;databases:Db[];select:(id:string)=>void;locale:string;t:Translate}){
 const [points,load]=useState<Point[]>([]),[point,choose]=useState('');
 const [tables,catalog]=useState<string[]>([]),[table,focus]=useState('');
 const [diff,view]=useState<Review>(),[key,target]=useState<string|null>(null);
 const [busy,working]=useState(true),[confirmed,accept]=useState(false),[page,paginate]=useState(0);
 const [message,report]=useState(''),[error,warn]=useState('');
 const call=(action:string,data={})=>window.localdeck.data230({action,databaseId:database.id,...data});
 const fail=(e:unknown)=>warn(String(e instanceof Error?e.message:e).replace(/^Error invoking remote method '[^']+': (Error: )?/i,''));
 function reset(){
  view(undefined);accept(false);target(null);paginate(0);report('');warn('');
 }
 function changePoint(id:string){reset();choose(id);catalog([]);focus('')}
 useEffect(()=>{
  let alive=true;
  const timer=setTimeout(()=>{void call('list').then(({points}:{points:Point[]})=>{
   if(alive){load(points);choose(points[0]?.id||'')}
  }).catch((e:unknown)=>{if(alive)fail(e)}).finally(()=>{if(alive)working(false)})},0);
  return ()=>{alive=false;clearTimeout(timer)};
 },[database.id]);
 const verified=t('Herstelproef geslaagd','Restore test passed','Wiederherstellung geprüft','Test de restauration réussi','Prueba de restauración correcta');
 const tableLabel=t('Tabel','Table','Tabelle','Table','Tabla');
 const statuses={
  extra:t('Alleen nu · blijft staan','Only now · kept','Nur aktuell · bleibt','Nouvelle · conservée','Nueva · se conserva'),
  changed:t('Gewijzigd','Changed','Geändert','Modifiée','Modificada'),
  missing:t('Ontbreekt nu','Missing now','Fehlt jetzt','Manquante','Ausente')
 };
 const count=diff?.changes.filter(c=>c.kind!=='extra').length||0;
 const perPage=10;
 async function run(action:'save'|'verify'|'compare'|'restore'){
  if(busy)return;
  working(true);warn('');report('');accept(false);
  try{
   const r=await call(action,{point,table,key,revision:diff?.revision,confirm:action==='restore'&&confirmed});
   if(r.points)load(r.points);
   reset();
   if(r.tables){
    catalog(r.tables);focus(r.tables[0]||'');choose(r.id);
    report(verified+' · '+r.tables.length+' '+t('tabellen','tables','Tabellen','tables','tablas'));
   }else if(action==='compare')view(r);
   else if(action==='restore'){
    report(t('Herstelde rijen','Restored rows','Wiederhergestellte Zeilen','Lignes restaurées','Filas restauradas')+': '+r.count+' · '+t('Veiligheidskopie opgeslagen','Safety copy saved','Sicherung gespeichert','Copie de sécurité enregistrée','Copia de seguridad guardada'));
   }
  }catch(e){if(action==='restore')view(undefined);fail(e)}
  finally{working(false)}
 }
 return <section className="dt230" aria-busy={busy}>
  <header><div><h2><History/>Database Time Machine</h2>
   <p>{t('Maak een herstelpunt. Test de kopie in een tijdelijke database voordat je wijzigingen terugzet.','Create a restore point. Test the copy in a temporary database before restoring changes.','Erstelle einen Wiederherstellungspunkt und prüfe ihn zuerst in einer temporären Datenbank.','Créez un point de restauration et testez-le dans une base temporaire avant la restauration.','Crea un punto de restauración y pruébalo primero en una base temporal.')}</p></div>
  </header>
  <fieldset disabled={busy}>
   <div className="dt230-tools">
    <label>MySQL<select value={database.id} onChange={e=>select(e.target.value)}>{databases.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
    <button className="primary" onClick={()=>void run('save')}><Archive/>{t('Bewaren en testen','Save and test','Speichern & prüfen','Enregistrer et tester','Guardar y probar')}</button>
    <label>{t('Herstelpunt','Restore point','Wiederherstellungspunkt','Point de restauration','Punto de restauración')}
     <select disabled={!points.length} value={point} onChange={e=>changePoint(e.target.value)}>
      {!points.length&&<option>—</option>}
      {points.map(p=><option key={p.id} value={p.id}>{new Date(p.created).toLocaleString(locale)}</option>)}
     </select>
    </label>
    <button className="ghost" disabled={!point} onClick={()=>void run('verify')}><ShieldCheck/>{t('Herstelproef','Test restore','Prüfen','Tester','Probar')}</button>
   </div>
   {tables.length>0&&<div className="dt230-tools">
    <label>{tableLabel}<select value={table} onChange={e=>{reset();focus(e.target.value)}}>{tables.map(n=><option key={n}>{n}</option>)}</select></label>
    <button disabled={!table} className="ghost" onClick={()=>void run('compare')}><GitCompareArrows/>{t('Rijen vergelijken','Compare rows','Zeilen vergleichen','Comparer les lignes','Comparar filas')}</button>
   </div>}
   {busy&&<strong role="status"><LoaderCircle className="spin"/>{t('Bezig · laat LocalDeck open','Working · keep LocalDeck open','Bitte LocalDeck geöffnet lassen','Veuillez garder LocalDeck ouvert','Mantén LocalDeck abierto')}</strong>}
   {message&&<strong role="status"><ShieldCheck/>{message}</strong>}
   {error&&<p role="alert">{error}</p>}
   {diff&&<div className="dt230-review">
    <h3>{database.name} / {table}</h3>
    <p>{t('Nu','Current','Aktuell','Actuel','Actual')}: {diff.live} · {t('Kopie','Backup','Kopie','Copie','Copia')}: {diff.saved} · {t('Verschillen','Differences','Unterschiede','Différences','Diferencias')}: {diff.changes.length}</p>
    {diff.changes.slice(page*perPage,(page+1)*perPage).map(c=><label key={c.id} className="dt230-row">
     <input type="radio" name="dt230-selection" checked={key===c.id} disabled={c.kind==='extra'} onChange={()=>{accept(false);target(c.id)}}/>
     <code>{diff.key} = {c.id}</code><span>{statuses[c.kind]}</span>
    </label>)}
    {diff.changes.length>perPage&&<div className="dt230-tools">
     <button className="ghost" aria-label="←" disabled={!page} onClick={()=>{accept(false);paginate(page-1)}}><ChevronLeft/></button>
     <span>{page+1} / {Math.ceil(diff.changes.length/perPage)}</span>
     <button className="ghost" aria-label="→" disabled={(page+1)*perPage>=diff.changes.length} onClick={()=>{accept(false);paginate(page+1)}}><ChevronRight/></button>
    </div>}
    {count>0&&<>
     <label className="dt230-row"><input type="radio" name="dt230-selection" checked={key===null} onChange={()=>{accept(false);target(null)}}/>
      <b>{t('Alle gewijzigde en ontbrekende rijen','All changed and missing rows','Alle geänderten und fehlenden Zeilen','Toutes les lignes modifiées ou manquantes','Todas las filas modificadas y ausentes')} ({count})</b>
     </label>
     <label className="dt230-consent"><input type="checkbox" checked={confirmed} onChange={e=>accept(e.target.checked)}/>
      {t('Na een gecontroleerde veiligheidskopie mag LocalDeck de geselecteerde rijen overschrijven of toevoegen. Nieuwe rijen worden niet verwijderd.','After a verified backup, overwrite or insert selected rows. New rows will not be deleted.','Nach geprüfter Sicherung Zeilen ersetzen oder einfügen. Neue Zeilen bleiben erhalten.','Après contrôle de la sauvegarde, remplacer ou ajouter la sélection sans supprimer les nouvelles lignes.','Después de verificar la copia, reemplazar o insertar las filas elegidas sin borrar filas nuevas.')}
     </label>
     <button className="primary" disabled={!confirmed} onClick={()=>void run('restore')}><Undo2/>{t('Herstellen','Restore','Wiederherstellen','Restaurer','Restaurar')} · {key===null?table+' ('+count+')':diff.key+' = '+key}</button>
    </>}
   </div>}
  </fieldset>
  <details><summary>{t('Opslag en voorwaarden','Storage and limits','Speicher und Grenzen','Stockage et limites','Almacenamiento y límites')}</summary>
   <p>{t('Versleutelde kopieën blijven bij dit Windows-profiel in runtime/time-machine/db-230. Alleen eigen herstelpunten, geen losse SQL-bestanden.','Encrypted copies belong to this Windows profile in runtime/time-machine/db-230. Local restore points only, not loose SQL files.','Verschlüsselte Kopien unter runtime/time-machine/db-230 für dieses Windows-Profil. Keine externen SQL-Dateien.','Copies chiffrées dans runtime/time-machine/db-230 pour ce profil Windows, sans fichiers SQL externes.','Copias cifradas en runtime/time-machine/db-230 para este perfil de Windows. Sin SQL externo.')}</p>
   <p>{t('MySQL-export tot 128 MiB, alleen tabellen. Vergelijken en samenvoegen: gelijke InnoDB-tabellen met één numerieke primaire sleutel, maximaal 10.000 rijen en 100 gewone kolommen.','MySQL export up to 128 MiB, tables only. Compare and merge: identical InnoDB structure, one integer primary key, up to 10,000 rows and 100 ordinary columns.','MySQL bis 128 MiB, nur Tabellen. Vergleich: identische InnoDB-Struktur, ein numerischer Primärschlüssel, bis zu 10.000 Zeilen und 100 normale Spalten.','MySQL 128 Mio max., tables uniquement. Comparaison : structure InnoDB identique, une clé primaire entière, 10 000 lignes et 100 colonnes ordinaires max.','MySQL hasta 128 MiB, solo tablas. Comparación: estructura InnoDB idéntica, una clave primaria entera, hasta 10 000 filas y 100 columnas normales.')}</p>
  </details>
 </section>;
}
