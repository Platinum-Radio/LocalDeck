# LocalDeck Windows-releasechecklist

## Handmatige downloads 2.2.1 voor Windows x64

Deze route levert uitsluitend bestanden voor handmatige installatie. De versiecheck is geen updatecertificering. Volg het [publicatiebeleid](../CODE_SIGNING_POLICY.md) en leg de resultaten per bestand vast in de [Windows-testmatrix](WINDOWS-TEST-MATRIX.md).

1. Gebruik de beoordeelde broncommit met geslaagde GitHub-controles en een schone werkmap. Valideer de bron, alle 14 offline pakketten en de gebundelde services. Leg de uitgevoerde tests en resterende beperkingen vast. Neem nooit de uitslagen of goedkeuring van 2.2.0 over.
2. Controleer de afzonderlijke testkopie met `scripts/qa/Test-Manual221.ps1 -Directory <staging> -SourceCommit <40-hex-commit>`. Laat de beheerder die exacte EXE en ZIP, de SHA-256-waarden, bytegroottes en testresultaten beoordelen. Gebruik na goedkeuring een nieuwe definitieve map, controleer de kopie opnieuw en deel geen bouwgegevens of testmappen.
3. Maak op GitHub een concept voor **v2.2.1** op de beoordeelde broncommit, **niet** als Latest. Voeg alleen `LocalDeck-2.2.1-Windows-Setup-x64.exe`, `LocalDeck-2.2.1-Windows-x64.zip` en `SHA256SUMS.txt` toe. Vergelijk bij alle drie de naam, lengte en SHA-256 met de gecontroleerde lokale bestanden. Meld dat de programma’s niet zijn ondertekend, dat Windows ze kan blokkeren en welke tests nog ontbreken. Publiceer nooit over een bestaande tag heen.
4. Controleer de gepubliceerde GitHub-release en beide openbare downloadlinks. Toon de handmatige uitgave pas op LocalDeck.nl als de gecontroleerde bestanden overeenkomen. Controleer startpagina, downloads en updates in vijf talen. Laat het actuele versienummer naar een daadwerkelijk verkrijgbare versie verwijzen.
5. Controleer `https://localdeck.nl/api/version.php`: uitsluitend `schemaVersion` (getal 1) en `version` (versietekst), bijvoorbeeld `{"schemaVersion":1,"version":"2.2.1"}`. Geen pakketlinks of installatieopdrachten. Test de knop en de afzonderlijke keuze om de officiële downloadpagina te openen. Controleer dat GitHub Latest, stabiele en bètafeeds en de ondertekende updategegevens voor oudere clients ongewijzigd zijn.
6. Bij een afwijking: stop de publicatie, verberg het foutieve aanbod en controleer opnieuw welke versie werkelijk beschikbaar is. Laat een gewijzigde bestandsset opnieuw beoordelen.

## Handmatige downloads 2.2.0 voor Windows x64

Deze eenmalige route geldt uitsluitend na expliciete beoordeling en samenvoeging van het [publicatiebeleid](../CODE_SIGNING_POLICY.md) en de [exacte bestanden](manual-220.json). De normale publicatiescripts en handtekeningcontroles blijven ongewijzigd.

1. Controleer de groene GitHub-controles voor zowel de broncommit als de samengevoegde beleidswijziging. Vergelijk de resultaten van de 243 lokale tests met het interne verslag. Noteer dat de volledige schone Windows-matrix ontbreekt. Keur geen herbouw of vervangende bestanden goed.
2. Controleer de afzonderlijke testkopie met `scripts/qa/Test-Manual220.ps1 -Directory <testkopie>`. Archiveer uitsluitend de ongewijzigde EXE, ZIP en SHA256SUMS.txt in een nieuwe definitieve map. Hercontroleer daar dezelfde drie bestanden. Deel geen privérapporten, testmappen of bouwgegevens.
3. Maak een GitHub-concept voor v2.2.0 op de exacte **broncommit** in het record. Gebruik niet het label Latest. Controleer vóór publicatie alle drie geüploade bestanden op naam, bytegrootte en SHA-256. Beschrijf de handmatige installatie, de ontbrekende ondertekening en de beperkingen van de tests. Overschrijf geen bestaande tag of release.
4. Controleer beide openbare assets, hun hashes en de versiegebonden links. Toon op LocalDeck.nl alleen de gecontroleerde GitHub-links in de afzonderlijke sectie voor handmatige downloads. Controleer na synchronisatie de startpagina, downloads en updates in vijf talen.
5. Controleer dat de stabiele en bètafeeds, GitHub Latest en de bestaande terugzetmogelijkheden niet veranderd zijn. Publiceer geen updatebewijs of unsigned updatefeed. Bij een afwijking: stop en trek het betrokken handmatige aanbod terug.

