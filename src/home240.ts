import type {AppState,Project,ServiceId} from '../electron/types';
import {effectiveLanguage,type UiLanguage} from './i18n';

export function homeCopy(language:UiLanguage){
 const current=effectiveLanguage(language);
 return (nl:string,en:string,de:string,fr:string,es:string)=>({nl,en,de,fr,es})[current];
}

const local=(host?:string)=>!host||['127.0.0.1','localhost','::1'].includes(host.trim().toLowerCase());
export function projectDatabases(p:Project){
 const env=p.profile?.env||{};
 const primary=local(env.DB_HOST)&&(env.DB_CONNECTION||p.profile?.databaseEngine||'mysql')==='mysql'
  ?p.profile?.databaseName||env.DB_DATABASE:undefined;
 return [...new Set([primary,...(p.linkedDatabases||[]).map(d=>d.name),
  ...(p.installedApps||[]).map(a=>a.database?.name)].filter((name):name is string=>!!name))];
}

// An optional tool being switched off does not make the sites unhealthy.
// Check every project's dependencies, even when it is hidden by a filter.
export function workspaceStatus(state:Pick<AppState,'services'|'projects'|'mailAddresses'|'settings'>){
 const t=homeCopy(state.settings.language);
 const needed=new Set<ServiceId>(['apache','php']);
 for(const p of state.projects){
  const profile=p.profile,env=profile?.env||{};
  if(projectDatabases(p).length||(['wordpress','laravel','drupal'].includes(p.template||'')&&
    local(env.DB_HOST)&&(env.DB_CONNECTION||profile?.databaseEngine||'mysql')==='mysql'))needed.add('mysql');
  if(local(env.REDIS_HOST)&&(env.REDIS_HOST||[env.QUEUE_CONNECTION,env.CACHE_DRIVER,env.CACHE_STORE,env.SESSION_DRIVER].includes('redis')))needed.add('redis');
  if(profile?.mailMode==='capture'&&local(env.MAIL_HOST)&&(env.MAIL_HOST||env.MAIL_MAILER==='smtp'||state.mailAddresses.some(a=>a.projectId===p.id)))needed.add('mail');
 }
 const missing=[...needed].filter(id=>!state.services.some(s=>s.id===id&&s.status==='running'&&s.health==='healthy'&&!s.error));
 const faults=state.services.filter(s=>s.error||s.status==='error'||s.health==='unreachable');
 const pending=state.services.some(s=>!!s.pending||s.status==='starting');
 const ready=!pending&&!missing.length&&!faults.length;
 const label=pending?t('Services wijzigen…','Updating services…','Dienste ändern…','Services en cours…','Actualizando servicios…')
  :faults.length?t('Controleer services','Check services','Dienste prüfen','Vérifier les services','Revisar servicios')
  :ready?t('Alle benodigde services werken','All required services ready','Alle nötigen Dienste laufen','Services requis actifs','Servicios necesarios activos')
  :!state.services.some(s=>s.status==='running')?t('Alles gestopt','All stopped','Alle gestoppt','Tout est arrêté','Todo detenido')
  :t('Services nodig','Services needed','Dienste erforderlich','Services requis','Servicios necesarios')+': '+missing.map(id=>state.services.find(s=>s.id===id)?.name||id).join(', ');
 return {label,ready,pending,issues:faults.length,needed:[...needed]};
}

export type Widget='sites'|'services'|'monitor'|'databases'|'tools';
export type LayoutEntry={id:Widget;wide:boolean;hidden:boolean};
const key='localdeck.workspace.layout.v1';
export const defaultLayout:LayoutEntry[]=[
 {id:'sites',wide:true,hidden:false},{id:'services',wide:true,hidden:false},
 {id:'databases',wide:false,hidden:false},{id:'tools',wide:false,hidden:false},
 {id:'monitor',wide:true,hidden:false}
];
// Only known widget IDs and two display flags are accepted and persisted.
export function safeLayout(raw:unknown):LayoutEntry[]{
 if(!Array.isArray(raw)||raw.length!==defaultLayout.length)return defaultLayout;
 const result:LayoutEntry[]=[];
 for(const value of raw){
  const id=defaultLayout.find(v=>v.id===value?.id)?.id;
  if(!id||result.some(v=>v.id===id)||typeof value.hidden!=='boolean'||typeof value.wide!=='boolean')return defaultLayout;
  result.push({id,hidden:value.hidden,wide:value.wide});
 }
 return result.every(v=>v.hidden)?defaultLayout:result;
}
export function readLayout(){
 try{return safeLayout(JSON.parse(localStorage.getItem(key)||'null'))}catch{return defaultLayout}
}
export function saveLayout(layout:LayoutEntry[]){
 try{localStorage.setItem(key,JSON.stringify(safeLayout(layout)))}catch{/* Keep the in-session choice. */}
}
export function moveWidget(layout:LayoutEntry[],id:Widget,to:number){
 const from=layout.findIndex(w=>w.id===id);
 if(from<0||to<0||to>=layout.length||from===to)return layout;
 const next=layout.slice();
 next.splice(to,0,...next.splice(from,1));
 return next;
}
