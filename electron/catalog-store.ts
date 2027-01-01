import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,renameSync,writeFileSync,lstatSync} from 'node:fs';
import {readCheckedFile} from './safe-fs.js';
import {plainPath} from './removal-safety.js';
import {statfsSync} from 'node:fs';
import {observedVersion} from './application-inspection.js';
import {appDefaults,appKinds,phpFor,type CatalogEntry,type CatalogEvent,type CatalogView} from './catalog-options.js';
import type {AppKind,AppState,ApplicationRequest} from './types.js';
import {releases,joomlaLts,language,type ArchiveKind} from './application-archives.js';
import {wordpressVersion,wordpressSize} from './application-package.js';
import {applyChannel,channelStatus,latestAvailable} from './catalog-channel.js';
import {nextcloudVersion} from './application-nextcloud.js';
import {normalizePackage,packageFile} from './catalog-package.js';
import bundled from './catalog-bundle.json';

const checked=(s:unknown,n:number)=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=n&&!/[\x00-\x1F<>]/.test(s);
function asset(s:unknown){
 if(!s)return;
 if(typeof s!=='string'||s.length>420000||!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(s))throw Error('Kies een kleine PNG, JPEG of WebP.');
 return s;
}
export function normalizeEntry(e:CatalogEntry){
 const external=e?.kind==='package';
 if(!e||typeof e.id!=='string'||(external?e.id!=='pkg-'+e.slug:
   !appKinds.includes(e.kind)||e.id!==e.kind&&!/^custom-[a-f0-9-]{36}$/.test(e.id))
   ||e.popular!==undefined&&typeof e.popular!=='boolean'||e.hidden!==undefined&&typeof e.hidden!=='boolean'
   ||e.rank!==undefined&&(!Number.isInteger(e.rank)||e.rank<1||e.rank>999)
   ||!external&&e.package!==undefined
   ||!checked(e.name,55)||!checked(e.description,400)||!checked(e.category,40)||!checked(e.slug,40)||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(e.slug))
  throw Error('Controleer naam, categorie, mapnaam en omschrijving.');
 return {id:e.id,kind:e.kind,name:e.name,description:e.description,category:e.category,slug:e.slug,
  popular:e.popular===true,rank:e.rank??999,...(external?{package:normalizePackage(e.package)}:{}),
  hidden:e.hidden===true,logo:asset(e.logo),screenshot:asset(e.screenshot)};
}
const file=(base:string,name='catalog.json')=>plainPath(path.join(base,'applications',name));
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function catalogFile(name:string){
 try{return readCheckedFile(name,12000000)}
 catch(error){
  if((error as NodeJS.ErrnoException).code==='ENOENT')return;
  throw Error('Controleer het lokale catalogusbestand.',{cause:error});
 }
}
function load<T>(name:string,fallback:T):T{
 const data=catalogFile(name);
 return data===undefined?fallback:JSON.parse(data.toString('utf8'));
}
function write(name:string,value:unknown){
 const data=JSON.stringify(value);
 if(Buffer.byteLength(data)>12000000)throw Error('De catalogus mag maximaal 12 MB zijn.');
 mkdirSync(path.dirname(name),{recursive:true});
 const previous=catalogFile(name);
 const temp=plainPath(name+'.'+randomUUID()+'.tmp');
 writeFileSync(temp,data,{flag:'wx',mode:0o600});
 if(previous){
  const copy=temp+'.bak';
  writeFileSync(copy,previous,{flag:'wx',mode:0o600});
  renameSync(copy,plainPath(name+'.previous'));
 }
 renameSync(temp,name);
}
type CatalogBundle = (CatalogEntry|{empty:true})[];
export function catalogEntries(base:string,source:CatalogBundle=bundled as CatalogBundle){
 const local=load<CatalogEntry[]>(file(base),[]);
 // Only a missing development bundle uses defaults. A published list is authoritative.
 const all=new Map<string,CatalogEntry>();
 for(const e of source.length?source:appDefaults){
  if('empty' in e){if(e.empty===true&&source.length===1)break;throw Error('Ongeldige catalogus.')}
  const live=applyChannel(normalizeEntry(e));
  if(live)all.set(e.id,live);
 }
 // Local presets are personal, never a distribution or executable source.
 for(const row of local){
  if(row?.kind==='package')continue;
  const e=normalizeEntry(row),central=all.get(e.id);
  if(!all.has(e.kind))continue;
  all.set(e.id,{...e,hidden:e.hidden||!!central?.hidden||!!all.get(e.kind)?.hidden,popular:!!central?.popular,rank:central?.rank??999});
 }
 return {local,all,revision:digest(Array.from(all.values()))};
}
export function applicationVersion(kind:AppKind){
 return kind==='wordpress'?wordpressVersion:kind==='nextcloud'?nextcloudVersion:releases[kind as ArchiveKind]?.version||'1.0';
}

