import {ChevronDown, Code2, Plus} from 'lucide-react';
import './php-switch.css';

export const phpEvent = 'localdeck:php-manager';

export function PhpAdd({state}:{state:AppState}){
 return <button type="button" className="ghost" aria-haspopup="dialog" translate="no"
  onClick={()=>window.dispatchEvent(new CustomEvent(phpEvent,{detail:''}))}>
  <Plus/>{state.settings.language==='en'?'Add PHP':'PHP toevoegen'}
 </button>;
}

type Props = {state: AppState; project: Project; disabled?: boolean; expanded?: boolean; healthy?: boolean};
export function PhpSwitch({state, project, disabled, expanded, healthy}: Props) {
 const en = state.settings.language === 'en';
 const name = state.settings.privacyMode ? '' : ' · '+project.name;
 const status = healthy === undefined ? '' : healthy ? ' · OK' : en ? ' · Review' : ' · Controle nodig';
 const label = state.settings.privacyMode ? (en?'Privacy mode enabled':'Privacymodus actief') :
  (en ? 'Manage PHP for this website' : 'PHP voor deze website beheren')+name+' · PHP '+project.phpVersion+status;
 return <button className="php240-switch" type="button" disabled={disabled||state.settings.privacyMode}
  data-flag={healthy === undefined ? undefined : healthy ? 'good' : 'warn'}
  data-wide={!!expanded} aria-haspopup="dialog" translate="no" title={label} aria-label={label}
  onClick={()=>window.dispatchEvent(new CustomEvent(phpEvent,{detail:project.id}))}>
  {expanded&&<Code2/>}{expanded?'PHP Manager':'PHP'} {project.phpVersion}<ChevronDown/>
 </button>;
}

type SelectorProps = {state:AppState; value:string; select:(version:string)=>void; disabled?:boolean};
export function NewSitePhp({state, value, select, disabled}:SelectorProps) {
 const en = state.settings.language === 'en';
 return <label className="php240-new" translate="no">
  {en?'PHP version':'PHP-versie'}
  <select value={value} onChange={event=>select(event.currentTarget.value)} disabled={disabled}>
   <option value="">{en?'Follow default':'Standaard volgen'} · PHP {state.settings.defaultPhpVersion}</option>
   <optgroup label={en?'Pin to version':'Versie vastzetten'}>
    {state.phpVersions.filter(v=>v.installed||state.settings.simulationMode).map(v=>
     <option key={v.version} value={v.version}>PHP {v.version} · {en?'Fixed':'Vast'}{v.version.split('.').length>2?(en?' · Imported':' · Geïmporteerd'):''}</option>)}
   </optgroup>
  </select>
 </label>;
}
