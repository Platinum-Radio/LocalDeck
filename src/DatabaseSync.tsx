import {useState} from 'react';
import {RefreshCw} from 'lucide-react';
import type {StateAction} from './ControlCenter';

export function DatabaseSync({state,action}:{state:AppState;action:StateAction}){
 const [busy,setBusy]=useState(false);
 const en=state.settings.language==='en';
 const t=(nl:string,eng:string)=>en?eng:nl;
 const ready=state.services.some(s=>s.id==='mysql'&&s.status==='running'&&s.health==='healthy'&&s.pid);
 const sync=state.databaseSync;
 const time=sync?.checkedAt?new Date(sync.checkedAt).toLocaleTimeString(en?'en-GB':'nl-NL'):'';
 if(state.settings.simulationMode)return <small>{t('Simulatie','Simulation')}</small>;
 const label=!ready?t('MySQL offline · laatst bekende lijst','MySQL offline · cached list'):
  sync?.failed?t('Synchronisatie mislukt · laatst bekende lijst','Sync failed · cached list'):
  time?t('Automatisch bijgewerkt','Auto-synced'):t('Synchroniseren…','Syncing…');
 async function refresh(){
  setBusy(true);
  try{
   await action(()=>window.localdeck.refreshDatabases(),{
    success:next=>({title:t('MySQL gesynchroniseerd','MySQL synced'),message:next.databases.length+' '+t('databases gevonden.','databases found.')})
   });
  }finally{setBusy(false)}
 }
 return <div className="catalog-sync">
  <small>{label}{time&&' · '+time}</small>
  <button className="ghost" disabled={!ready||busy} onClick={refresh}><RefreshCw/>{busy?t('Bezig…','Syncing…'):t('Nu synchroniseren','Sync now')}</button>
 </div>;
}
