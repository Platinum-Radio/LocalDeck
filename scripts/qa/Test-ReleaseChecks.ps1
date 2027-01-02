Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'ReleaseChecks.ps1')
function Expect-Rejection([scriptblock]$Test,[string]$Reason){
  try{& $Test}catch{
    if($_.Exception.Message -like "$Reason*"){return}
    throw
  }
  throw "Negatieve test mislukt: $Reason"
}
Assert-TrustCandidateVersion '2.1.0'
Expect-Rejection { Assert-TrustCandidateVersion '2.0.1' } 'Trust vereist'
Expect-Rejection { Assert-ReleaseMode 'stable' $true '2.1.0' } 'Een stabiele release'
Assert-ReleaseMode 'stable' $false
Assert-ReleaseMode 'beta' $true
Assert-ReleaseMode 'stable' $true '2.0.1'
Assert-ReleaseMode 'stable' $false '2.0.2'
$manualInfo=[pscustomobject]@{localOnly=$false;manualOnly=$true;release=@{version='2.4.0';channel='stable';notes='NL';notesEn='EN';changes=@('NL');changesEn=@('EN')}}
Assert-Manual240Source '2.4.0' $manualInfo
Expect-Rejection {Assert-FeedAllowed $manualInfo} 'Uitsluitend handmatige downloads'
$manualInfo.manualOnly=$false
Assert-FeedAllowed $manualInfo
Expect-Rejection {Assert-Manual240Source '2.4.0' $manualInfo} 'Handmatige downloads'
$manualInfo.manualOnly=$true
Expect-Rejection {Assert-ReleaseMode 'stable' $true '2.4.0'} 'Een stabiele release'
foreach($invalid in '2.2.1','2.4.0-test','2.4.0.0','2.4.0 ','2.4.1'){
  Expect-Rejection {Assert-Manual240Source $invalid $manualInfo} 'Handmatige downloads'
}
$manualInfo.localOnly=$true
Expect-Rejection {Assert-Manual240Source '2.4.0' $manualInfo} 'Handmatige downloads'
$manualInfo.localOnly=$false
$manualInfo.release.channel='preview'
Expect-Rejection {Assert-Manual240Source '2.4.0' $manualInfo} 'Handmatige downloads'
Expect-Rejection {Assert-ManualSource '2.5.0' $manualInfo -Manual250} 'Handmatige downloads'
$manualInfo.release.version='2.5.0'
Expect-Rejection {Assert-ManualSource '2.5.0' $manualInfo -Manual250} 'Handmatige downloads'
$manualInfo.release.channel='stable'
Assert-ManualSource '2.5.0' $manualInfo -Manual250
Expect-Rejection {Assert-ManualSource '2.5.0' $manualInfo} 'Kies precies'
Expect-Rejection {Assert-ManualSource '2.5.0' $manualInfo -Manual240 -Manual250} 'Kies precies'
Expect-Rejection {Assert-Manual240Source '2.5.0' $manualInfo} 'Handmatige downloads'
Expect-Rejection {Assert-FeedAllowed $manualInfo} 'Uitsluitend handmatige downloads'
Expect-Rejection {Assert-ReleaseMode 'stable' $true '2.5.0'} 'Een stabiele release'
foreach($invalid in '2.4.0','2.5.0-test','2.5.0.0','2.5.0 ','2.5.1'){
  $manualInfo.release.version=$invalid
  Expect-Rejection {Assert-ManualSource $invalid $manualInfo -Manual250} 'Handmatige downloads'
  Expect-Rejection {Assert-ManualSource '2.5.0' $manualInfo -Manual250} 'Handmatige downloads'
}
$manualInfo.release.version='2.5.0'
$manualInfo.release.changesEn=@()
Expect-Rejection {Assert-ManualSource '2.5.0' $manualInfo -Manual250} 'Handmatige downloads'
$manualInfo.release.changesEn=@('EN')
$manualInfo.localOnly=$true
Expect-Rejection {Assert-ManualSource '2.5.0' $manualInfo -Manual250} 'Handmatige downloads'
$manualInfo.localOnly=$false
$manualInfo.manualOnly=$false
Expect-Rejection {Assert-ManualSource '2.5.0' $manualInfo -Manual250} 'Handmatige downloads'
foreach($invalid in '2.0.0','2.0.2','2.0.1-test','2.0.1.0','2.0.1 ','2.0.1+other'){
  Expect-Rejection {Assert-ReleaseMode 'stable' $true $invalid} 'Een stabiele release'
}
Expect-Rejection {Assert-ReleaseMode 'other' $true '2.0.1'} 'Een stabiele release'
Expect-Rejection {Assert-ReleaseMode 'stable' $true} 'Een stabiele release'
# Synthetic policy cases only. The real verifier is never replaced outside this child scope.
& {
  $sample=[pscustomobject]@{
    Status='Valid'
    SignatureType='Authenticode'
    SignerCertificate=[pscustomobject]@{Subject='CN=Example, O=Example'}
    TimeStamperCertificate=[pscustomobject]@{Subject='CN=Example TSA'}
  }
  function Get-AuthenticodeSignature([string]$LiteralPath){return $sample}
  $subject=$sample.SignerCertificate.Subject
  Assert-ReleaseSignature 'fixture' $subject
  Expect-Rejection {Assert-UnsignedProduct 'fixture'} 'Verwacht een ongetekend bestand'
  Expect-Rejection {Assert-ReleaseSignature 'fixture' ''} 'De exacte uitgever'
  foreach($bad in 'CN=Example','*','CN=Example*','CN=Other'){
    Expect-Rejection {Assert-ReleaseSignature 'fixture' $bad} 'De volledige uitgeversnaam'
  }
  $sample.TimeStamperCertificate=$null
  Expect-Rejection {Assert-ReleaseSignature 'fixture' $subject} 'Authenticode-tijdstempel'
  $sample.SignatureType='Catalog'
  Expect-Rejection {Assert-ReleaseSignature 'fixture' $subject} 'Geen geldige ingebedde'
  $sample.Status='NotSigned'
  $sample.SignatureType='None'
  Expect-Rejection {Assert-ReleaseSignature 'fixture' $subject} 'Geen geldige ingebedde'
  Expect-Rejection {Assert-UnsignedProduct 'fixture'} 'Verwacht een ongetekend bestand'
  $sample.SignerCertificate=$null
  Assert-UnsignedProduct 'fixture'
  foreach($failure in 'HashMismatch','NotTrusted','UnknownError'){
    $sample.Status=$failure
    Expect-Rejection {Assert-UnsignedProduct 'fixture'} 'Verwacht een ongetekend bestand'
  }
}
Write-Host 'Releasebeleid: OK (gesimuleerde handtekeningen; geen certificaat of vrijgave).'

