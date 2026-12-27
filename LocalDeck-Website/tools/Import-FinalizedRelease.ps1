[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
    [switch]$AllowUnsigned
)

# Local website source only. Never connect to the server or modify private website data.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$website = Split-Path -Parent $PSScriptRoot
$source = Join-Path (Split-Path -Parent $website) "downloads/$Version"
$release = Get-Content -Raw -LiteralPath (Join-Path $source 'release.json') | ConvertFrom-Json
$feed = Get-Content -Raw -LiteralPath (Join-Path $source 'update-feed.json') | ConvertFrom-Json
$history = @($feed.history | Where-Object version -eq $Version)
if ($release.validation -ne 'passed' -or $release.version -ne $Version -or $release.channel -ne 'stable' -or
    $feed.version -ne $Version -or $feed.channel -ne 'stable' -or $history.Count -ne 1 -or
    !$feed.notes -or !$feed.notesEn -or !@($history[0].changes).Count -or !@($history[0].changesEn).Count) {
    throw 'Geen volledig gevalideerde stabiele release met tweetalige toelichting gevonden.'
}
if ($release.signed -isnot [bool] -or $feed.signed -isnot [bool] -or $release.signed -ne $feed.signed -or
    (!$release.signed -and (!$AllowUnsigned -or $Version -cne '2.0.1')) -or ($release.signed -and $AllowUnsigned)) {
    throw 'Het ondertekeningsbeleid staat deze release niet toe.'
}
$setupName = "LocalDeck-$Version-Windows-Setup-x64.exe"
$zipName = "LocalDeck-$Version-Windows-x64.zip"
foreach ($file in @($setupName, $zipName)) {
    $expected = @($release.artifacts | Where-Object file -eq $file)
    if ($expected.Count -ne 1) { throw "Ontbrekend of dubbel releasebestand: $file" }
    $path = Join-Path $source $file
    $feedEntry = if ($file -eq $setupName) { $feed } else { $feed.portable }
    if ($expected[0].sha256 -notmatch '^[a-f0-9]{64}$' -or $expected[0].sha256 -ne $feedEntry.sha256 -or
        $feedEntry.packageBytes -ne (Get-Item -LiteralPath $path).Length -or
        (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $expected[0].sha256) {
        throw "De manifesten, SHA-256 of bestandsgrootte komen niet overeen: $file"
    }
}
if ($AllowUnsigned) {
    $verifier = Join-Path (Split-Path -Parent $website) 'scripts/qa/Test-SignedCandidate.ps1'
    & $verifier -Directory $source -AllowUnsigned | Out-Null
}
$bootstrap = Join-Path $website 'inc/bootstrap.php'
$text = [IO.File]::ReadAllText($bootstrap)
$currentVersion = [regex]::Match($text, "(?m)^const LOCALDECK_SITE_VERSION = '(\d+\.\d+\.\d+)';")
if (!$currentVersion.Success -or [version]$Version -le [version]$currentVersion.Groups[1].Value) {
    throw 'De websiteversie ontbreekt of de nieuwe release is niet nieuwer.'
}
$parameters = @{
    Version = $Version
    Channel = 'stable'
    BaseUrl = 'https://localdeck.nl'
    SetupPath = (Join-Path $source $setupName)
    ZipPath = (Join-Path $source $zipName)
    Title = $history[0].title
    TitleEn = $history[0].titleEn
    Notes = $feed.notes
    NotesEn = $feed.notesEn
    Changes = $history[0].changes
    ChangesEn = $history[0].changesEn
    Components = $feed.components
    UpdateStrategy = $feed.updateStrategy
    RuntimeChanged = $feed.runtimeChanged
    PublishedAt = [DateTimeOffset]$feed.publishedAt
    AllowUnsigned = $AllowUnsigned
}
& (Join-Path $PSScriptRoot 'Publish-WebsiteRelease.ps1') @parameters
$newText = $text.Replace($currentVersion.Value, "const LOCALDECK_SITE_VERSION = '$Version';")
[IO.File]::WriteAllText("$bootstrap.tmp", $newText, [Text.UTF8Encoding]::new($false))
Move-Item -LiteralPath "$bootstrap.tmp" -Destination $bootstrap -Force
