function Assert-ReleaseMode([string]$Channel,[bool]$Unsigned) {
  if($Unsigned -and $Channel -ne 'beta'){throw 'Een stabiele release moet digitaal ondertekend zijn.'}
}

# Called with the full, independently confirmed certificate Subject, never from a download feed.
function Assert-ReleaseSignature([string]$Path,[string]$Publisher) {
  if([string]::IsNullOrWhiteSpace($Publisher)){throw 'De exacte uitgever ontbreekt.'}
  $sig=Get-AuthenticodeSignature -LiteralPath $Path
  if($sig.Status -ne 'Valid' -or !$sig.SignerCertificate -or $sig.SignatureType -ne 'Authenticode'){
    throw "Geen geldige ingebedde Authenticode-handtekening: $Path ($($sig.Status))"
  }
  if(![string]::Equals($sig.SignerCertificate.Subject,$Publisher,[StringComparison]::OrdinalIgnoreCase)){
    throw "De volledige uitgeversnaam wijkt af: $Path"
  }
  if(!$sig.TimeStamperCertificate){throw "Authenticode-tijdstempel ontbreekt: $Path"}
}
