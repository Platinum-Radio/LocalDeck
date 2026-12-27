import type{UpdateArtifact,UpdateManifest}from'./types.js';

import {checkTrust, TRUST_ASSET} from './trust.js';
export type UpdateFetcher=(input:string,init?:RequestInit)=>Promise<Response>;
type UpdateChannel='stable'|'beta';
const officialFeeds={
 stable:'https://localdeck.nl/downloads/windows.json',
 beta:'https://localdeck.nl/downloads/beta.json'
} as const;
export const GITHUB_RELEASES_URL='https://github.com/Platinum-Radio/LocalDeck/releases';
const githubApi='https://api.github.com/repos/Platinum-Radio/LocalDeck/releases';
import {compareVersions,versionPattern} from './versions.js';
export {compareVersions};
const sha256Pattern=/^[a-f0-9]{64}$/i;
const isSha256=(value:unknown):value is string=>typeof value==='string'&&sha256Pattern.test(value);
class UpdateSourceUnavailable extends Error{}

function secureUrl(value:string,label:string){
 const url=new URL(value);
 if((url.protocol!=='https:'&&!(url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname)))||url.username||url.password)throw new Error(`${label} moet HTTPS gebruiken zonder inloggegevens in de URL.`);
 return url;
}

async function requestJson(url:string,request:UpdateFetcher,github=false):Promise<unknown>{
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
 try{
  let response:Response;
  try{response=await request(url,{headers:{accept:github?'application/vnd.github+json':'application/json','user-agent':'LocalDeck-Updater'},signal:controller.signal,...(github?{redirect:'error'}:{})})}
  catch(error){throw new UpdateSourceUnavailable('De updateserver is niet bereikbaar.',{cause:error})}
  if(response.url){
   const final=secureUrl(response.url,'De omgeleide updatefeed');
   if(url.startsWith('https:')&&final.protocol!=='https:')throw new Error('Een veilige updatefeed mag niet omleiden naar HTTP.');
  }
  if(!response.ok)throw new UpdateSourceUnavailable(`Updateserver antwoordde met HTTP ${response.status}.`);
  try{return await response.json()}
  catch(error){if(controller.signal.aborted)throw new UpdateSourceUnavailable('De updateserver antwoordde niet op tijd.',{cause:error});throw new Error('De updateserver gaf geen geldige JSON terug.',{cause:error})}
 }finally{clearTimeout(timer)}
}

