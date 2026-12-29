#Requires -Version 7.5
using namespace System.Security.Cryptography
[CmdletBinding(DefaultParameterSetName='Preview')]
param(
 [Parameter(Mandatory)][string]$Candidate,
 [Parameter(Mandatory,ParameterSetName='Publish')][string]$Evidence,
 [Parameter(Mandatory,ParameterSetName='Publish')][switch]$Publish,
 [Parameter(ParameterSetName='Preview')][switch]$Preview
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root=(Resolve-Path "$PSScriptRoot/../..").Path
$dir=(Resolve-Path -LiteralPath $Candidate).Path
$metadata=Get-Content "$dir/candidate-build.json" -Raw | ConvertFrom-Json -DateKind String
$info=Get-Content "$root/electron/release-info.json" -Raw | ConvertFrom-Json -AsHashtable -DateKind String
$v=$info.release.version
$ref=$metadata.commit
if($v -cne $metadata.version -or $ref -cnotmatch '^[a-f0-9]{40}$' -or $info.release.channel -cne 'stable'){throw 'Onverwachte kandidaat.'}
$files=@(& "$root/scripts/qa/Test-SignedCandidate.ps1" -Directory $dir -TrustCandidate)
if($files.Count -ne 2 -or $files[0].Hash -ne $metadata.exe -or $files[1].Hash -ne $metadata.zip){throw 'Kandidaat gewijzigd.'}
$pub=Get-Content "$root/electron/trust-root.json" -Raw|ConvertFrom-Json
$local=& "$PSScriptRoot/Initialize-Trust.ps1" | ConvertFrom-Json
if($pub.spki -cne $local.spki -or $pub.keyId -cne $local.keyId){throw 'Onverwachte lokale sleutel.'}
$repo='Platinum-Radio/LocalDeck'
$dest=Join-Path $root "downloads/$v"
$purpose='candidate'
$matrix=@('24H2','25H2','26H2')
if ($Publish) {
  if ($metadata.clean -isnot [bool] -or !$metadata.clean -or (Test-Path -LiteralPath $dest)) {throw 'Geen schone bouwcommit of release bestaat al.'}
  $head=git -C $root rev-parse HEAD
  $pending=git -C $root status --porcelain
  if ($LASTEXITCODE -ne 0 -or $pending -or $head -cne $ref) {throw 'Beoordeelde werkmap vereist.'}
  $main=gh api "repos/$repo/commits/main" --jq .sha
  $checks=(gh api "repos/$repo/commits/$ref/check-runs"|ConvertFrom-Json).check_runs
  if ($main -cne $ref -or 'Windows source checks' -notin $checks.name -or ($checks|Where-Object conclusion -ne 'success')){throw 'Hoofdbranch of CI niet bevestigd.'}
  $pr=gh api "repos/$repo/commits/$ref/pulls" --jq '.[] | select(.merged_at != null and .base.ref == "main") | .number'
  if ($LASTEXITCODE -ne 0 -or !$pr) {throw 'Geen samengevoegde beoordeling gevonden.'}
  $report=Get-Content -LiteralPath $Evidence -Raw | ConvertFrom-Json
  foreach ($target in $matrix) {
    $row=@($report.tests | Where-Object windows11 -CEQ $target)
    if($row.Count -ne 1 -or $row[0].exe -ne $metadata.exe -or $row[0].zip -ne $metadata.zip -or $row[0].arch -cne 'x64') { throw "Windows 11 $target x64 ontbreekt." }
    foreach($check in 'clean','setup','extract','app','services','smartScreen','smartAppControl','reboot','uninstall','matrixComplete'){
      if ($row[0].$check -isnot [bool] -or !$row[0].$check){throw "$target mist: $check"}
    }
  }
  $purpose='release'
}
$base="https://localdeck.nl/download.php?version=$v&artifact="
$now=[DateTimeOffset]::UtcNow
$notes=$info.release
$notes.publishedAt=$now.ToString('o')
$history=@($notes)
$prior=Get-Content "$root/LocalDeck-Website/downloads/windows.json" -Raw |ConvertFrom-Json -AsHashtable -DateKind String
$history+=@($prior.history | Where-Object { $_.channel -ceq 'stable' -and [version]$_.version -lt [version]$v } | Select-Object -First 24)
$feed=[ordered]@{
  schemaVersion=2;version=$v;channel='stable';title=$notes.title;titleEn=$notes.titleEn;notes=$notes.notes;notesEn=$notes.notesEn
  releasedAt=$notes.publishedAt;publishedAt=$notes.publishedAt;history=$history;components=$info.components
  runtimeChanged=$info.runtimeChanged;updateStrategy='full';signed=$false;publisher='Niet digitaal ondertekend'
  releaseNotesUrl='https://localdeck.nl/updates.php';downloadUrl=$base+'setup-x64'
  sha256=$files[0].Hash.ToLowerInvariant();packageBytes=(Get-Item -LiteralPath $files[0].Path).Length
  portable=[ordered]@{downloadUrl=$base+'zip-x64';sha256=$files[1].Hash.ToLowerInvariant();packageBytes=(Get-Item -LiteralPath $files[1].Path).Length}
}
$payload=[ordered]@{
  purpose="LocalDeck/windows-x64/$purpose/v1";keyId=$pub.keyId
  issuedAt=$now.ToUnixTimeSeconds();expiresAt=$now.AddDays(180).ToUnixTimeSeconds()
  sourceCommit=$ref;windowsTested=[bool]$Publish;autoPublish=[bool]$Publish;manifest=$feed
}
$archive=[IO.Compression.ZipFile]::OpenRead($files[1].Path)
try {
  $index=$archive.GetEntry("LocalDeck-$v-Windows-x64/resources/installer/app-integrity.json").Open()
  try { $payload.indexHash=(Get-FileHash -InputStream $index -Algorithm SHA256).Hash.ToLowerInvariant() }
  finally { $index.Dispose() }
} finally { $archive.Dispose() }
$bytes=[Text.Encoding]::UTF8.GetBytes(($payload | ConvertTo-Json -Compress -Depth 20))
if ($bytes.Length -gt 380KB){throw 'Te groot manifest.'}
Write-Host "LocalDeck Trust | $purpose | Windows x64 | $v | $ref"
Write-Host "EXE: $($feed.packageBytes) bytes $($feed.sha256)"
Write-Host "ZIP: $($feed.portable.packageBytes) bytes $($feed.portable.sha256)"
if ($Publish) {
  $answer=Read-Host "Controleer de bron, alle Windows-rapporten en hashes. Typ PUBLICEREN $v voor GitHub én LocalDeck.nl"
  if($answer -cne "PUBLICEREN $v"){throw 'Publicatie geannuleerd.'}
}
$key=[CngKey]::Open('LocalDeck.Trust.Release.v1',[CngProvider]::MicrosoftSoftwareKeyStorageProvider)
$rsa=[RSACng]::new($key)
try {
  if([Convert]::ToBase64String($rsa.ExportSubjectPublicKeyInfo()) -cne $pub.spki){throw 'Verkeerde sleutel.'}
  $signature=$rsa.SignData($bytes,[HashAlgorithmName]::SHA256,[RSASignaturePadding]::Pkcs1)
  if(!$rsa.VerifyData($bytes,$signature,[HashAlgorithmName]::SHA256,[RSASignaturePadding]::Pkcs1)){throw 'Controle mislukt.'}
} finally {$rsa.Dispose();$key.Dispose()}
$feed.trust=[ordered]@{payload=[Convert]::ToBase64String($bytes);signature=[Convert]::ToBase64String($signature)}
function Write-TrustFile([string]$Path) {
  $stream=[IO.File]::Open($Path,'CreateNew','Write','None')
  try {
    $data=[Text.Encoding]::UTF8.GetBytes(($feed|ConvertTo-Json -Depth 20))
    $stream.Write($data,0,$data.Length)
  } finally {$stream.Dispose()}
}
if(!$Publish){
  Write-TrustFile "$dir/Trust-candidate.json"
  Write-Host 'Interne controlehandtekening: nooit geldig als publieke update.'
  return
}
$stage=Join-Path $root ('.validation/approved-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage|Out-Null
$meta=Join-Path $stage 'LocalDeck-Trust.json'
Write-TrustFile $meta
& node "$root/scripts/trust/check-release.cjs" $stage $dir
if($LASTEXITCODE -ne 0){throw 'Manifestcontrole mislukt.'}
Copy-Item -LiteralPath $files.Path -Destination $stage
$verified=@(& "$root/scripts/qa/Test-SignedCandidate.ps1" -Directory $stage -TrustCandidate)
$hashes=foreach($item in $verified) {
 if ($item.Hash -ne ($files | Where-Object { (Split-Path $_.Path -Leaf) -ceq (Split-Path $item.Path -Leaf) }).Hash){throw 'Pakket tussentijds gewijzigd.'}
 $item.Hash.ToLowerInvariant()+'  '+(Split-Path $item.Path -Leaf)
}
$hashes | Set-Content "$stage/SHA256SUMS.txt" -Encoding ascii
New-Item -ItemType Directory -Path (Split-Path $dest -Parent) -Force|Out-Null
[IO.Directory]::Move($stage,$dest)
$assets=@($verified|ForEach-Object {Join-Path $dest (Split-Path $_.Path -Leaf)})
$assets+=Join-Path $dest 'LocalDeck-Trust.json'
$body=@($notes.notesEn,$notes.notes,'Windows x64. LocalDeck Trust verifies release metadata. No Windows Authenticode signature. Windows may block execution.','SHA-256:') + $hashes
$versions=gh release list --repo $repo --limit 100 --json tagName|ConvertFrom-Json
if($LASTEXITCODE -ne 0 -or "v$v" -in $versions.tagName){throw 'Controleer bestaande releases.'}
$tag=git -C $root ls-remote origin "refs/tags/v$v"
if($LASTEXITCODE -ne 0 -or $tag){throw 'Git-tag bestaat al of kon niet worden gecontroleerd.'}
gh release create "v$v" --repo $repo --draft --target $ref --title "LocalDeck $v" --notes ($body -join "`n`n") @assets
if ($LASTEXITCODE -ne 0){throw 'Upload mislukt. Controleer het concept.'}
$draft=gh release view "v$v" --repo $repo --json isDraft,isPrerelease,targetCommitish,databaseId | ConvertFrom-Json
if(!$draft.isDraft -or $draft.isPrerelease -or $draft.targetCommitish -cne $ref){throw 'Onjuist concept.'}
$remote=gh api "repos/$repo/releases/$($draft.databaseId)"|ConvertFrom-Json
if($remote.assets.Count -ne 3){throw 'Onverwachte bestanden op GitHub.'}
foreach($file in $assets){
  $asset=$remote.assets|Where-Object name -ceq (Split-Path $file -Leaf)
  if($asset.state -cne 'uploaded' -or $asset.size -ne (Get-Item $file).Length -or $asset.digest -ne ('sha256:'+(Get-FileHash $file).Hash)){throw 'Controle van GitHub-bijlage mislukt.'}
}
gh release edit "v$v" --repo $repo --draft=false --latest
if($LASTEXITCODE -ne 0){throw 'Publicatie mislukt.'}
$latest=Invoke-RestMethod "https://api.github.com/repos/$repo/releases/latest"
if($latest.id -ne $draft.databaseId){throw 'Controleer actuele GitHub-release.'}
Write-Host 'GitHub geverifieerd. De website controleert deze release in de geplande synchronisatie. Controleer daarna de live feed.'
