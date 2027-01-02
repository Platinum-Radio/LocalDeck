import {PhpSwitch} from './PhpSwitch';
import {CronShortcut} from './CronShortcut';
import {useEffect,useRef,useState} from 'react';
import {Activity,Archive,Camera,Code2,ChevronDown,Package,GripVertical,FolderArchive,Copy,Database,Ellipsis,ExternalLink,FolderOpen,History,LoaderCircle,RefreshCw,Settings2,ShieldCheck,Star} from 'lucide-react';
import {homeCopy,projectDatabases} from './home240';
import type {StateAction} from './ControlCenter';

import {failedProbe,siteAdvice,welcomeSite,type HealthFeed} from './home240Health';
type Props={
 p:Project;state:AppState;action:StateAction;manage:(id:string)=>void;smart:(id:string)=>void;
 select:(tool:'time'|'editor'|'capsules',id:string)=>void;review:(p:Project)=>void;missing:boolean;
 compact:boolean;busy:boolean;pin:boolean;favorite:()=>void;image?:string;capture:(interactive?:boolean)=>void;
 health:HealthFeed;visibility:(id:string,visible:boolean)=>void;archive:()=>void;
 onDrag:(id:string)=>void;dragging:string;drop:(id:string)=>void;
};

export function HomeCard({p,state,action,select,manage,smart,missing,review,compact,image,pin,favorite,capture,busy,health,visibility,archive,onDrag,dragging,drop}:Props){
 const t=homeCopy(state.settings.language),privateMode=state.settings.privacyMode;
 const enabled=health.enabled&&!missing;
 const card=useRef<HTMLElement>(null),[details,expand]=useState(false),[inView,visible]=useState(false);
 const [over,setOver]=useState(false);
 const en=state.settings.language==='en';
 useEffect(()=>{
  if(!card.current)return;
  const observer=new IntersectionObserver(entries=>visible(entries.some(e=>e.isIntersecting)));
  observer.observe(card.current);
  return ()=>observer.disconnect();
 },[]);
 useEffect(()=>{
  if(compact||!enabled||!inView)return;
  visibility(p.id,true);
  return ()=>visibility(p.id,false);
 },[p.id,compact,enabled,inView,visibility]);
 const result=health.report(p.id),checking=health.checking.has(p.id);
 const currentCheck=useRef(health.check);
 const afterOpen=useRef<number>(0);
 currentCheck.current=health.check;
 useEffect(()=>()=>window.clearTimeout(afterOpen.current),[]);
 useEffect(()=>{
  if(!enabled||!inView||!health.awake)return;
  const timer=window.setInterval(()=>void currentCheck.current(p.id,true),60000);
  return ()=>window.clearInterval(timer);
 },[p.id,enabled,inView,health.awake]);
 useEffect(()=>{
  if(enabled&&inView&&health.awake&&!checking&&!result)void health.check(p.id);
 });
 const dbs=projectDatabases(p);
 const linked=dbs.map(name=>state.databases.find(db=>db.name===name)).filter(db=>!!db);
 const db=linked[0];
 const info=enabled?result?.probe:undefined;
 const welcome=enabled&&welcomeSite(result);
 const advice=enabled?siteAdvice(result,t):'';
 const welcomeHint=t('Voeg index.php of index.html toe aan de websitemap.','Add index.php or index.html to the site folder.','index.php oder index.html im Website-Ordner hinzufügen.','Ajoutez index.php ou index.html au dossier du site.','Añade index.php o index.html a la carpeta del sitio.');
 const [saving,setSaving]=useState(false),[show,setShow]=useState(false);
 const [below,setBelow]=useState(false);
 const menu=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  if(!show)return;
  const close=(e:Event)=>{if(!menu.current?.contains(e.target as Node))setShow(false)};
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){setShow(false);trigger.current?.focus()}};
  document.addEventListener('pointerdown',close);document.addEventListener('focusin',close);document.addEventListener('keydown',escape);
  return ()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('focusin',close);document.removeEventListener('keydown',escape)};
 },[show]);
 const title=privateMode?'••••':p.name;
 const open=(kind:'site'|'folder')=>void action(async()=>{
  await window.localdeck.openProject(p.id,kind);
  if(kind==='site'&&enabled){
   window.clearTimeout(afterOpen.current);
   afterOpen.current=window.setTimeout(()=>void currentCheck.current(p.id,true),3500);
  }
  return window.localdeck.getState();
 },kind==='site'?{pending:{title:t('Project starten','Starting project','Projekt starten','Démarrage du projet','Iniciando proyecto'),message:title,tone:'info'}}:undefined);
 const backup=async()=>{
  if(saving)return;
  setSaving(true);
  try{
   await action(()=>window.localdeck.createSnapshot(p.id),{
    pending:{title:t('Herstelpunt maken…','Creating restore point…','Sicherung läuft…','Sauvegarde en cours…','Creando copia…'),message:title,tone:'info'},
    success:{title:t('Herstelpunt gemaakt','Restore point created','Sicherung erstellt','Sauvegarde créée','Copia creada'),message:title}
   });
  }finally{setSaving(false)}
 };
 const badge=missing?t('Map ontbreekt','Folder missing','Ordner fehlt','Dossier absent','Falta la carpeta'):
  privateMode?t('Privacy aan','Privacy on','Privatmodus','Mode privé','Modo privado'):
  state.settings.simulationMode?'Demo':!enabled?t('Apache niet actief','Apache inactive','Apache inaktiv','Apache inactif','Apache inactivo'):
  !result?t('Controleren…','Checking…','Prüfen…','Vérification…','Comprobando…'):
  !info?t('Niet getest','Not checked','Nicht geprüft','Non vérifié','Sin comprobar'):
  info?.ok&&failedProbe(result)?t('Controle nodig','Needs review','Prüfung nötig','À vérifier','Revisar'):
  welcome?t('Lege site','Empty site','Leere Website','Site vide','Sitio vacío'):
  info?.ok?t('Bereikbaar','Online','Erreichbar','Accessible','Disponible'):
  info?.status?'HTTP '+info.status:t('Geen verbinding','Not connected','Keine Verbindung','Hors ligne','Sin conexión');
 const phpReady=!!info?.php&&state.phpVersions.some(v=>v.version===p.phpVersion&&v.installed);
 const dbReady=!!info?.database&&!!state.databaseSync?.checkedAt&&!state.databaseSync?.failed&&linked.length===dbs.length&&
  state.services.some(s=>s.id==='mysql'&&s.status==='running'&&s.health==='healthy');
 const dbLabel=dbs.length?(privateMode?'••••':dbs[0]+(dbs.length>1?' +'+(dbs.length-1):'')):t('Geen database','No database','Keine Datenbank','Sans base','Sin base');
 const problems=info?[info.backend===false&&(en?'Backend offline':'Achtergrondserver offline'),
  !!info.criticalErrors&&('Log: '+info.criticalErrors),!info.php&&'PHP',!info.database&&dbs.length>0&&'MySQL',
  !info.folder&&(en?'Folder':'Map'),p.secure&&!info.https&&'HTTPS'].filter(Boolean).join(' · '):'';
 const checks=t('Opnieuw controleren','Recheck','Erneut prüfen','Vérifier','Comprobar');
 const explain=(label:string,ok:boolean|undefined)=>{
  const status=ok===undefined?t('Niet getest','Not checked','Nicht geprüft','Non vérifié','Sin comprobar'):ok?'OK':t('Controle nodig','Needs review','Prüfung nötig','À vérifier','Revisar');
  return {'data-flag':ok===undefined?undefined:ok?'good':'warn',title:label+' · '+status,'aria-label':label+' · '+status};
 };
 const folderLabel=t('Websitemap openen','Open site folder','Website-Ordner öffnen','Ouvrir le dossier du site','Abrir la carpeta del sitio');
 const moreLabel=t('Meer acties','More actions','Mehr Aktionen','Autres actions','Más acciones');
 return <article className="h24-card" ref={card} data-welcome={welcome} data-over={over&&!!dragging&&dragging!==p.id}
  onDragOver={e=>{if(dragging&&dragging!==p.id){e.preventDefault();setOver(true)}}}
  onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setOver(false)}}
  onDrop={e=>{if(dragging){e.preventDefault();setOver(false);drop(p.id)}}}>
  {!compact&&<div className="d13-image h24-thumb">
   {welcome?<div className="h25-welcome"><FolderOpen/>{welcomeHint}</div>
    :image&&!privateMode&&!missing?<img alt={title} src={image}/>:<span translate="no">{title.slice(0,2).toUpperCase()}</span>}
   {!welcome&&!missing&&!privateMode&&<button disabled={busy} onClick={()=>capture()} title={t('Voorbeeld vernieuwen zonder scripts','Refresh preview without scripts','Vorschau ohne Skripte laden','Actualiser sans scripts','Actualizar sin scripts')}><Camera/>{t('Voorbeeld','Preview','Vorschau','Aperçu','Vista previa')}</button>}
  </div>}
  <div className="h24-info">
   <div className="h24-name">
    <span className="h24-handle" draggable onDragStart={e=>{onDrag(p.id);e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/localdeck-order','move')}}
     onDragEnd={()=>onDrag('')} title={en?'Drag to reorder':'Sleep om te sorteren'}><GripVertical/></span>
    <h3 title={title} translate="no">{title}</h3>
    <button className="d13-pin" title={t('Favoriet','Favorite','Favorit','Favori','Favorito')} aria-pressed={pin} onClick={favorite}><Star fill={pin?'currentColor':'none'}/></button>
    <button className="h24-health" disabled={!enabled||!result||checking} onClick={()=>void health.check(p.id,true)} data-flag={info&&!failedProbe(result)?(welcome?'welcome':'good'):missing||enabled&&result?'warn':undefined}
     title={[enabled&&checks,welcome&&welcomeHint,problems,result?.at,info&&'HTTP '+info.status+' · '+info.ms+' ms'].filter(Boolean).join(' · ')||badge}>
      {enabled&&(!result||checking)?<LoaderCircle className="spin"/>:<RefreshCw/>}{badge}
    </button>
    <button className="h24-more" title={en?'Project details':'Projectdetails'} aria-expanded={details} onClick={()=>expand(!details)}><ChevronDown/></button>
   </div>
   {!privateMode&&<span className="h24-address" title={p.siteUrl||p.domain} translate="no">{p.siteUrl||p.domain}</span>}
   <div className="h24-checks">
    <span {...explain('HTTPS',info?.https)}><ShieldCheck/>HTTPS</span>
    <PhpSwitch state={state} project={p} healthy={info?phpReady:undefined} disabled={missing}/>
    <span {...(dbs.length?explain(dbLabel,info?dbReady:undefined):{title:dbLabel})}><Database/><b translate="no">{dbLabel}</b></span>
   </div>
  </div>
  {missing?<button className="ghost" onClick={()=>review(p)}>{t('Map ontbreekt · Controleren','Missing folder · Review','Ordner fehlt · Prüfen','Dossier absent · Vérifier','Falta la carpeta · Revisar')}</button>:
   <div className="h24-actions">
    <button className="primary" onClick={()=>open('site')} title={title} aria-label={t('Open website','Open site','Website öffnen','Ouvrir le site','Abrir sitio')+' · '+title}><ExternalLink/>{t('Openen','Open','Öffnen','Ouvrir','Abrir')}</button>
    <button className="ghost h25-folder" aria-label={folderLabel+' · '+title} title={welcome?folderLabel+' · '+welcomeHint:folderLabel} onClick={()=>open('folder')}><FolderOpen/></button>
    <button className="ghost h25-editor" title="Editor" onClick={()=>select('editor',p.id)}><Code2/></button>
    <button className="ghost" title={'phpMyAdmin'+(db&&!privateMode?' · '+db.name:'')} onClick={()=>void action(()=>db?window.localdeck.openTool('phpmyadmin',db.id):window.localdeck.openTool('phpmyadmin'))}><Database/></button>
    <button className="ghost h24-backup" title={t('Back-up maken','Create backup','Sicherung erstellen','Créer une sauvegarde','Crear copia')} disabled={saving} onClick={()=>void backup()}>{saving?<LoaderCircle className="spin"/>:<Archive/>}</button>
    <div className="h24-extra" ref={menu}>
     <button className="ghost" ref={trigger} title={moreLabel} aria-label={moreLabel+' · '+title} aria-expanded={show}
      onClick={e=>{const box=e.currentTarget.getBoundingClientRect();setBelow(box.top<320&&box.bottom<window.innerHeight/2);setShow(!show)}}><Ellipsis/></button>
     {show&&<div className="h24-menu" data-below={below} onClick={()=>setShow(false)}>
      <button onClick={()=>manage(p.id)}><Settings2/>{t('Website beheren','Manage site','Website verwalten','Gérer le site','Administrar sitio')}</button>
      <button className="h25-menu-editor" onClick={()=>select('editor',p.id)}><Code2/>Editor</button>
      <button onClick={()=>smart(p.id)}><Activity/>{t('Domeinen & PHP','Domains & PHP','Domains & PHP','Domaines & PHP','Dominios y PHP')}</button>
      <CronShortcut state={state} project={p} menu/>
      <button onClick={()=>select('capsules',p.id)}><Package/>{en?'Project Passport':'Projectpaspoort'}</button>
      {!privateMode&&!compact&&<button disabled={busy} title={en?'Temporary, isolated preview. Local read requests only.':'Tijdelijk, geïsoleerd en alleen lokale leesverzoeken.'} onClick={()=>capture(true)}><Camera/>{en?'Preview with JavaScript':'Voorbeeld met JavaScript'}</button>}
      <button onClick={()=>select('time',p.id)}><History/>Time Machine</button>
      <button className="h24-mini-backup" disabled={saving} onClick={()=>void backup()}><Archive/>{en?'Create backup':'Back-up maken'}</button>
      <button onClick={()=>window.dispatchEvent(new CustomEvent('ld240:duplicate',{detail:p.id}))}><Copy/>{t('Website dupliceren','Duplicate site','Website duplizieren','Dupliquer le site','Duplicar sitio')}</button>
      <button title={en?'Only hide from workspace':'Alleen verbergen uit werkruimte'} onClick={archive}><FolderArchive/>{en?'Archive':'Archiveren'}</button>
      {!privateMode&&linked.length>1&&linked.map(d=><button key={d.id} onClick={()=>void action(()=>window.localdeck.openTool('phpmyadmin',d.id))}><Database/>{d.name}</button>)}
     </div>}
    </div>
   </div>}
  {advice&&<button className="h25-advice" onClick={()=>info?smart(p.id):void health.check(p.id,true)} disabled={!info&&checking}>
   <Activity/>{advice}
  </button>}
  {details&&<div className="h24-detail">
   {welcome&&compact&&<span>{welcomeHint}</span>}
   {!privateMode&&<span translate="no">{p.path}</span>}
   {!privateMode&&dbs.length>0&&<span translate="no">{dbs.join(', ')}</span>}
   {info&&<span>HTTP {info.status} · {info.ms} ms{info.backend===true?' · Backend OK':''}{info.stack?.length?' · '+info.stack.join(', '):''}</span>}
   {problems&&<strong>{problems}</strong>}
   {!missing&&!privateMode&&!advice&&<button className="ghost" onClick={()=>smart(p.id)}><Activity/>{en?'Health check':'Gezondheidscontrole'}</button>}
  </div>}
 </article>;
}
