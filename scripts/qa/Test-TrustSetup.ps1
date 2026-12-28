#Requires -Version 7.5
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Build)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root=(Resolve-Path "$PSScriptRoot/../..").Path
if($Build -cnotmatch '^2\.2\.0-\d{8}-\d{6}\z'){throw 'Invalid test path'}
$work="$root/.release-work/$Build"
$program="$work/candidate/LocalDeck-2.2.0-Windows-Setup-x64.exe"
$meta=Get-Content "$work/candidate/candidate-build.json" -Raw|ConvertFrom-Json
if((Get-FileHash $program).Hash -ne $meta.exe){throw 'Installer changed.'}
$tool=Get-ChildItem "$root/.build-cache/electron-builder/7zip@1.0.0" -Recurse -Filter '7za.exe'|Select-Object -First 1
$dir=(New-Item -ItemType Directory -Path "$root/.validation/setup-$([guid]::NewGuid().ToString('N').Substring(0,8))").FullName
# Read the embedded 7z only; its NSIS container has an expected non-archive trailer.
& $tool.FullName x "-o$dir" $program | Select-Object -Last 10
if($LASTEXITCODE -ne 0){throw "Installer archive read failed: $LASTEXITCODE"}
$name='resources/installer/app-integrity.json'
$indexPath="$work/stage/win-unpacked/$name"
$items=Get-Content $indexPath -Raw|ConvertFrom-Json -AsHashtable
$items[$name]=(Get-FileHash $indexPath).Hash
if(@(Get-ChildItem -LiteralPath $dir -File -Recurse -Force).Count -ne $items.Count){throw 'Unexpected payload size.'}
foreach($entry in $items.GetEnumerator()){
 if((Get-FileHash -LiteralPath "$dir/$($entry.Key)").Hash -ne $entry.Value){throw "Unexpected file: $($entry.Key)"}
}
Write-Host "Installer payload: $($items.Count) SHA-256 checks OK. No installation. $dir"
