[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidatePattern('\A[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\z')][string]$Ticket,
  [Parameter(Mandatory=$true)][ValidatePattern('\A[0-9a-fA-F]{64}\z')][string]$ExpectedHash,
  [Parameter(Mandatory=$true)][string]$OldNames,
  [Parameter(Mandatory=$true)][string]$NewName,
  [switch]$Undo
)

Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'

function Get-RenameDomainSet([string]$OldNames,[string]$NewName) {
  $pattern='\A(?=.{1,253}\z)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(local|test)\z'
  if($NewName -cnotmatch $pattern -or $OldNames.Length -gt 4096){throw 'Ongeldige lokale domeinnaam.'}
  $suffix=$NewName.Split('.')[-1]
  $old=@{}
  foreach($name in $OldNames.Split(',')){
    if($name -cnotmatch $pattern -or $name.Split('.')[-1] -ne $suffix -or $old.ContainsKey($name) -or $name -eq $NewName){
      throw 'Ongeldige combinatie van lokale domeinnamen.'
    }
    $old[$name]=$true
  }
  return @{Old=$old;Name=$NewName;Suffix=$suffix}
}

function Get-RenameHash([byte[]]$Bytes){
  $sha=[Security.Cryptography.SHA256]::Create()
  try{return [BitConverter]::ToString($sha.ComputeHash($Bytes)).Replace('-','')}
  finally{$sha.Dispose()}
}

# Only ASCII host labels are changed. Treat a single-byte or UTF-8 file as a
# byte-preserving Latin-1 view, leaving comments and all line endings untouched.
function Convert-RenameHosts([byte[]]$Original,[hashtable]$Names) {
  $encoding=[Text.Encoding]::GetEncoding(28591)
  $skip=0
  if($Original.Length -ge 3 -and $Original[0] -eq 239 -and $Original[1] -eq 187 -and $Original[2] -eq 191){
    $skip=3
  }elseif($Original.Length -ge 2 -and $Original[0] -eq 255 -and $Original[1] -eq 254){
    $skip=2
    $encoding=[Text.UnicodeEncoding]::new($false,$false,$true)
  }elseif($Original.Length -ge 2 -and $Original[0] -eq 254 -and $Original[1] -eq 255){
    $skip=2
    $encoding=[Text.UnicodeEncoding]::new($true,$false,$true)
  }
  $text=$encoding.GetString($Original,$skip,$Original.Length-$skip)
  if($text.Contains([char]0)){throw 'Onbekende tekencodering van hosts.'}
  $lines=[regex]::Split($text,'(\r\n|\n|\r)')
  $found=@{}
  $written=@{}
  for($i=0;$i -lt $lines.Length;$i+=2) {
    $line=$lines[$i]
    $body=$line.Split('#')[0]
    $parts=[regex]::Matches($body,'[^ \t]+')
    foreach($part in $parts){
      $candidate=$part.Value.TrimEnd('.')
      if($candidate -eq $Names.Name){throw 'Het nieuwe domein bestaat al in hosts.'}
      if(!$Names.Old.ContainsKey($candidate)){continue}
      $ip=$parts[0].Value
      if($parts.Count -ne 2 -or $part.Index -ne $parts[1].Index -or $part.Value -ne $candidate -or $ip -notin @('127.0.0.1','::1')){
        throw 'Domein niet exclusief aan loopback gekoppeld. Controleer het hosts-bestand.'
      }
      $found[$candidate]=$true
      if($written.ContainsKey($ip)){
        # Keep any comment and original line terminator for a consolidated alias.
        $lines[$i]=$line.Substring(0,$parts[0].Index)+$line.Substring($part.Index+$part.Length)
      }else{
        $lines[$i]=$line.Substring(0,$part.Index)+$Names.Name+$line.Substring($part.Index+$part.Length)
        $written[$ip]=$true
      }
    }
  }
  if($found.Count -ne $Names.Old.Count){throw 'Een bestaand lokaal domein ontbreekt in hosts.'}
  $payload=$encoding.GetBytes(($lines -join ''))
  $result=[byte[]]::new($skip+$payload.Length)
  [Array]::Copy($Original,0,$result,0,$skip)
  [Array]::Copy($payload,0,$result,$skip,$payload.Length)
  return ,$result
}

