#Requires -Version 7.5
# Verify a private build or an approved three-file copy. Never sign, install or publish.
[CmdletBinding(DefaultParameterSetName='Reviewed')]
param(
  [switch]$Manual250,
  [Parameter(Mandatory)][string]$Directory,
  [Parameter(Mandatory,ParameterSetName='Test')][switch]$InternalTest,
  [Parameter(Mandatory,ParameterSetName='Reviewed')]
  [Parameter(Mandatory,ParameterSetName='Copy')]
  [ValidatePattern('^[a-f0-9]{40}\z')][string]$SourceCommit,
  [Parameter(Mandatory,ParameterSetName='Copy')][switch]$FinalCopy,
  [Parameter(Mandatory,ParameterSetName='Copy')]
  [ValidatePattern('^[a-f0-9]{64}\z')][string]$ApprovedChecksumsSha256
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../..").Path
. "$PSScriptRoot/ReleaseChecks.ps1"
$dir=Get-Item -LiteralPath $Directory -Force
if(!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){
  throw 'Gebruik een gewone map voor de controle.'
}
$version=Get-ManualVersion -Manual250:$Manual250
$names=@("LocalDeck-$version-Windows-Setup-x64.exe","LocalDeck-$version-Windows-x64.zip",'SHA256SUMS.txt')
if(!$FinalCopy){$names+='manual-build.json'}
$items=@(Get-ChildItem -LiteralPath $dir.FullName -Force)
if($items.Count -ne $names.Count -or (Compare-Object $names $items.Name -CaseSensitive)){
  throw 'Onverwachte bestanden in de map voor handmatige downloads.'
}
foreach($item in $items){
  if($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){
    throw 'Geen mappen of koppelingen in de handmatige uitgave.'
  }
}
if(!$InternalTest){Assert-ManualCommit $root $SourceCommit}
else{Write-Warning 'Interne controle zonder bronvrijgave. Niet publiceren.'}
if(!$FinalCopy){
  $meta=Get-Content -LiteralPath (Join-Path $dir.FullName $names[3]) -Raw | ConvertFrom-Json
  if($meta.version -cne $version -or $meta.clean -isnot [bool] -or
     (!$InternalTest -and (!$meta.clean -or $meta.commit -cne $SourceCommit))){
    throw "Deze bouw hoort niet bij de schone, beoordeelde bron van $version."
  }
}
$files=@(& "$PSScriptRoot/Test-SignedCandidate.ps1" -Directory $dir.FullName -Manual240:(!$Manual250) -Manual250:$Manual250)
if($files.Count -ne 2 -or (!$FinalCopy -and ($files[0].Hash -ne $meta.exe -or $files[1].Hash -ne $meta.zip))){
  throw 'SHA-256 van de kandidaat wijkt af van het bouwrapport.'
}
$lines=foreach($i in 0,1){
  if((Split-Path -Leaf $files[$i].Path) -cne $names[$i]){throw 'Onjuiste bestandsnaam.'}
  $files[$i].Hash.ToLowerInvariant()+'  '+$names[$i]
}
$crlf=[Environment]::NewLine
$expected=[Text.Encoding]::ASCII.GetBytes(($lines -join $crlf)+$crlf)
$sums=Get-FileHash -LiteralPath (Join-Path $dir.FullName $names[2]) -Algorithm SHA256
if($sums.Hash -cne [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($expected)) -or
   ($FinalCopy -and $sums.Hash -ne $ApprovedChecksumsSha256)){
  throw 'SHA256SUMS.txt wijkt af van de bestanden of de goedkeuring.'
}
if(!$InternalTest){Assert-ManualCommit $root $SourceCommit}
foreach($entry in @($files)+@($sums)){
  $file=Get-Item -LiteralPath $entry.Path
  [pscustomobject]@{name=$file.Name;size=$file.Length;sha256=$entry.Hash.ToLowerInvariant()}
}
