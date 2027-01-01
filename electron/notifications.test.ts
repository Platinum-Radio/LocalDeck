import {afterEach,expect,it,vi} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Notifications} from '../src/Notifications';
import {importantNotifications, notificationLimit} from './notifications.js';
import type {AppSettings,LogEntry,ServiceState,SecurityFinding} from './types.js';

afterEach(()=>vi.unstubAllGlobals());

function entry(message:string,level:LogEntry['level']='warning',source='Apache',second=0):LogEntry{
 return {id:source+second,at:new Date(1000*second).toISOString(),level,source,message};
}
const state=(logs:LogEntry[],services:ServiceState[]=[],securityFindings:SecurityFinding[]=[])=>({logs,services,securityFindings});
const apache:ServiceState={id:'apache',name:'Apache',port:80,status:'running',health:'healthy',description:'web',version:'2.4',installed:true};
const critical:SecurityFinding={id:'critical',severity:'critical',category:'TLS',title:'TLS settings',detail:'Misconfiguration',fixable:true,resolved:false};

it('does not display the service name twice in a port conflict',()=>{
 const error='MySQL: poort 3308 is bezet door een ander proces.';
 const [alert]=importantNotifications(state([],[{...apache,id:'mysql',name:'MySQL',status:'error',error}]));
 expect(alert).toMatchObject({source:'MySQL',message:'poort 3308 is bezet door een ander proces.'});
});
it('omits routine notices, successful runs, normal stops, deletions and non-actionable stderr',()=>{
 const logs=[
  entry('Database verwijderd.'),entry('Alle PHP-versiepools zijn gestopt.'),entry('Apache is gestopt.'),
  entry('Project toegevoegd','success'),entry('Starten','info'),entry('PHP Deprecated'),entry('Site: score 85/100.'),
 ];
 expect(importantNotifications(state(logs))).toEqual([]);
});
it('keeps actionable warnings and distinct errors, groups repeated lines without changing raw log data',()=>{
 const entries=[
  entry('[Wed Dec 30 18:14:00.015451 2026] [core:error] [pid 231:tid 10] Access denied','error','Apache',3),
  entry('[Wed Dec 30 18:14:01.111111 2026] [core:error] [pid 294:tid 90] Access denied','warning','Apache',6),
  entry('Verbinding mislukt','warning','MySQL',5),entry('Opslag mislukt','warning','MySQL',4),
  entry('Opslag mislukt','error','Apache',1)
 ];
 const backup=structuredClone(entries);
 const result=importantNotifications(state(entries));
 expect(result.map(item=>item.level)).toEqual(['error','error','warning','warning']);
 expect(result[0]).toMatchObject({at:entries[1].at,source:'Apache',occurrences:2,message:'[core:error] Access denied'});
 expect(entries).toEqual(backup);
});
it('represents service failures once and drops transient warnings when recovered',()=>{
 const logs=[entry('Onverwacht gestopt; herstelpoging 2/3.'),entry('Proces onverwacht gestopt.','error')];
 const problem={...apache,status:'error' as const,error:'Proces onverwacht gestopt.'};
 expect(importantNotifications(state(logs,[problem]))).toEqual([expect.objectContaining({id:'service:apache',occurrences:1})]);
 expect(importantNotifications(state(logs,[apache]))).toEqual([]);
 expect(importantNotifications(state([],[{...apache,health:'unreachable'}]))).toHaveLength(1);
});
it('shows live incidents before log history and allows access to all pages, including critical findings',()=>{
 const logs=Array.from({length:15},(_,i)=>entry('Error '+i,'error','API',i));
 logs.push(entry('Fatal: disk full','warning','MySQL',0));
 const result=importantNotifications(state(logs,[{...apache,status:'error'}],[
  critical,{...critical,id:'resolved',resolved:true},{...critical,id:'minor',severity:'warning'}
 ]));
 expect(notificationLimit).toBe(5);
 expect(result).toHaveLength(18);
 expect(result.slice(0,notificationLimit).map(item=>item.id)).toEqual([
  'security:critical','service:apache','log:MySQL0','log:API14','log:API13',
 ]);
});

it('renders at most five notices, with an overview link and no private source or message in privacy mode',()=>{
 const items=importantNotifications(state(Array.from({length:8},(_,i)=>entry('Sensitive '+i,'error','Private site',i))));
 const render=(privacyMode:boolean)=>renderToStaticMarkup(createElement(Notifications,{
  settings:{language:'nl',privacyMode} as AppSettings,items,openAll:()=>{},
 }));
 const html=render(false);
 expect(html.match(/<li /g)).toHaveLength(5);
 expect(html).toContain('Meldingen en logboek');
 expect(html).toContain('Sensitive 7');
 expect(html).not.toContain('Sensitive 2');
 expect(render(true)).not.toMatch(/Private site|Sensitive/);
});

it('renders the empty notification list in every desktop language',()=>{
 const expected={nl:'Geen belangrijke meldingen.',en:'No important notifications.',de:'Keine wichtigen Meldungen.',fr:'Aucune notification importante.',es:'No hay notificaciones importantes.'};
 for(const [lang,message] of Object.entries(expected)){
  vi.stubGlobal('localStorage',{getItem:()=>lang});
  const settings={language:lang==='nl'?'nl':'en'} as AppSettings;
  expect(renderToStaticMarkup(createElement(Notifications,{settings,items:[]}))).toContain(message);
 }
});
