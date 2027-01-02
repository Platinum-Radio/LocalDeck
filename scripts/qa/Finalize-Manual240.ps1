#Requires -Version 7.5
# Invoked by Publish-LocalDeck.ps1 -Manual240 or -Manual250 -Finalize. Local promotion only.
[CmdletBinding()]
param(
  [switch]$Manual250,
  [Parameter(Mandatory)][string]$Directory,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}\z')][string]$SourceCommit,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}\z')][string]$ApprovedChecksumsSha256,
  [Parameter(Mandatory)][string]$Approval
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
. "$PSScriptRoot/ReleaseChecks.ps1"
$version=Get-ManualVersion -Manual250:$Manual250
if(![string]::Equals($Approval,"RELEASE $version",[StringComparison]::Ordinal)){
  throw "Expliciete toestemming voor de handmatige uitgave $version ontbreekt."
}
$root=(Resolve-Path "$PSScriptRoot/../..").Path
$downloads=Join-Path $root 'downloads'
$work=Join-Path $root '.release-work'
$destination=Join-Path $downloads $version
if(Test-Path -LiteralPath $destination){throw "Bestaande downloads van $version worden niet overschreven."}
$verify=Join-Path $PSScriptRoot 'Test-Manual240.ps1'
$assets=@(& $verify -Manual250:$Manual250 -Directory $Directory -SourceCommit $SourceCommit)
# The checked checksum file is a canonical, ordered list of both exact names and hashes.
if($assets.Count -ne 3 -or $assets[2].sha256 -ne $ApprovedChecksumsSha256){
  throw 'Deze bestanden wijken af van de beoordeelde SHA256SUMS.txt.'
}
foreach($parent in $work,$downloads){
  if(!(Test-Path -LiteralPath $parent)){New-Item -ItemType Directory -Path $parent | Out-Null}
  $item=Get-Item -LiteralPath $parent -Force
  if(!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){
    throw 'Gebruik gewone lokale werk- en downloadmappen.'
  }
}
$stage=Join-Path $work ('manual'+$version.Replace('.','')+'-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
foreach($asset in $assets){
  Copy-Item -LiteralPath (Join-Path $Directory $asset.name) -Destination (Join-Path $stage $asset.name)
}
$checked=@(& $verify -Manual250:$Manual250 -Directory $stage -SourceCommit $SourceCommit -FinalCopy -ApprovedChecksumsSha256 $ApprovedChecksumsSha256)
if($checked.Count -ne 3){throw 'Definitieve kopie is onvolledig.'}
[IO.Directory]::Move($stage,$destination)
Write-Host "Lokale handmatige downloads gereed in $destination. Niets online gepubliceerd."
$checked
