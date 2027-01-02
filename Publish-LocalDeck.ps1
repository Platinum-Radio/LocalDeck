[CmdletBinding(DefaultParameterSetName='Distribution')]
param(
  [switch]$Finalize,
  [switch]$PrepareCandidate,
  [Parameter(ParameterSetName='Distribution')][switch]$TrustCandidate,
  [Parameter(ParameterSetName='Distribution',Mandatory)][ValidatePattern('^https://')][string]$DownloadBaseUrl,
  [Parameter(ParameterSetName='Distribution')][string]$Publisher,
  [Parameter(ParameterSetName='Distribution')][switch]$AllowUnsigned,
  [Parameter(ParameterSetName='Manual')][switch]$Manual240,
  [Parameter(ParameterSetName='Manual')][switch]$Manual250,
  [Parameter(ParameterSetName='Manual')][string]$Directory,
  [Parameter(ParameterSetName='Manual')][string]$SourceCommit,
  [Parameter(ParameterSetName='Manual')][string]$ApprovedChecksumsSha256,
  [Parameter(ParameterSetName='Manual')][string]$Approval
)

Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($PSScriptRoot)
if([bool]$Finalize -eq [bool]$PrepareCandidate){throw 'Kies -PrepareCandidate voor interne controle of -Finalize voor de goedgekeurde versie.'}
$manual=$PSCmdlet.ParameterSetName -eq 'Manual'
if($manual){
  if([bool]$Manual240 -eq [bool]$Manual250){throw 'Kies precies één handmatige route: -Manual240 of -Manual250.'}
  if($Finalize){
    # Promote the exact approved bytes. Never rebuild or write a feed on this route.
    & (Join-Path $root 'scripts\qa\Finalize-Manual240.ps1') -Manual250:$Manual250 -Directory $Directory -SourceCommit $SourceCommit -ApprovedChecksumsSha256 $ApprovedChecksumsSha256 -Approval $Approval
    return
  }
  if($Directory -or $SourceCommit -or $ApprovedChecksumsSha256 -or $Approval){throw 'Goedkeuring hoort niet bij een interne bouwstap.'}
  $AllowUnsigned=$true
}
if($TrustCandidate){
  if(!$PrepareCandidate -or $Finalize -or $AllowUnsigned -or $Publisher){throw 'TrustCandidate is uitsluitend een aparte interne bouwstap.'}
  $AllowUnsigned=$true
}
if($TrustCandidate -or $manual){
  $buildRef=git -C $root rev-parse --verify HEAD
  $buildStatus=git -C $root status --porcelain --untracked-files=normal
  $cleanBuild=($LASTEXITCODE -eq 0 -and !$buildStatus -and $buildRef -cmatch '^[a-f0-9]{40}$')
}
if($Finalize){
  $sourceCommit=git -C $root rev-parse --verify HEAD
  if($LASTEXITCODE -ne 0 -or $sourceCommit -notmatch '^[a-f0-9]{40}$'){throw 'Broncommit ontbreekt.'}
  $changes=git -C $root status --porcelain --untracked-files=normal
  if($LASTEXITCODE -ne 0 -or $changes){throw 'Gebruik een schone werkmap van de beoordeelde releasecommit.'}
}
if(!$AllowUnsigned){
  if([string]::IsNullOrWhiteSpace($env:CSC_LINK)){throw 'CSC_LINK ontbreekt. Gebruik een codecertificaat of kies bewust -AllowUnsigned.'}
  if([string]::IsNullOrWhiteSpace($Publisher)){throw 'De exacte Authenticode-uitgever ontbreekt.'}
}else{
  if($Publisher){throw 'Geef geen uitgever op bij -AllowUnsigned.'}
  $Publisher='Niet digitaal ondertekend'
  Write-Warning 'Er wordt een expliciet ONGETEKENDE release gebouwd. Windows SmartScreen of Smart App Control kan deze downloads blokkeren.'
}
if(!$manual){$DownloadBaseUrl=$DownloadBaseUrl.TrimEnd('/')}
$node=Join-Path $root 'tools\node\node.exe';if(!(Test-Path -LiteralPath $node)){$node=(Get-Command node.exe -ErrorAction Stop).Source}
$version=(Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw|ConvertFrom-Json).version
if($version-notmatch '^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$'){throw "Ongeldig versienummer: $version"}
$releaseChannel=if($version -match '^\d+\.\d+\.\d+-'){'beta'}else{'stable'}
. (Join-Path $root 'scripts\qa\ReleaseChecks.ps1')
$releaseInfo=Get-Content -LiteralPath (Join-Path $root 'electron\release-info.json') -Raw -Encoding UTF8|ConvertFrom-Json
if(!$manual){Assert-FeedAllowed $releaseInfo}
if ($manual) {
  Assert-ManualSource $version $releaseInfo -Manual240:$Manual240 -Manual250:$Manual250
} elseif ($TrustCandidate) {
  Assert-TrustCandidateVersion $version
} else { Assert-ReleaseMode $releaseChannel ([bool]$AllowUnsigned) $version }
if($releaseInfo.PSObject.Properties['localOnly'] -and $releaseInfo.localOnly){throw 'Deze testversie is uitsluitend lokaal beschikbaar. Distributiebouw en publicatie zijn geblokkeerd.'}
if($releaseInfo.release.version-ne$version-or$releaseInfo.release.channel-ne$releaseChannel){throw 'Versie of kanaal van de releasenotities komt niet overeen met package.json.'}
$downloads=Join-Path $root 'downloads';$published=Join-Path $downloads $version
if(Test-Path -LiteralPath $published){throw "Release $version bestaat al. Verhoog eerst de versie; bestaande downloads worden nooit overschreven."}
$buildId="$version-$(Get-Date -Format 'yyyyMMdd-HHmmss')";$work=Join-Path $root ".release-work\$buildId";$stage=Join-Path $work 'stage';$release=Join-Path $work 'release';$candidate=Join-Path $work 'candidate';$nativeRuntime=Join-Path $work 'native-runtime'
New-Item -ItemType Directory -Path $stage,$release,$candidate -Force|Out-Null

