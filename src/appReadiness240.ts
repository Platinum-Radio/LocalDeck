import {phpFor,sqlApp,requiredSpaceMiB,type CatalogCard,type CatalogView} from '../electron/catalog-options';
import type {AppState,AppKind} from '../electron/types';

// Fixed publisher links, never supplied by a catalog or an installed project.
export const appDocumentation:Partial<Record<AppKind,string>>={
 "wordpress": "https://wordpress.org/documentation/",
 "woocommerce": "https://woocommerce.com/documentation/woocommerce/",
 "joomla": "https://manual.joomla.org/",
 "drupal": "https://www.drupal.org/docs",
 "grav": "https://learn.getgrav.org/",
 "prestashop": "https://docs.prestashop-project.org/",
 "opencart": "https://docs.opencart.com/",
 "phpbb": "https://www.phpbb.com/support/docs/",
 "flarum": "https://docs.flarum.org/",
 "humhub": "https://docs.humhub.org/",
 "mediawiki": "https://www.mediawiki.org/wiki/Manual:Upgrading",
 "dokuwiki": "https://www.dokuwiki.org/manual",
 "piwigo": "https://doc.piwigo.org/",
 "osticket": "https://docs.osticket.com/",
 "dolibarr": "https://wiki.dolibarr.org/",
 "matomo": "https://matomo.org/guide/",
 "yourls": "https://yourls.org/docs",
 "moodle": "https://docs.moodle.org/",
 "laravel": "https://laravel.com/docs",
 "symfony": "https://symfony.com/doc/current/index.html",
 "nextcloud": "https://docs.nextcloud.com/",
 "kanboard": "https://docs.kanboard.org/"
};

export function recentlyChanged(data:CatalogView|undefined,now=Date.now()){
 const ids=new Map<string,number>();
 for(const event of data?.history||[]){
  const date=Date.parse(event.date);
  if(event.action!=='Catalogus bijgewerkt'||!Number.isFinite(date)||date>now||now-date>30*86400000)continue;
  for(const entry of data?.cards||[]){
   if(!entry.hidden&&[entry.name,entry.name+' LTS'].includes(event.name)&&entry.versions.includes(event.version))
    ids.set(entry.id,Math.max(ids.get(entry.id)||0,date));
  }
 }
 return ids;
}

export function spaceAvailable(kind:AppKind,freeBytes?:number){
 return freeBytes===undefined||freeBytes>=requiredSpaceMiB(kind)*1024**2;
}

export function appRequirements(state:Pick<AppState,'services'|'settings'|'phpVersions'>,card:CatalogCard,projectPhp?:string){
 const current=projectPhp||state.settings.defaultPhpVersion;
 const versions=state.phpVersions.filter(v=>v.installed).map(v=>v.version);
 const preferred=card.package?.mode==='static'?undefined:phpFor(card.kind,current,versions,card.version);
 const mysql=sqlApp(card.kind,card.package?.mode);
 const missing:string[]=[];
 const installed=(id:string)=>state.settings.simulationMode||state.services.some(s=>s.id===id&&s.installed);
 if(card.kind==='nextcloud')return {mysql:false,preferred:undefined,missing,docker:true};
 if(!installed('apache'))missing.push('Apache');
 if(mysql&&!installed('mysql'))missing.push('MySQL');
 if(preferred&&(!installed('php')||!versions.includes(preferred)||projectPhp&&preferred!==current))missing.push('PHP '+preferred);
 return {mysql,preferred,missing,docker:false};
}
