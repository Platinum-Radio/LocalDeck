[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Directory,
  [Parameter(Mandatory,ParameterSetName='Signed')][ValidateNotNullOrEmpty()][string]$Publisher,
  [Parameter(Mandatory,ParameterSetName='Trust')][switch]$TrustCandidate,
  [Parameter(ParameterSetName='Manual')][switch]$Manual240,
  [Parameter(ParameterSetName='Manual')][switch]$Manual250,
  [Parameter(Mandatory,ParameterSetName='Unsigned')][switch]$AllowUnsigned
)
# Verify the pair without running it, repacking it or writing to downloads.
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'ReleaseChecks.ps1')
. (Join-Path $PSScriptRoot 'ReleaseArchive.ps1')
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root=(Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$version=(Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
if($version -notmatch '^\d+\.\d+\.\d+$'){throw 'Alleen stabiele versies.'}
$releaseInfo=Get-Content -LiteralPath (Join-Path $root 'electron/release-info.json') -Raw | ConvertFrom-Json
if($PSCmdlet.ParameterSetName -ne 'Manual'){Assert-FeedAllowed $releaseInfo}
if ($PSCmdlet.ParameterSetName -eq 'Manual') {
  Assert-ManualSource $version $releaseInfo -Manual240:$Manual240 -Manual250:$Manual250
  $AllowUnsigned=$true
}
elseif ($TrustCandidate) { Assert-TrustCandidateVersion $version; $AllowUnsigned=$true }
else { Assert-ReleaseMode 'stable' ([bool]$AllowUnsigned) $version }
$folder="LocalDeck-$version-Windows-x64"
$dir=(Resolve-Path -LiteralPath $Directory).Path
$setup=Join-Path $dir "LocalDeck-$version-Windows-Setup-x64.exe"
$zip=Join-Path $dir "$folder.zip"
$manifest=Get-Content -LiteralPath (Join-Path $root 'runtime-packages\offline-runtime.json') -Raw -Encoding UTF8 | ConvertFrom-Json


function Assert-Product([string]$Path) {
  if($AllowUnsigned){Assert-UnsignedProduct $Path}else{Assert-ReleaseSignature $Path $Publisher}
  $info=[Diagnostics.FileVersionInfo]::GetVersionInfo($Path)
  if($info.ProductName -ne 'LocalDeck' -or $info.ProductVersion -notin @($version,"$version.0")){
    throw "Productnaam of versie wijkt af: $Path"
  }
}

$setupLock=[IO.File]::OpenRead($setup)
$archive=$null
$zipLock=$null
try{
  Assert-Product $setup
  $zipLock=[IO.File]::OpenRead($zip)
  $archive=[IO.Compression.ZipFile]::OpenRead($zip)
  $exe=Assert-ReleaseArchive $archive $folder $manifest
  # Extract only the fixed executable to a new name, never to an archive-supplied path.
  if($exe.Length -gt 512MB){throw 'Onverwachte grootte LocalDeck.exe'}
  $scratch=Join-Path $root '.validation'
  if(!(Test-Path -LiteralPath $scratch)){New-Item -ItemType Directory -Path $scratch | Out-Null}
  if((Get-Item -Force -LiteralPath $scratch).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Geen koppeling in testpad toegestaan.'}
  $tmp=Join-Path $scratch ("verify-"+[guid]::NewGuid().ToString('N')+'.exe')
  $output=[IO.File]::Open($tmp,'CreateNew','Write','None')
  try{
    try{
      $stream=$exe.Open()
      try{$stream.CopyTo($output)}finally{$stream.Dispose()}
    }finally{$output.Dispose()}
    Assert-Product $tmp
  }finally{Remove-Item -LiteralPath $tmp -Force}
  foreach($asset in $setup,$zip){
    Get-FileHash -LiteralPath $asset -Algorithm SHA256
  }
}finally{
  if($archive){$archive.Dispose()}
  if($zipLock){$zipLock.Dispose()}
  $setupLock.Dispose()
}