$builderCache=Join-Path $root '.build-cache\electron-builder'
$winCodeSignCache=Join-Path $builderCache 'winCodeSign\winCodeSign-2.6.0'
$winCodeSignRequired=@('rcedit-x64.exe','windows-10\x64\signtool.exe')
if(@($winCodeSignRequired|Where-Object{-not(Test-Path -LiteralPath (Join-Path $winCodeSignCache $_))}).Count){
  $candidateRoots=@(
    (Join-Path $builderCache 'winCodeSign'),
    (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\winCodeSign')
  )
  $cachedTools=$candidateRoots|Where-Object{Test-Path -LiteralPath $_}|ForEach-Object{Get-ChildItem -LiteralPath $_ -Directory -ErrorAction SilentlyContinue}|Where-Object{(Test-Path -LiteralPath (Join-Path $_.FullName 'rcedit-x64.exe')) -and (Test-Path -LiteralPath (Join-Path $_.FullName 'windows-10\x64\signtool.exe'))}|Select-Object -First 1
  if($cachedTools){New-Item -ItemType Directory -Path (Split-Path -Parent $winCodeSignCache) -Force|Out-Null;Copy-Item -LiteralPath $cachedTools.FullName -Destination $winCodeSignCache -Recurse}
}
if(@($winCodeSignRequired|Where-Object{-not(Test-Path -LiteralPath (Join-Path $winCodeSignCache $_))}).Count){throw 'De lokale electron-builder Windows-toolcache is niet compleet. Voer eerst een interne Windows-build uit met Windows Developer Mode ingeschakeld.'}

function Invoke-Node([string[]]$Arguments,[string]$Label){Write-Host "[release] $Label" -ForegroundColor Cyan;& $node @Arguments;if($LASTEXITCODE-ne0){throw "$Label is mislukt met code $LASTEXITCODE."}}

Push-Location $root
$previousBuilderCache=$env:ELECTRON_BUILDER_CACHE;$previousNativeRuntime=$env:LOCALDECK_NATIVE_RUNTIME;$previousCscIdentityAutoDiscovery=$env:CSC_IDENTITY_AUTO_DISCOVERY
try{
  $shell=(Get-Process -Id $PID).Path
  & $shell -NoLogo -NoProfile -NonInteractive -File (Join-Path $root 'Validate-LocalDeck.ps1') -RequirePublishedCatalog
  if($LASTEXITCODE-ne0){throw 'De interne validatie is mislukt.'}

  $env:ELECTRON_BUILDER_CACHE=$builderCache
  $directoryBuildArguments=@('node_modules/electron-builder/out/cli/cli.js','--win','dir','--x64',"--config.directories.output=$stage")
  if($AllowUnsigned){$env:CSC_IDENTITY_AUTO_DISCOVERY='false';$directoryBuildArguments+='--config.win.signExecutable=false'}else{$directoryBuildArguments+=@('--config.win.verifyUpdateCodeSignature=true',"--config.win.publisherName=$Publisher")}
  Invoke-Node $directoryBuildArguments $(if($AllowUnsigned){'Ongetekende Windows-app samenstellen'}else{'Ondertekende Windows-app samenstellen'})
  $unpacked=Join-Path $stage 'win-unpacked';$appExe=Join-Path $unpacked 'LocalDeck.exe'
  if($AllowUnsigned){
    Assert-UnsignedProduct $appExe
  }else{Assert-ReleaseSignature $appExe $Publisher}

  $installerRoot=Join-Path $unpacked 'resources\installer';$packageDirectory=Join-Path $installerRoot 'packages'
  # 2.1.0 compares the package directory byte-for-byte before accepting an in-place
  # update. Keep its Windows line endings regardless of the developer's checkout.
  foreach($jsonName in 'runtime-sources.json','offline-runtime.json'){
    $stagedJson=Join-Path $packageDirectory $jsonName
    $encoding=[Text.UTF8Encoding]::new(($jsonName -eq 'offline-runtime.json'),$true)
    $jsonText=[IO.File]::ReadAllText($stagedJson,$encoding)
    [IO.File]::WriteAllText($stagedJson,($jsonText -replace '\r?\n',"`r`n"),$encoding)
  }
  # NSIS normally injects this file after our inventory is sealed. Stage the same
  # helper first and disable that late injection for this prepackaged build.
  $elevate=Join-Path $builderCache 'nsis/nsis-3.0.4.1/elevate.exe'
  if((Get-FileHash -LiteralPath $elevate).Hash -ne '9B1FBF0C11C520AE714AF8AA9AF12CFD48503EEDECD7398D8992EE94D1B4DC37'){throw 'Onverwachte NSIS-helper.'}
  Copy-Item -LiteralPath $elevate -Destination (Join-Path $unpacked 'resources/elevate.exe')
  # Reference hashes bind future folder updates to the installed program files.
  $integrity=[ordered]@{}
  foreach($file in Get-ChildItem -LiteralPath $unpacked -File -Recurse -Force | Sort-Object FullName){
    if($file.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Geen koppelingen in programmabestanden.'}
    $asset=[IO.Path]::GetRelativePath($unpacked,$file.FullName).Replace('\','/')
    $integrity[$asset]=(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  }
  [IO.File]::WriteAllText((Join-Path $installerRoot 'app-integrity.json'),($integrity|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
  Write-Host '[release] Exact verpakte runtime volledig offline installeren' -ForegroundColor Cyan
  $previousCa=$env:CAROOT
  try{
    $env:CAROOT=Join-Path $work 'private-ca'
    & $shell -NoLogo -NoProfile -NonInteractive -File (Join-Path $installerRoot 'install-runtime.ps1') -InstallDir $nativeRuntime -PackageDir $packageDirectory -SkipCertificateTrust
  }finally{$env:CAROOT=$previousCa}
  if($LASTEXITCODE-ne0){throw 'De volledige offline runtime-installatie is mislukt.'}
  $env:LOCALDECK_NATIVE_RUNTIME=$nativeRuntime
  Invoke-Node @('node_modules/vitest/vitest.mjs','run','electron/runtime.test.ts','-t','start en stopt alle echte','--reporter','verbose') 'Echte Windows-services, localhost en database testen'

  $packageBuildArguments=@('node_modules/electron-builder/out/cli/cli.js','--prepackaged',$unpacked,'--win','nsis','--x64',"--config.directories.output=$release")
  if($AllowUnsigned){$packageBuildArguments+='--config.win.signExecutable=false'}else{$packageBuildArguments+=@('--config.win.verifyUpdateCodeSignature=true',"--config.win.publisherName=$Publisher")}
  $packageBuildArguments+='--config.nsis.packElevateHelper=false'
  Invoke-Node $packageBuildArguments $(if($AllowUnsigned){'Ongetekende installatie-EXE bouwen'}else{'Ondertekende installatie-EXE bouwen'})
  $setupName="LocalDeck-$version-Windows-Setup-x64.exe";$folderName="LocalDeck-$version-Windows-x64";$zipName="$folderName.zip"
  $setup=Join-Path $release $setupName
  if(!(Test-Path -LiteralPath $setup)){throw 'De definitieve Windows-installatie ontbreekt.'}
  if($AllowUnsigned){
    Assert-UnsignedProduct $setup
  }else{Assert-ReleaseSignature $setup $Publisher}

  Copy-Item -LiteralPath $setup -Destination (Join-Path $candidate $setupName)
  $zipStage=Join-Path $work 'zip-stage';New-Item -ItemType Directory -Path $zipStage -Force|Out-Null
  $zipRoot=Join-Path $zipStage $folderName
  if(Test-Path -LiteralPath (Join-Path $unpacked 'localdeck-folder.json')){throw 'De installerversie mag geen mapmodusmarkering bevatten.'}
  Copy-Item -LiteralPath $unpacked -Destination $zipRoot -Recurse
  foreach($privateName in @('runtime','data','websites')){if(Test-Path -LiteralPath (Join-Path $zipRoot $privateName)){throw "Onverwachte runtime- of gebruikersmap in de schone kandidaat: $privateName"}}
  [ordered]@{schemaVersion=1;mode='folder';runtimeDirectory='runtime';projectsDirectory='websites'}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $zipRoot 'localdeck-folder.json') -Encoding ascii
  New-Item -ItemType Directory -Path (Join-Path $zipRoot 'websites')|Out-Null
  Copy-Item -LiteralPath (Join-Path $root 'docs\ZIP-QUICKSTART.txt') -Destination (Join-Path $zipRoot 'LEESMIJ-README.txt')
  & tar.exe -a --options zip:compression-level=9 -cf (Join-Path $candidate $zipName) -C $zipStage $folderName
  if($LASTEXITCODE-ne0){throw 'De uitpakbare Windows-ZIP kon niet worden gemaakt.'}
  $zipEntries=@(& tar.exe -tf (Join-Path $candidate $zipName)|ForEach-Object{$_.Replace('\','/')})
  if(!$AllowUnsigned -and $LASTEXITCODE -eq 0){
    & (Join-Path $root 'scripts\qa\Test-SignedCandidate.ps1') -Directory $candidate -Publisher $Publisher | Out-Null
  }elseif($manual -and $LASTEXITCODE -eq 0){
    & (Join-Path $root 'scripts\qa\Test-SignedCandidate.ps1') -Directory $candidate -Manual240:$Manual240 -Manual250:$Manual250 | Out-Null
  }elseif($TrustCandidate -and $LASTEXITCODE -eq 0){
    & (Join-Path $root 'scripts\qa\Test-SignedCandidate.ps1') -Directory $candidate -TrustCandidate | Out-Null
  }elseif($releaseChannel -eq 'stable' -and $LASTEXITCODE -eq 0){
    & (Join-Path $root 'scripts\qa\Test-SignedCandidate.ps1') -Directory $candidate -AllowUnsigned | Out-Null
  }
  if($LASTEXITCODE-ne0-or$zipEntries-notcontains"$folderName/localdeck-folder.json"-or$zipEntries-notcontains"$folderName/websites/"){throw 'De distributie-ZIP mist de markering voor mapmodus of de websites-map.'}
  if($zipEntries-match("^"+[regex]::Escape($folderName)+"/(?:runtime/|data/|websites/.+|.*(?:^|/)(?:web-control-token\.txt|state\.json|secrets\.json|private-key\.pem)$)")){throw 'De distributie-ZIP bevat lokale gebruikersgegevens.'}

  # Test the ZIP layout only after sealing the archive: first-run data and keys must never be shipped.
  $shot=Join-Path $work 'folder-smoke.png'
  $smokeArgs=@{ArgumentList=@("--localdeck-screenshot=`"$shot`"","--localdeck-screenshot-delay=1600")}
  if($manual){
    # A headless invocation neither contacts a running instance nor opens a window or tray.
    $smokeArgs=@{ArgumentList=@('--localdeck-cli=status','--noerrdialogs');RedirectStandardOutput=(Join-Path $work 'folder-status.json')}
  }
  $folderProcess=Start-Process -FilePath (Join-Path $zipRoot 'LocalDeck.exe') -WorkingDirectory $zipRoot @smokeArgs -WindowStyle Hidden -PassThru
  if(!$folderProcess.WaitForExit(45000)){Stop-Process -Id $folderProcess.Id -ErrorAction SilentlyContinue;throw 'De eindtest van de uitpakbare map liep vast.'}
  if($folderProcess.ExitCode-ne0-or(!$manual -and !(Test-Path -LiteralPath $shot))){throw 'De eindtest van de uitpakbare map is mislukt.'}
  $folderSettings=(Get-Content -LiteralPath (Join-Path $zipRoot 'runtime\state.json') -Raw -Encoding UTF8|ConvertFrom-Json).settings
  if(!$folderSettings.folderMode-or$folderSettings.projectsDirectory-ne(Join-Path $zipRoot 'websites')){throw 'De ZIP opende niet als zelfstandige mapinstallatie.'}

  $runtimeManifest=Get-Content -LiteralPath (Join-Path $zipStage "$folderName\resources\installer\packages\offline-runtime.json") -Raw|ConvertFrom-Json
  if($runtimeManifest.packages.Count-ne14){throw 'De kandidaat bevat niet alle 14 runtimepakketten.'}
  foreach($package in $runtimeManifest.packages){$file=Join-Path $zipStage "$folderName\resources\installer\packages\$($package.name)";if((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash-ne$package.sha256){throw "Definitieve pakketcontrole mislukt voor $($package.name)"}}
  $setupHash=(Get-FileHash -LiteralPath (Join-Path $candidate $setupName) -Algorithm SHA256).Hash;$zipHash=(Get-FileHash -LiteralPath (Join-Path $candidate $zipName) -Algorithm SHA256).Hash;$publishedAt=(Get-Date).ToString('o')
  @("$($setupHash.ToLowerInvariant())  $setupName","$($zipHash.ToLowerInvariant())  $zipName")|Set-Content -LiteralPath (Join-Path $candidate 'SHA256SUMS.txt') -Encoding ascii
  if($PrepareCandidate){
    if($TrustCandidate -or $manual){
      $finalStatus=git -C $root status --porcelain --untracked-files=normal
      $eligible=$cleanBuild -and $LASTEXITCODE -eq 0 -and !$finalStatus -and (git -C $root rev-parse HEAD) -ceq $buildRef
      $record=if($manual){'manual-build.json'}else{'candidate-build.json'}
      [ordered]@{version=$version;commit=$buildRef;clean=[bool]$eligible;exe=$setupHash;zip=$zipHash;builtAt=$publishedAt} |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $candidate $record) -Encoding utf8NoBOM
      if($manual -and !$eligible){Write-Warning 'Niet-schone bron: uitsluitend een interne proef. Nieuwe bouw vanaf de beoordeelde commit verplicht.'}
    }
    Write-Host "Interne kandidaat, niet publiceren: $candidate"
    return
  }
  $notes=$releaseInfo.release
  $notes.publishedAt=$publishedAt
  $portable=[ordered]@{downloadUrl="$DownloadBaseUrl/$zipName";sha256=$zipHash;packageBytes=(Get-Item -LiteralPath (Join-Path $candidate $zipName)).Length}
  $feed=[ordered]@{schemaVersion=2;version=$version;channel=$releaseChannel;title=$notes.title;titleEn=$notes.titleEn;notes=$notes.notes;notesEn=$notes.notesEn;downloadUrl="$DownloadBaseUrl/$setupName";releaseNotesUrl='https://localdeck.nl/updates.php';publishedAt=$publishedAt;sha256=$setupHash;signed=(-not $AllowUnsigned);publisher=$Publisher;packageBytes=(Get-Item -LiteralPath (Join-Path $candidate $setupName)).Length;portable=$portable;runtimeChanged=$releaseInfo.runtimeChanged;updateStrategy=$releaseInfo.updateStrategy;components=@($releaseInfo.components);history=@($notes)}
  $previous=Get-ChildItem -LiteralPath $downloads -Directory -ErrorAction SilentlyContinue|Where-Object{$_.Name-ne$version-and$_.Name-match'^\d+\.\d+\.\d+$'}|Sort-Object{[version]$_.Name}|Select-Object -Last 1
  if(!$AllowUnsigned -and $previous){
    $previousSetup=Get-ChildItem -LiteralPath $previous.FullName -Filter 'LocalDeck-*-Windows-Setup-x64.exe' | Select-Object -First 1
    if($previousSetup){
      try{Assert-ReleaseSignature $previousSetup.FullName $Publisher}
      catch{Write-Warning 'Vorige installatie voldoet niet aan de huidige ondertekeningsvoorwaarden. Geen terugzetlink.';$previousSetup=$null}
    }
    if($previousSetup){
      $feed.rollbackVersion=$previous.Name
      $feed.rollbackUrl=([uri]::new([uri]("$DownloadBaseUrl/"),"../$($previous.Name)/$($previousSetup.Name)")).AbsoluteUri
      $feed.rollbackSha256=(Get-FileHash -LiteralPath $previousSetup.FullName -Algorithm SHA256).Hash
    }
  }
  $feed|ConvertTo-Json -Depth 8|Set-Content -LiteralPath (Join-Path $candidate 'update-feed.json') -Encoding UTF8
  [ordered]@{version=$version;channel=$releaseChannel;publishedAt=$publishedAt;packages=14;validation='passed';signed=(-not $AllowUnsigned);publisher=$Publisher;warning=$(if($AllowUnsigned){'Windows SmartScreen of Smart App Control kan deze ongetekende bestanden blokkeren.'}else{$null});artifacts=@([ordered]@{type='installer-exe';file=$setupName;sha256=$setupHash},[ordered]@{type='folder-zip';file=$zipName;sha256=$zipHash});sourceCommit=$sourceCommit;updateFeed='update-feed.json'}|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $candidate 'release.json') -Encoding UTF8

  New-Item -ItemType Directory -Path $downloads -Force|Out-Null
  Move-Item -LiteralPath $candidate -Destination $published
  Write-Host "`nRelease $version is volledig gecontroleerd en staat nu in: $published" -ForegroundColor Green
}finally{$env:ELECTRON_BUILDER_CACHE=$previousBuilderCache;$env:LOCALDECK_NATIVE_RUNTIME=$previousNativeRuntime;$env:CSC_IDENTITY_AUTO_DISCOVERY=$previousCscIdentityAutoDiscovery;Pop-Location}
