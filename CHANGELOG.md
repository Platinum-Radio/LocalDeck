# Changelog

## 2.5.0 — Je lokale werkruimte

- Zoek op projectnaam, adres, PHP-versie of database en blader door de resultaten zonder je filters te verliezen.
- Open een lege websitemap zonder eerst een indexbestand aan te maken. De tijdelijke welkomstpagina schrijft niets in je map. De configuratiecontrole van Apache helpt andere websites bereikbaar te houden.
- LocalDeck controleert op beschadigde gegevens en gelijktijdige wijzigingen voordat het de werkruimte opslaat. De herstelkopie van de instellingen bevat geen websitebestanden of databases. Maak daarvan vóór de overstap een aparte back-up.
- LocalDeck doet minder werk bij het opstarten en op de achtergrond. Veelvoorkomende fouten krijgen duidelijkere meldingen in het Nederlands en Engels.
- Via **Check voor updates** vergelijk je alleen versienummers. Voor de nieuwste EXE of ZIP ga je naar [LocalDeck.nl](https://localdeck.nl/downloads.php?lang=nl) en voltooi je de menscontrole. De Windows-bestanden zijn niet ondertekend. Controleer de SHA-256 vóór gebruik.

## 2.4.0 — Workspace Edition

- De compacte werkruimte brengt je websites, favorieten, adressen en servicestatus bij elkaar. Kies zelf Nederlands of Engels.
- Kies per website een PHP-versie, controleer de compatibiliteit en probeer instellingen tijdelijk met PHP Manager 2.0. Meegeleverd: PHP 8.2.37, 8.3.38, 8.4.29, 8.5.14 en 8.6.1.
- Plan PHP-scripts per project. Cronjobs draaien alleen zolang LocalDeck actief is, ook in het systeemvak. Bij volledig afsluiten stopt de planner.
- Installeer toepassingen in een nieuw of bestaand project. Optionele cataloguscontroles staan los van de knop **Check voor updates** voor het programma zelf.
- Gebruik voor de overstap vanaf 2.2.1 een afzonderlijke back-up van websites en databases. Pak de ZIP uit in een nieuwe map en controleer je projecten voordat je de oude installatie opruimt.

Handmatige, niet-ondertekende Windows x64-downloads. Vergelijk de SHA-256 met de gepubliceerde waarde voor het gekozen bestand. Een overeenkomende hash vervangt geen uitgevershandtekening.

## 2.2.1 — Zelf controleren op updates

- Klik op **Check voor updates** om het geïnstalleerde versienummer te vergelijken met dat op LocalDeck.nl. De app controleert niet bij het opstarten of op de achtergrond.
- Is er een nieuwere versie? Dan kun je zelf de [officiële downloadpagina](https://localdeck.nl/downloads.php) openen in je browser. LocalDeck downloadt of installeert zelf geen updates.
- De versiecheck geeft geen oordeel over een bestand of uitgever. Controleer de SHA-256 van de gekozen versie. Windows kan niet-ondertekende bestanden blokkeren.

Kies **v2.2.1** op [GitHub Releases](https://github.com/Platinum-Radio/LocalDeck/releases), niet het label Latest dat oudere clients gebruiken. Maak eerst een back-up van websites en databases, stop de services en sluit LocalDeck af via het systeemvak. Start de EXE of pak de ZIP uit in een nieuwe, beschrijfbare map.

## 2.2.0 — LocalDeck Trust 2.0 · releasekandidaat

- Dubbele serviceopdrachten worden samengevoegd. Voortgang is zichtbaar tijdens starten en stoppen.
- Lokaal HTTP zonder certificaatvraag tijdens installatie. Vertrouwd HTTPS is optioneel via Websites. Bestaande certificaten blijven staan.
- Automatische lokale controle van alle geïnventariseerde Windows-bestanden; online vergelijking met de vrijgavehandtekening is apart zichtbaar.
- Ondertekende intrekkingslijst voor nieuwe downloads, herstel en terugzetten. Updates vallen bij een ongeldige lijst stil; offline projecten blijven bereikbaar.
- Herstel na bevestiging vanuit een gecontroleerd pakket. De ZIP kan losse programmabestanden herstellen. De installatieversie opent de installer.
- Terug naar de vastgelegde vorige versie met een werkruimteback-up. Databases krijgen geen automatische schema-downgrade.
- Verificatiecentrum in vijf talen; apart MSIX-haalbaarheidsonderzoek, nog geen Store-uitgave.

Geen publieke goedkeuring, Windows-certificaat of hergebruik van de eenmalige uitzondering voor 2.1.0.

## 2.1.0 — LocalDeck Trust · 27 december 2026

[Download voor Windows x64: installeren met de EXE of de ZIP uitpakken](https://github.com/Platinum-Radio/LocalDeck/releases/tag/v2.1.0). Maak eerst een back-up van je websites en databases. De [SHA-256-waarden](UPDATES.md) horen bij deze twee bestanden en het Trust-bewijs.

De beheerder heeft uitsluitend dit bestandspaar vrijgegeven zonder Authenticode en zonder de volledige Windows-testmatrix. Op de Windows 11 26H2-ontwikkelcomputer slaagden 214 automatische tests. Schone installaties op 24H2, 25H2 en 26H2, SmartScreen en Smart App Control zijn niet geverifieerd.

- Het Updatecentrum controleert de releasehandtekening met de ingebouwde publieke sleutel.
- Verkeerde versies, vervalste updates en verlopen goedkeuringen worden geweigerd.
- LocalDeck controleert bestandsgrootte en SHA-256 voor zowel de installatie als de ZIP.
- Controleer een gedownload bestand op de website zonder het te uploaden.
- LocalDeck Trust staat los van een Windows-uitgeverscertificaat.

## 2.0.1 — Windows x64

Op de Windows 11 26H2-ontwikkelcomputer slaagden 194 automatische tests. Installatie op schone Windows 11-systemen (24H2, 25H2 en 26H2), SmartScreen en Smart App Control zijn niet geverifieerd. De [SHA-256-waarden](UPDATES.md) horen bij de x64-bestanden. ARM64 is niet getest.

- De minimumafmetingen van het venster houden rekening met de Windows-taakbalk en beeldschermschaal.
- LocalDeck Connect opent na aanmelding van de koppeling de wizard voor PHP, WordPress, Laravel of Symfony. Een link maakt zelf geen project aan.
- De Werkbank en capsule-export maken nieuwe bestanden exclusief aan. LocalDeck controleert bestandstype, identiteit en grootte bij het lezen van onderhoudsmarkeringen, projectmanifesten en uitrolgeschiedenis.
- Het dashboard bewaart alleen de weergavekeuze, het thema en favorietmarkeringen met een afgeleide sleutel. Bestaande favorieten worden automatisch omgezet.
- phpMyAdmin krijgt een eigen Windows OPcache per PHP-map, los van FastCGI. Hierdoor kan phpMyAdmin starten naast een tweede LocalDeck-installatie op andere poorten. Dezelfde instelling geldt voor de Windows-service.
- Het Updatecentrum en de pop-up tonen beide versies wanneer de lokale installatie nieuwer is dan het gekozen kanaal. De oudere pakketsamenstelling wordt dan niet meer bij de geïnstalleerde versie getoond.
- De releasecontrole vergelijkt de 14 pakket-ID's met de vastgelegde bronlijst. De serverpakketten zelf zijn niet gewijzigd.
- De bouwafhankelijkheden voor HTTP-caching, HTTP-verzoeken en versiecontrole zijn bijgewerkt.
- De installer en de app in de ZIP van 2.0.1 zijn niet digitaal ondertekend. Windows kan deze bestanden blokkeren. Vergelijk de volledige SHA-256 op de downloadpagina. De instelling voor uitsluitend ondertekende updates blijft van kracht.

## 2.0.0 — Nieuwe werkruimte voor Windows x64 (26 december 2026)

- Het dashboard toont websitevoorbeelden, favorieten en verplaatsbare grafieken van de actieve services. Met Ctrl+K zoek je ook in de Werkbank.
- Het websiteoverzicht meldt ontbrekende mappen. De prullenbak bewaart bij zelfstandige websites de bestanden, certificaten en een kopie van de gekoppelde database. De actieve database blijft behouden. Definitief verwijderen is een aparte keuze.
- Met versleutelde `.localdeck`-capsules en aparte test- en acceptatieomgevingen kun je wijzigingen buiten de oorspronkelijke website uitproberen. SQL uit andere installaties wordt alleen offline uitgepakt.
- Website Studio heeft tabbladen, syntaxcontrole en voorbeelden op verschillende schermformaten. De WordPress-gereedschappen controleren herstelpunten vóór updates en bieden een tijdelijke onderhoudsmodus.
- Database Studio toont tabellen en relaties, vergelijkt schema's en ondersteunt bewerkingen met voorafgaande back-up voor geschikte InnoDB-tabellen.
- De servermonitor toont HTTP-verkeer per website en serverbrede MySQL-tijden. Doctor Pro controleert poorten en kan de laatste eigen poortwijziging binnen dezelfde sessie terugdraaien.
- Proefuitrol voor SFTP, FTPS, Plesk, DirectAdmin en GitHub vergelijkt bestanden en bewaart lokale controlepunten zonder bestanden te publiceren.
- Het Updatecentrum toont pakketversies en SHA-256-controles. Webbeheer gebruikt per poort een eigen cookie.
- Eén volledige versie, als installatie-EXE en als uitpak-ZIP. De 14 offline pakketten zijn ongewijzigd ten opzichte van 1.2.1. Extra servers, Docker Desktop en lokale AI via Ollama zijn optioneel en niet meegeleverd.

## 1.2.1 — Apache en updateherstel (2 december 2026)

- Bij het starten of herstellen zet LocalDeck een afwijkende, door LocalDeck beheerde Apache-luisterpoort weer gelijk aan de dashboardinstelling. Eigen adres- en protocolregels blijven behouden.
- PHP FastCGI krijgt een aparte Windows-opcodecache per runtimemap. Een tweede LocalDeck-installatie op andere poorten kan PHP nu starten zonder de bestaande installatie te stoppen.
- Bij uitval van de officiële updatefeed gebruikt het Updatecentrum de officiële GitHub-releases voor hetzelfde kanaal. Een ongeldige manifestinhoud wordt niet genegeerd en een eigen feed wisselt niet van bron.
- De mapversie herkent een verse ZIP-installatie, kiest bij een update een gecontroleerde ZIP en toont de download in Verkenner zonder de actieve map te overschrijven. De installatieversie gebruikt de EXE. Beide controleren de SHA-256; ingesteld handtekeningbeleid blijft gelden.
- De laatst gecontroleerde status blijft zichtbaar na het sluiten van de melding. Het Updatecentrum vermeldt wanneer GitHub de bron is.
- Alle 14 offline runtimepakketten zijn ongewijzigd ten opzichte van 1.2.0.

## 1.2.0 — Moderne Windows-release (21 november 2026)

- De desktopbasis is vernieuwd naar Electron 45.4.1, React 19.3.1, Vite 8.3.8 en TypeScript 7.0.2.
- Het Updatecentrum toont voortaan de pakketgrootte, gekozen updatestrategie, impact op de serverruntime en ieder bijgewerkt onderdeel.
- Alle app-afhankelijkheden zijn opnieuw vastgezet en gecontroleerd; `pnpm audit` rapporteert geen bekende kwetsbaarheden.
- GitHub voert bij iedere wijziging naast typechecks en 70 tests ook een afhankelijkheidsaudit en uitgebreide CodeQL-analyse uit.
- De interface is verder verfijnd voor compacte 1280×720-schermen, gangbare laptops, 1080p, ultrawide en 4K; toetsenbordfocus en beperkte animatie worden beter ondersteund.
- De zijbalk gebruikt nu altijd het echte versienummer uit de applicatiestatus in plaats van vaste tekst.
- De updatefeed bevat machineleesbare componentinformatie, runtime-impact en pakketgrootte en blijft iedere download met SHA-256 controleren.
- De ingebouwde serverstack is opnieuw gecontroleerd en blijft actueel: Apache 2.4.71, PHP 8.2.36/8.3.37/8.4.28/8.5.13/8.6.0, MySQL 8.4.13 LTS, phpMyAdmin 5.2.3, Mailpit 1.34.0, Redis 8.10.3 en Composer 2.11.2.
- De EXE-installatie en uitpak-ZIP worden vanuit exact dezelfde gecontroleerde kandidaat gebouwd en gepubliceerd op LocalDeck.nl en GitHub.

## 1.1.0 — Officiële Windows-release (21 november 2026)

- Offline runtime bijgewerkt naar Apache 2.4.71, PHP 8.2.36/8.3.37/8.4.28/8.5.13, MySQL 8.4.13 LTS, Mailpit 1.34.0 en Composer 2.11.2.
- PHP 8.6.0 is als vijfde, per project selecteerbare runtime toegevoegd; PHP 8.5 blijft voorlopig de compatibiliteitsstandaard.
- De verouderde Redis 5 Windows-fork is vervangen door de onderhouden Redis for Windows 8.10.3 MSYS2-build, inclusief de vereiste runtime-DLL's.
- LocalDeck-broncode is nu onder Apache-2.0 gepubliceerd met een NOTICE, bijdragebeleid en expliciete licentiemetadata.
- Openbaar code-signingbeleid, maintainerrollen en een SignPath Foundation-onboardingdossier toegevoegd.
- Alle 14 offline runtimebronnen zijn vastgezet op exacte versies, HTTPS-adressen, bestandsgroottes, SHA-256-waarden, licenties en broncodelinks.
- Dynamische `latest`-downloadlinks zijn uit het runtimevoorbereidingsproces verwijderd.
- Nieuwe Windows GitHub Actions-controle gebruikt een bevroren pnpm-lock, minimale rechten en op commit vastgezette Actions.
- CODEOWNERS, pull-requestcontrole, Dependabot en een automatische SignPath-readinesscontrole toegevoegd.
- Het versiebeheer bevat een door CODEOWNERS beschermd SignPath-bronbeleid dat alleen GitHub-hosted runners toestaat en herstarts van signing-builds weigert.
- De privacy- en third-partyteksten beschrijven nu precies welke netwerkacties bestaan en onder welke licenties de gebundelde onderdelen worden verspreid.
- Automatische updatecontrole staat voor nieuwe installaties standaard uit en kan bewust in Instellingen worden aangezet.
- De afzonderlijke LocalDeck-websitebron bevat een tweetalige code-signingpagina en duidelijke, nog niet als actief gepresenteerde SignPath-status.
- De volledige gebruikscontrole beoordeelt nu ook opslaglocatie, schrijfrechten, vrije ruimte, back-upbeleid, updateherstel, LAN-delen en ondertekening.
- Atomische updates maken vóór de download automatisch een volledig werkruimteherstelpunt met actuele databaseback-ups.
- Supportbundels bevatten alleen minimale systeeminformatie en aantoonbaar geschoonde logs; privacyregressies worden automatisch getest.
- De Windows-uninstaller bewaart websites, databases, back-ups en certificaten standaard en verwijdert gegevens alleen na een afzonderlijke waarschuwing.
- De officiële distributie bestaat voortaan exact uit één installatie-EXE en één ZIP om uit te pakken; er wordt geen losse portable EXE meer gebouwd.
- Nieuw Updatecentrum in de hoofdnavigatie toont huidige en beschikbare versies, tweetalige wijzigingen, versiegeschiedenis, updatekanaal, controlestatus, veilige download en rollback; LocalDeck.nl en de stabiele/bètafeeds gebruiken hetzelfde updateschema.

## 1.1.0-test.1 — Publieke Windows-testversie

- Nieuwe eenvoudige en geavanceerde interfacemodus.
- Projectwerkplek voor website, database, mail, snapshots, debug en herstel.
- Slimme wizard voor nieuwe websites, bestaande mappen en Git-projecten.
- LocalDeck Fix en een samengevoegde Debug Inbox.
- Automatische projectinrichting met PHP, MySQL, HTTPS, Project Capsule en IDE-configuratie.
- Testkopieën, tijdelijke LAN-deellinks en verbeterde Nederlands/Engelse teksten.
- Responsieve vensterindeling voor gangbare Windows-schermresoluties.
- Windows-pakketten bevatten geen Vite-, esbuild- of Rollup-buildtools meer; alleen de benodigde Nederlandse en Engelse Electron-talen worden opgenomen.
- MySQL-, Redis- en Apache-archieven gebruiken een gecontroleerd runtime-only profiel zonder symbolen en SDK-bestanden; phpMyAdmin bevat alleen de benodigde Nederlandse en Engelse talen.
- De compacte offline runtime blijft volledig ingebouwd en wordt bij iedere validatie op vereiste bestanden, SHA-256 en uitgesloten ballast gecontroleerd.
- De testversie gebruikt een apart bèta-updatekanaal, zodat de stabiele 1.0-feed ongewijzigd blijft.
- Een nieuwe tweetalige updatepagina op LocalDeck.nl en `UPDATES.md` op GitHub tonen de belangrijkste wijzigingen per versie.

## 1.0.0 — Eerste publieke Windows-release

- Installer, portable EXE, uitpak-ZIP en broncode worden als vaste versie gepubliceerd met een los SHA-256-controlebestand.
- Deze eerste publieke release is bewust niet digitaal ondertekend; de downloadpagina en updatefeed tonen daarom zichtbaar dat Windows SmartScreen of Smart App Control kan waarschuwen of blokkeren.

- De instellingenpagina gebruikt nu vier compacte tabbladen voor algemeen gedrag, netwerk en domeinen, updates en back-ups, en privacy en beveiliging.
- `LocalDeck.nl` is rechtstreeks bereikbaar vanuit de zijbalk, instellingenpagina en opdrachtenzoeker; de desktopapp opent uitsluitend de vaste HTTPS-website in de standaardbrowser.
- De systeemvakinstelling vermeldt duidelijk dat het rode kruis LocalDeck bij de verborgen Windows-pictogrammen actief houdt en hoe het venster opnieuw wordt geopend.
- Ieder nieuw, bestaand of geïmporteerd project krijgt automatisch HTTPS met een eigen mkcert-certificaat en privésleutel; er worden geen certificaten gedownload.
- Apache gebruikt uitsluitend het certificaat van het betreffende project en schakelt de HTTPS-vhost pas in wanneer beide bestanden aanwezig zijn.
- Product Doctor en het projectoverzicht tonen de actuele projectspecifieke SSL-status.
- Verwijderen is nu een permanente opruimactie voor de projectmap, branchmappen, gekoppelde databases en back-ups, certificaten, vhosts, snapshots, mailadressen, workers, rapporten, kluiswaarden en overige projectmetadata.
- Een duidelijke waarschuwing somt de gevolgen op en vereist dat de projectnaam exact wordt overgetypt; dezelfde controle wordt opnieuw in het hoofdproces uitgevoerd.
- Veiligheidscontroles blokkeren te brede mappaden, geneste niet-gerelateerde projecten en databases die nog door een ander project worden gebruikt.
- Tijdelijk gestarte MySQL en eerder actieve Apache worden na de verwijderactie naar hun oorspronkelijke status teruggebracht.

## 0.9.0 — Nederlands en Engels (in ontwikkeling)

- De interface kiest bij de eerste start automatisch Nederlands op een Nederlandstalige Windows-installatie en anders Engels.
- De taalkeuze blijft lokaal bewaard en kan zonder herstart via Instellingen worden gewijzigd.
- Dashboard, Action Center, Quality Lab, API Studio, pop-ups, placeholders en bevestigingsvensters gebruiken één centrale vertaalmodule met Engels als fallback.
- Webbeheer en Mailbeheer volgen dezelfde taalinstelling; Webbeheer kan de taal ook rechtstreeks wijzigen.
- Nieuwe lokale startpagina's volgen de LocalDeck-taal en hebben daarnaast een lokale NL/EN-wisselknop.
- Taalmetadata wordt samen met de poorten naar de lokale startpagina geschreven en blijft werken in app- en Windows-servicemodus.

## 0.8.0 — Safe Change, automatisering en release-labs (in ontwikkeling)

- Safe Change Engine legt vóór poortwijzigingen de vorige configuratie en servicestatus vast, controleert vooraf, past atomisch toe, voert een gezondheidscontrole uit en kan vanuit het Action Center terugdraaien.
- Het duurzame Action Center bewaart stappen, voortgang, foutresultaten en herstelpunten over een herstart heen en ondersteunt annuleren, opnieuw uitvoeren en opruimen.
- Port Autopilot 2.0 inventariseert primaire en secundaire TCP-/UDP-bindingen op IPv4 en IPv6, inclusief projectpoorten, SMTP, webbeheer, DNS, reserveringen en Windows-proceseigenaren.
- Expliciete service-afhankelijkheden en startprofielen starten vereisten in de juiste volgorde en stoppen afhankelijke services veilig.
- Queue- en schedulerworkers draaien als verborgen processen met begrensde logs, processtatus en optioneel automatisch herstel.
- Rehearsal Mode gebruikt een tijdelijke projectkopie; Release Gate combineert preflight, Dependency Guard, drift, SBOM, performance en browsercontroles.
- CycloneDX 1.5-SBOM, licentie-inventaris, performancebaselines, Chromium-browsermatrix, Migration Lab, Team Drift Detector en Mail Quality Lab zijn geïntegreerd.
- API Studio importeert OpenAPI JSON/YAML, genereert lokale testdata en verstuurt uitsluitend naar lokale adressen.
- De accountloze Webhook Catcher luistert alleen op `127.0.0.1`; LocalDeck Replay verwijdert autorisatieheaders en cookies uit opnames.
- Xdebug Workbench ondersteunt debug, profiling, trace en coverage met triggerstart en een lokale uitvoermap.
- Componentpacks kunnen zonder uitpakken worden geïnspecteerd; Ctrl+K en privacy-/presentatiemodus versnellen dagelijks en demonstratiegebruik.
- Alle nieuwe processtarts gebruiken `windowsHide` en geen shell, zodat er geen DOS-vensters openen.

## 0.7.0 — Project Capsule en lokale kwaliteitsstraat (in ontwikkeling)

- Projectprofielen zijn opgewaardeerd naar echte YAML Project Capsules met schema 3, een kloppende SHA-256-lockfile en een afzonderlijk productieprofiel.
- Productiepariteit vergelijkt PHP, database-engine, webserver, vereiste omgevingssleutels en dependency-lockfiles zonder geheime waarden te tonen.
- Windows Secret Vault versleutelt globale en projectsleutels met DPAPI; taken ontvangen waarden alleen in hun procesomgeving.
- Database Branching maakt naast een Git-worktree ook een echte databasekopie en kan code en database gecontroleerd opruimen.
- Veilige productie-import maakt eerst een SQL-back-up en anonimiseert herkenbare namen, adressen, telefoons, e-mailadressen, postcodes en tokens direct na import.
- Port Autopilot herkent de eigenaar van een conflict, stelt een vrije poort voor en wijzigt alleen de LocalDeck-configuratie.
- Time Machine neemt projectbestanden, gekoppelde database, capsule/configuratie en de lokale Mailpit-inbox mee.
- Lokale CI-preflight, productiepariteit en Browser Testlab zijn beschikbaar in desktop- én Webbeheer.
- Accountloze LAN-links krijgen een lokaal gegenereerde QR-code.
- Windows Dev Drive-detectie adviseert zonder stil Defender-uitzonderingen aan te brengen.
- Crashherstel onthoudt de gewenste servicestatus; atomische updates worden apart klaargezet en de laatst gezonde versie wordt geregistreerd.
- Ondertekende offline `.ldpack`-componentpakketten vereisen een vertrouwde certificaatuitgever en geldige hashes voor elk bestand.
- CLI en lokale MCP ondersteunen Doctor, productiepariteit, preflight en logs; per project kunnen VS Code- en PhpStorm-configuraties worden gemaakt.
- Alle nieuwe PowerShell- en runtimeprocessen blijven verborgen; LocalDeck opent geen DOS-vensters.

## 0.6.2 — draagbare werkmap (in ontwikkeling)

- Nieuwe mapmodus houdt de app, runtime, databases, instellingen en websites samen in één verplaatsbare Windows-map.
- `websites` is de lokale document root voor `localhost` en bevat een direct uitvoerbare PHP-voorbeeldwebsite.
- Nieuwe PHP-websites kunnen volledig offline vanuit het dashboard worden aangemaakt.
- Websites in submappen worden automatisch ontdekt; opgeslagen paden worden hersteld nadat de complete map is verplaatst.
- Een vaste knop opent de websites-map direct vanuit het dashboard.
- `Maak-Startklare-Map.ps1` bouwt en test een interne startklare map zonder installer, portable EXE of ZIP te publiceren.
- phpMyAdmin meldt lokaal automatisch aan met het beveiligd beheerde MySQL-account; het wachtwoord staat niet in de webconfiguratie.
- phpMyAdmin- en Mailpit-beheer staan rechtstreeks in het desktop- en weboverzicht en starten hun vereiste services indien nodig.
- Webbeheer meet bij iedere statusvernieuwing de werkelijk bereikbare services, inclusief Apache op Windows-wildcardadressen, zodat “Alles starten” direct correct wordt weergegeven.
- Procesnummers van app-services blijven bij statusverversing behouden, zodat Webbeheer ook het juiste aantal actieve processen en hun geheugengebruik toont.
- Een tweede start van dezelfde LocalDeck-map activeert voortaan het bestaande venster; dubbele dashboards kunnen services en Webbeheer niet meer uit synchronisatie brengen.
- De interne startklare map gebruikt een ongewijzigde Electron-host die op het testsysteem door Windows Code Integrity wordt toegestaan; publieke releases vereisen later nog een eigen vertrouwde codehandtekening.
- Nieuw LocalDeck Mailbeheer bovenop de ingebouwde Mailpit-engine, met virtuele inboxen per ontvanger, zoeken en filters, testmail opstellen, HTML-/tekst-/header-/bronweergave, bijlagen, gelezen-status en veilig bulkbeheer.
- Mailbeheer gebruikt dezelfde lokale sessiebeveiliging als Webbeheer en benadert Mailpit uitsluitend via een begrensde proxy op `127.0.0.1`; externe afbeeldingen blijven standaard geblokkeerd.
- `.test`-domeinen worden bij het toevoegen en openen van een project automatisch met het Windows-hostsbestand gesynchroniseerd als dat nog nodig is, zodat onder andere `voorbeeld-website.test` direct werkt.
- Nieuwe projecten gebruiken standaard het gereserveerde `.localhost`, zonder hosts-bestand, DNS-service of UAC; `.test` blijft als compatibiliteitskeuze beschikbaar.
- Product Doctor beoordeelt per project paden, entrypoint, PHP, vhost, domein, lockfiles, database, HTTPS en schrijfrechten en kan veilige configuratie opnieuw opbouwen.
- Werkruimte-export neemt websites, databaseback-ups, snapshots, testmail en geschoonde instellingen mee; herstel kan bewust alleen naar een lege map.
- Databasebeheer ondersteunt lokale gebruikers met rechten op één database, naast querytiming, schema-analyse, testdata en phpMyAdmin.
- Mailbeheer Pro voegt tags, bulk-tagging, `.eml`-export, bewaarlimieten en HTML-, link- en SpamAssassin-controles toe.
- Alle 13 runtimepakketten hebben nu een exacte patchversie en opvraagbare SHA-256-status in het dashboard.
- De releasefabriek weigert standaard ongetekende publieke builds; alleen de expliciete `-AllowUnsigned`-route maakt een duidelijk gemarkeerde release met verplichte SHA-256-controle.
- Veilige supportbundels, componentpakketbeleid, projectrecepten en een Windows 10/11-testmatrix zijn toegevoegd.

## 0.6.1 — volledig ingebouwde Windows-runtime

- Apache, PHP 8.2–8.5, MySQL, phpMyAdmin, Mailpit, Redis, Composer, WinSW, mkcert en de Microsoft VC++ Runtime zitten voortaan in de installer, portable EXE en uitpakbare ZIP.
- De runtime-installatie gebruikt geen `winget`, download-API of internetverbinding meer en controleert alle 13 pakketten vooraf met SHA-256.
- `TypeNotFound` is opgelost in zowel de installatie als het DPAPI-script waarmee LocalDeck het versleutelde MySQL-wachtwoord leest.
- De MySQL-bootstrap gebruikt een tijdelijke vrije poort en kan daardoor nooit per ongeluk een bestaande MySQL-installatie op poort 3306 benaderen.
- Afsluiten in app-modus beëindigt nu ook Windows-procesbomen betrouwbaar en voorkomt ongewenste automatische herstarts.
- Echte end-to-endcontrole toegevoegd voor alle zes services, localhost, phpMyAdmin, Mailpit en databasebeheer.

## 0.6.0 — Project Studio en Developer Inspector

- Project Studio met Git-clone, frameworkdetectie, reproduceerbare `.localdeck.yml`-blueprints en SHA-256-lockfiles.
- Geïsoleerde Git-worktree-omgevingen per branch met eigen `.test`-domein, poorten en databaseprofiel.
- PHP 8.2–8.5 draait per gebruikte projectversie in een eigen FastCGI-pool; PHP 8.5 is standaard en Composer/frameworktaken gebruiken dezelfde projectruntime.
- Developer Inspector combineert Apache-requestlogs, PHP-/taakmeldingen en lokaal procesgeheugen.
- Database Lab vergelijkt schema's, maakt begrensde testdata en anonimiseert herkenbare persoonsgegevens na een automatische SQL-back-up.
- Xdebug is per project uit, debug of profiling en gebruikt een trigger om normale requests snel te houden.
- Tijdgebonden LAN-deellinks gebruiken een willekeurig token, blijven accountloos en verlopen automatisch.
- Lokale CLI en optionele MCP-server bieden een beperkte set expliciete beheeracties zonder cloudaccount.
- Eco-modus stopt app-services na instelbare inactiviteit.
- Webbeheer omvat nu projecten, databases, mail, resource-instellingen en de inspectortijdlijn.
- Striktere domein-, poort-, origin- en configuratievalidatie en automatische HTTP-fallback wanneer nog geen lokaal certificaat bestaat.
- Windows-services ondersteunen de PHP-versiepools naast elkaar en alle processtarts blijven verborgen.

## 0.5.1 — Windows-runtime hotfix

- Een reeds aanwezige Microsoft Visual C++ Runtime wordt via het Windows-register herkend en niet opnieuw via winget geïnstalleerd.
- De officiële, digitaal ondertekende Microsoft-download wordt als veilige fallback gebruikt wanneer VC++ werkelijk ontbreekt.
- Exitcodes voor "al geïnstalleerd" en "herstart vereist" worden correct afgehandeld.
- Installatielogs worden bewaard in `runtime\logs` en foutmeldingen behouden hun Nederlandse tekens onder Windows PowerShell 5.1.

## 0.5.0 — uitgebreide Windows-preview

- Uitpakbare Windows ZIP naast de NSIS-installer en portable EXE.
- Projectprofielen met unieke HTTP/HTTPS-poorten, developerpagina en `.localdeck.json`.
- Project- en databasesnapshots met veilig herstel.
- Ingebouwde taakrunner voor Composer, npm, PHPUnit, Artisan en eigen opdrachten.
- Database-inspector met tabeloverzicht en begrensde, alleen-lezen SQL.
- Lokale `.test`-DNS als verborgen app-proces of echte Windows-service.
- Beveiligingscentrum, automatisch herstel en Authenticode-controle voor updates.
- Feedgestuurde rollback naar een vorige installer, opnieuw gecontroleerd met SHA-256 en optioneel Authenticode.
- Offline-runtimepakket met 13 benodigde Windows-onderdelen.
- XAMPP-, WampServer- en Laragon-migratie; WordPress-, Laravel-, Symfony- en Drupal-templates.
- Plug-incatalogus, gecombineerde servicelogs en configureerbare Mailpit/SMTP-route.

## 0.4.1 — runtime-installatiefix

- De eerste-startwizard installeert nu daadwerkelijk Apache, PHP, MySQL, phpMyAdmin, Mailpit en Redis voordat hij wordt afgesloten
- Ontbrekende of onvolledige runtimes worden op schijf gecontroleerd en niet langer door oude instellingen overschreven
- Serviceknoppen blijven uitgeschakeld totdat de echte Windows-runtime gereed is
- Dashboard en Services bieden direct een knop om de ontbrekende runtime te installeren
- Installatievoortgang en de laatste relevante foutmelding blijven zichtbaar in de wizard

## 0.4.0 — Windows release candidate

- Keuze tussen XAMPP-achtige app-modus en blijvende Windows-services via WinSW
- Beveiligd lokaal webbeheer op `127.0.0.1` met een willekeurig toegangstoken
- Volledig vernieuwd desktopdashboard met directe instellingen en herstelacties
- Mooie update-popup, stabiel/bèta-kanaal en configureerbare HTTPS-updatefeed
- Mailpit-adresboek voor lokale testadressen en directe inboxkoppeling
- Eén-klik projectinstallatie voor WordPress, Laravel en Symfony
- Veilige XAMPP-projectimport en projectexport als LocalDeck-zip
- Composer install/audit, VS Code, terminal en projectmap per project
- PHP-versies en extensies beheren; Xdebug wordt geactiveerd zodra een passende DLL aanwezig is
- Databaseback-ups, herstelpunten en verborgen dagelijkse of wekelijkse planning
- MySQL-wachtwoord versleuteld met Windows DPAPI en phpMyAdmin-cookieauthenticatie
- Automatisch vrije poort zoeken, configuratievalidatie en beperkte crashherstart
- Optionele installatie van Node.js LTS, Git en Visual Studio Code
- Privacyveilig diagnoserapport, licentieoverzicht en releasevoorbeeld voor updatefeeds

## 0.3.1 — localhost-dashboard

- Vaste LocalDeck-startpagina op zowel `localhost` als `127.0.0.1`
- Dashboardknoppen voor de startpagina en phpMyAdmin
- Benodigde services worden automatisch en stil gestart vóór het openen
- Standaard-vhost blijft actief nadat `.test`-projecten zijn toegevoegd
- Startpagina volgt aangepaste Apache-, PHP-, MySQL- en phpMyAdmin-poorten

## 0.3.0 — Windows native preview

- Geïntegreerde runtime-installatie met voortgang in de app
- Stille PowerShell-launcher en achtergrondprocessen zonder consolevensters
- Persistente projecten, poorten, databases en instellingen
- Windows-systeemvak en optioneel starten met Windows
- PHP 8.2, 8.3, 8.4 en 8.5 plus Composer
- Apache, MySQL 8.4 LTS, phpMyAdmin, Redis en Mailpit
- `.test`-domeinen, Apache virtual hosts, mkcert en lokaal HTTPS
- Poortdiagnose en service-healthchecks
- SQL import, export en automatische back-up vóór verwijderen
- Willekeurig MySQL-rootwachtwoord met beperkt Windows-bestandsrecht
- Nieuw LocalDeck-logo, favicon en Windows-icoon

## 0.2.0

- Eerste native installerpreview

## 0.1.x

- Simulatiemodus, dashboard, projecten, services en databaseprototype
