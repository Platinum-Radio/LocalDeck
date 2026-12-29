#Requires -Version 7.5
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Build)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root=(Resolve-Path "$PSScriptRoot/../..").Path
if($Build -cnotmatch '^2\.2\.0-\d{8}-\d{6}\z'){throw 'Invalid test path'}
$work="$root/.release-work/$Build"
$lab=(New-Item -ItemType Directory -Path "$root/.validation/pair-$([guid]::NewGuid().ToString('N').Substring(0,8))").FullName
$a="$root/downloads/2.1.0/LocalDeck-2.1.0-Windows-x64.zip"
$b="$work/candidate/LocalDeck-2.2.0-Windows-x64.zip"
$old='51f90022a43b2b2acd85f1cc6cda60c92a89dbd11e8146dc162a2d15f13b8af8'
$new=(Get-Content "$work/candidate/candidate-build.json" -Raw|ConvertFrom-Json).zip
if((Get-FileHash $a).Hash -ne $old -or (Get-FileHash $b).Hash -ne $new){throw 'Unexpected archive.'}
foreach($pair in @(@('2.1.0',$a,'2.2.0',$b,$new),@('2.2.0',$b,'2.1.0',$a,$old))){
 $from,$inputFile,$to,$target,$sum=$pair
 $dir=Join-Path $lab "LocalDeck-$from-Windows-x64"
 [IO.Compression.ZipFile]::ExtractToDirectory($inputFile,$lab)
 $ticket=[guid]::NewGuid().ToString()
 $script=Join-Path $dir 'resources/installer/apply-folder-update.ps1'
 # Parse and check the package only. No -Apply, no service installation, no app start.
 & $script -Root $dir -Package $target -Version $to -Sha256 $sum -Ticket $ticket
 $plan=@(Get-Content "$dir/runtime/updates/checks/$ticket/plan.json" -Raw|ConvertFrom-Json)
 if(!($plan.rel -contains 'resources/app.asar') -or @($plan.rel|Where-Object {$_ -match '^(runtime|data|websites)/'}).Count){throw 'Invalid migration plan'}
 Write-Host "OK $from -> $to : $($plan.rel -join ', ')"
}
Write-Host "Test plans: $lab"