export function versionsFor(kind:AppKind){return kind==='joomla'?[applicationVersion(kind),joomlaLts.version]:[applicationVersion(kind)]}
export function catalogView(state:AppState,desktop=false):CatalogView{
 const base=state.settings.dataDirectory,{all,revision}=catalogEntries(base);
 const cards=Array.from(all.values()).map(e=>{
  const version=e.package?.version||applicationVersion(e.kind),meta=releases[e.kind as ArchiveKind];
  const installed=state.phpVersions.filter(v=>v.installed).map(v=>v.version);
  const local=(kind:string,v:string,size:number)=>lstatSync(file(base,'cache/'+kind+'-'+v+'.zip'),{throwIfNoEntry:false})?.size===size;
  const wp=()=>local('wordpress',wordpressVersion,wordpressSize);
  const cached=e.package?lstatSync(file(base,'cache/'+packageFile(e.package)),{throwIfNoEntry:false})?.size===e.package.size:meta?local(e.kind,version,meta.size)&&(e.kind!=='woocommerce'||wp()):e.kind==='wordpress'?wp():e.kind!=='nextcloud';
  const availability=desktop?{
   cachedVersions:[...(cached?[version]:[]),...(e.kind==='joomla'&&local('joomla',joomlaLts.version,joomlaLts.size)?[joomlaLts.version]:[])],
   dutchCached:(e.kind==='wordpress'||e.kind==='woocommerce')&&local('wordpress-nl',language.version,language.size),
  }:{};
  return {...e,...availability,version,latest:latestAvailable(e.id,version),versions:e.package?[version]:versionsFor(e.kind),cached,size:e.package?.size||meta?.size||(e.kind==='wordpress'?wordpressSize:0),php:e.package?.mode==='static'?undefined:phpFor(e.kind,state.settings.defaultPhpVersion,installed,version)};
 });
 const view:CatalogView={cards,revision,...channelStatus(),history:load<CatalogEvent[]>(file(base,'history.json'),[]).map(safeEvent)};
 if(desktop&&!state.settings.privacyMode&&!state.settings.simulationMode){
  try{const disk=statfsSync(base);view.freeBytes=disk.bsize*disk.bavail}catch{/* installer checks disk again */}
  view.observed=state.projects.flatMap(project=>(project.installedApps||[]).flatMap(app=>{
   const version=observedVersion(state,project,app);
   return version?[{projectId:project.id,slug:app.slug,version}]:[];
  }));
 }
 return view;
}
const safeEvent=({date,action,name,version,title}:CatalogEvent)=>({date,action,name,version,title});
export function catalogChange(state:AppState,req:{revision:string;entry:CatalogEntry;operation:string}){
 const base=state.settings.dataDirectory,{local,all,revision}=catalogEntries(base);
 if(!req||req.revision!==revision)throw Error('De catalogus is gewijzigd. Vernieuw eerst de pagina.');
 const source=req.entry,adding=req.operation==='add',old=all.get(source?.id);
 if(old?.kind==='package'||source?.kind==='package')throw Error('Externe pakketten worden op LocalDeck.nl beheerd.');
 if(adding&&!all.has(source?.kind))throw Error('Deze toepassing staat niet meer in de catalogus.');
 if(!['add','save','hide','restore','reset'].includes(req.operation)||!adding&&!old)throw Error('Onbekende toepassing.');
 const next=local.filter(e=>adding||e.id!==source.id);
 if(req.operation!=='reset'){
  const item=adding?{...source,id:'custom-'+randomUUID(),hidden:false}:
   req.operation==='save'?{...source,id:old!.id,kind:old!.kind,hidden:old!.hidden}:
   {...old!,hidden:req.operation==='hide'};
  if(next.length>=150)throw Error('Maximaal 150 eigen vermeldingen.');
  next.push(normalizeEntry({...item,popular:false,rank:999}));
 }
 write(file(base),next);
 return catalogView(state);
}
export function verifySelection(state:AppState,input:ApplicationRequest){
 const card=catalogEntries(state.settings.dataDirectory).all.get(input.catalogId??input.kind);
 if(!card||card.kind!==input.kind||card.hidden||
    (card.package?input.version!==card.package.version||input.packageSha!==card.package.sha:
     !!input.version&&!versionsFor(input.kind).includes(input.version)))throw Error('Vernieuw de catalogus en controleer de gekozen versie.');
 return card;
}
export function rememberEvent(base:string,entry:CatalogEvent){
 try{
  const path=file(base,'history.json');
  write(path,[entry,...load<CatalogEvent[]>(path,[])].slice(0,100).map(safeEvent));
 }catch{console.warn('Geschiedenis van toepassingen kon niet worden opgeslagen.')}
}

export function includedIds(){
 const items:CatalogBundle=bundled.length?bundled:appDefaults;
 return new Set(items.flatMap(e=>'empty' in e||e.hidden?[]:[e.id]));
}

// Record what changed, not the mere availability of a new upstream version.
// Only version numbers are persisted here. Never use local data to select executable code.
export function catalogAnnouncements(state:AppState,before:CatalogView,next:CatalogView){
 const base=state.settings.dataDirectory,target=file(base,'catalog-versions.json');
 const previous=load<Record<string,string>>(target,{});
 const versions:Record<string,string>={};
 const changes:string[]=[];
 const baseline=new Map(before.cards.map(c=>[c.id,c]));
 for(const entry of next.cards){
  if(entry.hidden||entry.id.startsWith('custom-'))continue;
  const old=baseline.get(entry.id);
  for(const [index,v] of entry.versions.entries()){
   const id=entry.id+':'+index;
   versions[id]=v;
   const from=previous?.[id]||old?.versions[index];
   if(!from||typeof from!=='string'||!/^[a-z0-9._+-]{1,48}$/i.test(from)||v.localeCompare(from,'en',{numeric:true})<=0)continue;
   const name=entry.name+(index?' LTS':'');
   changes.push(name+' '+from+' → '+v);
   rememberEvent(base,{date:new Date().toISOString(),action:'Catalogus bijgewerkt',name,title:from+' → '+v,version:v});
  }
 }
 if(JSON.stringify(previous)!==JSON.stringify(versions))write(target,versions);
 return changes.slice(0,2).join(' · ')+(changes.length>2?' +'+(changes.length-2):'');
}
