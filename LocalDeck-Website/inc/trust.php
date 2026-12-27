<?php
declare(strict_types=1);
// No sign operation or private keys on the website. Input is a signed GitHub asset.
function ld_trust_verify(array $feed): array
{
    $root=json_decode(file_get_contents(__DIR__.'/../assets/trust-root.json'),true,8,JSON_THROW_ON_ERROR);
    $proof=$feed['trust']??[];
    unset($feed['trust']);
    $der=base64_decode($root['spki'],true);
    $raw=base64_decode($proof['payload']??'',true);
    $signature=base64_decode($proof['signature']??'',true);
    if (!$raw || strlen($raw)>393216 || !$signature || strlen($signature)!==384 ||
        !$der || $root['algorithm']!=='RS256' || !hash_equals(hash('sha256',$der),$root['keyId']) ||
        base64_encode($raw)!==$proof['payload'] || base64_encode($signature)!==$proof['signature']) {
        throw new RuntimeException('Trust: ongeldige sleutel of handtekening.');
    }
    $pem="-----BEGIN PUBLIC KEY-----\n".chunk_split($root['spki'],64,"\n")."-----END PUBLIC KEY-----\n";
    if (openssl_verify($raw,$signature,$pem,OPENSSL_ALGO_SHA256)!==1) throw new RuntimeException('Trust: handtekening ongeldig.');
    $data=json_decode($raw,true,32,JSON_THROW_ON_ERROR);
    $now=time();
    // Only the exact signed 2.1.0 payload (source, both digests, sizes, test scope and validity).
    $oneRelease=($feed['version']??'')==='2.1.0' && ($data['windowsTested']??null)===false
        && ($data['exception']??null)==='LocalDeck/windows-x64/2.1.0/one-release'
        && hash_equals('cfbdde587cd0d7be58bff9a82257f2fb7c467cc7a5a5179de9465562baccd6ec',hash('sha256',$raw));
    if (($data['purpose']??'')!=='LocalDeck/windows-x64/release/v1' || ($data['keyId']??'')!==$root['keyId']
        || (!$oneRelease && ($data['windowsTested']??false)!==true) || ($data['autoPublish']??false)!==true
        || !preg_match('/^[a-f0-9]{40}$/D',$data['sourceCommit']??'')
        || !is_int($data['issuedAt']??null) || !is_int($data['expiresAt']??null)
        || $data['issuedAt']>$now+300 || $data['expiresAt']<=$now || $data['expiresAt']<=$data['issuedAt']
        || $data['expiresAt']-$data['issuedAt']>180*86400 || ($data['manifest']??null)!==$feed) {
        throw new RuntimeException('Trust: geen actuele goedkeuring voor deze gegevens.');
    }
    $v=$feed['version']??'';
    if (!preg_match('/^\d+\.\d+\.\d+$/D',$v)||version_compare($v,'2.1.0','<') ||
        ($feed['schemaVersion']??null)!==2 || ($feed['channel']??'')!=='stable' || ($feed['signed']??null)!==false ||
        ($feed['history'][0]['version']??null)!==$v || ($feed['updateStrategy']??'')!=='full' ||
        ($feed['releaseNotesUrl']??'')!=='https://localdeck.nl/updates.php' ||
        array_intersect(['source','delta','rollbackUrl','rollbackSha256','rollbackVersion'],array_keys($feed))) {
        throw new RuntimeException('Trust: ongeldige versie of updatevorm.');
    }
    foreach (['setup-x64'=>$feed,'zip-x64'=>$feed['portable']??[]] as $id=>$a) {
        if (($a['downloadUrl']??'')!=="https://localdeck.nl/download.php?version=$v&artifact=$id"
            || !is_int($a['packageBytes']??null) || $a['packageBytes']<1 || $a['packageBytes']>2147483648
            || !preg_match('/^[a-f0-9]{64}$/D',$a['sha256']??'')) throw new RuntimeException('Trust: onjuist pakket.');
    }
    if ($feed['sha256']===$feed['portable']['sha256']) throw new RuntimeException('Trust: dubbel pakket.');
    return $data;
}

