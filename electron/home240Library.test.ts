import {afterEach,describe,expect,it,vi} from 'vitest';
import {homeSections,orderedSites,matchesSite,moveSite} from '../src/home240Library';
import {activeSiteIds,readSiteLibrary,readSiteView,saveSiteView} from '../src/deckPreferences';
import {failedProbe,previewable,siteAdvice,welcomeSite,type SiteProbe} from '../src/home240Health';
import {homeCopy} from '../src/home240';
import type {Project} from './types';

const projects=(count:number)=>Array.from({length:count},(_,i)=>({
 id:'portal_'+i,name:'Site '+i,domain:'portal-'+i+'.local',phpVersion:'8.5',createdAt:'2026',
 lastOpenedAt:String(300+i),profile:{databaseName:'customer'+i}
} as Project));
afterEach(()=>vi.unstubAllGlobals());

describe('Smart home shelf',()=>{
 it.each([
  [0,'cards',0,0],[1,'cards',0,1],[2,'cards',0,2],[3,'compact',0,3],[6,'compact',0,6],
  [7,'mixed',4,3],[10,'mixed',4,5],[15,'mixed',4,5],[16,'mixed',4,5],[50,'mixed',4,5],[51,'mixed',4,5],[200,'mixed',4,5]
 ] as const)('caps the home for %i sites', (count,mode,tiles,rows)=>{
  const all=projects(count);
  const x=homeSections(all,[],'smart');
  expect(x.mode).toBe(mode);
  expect(x.highlighted.length).toBe(tiles);
  expect(x.visible.length).toBe(rows);
  expect(new Set([...x.highlighted,...x.visible].map(p=>p.id)).size).toBe(tiles+rows);
  expect(x.remaining).toBe(count-tiles-rows);
  if(count>6)expect(x.highlighted[0]).toBe(all.at(-1));
 });
 it('orders selected favorites without repeating them, limits every view, and matches database, domain and PHP',()=>{
  const all=projects(200);
  const pinned=all.slice(1,8).map(p=>p.id);
  const x=homeSections(all,pinned,'smart');
  expect(x.highlighted).toEqual(all.slice(1,5));
  expect(x.visible[0]).toBe(all[0]);
  expect(homeSections(all,pinned,'cards').visible).toHaveLength(4);
  expect(homeSections(all,pinned,'compact').visible).toHaveLength(6);
  expect(homeSections(all,pinned,'list').visible).toHaveLength(5);
  expect(homeSections(all,[],'smart',true).highlighted).toEqual(all.slice(0,4));
  for(const keyword of ['portal-11','customer11','site 11','php 8.5'])expect(matchesSite(all[11],keyword)).toBe(true);
 });
 it('applies custom ordering without discarding new or ungrouped sites',()=>{
  const all=projects(5),ids=all.map(p=>p.id);
  expect(moveSite(ids,'unknown',ids[0])).toBe(ids);
  expect(moveSite(ids,ids[0],ids[3])).toEqual([ids[1],ids[2],ids[3],ids[0],ids[4]]);
  expect(orderedSites(all,[ids[1],ids[0]]).map(p=>p.id)).toEqual([ids[1],ids[0],ids[4],ids[3],ids[2]]);
 });
 it('flags HTTP 200 with a failed dependent service but does not mislabel untested sites',()=>{
  expect(failedProbe(undefined)).toBe(false);
  expect(failedProbe({probe:{ok:true,healthy:false,backend:false} as SiteProbe,route:'local',at:''})).toBe(true);
 });
 it('combines case-insensitive search terms across domains, PHP versions and database names',()=>{
  const all=projects(15);
  expect(all.filter(p=>matchesSite(p,'  PHP 8.5   CUSTOMER13  '))).toEqual([all[13]]);
  expect(matchesSite(all[13],'site 13 portal-13 8.4')).toBe(false);
  expect(matchesSite(all[13],' \t ')).toBe(true);
 });
 it.each(['smart','compact','list','cards'] as const)('paginates without losing sites in %s view',view=>{
  const all=projects(47),pinned=[all[4].id,all[21].id];
  const first=homeSections(all,pinned,view);
  const ids=first.highlighted.map(site=>site.id);
  expect(first.pages).toBeGreaterThan(1);
  for(let n=0;n<first.pages;n++){
   const page=homeSections(all,pinned,view,false,n);
   expect(page.page).toBe(n);
   expect(page.highlighted).toEqual(first.highlighted);
   expect(page.visible.length).toBeGreaterThan(0);
   expect(page.visible.length).toBeLessThanOrEqual(6);
   ids.push(...page.visible.map(site=>site.id));
   expect(page.remaining).toBe(all.length-ids.length);
  }
  expect(ids.sort()).toEqual(all.map(s=>s.id).sort());
  expect(homeSections(all.slice(0,1),pinned,view,false,first.pages).page).toBe(0);
  expect(homeSections([],[],view,false,1)).toMatchObject({page:0,pages:1,remaining:0});
 });
 it('only treats a confirmed welcome response as an empty website, and skips expensive previews for it',()=>{
  const site=(patch:Partial<SiteProbe>)=>({probe:{status:200,ok:true,healthy:true,...patch} as SiteProbe,route:'local',at:''});
  expect(welcomeSite(site({siteWelcome:true}))).toBe(true);
  expect(welcomeSite(site({status:404,siteWelcome:true}))).toBe(false);
  expect(welcomeSite(site({}))).toBe(false);
  expect(previewable(undefined)).toBe(false);
  expect(previewable(site({siteWelcome:true}))).toBe(false);
  expect(previewable(site({healthy:false}))).toBe(false);
  expect(previewable(site({}))).toBe(true);
 });
 it('distinguishes an unavailable check from actual site failures in Dutch and English',()=>{
  const nl=homeCopy('nl'),en=homeCopy('en');
  const missing={route:'local',at:''};
  const site=(patch:Partial<SiteProbe>)=>({...missing,probe:{folder:true,php:true,database:true,ok:false,status:404,...patch} as SiteProbe});
  expect(siteAdvice(undefined,nl)).toBe('');
  expect(siteAdvice(missing,en)).toBe('Retry the check');
  expect(siteAdvice(site({}),nl)).toContain('websitemap');
  expect(siteAdvice(site({status:403}),en)).toContain('permissions');
  expect(siteAdvice(site({status:0}),nl)).toContain('lokale adres');
  expect(siteAdvice(site({status:500}),en)).toContain('errors');
  expect(siteAdvice(site({status:200,ok:true,healthy:false,database:false}),nl)).toContain('databasekoppeling');
  expect(siteAdvice(site({status:200,ok:true,siteWelcome:true}),nl)).toBe('');
 });
});

describe('Workspace preferences',()=>{
 it('persists organization and view using opaque keys, without persisting user data or losing new sites',async()=>{
  const raw=new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(key:string)=>raw.get(key),setItem:(key:string,value:string)=>raw.set(key,value)});
  const ids=projects(10).map(p=>p.id),group=crypto.randomUUID();
  const {library,save}=await readSiteLibrary(ids);
  library.groups.push({name:'Clients',id:group,collapsed:true});
  library.assignment.set(ids[2],group);library.archived.add(ids[4]);library.order=ids.slice().reverse();
  expect(save(library)).toBe(true);
  expect([...raw.values()].join('')).not.toContain('portal_');
  const next=await readSiteLibrary([...ids,'new_site']);
  expect(next.library).toEqual(library);
  expect((await activeSiteIds([...ids,'new_site']))).toEqual([...ids.filter(v=>v!==ids[4]),'new_site']);
  expect(readSiteView()).toBe('smart');
  saveSiteView('compact');
  expect(readSiteView()).toBe('compact');
  raw.set('deck24:organization','not json');
  expect(await activeSiteIds(ids)).toEqual(ids);
 });
});
