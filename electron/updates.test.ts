import{describe,expect,it,vi}from'vitest';
import{compareVersions,fetchUpdateManifest,GITHUB_RELEASES_URL,resolveUpdateManifest}from'./updates.js';

const stable='https://localdeck.nl/downloads/windows.json',beta='https://localdeck.nl/downloads/beta.json';
const github='https://api.github.com/repos/Platinum-Radio/LocalDeck/releases';
const release=(version:string,prerelease=false)=>({
 tag_name:`v${version}`,draft:false,prerelease,published_at:'2026-11-21T13:33:19Z',
 assets:['Setup-x64.exe','x64.zip'].map((suffix,index)=>{
  const name=`LocalDeck-${version}-Windows-${suffix}`;
  return{name,state:'uploaded',browser_download_url:`${GITHUB_RELEASES_URL}/download/v${version}/${name}`,size:100+index,digest:`sha256:${(index?'b':'a').repeat(64)}`};
 })
});

describe('updateversies',()=>{
 it('biedt 2.0.1 via de officiële stabiele feed aan voor zowel de installer als de map, zonder downgrade of handtekeningclaim',async()=>{
  const url='https://localdeck.nl/download.php?version=2.0.1&artifact=';
  const data={schemaVersion:2,version:'2.0.1',channel:'stable',signed:false,updateStrategy:'full',
   downloadUrl:url+'setup-x64',sha256:'a'.repeat(64),packageBytes:101,
   portable:{downloadUrl:url+'zip-x64',sha256:'b'.repeat(64),packageBytes:202}};
  const request=vi.fn(async()=>Response.json(data));
  for(const previous of ['1.2.0','2.0.0']){
   const result=await resolveUpdateManifest(stable,'stable',request,previous);
   expect(result).toMatchObject(data);
   expect(compareVersions(result.version,previous)).toBe(1);
   expect(compareVersions(result.version,'2.0.1')).toBe(0);
   expect(compareVersions(result.version,'2.0.2')).toBe(-1);
   expect(result.rollbackUrl).toBeUndefined();
  }
  expect(request).toHaveBeenCalledTimes(2);
  data.portable.sha256='incomplete';
  await expect(resolveUpdateManifest(stable,'stable',request,'2.0.0')).rejects.toThrow('ZIP');
  expect(request).toHaveBeenCalledTimes(3);
 });
 it('herkent nieuwere, gelijke en oudere versies',()=>{expect(compareVersions('0.4.1','0.4.0')).toBe(1);expect(compareVersions('0.4.0','0.4.0')).toBe(0);expect(compareVersions('0.3.9','0.4.0')).toBe(-1)});
 it('rangschikt releases en prereleases zonder stabiel als downgrade te behandelen',()=>{expect(compareVersions('1.2.0','1.2.0-test.9')).toBe(1);expect(compareVersions('1.2.0-test.10','1.2.0-test.9')).toBe(1);expect(compareVersions('v1.2.0+build.2','1.2.0')).toBe(0)});
 it('gebruikt de aangeleverde veilige netwerklaag voor de updatefeed',async()=>{const request=vi.fn(async()=>new Response(JSON.stringify({version:'1.0.1',downloadUrl:'https://localdeck.example/download.php?version=1.0.1&artifact=setup-x64',channel:'stable',sha256:'a'.repeat(64),signed:false}),{status:200,headers:{'content-type':'application/json'}}));const manifest=await fetchUpdateManifest('https://localdeck.example/downloads/windows.json','stable',request);expect(manifest.version).toBe('1.0.1');expect(manifest.signed).toBe(false);expect(request).toHaveBeenCalledOnce();expect(request.mock.calls[0][0]).toBe('https://localdeck.example/downloads/windows.json')});
 it('weigert een updatefeed zonder geldige SHA-256',async()=>{const request=vi.fn(async()=>new Response(JSON.stringify({version:'1.0.1',downloadUrl:'https://localdeck.example/download.exe',channel:'stable'}),{status:200}));await expect(fetchUpdateManifest('https://localdeck.example/downloads/windows.json','stable',request)).rejects.toThrow('SHA-256')});
 it('weigert onbeveiligde publieke feeds vóór een netwerkrequest',async()=>{const request=vi.fn();await expect(fetchUpdateManifest('http://localdeck.example/windows.json','stable',request)).rejects.toThrow('HTTPS');expect(request).not.toHaveBeenCalled()});
 it('leest een begrensde veilige updategeschiedenis',async()=>{const request=vi.fn(async()=>new Response(JSON.stringify({version:'1.2.0',downloadUrl:'https://localdeck.example/download.exe',channel:'stable',sha256:'b'.repeat(64),releaseNotesUrl:'https://localdeck.example/updates.php',history:[{version:'1.2.0',title:'LocalDeck 1.2.0',notes:'Nieuwe versie',changes:['Updatecentrum'],publishedAt:'2026-09-01T10:00:00Z',channel:'stable'}]}),{status:200}));const manifest=await fetchUpdateManifest('https://localdeck.example/windows.json','stable',request);expect(manifest.history?.[0].changes).toEqual(['Updatecentrum']);expect(manifest.releaseNotesUrl).toBe('https://localdeck.example/updates.php')});
 it('leest gecontroleerde component- en pakketgegevens',async()=>{const request=vi.fn(async()=>new Response(JSON.stringify({version:'1.2.0',downloadUrl:'https://localdeck.example/download.exe',channel:'stable',sha256:'c'.repeat(64),packageBytes:123456,runtimeChanged:false,updateStrategy:'component-aware',components:[{id:'electron',name:'Electron',currentVersion:'33.4.11',targetVersion:'45.4.1',status:'updated'}]}),{status:200}));const manifest=await fetchUpdateManifest('https://localdeck.example/windows.json','stable',request);expect(manifest.packageBytes).toBe(123456);expect(manifest.runtimeChanged).toBe(false);expect(manifest.components?.[0].targetVersion).toBe('45.4.1')});
 it('weigert ongeldige componentgegevens',async()=>{const request=vi.fn(async()=>new Response(JSON.stringify({version:'1.2.0',downloadUrl:'https://localdeck.example/download.exe',channel:'stable',sha256:'d'.repeat(64),components:[{id:'electron',name:'Electron',targetVersion:'',status:'removed'}]}),{status:200}));await expect(fetchUpdateManifest('https://localdeck.example/windows.json','stable',request)).rejects.toThrow('componentlijst')});
 it('weigert een onveilige release-noteslink',async()=>{const request=vi.fn(async()=>new Response(JSON.stringify({version:'1.2.0',downloadUrl:'https://localdeck.example/download.exe',channel:'stable',sha256:'b'.repeat(64),releaseNotesUrl:'http://localdeck.example/updates.php'}),{status:200}));await expect(fetchUpdateManifest('https://localdeck.example/windows.json','stable',request)).rejects.toThrow('release-noteslink')});
});

