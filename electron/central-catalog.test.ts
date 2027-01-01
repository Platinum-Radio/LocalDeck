import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {RuntimeManager} from './runtime.js';
import {installApplication} from './applications.js';
import {catalogChange,catalogView,verifySelection} from './catalog-store.js';
import {appDefaults,popularCards,type CatalogEntry} from './catalog-options.js';
import {packageFile,type NewPackage} from './catalog-package.js';

const published=vi.hoisted(()=>[] as CatalogEntry[]);
vi.mock('./catalog-bundle.json',()=>({default:published}));

// A real STORE ZIP containing only index.html. No network or installed runtime required.
const zip=Buffer.from('UEsDBBQAAAAAAAAAAABSqKXgJAAAACQAAAAKAAAAaW5kZXguaHRtbDwhZG9jdHlwZSBodG1sPjx0aXRsZT5TdHVkaW88L3RpdGxlPlBLAQIAAxQAAAAAAAAAAABSqKXgJAAAACQAAAAKAAAAAAAAAAAAAACkgQAAAABpbmRleC5odG1sUEsFBgAAAAABAAEAOAAAAEwAAAAAAA==','base64');
const pkg:NewPackage={version:'1.2.3',source:'https://downloads.localdeck.nl/studio-1.2.3.zip',
 sha:createHash('sha256').update(zip).digest('hex'),size:zip.length,prefix:'',mode:'static',adminPath:''};
const card:CatalogEntry={id:'pkg-testsite',kind:'package',name:'Testsite',slug:'testsite',category:'Demo',
 description:'Nieuwe website',popular:true,rank:1,hidden:false,package:pkg};
const input={projectId:'$new',newProject:'Studio',slug:'studio',title:'Preview',catalogId:card.id,
 kind:'package' as const,version:pkg.version,packageSha:pkg.sha};
let base:string,root:string,sites:string,archive:string,runtime:RuntimeManager;
function openRuntime(){
 return new RuntimeManager(root,{projectsDirectory:sites,webRootDirectory:sites,folderMode:true,allowSimulation:false});
}
beforeEach(()=>{
 published.splice(0,published.length,...appDefaults.map(e=>({...e,popular:false})),card);
 base=mkdtempSync(path.join(realpathSync.native(tmpdir()),'localdeck-catalog-it-'));
 root=path.join(base,'runtime');sites=path.join(base,'websites');
 archive=path.join(root,'applications','cache',packageFile(pkg));
 mkdirSync(sites);mkdirSync(path.join(root,'apache','conf'),{recursive:true});
 mkdirSync(path.dirname(archive),{recursive:true});writeFileSync(archive,zip);
 runtime=openRuntime();
});
afterEach(()=>{
 if(path.dirname(base)===realpathSync.native(tmpdir())&&path.basename(base).startsWith('localdeck-catalog-it-')&&realpathSync.native(base)===base)
  rmSync(base,{recursive:true,force:true});
});

it('installs a published static package from cache and persists its new project and history',async()=>{
 const visible=popularCards(catalogView(runtime.snapshot()).cards);
 expect(visible).toHaveLength(1);
 expect(visible[0]).toMatchObject({...card,version:pkg.version,versions:[pkg.version],cached:true,php:undefined});
 await installApplication(runtime,input);
 const saved=openRuntime().snapshot(),folder=path.join(sites,input.slug);
 expect(saved.projects).toHaveLength(1);
 expect(saved.projects[0]).toMatchObject({name:'Studio',domain:'studio.localhost',path:folder,documentRoot:folder,
  profile:{databaseName:''},installedApps:[{kind:'package',catalogId:card.id,packageName:card.name,packageMode:'static',root:true,version:pkg.version}]});
 expect(readdirSync(folder).filter(file=>!file.startsWith('.localdeck.'))).toEqual(['index.html']);
 expect(readFileSync(path.join(folder,'index.html'),'utf8')).toBe('<!doctype html><title>Studio</title>');
 expect(catalogView(saved).history).toMatchObject([{action:'Installatie',name:card.name,title:input.title,version:pkg.version}]);
});
it('pins the exact catalog version, kind and SHA-256 and rejects a withdrawn package',()=>{
 const state=runtime.snapshot();
 expect(verifySelection(state,input)).toMatchObject(card);
 for(const change of [{version:'1.2.4'},{packageSha:'a'.repeat(64)},{version:undefined},{packageSha:undefined},{kind:'board' as const}]){
  expect(()=>verifySelection(state,{...input,...change})).toThrow(/catalogus/);
 }
 published[published.length-1]={...card,hidden:true};
 expect(()=>verifySelection(state,input)).toThrow(/catalogus/);
});
it('does not publish a project or record an installation if cached bytes were altered',async()=>{
 const before=readdirSync(sites),damaged=Buffer.from(zip);damaged[45]^=1;writeFileSync(archive,damaged);
 await expect(installApplication(runtime,input)).rejects.toThrow(/SHA-256/);
 expect(readdirSync(sites)).toEqual(before);
 expect(runtime.snapshot().projects).toEqual([]);
 expect(catalogView(runtime.snapshot()).history).toEqual([]);
});
it('never accepts a local package override, an injected package or a local popularity boost',()=>{
 const state=runtime.snapshot(),revision=catalogView(state).revision;
 const forged={...card,name:'Local',package:{...pkg,sha:'a'.repeat(64)}};
 for(const operation of ['add','save','hide','reset'])
  expect(()=>catalogChange(state,{operation,entry:forged,revision})).toThrow(/LocalDeck.nl/);
 writeFileSync(path.join(root,'applications','catalog.json'),JSON.stringify([
  forged,{...forged,id:'pkg-extra',slug:'extra'},{...appDefaults[0],popular:true,rank:1}
 ]));
 const {cards}=catalogView(state);
 expect(cards.filter(e=>e.kind==='package')).toMatchObject([card]);
 expect(popularCards(cards).map(e=>e.id)).toEqual([card.id]);
 expect(verifySelection(state,input)).toMatchObject(card);
 expect(()=>verifySelection(state,{...input,catalogId:'pkg-extra'})).toThrow(/catalogus/);
});
it('orders visible popular cards by rank then ID, caps at eight and allows an empty selection',()=>{
 const cards=appDefaults.slice(0,12).map((e,i)=>({...e,popular:i!==10,hidden:i===11,rank:Math.max(1,9-i)}));
 const ids=cards.map(c=>c.id);
 expect(popularCards(cards).map(e=>e.id)).toEqual([...ids.slice(8,10).sort(),...ids.slice(2,8).reverse()]);
 expect(popularCards(cards.map(e=>({...e,popular:false})))).toEqual([]);
});
