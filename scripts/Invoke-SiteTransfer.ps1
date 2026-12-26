#requires -Version 5.1
<#
.SYNOPSIS
  Inventory a reviewed LocalDeck stage. The default, including -LocalOnly, is offline.
.DESCRIPTION
  The test build refuses ALL remote modes, even comparisons. A future release must
  explicitly provide localOnly:false AND allowSiteTransfer:true in the release policy.
  No credential is read for a local preview. Never pass passwords as command arguments.
  -CompareRemote reads current files and stores a plan + backups in the Windows user's
  LocalAppData\LocalDeck\SiteTransfers folder. Review before authorising any writes.
  -Apply and -Rollback require the exact matching domain, plan ID and SHA-256.
  No deletion. Rollback restores only files replaced by this plan, never externally
  changed files. New files and interrupted uploads require separate manual review.
  A database is not a public asset: use a separate database export, never this stage.
.PARAMETER Stage
  Absolute, local, reviewed folder of changed site files. Not the source website.
.PARAMETER RemoteRoot
  SFTP/FTPS: existing directory like /httpdocs. Plesk: / is the domain document root.
.PARAMETER HostName
  DNS name of the verified SSH, explicit FTPS or HTTPS panel server, without a scheme.
.PARAMETER Credential
  PSCredential from Get-Credential. SFTP also requires a verified SHA-256 fingerprint.
.EXAMPLE
  .\Invoke-SiteTransfer.ps1 -Stage 'C:\Reviewed\changes' -LocalOnly
.EXAMPLE
  $p = @{ Stage='C:\Reviewed\changes'; Protocol='Plesk'; Domain='example.org'; HostName='panel.example.org'; RemoteRoot='/'; Credential=(Get-Credential) }
  $review = .\Invoke-SiteTransfer.ps1 @p -CompareRemote
  $review.Files | Format-Table Name,Kind,Before,After
  # Only after reviewing the comparison:
  .\Invoke-SiteTransfer.ps1 @p -Apply -PlanId $review.PlanId -PlanSHA256 $review.PlanSHA256 -ConfirmDomain 'example.org'
  .\Invoke-SiteTransfer.ps1 @p -Rollback -PlanId $review.PlanId -PlanSHA256 $review.PlanSHA256 -ConfirmDomain 'example.org'
.EXAMPLE
  $p = @{ Stage='C:\Reviewed\changes'; Protocol='SFTP'; Domain='example.org'; HostName='sftp.example.org'; RemoteRoot='/httpdocs'; SshHostKeyFingerprint=$verifiedKey; Credential=(Get-Credential) }
  .\Invoke-SiteTransfer.ps1 @p -CompareRemote
