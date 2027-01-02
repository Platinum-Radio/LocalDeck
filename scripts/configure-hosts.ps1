[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string]$RuntimeDir,
  [switch]$ForceCertificates,
  [switch]$TrustLocalHttps,
  [switch]$HostsOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$runtime=[IO.Path]::GetFullPath($RuntimeDir)
$testOnly=Test-Path -LiteralPath (Join-Path (Split-Path -Parent $runtime) 'localdeck-test.json') -PathType Leaf
$stateFile=Join-Path $runtime 'state.json'
if(!(Test-Path -LiteralPath $stateFile)){throw 'LocalDeck state.json ontbreekt.'}
$state=Get-Content -LiteralPath $stateFile -Raw|ConvertFrom-Json
$projects=@($state.projects)
$mkcert=Join-Path $runtime 'tools\mkcert.exe'
if(!(Test-Path -LiteralPath $mkcert)){throw 'De ingebouwde mkcert-runtime ontbreekt.'}

$hosts=Join-Path ([Environment]::SystemDirectory) 'drivers\etc\hosts'
# Preserve unrelated lines byte for byte, including non-ASCII comments.
if(([IO.File]::GetAttributes($hosts) -band [IO.FileAttributes]::ReparsePoint)){throw 'Controleer het Windows-hostsbestand.'}
$encoding=[Text.Encoding]::GetEncoding(28591)
$hostsContent=$encoding.GetString([IO.File]::ReadAllBytes($hosts))
if($hostsContent.Contains([char]0) -or $hostsContent.Length -gt 4MB){throw 'Onbekende hosts-indeling.'}
$start='# LocalDeck BEGIN';$end='# LocalDeck END'
$pattern='(?ms)^# LocalDeck BEGIN[ \t]*\r?\n.*?^# LocalDeck END[ \t]*(?=\r?$)'
$blocks=[regex]::Matches($hostsContent,$pattern)
if($blocks.Count -gt 1 -or [regex]::Matches($hostsContent,'(?m)^# LocalDeck (BEGIN|END)\b').Count -ne 2*$blocks.Count){throw 'Ongeldig LocalDeck-blok in hosts.'}
$outside=[regex]::Replace($hostsContent,$pattern,'')
$expectedLines=@($start)
$useTest=$state.settings.dnsMode -eq 'hosts' -or !$state.settings.dnsMode
$domains=New-Object 'System.Collections.Generic.List[string]'
$seen=New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
foreach($p in $projects){
  $domain=([string]$p.domain).Trim().ToLowerInvariant()
  if($domain -notmatch '^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:localhost|local|test)\z'){throw 'Ongeldige lokale domeinnaam.'}
  if($seen.Add($domain)){$domains.Add($domain)}
}
# Legacy aliases can belong to a separate Apache mapping. Preserve only
# registered aliases already in hosts; never activate a dormant alias here.
$listed=New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
foreach($line in $hostsContent -split '\r?\n'){
  $words=$line.Split('#')[0].Trim() -split '\s+'
  for($i=1;$i -lt $words.Count;$i++){[void]$listed.Add($words[$i])}
}
foreach($p in $projects){
  if(!$p.PSObject.Properties['localAliases']){continue}
  foreach($entry in $p.localAliases){
    if(!$entry -or !$entry.PSObject.Properties['domain']){continue}
    $name=([string]$entry.domain).ToLowerInvariant()
    if($name -match '^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+local\z' -and
       $listed.Contains($name) -and $seen.Add($name)){$domains.Add($name)}
  }
}
foreach($domain in $domains){
  if($domain.EndsWith('.localhost') -or (!$useTest -and $domain.EndsWith('.test'))){continue}
  $existing=$false
  foreach($line in $outside -split '\r?\n'){
    $words=$line.Split('#')[0].Trim() -split '\s+'
    if($words.Count -gt 1 -and $words[1..($words.Count-1)] -contains $domain){
      if($words[0] -notin '127.0.0.1','::1'){throw "Het domein $domain verwijst al naar een andere computer."}
      $existing=$true
    }
  }
  if(!$existing){$expectedLines+="127.0.0.1 $domain";$expectedLines+="::1 $domain"}
}
$expectedLines+=$end
$expectedBlock=$expectedLines -join [Environment]::NewLine
$hostsNeedUpdate=!$testOnly -and $(if($blocks.Count){$blocks[0].Value -cne $expectedBlock}else{$expectedLines.Count -gt 2})
function Sync-LocalHosts {
  if(!$hostsNeedUpdate){return}
  $separator=if($hostsContent -and !$hostsContent.EndsWith("`n")){[Environment]::NewLine}else{''}
  $next=if($blocks.Count){[regex]::Replace($hostsContent,$pattern,$expectedBlock)}else{$hostsContent+$separator+$expectedBlock+[Environment]::NewLine}
  try{$stream=[IO.File]::Open($hosts,'Open','ReadWrite','Read')}
  catch [UnauthorizedAccessException]{
    if($isAdmin){throw}
    $argsText="-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -File ""$PSCommandPath"" -RuntimeDir ""$runtime"" -HostsOnly"
    $engine=if($PSVersionTable.PSVersion.Major -ge 7){Join-Path $PSHOME 'pwsh.exe'}else{Join-Path $PSHOME 'powershell.exe'}
    $child=Start-Process -FilePath $engine -Verb RunAs -WindowStyle Hidden -ArgumentList $argsText -Wait -PassThru
    if($child.ExitCode -ne 0){throw 'Windows kon het hostsbestand niet bijwerken.'}
    return
  }
  try{
    function Read-Block{
      $stream.Position=0
      $copy=[IO.MemoryStream]::new()
      try{$stream.CopyTo($copy);return $encoding.GetString($copy.ToArray())}finally{$copy.Dispose()}
    }
    $original=Read-Block
    if($original -cne $hostsContent){throw 'Het hostsbestand is ondertussen gewijzigd. Probeer opnieuw.'}
    $backup="$hosts.localdeck.bak"
    if(!(Test-Path -LiteralPath $backup)){
      $saved=[IO.File]::Open($backup,'CreateNew','Write','None')
      try{$stream.Position=0;$stream.CopyTo($saved)}finally{$saved.Dispose()}
    }
    function Write-Block([string]$content){
      $bytes=$encoding.GetBytes($content)
      $stream.Position=0
      $stream.Write($bytes,0,$bytes.Length)
      $stream.SetLength($bytes.Length)
      $stream.Flush($true)
    }
    try{
      Write-Block $next
      if((Read-Block) -cne $next){throw 'Schrijfcontrole van hosts mislukt.'}
    }catch{Write-Block $original;throw}
  }finally{$stream.Dispose()}
}

