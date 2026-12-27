# Windows maintainer workstation only. Never run on the site or in CI.
#Requires -Version 7.4
using namespace System.Security.Cryptography
[CmdletBinding()]
param([switch]$Create)
$ErrorActionPreference='Stop'
$name='LocalDeck.Trust.Release.v1'
$provider=[CngProvider]::MicrosoftSoftwareKeyStorageProvider
if ([CngKey]::Exists($name,$provider)) {
    $key=[CngKey]::Open($name,$provider)
} else {
    if (!$Create) { throw 'Geen sleutel gevonden. Herstel eerst de juiste Windows-omgeving.' }
    $options=[CngKeyCreationParameters]::new()
    $options.Provider=$provider
    $options.ExportPolicy=[CngExportPolicies]::None
    $options.KeyUsage=[CngKeyUsages]::Signing
    $options.Parameters.Add([CngProperty]::new('Length',[BitConverter]::GetBytes([int]3072),[CngPropertyOptions]::None))
    $key=[CngKey]::Create([CngAlgorithm]::Rsa,$name,$options)
}
try {
    if ($key.ExportPolicy -ne 0 -or $key.KeySize -ne 3072 -or $key.IsMachineKey) { throw 'Onverwacht sleutelprofiel.' }
    $rsa=[RSACng]::new($key)
    try {
        $pub=$rsa.ExportSubjectPublicKeyInfo()
        $probe=[RandomNumberGenerator]::GetBytes(32)
        $sig=$rsa.SignData($probe,[HashAlgorithmName]::SHA256,[RSASignaturePadding]::Pkcs1)
        if (!$rsa.VerifyData($probe,$sig,[HashAlgorithmName]::SHA256,[RSASignaturePadding]::Pkcs1)) {throw 'Zelftest mislukt.'}
        [ordered]@{algorithm='RS256';keyId=[Convert]::ToHexString([SHA256]::HashData($pub)).ToLowerInvariant();spki=[Convert]::ToBase64String($pub)} | ConvertTo-Json
    } finally { $rsa.Dispose() }
} finally { $key.Dispose() }
