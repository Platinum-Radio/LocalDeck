# LocalDeck 2.5.0 voor Windows x64 installeren

Deze handmatige uitgave is niet digitaal ondertekend. Windows kan het starten blokkeren. Gebruik de [officiële downloads](https://localdeck.nl/downloads.php?lang=nl) en vergelijk de SHA-256 van het gekozen bestand. Schakel de Windows-beveiliging niet uit.

## Installeren of uitpakken

Op LocalDeck.nl staat alleen de nieuwste versie. Voltooi de menscontrole in je browser. Je hebt geen account nodig. De ZIP op GitHub bevat alleen de broncode. Kies op LocalDeck.nl één van de twee volledige pakketten:

- `LocalDeck-2.5.0-Windows-Setup-x64.exe` opent de installatie-assistent. LocalDeck bewaart de runtime standaard in `%APPDATA%\LocalDeck\runtime` en de websites in de submap `www`.
- `LocalDeck-2.5.0-Windows-x64.zip` pak je volledig uit in een nieuwe, beschrijfbare map. Open daarna `LocalDeck.exe`. Laat `localdeck-folder.json` naast het programma staan. De mappen `websites`, `runtime` en `data` horen bij deze werkruimte. De installatie-EXE is hiervoor niet nodig.

Vergelijk de SHA-256 van het gekozen bestand met de waarde op de downloadpagina. Voorbeeld voor de ZIP, vanuit de downloadmap:

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\LocalDeck-2.5.0-Windows-x64.zip
```

Komt de waarde niet overeen? Open het bestand dan niet. Een gelijke SHA-256 controleert de inhoud, maar bewijst niet wie de uitgever is.

## Overstappen van een eerdere versie of een preview

Maak eerst een back-up van je websites en exporteer de bijbehorende databases. De herstelkopie van de werkruimte-instellingen bevat deze gegevens niet. Stop de services en kies **Volledig afsluiten** via het LocalDeck-pictogram in het Windows-systeemvak. Het rode kruis kan de app alleen verbergen.

Pak de nieuwe ZIP niet over een bestaande werkruimte of preview uit. Bewaar de oude map totdat je je websites, databases, poorten en certificaten in de nieuwe omgeving hebt gecontroleerd. De standaardpoorten kunnen verschillen van de preview. Gebruik de dashboardknoppen voor de juiste adressen.

## Eerste start

Kies de uitvoermodus en klik bij een nieuwe werkruimte op **Runtime installeren en doorgaan**. De 14 pakketten zijn inbegrepen. Je hebt hiervoor geen LocalDeck-account, activatie of losse downloads nodig. Windows kan om toestemming vragen voor de Microsoft Visual C++ Runtime, lokale certificaten, domeininstellingen of Windows-services.

Klik op **Alles starten** of start per service. Open vervolgens **localhost** of **phpMyAdmin** via het dashboard. Standaard is de startpagina bereikbaar op `http://localhost` en `http://127.0.0.1`. Bij een poortconflict kun je via **Werkbank → Servers & tools → Doctor Pro** eerst de voorgestelde wijzigingen bekijken.

## Uitvoermodus

- **Zoals XAMPP:** de services draaien zolang LocalDeck actief is en stoppen bij volledig afsluiten.
- **Windows-services:** services kunnen zelfstandig met Windows starten, ook zonder geopend dashboard.

Omschakelen kan later via **Services** of **Instellingen**.

## Websites en gegevens

Open **Websites** om een site toe te voegen of verder te werken. Druk op **Ctrl+K** om een functie te zoeken. Met de prullenbak kun je een geschikte zelfstandige website terugzetten. De gekoppelde database blijft bij het verplaatsen bestaan. Een handmatig in Verkenner verwijderde map kan LocalDeck niet uit zichzelf herstellen.

Maak voor overdracht een versleutelde `.localdeck`-capsule. Bewaar de wachtzin apart. De app kan databasekopieën van een andere installatie alleen offline uitpakken voor controle. Deel niet de hele in gebruik genomen programmamap: deze bevat ook privégegevens en sleutels.

## Webbeheer en testmail

**Webbeheer** opent standaard op `http://127.0.0.1:7331`. Open het vanuit de app voor de lokale toegangscookie. **E-mail** beheert je testadresboek en de door Mailpit opgevangen berichten.

## Optionele onderdelen

Voor extra servers zoals Nginx, Caddy, Node.js en Python zijn afzonderlijke lokale programma's nodig. Docker Desktop is nodig voor de containerlijst. Lokaal AI-advies vereist Ollama voor Windows met een lokaal model. De gewone diagnose werkt zonder AI.

Proefuitrol naar de profielen SFTP, FTPS, Plesk, DirectAdmin en GitHub vergelijkt bestanden lokaal. Hiermee wordt je website niet online gezet.

## Updates en verwijderen

Klik op **Check voor updates** om het versienummer te vergelijken. Kies bij een nieuwere versie zelf de EXE of ZIP op LocalDeck.nl. LocalDeck downloadt of installeert geen programma-updates. De optionele synchronisatie van de toepassingencatalogus staat hier los van.

Cronjobs draaien zolang LocalDeck actief is, ook in het systeemvak. Kies **Volledig afsluiten** om ook die planner te stoppen. De Windows-servicemodus maakt geen afzonderlijke Windows-taken voor cronjobs.

Maak vóór verwijderen een afzonderlijke back-up en stop de services. Schakel Windows-services eerst terug naar app-modus. Verwijder de geïnstalleerde app via Windows of bewaar de uitgepakte ZIP-werkmap op een veilige plek. Verwijder nooit zomaar de map `runtime`: deze bevat onder andere lokale databases, back-ups en certificaten.
