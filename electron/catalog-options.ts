import type {AppKind} from './types.js';
export interface CatalogEntry {
 id:string;kind:AppKind;name:string;category:string;slug:string;description:string;
 popular?:boolean;rank?:number;package?:import('./catalog-package.js').NewPackage;
 hidden?:boolean;logo?:string;screenshot?:string;
}
export interface CatalogCard extends CatalogEntry {
 version:string;versions:string[];cached:boolean;size:number;php?:string;
 latest?:string;dutchCached?:boolean;cachedVersions?:string[];
}
export function installedUpdate(card:Pick<CatalogCard,'kind'|'hidden'|'version'|'versions'>,installed:string){
 if(card.hidden)return;
 // A newer Joomla major is a migration, not an update to an LTS installation.
 const target=card.kind==='joomla'
  ?card.versions.find(v=>v.split('.')[0]===installed.split('.')[0])
  :card.version;
 return target&&target.localeCompare(installed,'en',{numeric:true})>0?target:undefined;
}
export interface CatalogView {
 cards:CatalogCard[];revision:string;history:CatalogEvent[];checked?:string;unreachable?:boolean;
 freeBytes?:number;observed?:{projectId:string;slug:string;version:string}[];
}
export interface CatalogEvent {date:string;action:string;name:string;version:string;title:string}
const full:Record<Exclude<AppKind,'package'>,[string,string,string,string]>={
 wordpress:['WordPress','Websites & blogs','wordpress','Publiceer artikelen en pagina’s met een eigen WordPress-beheeromgeving.'],
 joomla:['Joomla','Websites & blogs','joomla','Bouw een website met menu’s, artikelen en meertalige inhoud.'],
 drupal:['Drupal','Websites & blogs','drupal','Organiseer uitgebreide websites met eigen inhoudstypen, rollen en rechten.'],
 grav:['Grav','Websites & blogs','grav','Bouw een snelle site met Markdown en het Grav-beheerpaneel. De inhoud wordt bewaard in bestanden.'],
 woocommerce:['WooCommerce','Webwinkels','winkel','Maak een nieuwe WordPress-webwinkel met WooCommerce voor producten, betalingen en bestellingen.'],
 prestashop:['PrestaShop','Webwinkels','winkel','Beheer een webwinkel met producten, bestellingen en klanten.'],
 opencart:['OpenCart','Webwinkels','opencart','Zet een winkel op met productcategorieën, voorraadbeheer en een eigen bestelproces.'],
 phpbb:['phpBB','Community','forum','Start een forum met onderwerpen, gebruikersgroepen en moderatie.'],
 flarum:['Flarum','Community','flarum','Start een discussieforum met tags, gebruikersprofielen en meldingen.'],
 humhub:['HumHub','Community','community','Bouw een besloten sociaal netwerk met groepen, profielen en een tijdlijn.'],
 mediawiki:['MediaWiki','Documentatie','mediawiki','Werk samen aan artikelen, bekijk de bewerkingsgeschiedenis en beheer toegangsrechten.'],
 dokuwiki:['DokuWiki','Documentatie','dokuwiki','Schrijf documentatie en beheer paginaversies in tekstbestanden, zonder database.'],
 piwigo:['Piwigo','Fotografie','fotos','Orden foto’s in albums en bepaal per groep wie de afbeeldingen mag bekijken.'],
 osticket:['osTicket','Klantenservice','support','Behandel vragen met tickets, afdelingen en een portaal voor klanten.'],
 dolibarr:['Dolibarr','Zakelijk','dolibarr','Beheer contacten, offertes, facturen en voorraad met afzonderlijke ERP- en CRM-modules.'],
 matomo:['Matomo','Statistieken','statistieken','Test webstatistieken en volg paginaweergaven, verwijzingen en doelen op je eigen installatie.'],
 yourls:['YOURLS','Gereedschap','links','Maak korte links en meet hoe vaak een doorverwijzing is gebruikt.'],
 moodle:['Moodle','Onderwijs','moodle','Richt cursussen in met lesmateriaal, opdrachten, toetsen en deelnemers.'],
 laravel:['Laravel','Ontwikkeling','laravel','Start een PHP-project met Laravel, Composer en een eigen database. Internet nodig voor afhankelijkheden.'],
 symfony:['Symfony','Ontwikkeling','symfony','Begin met een Symfony-project, Composer en een lokale database. Internet nodig voor afhankelijkheden.'],
 nextcloud:['Nextcloud','Bestanden','nextcloud','Bewaar en deel bestanden via een eigen lokale cloud.'],
 kanboard:['Kanboard','Productiviteit','kanboard','Plan samen projecten met taakborden, deadlines en meerdere gebruikers.'],
 portfolio:['Portfolio','Portfolio','portfolio','Laat je werk zien met een aanpasbare projectgalerij en contactlink.'],
 knowledge:['Kennisbank','Documentatie','wiki','Maak een doorzoekbare verzameling artikelen en veelgestelde vragen.'],
 board:['Takenbord','Productiviteit','taken','Plan taken in drie kolommen. Je taken blijven in deze browser op dit adres.']
};
const initialPopular:string[]=["wordpress","woocommerce","joomla","drupal","phpbb","laravel"];
export const appKinds:AppKind[]=Object.keys(full) as AppKind[];
export const appDefaults=appKinds.map((kind,index)=>{
 const [name,category,slug,description]=full[kind as keyof typeof full];
 const place=initialPopular.indexOf(kind);
 return {id:kind,kind,name,category,slug,description,hidden:false,popular:place!==-1,rank:place===-1?index+10:place+1} as CatalogEntry;
});
export const knownKind=(kind:AppKind)=>kind==='package'||appKinds.includes(kind);
export function popularCards<T extends CatalogEntry>(cards:T[]){
 return cards.filter(c=>c.popular&&!c.hidden).sort((a,b)=>(a.rank??999)-(b.rank??999)||a.id.localeCompare(b.id)).slice(0,8);
}
export const framework=(kind:AppKind)=>kind==='symfony'||kind==='laravel';
export const needsLogin=(kind:AppKind)=>kind!=='package'&&!framework(kind)&&!['knowledge','portfolio','board'].includes(kind);
export const sqlApp=(kind:AppKind,mode?:string)=>kind==='package'?mode==='mysql':!['knowledge','portfolio','board','nextcloud','grav','dokuwiki'].includes(kind);
export const routed=(kind:AppKind)=>['drupal','prestashop','grav','yourls','osticket','opencart','humhub','moodle','laravel','symfony','flarum','dolibarr','matomo','mediawiki','piwigo','woocommerce'].includes(kind);
export const wpApp=(kind:AppKind)=>kind==='wordpress'||kind==='woocommerce';
export function requiredSpaceMiB(kind:AppKind){
 if(kind==='package')return 1024;
 if(['portfolio','knowledge','board','nextcloud'].includes(kind))return 0;
 return ['prestashop','moodle','mediawiki','dolibarr'].includes(kind)?1500:700;
}
export function needsNetwork(card:CatalogCard,language:string,version=card.version){
 if(framework(card.kind)||card.kind==='nextcloud')return true;
 if(wpApp(card.kind)&&language==='nl'&&!card.dutchCached)return true;
 return card.cachedVersions?!card.cachedVersions.includes(version):!card.cached;
}
export function applicationUpgrade(card:CatalogCard,current:string){
 if(card.hidden||!current)return;
 // Skeleton tags are not framework versions. Keep them out of patch alerts.
 if(framework(card.kind))return;
 const target=installedUpdate(card,current);
 if(!target)return;
 const sameMajor=target.split('.')[0]===current.split('.')[0];
 const admin=sameMajor&&['wordpress','woocommerce','joomla','grav','piwigo','matomo'].includes(card.kind);
 return {target,admin,sameMajor};
}
export function phpFor(kind:AppKind,current:string,installed:string[],version?:string){
 if(kind==='package')return installed.includes(current)?current:'8.5';
 if(!appKinds.includes(kind)||['board','portfolio','knowledge','nextcloud'].includes(kind))return;
 const php85=['moodle','flarum','humhub','osticket','symfony','laravel'].includes(kind)||(kind==='drupal'&&version?.startsWith('12.'));
 const accepted=php85?['8.5']:kind==='joomla'||kind==='drupal'||kind==='grav'?['8.5','8.4','8.3']:['8.5','8.4','8.3','8.2'];
 return accepted.includes(current)&&installed.includes(current)?current:accepted.find(v=>installed.includes(v))||'8.5';
}