## Verplicht vóór een reguliere publieke uitgave

1. Een officiële stabiele uitgave (behalve de hieronder beschreven uitzondering voor 2.0.1) moet een geldige Authenticode-handtekening hebben. Gebruik na toelating de vertrouwde GitHub/SignPath-route uit `CODE_SIGNING_POLICY.md`, of gebruik een eigen publiek vertrouwd RSA-codecertificaat via `CSC_LINK` en waar nodig `CSC_KEY_PASSWORD`.
2. Test dezelfde definitieve NSIS-installer en uitpak-ZIP op schone Windows 11 24H2-, 25H2- en 26H2-installaties voor x64. Houd Windows op ARM64 (waaronder 26H1) en Windows 10 22H2 met ESU apart als compatibiliteitsproeven. Zie de [Windows-testmatrix](WINDOWS-TEST-MATRIX.md).
3. Voer `scripts\Test-SignPathReadiness.ps1` uit en controleer alle componentversies, vaste bronlinks, bron- en distributiehashes en licenties.
4. Publiceer uitsluitend de EXE-installer en uitpakbare map-ZIP via HTTPS.
5. Laat `Publish-LocalDeck.ps1` de HTTPS-updatefeed, installer-SHA-256, uitgever en beschikbare rollback automatisch vastleggen.
6. Test app-modus, Windows-servicemodus, UAC, verwijderen, herstel en rollback.
7. Test installatie met bezette standaardpoorten en zonder bestaande PHP-, MySQL- of XAMPP-installatie te wijzigen.
8. Controleer `runtime-packages\runtime-sources.json`, `THIRD-PARTY-NOTICES.md` en alle vereiste licentieteksten.
9. Maak vóór updates een kopie van configuratie, projectenmetadata en databases.
10. Publiceer privacybeleid, ondersteuningsadres en kwetsbaarhedenbeleid.
11. Controleer SmartScreen en Smart App Control op een schone Windows 11-installatie met exact dezelfde installer- en ZIP-hashes als de publieke download. Ook een geldige handtekening garandeert niet direct opgebouwde SmartScreen-reputatie.
12. Test alle gebruikte PHP-versiepools, Git-worktrees, webbeheer, MCP/CLI en LAN-delen met Windows Firewall actief.
13. Maak SHA-256-waarden en releasefeeds pas nadat alle signingstappen zijn afgerond; ondertekenen wijzigt het bestand.
14. Controleer bij ondertekende builds dat `Get-AuthenticodeSignature` voor ieder verplicht eigen uitvoerbaar bestand `Valid` toont, met de verwachte uitgever en een geldige tijdstempel.
15. Bewaar per verplichte Windows-rij OS-build, schermschaal, testtijd, tester, artifact-hashes, Authenticode-uitgever en SmartScreen-uitkomst bij het releasearchief.

## Eenmalige uitzondering voor 2.0.1

Alleen de stabiele versie 2.0.1 is met expliciete maintainergoedkeuring ook zonder ondertekenaar toegestaan. Gebruik PowerShell 7 met `-AllowUnsigned` zonder uitgeversnaam. Voor toekomstige stabiele versies blijft ondertekening verplicht.

