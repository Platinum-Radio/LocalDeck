#Requires -Version 7.5
using namespace System.Security.Cryptography
[CmdletBinding(DefaultParameterSetName='Renew')]
param(
  [Parameter(Mandatory,ParameterSetName='Renew')][string]$Previous,
  [Parameter(Mandatory,ParameterSetName='Initial')][switch]$Initial,
  [string[]]$Revoke=@(),
  [Parameter(Mandatory)][string]$OutputFile
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$pub=Get-Content "$PSScriptRoot/../../electron/trust-root.json" -Raw | ConvertFrom-Json
$now=[DateTimeOffset]::UtcNow
$list=@()
$key=[CngKey]::Open('LocalDeck.Trust.Release.v1',[CngProvider]::MicrosoftSoftwareKeyStorageProvider)
$rsa=[RSACng]::new($key)
try{
 if([Convert]::ToBase64String($rsa.ExportSubjectPublicKeyInfo()) -cne $pub.spki){throw 'Verkeerde sleutel.'}
 if(!$Initial){
   $old=Get-Content -LiteralPath $Previous -Raw|ConvertFrom-Json
   $raw=[Convert]::FromBase64String($old.payload)
   if(!$rsa.VerifyData($raw,[Convert]::FromBase64String($old.signature),[HashAlgorithmName]::SHA256,[RSASignaturePadding]::Pkcs1)){throw 'Ongeldige eerdere lijst.'}
   $prior=[Text.Encoding]::UTF8.GetString($raw)|ConvertFrom-Json
   if($prior.purpose -cne 'LocalDeck/windows-x64/revocations/v2' -or $prior.keyId -cne $pub.keyId -or $prior.issuedAt -ge $now.ToUnixTimeSeconds()){throw 'Verkeerde eerdere lijst.'}
   $list=@($prior.revoked)
 }
 $list=@($list+$Revoke | Sort-Object -Unique)
 if($list.Count -gt 1024 -or @($list|Where-Object {$_ -cnotmatch '^\d{1,5}\.\d{1,5}\.\d{1,5}\z'}).Count){throw 'Ongeldige lijst.'}
 $data=[ordered]@{purpose='LocalDeck/windows-x64/revocations/v2';keyId=$pub.keyId;issuedAt=$now.ToUnixTimeSeconds();expiresAt=$now.AddDays(90).ToUnixTimeSeconds();revoked=$list}
 $bytes=[Text.Encoding]::UTF8.GetBytes(($data|ConvertTo-Json -Compress))
 Write-Host "Initial: $Initial | Ingetrokken: $($list -join ', ') | Geldig tot $($now.AddDays(90))"
 if((Read-Host 'Controleer de volledige lijst. Typ ONDERTEKENEN') -cne 'ONDERTEKENEN'){throw 'Geannuleerd.'}
 $sig=$rsa.SignData($bytes,[HashAlgorithmName]::SHA256,[RSASignaturePadding]::Pkcs1)
 $proof=[ordered]@{payload=[Convert]::ToBase64String($bytes);signature=[Convert]::ToBase64String($sig)}
 $file=[IO.File]::Open([IO.Path]::GetFullPath($OutputFile),'CreateNew','Write','None')
 try{$file.Write([Text.Encoding]::UTF8.GetBytes(($proof|ConvertTo-Json)))}finally{$file.Dispose()}
}finally{$rsa.Dispose();$key.Dispose()}
