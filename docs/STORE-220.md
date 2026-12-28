# LocalDeck 2.2.0 – Microsoft Store: nog geen volledige gelijkwaardigheid

**Besluit: de EXE en ZIP behouden. Het MSIX-proefpakket niet aanbieden als download.**
Microsoft kan een MSIX na Store-certificering ondertekenen. Deze route geeft de
zelf aangeboden EXE of ZIP geen Authenticode-handtekening. Een EXE rechtstreeks
indienen in de Store vereist wél een eigen geaccepteerde ondertekening.

## Gecontroleerd

De interne proef gebruikt dezelfde x64-app en offline pakketten en een fictieve
identiteit. Microsoft MakeAppx valideert de verpakking, pakt het archief weer uit
en de proef vergelijkt elk programmabestand met de bouwinventaris. De app heeft
een apart Store-updatepad en het manifest verklaart het localdeck-protocol.
Er zijn geen extra rechten toegekend, geen certificaten geïnstalleerd en geen
Store-aanvragen verstuurd. Een succesvolle verpakking is geen installatietest.

## Wat nog niet gelijkwaardig is

| Functie | Huidige implementatie | Vereist vóór een Store-uitgave |
| --- | --- | --- |
| App-modus | Lokale processen met runtime buiten de programmamap | Uitpakken, starten en stoppen onder een standaardaccount testen, inclusief Visual C++ en loopback. |
| Windows-services | manage-services.ps1 registreert dynamisch via WinSW met beheerdersrechten | Naar declaratieve systeemservices ombouwen, vaste identiteit en accounts beoordelen, vereiste beperkte rechten met Microsoft afstemmen. Geen per-user Windows-services. |
| Eigen .test-domeinen en DNS | configure-hosts.ps1 en configure-dns.ps1 wijzigen Windows-instellingen | Werking zonder verplichte verhoging bewijzen. Alleen localhost aanbieden is functieverlies. |
| Vertrouwde HTTPS | mkcert en certificaatopslag | Vertrouwen per gebruiker, browsers en andere lokale processen testen zonder systeemrechten te eisen. |
| Projecten en databases | EXE gebruikt een gebruikersmap; de ZIP bewaart alles naast de app | Expliciete duurzame opslag buiten het pakket, behoud bij upgrade en verwijdering testen. De Store is geen uitpakbare ZIP. |
| Updates en herstel | Trust 2 gebruikt bestandsvervanging of de installer | MSIX moet installatie en updates door de Store laten beheren. Geen eigen overschrijving in WindowsApps. Terugzetten per versie is niet bewezen. |
| LocalDeck Connect | Protocol in het manifest; bestaande app kan zelf registreren | Protocol, toestemming, naast elkaar geïnstalleerde versies en verwijderen testen. |

## Besloten test bouwen

Voer eerst de gewone validatie en de geïsoleerde Windows-tests uit. Gebruik een
schone map `.validation/<naam>/win-unpacked`, nooit de actieve installatie.
Voor de actuele kandidaat (PowerShell 7.5 of hoger):

```powershell
pwsh -NoLogo -NoProfile -File ./scripts/qa/Test-StorePackage.ps1 -ValidatedStage site-delete-220-20261228-1302 -ExpectedIndexSha256 a667264399189a39a97266407b0e854bb714ea92c3321f775376f08d3fbc398f -DesktopCopy
```

De hash is die van de goedgekeurde bestandslijst van déze testbuild. Gebruik
bij een nieuwe build de onafhankelijk gecontroleerde hash van die versie.
De uitvoer staat in een nieuwe map `.validation/msix-2.2.0-private-*`.
`probe.json` beschrijft de proef, niet de distributiestatus bij Microsoft.
`LocalDeck-2.2.0-Test` is een afzonderlijke desktopkopie in mapmodus met een
lege websites-map. Gebruik deze op een testmachine of met vrije poorten in
app-modus. Niet tegelijk met de reguliere installatie systeemdiensten, hosts,
DNS, certificaatvertrouwen of protocolregistratie wijzigen.

## Partner Center

1. Apps & games → New product → MSIX. Controleer eerst bestaande producten.
   Reserveer uitsluitend de naam LocalDeck. Gebruik de identiteit van dit product.
2. Bewaar lokaal buiten git een JSON-bestand met alleen de drie exacte waarden
   uit Product identity: `Name`, `Publisher` en `PublisherDisplayName`.
   Geen gebruikersnaam, wachtwoord, sleutel of token opnemen. Herhaal de proef
   met `-PartnerIdentityFile <pad>`. Zonder dit bestand is de identiteit fictief.
   Het script verstuurt niets en kent geen extra rechten toe.
3. Kies bij de eerste inzending **Private audience** met alleen de door de
   eigenaar aangewezen Microsoft-accounts. Een verborgen openbare koppeling
   is niet besloten. Geen automatische overgang naar openbaar instellen.
4. Controleer de hieronder genoemde voorwaarden en de bovenstaande functiematrix.
   Bij een blokkade de functie niet weghalen: laat de aanvraag op concept staan.
   Bevestig na certificering met een groepslid én een niet-lid dat de test is
   afgeschermd. Een Store-installatie mag geen reguliere installatie wijzigen.

Volgende stap: echte pakketidentiteit uit Partner Center, goedkeuring van de
vereiste mogelijkheden, Windows App Certification Kit en een aparte testgroep
op schone Windows-installaties. Pas publiceren als alle functies aantoonbaar
werken. Een betaalde ondertekening is geen vereiste voor deze verpakkingsproef.

## Microsoft-bronnen

- [Productnaam reserveren](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/reserve-your-apps-name)
- [Pakketidentiteit](https://learn.microsoft.com/en-us/windows/apps/publish/view-app-identity-details)
- [Besloten doelgroep](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/visibility-options)

- [Publicatie en ondertekening](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options)
- [Compatibiliteit en beheerdersrechten](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-prepare)
- [Beperkte mogelijkheden voor Windows-services](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/app-capability-declarations)
