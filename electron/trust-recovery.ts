import {createHash} from 'node:crypto';
import {checkTrust,TRUST_ASSET} from './trust.js';
import {fetchSmallJson,refreshPolicy,requireAllowed} from './trust-policy.js';
import {GITHUB_RELEASES_URL,compareVersions,type UpdateFetcher} from './updates.js';
import releaseInfo from './release-info.json';
import type {UpdateManifest} from './types.js';

export const previous=releaseInfo.previousVersion;
const current=releaseInfo.release.version;

export function recoveryTarget(mode:'rollback'|'repair',installed:string,feed:UpdateManifest){
  const version=mode==='rollback'?previous:current;
  if(installed!==current || feed.version!==version ||
    (mode==='rollback'&&compareVersions(version,current)>=0))throw Error('LocalDeck Trust: version mismatch.');
  const receipt=checkTrust(feed,'stable');
  // The only permitted legacy exception is the exact already published 2.1.0 pair.
  if(version==='2.1.0'&&createHash('sha256').update(Buffer.from(feed.trust!.payload,'base64')).digest('hex')!==
    'cfbdde587cd0d7be58bff9a82257f2fb7c467cc7a5a5179de9465562baccd6ec')throw Error('LocalDeck Trust: unknown legacy receipt.');
  return {version,receipt,zip:feed.portable!,setup:feed};
}

export async function recoveryApproval(mode:'rollback'|'repair',installed:string,dir:string,request:UpdateFetcher){
  const version=mode==='rollback'?previous:current;
  const url=GITHUB_RELEASES_URL+'/download/v'+version+'/'+TRUST_ASSET;
  const policy=await refreshPolicy(dir,request);
  requireAllowed(policy,version);
  return recoveryTarget(mode,installed,await fetchSmallJson(url,request));
}
