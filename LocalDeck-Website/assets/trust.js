'use strict';
const trustBytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
const trustHash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');

async function verifyLocalDeck(file,feed,root,manual=false) {
  const {trust,...outer}=feed;
  if (!trust || trust.payload.length>524288 || trust.signature.length!==512) throw Error('proof');
  const der=trustBytes(root.spki);
  if(root.algorithm!=='RS256'||await trustHash(der)!==root.keyId)throw Error('key');
  const key=await crypto.subtle.importKey('spki',der,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  const bytes=trustBytes(trust.payload);
  if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,trustBytes(trust.signature),bytes))throw Error('signature');
  const proof=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  const candidate=manual && proof.purpose==='LocalDeck/windows-x64/candidate/v1';
  const now=Date.now()/1000;
  // This does not authorize another build, another pair or a new expiry.
  const oneRelease=outer.version==='2.1.0' && proof.windowsTested===false
    && proof.exception==='LocalDeck/windows-x64/2.1.0/one-release'
    && await trustHash(bytes)==='cfbdde587cd0d7be58bff9a82257f2fb7c467cc7a5a5179de9465562baccd6ec';
  if ((!candidate&&(proof.purpose!=='LocalDeck/windows-x64/release/v1'||(!oneRelease&&proof.windowsTested!==true)||proof.autoPublish!==true))
    || proof.keyId!==root.keyId || !Number.isSafeInteger(proof.expiresAt)||!Number.isSafeInteger(proof.issuedAt)
    || proof.expiresAt<=now ||proof.issuedAt>now+300||proof.expiresAt-proof.issuedAt>180*86400
    || JSON.stringify(outer)!==JSON.stringify(proof.manifest))throw Error('metadata');
  const m=proof.manifest;
  if(!/^\d+\.\d+\.\d+$/.test(m.version)||m.channel!=='stable')throw Error('version');
  const prefix='LocalDeck-'+m.version+'-Windows-';
  const item=file.name===prefix+'Setup-x64.exe'?m:file.name===prefix+'x64.zip'?m.portable:null;
  if(!item||file.size!==item.packageBytes||file.size>2147483648)throw Error('size');
  const hash=await trustHash(await file.arrayBuffer());
  if(hash!==item.sha256)throw Error('hash');
  return {version:m.version,hash,candidate};
}

if(typeof module!=='undefined')module.exports={verifyLocalDeck};
if(typeof document!=='undefined'){
  const host=document.querySelector('[data-trust-check]');
  if(host){
    const button=host.querySelector('button'),out=host.querySelector('output');
    const [download,receipt]=host.querySelectorAll('input');
    const reset=()=>{out.textContent='';out.removeAttribute('data-ok');};
    download.onchange=receipt.onchange=reset;
    button.onclick=async()=>{
      if(!download.files.length){download.reportValidity();return;}
      reset();
      const file=download.files[0],local=receipt.files[0];
      button.disabled=download.disabled=receipt.disabled=true;
      out.textContent=host.dataset.busy;
      try{
        if(local&&local.size>1048576)throw Error('metadata size');
        const feed=local?JSON.parse(await local.text()):await fetch('/downloads/windows.json',{cache:'no-store',redirect:'error'}).then(r=>r.json());
        const result=await verifyLocalDeck(file,feed,JSON.parse(host.dataset.root),Boolean(local));
        out.dataset.ok=result.candidate?'test':'yes';
        out.textContent=(result.candidate?host.dataset.test:host.dataset.pass)+' · '+result.version+' · SHA-256: '+result.hash;
      }catch{out.dataset.ok='no';out.textContent=host.dataset.fail;}
      finally{button.disabled=download.disabled=receipt.disabled=false;}
    };
  }
}