function Get-RenameBytes([IO.FileStream]$Stream) {
  if($Stream.Length -lt 1 -or $Stream.Length -gt 4MB){throw 'Onverwachte grootte van hosts.'}
  $Stream.Position=0
  $copy=[IO.MemoryStream]::new()
  try{$Stream.CopyTo($copy);return ,$copy.ToArray()}finally{$copy.Dispose()}
}

function Set-RenameBytes([IO.FileStream]$Stream,[byte[]]$Bytes) {
  $Stream.Position=0
  $Stream.Write($Bytes,0,$Bytes.Length)
  $Stream.SetLength($Bytes.Length)
  $Stream.Flush($true)
  if((Get-RenameHash (Get-RenameBytes $Stream)) -ne (Get-RenameHash $Bytes)){throw 'Schrijfcontrole van hosts mislukt.'}
}

# Only restore the exact output produced from the protected original with the
# same plan. In particular, do not overwrite intervening edits by another app.
function Get-RenameChange([byte[]]$Current,[byte[]]$Saved,[string]$Hash,[hashtable]$Names,[bool]$Restore){
  if((Get-RenameHash $Saved) -ne $Hash){throw 'Het hosts-bestand is veranderd. Controleer de wijzigingen opnieuw.'}
  $updated=Convert-RenameHosts $Saved $Names
  if($Restore){
    if((Get-RenameHash $Current) -ne (Get-RenameHash $updated)){throw 'Hosts is na het hernoemen gewijzigd. Automatisch terugzetten is gestopt.'}
    return ,$Saved
  }
  return ,$updated
}

$set=Get-RenameDomainSet $OldNames $NewName
if(![Environment]::Is64BitProcess){throw 'Gebruik 64-bits PowerShell voor lokale domeinen.'}
$system=[Environment]::SystemDirectory
$target=[IO.Path]::Combine($system,'drivers','etc','hosts')
$backup=$target+'.localdeck-rename-'+$Ticket.ToLowerInvariant()+'-'+$set.Suffix+'.bak'

$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=[Security.Principal.WindowsPrincipal]::new($identity)
if(!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){
  # Windows presents its own consent dialog. Do not alter execution policy.
  $engine=if($PSVersionTable.PSVersion.Major -ge 7){Join-Path $PSHOME 'pwsh.exe'}else{[IO.Path]::Combine($system,'WindowsPowerShell','v1.0','powershell.exe')}
  $arguments='-NoLogo -NoProfile -NonInteractive -File "' + $PSCommandPath + '" -Ticket '+$Ticket+' -ExpectedHash '+$ExpectedHash+' -OldNames "'+$OldNames+'" -NewName "'+$NewName+'"'
  if($Undo){$arguments+=' -Undo'}
  $child=Start-Process -FilePath $engine -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden -Wait -PassThru
  if($child.ExitCode -ne 0){throw 'Windows kon de domeinnamen niet wijzigen. Controleer hosts en de Windows-toestemming.'}
  return
}

foreach($path in @($system,([IO.Path]::Combine($system,'drivers')),([IO.Path]::GetDirectoryName($target)),$target)){
  if([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint){throw 'Onverwachte map- of bestandskoppeling.'}
}
# Open and verify while holding the same exclusive handle until completion.
# Rewriting in place preserves the system file's ACL, identity and attributes.
$stream=[IO.File]::Open($target,'Open','ReadWrite','None')
try{
  $before=Get-RenameBytes $stream
  if($Undo){
    if([IO.File]::GetAttributes($backup) -band [IO.FileAttributes]::ReparsePoint){throw 'Ongeldige hosts-reservekopie.'}
    $copy=[IO.File]::Open($backup,'Open','Read','None')
    try{$saved=Get-RenameBytes $copy}finally{$copy.Dispose()}
    $after=Get-RenameChange $before $saved $ExpectedHash $set $true
  }else{
    $after=Get-RenameChange $before $before $ExpectedHash $set $false
    if($after.Length -gt 4MB){throw 'De nieuwe hosts-inhoud is te groot.'}
    $copy=[IO.File]::Open($backup,'CreateNew','ReadWrite','None')
    try{Set-RenameBytes $copy $before}finally{$copy.Dispose()}
  }
  try{Set-RenameBytes $stream $after}
  catch{
    Set-RenameBytes $stream $before
    throw
  }
}finally{$stream.Dispose()}
