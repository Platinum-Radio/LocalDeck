# LocalDeck releasebron

Deze map bevat drie releasebestanden:

1. `windows.json` is de stabiele machineleesbare updatefeed voor de LocalDeck-desktopapp.
2. `beta.json` is het afzonderlijke kanaal voor test- en prereleaseversies.
3. `releases.json` voedt de downloadpagina, bestandscontrole en statistieken per versie.

Plaats nooit handmatig een ongetest bestand in een gepubliceerde release. De normale volgorde is:

1. Rond de versie af in de canonieke `LocalDeck-Master`-map.
2. Voer `Validate-LocalDeck.ps1` uit.
3. Maak uitsluitend na expliciete goedkeuring de definitieve release met `Publish-LocalDeck.ps1 -Finalize`.
4. Onderteken de Windows-bestanden met de officiële Authenticode-uitgever zodra het certificaat beschikbaar is. Een bewust ongetekende release vereist expliciet `-AllowUnsigned`.
5. Voer vanuit de mastermap voor stabiele releases vanaf 1.2.1 `& .\LocalDeck-Website\tools\Import-FinalizedRelease.ps1 -Version <versie>` uit (zo nodig met `-AllowUnsigned`). Dit controleert beide definitieve bestanden tegen de hashes en bytegroottes in de releasemanifesten, neemt beide talen over, behoudt de geschiedenis en werkt de lokale websiteversie bij. Oudere versies worden niet overschreven.
6. Bij publicatie op de webserver: upload en verifieer eerst de nieuwe map `downloads/releases/<versie>/`; publiceer daarna pas de bijgewerkte pagina’s, catalogus en als laatste `downloads/windows.json`. Upload nooit tellers, sessies of ingediende formulieren uit `private/`.

De downloadlink loopt via `download.php`. Alleen bekende, gepubliceerde en werkelijk aanwezige bestanden worden geteld. De teller registreert een gestarte overdracht, niet een bevestigde installatie, en bewaart geen IP-adressen.

Beide website-feeds gebruiken HTTPS-downloads op LocalDeck.nl. Vanaf 1.2.1 bevat de feed ook `portable.downloadUrl`, `portable.sha256` en `portable.packageBytes` voor de ZIP. Als de officiële feed niet bereikbaar is, kan de desktopapp vanaf 1.2.1 het gekozen kanaal controleren via de officiële GitHub-releases. De app vervangt een aangepaste feed nooit door GitHub.