#>
[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$Stage,
 [ValidateSet('SFTP','FTPS','Plesk')][string]$Protocol='SFTP',
 [string]$Domain,[string]$HostName,[string]$RemoteRoot='/',
 [ValidateRange(0,65535)][int]$Port=0,
 [pscredential]$Credential,[string]$SshHostKeyFingerprint,
 [switch]$LocalOnly,[switch]$CompareRemote,[switch]$Apply,[switch]$Rollback,
 [string]$ConfirmDomain,[string]$PlanId,[string]$PlanSHA256
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
function Check-Path([string]$File){
 if($File -notmatch '^[a-z]:[\\/]'){throw 'Use an absolute local path.'}
 $drive=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($File))
 if($drive.DriveType -notin @('Fixed','Removable')){throw 'Use a local disk.'}
 for($p=[IO.Path]::GetFullPath($File);$p;$p=[IO.Path]::GetDirectoryName($p)){
  if((Test-Path -LiteralPath $p) -and ((Get-Item -Force -LiteralPath $p).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Links and junctions are not allowed.'}
 }
}
function Check-Name([string]$Name){
 if(!$Name -or $Name.Length -gt 1024){throw 'Invalid staged path.'}
 foreach($part in $Name.Split('/')){
  if($part -notmatch '^[\p{L}\d_@() -][\p{L}\d_@(). -]*$' -or $part -match '[. ]$' -or
      $part -match '^(con|nul|prn|aux|com\d|lpt\d)(\.|$)' -or
      $part -match '^(node_modules|logs?|backups?|cache|sessions?|private|secrets?|runtime|coverage|tests?|localdeck-runtime\.json|wp-config\.php|config\.local\.php|auth\.json|credentials(\..*)?|id_(rsa|ed25519)|.*\.(sql|sql\.gz|key|pem|pfx|p12|crt|cer|bak|sqlite3?|db|log|zip|7z|dump|env|old|tmp))$'){
    throw "Private or unsafe path: $Name"
  }
 }
}
function Digest([string]$File){(Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant()}
function Inventory([string]$Folder,[string]$Prefix='', [int]$Depth=0){
 if($Depth -gt 32){throw 'Too many nested folders.'}
 foreach($item in Get-ChildItem -LiteralPath $Folder -Force){
  $name=$Prefix+$item.Name; Check-Name $name
  if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.LinkType){throw 'No links allowed.'}
  if($item.PSIsContainer){Inventory $item.FullName ($name+'/') ($Depth+1);continue}
  $script:count++;$script:total+=$item.Length
  if($script:count -gt 25000 -or $script:total -gt 2GB -or $item.Length -gt 64MB){throw 'Stage limit reached.'}
  [pscustomobject]@{Name=$name;Bytes=$item.Length;After=Digest $item.FullName}
 }
}
if(([int]$Apply.IsPresent+[int]$Rollback.IsPresent+[int]$CompareRemote.IsPresent) -gt 1){throw 'Choose one transfer mode.'}
$remote=$CompareRemote -or $Apply -or $Rollback
if($remote){
 $policyFile=Join-Path $PSScriptRoot '..\electron\release-info.json'
 $marker=Join-Path $PSScriptRoot '..\..\localdeck-test.json'
 if($LocalOnly -or (Test-Path -LiteralPath $marker)){throw 'Local-only: remote transfer disabled.'}
 if(!(Test-Path -LiteralPath $policyFile)){$policyFile=Join-Path $PSScriptRoot 'site-transfer-policy.json'}
 if(!(Test-Path -LiteralPath $policyFile)){throw 'Local-only: no release policy.'}
 Check-Path $policyFile
 $policy=Get-Content -Raw -LiteralPath $policyFile -Encoding UTF8|ConvertFrom-Json
 if($policy.localOnly -isnot [bool] -or $policy.localOnly -or !$policy.PSObject.Properties['allowSiteTransfer'] -or $policy.allowSiteTransfer -isnot [bool] -or !$policy.allowSiteTransfer){throw 'Local-only: remote transfer disabled.'}
}
Check-Path $Stage
$Stage=[IO.Path]::GetFullPath($Stage).TrimEnd('\')
if($Stage.Length -lt 4 -or !(Test-Path -LiteralPath $Stage -PathType Container)){throw 'Select a staged folder, not a drive.'}
$script:count=0;$script:total=[long]0
$files=@(Inventory $Stage | Sort-Object Name)
if(!$files.Count){throw 'No staged files.'}
if(!$remote){return [pscustomobject]@{Mode='LocalOnly';Files=$files;Bytes=$script:total;Count=$files.Count}}
$dns='^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
if(!$Credential -or $Domain -notmatch $dns -or $HostName -notmatch $dns){throw 'Enter the server host name, site domain and login.'}
if($RemoteRoot -notmatch '^/' -or $RemoteRoot -match '//'){throw 'Use an absolute remote root.'}
$prefix=$RemoteRoot.Trim('/')
if($prefix){Check-Name $prefix}
if($Protocol -ne 'Plesk' -and !$prefix){throw 'Select a website directory, not the server root.'}
if($Port -eq 0){$Port=switch($Protocol){'SFTP'{22} 'FTPS'{21} 'Plesk'{8443}}}
if($Protocol -eq 'SFTP' -and $SshHostKeyFingerprint -notmatch '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)) \d+ (SHA256:)?[A-Za-z0-9+/]{43}=?$'){throw 'Provide one verified SHA-256 SSH host-key fingerprint.'}
if($CompareRemote){$PlanId=[guid]::NewGuid().ToString('N')}
elseif($PlanId -notmatch '^[0-9a-f]{32}$' -or $PlanSHA256 -notmatch '^[0-9a-f]{64}$' -or $ConfirmDomain -cne $Domain){throw 'Confirm the exact domain and reviewed plan ID and digest.'}
$store=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) ('LocalDeck\SiteTransfers\'+$PlanId)
Check-Path $store
if($store.StartsWith($Stage+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Do not place backup data in the stage.'}
$record=Join-Path $store 'plan.json'
if($CompareRemote){
 if(Test-Path -LiteralPath $store){throw 'Existing plan.'}
 [void][IO.Directory]::CreateDirectory($store)
}else{
 Check-Path $record
 if((Digest $record) -ne $PlanSHA256){throw 'The approved plan was changed.'}
 $plan=Get-Content -Raw -LiteralPath $record -Encoding UTF8|ConvertFrom-Json
 $pairs=@{HostName=$HostName;Protocol=$Protocol;Port=$Port;Domain=$Domain;Root=$prefix;Fingerprint=$SshHostKeyFingerprint;Stage=$Stage;PlanId=$PlanId}
 foreach($pair in $pairs.GetEnumerator()){
  if([string]$plan.($pair.Key) -cne [string]$pair.Value){throw 'Transfer target, release or source has changed.'}
 }
 if($files.Count -ne $plan.Files.Count){throw 'Staged file list changed.'}
 for($i=0;$i -lt $files.Count;$i++){
  if($files[$i].Name -cne $plan.Files[$i].Name -or $files[$i].After -ne $plan.Files[$i].After){throw 'Stage changed. Compare again.'}
 }
}
function Remote-Path([string]$Name){
 $val=(@($prefix,$Name)|Where-Object {$_}) -join '/'
 if($Protocol -eq 'Plesk'){return $val}
 return '/'+$val
}
function Panel([string]$Method,[string]$Url,[byte[]]$Body=$null,[int[]]$Accept=@(200)){
 $msg=[Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::new($Method),$Url)
 $response=$null
 try{
  if($null -ne $Body){$msg.Content=[Net.Http.ByteArrayContent]::new($Body);$msg.Content.Headers.ContentType=[Net.Http.Headers.MediaTypeHeaderValue]::new('application/octet-stream')}
  $response=$client.SendAsync($msg).GetAwaiter().GetResult()
  $code=[int]$response.StatusCode
  if($code -notin $Accept){throw "Unexpected Plesk HTTP status: $code"}
  $bytes=$response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
  return [pscustomobject]@{Status=$code;Bytes=$bytes}
 }finally{if($response){$response.Dispose()};$msg.Dispose()}
}
function Meta([string]$PathValue){
 if($Protocol -eq 'Plesk'){
  $reply=Panel GET ($api+'?path='+[Uri]::EscapeDataString($PathValue)) -Accept @(200,404)
  if($reply.Status -eq 404){return $null}
  $obj=[Text.Encoding]::UTF8.GetString($reply.Bytes)|ConvertFrom-Json
  if(!$obj.PSObject.Properties['is_link'] -or $obj.is_link -or !$obj.PSObject.Properties['is_dir']){throw 'Unsupported or linked Plesk path.'}
  return [pscustomobject]@{Dir=[bool]$obj.is_dir;Length=[long]$obj.size}
 }
 if(!$session.FileExists($PathValue)){return $null}
 $meta=$session.GetFileInfo($PathValue)
 if($meta.IsSymbolicLink){throw 'Linked target path.'}
 return [pscustomobject]@{Dir=$meta.IsDirectory;Length=$meta.Length}
}
function Check-Parents([string]$Name,[switch]$Create){
 $parts=$Name.Split('/')
 $current=''
 for($i=0;$i -lt $parts.Length-1;$i++){
  $current=($current+'/'+$parts[$i]).TrimStart('/')
  $absolute=Remote-Path $current
  $meta=Meta $absolute
  if(!$meta){
   if(!$Create){return $false}
   if($Protocol -eq 'Plesk'){[void](Panel POST ($api+'/mkdir?path='+[Uri]::EscapeDataString($absolute)) -Accept @(201))}
   else{$session.CreateDirectory($absolute)}
   $meta=Meta $absolute
  }
  if(!$meta -or !$meta.Dir){throw "Not a safe directory: $current"}
 }
 return $true
}
function Read-Remote([string]$Name,[string]$Destination){
 if(!(Check-Parents $Name)){return ''}
 $absolute=Remote-Path $Name
 $meta=Meta $absolute
 if(!$meta){return ''}
 if($meta.Dir -or $meta.Length -gt 64MB){throw "Cannot back up: $Name"}
 if($Protocol -eq 'Plesk'){
  $reply=Panel GET ($api+'/content?path='+[Uri]::EscapeDataString($absolute))
  [IO.File]::WriteAllBytes($Destination,$reply.Bytes)
 }else{
  $session.GetFiles([WinSCP.RemotePath]::EscapeFileMask($absolute),$Destination,$false,$options).Check()
 }
 if((Get-Item -LiteralPath $Destination).Length -ne $meta.Length){throw "Transfer size mismatch: $Name"}
 return Digest $Destination
}
function Put-Checked([string]$Name,[string]$Source,[string]$Hash){
 Check-Name $Name;Check-Path $Source
 if((Digest $Source) -ne $Hash){throw "Source changed: $Name"}
 [void](Check-Parents $Name -Create)
 $absolute=Remote-Path $Name
 if($Protocol -eq 'Plesk'){
  $url=$api+'/content?path='+[Uri]::EscapeDataString($absolute)
  $stream=[IO.File]::OpenRead($Source)
  try{
   $buffer=[byte[]]::new(4MB);$method='PUT'
   do{
    $n=$stream.Read($buffer,0,$buffer.Length)
    if(!$n -and $method -ne 'PUT'){break}
    $chunk=[byte[]]::new($n)
    if($n){[Buffer]::BlockCopy($buffer,0,$chunk,0,$n)}
    [void](Panel $method $url -Body $chunk)
    $method='PATCH'
   }while($n -gt 0)
  }finally{$stream.Dispose()}
 }else{$session.PutFiles([WinSCP.RemotePath]::EscapeFileMask($Source),$absolute,$false,$options).Check()}
 $check=Read-Remote $Name (Join-Path $store ([guid]::NewGuid().ToString('N')+'.check'))
 if($check -ne $Hash){throw "Remote verification failed: $Name"}
}
$session=$null;$client=$null
try{
 if($Protocol -eq 'Plesk'){
  Add-Type -AssemblyName System.Net.Http
  $handler=[Net.Http.HttpClientHandler]::new()
  $handler.AllowAutoRedirect=$false;$handler.UseCookies=$false
  $client=[Net.Http.HttpClient]::new($handler)
  $client.Timeout=[TimeSpan]::FromSeconds(60);$client.MaxResponseContentBufferSize=64MB
  $client.BaseAddress=[Uri]("https://"+$HostName+":"+$Port+"/")
  $raw=$Credential.UserName+':'+$Credential.GetNetworkCredential().Password
  $client.DefaultRequestHeaders.Authorization=[Net.Http.Headers.AuthenticationHeaderValue]::new('Basic',[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($raw)))
  $raw=$null
  $reply=Panel GET ('api/v2/domains?name='+[Uri]::EscapeDataString($Domain))
  $domainList=[Text.Encoding]::UTF8.GetString($reply.Bytes)|ConvertFrom-Json
  $matchesFound=@($domainList | Where-Object {$_.name -ieq $Domain -and $_.hosting_type -eq 'virtual'})
  if($matchesFound.Count -ne 1 -or [string]$matchesFound[0].id -notmatch '^[1-9]\d*$'){throw 'Expected one exact hosted Plesk domain.'}
  $api='api/v2/domains/'+$matchesFound[0].id+'/fs'
 }else{
  $bin=@($env:ProgramFiles,[Environment]::GetFolderPath('ProgramFilesX86'))|Where-Object {$_}|ForEach-Object {Join-Path $_ 'WinSCP'}|Where-Object {Test-Path -LiteralPath (Join-Path $_ 'WinSCPnet.dll')}|Select-Object -First 1
  if(!$bin){throw 'Install a trusted WinSCP .NET distribution first.'}
  foreach($file in @('WinSCPnet.dll','WinSCP.exe')){
   $full=Join-Path $bin $file;Check-Path $full
   $sig=Get-AuthenticodeSignature -LiteralPath $full
   if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Martin Prikryl|WinSCP'){throw 'Untrusted WinSCP package.'}
  }
  Add-Type -Path (Join-Path $bin 'WinSCPnet.dll')
  $connection=[WinSCP.SessionOptions]::new()
  $connection.HostName=$HostName;$connection.PortNumber=$Port
  $connection.UserName=$Credential.UserName;$connection.SecurePassword=$Credential.Password
  if($Protocol -eq 'SFTP'){
   $connection.Protocol=[WinSCP.Protocol]::Sftp
   $connection.SshHostKeyFingerprint=$SshHostKeyFingerprint
  }else{
   $connection.Protocol=[WinSCP.Protocol]::Ftp
   $connection.FtpSecure=[WinSCP.FtpSecure]::Explicit
  }
  $session=[WinSCP.Session]::new()
  $session.ExecutablePath=Join-Path $bin 'WinSCP.exe'
  $session.Open($connection)
  $options=[WinSCP.TransferOptions]::new()
  $options.TransferMode=[WinSCP.TransferMode]::Binary;$options.PreserveTimestamp=$false
  $options.ResumeSupport.State=[WinSCP.TransferResumeSupportState]::Off
 }
 if($prefix){
  $segment=''
  foreach($part in $prefix.Split('/')){
   $segment=($segment+'/'+$part).TrimStart('/')
   $remoteDir=if($Protocol -eq 'Plesk'){$segment}else{'/'+$segment}
   $meta=Meta $remoteDir
   if(!$meta -or !$meta.Dir){throw 'Destination root missing or unsafe.'}
  }
 }
 if($CompareRemote){
  $items=@(for($i=0;$i -lt $files.Count;$i++){
   $item=$files[$i];$before=Read-Remote $item.Name (Join-Path $store ($i.ToString()+'.before'))
   $kind=if(!$before){'new'}elseif($before -eq $item.After){'unchanged'}else{'replace'}
   [pscustomobject]@{Name=$item.Name;Before=$before;After=$item.After;Kind=$kind}
  })
  $plan=[ordered]@{PlanId=$PlanId;Stage=$Stage;Protocol=$Protocol;Domain=$Domain;HostName=$HostName;Port=$Port;Root=$prefix;Fingerprint=$SshHostKeyFingerprint;Files=$items}
  $plan|ConvertTo-Json -Depth 6|Set-Content -LiteralPath $record -Encoding UTF8
  return [pscustomobject]@{Mode='Compare';PlanId=$PlanId;PlanSHA256=Digest $record;Files=$items;Backups=$store}
 }
 $completed=0;$skipped=0
 for($i=0;$i -lt $files.Count;$i++){
  $change=$plan.Files[$i]
  if($change.Kind -eq 'unchanged' -or ($Rollback -and !$change.Before)){$skipped++;continue}
  $old=Read-Remote $change.Name (Join-Path $store ([guid]::NewGuid().ToString('N')+'.current'))
  if($Rollback){
   if($old -eq $change.Before){$skipped++;continue}
   if($old -ne $change.After){throw "Remote file changed. Rollback stopped: $($change.Name)"}
   Put-Checked $change.Name (Join-Path $store ($i.ToString()+'.before')) $change.Before
  }else{
   if($old -eq $change.After){$skipped++;continue}
   if($old -ne $change.Before){throw "Remote file changed. Compare again: $($change.Name)"}
   if($change.Before -and (Digest (Join-Path $store ($i.ToString()+'.before'))) -ne $change.Before){throw 'Backup mismatch.'}
   Put-Checked $change.Name (Join-Path $Stage $change.Name) $change.After
  }
  $completed++
 }
 [pscustomobject]@{Mode=if($Rollback){'Rollback'}else{'Apply'};Verified=$completed;Skipped=$skipped;Backups=$store}
}finally{
 if($session){$session.Dispose()}
 if($client){$client.Dispose()}
}