export async function fetchUpdateManifest(feedUrl:string,channel:UpdateChannel,request:UpdateFetcher=fetch){
 if(!feedUrl)throw new Error('Er is nog geen updatefeed ingesteld.');
 const url=secureUrl(feedUrl,'De updatefeed');
 const manifest=await requestJson(url.toString(),request) as UpdateManifest;
 const version=typeof manifest?.version==='string'&&manifest.version.length<=80?manifest.version.match(versionPattern):null;
 if(!version||typeof manifest.downloadUrl!=='string'||!manifest.downloadUrl||!isSha256(manifest.sha256))throw new Error('Het updatebestand mist een geldige versie, downloadlink of SHA-256.');
 if(channel==='stable'&&((manifest.channel!==undefined&&manifest.channel!=='stable')||version[4]))throw new Error('Er is alleen een bèta-update beschikbaar.');
 // Pre-Trust releases remain readable as history, never as executable rollbacks.
 if (manifest.trust || compareVersions(manifest.version, '2.1.0') >= 0) {
  manifest.verifiedTrust=checkTrust(manifest,channel);
 } else {
  delete manifest.verifiedTrust;
  delete manifest.rollbackVersion;
  delete manifest.rollbackUrl;
  delete manifest.rollbackSha256;
 }
 secureUrl(manifest.downloadUrl,'De downloadlink');
 if(manifest.rollbackUrl){secureUrl(manifest.rollbackUrl,'De rollbacklink');if(typeof manifest.rollbackVersion!=='string'||!versionPattern.test(manifest.rollbackVersion)||!isSha256(manifest.rollbackSha256))throw new Error('De rollbackversie of SHA-256 ontbreekt of is ongeldig.')}
 if(manifest.releaseNotesUrl)secureUrl(manifest.releaseNotesUrl,'De release-noteslink');
 delete manifest.source;
 if(manifest.delta!==undefined){
  const d=manifest.delta;
  if(!d||typeof d.from!=='string'||!versionPattern.test(d.from)||compareVersions(d.from,manifest.version)>=0||
   !isSha256(d.sha256)||!Number.isSafeInteger(d.packageBytes)||d.packageBytes<1||d.packageBytes>500*1024*1024||
   typeof d.downloadUrl!=='string'||secureUrl(d.downloadUrl,'Delta').origin!==url.origin||
   !new URL(d.downloadUrl).pathname.endsWith('.zip')||manifest.runtimeChanged!==false){
   throw Error('De deelupdate is ongeldig of komt niet van dezelfde server.');
  }
  manifest.delta={from:d.from,downloadUrl:d.downloadUrl,sha256:d.sha256,packageBytes:d.packageBytes};
 }
 if(manifest.portable!==undefined){
  const artifact=manifest.portable;
  if(!artifact||typeof artifact.downloadUrl!=='string'||!isSha256(artifact.sha256)||!Number.isSafeInteger(artifact.packageBytes)||artifact.packageBytes<=0)throw new Error('De downloadgegevens voor het ZIP-pakket zijn ongeldig.');
  secureUrl(artifact.downloadUrl,'De ZIP-downloadlink');
  manifest.portable={downloadUrl:artifact.downloadUrl,sha256:artifact.sha256,packageBytes:artifact.packageBytes};
 }
  if(manifest.packageBytes!==undefined&&(!Number.isSafeInteger(manifest.packageBytes)||manifest.packageBytes<=0))throw new Error('De pakketgrootte in de updatefeed is ongeldig.');
  if(manifest.runtimeChanged!==undefined&&typeof manifest.runtimeChanged!=='boolean')throw new Error('De runtime-status in de updatefeed is ongeldig.');
  if(manifest.updateStrategy!==undefined&&!['full','application-only','component-aware'].includes(manifest.updateStrategy))throw new Error('De updatestrategie in de updatefeed is ongeldig.');
  if(manifest.components!==undefined){if(!Array.isArray(manifest.components)||manifest.components.length>30)throw new Error('De componentlijst is ongeldig of te lang.');manifest.components=manifest.components.map(component=>{if(!component||!['updated','added','unchanged'].includes(component.status)||!String(component.targetVersion||'').trim())throw new Error('De componentlijst bevat ongeldige gegevens.');return{id:String(component.id||'').replace(/[^a-z0-9._-]/gi,'').slice(0,80),name:String(component.name||'').trim().slice(0,120),currentVersion:component.currentVersion?String(component.currentVersion).slice(0,80):undefined,targetVersion:String(component.targetVersion).slice(0,80),status:component.status}});if(manifest.components.some(component=>!component.id||!component.name))throw new Error('De componentlijst bevat ongeldige gegevens.');}
  if(manifest.history!==undefined){if(!Array.isArray(manifest.history)||manifest.history.length>25)throw new Error('De updategeschiedenis is ongeldig of te lang.');manifest.history=manifest.history.map(item=>{if(!item||!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(item.version)||!['stable','beta'].includes(item.channel))throw new Error('De updategeschiedenis bevat een ongeldige versie.');return{version:item.version,title:String(item.title||`LocalDeck ${item.version}`).slice(0,160),titleEn:item.titleEn?String(item.titleEn).slice(0,160):undefined,notes:String(item.notes||'').slice(0,4000),notesEn:item.notesEn?String(item.notesEn).slice(0,4000):undefined,changes:Array.isArray(item.changes)?item.changes.map(change=>String(change).slice(0,500)).slice(0,20):[],changesEn:Array.isArray(item.changesEn)?item.changesEn.map(change=>String(change).slice(0,500)).slice(0,20):undefined,publishedAt:item.publishedAt,channel:item.channel}})}
 return manifest;
}

type GitHubRelease={tag_name?:unknown;draft?:unknown;prerelease?:unknown;published_at?:unknown;assets?:unknown};
function releaseVersion(release:GitHubRelease|null,channel:UpdateChannel){
 const version=typeof release?.tag_name==='string'&&release.tag_name.length<=81&&release.tag_name.startsWith('v')?release.tag_name.slice(1):'';
 const match=version.match(versionPattern);
 return match&&!version.startsWith('v')&&!version.includes('+')&&release?.draft===false&&release.prerelease===(channel==='beta')&&Boolean(match[4])===(channel==='beta')?version:undefined;
}

