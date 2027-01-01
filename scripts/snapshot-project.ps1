[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$RuntimeDir,
  [Parameter(Mandatory)][string]$ProjectDir,
  [Parameter(Mandatory)][string]$ProjectId,
  [Parameter(Mandatory)][string]$ProjectName,
  [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9-]{1,80}$')][string]$SnapshotId,
  [string]$DatabaseName = '',
  [string]$Description = '',
  [switch]$SkipMail
)
$ErrorActionPreference='Stop'
$RuntimeDir=[IO.Path]::GetFullPath($RuntimeDir);$ProjectDir=[IO.Path]::GetFullPath($ProjectDir)
if(!(Test-Path -LiteralPath $ProjectDir -PathType Container)){throw 'Projectmap bestaat niet.'}
function Assert-PlainPath([string]$file){
  if([IO.File]::GetAttributes($file) -band [IO.FileAttributes]::ReparsePoint){throw 'Een herstelpunt mag geen gekoppelde bestanden of mappen volgen.'}
}
foreach($root in @($ProjectDir,$RuntimeDir)){
  for($dir=[IO.DirectoryInfo]::new($root);$null-ne$dir;$dir=$dir.Parent){Assert-PlainPath $dir.FullName}
}
$snapshots=Join-Path $RuntimeDir 'snapshots'
if($snapshots.StartsWith($ProjectDir.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)-or$snapshots-eq$ProjectDir){throw 'Kies een projectmap buiten de opslag voor herstelpunten.'}
[void][IO.Directory]::CreateDirectory($snapshots);Assert-PlainPath $snapshots
$pending=[Collections.Generic.Stack[string]]::new()
$pending.Push($ProjectDir)
while($pending.Count){
  foreach($entry in [IO.Directory]::EnumerateFileSystemEntries($pending.Pop())){
    if([IO.Path]::GetFileName($entry) -in @('.git','node_modules','.localdeck-cache')){continue}
    Assert-PlainPath $entry
    if([IO.Directory]::Exists($entry)){$pending.Push($entry)}
  }
}
$stateFile=Join-Path $RuntimeDir 'state.json'
if(Test-Path -LiteralPath $stateFile){$state=Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8|ConvertFrom-Json}
$archive=Join-Path $snapshots "$SnapshotId.localdeck-snapshot.zip"
$metadataFile=Join-Path $snapshots "$SnapshotId.snapshot.json"
if([IO.File]::Exists($archive)-or[IO.File]::Exists($metadataFile)){throw 'Dit herstelpunt bestaat al.'}
$stage=Join-Path $snapshots ('.work-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory((Join-Path $stage 'project'))
try{
  & robocopy.exe $ProjectDir (Join-Path $stage 'project') /E /XJ /R:1 /W:1 /XD .git node_modules .localdeck-cache /XF '*.log' | Out-Null
  if($LASTEXITCODE-ge8){throw "Projectbestanden kopiëren is mislukt (robocopy $LASTEXITCODE)."}
  $includesDatabase=$false
  if($DatabaseName){
    if($DatabaseName-notmatch'^[a-zA-Z0-9_]{1,64}$'){throw 'Ongeldige databasenaam.'}
    $mysqlPort=[int](($state.services|Where-Object id -eq 'mysql'|Select-Object -First 1).port)
    if($mysqlPort-lt1-or$mysqlPort-gt65535){throw 'De ingestelde MySQL-poort ontbreekt.'}
    $query=[System.Management.ManagementObjectSearcher]::new('root\StandardCimv2',"SELECT LocalAddress, OwningProcess FROM MSFT_NetTCPConnection WHERE State=2 AND LocalPort=$mysqlPort")
    try{$listeners=@($query.Get()|Where-Object LocalAddress -in @('127.0.0.1','0.0.0.0','::'))}finally{$query.Dispose()}
    $required=Join-Path $RuntimeDir 'mysql\bin\mysqld.exe'
    if(!$listeners.Count){throw 'Start LocalDeck MySQL voordat je een herstelpunt maakt.'}
    foreach($listener in $listeners){
      if((Get-Process -Id $listener.OwningProcess -ErrorAction Stop).Path -ne $required){throw 'Onbekende MySQL-server op de ingestelde poort.'}
    }
    $secretScript=Join-Path $PSScriptRoot 'get-secret.ps1';$password=& $secretScript -SecretsFile (Join-Path $RuntimeDir 'secrets.json')
    if([string]::IsNullOrWhiteSpace($password)){throw 'MySQL-geheim ontbreekt.'}
    $dump=Join-Path $RuntimeDir 'mysql\bin\mysqldump.exe';$output=Join-Path $stage 'database.sql'
    $oldSecret=$env:MYSQL_PWD
    try{
      $env:MYSQL_PWD=$password
      & $dump '--no-defaults' '--protocol=TCP' '-u' 'root' '-h' '127.0.0.1' '-P' "$mysqlPort" '--single-transaction' '--routines' '--events' '--no-tablespaces' '--set-gtid-purged=OFF' '--hex-blob' '--default-character-set=utf8mb4' "--result-file=$output" $DatabaseName
      if($LASTEXITCODE-ne0-or!(Test-Path -LiteralPath $output -PathType Leaf)-or!(Get-Item -LiteralPath $output).Length){throw 'Database-snapshot is mislukt.'}
      $includesDatabase=$true
    }finally{$env:MYSQL_PWD=$oldSecret;$password=$null}
  }
  $includesConfiguration=$false;$includesMail=$false
  if($state){
    $project=$state.projects|Where-Object{$_.id-eq$ProjectId}|Select-Object -First 1
    $addresses=@($state.mailAddresses|Where-Object{!$_.projectId-or$_.projectId-eq$ProjectId})
    [ordered]@{schemaVersion=1;project=$project;servicePorts=@($state.services|Select-Object id,port,version);settings=[ordered]@{defaultPhpVersion=$state.settings.defaultPhpVersion;localDomainSuffix=$state.settings.localDomainSuffix;dnsMode=$state.settings.dnsMode;mailMode=$state.settings.mailMode;smtpPort=$state.settings.smtpPort};mailAddresses=$addresses}|ConvertTo-Json -Depth 20|Set-Content (Join-Path $stage 'configuration.json') -Encoding UTF8
    $includesConfiguration=$true
  }
  $mailDatabase=Join-Path $RuntimeDir 'mailpit.db'
  if(!$SkipMail -and (Test-Path -LiteralPath $mailDatabase -PathType Leaf)){Copy-Item -LiteralPath $mailDatabase -Destination (Join-Path $stage 'mailpit.db') -Force;$includesMail=$true}
  $manifest=[ordered]@{schemaVersion=2;id=$SnapshotId;projectId=$ProjectId;projectName=$ProjectName;projectDir=$ProjectDir;databaseName=$DatabaseName;description=$Description;createdAt=(Get-Date).ToString('o');includesDatabase=$includesDatabase;includesConfiguration=$includesConfiguration;includesMail=$includesMail}
  $manifest|ConvertTo-Json -Depth 4|Set-Content (Join-Path $stage 'snapshot.json') -Encoding UTF8
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::CreateFromDirectory($stage,$archive,[IO.Compression.CompressionLevel]::Optimal,$false)
  $metadata=[ordered]@{id=$SnapshotId;projectId=$ProjectId;projectName=$ProjectName;file=$archive;size="{0:N1} MB"-f((Get-Item $archive).Length/1MB);createdAt=(Get-Date).ToString('o');includesDatabase=$includesDatabase;includesConfiguration=$includesConfiguration;includesMail=$includesMail;description=$Description}
  $hasher=[Security.Cryptography.SHA256]::Create()
  $stream=[IO.File]::OpenRead($archive)
  try{$metadata.sha256=[BitConverter]::ToString($hasher.ComputeHash($stream)).Replace('-','')}finally{$stream.Dispose();$hasher.Dispose()}
  [IO.File]::WriteAllText($metadataFile,($metadata|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
  Write-Output $metadataFile
}finally{
  $resolved=[IO.Path]::GetFullPath($stage)
  if([IO.Path]::GetDirectoryName($resolved)-eq$snapshots-and[IO.Path]::GetFileName($resolved)-match'^\.work-[0-9a-f]{32}$'-and(Test-Path -LiteralPath $resolved)){
    Assert-PlainPath $resolved
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
