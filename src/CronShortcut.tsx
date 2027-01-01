import {Clock3} from 'lucide-react';

export const cronEvent='localdeck:cron';
export function CronShortcut({state,project,menu=false}:{state:AppState;project:Project;menu?:boolean}){
 const en=state.settings.language==='en';
 return <button type="button" className={menu?undefined:'ghost'} disabled={state.settings.privacyMode}
  onClick={()=>window.dispatchEvent(new CustomEvent(cronEvent,{detail:project.id}))}
  aria-label={(en?'Cron jobs':'Cronjobs')+(state.settings.privacyMode?'':' · '+project.name)} translate="no">
  <Clock3/>{en?'Cron jobs':'Cronjobs'}
 </button>;
}