# Small in-memory fixtures; no executable code, credentials or real distribution files.
Add-Type -AssemblyName System.IO.Compression
. (Join-Path $PSScriptRoot 'ReleaseArchive.ps1')
function Test-ArchiveCase([string]$case){
  $bytes=[Text.Encoding]::UTF8.GetBytes('only test data')
  $sha=[Security.Cryptography.SHA256]::Create()
  try{$hash=[BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-','')}finally{$sha.Dispose()}
  $memory=[IO.MemoryStream]::new()
  $zip=[IO.Compression.ZipArchive]::new($memory,'Create',$true)
  function Add-TestFile([string]$name,[byte[]]$data){
    $stream=$zip.CreateEntry("qa/$name").Open()
    try{$stream.Write($data,0,$data.Length)}finally{$stream.Dispose()}
  }
  function Add-TestJson([string]$name,$data){
    Add-TestFile $name ([Text.Encoding]::UTF8.GetBytes(($data|ConvertTo-Json -Compress -Depth 6)))
  }
  $packages=@()
  try{
    [void]$zip.CreateEntry('qa/websites/')
    Add-TestJson 'localdeck-folder.json' @{schemaVersion=1;mode='folder';runtimeDirectory='runtime';projectsDirectory='websites'}
    $integrity=@{}
    foreach($part in 'LocalDeck.exe','resources/app.asar','resources/installer/apply-folder-update.ps1'){
      Add-TestFile $part $bytes
      $integrity[$part]=$hash
    }
    if($case -eq 'stale'){$integrity['LocalDeck.exe']='0'*64}
    Add-TestJson 'resources/installer/app-integrity.json' $integrity
    foreach($id in 1..14){
      $packages+=@{id="$id";name="$id.bin";version='1';sha256=$hash;bytes=$bytes.Length}
      $payload=$bytes.Clone()
      if($case -eq 'changed' -and $id -eq 1){$payload[0]=0}
      Add-TestFile "resources/installer/packages/$id.bin" $payload
    }
    Add-TestJson 'resources/installer/packages/offline-runtime.json' @{packages=$packages}
    if($case -eq 'duplicate'){Add-TestFile 'localdeck.EXE' $bytes}
    if($case -eq 'private'){Add-TestFile 'websites/project/index.php' $bytes}
    if($case -eq 'path'){Add-TestFile '../stray' $bytes}
  }finally{$zip.Dispose()}
  $memory.Position=0
  $read=[IO.Compression.ZipArchive]::new($memory,'Read')
  try{
    $checked=Assert-ReleaseArchive $read 'qa' @{packages=$packages}
    if($checked.FullName -ne 'qa/LocalDeck.exe'){throw 'Onjuist bestand teruggegeven.'}
  }finally{$read.Dispose();$memory.Dispose()}
}
Test-ArchiveCase 'valid'
Expect-Rejection {Test-ArchiveCase 'duplicate'} 'Dubbele vermelding'
Expect-Rejection {Test-ArchiveCase 'private'} 'Lokale gegevens'
Expect-Rejection {Test-ArchiveCase 'path'} 'Ongeldige ZIP'
Expect-Rejection {Test-ArchiveCase 'changed'} 'SHA-256 wijkt af'
Expect-Rejection {Test-ArchiveCase 'stale'} 'SHA-256 wijkt af'
Write-Host 'ZIP-controle: OK (synthetische testgegevens).'
