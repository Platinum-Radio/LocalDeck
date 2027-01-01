import type {AppState} from './types.js';

export const notificationLimit=5;
export type AlertLevel='critical'|'error'|'warning';
export interface ImportantNotification {
 id:string;
 level:AlertLevel;
 source:string;
 message:string;
 at?:string;
 occurrences:number;
}
type AlertState=Pick<AppState,'services'|'securityFindings'|'logs'>;
const priority:Record<AlertLevel,number>={critical:0,error:1,warning:2};
// Runtime logs also label normal stops, deletions and tool stderr as warnings.
// Never surface these merely because they arrived on the warning channel.
const critical=/\b(?:crit(?:ical)?|kritiek|kritieke|fatal|fataal|panic|emerg|corrupt(?:ed|ion)?|disk full|no space left|schijfruimte op)\b/i;
const actionable=/\b(?:mislukt|failed|failure|geweigerd|denied|onbereikbaar|unreachable|onverwacht gestopt|unexpected exit|crash(?:ed)?|timed? out|timeout|niet (?:beschikbaar|bereikbaar)|kan niet|kon niet|ontsleuteld|in use|bezet|luistert niet|certificate expired|certificaat verlopen|hash mismatch)\b/i;
const lifecycle=/^(?:Proces onverwacht gestopt|Onverwacht gestopt; herstelpoging|Procesfout:)|\b(?:poort \d+ is bezet|luistert niet op poort|kon niet gezond starten)\b/i;
const clean=(value:string)=>value
 .replace(/^(?:\[(?:[A-Z][a-z]{2} \w{3} |[\d-]{1,10}[- :T])[\w\s.:+-]*\]\s*|\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d[.\dZ:+-]*\s*)/,'')
 .replace(/\[pid \d+(?::tid \d+)?\]\s*/gi,'')
 .replace(/\s+/g,' ').trim();

// One shared selection for the sidebar, dashboard and notifications page.
// The logbook itself is never filtered or mutated here.
export function importantNotifications(state:AlertState){
 const items=new Map<string,ImportantNotification>();
 const services=new Map(state.services.map(s=>[s.name.toLowerCase(),s]));
 function add(alert:Omit<ImportantNotification,'occurrences'>,scope=''){
  const prefix=alert.source.toLowerCase();
  for(const separator of [': ',' · ']){
   if(prefix&&alert.message.toLowerCase().startsWith(prefix+separator))alert={...alert,message:alert.message.slice(prefix.length+separator.length)};
  }
  const key=JSON.stringify([scope,alert.source.toLowerCase(),clean(alert.message).toLowerCase()]);
  const item=items.get(key);
  if(!item){items.set(key,{...alert,occurrences:1});return}
  if(priority[alert.level]<priority[item.level])item.level=alert.level;
  if(alert.at&&item.at){
   item.occurrences++;
   if(alert.at>item.at)Object.assign(item,{at:alert.at,message:alert.message,id:alert.id});
  }
 }
 for(const issue of state.securityFindings){
  if(issue.resolved||issue.severity!=='critical')continue;
  add({id:'security:'+issue.id,source:issue.category,level:'critical',message:issue.title+(issue.detail?' · '+issue.detail:'')},issue.projectId);
 }
 for(const service of state.services){
  if(service.status!=='error'&&!service.error&&!(service.status==='running'&&service.health==='unreachable'))continue;
  add({id:'service:'+service.id,source:service.name,message:service.error||'',level:'error'});
 }
 for(const log of state.logs){
  if(log.level==='info'||log.level==='success'||!log.message.trim())continue;
  const message=clean(log.message);
  if(!message)continue;
  const severe=critical.test(message);
  if(!severe&&log.level==='warning'&&!actionable.test(message))continue;
  // Active incidents are already represented above. Don't keep failed
  // start/stop attempts in the bell after a service has recovered.
  if(!severe&&services.has(log.source.toLowerCase())&&lifecycle.test(message))continue;
  add({id:'log:'+log.id,level:severe?'critical':log.level,source:log.source,message,at:log.at});
 }
 return [...items.values()].sort((a,b)=>
  Number(!!a.at)-Number(!!b.at)||priority[a.level]-priority[b.level]||(b.at||'').localeCompare(a.at||''));
}
