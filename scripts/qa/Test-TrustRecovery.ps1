# Test the real file transaction. Process start and readiness are simulated;
# the fixture never launches an executable or touches a user's application.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression.FileSystem
$base=(New-Item -ItemType Directory -Force -Path "$PSScriptRoot/../../.validation").FullName
if((Get-Item -LiteralPath $base -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Geen koppelingen in het testpad.'}
$lab=(New-Item -ItemType Directory -Path "$base/repair-$([guid]::NewGuid().ToString('N'))").FullName
function Test-Transaction([bool]$Repair,[bool]$Healthy) {
 $ticket=[guid]::NewGuid().ToString()
 $fixture=Join-Path $lab $ticket
 $targetVersion=if($Repair){'2.2.0'}else{'2.1.0'}
 $source=Join-Path $fixture "archive/LocalDeck-$targetVersion-Windows-x64"
 $live=Join-Path $fixture 'app'
 $helper=Join-Path $live "runtime/updates/helpers/$ticket"
 foreach($f in $source,$live){
  New-Item -ItemType Directory -Path "$f/resources/installer","$f/websites"|Out-Null
  $table=@{}
  foreach($asset in 'LocalDeck.exe','resources/app.asar','resources/installer/apply-folder-update.ps1','resources/icon.ico'){
   $body=if($f -eq $source){'new'}else{'old'}
   [IO.File]::WriteAllText("$f/$asset",$body)
   $table[$asset]=(Get-FileHash "$f/$asset").Hash.ToLowerInvariant()
  }
  $table|ConvertTo-Json|Set-Content "$f/resources/installer/app-integrity.json" -Encoding utf8NoBOM
  @{mode='folder';runtimeDirectory='runtime';projectsDirectory='websites'}|ConvertTo-Json|Set-Content "$f/localdeck-folder.json"
 }
 New-Item -ItemType Directory -Path $helper|Out-Null
 [IO.File]::WriteAllText("$live/websites/example.txt",'project')
 [IO.File]::WriteAllText("$live/runtime/db.txt",'db')
 if($Repair){
  [IO.File]::Move("$live/resources/icon.ico","$fixture/missing.ico")
  [IO.File]::WriteAllText("$live/resources/app.asar",'damaged')
 }
 Copy-Item "$PSScriptRoot/../apply-folder-update.ps1" "$helper/apply.ps1"
 @{version=$targetVersion;services=@()}|ConvertTo-Json|Set-Content "$helper/intent.json"
 $package=Join-Path $fixture 'target.zip'
 [IO.Compression.ZipFile]::CreateFromDirectory("$fixture/archive",$package)
 $sum=(Get-FileHash $package).Hash
 function Get-Process {param($Name,$Id,$ErrorAction) return}
 function Start-Process {
   param($FilePath,$WorkingDirectory,$WindowStyle,$ArgumentList,[switch]$PassThru)
   if($FilePath -ne (Join-Path $live 'LocalDeck.exe')){throw 'Wrong target'}
   if($PassThru){
    if($Healthy){[IO.File]::WriteAllText("$live/runtime/updates/trials/$ticket/healthy",$targetVersion)}
    return [pscustomobject]@{HasExited=$true}
   }
 }
 $failed=$false
 try{& "$helper/apply.ps1" -Root $live -Package $package -Version $targetVersion -Sha256 $sum -Ticket $ticket -ParentId 1 -Repair:$Repair -Apply}
 catch{if($Healthy -or $_.Exception.Message -notmatch 'Startcontrole mislukt'){throw};$failed=$true}
 if($failed -eq $Healthy){throw 'Unexpected result'}
 if([IO.File]::ReadAllText("$live/websites/example.txt") -ne 'project' -or [IO.File]::ReadAllText("$live/runtime/db.txt") -ne 'db'){throw 'User data changed'}
 $wanted=if($Healthy){'new'}else{'old'}
 foreach($name in 'LocalDeck.exe','resources/app.asar','resources/installer/apply-folder-update.ps1','resources/icon.ico'){
  if([IO.File]::ReadAllText("$live/$name") -ne $wanted){throw "Wrong bytes in $name"}
 }
 Write-Host "OK repair=$Repair simulatedHealthy=$Healthy data preserved"
}
Test-Transaction $true $true
Test-Transaction $false $true
Test-Transaction $false $false