function ld_trust_github(array $gh): array
{
    $tag = $gh['tag_name']??'';
    $assets=$gh['assets']??[];
    if(!preg_match('/^v\d+\.\d+\.\d+$/D',$tag) || ($gh['draft']??true) || ($gh['prerelease']??true)
        || count($assets)!==3 || count(array_unique(array_column($assets,'name')))!==3) {
        throw new RuntimeException('Trust: ongeldige GitHub-uitgave.');
    }
    $asset=array_column($assets,null,'name')['LocalDeck-Trust.json']??[];
    $url=LOCALDECK_GITHUB_URL.'/releases/download/'.$tag.'/LocalDeck-Trust.json';
    if(($asset['browser_download_url']??'')!==$url || ($asset['state']??'')!=='uploaded'
        || ($asset['size']??0)<1 || $asset['size']>1048576) throw new RuntimeException('Trust: bewijs ontbreekt op GitHub.');
    $ch=curl_init($url);
    curl_setopt_array($ch,[CURLOPT_RETURNTRANSFER=>true,CURLOPT_TIMEOUT=>15,CURLOPT_CONNECTTIMEOUT=>5,
        CURLOPT_USERAGENT=>'LocalDeck-Website/3',CURLOPT_FOLLOWLOCATION=>true,CURLOPT_MAXREDIRS=>3,
        CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,CURLOPT_REDIR_PROTOCOLS=>CURLPROTO_HTTPS,CURLOPT_MAXFILESIZE=>1048576]);
    if(PHP_OS_FAMILY==='Windows' && defined('CURLSSLOPT_NATIVE_CA'))curl_setopt($ch,CURLOPT_SSL_OPTIONS,CURLSSLOPT_NATIVE_CA);
    $bytes=curl_exec($ch);
    if(!$bytes || curl_getinfo($ch,CURLINFO_HTTP_CODE)!==200 || strlen($bytes)!==$asset['size']
        || ($asset['digest']??'')!=='sha256:'.hash('sha256',$bytes)) throw new RuntimeException('Trust: GitHub-bewijs wijkt af.');
    $feed=json_decode($bytes,true,32,JSON_THROW_ON_ERROR);
    $approval=ld_trust_verify($feed);
    if ('v'.$feed['version']!==$tag || ($gh['target_commitish']??'')!==$approval['sourceCommit'])
        throw new RuntimeException('Trust: verkeerde broncommit of tag.');
    return [$feed,ld_trust_record($feed,$gh)];
}

function ld_trust_record(array $feed,array $gh): array
{
    $approval=ld_trust_verify($feed);
    $v=$feed['version'];
    $record=array_intersect_key($feed,array_flip(['version','channel','title','titleEn','notes','notesEn','releasedAt','signed','packageBytes','components','updateStrategy','runtimeChanged']));
    $record['changes']=$feed['history'][0]['changes'];
    $record['changesEn']=$feed['history'][0]['changesEn'];
    $record['trustKey']=$approval['keyId'];
    foreach (['setup-x64'=>[$feed,'Setup-x64.exe','LocalDeck installeren — EXE'],'zip-x64'=>[$feed['portable'],'x64.zip','Zonder installatie — ZIP uitpakken']] as $id=>[$a,$suffix,$label]) {
        $record['artifacts'][]=['id'=>$id,'label'=>$label,'file'=>"downloads/releases/$v/LocalDeck-$v-Windows-$suffix",
            'bytes'=>$a['packageBytes'],'sizeLabel'=>number_format($a['packageBytes']/1048576,1,'.','').' MB',
            'sha256'=>$a['sha256'],'signed'=>false];
    }
    return ld_match_github(ld_release_approval($record,$v),$gh);
}