1. Controleer met `scripts\Test-ReleaseReadiness.ps1 -AllowUnsigned` de omgeving. Met `Publish-LocalDeck.ps1 -PrepareCandidate -AllowUnsigned -DownloadBaseUrl https://localdeck.nl/downloads/releases/2.0.1` is een interne test mogelijk. Publiceer nooit vanuit de werkmap.
2. Bouw na review vanuit een schone checkout van de goedgekeurde commit met de offline pakketten. Gebruik voor de definitieve lokale bouw `-Finalize` in plaats van `-PrepareCandidate`. Dit uploadt niets. Controleer de bestanden uit `downloads\2.0.1` ook met `scripts\qa\Test-SignedCandidate.ps1 -Directory downloads\2.0.1 -AllowUnsigned`. De installer en de app uit de ZIP moeten beide exact `NotSigned` melden.
3. Voer de verplichte Windows-matrix uit met diezelfde hashes. Leg de resultaten vast. Publiceer pas daarna de twee bestanden en SHA256SUMS.txt op GitHub en de website. Controleer naam, lengte, SHA-256, versiegeschiedenis en de EXE- en ZIP-links in de stabiele HTTPS-feed. Een nieuwe build vereist nieuwe testresultaten.
4. Meld zichtbaar dat Windows de bestanden kan blokkeren. Gebruik `signed: false`, zonder ongetekende rollbacklink. Laat de voorkeur voor uitsluitend ondertekende updates ongemoeid.

## SignPath Foundation-route

Na goedkeuring door SignPath gelden aanvullend:

1. Alleen een onveranderlijke `v*`-tag op de beschermde hoofdbranch mag de signingworkflow starten.
2. De volledige kandidaat wordt op een GitHub-hosted Windows-runner uit de openbare bron, het bevroren lockbestand en de vastgezette runtimebronnen gebouwd.
3. Het ongetekende artifact wordt eerst als GitHub Actions-artifact opgeslagen en daarna via de officiële, op commit vastgezette SignPath-action ingediend.
4. Origin verification, de ingestelde artifact configuration en handmatige releasegoedkeuring zijn verplicht.
5. SignPath-credentials zijn uitsluitend GitHub Actions-secrets en zijn nooit beschikbaar voor pull requests vanuit forks.
6. Het ontvangen artifact wordt opnieuw op Authenticode, publisher, tijdstempel, malware en werking gecontroleerd.

Zie `docs\SIGNPATH-ONBOARDING.md` voor de externe aanvraag- en configuratiestappen.

## Interne voorbereiding (geen publicatie)

Gebruik PowerShell 7 op Windows x64, met Visual C++ x64 al geïnstalleerd en de gecontroleerde offline pakketten aanwezig:

```powershell
.\Validate-LocalDeck.ps1
.\scripts\qa\Test-NativeCandidate.ps1
```

De tweede opdracht gebruikt nieuwe lokale testmappen en testpoorten. De opdracht controleert onder meer twee gelijktijdige phpMyAdmin-installaties. Deel alleen het gecontroleerde rapport, nooit de testmappen met lokale sleutels en databases. Deze tests vervangen de [Windows-testmatrix](WINDOWS-TEST-MATRIX.md) niet.

## Na ondertekening door SignPath

Controleer de herkomst en bevestig het volledige certificaatonderwerp onafhankelijk bij SignPath. Gebruik de ongewijzigde bestanden uit dezelfde goedgekeurde build. De ondertekende app moet al in de installer en ZIP zitten; genereer de integriteitslijst pas na ondertekening van de app.

```powershell
.\scripts\qa\Test-SignedCandidate.ps1 -Directory $artifactMap -Publisher $bevestigdCertificaatOnderwerp
```

Deze controle valideert de installer en de app uit de ZIP, de mapstructuur, drie integriteitshashes en de veertien pakketten. Ze start niets, uploadt niets en geeft bij succes beide SHA-256-waarden terug. Controleer daarnaast de geïnstalleerde app, eventuele eigen helpers en alle verplichte Windows-rijen. Archiveer de meetresultaten met deze exacte hashes. Elke wijziging van de bestanden maakt die resultaten ongeldig.

De bestaande lokale CSC-route van `Publish-LocalDeck.ps1` bouwt opnieuw. Gebruik die **niet** om SignPath-uitvoer te publiceren. Bind de feed en vrijgave na goedkeuring aan de geverifieerde bestanden uit GitHub Actions.
