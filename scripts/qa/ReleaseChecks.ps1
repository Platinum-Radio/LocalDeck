function Assert-ReleaseMode([string]$Channel,[bool]$Unsigned,[string]$Version) {
  if(!$Unsigned -or $Channel -ceq 'beta'){return}
  if($Channel -ceq 'stable' -and [string]::Equals($Version,'2.0.1',[StringComparison]::Ordinal)){return}
  throw 'Een stabiele release moet digitaal ondertekend zijn, behalve de expliciete uitzondering voor 2.0.1.'
}

function Assert-UnsignedProduct([string]$Path) {
  $sig=Get-AuthenticodeSignature -LiteralPath $Path
  if($sig.Status -ne 'NotSigned' -or $sig.SignerCertificate){
    throw "Verwacht een ongetekend bestand: $Path ($($sig.Status))"
  }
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
function Assert-TrustCandidateVersion([string]$Version) {
  if ($Version -cnotmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\z' -or [version]$Version -lt [version]'2.1.0'){
    throw 'Trust vereist een stabiele kandidaat vanaf 2.1.0.'
  }
}
