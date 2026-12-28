import {lstatSync,readdirSync} from 'node:fs';
import path from 'node:path';
import type {RuntimeManager} from './runtime.js';
import type {WebsiteIssue,WebsiteRemoval} from './types.js';

// Do not treat inaccessible parents, a disconnected drive, junctions or changed
// file types as a deletion. A missing site must be absent in two successive scans.
export function siteFolderStatus(site:string):'exists'|'missing'|'unknown' {
 try {
  if(!path.isAbsolute(site))return 'unknown';
  const info=lstatSync(site);
  return info.isDirectory()&&!info.isSymbolicLink()?'exists':'unknown';
 }catch(error){
  if((error as NodeJS.ErrnoException).code!=='ENOENT')return 'unknown';
  try{
   const parent=path.dirname(site),base=path.basename(site).toLowerCase();
   if(lstatSync(parent).isSymbolicLink())return 'unknown';
   return readdirSync(parent).some(item=>item.toLowerCase()===base)?'unknown':'missing';
  }catch{return 'unknown'}
 }
}

// A checkbox approves the exact preview issued by the main process. Do not
// accept names, paths or an arbitrary truthy value from the renderer.
export function approvedRemovalName(preview:WebsiteRemoval|undefined,id:string,signature:string,confirmed:unknown){
 if(confirmed!==true)throw Error('Vink eerst aan dat je de website definitief wilt verwijderen.');
 if(!preview||preview.projectId!==id||!signature||signature!==preview.signature)
  throw Error('Controleer eerst welke gegevens worden verwijderd.');
 return preview.name;
}

export class WebsiteMonitor {
 private observations=new Map<string,number>();
 private lastIssues:WebsiteIssue[]=[];
 private dbCheck?:{key:string;time:number;names:string[]};
 private inProgress=false;
 constructor(private runtime:RuntimeManager,private onRoutesChanged:()=>void=()=>{}){}

 private async existing(databases:string[],force=false):Promise<string[]|null>{
  if(!databases.length)return [];
  const state=this.runtime.snapshot(),mysql=state.services.find(s=>s.id==='mysql');
  if(state.settings.simulationMode)return databases.filter(db=>state.databases.some(d=>d.name===db));
  if(!mysql||mysql.status!=='running'){this.dbCheck=undefined;return null}
  const key=[mysql.port,mysql.pid,...databases].join(':');
  if(!force&&this.dbCheck?.key===key&&Date.now()-this.dbCheck.time<45000)return this.dbCheck.names;
  this.dbCheck=undefined;
  try{
   if((await this.runtime.inspectPort('mysql')).status!=='localdeck')return null;
   const actual=this.runtime.refreshDatabases().databases;
   const names=databases.filter(db=>actual.some(d=>d.name.toLowerCase()===db.toLowerCase()));
   this.dbCheck={key,time:Date.now(),names};
   return names;
  }catch{return null}
 }

 async scan(now=Date.now()):Promise<WebsiteIssue[]>{
  if(this.inProgress)return this.lastIssues;
  this.inProgress=true;
  try{
   const {settings}=this.runtime.snapshot();
   if(siteFolderStatus(settings.projectsDirectory)==='exists'&&this.runtime.discoverFolderProjects())this.onRoutesChanged();
   const projects=this.runtime.snapshot().projects;
   const current=new Map<string,number>(),issues:WebsiteIssue[]=[];
   for(const p of projects){
    if(siteFolderStatus(p.path)!=='missing')continue;
    const key=p.id+'|'+p.path,first=this.observations.get(key)??now;
    current.set(key,first);
    if(now-first<1500)continue;
    // Keep an unsafe or disconnected project from masking other missing folders.
    // A blocked site can be reported but cannot be deleted without a valid plan.
    let databases:string[]=[];
    try{databases=this.runtime.projectRemovalPlan(p.id).databaseNames}
    catch{if(p.profile?.databaseName)databases=[p.profile.databaseName]}
    issues.push({id:p.id,name:p.name,path:p.path,databases,present:null});
   }
   if(this.lastIssues.some(issue=>projects.some(p=>p.id===issue.id&&siteFolderStatus(p.path)==='exists')))this.onRoutesChanged();
   this.observations=current;
   const linked=[...new Set(issues.flatMap(item=>item.databases))];
   const existing=await this.existing(linked);
   for(const item of issues)item.present=!item.databases.length?[]:existing?item.databases.filter(name=>existing.includes(name)):null;
   this.lastIssues=issues;
   return issues;
  }finally{this.inProgress=false}
 }

 async preview(id:string):Promise<WebsiteRemoval>{
  const plan=this.runtime.projectRemovalPreview(id);
  const present=await this.existing(plan.databases,true);
  const target=this.runtime.projectRemovalPlan(id),status=siteFolderStatus(target.project.path);
  if(status==='unknown')throw Error('Map of schijf niet bereikbaar. Controleer de locatie voordat je verdergaat.');
  if(plan.signature!==this.runtime.projectRemovalPreview(id).signature)throw Error('De website is gewijzigd. Controleer de gegevens opnieuw.');
  return {...plan,present,missing:status==='missing',projectIds:[...target.projectIds]};
 }
}
