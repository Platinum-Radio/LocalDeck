#Requires -Version 7.5
# Read-only manual release check. Does not grant approval, create feeds or upload files.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Directory)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../..").Path
$dir=Get-Item -LiteralPath $Directory -Force
if (!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Expected a plain release directory.'}
$record=Get-Content -LiteralPath "$root/docs/manual-220.json" -Raw -Encoding utf8
$bytes=[Text.Encoding]::UTF8.GetBytes($record.Replace("`r`n","`n"))
if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)) -ne 'f40918644b2369051cfed840e9544044548d814f52c1e3211b8cc499cf4155bf') {
    throw 'The manual release record differs from the reviewed pair.'
}
$release=$record | ConvertFrom-Json
$assets=@($release.artifacts.'setup-x64',$release.artifacts.'zip-x64')
$expected=@($assets.file)+@('SHA256SUMS.txt')
$items=@(Get-ChildItem -LiteralPath $dir.FullName -Force)
foreach ($item in $items) {
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        ($item.Name -cnotin $expected -and $item.Name -cne 'candidate-build.json')) {throw 'Unexpected entry in release directory.'}
}
foreach ($name in $expected) {
    if ($name -cnotin $items.Name) {throw "Missing file: $name"}
}
if ('candidate-build.json' -cin $items.Name) {
    $meta=Get-Content -LiteralPath (Join-Path $dir.FullName 'candidate-build.json') -Raw | ConvertFrom-Json
    if ($meta.clean -isnot [bool] -or !$meta.clean -or $meta.commit -cne $release.sourceCommit -or
        $meta.version -cne $release.version -or $meta.exe -ne $assets[0].sha256 -or $meta.zip -ne $assets[1].sha256) {
        throw 'Candidate metadata mismatch.'
    }
}
$sums=@(Get-Content -LiteralPath (Join-Path $dir.FullName 'SHA256SUMS.txt') -Encoding ascii)
if ($sums.Count -ne 2) {throw 'Expected exactly two checksum lines.'}
$verified=@(& "$PSScriptRoot/Test-SignedCandidate.ps1" -Directory $dir.FullName -TrustCandidate)
if ($verified.Count -ne 2) {throw 'Expected the EXE and ZIP.'}
foreach ($i in 0,1) {
    $asset=$assets[$i]
    $file=Get-Item -LiteralPath $verified[$i].Path
    if ($file.Name -cne $asset.file -or $file.Length -ne $asset.bytes -or
        $verified[$i].Hash -ne $asset.sha256 -or $sums[$i] -cne ($asset.sha256+'  '+$asset.file)) {
        throw "Unexpected manual artifact: $($asset.file)"
    }
}
Write-Host 'Manual 2.2.0 pair matches. Not an automatic update or publication approval.'
