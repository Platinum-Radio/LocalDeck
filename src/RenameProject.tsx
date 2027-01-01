import {useEffect, useRef, useState} from 'react';
import {AlertTriangle, ArrowLeft, ArrowRight, Check, Info, LoaderCircle, TextCursorInput, X} from 'lucide-react';
import type {StateAction} from './ControlCenter';
import {clearWebsiteCache} from './DeckHome';
import type {UiLanguage} from './i18n';
import './rename-project.css';

interface RenamePlan {
  name: string;
  changes: {label:string; from:string; to:string}[];
  warnings: string[];
  blockers: string[];
  token: string;
}
interface Props {
  site: Project;
  locale: UiLanguage;
  action: StateAction;
  close: (changed:boolean)=>void;
}

export function renameLabels(locale:UiLanguage) {
  const t=(nl:string,en:string,de:string,fr:string,es:string)=>({nl,en,de,fr,es})[locale];
  const fields: Record<string,string> = {
    Projectnaam:t('Projectnaam','Project name','Projektname','Nom du projet','Nombre del proyecto'),
    Websiteadres:t('Websiteadres','Website address','Website-Adresse','Adresse du site','Dirección del sitio'),
    Websitemap:t('Websitemap','Website folder','Website-Ordner','Dossier du site','Carpeta del sitio'),
    Datamap:t('Datamap','Data folder','Datenordner','Dossier de données','Carpeta de datos'),
    Database:t('Database','Database','Datenbank','Base de données','Base de datos'),
    'Intern domein':t('Intern domein','Internal domain','Interne Domain','Domaine interne','Dominio interno'),
    'Lokale domeinen':t('Lokale domeinen','Local domains','Lokale Domains','Domaines locaux','Dominios locales'),
    'SSL-certificaat':t('SSL-certificaat','SSL certificate','SSL-Zertifikat','Certificat SSL','Certificado SSL'),
    Configuratie:t('Configuratie','Configuration','Konfiguration','Configuration','Configuración')
  };
  return {
    fields,
    rename:t('Hernoemen','Rename','Umbenennen','Renommer','Renombrar'),
    title:t('Project hernoemen','Rename project','Projekt umbenennen','Renommer le projet','Renombrar proyecto'),
    privacy:t('Niet beschikbaar in privacymodus','Unavailable in privacy mode','Im Datenschutzmodus nicht verfügbar','Indisponible en mode privé','No disponible en modo privado'),
    label:t('Nieuwe projectnaam','New project name','Neuer Projektname','Nouveau nom du projet','Nombre nuevo del proyecto'),
    help:t('Bekijk eerst wat er verandert. Er wordt nog niets aangepast.','Preview the changes first. Nothing will change yet.','Prüfe zuerst die Vorschau. Noch wird nichts geändert.','Vérifiez d’abord les changements. Rien ne sera modifié à cette étape.','Revisa primero los cambios. Todavía no se modificará nada.'),
    preview:t('Wijzigingen bekijken','Preview changes','Änderungen ansehen','Voir les changements','Ver cambios'),
    checking:t('Controleren…','Checking…','Prüfung läuft…','Vérification…','Comprobando…'),
    review:t('Controleer de wijzigingen','Review changes','Änderungen prüfen','Vérifier les changements','Revisar cambios'),
    item:t('Onderdeel','Item','Element','Élément','Elemento'),
    before:t('Huidig','Current','Bisher','Actuel','Actual'),
    after:t('Nieuw','New','Neu','Nouveau','Nuevo'),
    warning:t('Let op','Please note','Hinweis','À noter','Aviso'),
    blocked:t('Hernoemen nog niet mogelijk','Cannot rename yet','Umbenennen noch nicht möglich','Impossible de renommer pour le moment','Todavía no se puede renombrar'),
    mysql:t('Controleer bij Services of MySQL draait.','Check that MySQL is running under Services.','Prüfe unter Dienste, ob MySQL läuft.','Dans Services, vérifiez que MySQL est en cours d’exécution.','Verifica en Servicios que MySQL esté en ejecución.'),
    retry:t('Opnieuw controleren','Check again','Erneut prüfen','Vérifier à nouveau','Volver a comprobar'),
    back:t('Naam aanpassen','Edit name','Namen ändern','Modifier le nom','Editar nombre'),
    cancel:t('Annuleren','Cancel','Abbrechen','Annuler','Cancelar'),
    applying:t('Project wordt hernoemd…','Renaming project…','Projekt wird umbenannt…','Renommage du projet…','Renombrando proyecto…'),
    done:t('Project hernoemd','Project renamed','Projekt umbenannt','Projet renommé','Proyecto renombrado'),
    empty:t('Geen wijzigingen gevonden.','No changes found.','Keine Änderungen gefunden.','Aucun changement détecté.','No se han encontrado cambios.'),
  };
}

function message(error:unknown) {
  return String(error instanceof Error ? error.message : error)
    .replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i,'')
    .replace(/^(?:Error|TypeError):\s*/i,'')
    .split(/\r?\n\s*at /)[0].trim();
}