describe('betrouwbare reservebron voor de officiële feeds',()=>{
 it('valt bij een DNS-storing terug op de officiële GitHub-release met gecontroleerde EXE en ZIP',async()=>{
  const request=vi.fn(async(url:string)=>{if(url===stable)throw new Error('net::ERR_NAME_NOT_RESOLVED');return Response.json(release('1.2.0'))});
  const manifest=await resolveUpdateManifest(stable,'stable',request);
  expect(request.mock.calls.map(([url])=>url)).toEqual([stable,`${github}/latest`]);
  expect(manifest).toMatchObject({version:'1.2.0',source:'github',sha256:'a'.repeat(64),portable:{sha256:'b'.repeat(64),packageBytes:101},releaseNotesUrl:`${GITHUB_RELEASES_URL}/tag/v1.2.0`});
  expect(manifest.portable?.downloadUrl).toBe(`${GITHUB_RELEASES_URL}/download/v1.2.0/LocalDeck-1.2.0-Windows-x64.zip`);
  expect(manifest.signed).toBeUndefined();
 });
 it('verkiest een bereikbare geldige website-feed boven GitHub',async()=>{
  const request=vi.fn(async()=>Response.json({version:'1.2.0',downloadUrl:'https://localdeck.nl/release.exe',sha256:'a'.repeat(64)}));
  expect((await resolveUpdateManifest(stable,'stable',request)).source).toBeUndefined();
  expect(request).toHaveBeenCalledOnce();
 });
 it('vult een nieuwere website-release in mapmodus aan met de ZIP van dezelfde geverifieerde release',async()=>{
  const request=vi.fn(async(url:string)=>url===stable?Response.json({version:'1.2.0',downloadUrl:'https://localdeck.nl/release.exe',sha256:'a'.repeat(64)}):Response.json(release('1.2.0')));
  const manifest=await resolveUpdateManifest(stable,'stable',request,'1.1.0');
  expect(manifest).toMatchObject({downloadUrl:'https://localdeck.nl/release.exe',portable:{sha256:'b'.repeat(64)}});
  expect(request.mock.calls.map(([url])=>url)).toEqual([stable,`${github}/tags/v1.2.0`]);
 });
 it('neemt geen ZIP over als de hashes van de hoofdbron en de GitHub-installer niet overeenkomen',async()=>{
  const request=vi.fn(async(url:string)=>url===stable?Response.json({version:'1.2.0',downloadUrl:'https://localdeck.nl/release.exe',sha256:'c'.repeat(64)}):Response.json(release('1.2.0')));
  expect((await resolveUpdateManifest(stable,'stable',request,'1.1.0')).portable).toBeUndefined();
 });
 it('houdt het bètakanaal apart, negeert concepten en sorteert versies',async()=>{
  const request=vi.fn(async(url:string)=>url===beta?new Response(null,{status:503}):Response.json([release('1.2.0-preview.9',true),release('1.3.0'),{...release('1.3.0-preview.1',true),draft:true},release('1.2.0-preview.10',true)]));
  expect((await resolveUpdateManifest(beta,'beta',request)).version).toBe('1.2.0-preview.10');
  expect(request.mock.calls.map(([url])=>url)).toEqual([beta,`${github}?per_page=30`]);
 });
 it('wisselt bij een onbereikbare aangepaste feed niet ongevraagd van bron',async()=>{
  const request=vi.fn(async()=>{throw new Error('DNS-storing')});
  await expect(resolveUpdateManifest('https://updates.example/windows.json','stable',request)).rejects.toThrow('niet bereikbaar');
  expect(request).toHaveBeenCalledOnce();
 });
 it('verbergt geen ontbrekende hash in een beschikbare officiële feed',async()=>{
  const request=vi.fn(async()=>Response.json({version:'1.2.0',downloadUrl:'https://localdeck.nl/release.exe'}));
  await expect(resolveUpdateManifest(stable,'stable',request)).rejects.toThrow('SHA-256');
  expect(request).toHaveBeenCalledOnce();
 });
 it.each(['externe link','ontbrekende digest','dubbel pakket'])('weigert GitHub-metadata met %s',async failure=>{
  const modified=release('1.2.0');
  if(failure==='externe link')modified.assets[0].browser_download_url='https://updates.example/setup.exe';
  if(failure==='ontbrekende digest')modified.assets[0].digest='';
  if(failure==='dubbel pakket')modified.assets.push(modified.assets[0]);
  const request=vi.fn(async(url:string)=>url===stable?new Response(null,{status:503}):Response.json(modified));
  await expect(resolveUpdateManifest(stable,'stable',request)).rejects.toThrow('GitHub-reservebron');
 });
});
