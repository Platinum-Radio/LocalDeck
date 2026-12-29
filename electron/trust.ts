import {createHash, createPublicKey, verify} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import key from './trust-root.json';
import type {UpdateManifest} from './types.js';

export const TRUST_ASSET = 'LocalDeck-Trust.json';
export const trustKeyId = key.keyId;
const failure = () => { throw new Error('LocalDeck Trust: ongeldige, ontbrekende of verlopen releasehandtekening.'); };

function decode(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value || value.length > limit) return failure();
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) return failure();
  return bytes;
}

// Only the compiled-in root is used by the app. A feed cannot nominate its own key.
export function signedDocument(trust: UpdateManifest['trust'], root=key, now=Math.floor(Date.now()/1000)) {
  const raw = decode(trust?.payload, 512 * 1024);
  const signature = decode(trust?.signature, 1024);
  const der = decode(root.spki, 2048);
  const publicKey = createPublicKey({key:der, format:'der', type:'spki'});
  if (root.algorithm !== 'RS256' || publicKey.asymmetricKeyType !== 'rsa' ||
      publicKey.asymmetricKeyDetails?.modulusLength !== 3072 ||
      createHash('sha256').update(der).digest('hex') !== root.keyId ||
      !verify('sha256', raw, publicKey, signature)) return failure();
  const data = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
  const {issuedAt,expiresAt}=data;
  if (data.keyId !== root.keyId ||
      !Number.isSafeInteger(issuedAt) || !Number.isSafeInteger(expiresAt) || issuedAt > now + 300 ||
      expiresAt <= now || expiresAt <= issuedAt || expiresAt - issuedAt > 180*86400) return failure();
  return data;
}

export function checkTrust(feed: UpdateManifest, channel: 'stable'|'beta', root = key, now = Math.floor(Date.now()/1000)) {
  const {trust, ...outer} = feed;
  const data=signedDocument(trust,root,now);
  const {expiresAt, sourceCommit, manifest:m} = data;
  if (data.purpose !== 'LocalDeck/windows-x64/release/v1' ||
      typeof sourceCommit !== 'string' || !/^[a-f0-9]{40}$/.test(sourceCommit) ||
      !isDeepStrictEqual(m, outer) || !m || m.schemaVersion !== 2 || m.channel !== channel ||
      typeof m.signed !== 'boolean' || m.updateStrategy !== 'full' || m.delta ||
      m.rollbackUrl || m.rollbackSha256 || m.rollbackVersion || m.source ||
      m.releaseNotesUrl !== 'https://localdeck.nl/updates.php' ||
      !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(m.version) ||
      m.version.includes('-') !== (channel==='beta') ||
      m.history?.[0]?.version !== m.version) return failure();
  const prefix = 'https://localdeck.nl/download.php?version=' + m.version + '&artifact=';
  for (const [file,id] of [[m,'setup-x64'],[m.portable,'zip-x64']]) {
    if (!file || file.downloadUrl !== prefix+id || !/^[a-f0-9]{64}$/.test(file.sha256) ||
        !Number.isSafeInteger(file.packageBytes) || file.packageBytes < 1 || file.packageBytes > 2147483648) return failure();
  }
  if(m.sha256===m.portable.sha256) return failure();
  if (m.version!=='2.1.0' && (data.windowsTested!==true || data.autoPublish!==true ||
      typeof data.indexHash!=='string' || !/^[a-f0-9]{64}$/.test(data.indexHash))) return failure();
  return {keyId:root.keyId, expiresAt:expiresAt as number, sourceCommit, indexHash:data.indexHash as string|undefined};
}
