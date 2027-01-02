function Assert-ReleaseMode([string]$Channel,[bool]$Unsigned,[string]$Version) {
  if(!$Unsigned -or $Channel -ceq 'beta'){return}
  if($Channel -ceq 'stable' -and [string]::Equals($Version,'2.0.1',[StringComparison]::Ordinal)){return}
  throw 'Een stabiele release moet digitaal ondertekend zijn, behalve de expliciete uitzondering voor 2.0.1.'
}

function Get-ManualVersion([switch]$Manual250) {
  if($Manual250){return '2.5.0'}
  return '2.4.0'
}

function Assert-ManualSource([string]$Version,$Info,[switch]$Manual240,[switch]$Manual250) {
  if([bool]$Manual240 -eq [bool]$Manual250){throw 'Kies precies één handmatige route: -Manual240 of -Manual250.'}
  $expected=Get-ManualVersion -Manual250:$Manual250
  if(![string]::Equals($Version,$expected,[StringComparison]::Ordinal) -or
     $Info.release.version -isnot [string] -or ![string]::Equals($Info.release.version,$expected,[StringComparison]::Ordinal) -or
     $Info.release.channel -cne 'stable' -or
     $Info.manualOnly -isnot [bool] -or !$Info.manualOnly -or $Info.localOnly -isnot [bool] -or $Info.localOnly -or
     !$Info.release.notes -or !$Info.release.notesEn -or
     !$Info.release.changes.Count -or !$Info.release.changesEn.Count){
    throw "Handmatige downloads vereisen de definitieve tweetalige bron van $expected."
  }
}

function Assert-Manual240Source([string]$Version,$Info) {
  Assert-ManualSource $Version $Info -Manual240
}

function Assert-FeedAllowed($Info) {
  if($Info.PSObject.Properties['manualOnly'] -and $Info.manualOnly){
    throw 'Uitsluitend handmatige downloads: de reguliere release- en Trust-route zijn geblokkeerd.'
  }
}

function Assert-ManualCommit([string]$Root,[string]$SourceCommit) {
  $head=git -C $Root rev-parse --verify HEAD
  if($LASTEXITCODE -ne 0 -or $SourceCommit -cnotmatch '^[a-f0-9]{40}\z' -or $head -cne $SourceCommit){
    throw 'Gebruik de beoordeelde broncommit van de handmatige uitgave.'
  }
  $changes=git -C $Root status --porcelain --untracked-files=normal
  if($LASTEXITCODE -ne 0 -or $changes){throw 'Gebruik een schone werkmap van de beoordeelde releasecommit.'}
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
