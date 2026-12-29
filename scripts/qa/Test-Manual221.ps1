#Requires -Version 7.5
# Read-only check of the private staged copy. No signing, approval, feeds or publication.
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$Directory,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$SourceCommit
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../..").Path
$dir=Get-Item -LiteralPath $Directory -Force
if (!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Expected a plain staging directory.'}
$names=@('LocalDeck-2.2.1-Windows-Setup-x64.exe','LocalDeck-2.2.1-Windows-x64.zip','SHA256SUMS.txt','candidate-build.json')
$items=@(Get-ChildItem -LiteralPath $dir.FullName -Force)
if ($items.Count -ne 4 -or (Compare-Object $names $items.Name -CaseSensitive)) {throw 'Unexpected staged files.'}
foreach ($item in $items) {
 if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Not a plain file.'}
}
$meta=Get-Content -LiteralPath (Join-Path $dir.FullName $names[3]) -Raw | ConvertFrom-Json
$head=git -C $root rev-parse --verify HEAD
if ($LASTEXITCODE -ne 0 -or $head -cne $SourceCommit -or $meta.commit -cne $SourceCommit -or
    $meta.version -cne '2.2.1' -or $meta.clean -isnot [bool] -or !$meta.clean) {throw 'Source mismatch.'}
$changes=git -C $root status --porcelain --untracked-files=normal
if ($LASTEXITCODE -ne 0 -or $changes) {throw 'Use a clean source checkout.'}
$files=@(& "$PSScriptRoot/Test-SignedCandidate.ps1" -Directory $dir.FullName -TrustCandidate)
if ($files.Count -ne 2 -or $files[0].Hash -ne $meta.exe -or $files[1].Hash -ne $meta.zip){throw 'Candidate hash mismatch.'}
$lines=foreach($i in 0,1){
 if((Split-Path -Leaf $files[$i].Path) -cne $names[$i]){throw 'Wrong build.'}
 $files[$i].Hash.ToLowerInvariant()+'  '+$names[$i]
}
$expected=[Text.Encoding]::ASCII.GetBytes(($lines -join "`r`n")+"`r`n")
$sums=Get-FileHash -LiteralPath (Join-Path $dir.FullName $names[2])
if ($sums.Hash -cne [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($expected))) {throw 'Checksum file mismatch.'}
foreach($entry in @($files)+@($sums)){
 $file=Get-Item -LiteralPath $entry.Path
 [pscustomobject]@{name=$file.Name;size=$file.Length;sha256=$entry.Hash.ToLowerInvariant()}
}