export function RenameProject({site,locale,action,close}:Props) {
  const copy=renameLabels(locale);
  const dialog=useRef<HTMLDialogElement>(null);
  const field=useRef<HTMLInputElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const inFlight=useRef(false);
  const [name,setName]=useState(site.name);
  const [plan,setPlan]=useState<RenamePlan>();
  const [error,setError]=useState('');
  const [step,setStep]=useState<'edit'|'checking'|'review'|'applying'>('edit');
  const applying=step==='applying', checking=step==='checking';
  const changed=!!name.trim() && name.trim()!==site.name;
  const blocked=!!plan && (!!plan.blockers.length || !plan.token || !plan.changes.length);
  const files=plan?.changes.find(item=>item.label==='Configuratie')?.to.split('\n')||[];
  const fileLabel={nl:'Bestanden',en:'Files',fr:'Fichiers',es:'Archivos',de:'Dateien'}[locale];
  const mysql=/mysql/i.test([error,...(plan?.blockers||[])].join(' '));

  useEffect(()=>{
    const modal=dialog.current!;
    modal.showModal();
    return ()=>modal.close();
  },[]);
  useEffect(()=>{
    if(step==='edit'){field.current?.focus();field.current?.select()}
    if(step==='review'){heading.current?.focus()}
  },[step]);

  async function preview() {
    if(!changed||inFlight.current)return;
    inFlight.current=true;
    setError('');setPlan(undefined);setStep('checking');
    try{
      const next:RenamePlan=await window.localdeck.renameProject({action:'preview',id:site.id,name:name.trim()});
      setPlan(next);
      setStep('review');
    }catch(e){setError(message(e));setStep('edit')}
    finally{inFlight.current=false}
  }

  async function apply() {
    if(!plan||blocked||step!=='review'||inFlight.current)return;
    inFlight.current=true;
    setStep('applying');setError('');
    try{
      const ok=await action(async()=>{
        try{
          const next:AppState=await window.localdeck.renameProject({action:'apply',id:site.id,name:name.trim(),token:plan.token});
          clearWebsiteCache([site.id]);
          return next;
        }catch(e){setError(message(e));throw e}
      },{success:{title:copy.done,message:site.name+' → '+plan.name}});
      if(ok)close(true);
      else{setPlan(undefined);setStep('edit')}
    }finally{inFlight.current=false}
  }

  // The confirmation is not a form submit: pressing Enter in the name field
  // can only request a preview, never approve a project move.
  return <dialog ref={dialog} role="dialog" aria-modal="true" className="ld13 ws-rename"
    aria-labelledby="rename-title" aria-describedby="rename-site" translate="no" lang={locale}
    onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();if(!applying)close(false)}}>
    <div className="rn-top">
      <span className="rn-icon"><TextCursorInput aria-hidden="true"/></span>
      <div>
        <h2 tabIndex={-1} ref={heading} id="rename-title">{plan ? copy.review : copy.title}</h2>
        <p id="rename-site">{site.name}{site.siteUrl && <> · {site.siteUrl}</>}</p>
      </div>
      <button type="button" className="rn-dismiss" disabled={applying} aria-label={copy.cancel} onClick={()=>close(false)}><X/></button>
    </div>
    <div className="rn-content" aria-busy={checking||applying}>
      {!plan ? <form id="rn-preview" onSubmit={e=>{e.preventDefault();void preview()}}>
        <label htmlFor="rename-name">{copy.label}</label>
        <input ref={field} id="rename-name" value={name} onChange={e=>{setName(e.target.value);setError('')}}
          required autoComplete="off" spellCheck={false} readOnly={checking} aria-describedby="rn-help"/>
        <p id="rn-help">{copy.help}</p>
      </form> : <>
        {plan.changes.length>0&&<div className="rn-table">
          <table aria-label={copy.review}>
            <thead><tr><th scope="col">{copy.item}</th><th scope="col">{copy.before}</th><th scope="col">{copy.after}</th></tr></thead>
            <tbody>{plan.changes.map((item,i)=><tr key={i}>
              <th scope="row">{copy.fields[item.label]||item.label}</th>
              <td>{item.from||'—'}</td>
              <td>{item.label==='Configuratie'&&files.length
                ? <details className="rn-files"><summary>{fileLabel} ({files.length})</summary>{files.map(file=><div key={file}>{file}</div>)}</details>
                : item.to||'—'}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        {plan.warnings.length>0&&<div className="rn-message">
          <b><Info aria-hidden="true"/>{copy.warning}</b>
          <ul>{plan.warnings.map((w,i)=><li key={i}>{w}</li>)}</ul>
        </div>}
      </>}
      {(error||blocked)&&<div className="rn-message rn-block" role="alert">
        <b><AlertTriangle aria-hidden="true"/>{copy.blocked}</b>
        {error||plan?.blockers.length ? <ul>
          {error&&<li>{error}</li>}
          {plan?.blockers.map((b,i)=><li key={i}>{b}</li>)}
          {mysql&&<li>{copy.mysql}</li>}
        </ul> : <p>{plan?.changes.length?copy.retry:copy.empty}</p>}
      </div>}
    </div>
    <div className="rn-actions">
      <button type="button" className="ghost" disabled={applying} onClick={()=>close(false)}>{copy.cancel}</button>
      {plan&&<button type="button" className="ghost" disabled={applying}
        onClick={()=>{setError('');setPlan(undefined);setStep('edit')}}><ArrowLeft/>{copy.back}</button>}
      {!plan ? <button type="submit" form="rn-preview" className="primary" disabled={!changed||checking}>
        {checking?<><LoaderCircle className="spin"/>{copy.checking}</>:<>{copy.preview}<ArrowRight/></>}
      </button> : blocked ? <button type="button" className="ghost" onClick={()=>void preview()}>{copy.retry}</button>
      : <button type="button" className="primary" disabled={applying} onClick={()=>void apply()}>
        {applying?<><LoaderCircle className="spin"/>{copy.applying}</>:<><Check/>{copy.title}</>}
      </button>}
    </div>
  </dialog>;
}
