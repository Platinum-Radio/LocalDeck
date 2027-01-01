#requires -Version 7.2
<#
.SYNOPSIS
  LocalDeck release assistant. No arguments: read-only local plan, no network.
.DESCRIPTION
  -Action Validate runs the standard developer checks only.
  -Action Bump -NextVersion X.Y.Z changes the package and release metadata and
  marks them localOnly. Review bilingual notes and commit before release.
  Finalize: controlled EXE/ZIP build + verified local website catalog. Publish:
  resume with existing artifacts. Both require reviewed non-test metadata,
  -Approval "RELEASE X.Y.Z" and PowerShell confirmation. Specify -GitHub and/or
  -Website explicitly for remote writes. This script never pushes a source
  branch. Submit any catalog changes for review before using Publish.
  Website requires a reviewed, locally supplied .deployment/*.ps1 adapter and
  its expected SHA-256. The adapter receives -Version, -ReleaseDirectory and
  -WebsiteRoot. It must use the operator's configured secure connection, verify
  the two binaries before promotion, and publish the update feed last. It must
  never replace private site data and must throw on failure. No credentials in
  arguments. Verify repeats the read-only public checks for selected targets.
#>
[CmdletBinding(SupportsShouldProcess=$true,ConfirmImpact='High')]
param(
 [ValidateSet('Plan','Validate','Bump','Finalize','Publish','Verify')][string]$Action='Plan',
 [ValidatePattern('^\d+\.\d+\.\d+$')][string]$NextVersion,
 [string]$Approval,
 [switch]$GitHub, [switch]$Website, [switch]$AllowUnsigned, [string]$Publisher,
 [string]$WebsiteAdapter, [ValidatePattern('^[0-9A-Fa-f]{64}$')][string]$WebsiteAdapterSha256
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($PSScriptRoot)
$repo='Platinum-Radio/LocalDeck'
$site=Join-Path $root 'LocalDeck-Website'
$manifestPath=Join-Path $root 'electron/release-info.json'
$packagePath=Join-Path $root 'package.json'
$manifestText=[IO.File]::ReadAllText($manifestPath)
$packageText=[IO.File]::ReadAllText($packagePath)
$info=$manifestText|ConvertFrom-Json -AsHashtable
$package=$packageText|ConvertFrom-Json -AsHashtable
$notes=$info.release
$version=$notes.version
if($version -notmatch '^\d+\.\d+\.\d+$' -or $package.version -cne $version){throw 'package.json en release-info.json moeten overeenkomen en een geldige stabiele versie bevatten.'}
$tag="v$version"
$releaseDir=Join-Path $root "downloads/$version"
$names=@("LocalDeck-$version-Windows-Setup-x64.exe","LocalDeck-$version-Windows-x64.zip")
$siteFiles=@('LocalDeck-Website/downloads/releases.json','LocalDeck-Website/downloads/windows.json','LocalDeck-Website/inc/bootstrap.php')
$publicBase="https://localdeck.nl/downloads/releases/$version"
$manualOnly=$info.Contains('manualOnly') -and $info.manualOnly
$blocked=($info.localOnly -isnot [bool] -or $info.localOnly -ne $false -or $notes.channel -cne 'stable' -or
          $manifestText -match '(?i)\blokale test\b|\blocal test\b|geen publieke uitgave|not a public release')
function Invoke-Checked([string]$Exe,[string[]]$Arguments){
 $out=& $Exe @Arguments
 if($LASTEXITCODE -ne 0){throw "$Exe gaf foutcode $LASTEXITCODE. Gestopt zonder een onvolledige release vrij te geven."}
 return $out
}
function Test-Source {
 & (Get-Process -Id $PID).Path -NoLogo -NoProfile -NonInteractive -File (Join-Path $root 'Validate-LocalDeck.ps1')
 if($LASTEXITCODE -ne 0){throw 'De bronvalidatie is mislukt.'}
}
function Read-VerifiedAssets {
 $release=Get-Content -Raw -LiteralPath (Join-Path $releaseDir 'release.json')|ConvertFrom-Json
 $feed=Get-Content -Raw -LiteralPath (Join-Path $releaseDir 'update-feed.json')|ConvertFrom-Json
 $checksums=Get-Content -LiteralPath (Join-Path $releaseDir 'SHA256SUMS.txt')
 if($release.signed -isnot [bool] -or $feed.signed -isnot [bool]){throw 'Onduidelijke ondertekeningsstatus.'}
 if(!$release.signed){
  & (Join-Path $root 'scripts/qa/Test-SignedCandidate.ps1') -Directory $releaseDir -AllowUnsigned | Out-Null
 }
 if($release.version -ne $version -or $feed.version -ne $version -or $release.artifacts.Count -ne 2 -or $release.validation -ne 'passed' -or $release.channel -ne 'stable' -or $feed.channel -ne 'stable' -or $feed.signed -ne $release.signed -or (!$release.signed -and !$AllowUnsigned)){throw 'Controleer de release-identiteit en het ondertekeningsbeleid.'}
 foreach($name in $names){
  $file=Get-Item -LiteralPath (Join-Path $releaseDir $name)
  $meta=@($release.artifacts|Where-Object file -CEQ $name)
  $entry=if($name.EndsWith('.exe')){$feed}else{$feed.portable}
  $sha=(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  if($meta.Count -ne 1 -or $sha -ne $meta[0].sha256 -or $sha -ne $entry.sha256 -or $entry.packageBytes -ne $file.Length -or $entry.downloadUrl -cne "$publicBase/$name" -or $checksums -notcontains "$sha  $name"){throw "Controle van $name is mislukt."}
  [pscustomobject]@{name=$name;file=$file.FullName;bytes=$file.Length;sha=$sha}
 }
}
function Assert-Feed($Feed,$Assets){
 $metadata=Get-Content -LiteralPath (Join-Path $releaseDir 'release.json') -Raw | ConvertFrom-Json
 if($Feed.signed -isnot [bool] -or $Feed.signed -ne $metadata.signed){throw 'Ondertekeningsstatus in websitefeed wijkt af van release.'}
 if($Feed.version -ne $version -or $Feed.channel -ne 'stable' -or $Feed.history[0].version -ne $version -or $Feed.sha256 -ne $Assets[0].sha -or $Feed.portable.sha256 -ne $Assets[1].sha -or $Feed.packageBytes -ne $Assets[0].bytes -or $Feed.portable.packageBytes -ne $Assets[1].bytes){throw 'De websitefeed verwijst niet naar de gecontroleerde EXE en ZIP.'}
}
function Assert-GitHubAssets($Remote,$Assets){
 if($Remote.tag_name -cne $tag -or $Remote.prerelease -or $Remote.assets.Count -ne 2){throw 'Onvolledige GitHub-release.'}
 foreach($asset in $Assets){
  $remoteAsset=@($Remote.assets|Where-Object name -CEQ $asset.name)
  if($remoteAsset.Count -ne 1 -or $remoteAsset[0].state -ne 'uploaded' -or $remoteAsset[0].size -ne $asset.bytes -or $remoteAsset[0].digest -ne ('sha256:'+$asset.sha)){throw "GitHub-hash of grootte klopt niet: $($asset.name)"}
 }
}
function Assert-WebsiteDownloads($Assets){
 $feed=Invoke-RestMethod -Uri 'https://localdeck.nl/downloads/windows.json' -MaximumRedirection 0 -TimeoutSec 30
 Assert-Feed $feed $Assets
 # Verify the static files directly, without incrementing tracked download counts.
 $handler=[Net.Http.HttpClientHandler]::new()
 $handler.AllowAutoRedirect=$false
 $client=[Net.Http.HttpClient]::new($handler)
 try{
  foreach($asset in $Assets){
   $response=$client.GetAsync("$publicBase/$($asset.name)",[Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
   try{
    if([int]$response.StatusCode -ne 200 -or ($null -ne $response.Content.Headers.ContentLength -and $response.Content.Headers.ContentLength -ne $asset.bytes)){throw "Download niet bereikbaar: $($asset.name)"}
    $stream=$response.Content.ReadAsStream()
    try{$hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream))}finally{$stream.Dispose()}
    if($hash -ne $asset.sha){throw "Publieke SHA-256 wijkt af: $($asset.name)"}
   }finally{$response.Dispose()}
  }
 }finally{$client.Dispose()}
}
function Assert-Repository {
 $origin=Invoke-Checked git @('remote','get-url','origin')
 if($origin -notin @("https://github.com/$repo.git","https://github.com/$repo","git@github.com:$repo.git")){throw 'De Git-remote is niet het officiële LocalDeck-project.'}
 if((Invoke-Checked git @('branch','--show-current')) -ne 'main' -or @(Invoke-Checked git @('status','--porcelain')).Count){throw 'Alleen een volledig gecontroleerde, vastgelegde main-branch mag worden vrijgegeven.'}
}
Push-Location -LiteralPath $root
try{
 if($Action -eq 'Plan'){
  $catalog=Get-Content -LiteralPath (Join-Path $site 'downloads/windows.json') -Raw|ConvertFrom-Json
  if($manualOnly){$names+='SHA256SUMS.txt'}
  [pscustomobject]@{version=$version;channel=$notes.channel;localOnly=$blocked;manualOnly=$manualOnly;websiteVersion=$catalog.version;artifactsExist=(Test-Path -LiteralPath $releaseDir);files=$names;mode='Plan';network=$false;changes=$false}
  return
 }
 if($Action -eq 'Validate'){Test-Source;return}
 if($Action -eq 'Bump'){
  if(!$NextVersion -or [version]$NextVersion -le [version]$version -or (Test-Path -LiteralPath (Join-Path $root "downloads/$NextVersion"))){throw 'Kies een nieuw, hoger versienummer dat nog niet bestaat.'}
  if(!$PSCmdlet.ShouldProcess("LocalDeck $version","Lokale testversie voorbereiden: $NextVersion")){return}
  $info.localOnly=$true
  $info.Remove('manualOnly')
  $notes.version=$NextVersion;$notes.title="LocalDeck $NextVersion · Lokale test";$notes.titleEn="LocalDeck $NextVersion · Local test"
  $notes.publishedAt=[DateTimeOffset]::Now.ToString('o')
  $notes.notes='Lokale testversie. Werk de releasenotities bij vóór publicatie.';$notes.notesEn='Local test. Review release notes before publication.'
  $notes.changes=@("Lokale test na versie $version.");$notes.changesEn=@("Local test following version $version.")
  $info.components=@([ordered]@{id='localdeck';name='LocalDeck';currentVersion=$version;targetVersion=$NextVersion;status='updated'})
  $info.updateStrategy='full';$info.runtimeChanged=$false
  $packageRaw=[regex]::new('(?m)^  "version": "[0-9.]+",').Replace($packageText,'  "version": "'+$NextVersion+'",',1)
  if(($packageRaw|ConvertFrom-Json).version -ne $NextVersion){throw 'Versie in package.json kon niet veilig worden gewijzigd.'}
  $newInfo=($info|ConvertTo-Json -Depth 20)+[Environment]::NewLine
  try{
   [IO.File]::WriteAllText($manifestPath,$newInfo)
   [IO.File]::WriteAllText($packagePath,$packageRaw)
  }catch{[IO.File]::WriteAllText($manifestPath,$manifestText);[IO.File]::WriteAllText($packagePath,$packageText);throw}
  Write-Host "Lokale test $NextVersion voorbereid. Vul beide talen, componenten en de runtime-impact in en valideer opnieuw."
  return
 }
 if($blocked){throw 'Lokale test: bouwen en publiceren zijn geblokkeerd. Geef eerst in een afzonderlijk beoordeelde wijziging de definitieve metadata vrij (localOnly: false).'}
 if($manualOnly){throw 'Geen automatische feed voor handmatige downloads. Volg docs/RELEASE-CHECKLIST.md.'}
 if(!$notes.notes -or !$notes.notesEn -or !$notes.changes.Count -or !$notes.changesEn.Count){throw 'Volledige tweetalige releasenotities zijn verplicht.'}
 . (Join-Path $root 'scripts/qa/ReleaseChecks.ps1')
 Assert-ReleaseMode $notes.channel ([bool]$AllowUnsigned) $version
 if($Action -eq 'Finalize' -and ($GitHub -or $Website)){throw 'Finalize is lokaal. Beoordeel eerst de bestanden en Windows-tests en gebruik daarna Publish.'}
 if($Action -in @('Publish','Verify') -and !$GitHub -and !$Website){throw 'Kies een expliciet doel: -GitHub en/of -Website.'}
 if($Action -ne 'Verify'){
  if($Approval -cne "RELEASE $version"){throw 'De expliciete RELEASE-bevestiging voor deze versie ontbreekt.'}
  Assert-Repository
  if($Website){
   if(!$WebsiteAdapter -or !$WebsiteAdapterSha256){throw 'Geef een beoordeelde WebsiteAdapter plus SHA-256 op.'}
   $adapter=Get-Item -LiteralPath $WebsiteAdapter
   $adapterDir=Get-Item -LiteralPath (Join-Path $root '.deployment')
   if($adapter.DirectoryName -ne $adapterDir.FullName -or $adapter.Extension -ne '.ps1' -or $adapter.LinkType -or $adapterDir.LinkType -or (Get-FileHash -LiteralPath $adapter.FullName).Hash -ne $WebsiteAdapterSha256){throw 'De websiteadapter is niet de beoordeelde adapter in .deployment.'}
  }
  if(!$PSCmdlet.ShouldProcess("LocalDeck $version","$Action (GitHub: $GitHub; website: $Website; ongetekend toegestaan: $AllowUnsigned)")){return}
 }
 if($Action -eq 'Finalize'){
  if(Test-Path -LiteralPath $releaseDir){throw 'Deze release bestaat al. Gebruik Publish na beoordeling van de bestaande bestanden.'}
  # The canonical finalizer itself runs Validate-LocalDeck and native Windows tests.
  & (Join-Path $root 'Publish-LocalDeck.ps1') -Finalize -DownloadBaseUrl $publicBase -AllowUnsigned:$AllowUnsigned -Publisher $Publisher
 }
 $assets=@(Read-VerifiedAssets)
 if($Action -ne 'Verify'){
  $release=Get-Content -LiteralPath (Join-Path $releaseDir 'release.json') -Raw|ConvertFrom-Json
  if($release.sourceCommit -notmatch '^[a-f0-9]{40}$'){throw 'Onbekende broncommit van de release.'}
  Invoke-Checked git @('merge-base','--is-ancestor',$release.sourceCommit,'HEAD')|Out-Null
  $changed=@(Invoke-Checked git @('diff','--name-only',$release.sourceCommit,'HEAD')|Where-Object{$_ -notin $siteFiles})
  if($changed.Count){throw 'De bron verschilt van de gevalideerde versie. Publicatie gestopt.'}
  $catalog=Get-Content -LiteralPath (Join-Path $site 'downloads/windows.json') -Raw|ConvertFrom-Json
  if($catalog.version -ne $version){
   & (Join-Path $site 'tools/Import-FinalizedRelease.ps1') -Version $version -AllowUnsigned:$AllowUnsigned
   $catalog=Get-Content -LiteralPath (Join-Path $site 'downloads/windows.json') -Raw|ConvertFrom-Json
   Test-Source
  }
  Assert-Feed $catalog $assets
  if($GitHub){
   $changed=@(Invoke-Checked git @('diff','--name-only'))
   if(@($changed|Where-Object{$_ -notin $siteFiles}).Count){throw 'Onverwachte lokale wijzigingen.'}
   if($changed.Count){throw 'Dien de gegenereerde websitegegevens in via een pull request. Hervat Publish na de beoordeling en samenvoeging.'}
   Assert-Repository
   $head=Invoke-Checked git @('rev-parse','HEAD')
   $existing=@(Invoke-Checked gh @('api',"repos/$repo/releases",'--paginate','--jq',('.[] | select(.tag_name=="'+$tag+'") | .id')))
   if($existing.Count -or @(Invoke-Checked git @('ls-remote','origin',"refs/tags/$tag")).Count){throw 'De tag of release bestaat al. Overschrijven is niet toegestaan.'}
   if((Invoke-Checked git @('ls-remote','origin','refs/heads/main')).Split()[0] -ne $head){throw 'GitHub main komt niet overeen met de gevalideerde commit.'}
   $body=@($notes.notesEn,'')+@($notes.changesEn|ForEach-Object{"- $_"})+@('','Choose the EXE installer or extract the ZIP without installation.','','SHA-256:')
   if(!$release.signed){$body[0]+=' The installer and the app in the ZIP are unsigned. Windows may block them. Compare the full SHA-256 before use. A checksum does not verify the publisher.'}
   $body+=@($assets|ForEach-Object{"    $($_.sha)  $($_.name)"})
   $body+=@('',"[Update history](https://github.com/$repo/blob/main/UPDATES.md)")
   Invoke-Checked gh (@('release','create',$tag,'--repo',$repo,'--draft','--target',$head,'--title',"LocalDeck $version",'--notes',($body -join [Environment]::NewLine))+$assets.file)|Out-Null
   $draftId=@(Invoke-Checked gh @('api',"repos/$repo/releases",'--paginate','--jq',('.[] | select(.tag_name=="'+$tag+'" and .draft) | .id')))
   if($draftId.Count -ne 1){throw 'Geen uniek GitHub-concept. Publicatie onderbroken.'}
   $draft=Invoke-Checked gh @('api',"repos/$repo/releases/$($draftId[0])")|ConvertFrom-Json
   if(!$draft.draft -or $draft.target_commitish -ne $head){throw 'Verkeerde conceptrelease.'}
   Assert-GitHubAssets $draft $assets
   Invoke-Checked gh @('release','edit',$tag,'--repo',$repo,'--draft=false','--latest')|Out-Null
  }
  if($Website){
   if((Get-FileHash -LiteralPath $adapter.FullName).Hash -ne $WebsiteAdapterSha256){throw 'De websiteadapter is gewijzigd.'}
   & $adapter.FullName -Version $version -ReleaseDirectory $releaseDir -WebsiteRoot $site
  }
 }
 if($GitHub){
  $live=Invoke-Checked gh @('api',"repos/$repo/releases/latest")|ConvertFrom-Json
  Assert-GitHubAssets $live $assets
  Write-Host 'GitHub latest en beide SHA-256-digests zijn gecontroleerd.'
 }
 if($Website){Assert-WebsiteDownloads $assets;Write-Host 'Publieke updatefeed en beide downloadhashes zijn gecontroleerd.'}
 Write-Host "LocalDeck $version · $Action gereed."
}finally{Pop-Location}
