function Assert-ReleaseArchive($archive,[string]$folder,$manifest) {
  function Entry([string]$Name){
    $file=$archive.GetEntry("$folder/$Name")
    if(!$file -or $file.Length -le 0){throw "Ontbrekend of leeg: $Name"}
    return $file
  }
  function Read-EntryJson([string]$Name){
    $file=Entry $Name
    if($file.Length -gt 1MB){throw "Te groot: $Name"}
    $reader=[IO.StreamReader]::new($file.Open())
    try{return ($reader.ReadToEnd() | ConvertFrom-Json)}finally{$reader.Dispose()}
  }
  function Assert-EntryHash([string]$Name,[string]$Expected){
    $stream=(Entry $Name).Open()
    try{
      if($Expected -notmatch '^[a-f0-9]{64}$' -or (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $Expected){
        throw "SHA-256 wijkt af: $Name"
      }
    }finally{$stream.Dispose()}
  }
  $seen=@{}
  foreach($file in $archive.Entries){
    $path=$file.FullName
    if(!$path.StartsWith("$folder/",[StringComparison]::Ordinal) -or
       $path -match '[:\\\x00-\x1f]|//|[. ](?:/|$)|(^|/)(?:con|prn|aux|nul|com\d|lpt\d)(?:[./]|$)' -or
       (($file.ExternalAttributes -band 0x400) -or (($file.ExternalAttributes -shr 16) -band 0xF000) -eq 0xA000)){
      throw "Ongeldige ZIP-vermelding: $path"
    }
    $relative=$path.Substring($folder.Length+1)
    $key=$relative.TrimEnd('/')
    if($seen.ContainsKey($key)){throw "Dubbele vermelding: $relative"}
    $seen[$key]=$true
    if($relative -match '^(runtime|data)(/|$)|^websites/.+|(^|/)(state\.json|secrets\.json|web-control-token\.txt|\.env|.*\.(pfx|key|pem))$'){
      throw "Lokale gegevens in ZIP: $relative"
    }
  }
  $marker=Read-EntryJson 'localdeck-folder.json'
  if(!$archive.GetEntry("$folder/websites/") -or $marker.schemaVersion -ne 1 -or $marker.mode -ne 'folder' -or
     $marker.runtimeDirectory -ne 'runtime' -or $marker.projectsDirectory -ne 'websites'){throw 'Mapmodus ontbreekt of wijkt af.'}

  $integrity=Read-EntryJson 'resources/installer/app-integrity.json'
  if($folder -match '^LocalDeck-(\d+\.\d+\.\d+)-Windows-x64$' -and [version]$Matches[1] -ge [version]'2.2.0'){
    $items=@($archive.Entries | Where-Object { !$_.FullName.EndsWith('/') } | ForEach-Object { $_.FullName.Substring($folder.Length+1) } |
      Where-Object { $_ -notin 'localdeck-folder.json','LEESMIJ-README.txt','resources/installer/app-integrity.json' })
    if($items.Count -lt 20 -or $items.Count -ne @($integrity.PSObject.Properties).Count){throw 'Onvolledige Trust 2.0-inventaris.'}
    foreach($part in $items){Assert-EntryHash $part $integrity.PSObject.Properties[$part].Value}
  }
  foreach($part in 'LocalDeck.exe','resources/app.asar','resources/installer/apply-folder-update.ps1'){
    Assert-EntryHash $part $integrity.PSObject.Properties[$part].Value
  }
  $packages='resources/installer/packages'
  $embedded=Read-EntryJson "$packages/offline-runtime.json"
  if($manifest.packages.Count -ne 14 -or $embedded.packages.Count -ne 14){throw 'Onvolledige runtime.'}
  foreach($expected in $manifest.packages){
    $item=@($embedded.packages | Where-Object id -eq $expected.id)
    if($item.Count -ne 1 -or $item[0].name -cne $expected.name -or $item[0].version -ne $expected.version -or
       $item[0].sha256 -ne $expected.sha256 -or (Entry "$packages/$($expected.name)").Length -ne $expected.bytes){
      throw "Runtime wijkt af van bron: $($expected.id)"
    }
    Assert-EntryHash "$packages/$($expected.name)" $expected.sha256
  }
  return (Entry 'LocalDeck.exe')
}
