# LocalDeck 2.3.0 • Toepassingen

## Gebruik en beheer

Open **LocalDeck.nl → Beheer → Toepassingen** (`/admin/catalog.php`). Alleen de eigenaar kan de catalogus beheren. Het concept blijft privé. Gebruik alleen openbare gegevens, ook voor verborgen vermeldingen.

- Met **In Populair** en **Uit Populair** bepaal je de startselectie (maximaal acht). Kies bij **Bewerken** de positie: laagste eerst. De zoekbalk zonder categorie doorzoekt ook niet-populaire toepassingen.
- Kies **Toepassing toevoegen** voor een nieuw zelfstandig ZIP-pakket. Geef een directe publieke HTTPS-link, grootte in bytes, SHA-256, versie, eventueel een bovenliggende map en beheerpad op. Ondersteund: statisch (index.html), PHP (index.php), PHP met eigen MySQL-database. Geen doorverwijzingen, installatiecommando’s of privélinks. Een eigen installatiewizard wordt zo nodig op de lokale website voltooid. Bewaar in dat geval de eenmalig getoonde gegevens van de nieuwe database. Volledig automatische, pakketspecifieke installatie vereist een eigen geteste integratie.
- Bewaar het concept, controleer de selectie en kies **Publiceren voor volgende build**. Een eerdere publicatie kan als concept worden teruggezet. Een eigen pakket kan ook worden verwijderd. Bestaande installaties blijven staan.

## Persoonlijke instellingen in lokaal Webbeheer

- Dit scherm wijzigt alleen bestaande installatieprofielen op de eigen pc, nooit de centrale catalogus.
- Verwijderen in Webbeheer verbergt een vermelding. Gebruik **Verwijderd → Terugzetten** om die opnieuw te tonen. Dit raakt de installaties niet.
- Gebruik **ZIP** op een kaart om de definitie te downloaden. **ZIP importeren** in LocalDeck accepteert zo’n LocalDeck-definitie of een herkend origineel pakket met de juiste SHA-256. Een definitie bevat geen installatiecode, database of wachtwoord.
- **Details** toont de gekozen versie en cache. Composer kan bij Laravel en Symfony nog internet vereisen. Nextcloud gebruikt Docker Desktop met Linux-containers. Moodle vraagt eerst expliciet akkoord op zijn licentie.
- Kies een bestaand project voor een submap, of **Nieuwe website of project toevoegen** voor een eigen hoofdadres. Verwijderen van een hoofdinstallatie loopt via de waarschuwing voor de gehele website. Losse installaties in een submap krijgen eerst een bestands- en waar toepasselijk SQL-kopie in `runtime/applications/backups`. Een Docker-volume vereist een aparte back-up.
- De update-indicatie vergelijkt de geregistreerde installatieversie met de gecontroleerde catalogusversie. Het is geen externe live-versiecontrole. De voorziening maakt een back-up en opent daarna het eigen beheerpaneel. Controleer de huidige versie ook daar.
- Klonen ondersteunt een losse standaard-WordPress-site en de drie ingebouwde sjablonen. Browseropslag gaat niet mee. Controleer absolute links en plug-ininstellingen na het klonen.

## Pakketcontrole en definitief verwijderen

Kies **Verwijderen** bij een ingebouwde of eigen toepassing, vink de waarschuwing aan en bevestig het concept. Publiceer om de vermelding en pakketgegevens uit de actieve catalogus te verwijderen. Ook een lege lijst is toegestaan. Bestaande installaties, websites, back-ups, het herstelpunt van de vorige publicatie en databases blijven intact. Je kunt een ingebouwde toepassing later opnieuw toevoegen.

De bestaande Onyx-planning draait `tools/scheduled.php` elk kwartier. Per ronde controleert de server maximaal zes bronnen die aan de beurt zijn. Een succesvolle controle blijft 24 uur geldig, bij storingen volgt na zes uur een nieuwe poging. Met 22 externe toepassingen en Joomla LTS duurt een eerste ronde minstens vier planningsmomenten. Kijk bij **Dagelijkse versiecontrole** en op de afzonderlijke kaarten voor het resultaat.

Voor 18 ondersteunde pakketlijnen kunnen gecontroleerde patches automatisch actief worden. Nieuwe versielijnen, versies met specifieke configuraties (Nextcloud, PrestaShop, Moodle, Laravel en Symfony) en pakketten zonder geldige controle blijven ter beoordeling. Eigen ZIP-pakketten volgen jouw publicatie; de ingebouwde sjablonen volgen de Windows-versie.

LocalDeck vraagt na het starten en daarna elke vier uur alleen openbare versiegegevens op bij `/api/catalog-versions.php`. Geen projectgegevens worden verstuurd. In privacy- en simulatiemodus is de controle uitgeschakeld. **Nu controleren** ververst de versiebron. De app meldt de oude en de nieuwe versie één keer, met een regel in Geschiedenis. Nieuwe installaties controleren grootte en SHA-256 voordat ze uitpakken. Voor al geïnstalleerde websites blijft bevestiging nodig.

## Volgende Windows-build

`scripts/bundle-catalog.cjs` leest bij het bouwen `https://localdeck.nl/api/catalog.php`. Controleer de revisie in de regel `[catalogus]` van het bouwlog. Een officiële build stopt als de bron onbereikbaar of ongeldig is of een actief extern pakket niet door de controle komt. Alleen een lokale proef mag bij een onbereikbare website terugvallen op de ingebouwde lijst. De Windows-app gebruikt het meegeleverde overzicht en haalt geen nieuwe definities op tijdens het starten. `runtime/applications/catalog.json` is uitsluitend voor persoonlijke aanpassingen.
