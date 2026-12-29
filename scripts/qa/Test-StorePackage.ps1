#Requires -Version 7.5
[CmdletBinding(DefaultParameterSetName='Release')]
param(
 [Parameter(Mandatory,ParameterSetName='Release')][string]$Build,
 [Parameter(Mandatory,ParameterSetName='Private')][ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9_-]{1,72}\z')][string]$ValidatedStage,
 [Parameter(Mandatory,ParameterSetName='Private')][ValidatePattern('^[a-fA-F0-9]{64}\z')][string]$ExpectedIndexSha256,
 [Parameter(ParameterSetName='Private')][switch]$DesktopCopy,
 [string]$PartnerIdentityFile
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root=(Resolve-Path "$PSScriptRoot/../..").Path
$ver=(Get-Content "$root/package.json" -Raw|ConvertFrom-Json).version
if($PSCmdlet.ParameterSetName -eq 'Private'){
 $Build="$ver-private"
 $relative=".validation/$ValidatedStage/win-unpacked"
}else{
 if($Build -cnotmatch ('^'+[regex]::Escape($ver)+'-\d{8}-\d{6}\z')){throw 'Ongeldige buildmap.'}
 $relative=".release-work/$Build/stage/win-unpacked"
}
$source=$root
foreach($part in $relative.Split('/')){
 $segment=Get-Item -LiteralPath (Join-Path $source $part) -Force
 if(!$segment.PSIsContainer -or ($segment.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Ongeldig bronpad.'}
 $source=$segment.FullName
}
if((Get-Item -LiteralPath "$source/LocalDeck.exe").VersionInfo.ProductVersion -notin @($ver,"$ver.0")){throw 'Geen overeenkomende EXE-versie.'}
$tool="$root/.build-cache/electron-builder/winCodeSign/winCodeSign-2.6.0/windows-10/x64/makeappx.exe"
if((Get-AuthenticodeSignature $tool).Status -ne 'Valid'){throw 'MakeAppx niet geverifieerd.'}
$index='resources/installer/app-integrity.json'
$scan=& "$root/tools/node/node.exe" -e "require(process.argv[1]).inspectInstallation(process.argv[2],process.argv[3]).then(s=>console.log(JSON.stringify(s)))" "$root/dist-electron/trust-scan.js" $source ($ExpectedIndexSha256.ToLowerInvariant()) | ConvertFrom-Json
if($LASTEXITCODE -ne 0 -or !$scan -or $scan.issues.Count -ne 0){throw 'LocalDeck Trust: de build is niet intact of niet de verwachte testversie.'}
$inventory=Get-Content "$source/$index" -Raw|ConvertFrom-Json -AsHashtable
if($inventory.Count -ne $scan.checked -or (Get-FileHash "$source/$index").Hash -ne $scan.hash){throw 'Afwijkende Trust 2.0 bestandslijst.'}
$inventory[$index]=$scan.hash
$offline=(Get-Content "$source/resources/installer/packages/offline-runtime.json" -Raw|ConvertFrom-Json).packages
foreach($item in $offline){
 if($inventory["resources/installer/packages/$($item.name)"] -ne $item.sha256){throw "Offline component ontbreekt of wijkt af: $($item.id)"}
}
$dir=(New-Item -ItemType Directory -Path "$root/.validation/msix-$Build-$([guid]::NewGuid().ToString('N').Substring(0,6))").FullName
$msix="$dir/LocalDeck-$ver-Internal-x64.msix"
$map=[Collections.Generic.List[string]]::new()
$map.Add('[Files]')
[xml]$manifest=Get-Content "$PSScriptRoot/StoreProbe.xml" -Raw
if($manifest.Package.Identity.Version -ne "$ver.0"){throw 'Onjuiste MSIX versie.'}
$identitySource='probe-only'
if($PartnerIdentityFile){
 # Use only the three non-secret values from Product identity. Never sign, install or submit here.
 $partner=Get-Content -LiteralPath $PartnerIdentityFile -Raw | ConvertFrom-Json -AsHashtable
 foreach($key in 'Name','Publisher','PublisherDisplayName'){
   if($partner[$key] -isnot [string] -or !$partner[$key].Trim() -or $partner[$key] -match '[\x00-\x1f]'){throw "Ongeldige Store-waarde: $key"}
 }
 if($partner.Name -cnotmatch '^[A-Za-z0-9.-]{3,50}\z' -or $partner.Publisher -notmatch '^CN=.+' -or
    $partner.Name -eq $manifest.Package.Identity.Name -or $partner.Publisher -eq $manifest.Package.Identity.Publisher){throw 'Gebruik de eigen identiteit uit Partner Center.'}
 $manifest.Package.Identity.SetAttribute('Name',$partner.Name)
 $manifest.Package.Identity.SetAttribute('Publisher',$partner.Publisher)
 $manifest.Package.Properties.PublisherDisplayName=$partner.PublisherDisplayName
 $manifest.Package.Properties.DisplayName='LocalDeck'
 $identitySource='partner-values-unverified'
}
$manifest.Save("$dir\AppxManifest.xml")
$map.Add('"' + $dir + '\AppxManifest.xml" "AppxManifest.xml"')
Add-Type -AssemblyName System.Drawing
$icon=[Drawing.Image]::FromFile("$root/public/icon-512.png")
try {
 foreach($a in @{StoreLogo=50;Large=150;Small=44}.GetEnumerator()){
   $png="$dir\$($a.Key).png"
   $bmp=[Drawing.Bitmap]::new($icon,$a.Value,$a.Value)
   try{$bmp.Save($png,[Drawing.Imaging.ImageFormat]::Png)}finally{$bmp.Dispose()}
   $map.Add('"'+$png+'" "Assets\'+$a.Key+'.png"')
 }
} finally {$icon.Dispose()}
foreach($name in $inventory.Keys){
 if($name -match '(^|/)\.\.?(/|$)|[:\\"]|^(websites|runtime|data)/|^/'){throw "Ongeldig pad $name"}
 $rel=$name.Replace('/','\')
 $map.Add('"'+$source+'\'+$rel+'" "app\'+$rel+'"')
}
[IO.File]::WriteAllLines("$dir\mapping.txt",$map,[Text.Encoding]::Unicode)
& $tool pack /f "$dir\mapping.txt" /p $msix /o | Select-Object -Last 6
if($LASTEXITCODE -ne 0){throw 'MakeAppx pack mislukt.'}
& $tool unpack /p $msix /d "$dir\unpacked" | Select-Object -Last 3
if($LASTEXITCODE -ne 0){throw 'MakeAppx unpack mislukt.'}
foreach($entry in $inventory.GetEnumerator()){
 if((Get-FileHash -LiteralPath "$dir/unpacked/app/$($entry.Key)").Hash -ne $entry.Value){throw "MSIX wijkt af: $($entry.Key)"}
}
[xml]$actual=Get-Content -LiteralPath "$dir/unpacked/AppxManifest.xml" -Raw
if($actual.Package.Identity.Name -cne $manifest.Package.Identity.Name -or
   $actual.Package.Identity.Publisher -cne $manifest.Package.Identity.Publisher -or
   $actual.Package.Properties.PublisherDisplayName -cne $manifest.Package.Properties.PublisherDisplayName -or
   $actual.Package.Identity.Version -ne "$ver.0" -or $actual.Package.Identity.ProcessorArchitecture -ne 'x64' -or
   $actual.Package.Applications.Application.Extensions.Extension.Protocol.Name -ne 'localdeck' -or
   @(Get-ChildItem -LiteralPath "$dir/unpacked/app" -File -Recurse -Force).Count -ne $inventory.Count){throw 'Onverwachte MSIX-inhoud.'}
$desktop=$null
if($DesktopCopy){
 $desktop=Join-Path $dir "LocalDeck-$ver-Test"
 Copy-Item -LiteralPath "$dir/unpacked/app" -Destination $desktop -Recurse
 foreach($entry in $inventory.GetEnumerator()){
   if((Get-FileHash -LiteralPath "$desktop/$($entry.Key)").Hash -ne $entry.Value){throw "Desktopkopie wijkt af: $($entry.Key)"}
 }
 [ordered]@{schemaVersion=1;mode='folder';runtimeDirectory='runtime';projectsDirectory='websites'}|ConvertTo-Json|Set-Content -LiteralPath "$desktop/localdeck-folder.json" -Encoding ascii
 New-Item -ItemType Directory -Path "$desktop/websites" | Out-Null
}
$report=[ordered]@{
 package=$msix;files=$inventory.Count;sha256=(Get-FileHash $msix).Hash;indexSha256=$scan.hash
 identity=$identitySource;desktopCopy=$desktop;offlineComponents=@($offline | Select-Object id,version)
 verified='pack/unpack, manifest and SHA-256';installed=$false;certified=$false;storeReady=$false;submitted=$false
 blockers=@('service registration','hosts and DNS','certificate trust','data retention','Store updates and Connect','Partner Center identity and capability review')
}
$report|ConvertTo-Json|Set-Content "$dir/probe.json"
$report|ConvertTo-Json
