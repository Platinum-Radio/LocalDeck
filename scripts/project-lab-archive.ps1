[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Archive,
  [Parameter(Mandatory)][string]$Stage,
  [Parameter(Mandatory)][string]$ProjectId,
  [Parameter(Mandatory)][string]$SnapshotId
)
# Never unpack arbitrary paths, links, global Mailpit data, or service configuration.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = [IO.Path]::GetFullPath($Stage).TrimEnd('\') + '\'
if (-not [IO.Directory]::Exists($root) -or [IO.Directory]::GetFileSystemEntries($root).Count) { throw 'Expected an empty staging directory.' }
$zip = [IO.Compression.ZipFile]::OpenRead($Archive)
try {
  $total = 0L
  if ($zip.Entries.Count -gt 60000) { throw 'Too many entries.' }
  $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach ($entry in $zip.Entries) {
    $name = $entry.FullName.Replace('\','/')
    if ($name -notmatch '^(project/|snapshot\.json$|database\.sql$)') { continue }
    if ($name.EndsWith('/')) { continue }
    $total += $entry.Length
    if ($entry.Length -gt 1GB -or $total -gt 4GB) { throw 'Archive exceeds the local preview limit.' }
    if ($name -match '[\x00-\x1f<>:"|?*]|(^|/)(\.{1,2}|)(/|$)|[. ](/|$)|(^|/)(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|/|$)' -or !$seen.Add($name)) { throw 'Invalid or duplicate archive path.' }
    $file = [IO.Path]::GetFullPath([IO.Path]::Combine($root,$name))
    if (!$file.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe archive path.' }
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$file,$false)
    if (([IO.FileInfo]$file).Length -ne $entry.Length) { throw 'Truncated file.' }
  }
  $manifest = Get-Content -LiteralPath (Join-Path $root 'snapshot.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($manifest.projectId -cne $ProjectId -or $manifest.id -cne $SnapshotId -or $manifest.schemaVersion -ne 2) { throw 'Snapshot ownership mismatch.' }
  if (![IO.Directory]::Exists((Join-Path $root 'project'))) { throw 'Project files missing.' }
  if ([bool]$manifest.includesDatabase -ne [IO.File]::Exists((Join-Path $root 'database.sql'))) { throw 'Missing or unexpected database.' }
} finally { $zip.Dispose() }
