# Windows-testmatrix

### Handmatige uitgave 2.4.0

Volg de [handmatige checklist](RELEASE-CHECKLIST.md). Leg voor de exacte EXE en ZIP per Windows-rij en scenario vast: geslaagd, mislukt of niet getest, met de gegevens van punt 12. Een lokale proef met de CLI controleert de mapmodus, niet de interface, installatie, SmartScreen, Smart App Control of Windows-servicemodus. Ontbrekend bewijs blijft **niet getest** en moet expliciet worden beoordeeld en vermeld. De vinkjes hieronder zijn geen resultaten.

Gebruik voor punten 9 en 10 van de algemene matrix dezelfde handmatige controles als hieronder voor 2.2.1, maar uitsluitend met de bestanden, hashes en resultaten van 2.4.0. Controleer dat de handmatige versiecheck na publicatie alleen `{"schemaVersion":1,"version":"2.4.0"}` ontvangt. Laat Windows-beveiliging actief. Er is geen toestemming om andere versies ongetekend uit te brengen.

### Handmatige uitgave 2.2.1

Gebruik de [handmatige checklist](RELEASE-CHECKLIST.md). Onderstaande punten zijn testinstructies, geen geslaagde resultaten. Leg per exacte EXE en ZIP vast welke Windows-omgevingen werkelijk zijn getest. Markeer ontbrekend bewijs als niet getest en vermeld de beperkingen bij de beoordeling. Voor 2.2.1 gelden bij punten 9 en 10 van de algemene checklist deze controles:

- Controleer de SHA-256 van beide downloads, de 14 runtimepakketten en de status `NotSigned` van de installer en LocalDeck.exe. Noteer waarschuwingen of blokkades; schakel geen Windows-beveiliging uit.
- Controleer zonder op de knop te drukken dat bij opstarten, op de achtergrond en na een upgrade met oude voorkeuren geen updatecheck start.
- Test **Check voor updates** met een gelijke, oudere en nieuwere versie en met een onbereikbaar endpoint of ongeldige JSON. Verwacht alleen een vergelijking met het nummer van `https://localdeck.nl/api/version.php`. Een fout is geen bewijs dat de installatie actueel is.
- Controleer dat alleen een afzonderlijke gebruikersactie bij een nieuwere versie de officiële pagina `https://localdeck.nl/downloads.php` in de browser opent. De app mag geen pakket ophalen, uitvoeren of installeren. Controleer dat geen URL uit de versierespons wordt geopend.

### Eerdere vrijgaven en reguliere matrix

Een publieke LocalDeck-versie mag pas worden vrijgegeven nadat alle verplichte rijen op een schone x64-installatie zijn uitgevoerd. De testresultaten horen bij het releasearchief en vermelden exact dezelfde EXE- en ZIP-hashes als de uiteindelijke downloads.

**Eenmalige vrijgave 2.1.0:** uitsluitend voor het [gepubliceerde x64-bestandspaar](../UPDATES.md) is afzonderlijk toestemming gegeven om zonder de schone Windows-tests en Authenticode uit te brengen. Het ondertekende Trust-bewijs vermeldt `windowsTested: false`. Deze toestemming geldt niet voor een herbouw of volgende versie.

## Windows x64

De vinkjes geven aan wat moet worden getest, niet wat al is geslaagd. Test beide pakketten als standaardgebruiker op afzonderlijke, schone Windows-installaties of herstelde basisimages. Een bestaande ontwikkel-pc of Windows Server-runner is aanvullend en telt niet als schone Windows 11-installatie.

| Omgeving | Installatie | Map/ZIP | App-modus | Windows-services | SmartScreen/handtekening | Verplicht |
|---|---:|---:|---:|---:|---:|---:|
| Windows 11 24H2 x64, standaardgebruiker | ✓ | ✓ | ✓ | ✓ | ✓ | Ja |
| Windows 11 25H2 x64, standaardgebruiker | ✓ | ✓ | ✓ | ✓ | ✓ | Ja |
| Windows 11 26H2 x64, standaardgebruiker | ✓ | ✓ | ✓ | ✓ | ✓ | Ja |
| Windows 10 22H2 x64 met ESU, standaardgebruiker | ✓ | ✓ | ✓ | ✓ | ✓ | Compatibiliteit |
| Windows 11 actuele Insider-build | — | ✓ | ✓ | — | ✓ | Aanbevolen |

## Windows ARM64 — afzonderlijke compatibiliteitsproef

Test op ARM64-hardware, waaronder geschikte [Windows 11 26H1-apparaten](https://learn.microsoft.com/en-us/windows/whats-new/windows-11-version-26h1). Houd de resultaten voor x64 onder emulatie en een eventuele native ARM64-build uit elkaar. Noteer de architectuur van Windows, de app en de gebruikte services. Test ook de servicewrapper, alle PHP-versies, MySQL en de keuze van het updatepakket. Gebruik de lijst hieronder per configuratie.

Een ARM64-proef vervangt geen x64-rij en is geen voorwaarde voor de x64-uitgave. Claim geen ARM64-ondersteuning zonder een afzonderlijk geslaagde proef.

## Controles per omgeving

1. Installeren of uitpakken in een pad met spaties en Unicode.
2. Starten zonder consolevenster en zonder account, activatie of internet.
3. Alle zes services afzonderlijk en gezamenlijk starten en stoppen.
4. `localhost`, `127.0.0.1`, een nieuw `.localhost`-project en optioneel een `.test`-project openen.
5. phpMyAdmin zonder extra login openen, database maken, gebruiker met beperkte rechten maken en back-up herstellen.
6. Mailbeheer openen, testmail versturen, taggen, `.eml` downloaden en kwaliteitscontroles uitvoeren.
7. App-modus afsluiten en vaststellen dat processen stoppen; servicemodus herstarten na Windows-login.
8. Product Doctor, supportbundel en volledige werkruimte-export/herstel uitvoeren.
9. SHA-256 van alle 14 runtimepakketten, installer en ZIP controleren; Authenticode van de installer en `LocalDeck.exe` uit de ZIP moet geldig zijn. Alleen voor de expliciet ongetekende 2.0.1 moeten beide exact `NotSigned` melden. Leg eventuele blokkades vast; schakel geen beveiliging uit.
10. Updatepopup, downloadcontrole en rollbackfeed testen met een interne HTTPS-testfeed.
11. Het dashboard controleren op 100%, 125% en 150% Windows-schaal bij minimaal 1366×768 en 1920×1080.
12. Bij ieder resultaat OS-build, schaal, testtijd, tester, EXE/ZIP-SHA-256, Authenticode-uitgever en SmartScreen-uitkomst vastleggen.

`scripts\Test-ReleaseReadiness.ps1` automatiseert de lokale pakket- en omgevingscontroles. `Validate-LocalDeck.ps1` blijft de verplichte bron- en runtimevalidatie.