$certRoot=Join-Path $runtime 'certs\projects'
$trustMarker=Join-Path $runtime 'certs\local-ca-trusted.json'
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=New-Object Security.Principal.WindowsPrincipal($identity)
$isAdmin=$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
function Test-LocalCaTrusted {
  try{
    $caRoot=(& $mkcert -CAROOT|Select-Object -Last 1).Trim();$rootCertificate=Join-Path $caRoot 'rootCA.pem'
    if(!(Test-Path -LiteralPath $rootCertificate)){return $false}
    $certificate=New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($rootCertificate)
    $store=New-Object System.Security.Cryptography.X509Certificates.X509Store('Root','CurrentUser');$store.Open('ReadOnly')
    try{return [bool]($store.Certificates|Where-Object{$_.Thumbprint-eq$certificate.Thumbprint}|Select-Object -First 1)}finally{$store.Close()}
  }catch{return $false}
}
if($HostsOnly){Sync-LocalHosts;return}
$caTrusted=Test-LocalCaTrusted
if($testOnly -and !$caTrusted){
  Write-Host 'Lokale test: Windows-certificaatopslag en hosts blijven ongewijzigd. HTTP blijft beschikbaar.'
  return
}
if($TrustLocalHttps -and !$testOnly){
  if(!$caTrusted){
    & $mkcert -install|Out-Host
    if($LASTEXITCODE-ne0){throw 'Het lokale HTTPS-basiscertificaat is niet toegevoegd. HTTP blijft beschikbaar.'}
    $caTrusted=Test-LocalCaTrusted
    if(!$caTrusted){throw 'Windows bevestigt het lokale basiscertificaat niet. HTTP blijft beschikbaar.'}
  }
  $certs=Join-Path $runtime 'certs'
  New-Item -ItemType Directory -Force $certs|Out-Null
  & $mkcert -cert-file (Join-Path $certs 'localdeck.pem') -key-file (Join-Path $certs 'localdeck-key.pem') '*.test' localhost 127.0.0.1 ::1|Out-Host
  if($LASTEXITCODE-ne0){throw 'Het lokale HTTPS-certificaat kon niet worden gemaakt.'}
  [ordered]@{trustedAt=(Get-Date).ToString('o');machine=$env:COMPUTERNAME;user=$identity.Name}|ConvertTo-Json|Set-Content -LiteralPath $trustMarker -Encoding UTF8
}

New-Item -ItemType Directory -Path $certRoot -Force|Out-Null
$httpsEnabled=$caTrusted -and (Test-Path -LiteralPath $trustMarker -PathType Leaf)

$activeIds=New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
foreach($project in $projects){
  if($project.secure-eq$false){continue}
  $id=[string]$project.id;$domain=([string]$project.domain).Trim().ToLowerInvariant()
  if($id-notmatch'^[a-zA-Z0-9-]{1,80}$'){throw "Ongeldig project-ID voor HTTPS: $id"}
  if($domain-notmatch'^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:localhost|test|local)$'){throw "Ongeldig lokaal domein voor HTTPS: $domain"}
  [void]$activeIds.Add($id)
  if(!$httpsEnabled){continue}
  $directory=Join-Path $certRoot $id;$certificateFile=Join-Path $directory 'certificate.pem';$keyFile=Join-Path $directory 'private-key.pem';$metadataFile=Join-Path $directory 'certificate.json'
  New-Item -ItemType Directory -Path $directory -Force|Out-Null
  $renew=$ForceCertificates-or!(Test-Path -LiteralPath $certificateFile)-or!(Test-Path -LiteralPath $keyFile)-or!(Test-Path -LiteralPath $metadataFile)
  if(!$renew){
    try{$metadata=Get-Content -LiteralPath $metadataFile -Raw|ConvertFrom-Json;$renew=([string]$metadata.domain-ne$domain)-or([datetime]$metadata.renewAfter-lt(Get-Date))}catch{$renew=$true}
  }
  if($renew){
    & $mkcert -cert-file $certificateFile -key-file $keyFile $domain|Out-Host
    if($LASTEXITCODE-ne0){throw "Het lokale SSL-certificaat voor $domain kon niet worden gemaakt."}
    [ordered]@{projectId=$id;domain=$domain;generatedAt=(Get-Date).ToString('o');renewAfter=(Get-Date).AddMonths(18).ToString('o')}|ConvertTo-Json|Set-Content -LiteralPath $metadataFile -Encoding UTF8
  }
  & icacls.exe $directory /inheritance:r /grant:r "$($identity.Name):(OI)(CI)F" 'SYSTEM:(OI)(CI)F'|Out-Null
}


# Removal of certificate directories is handled by the verified project removal plan.
Sync-LocalHosts
Write-Host "LocalDeck HTTPS: $($activeIds.Count) projectspecifieke certificaten gereed."
