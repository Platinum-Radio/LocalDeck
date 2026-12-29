[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$Root,
 [Parameter(Mandatory)][string]$Package,
 [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$Sha256,
 [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$')][string]$Version,
 [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$')][string]$Ticket,
 [int]$ParentId=0,[switch]$Apply,[switch]$Delta,[switch]$Repair
)
$ErrorActionPreference='Stop'
if($Repair -and $Delta){throw 'Herstel vereist het volledige pakket.'}
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$Root=(Resolve-Path -LiteralPath $Root).Path.TrimEnd('\')
if($Root.Length -le 3){throw 'Niet de verwachte LocalDeck-map.'}
function Check-Path([string]$File){
 $name=[IO.Path]::GetFullPath($File)
 if(!$name.StartsWith($Root+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Pad buiten de app.'}
 while($name.Length -ge $Root.Length){
  if((Test-Path -LiteralPath $name) -and ((Get-Item -Force -LiteralPath $name).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Koppelingen zijn niet toegestaan.'}
  if($name -eq $Root){break}
  $name=[IO.Path]::GetDirectoryName($name)
 }
}
function Hash([string]$file){(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash}
function Test-AppActive{
 return [bool]@(Get-Process -Name LocalDeck -ErrorAction SilentlyContinue|Where-Object Path -eq $exe).Count
}
function Test-Healthy{
 Check-Path $ack
 if(!(Test-Path -LiteralPath $ack -PathType Leaf)){return $false}
 try{return ([IO.File]::ReadAllText($ack)).Trim() -ceq $Version}catch{return $false}
}
function Save-Failure([string]$Message){
 # A logging error (e.g. low disk space) must not prevent a rollback.
 try{
  Check-Path $failure
  [IO.File]::WriteAllText($failure,$Message)
 }catch{Write-Warning 'Foutrapport kon niet worden opgeslagen.'}
}
function Assert-Integrity([string]$File,[hashtable]$Replacements){
 Check-Path $File
 if((Get-Item -LiteralPath $File).Length -gt 2MB){throw 'Integriteitsbestand te groot.'}
 $table=[IO.File]::ReadAllText($File) | ConvertFrom-Json
 foreach($relative in @('LocalDeck.exe','resources/app.asar','resources/installer/apply-folder-update.ps1')){
  $prop=$table.PSObject.Properties[$relative]
  $target=if($Replacements.ContainsKey($relative)){$Replacements[$relative]}else{Join-Path $Root $relative}
  Check-Path $target
  if(!$prop -or $prop.Value -notmatch '^[a-f0-9]{64}$' -or (Hash $target) -ne $prop.Value){throw "Integriteitscontrole mislukt: $relative"}
 }
}
$markerFile=Join-Path $Root 'localdeck-folder.json'
Check-Path $markerFile
$marker=[IO.File]::ReadAllText($markerFile)|ConvertFrom-Json
if($marker.mode -ne 'folder' -or $marker.runtimeDirectory -ne 'runtime' -or $marker.projectsDirectory -ne 'websites'){throw 'Onverwachte indeling van de LocalDeck-map.'}
$area=if($Apply){'trials'}else{'checks'}
$run=Join-Path $Root ("runtime\updates\$area\"+$Ticket)
Check-Path $run
if(Test-Path -LiteralPath $run){throw 'Deze controle is al uitgevoerd.'}
$old=Join-Path $run 'previous'
$new=Join-Path $run 'next'
$exe=Join-Path $Root 'LocalDeck.exe'
$ack=Join-Path $run 'healthy'
$failure=Join-Path $run 'failure.txt'
$integrityRel='resources/installer/app-integrity.json'
$integrity=Join-Path $Root $integrityRel
$done=@()
$changed=@()
$prepared=@{}
$mayRestart=$false
$next=$null
$handle=$null
$archive=$null
$lock=$null
try{
 if($Apply){
  if($ParentId -le 0 -or (Test-Path -LiteralPath (Join-Path $Root 'localdeck-test.json'))){throw 'Geen geautoriseerde update van deze installatie.'}
  $intentPath=Join-Path $Root "runtime\updates\helpers\$Ticket\intent.json"
  Check-Path $intentPath
  $intent=[IO.File]::ReadAllText($intentPath)|ConvertFrom-Json
  if($intent.version -cne $Version -or [IO.Path]::GetFullPath($PSScriptRoot) -ne [IO.Path]::GetDirectoryName($intentPath)){throw 'Ongeldige herstartopdracht.'}
  Check-Path $exe
  $lockPath=Join-Path $Root 'runtime\updates\apply.lock'
  Check-Path $lockPath
  $lock=[IO.File]::Open($lockPath,'OpenOrCreate','ReadWrite','None')
  $parent=Get-Process -Id $ParentId -ErrorAction SilentlyContinue
  if($parent -and ($parent.Path -ne $exe -or !$parent.WaitForExit(60000))){throw 'LocalDeck is nog actief.'}
  $mayRestart=$true
 }
 [void][IO.Directory]::CreateDirectory($new)
 if(!$Repair -and ($Apply -or $Delta)){Assert-Integrity $integrity @{}}
 $handle=[IO.File]::Open($Package,'Open','Read','Read')
 try{
  if((Get-FileHash -InputStream $handle -Algorithm SHA256).Hash -ne $Sha256){throw 'ZIP-controlesom klopt niet.'}
  $handle.Position=0
  $archive=[IO.Compression.ZipArchive]::new($handle,[IO.Compression.ZipArchiveMode]::Read)
  if($archive.Entries.Count -gt 2000){throw 'Te veel ZIP-items.'}
  $seen=@{}
  $bytes=[long]0
  $prefix="LocalDeck-$Version-Windows-x64/"
  foreach($entry in $archive.Entries){
   $name=$entry.FullName.Replace('\','/')
   if(!$name.StartsWith($prefix,[StringComparison]::Ordinal)){throw 'Onverwachte map in ZIP.'}
   $rel=$name.Substring($prefix.Length)
   if(!$rel -or $rel.EndsWith('/')){continue}
   if($rel -match '(^|/)(\.{1,2}|)(/|$)|[. ](/|$)|[:<>"|?*\x00-\x1f]' -or $seen.ContainsKey($rel)){throw 'Ongeldige ZIP-bestandsnaam.'}
   $seen[$rel]=$true
   if($rel -in @('localdeck-folder.json','LEESMIJ-README.txt')){continue}
   if($rel -notmatch '^(LocalDeck\.exe|localdeck\.cmd|[a-z0-9_-]+\.(pak|dll|dat|bin|json)|LICENSES?[\w.-]+|locales/[\w-]+\.pak|resources/[\w. /-]+)$'){throw "Onbekend onderdeel: $rel"}
   $dest=Join-Path $Root $rel
   Check-Path $dest
   $exists=Test-Path -LiteralPath $dest -PathType Leaf
   if(!$exists -and !$Repair){throw "Nieuwe bestandsstructuur: pak deze versie apart uit ($rel)."}
   $bytes+=$entry.Length
   if($bytes -gt 3GB -or $seen.Count -gt 1500){throw 'Update te groot.'}
   $h=[Security.Cryptography.SHA256]::Create();$inputStream=$entry.Open()
   try{$hash=([BitConverter]::ToString($h.ComputeHash($inputStream))).Replace('-','')}finally{$h.Dispose();$inputStream.Dispose()}
   $prior=if($exists){Hash $dest}else{$null}
   if($hash -eq $prior){continue}
   if(!$Repair -and $rel -like 'resources/installer/packages/*'){throw 'De serverpakketten zijn gewijzigd. Gebruik een aparte uitpakmap.'}
   $file=Join-Path $new $rel
   Check-Path $file
   [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
   [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$file,$false)
   if((Hash $file) -ne $hash){throw 'Onjuiste uitpakcontrole.'}
   $prepared[$rel]=$file
   $changed+=@([pscustomobject]@{rel=$rel;dest=$dest;prior=$prior;hash=$hash;file=$file})
  }
  if(!$seen['resources/app.asar'] -or (!$Delta -and (!$seen['LocalDeck.exe'] -or !$seen['localdeck-folder.json']))){throw 'Onvolledige app-update.'}
  if(($Apply -or $Delta -or $Repair) -and !$seen[$integrityRel]){throw 'De integriteitslijst ontbreekt in het updatepakket.'}
  if($seen[$integrityRel]){
   $newTable=if($prepared.ContainsKey($integrityRel)){$prepared[$integrityRel]}else{$integrity}
   Assert-Integrity $newTable $prepared
  }
 }finally{if($archive){$archive.Dispose()};if($handle){$handle.Dispose()}}
 $plan=Join-Path $run 'plan.json'
 Check-Path $plan
 ConvertTo-Json -InputObject @($changed) -Depth 4|Set-Content -LiteralPath $plan -Encoding UTF8
 if(!$Apply){Write-Output "Gecontroleerde programmabestanden: $($seen.Count); gewijzigd: $($changed.Count)";return}
 if(!$Repair -and !$prepared.ContainsKey('resources/app.asar')){throw 'Geen nieuwe app aangetroffen.'}
 foreach($c in $changed){
  if(Test-AppActive){throw 'LocalDeck is alweer actief.'}
  Check-Path $c.dest
  Check-Path $c.file
  if(($c.prior -and (Hash $c.dest) -ne $c.prior) -or (!$c.prior -and (Test-Path -LiteralPath $c.dest)) -or (Hash $c.file) -ne $c.hash){throw 'Installatie is gewijzigd.'}
  $copy=Join-Path $old $c.rel
  Check-Path $copy
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($copy))
  if($c.prior){[IO.File]::Replace($c.file,$c.dest,$copy)}
  else{
   [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($c.dest))
   Check-Path $c.dest
   [IO.File]::Move($c.file,$c.dest)
  }
  $done+=$c
  if((Hash $c.dest) -ne $c.hash){throw 'Kopieerfout.'}
 }
 Assert-Integrity $integrity @{}
 $next=Start-Process -FilePath $exe -WorkingDirectory $Root -WindowStyle Hidden -ArgumentList "--localdeck-trial=$Ticket" -PassThru
 for($i=0;$i -lt 180;$i++){
  if(Test-Healthy){return}
  if($next.HasExited){break}
  Start-Sleep -Milliseconds 500
 }
 if(!$next.HasExited){throw 'Teststart is niet bevestigd binnen 90 seconden.'}
 throw 'Startcontrole mislukt.'
}catch{
 $cause=$_.Exception.Message
 if(!$Apply -or !$mayRestart){throw}
 # This includes preflight failures such as bad archives, unsupported layouts and
 # old hashes. A failed trial must exit cleanly; never force-close a database.
 Save-Failure $cause
 try{
  if($next -and !$next.HasExited){
   Save-Failure "$cause Sluit LocalDeck normaal af om het herstel te voltooien. Herstelmap: $old"
   for($i=0;$i -lt 60 -and !$next.HasExited;$i++){
    if(Test-Healthy){return}
    Start-Sleep -Milliseconds 500
   }
  }
  for($i=0;$i -lt 20 -and (Test-AppActive);$i++){Start-Sleep -Milliseconds 250}
  if(Test-AppActive){throw 'LocalDeck is nog actief. De programmabestanden worden niet overschreven.'}
  # Validate the complete rollback set before changing even one file.
  foreach($c in $done){
   Check-Path $c.dest
   Check-Path $c.file
   $copy=Join-Path $old $c.rel
   Check-Path $copy
   if((Hash $c.dest) -ne $c.hash -or ($c.prior -and (Hash $copy) -ne $c.prior)){throw 'Bestand of herstelkopie is tussentijds gewijzigd.'}
  }
  for($i=$done.Count-1;$i -ge 0;$i--){
   if(Test-AppActive){throw 'LocalDeck is alweer actief.'}
   $c=$done[$i]
   $copy=Join-Path $old $c.rel
   if($c.prior){
    [IO.File]::Replace($copy,$c.dest,$c.file)
    if((Hash $c.dest) -ne $c.prior){throw 'Hersteld bestand wijkt af.'}
   }else{[IO.File]::Move($c.dest,$c.file)}
  }
  Check-Path $exe
  Save-Failure "$cause De vorige versie is behouden of hersteld."
  if($Repair){throw 'Beschadigde installatie niet automatisch opnieuw gestart.'}
  Start-Process -FilePath $exe -WorkingDirectory $Root -WindowStyle Hidden
 }catch{
  $notice="$cause Herstel niet voltooid: $($_.Exception.Message) Sluit LocalDeck via het systeemvak. Gebruik plan.json en de map previous in $run om de vorige versie te herstellen. Websites en databases blijven ongewijzigd."
  Save-Failure $notice
  # The helper has no console. Show a recovery path when automatic recovery is unsafe.
  try{Add-Type -AssemblyName System.Windows.Forms;[void][System.Windows.Forms.MessageBox]::Show($notice,'LocalDeck - herstel vereist')}catch{}
 }
 throw $cause
}finally{if($lock){$lock.Dispose()}}
