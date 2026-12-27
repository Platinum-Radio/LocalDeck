[CmdletBinding()]
param()

# Run after Validate-LocalDeck.ps1. No personal installations or production data as donors.
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$node=Join-Path $root 'tools\node\node.exe'
if(!(Test-Path -LiteralPath $node)){$node=(Get-Command node.exe).Source}
if(![Environment]::Is64BitOperatingSystem -or $env:OS -ne 'Windows_NT'){throw 'Windows x64 vereist.'}
if(!(Test-Path (Join-Path $root 'dist-electron\runtime.js'))){throw 'Draai eerst Validate-LocalDeck.ps1.'}
$vc=Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64' -ErrorAction SilentlyContinue
if(!$vc -or $vc.Installed -ne 1 -or $vc.Major -lt 14){throw 'Visual C++ x64 vereist. Deze test installeert geen systeemonderdelen.'}
$ports=21025,23306,23316,24317,24318,25320,25321,26379,28025,28080,28081,28101,28102,29000,29100,29120,43379
$used=[Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object Port -In $ports
if($used){throw "Bezette testpoorten: $($used.Port -join ', '). Er worden geen services gestopt."}

function New-Workspace([string]$Parent,[string]$Name){
  $dir=Join-Path $root $Parent
  if(!(Test-Path -LiteralPath $dir)){New-Item -ItemType Directory -Path $dir | Out-Null}
  if((Get-Item -Force -LiteralPath $dir).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Geen koppelingen in testpaden.'}
  (New-Item -ItemType Directory -Path (Join-Path $dir $Name)).FullName
}

$nonce=[guid]::NewGuid().ToString('N').Substring(0,8)
$name="qa201-$nonce"
$fixture="test130-$nonce"
$qa=New-Workspace '.validation' $name
$lab=New-Workspace '.release-work' $name
$test=New-Workspace '.run-work' $fixture
$vars=@{
 CAROOT=Join-Path $qa 'private-ca'
 LOCALDECK_NATIVE_RUNTIME=Join-Path $qa 'native'
 LOCALDECK_HEALTH_RUNTIME=Join-Path $qa 'health'
 LOCALDECK_LAB_MYSQL_FIXTURE=Join-Path $lab 'native-runtime'
 LOCALDECK_CAPSULE_MYSQL_FIXTURE=$fixture
 LOCALDECK_TRASH_SQL_TEST=$fixture
 LOCALDECK_STUDIO_TEST_RUNTIME=Join-Path $test 'runtime'
}
$previous=@{}
Push-Location $root
try {
  foreach($key in $vars.Keys){
    $previous[$key]=[Environment]::GetEnvironmentVariable($key,'Process')
    [Environment]::SetEnvironmentVariable($key,$vars[$key],'Process')
  }
  foreach($destination in $env:LOCALDECK_NATIVE_RUNTIME,$env:LOCALDECK_HEALTH_RUNTIME){
    & .\scripts\install-runtime.ps1 -InstallDir $destination -PackageDir (Join-Path $root 'runtime-packages') -SkipCertificateTrust
    if($LASTEXITCODE -ne 0){throw 'Offline runtime mislukt.'}
  }
  foreach($destination in $env:LOCALDECK_STUDIO_TEST_RUNTIME,$env:LOCALDECK_LAB_MYSQL_FIXTURE){
    New-Item -ItemType Directory -Path $destination | Out-Null
    foreach($file in 'mysql','mysql-data','automation','secrets.json'){
      Copy-Item -LiteralPath (Join-Path $env:LOCALDECK_NATIVE_RUNTIME $file) -Destination $destination -Recurse
    }
  }
  Copy-Item -LiteralPath (Join-Path $env:LOCALDECK_NATIVE_RUNTIME 'php') -Destination $env:LOCALDECK_STUDIO_TEST_RUNTIME -Recurse
  $report=Join-Path $qa 'results.json'
  & $node node_modules/vitest/vitest.mjs run --no-file-parallelism --reporter=default --reporter=json "--outputFile.json=$report"
  if($LASTEXITCODE -ne 0){throw 'De Windows-tests zijn mislukt.'}
  $stats=Get-Content -LiteralPath $report -Raw -Encoding UTF8 | ConvertFrom-Json
  if(!$stats.success -or $stats.numPassedTests -lt 1 -or $stats.numPassedTests -ne $stats.numTotalTests){throw 'Niet alle tests zijn uitgevoerd.'}
  & $node scripts/qa/test-parallel-php.cjs $name
  if($LASTEXITCODE -ne 0){throw 'De dubbele phpMyAdmin-test is mislukt.'}
  Write-Host "OK: $($stats.numPassedTests) tests en twee gelijktijdige installaties. Rapport: $report"
} finally {
  foreach($key in $previous.Keys){[Environment]::SetEnvironmentVariable($key,$previous[$key],'Process')}
  Pop-Location
  Write-Host "Lokale testmappen (niet delen): $qa | $lab | $test"
}