function githubArtifact(release:GitHubRelease,version:string,filename:string):UpdateArtifact{
 const assets=(Array.isArray(release.assets)?release.assets:[]).filter(asset=>asset?.name===filename);
 const asset=assets[0],downloadUrl=`${GITHUB_RELEASES_URL}/download/v${version}/${filename}`;
 const digest=typeof asset?.digest==='string'&&asset.digest.startsWith('sha256:')?asset.digest.slice(7):'';
 if(assets.length!==1||asset.state!=='uploaded'||asset.browser_download_url!==downloadUrl||!sha256Pattern.test(digest)||!Number.isSafeInteger(asset.size)||asset.size<=0)throw new Error(`GitHub biedt geen geldig gecontroleerd releasebestand aan: ${filename}.`);
 return{downloadUrl,sha256:digest,packageBytes:asset.size};
}

async function fetchGitHubManifest(channel:UpdateChannel,request:UpdateFetcher):Promise<UpdateManifest>{
 const payload=await requestJson(channel==='stable'?`${githubApi}/latest`:`${githubApi}?per_page=30`,request,true);
 const releases=(channel==='stable'?[payload]:Array.isArray(payload)?payload:[]).flatMap(item=>{
  if(!item||typeof item!=='object')return[];
  const release=item as GitHubRelease,version=releaseVersion(release,channel);
  return version?[{release,version}]:[];
 }).sort((a,b)=>compareVersions(b.version,a.version));
 const latest=releases[0];
 if(!latest)throw new Error('GitHub biedt geen geldige LocalDeck-release aan voor dit kanaal.');
 const {release,version}=latest,base=`LocalDeck-${version}-Windows`;
 const installer=githubArtifact(release,version,`${base}-Setup-x64.exe`),portable=githubArtifact(release,version,`${base}-x64.zip`);
 if(compareVersions(version,'2.1.0')>=0){
  const asset=githubArtifact(release,version,TRUST_ASSET);
  if(!asset.packageBytes||asset.packageBytes>1024*1024)throw Error('LocalDeck Trust: ongeldige grootte.');
  const metadata=await fetchUpdateManifest(asset.downloadUrl,channel,request);
  if(!metadata.verifiedTrust||metadata.version!==version||metadata.sha256!==installer.sha256||
     metadata.portable?.sha256!==portable.sha256||metadata.packageBytes!==installer.packageBytes||
     metadata.portable?.packageBytes!==portable.packageBytes)throw Error('LocalDeck Trust: afwijkende GitHub-release.');
  return {...metadata,...installer,portable,source:'github'};
 }
 return{...installer,portable,version,channel,title:`LocalDeck ${version}`,source:'github',releaseNotesUrl:`${GITHUB_RELEASES_URL}/tag/v${version}`,publishedAt:typeof release.published_at==='string'&&Number.isFinite(Date.parse(release.published_at))?release.published_at:undefined};
}

export async function resolveUpdateManifest(feedUrl:string,channel:UpdateChannel,request:UpdateFetcher=fetch,installedFolderVersion?:string):Promise<UpdateManifest>{
 const isOfficial=feedUrl===officialFeeds[channel];
 let manifest:UpdateManifest;
 try{manifest=await fetchUpdateManifest(feedUrl,channel,request)}
 catch(error){
  // Custom feeds never fall back, nor do we mask an invalid manifest from an available server.
  if(!isOfficial||!(error instanceof UpdateSourceUnavailable))throw error;
  try{return await fetchGitHubManifest(channel,request)}
  catch(fallbackError){throw new Error('De officiële updatefeed en de GitHub-reservebron konden niet worden gebruikt. Probeer het later opnieuw.',{cause:fallbackError})}
 }
 if(isOfficial&&installedFolderVersion&&!manifest.portable&&compareVersions(manifest.version,installedFolderVersion)>0){
  const {version}=manifest;
  if(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)){
   try{
    const release=await requestJson(`${githubApi}/tags/v${version}`,request,true) as GitHubRelease|null;
    const releaseChannel:UpdateChannel=version.includes('-')?'beta':'stable',base=`LocalDeck-${version}-Windows`;
    if(release&&releaseVersion(release,releaseChannel)===version&&githubArtifact(release,version,`${base}-Setup-x64.exe`).sha256.toLowerCase()===manifest.sha256.toLowerCase()){
     return{...manifest,portable:githubArtifact(release,version,`${base}-x64.zip`)};
    }
   }catch{/* The website result remains valid even when no verified ZIP can be found. */}
  }
 }
 return manifest;
}
