const path = require('node:path');
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');
const {checkTrust} = require('../../dist-electron/trust.js');
const {verifyPolicy,requireAllowed,fetchSmallJson,policyUrl}=require('../../dist-electron/trust-policy.js');
const {resolveUpdateManifest} = require('../../dist-electron/updates.js');
(async () => {
  const [folder, artifacts] = process.argv.slice(2);
  const bytes = fs.readFileSync(path.join(folder, 'LocalDeck-Trust.json'));
  const manifest = JSON.parse(bytes.toString('utf8'));
  checkTrust(manifest, 'stable');
  if(manifest.version!=='2.1.0'){
    const policy=verifyPolicy(await fetchSmallJson(policyUrl,fetch,65536));
    requireAllowed(policy,manifest.version);
    assert(policy.expiresAt>Date.now()/1000+86400,'Renew the Trust policy first.');
  }
  const verified=await resolveUpdateManifest('https://localdeck.nl/downloads/windows.json','stable',async()=>new Response(bytes));
  assert(verified.verifiedTrust);
  for (const [file, suffix] of [[manifest, 'Setup-x64.exe'], [manifest.portable,'x64.zip']]) {
    const name=path.join(artifacts,'LocalDeck-'+manifest.version+'-Windows-'+suffix);
    assert.equal(fs.statSync(name).size,file.packageBytes);
    const hash=createHash('sha256');
    for await(const chunk of fs.createReadStream(name))hash.update(chunk);
    assert.equal(hash.digest('hex'),file.sha256);
  }
  console.log('LocalDeck Trust: Windows metadata, size and both SHA-256 values verified.');
})().catch(error=>{console.error(error.message);process.exitCode=1;});
