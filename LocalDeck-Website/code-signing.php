<?php
declare(strict_types=1);
require __DIR__.'/inc/bootstrap.php';
$pageKey='code-signing';
$pageTitle='LocalDeck Trust 2.0 · SHA-256';
$policy=null;
try { $policy=ld_trust_policy(); $status=$policy?'active':'legacy'; }
catch(Throwable){ $status='invalid'; }
$root=json_decode(file_get_contents(__DIR__.'/assets/trust-root.json'),true,8,JSON_THROW_ON_ERROR);
$idx=array_search($locale??$language??'nl',['nl','en','de','fr','es'],true);
$copy=[
  ["Controleer je download","Verify your download","Download prüfen","Vérifier le téléchargement","Verifica la descarga"],
  ["Kies een EXE of ZIP. De controle blijft op je apparaat.","Choose an EXE or ZIP. The check runs on your device.","Wähle eine EXE oder ZIP. Die Prüfung erfolgt auf deinem Gerät.","Choisissez un EXE ou un ZIP. La vérification reste sur votre appareil.","Elige un EXE o ZIP. La verificación se realiza en tu dispositivo."],
  ["Installatie of ZIP","Installer or ZIP","Installationsdatei oder ZIP","Installateur ou ZIP","Instalador o ZIP"],
  ["Ander Trust-bewijs (optioneel)","Other Trust proof (optional)","Anderer Trust-Nachweis (optional)","Autre preuve Trust (facultatif)","Otra prueba Trust (opcional)"],
  ["Naam, grootte en SHA-256 kloppen.","Name, size and SHA-256 match.","Name, Größe und SHA-256 stimmen überein.","Nom, taille et SHA-256 conformes.","Nombre, tamaño y SHA-256 correctos."],
  ["Testbestand bevestigd. Geen publieke release.","Test file verified. Not a public release.","Testdatei bestätigt. Keine öffentliche Version.","Fichier de test confirmé. Version non publique.","Archivo de prueba verificado. No es una versión pública."],
  ["Niet bevestigd. Controleer het bestand en het Trust-bewijs.","Not verified. Check your file and Trust proof.","Nicht bestätigt. Datei und Trust-Nachweis prüfen.","Non vérifié. Vérifiez le fichier et la preuve Trust.","Sin verificar. Revisa el archivo y la prueba Trust."],
  ["Handtekening en bestand controleren…","Checking signature and file…","Signatur und Datei werden geprüft…","Vérification de la signature et du fichier…","Verificando firma y archivo…"],
  ["Vanaf 2.1.0 controleert LocalDeck de releasehandtekening met een ingebouwde sleutel. Dit is geen Windows-uitgeverscertificaat. Windows kan bestanden blokkeren.","From 2.1.0 LocalDeck verifies release signatures with a built-in key. This is not a Windows publisher certificate. Windows may block files.","Ab 2.1.0 prüft LocalDeck die Signatur mit einem integrierten Schlüssel. Das ist kein Windows-Herausgeberzertifikat. Windows kann Dateien blockieren.","Dès 2.1.0, LocalDeck vérifie la signature avec une clé intégrée. Ce n’est pas un certificat d’éditeur Windows. Windows peut bloquer des fichiers.","Desde 2.1.0 LocalDeck verifica la firma con una clave integrada. No es un certificado de editor de Windows. Windows puede bloquear archivos."],
  ["Standaard controleren we de nieuwste stabiele versie. Voor eerdere Trust-versies kies je ook het bijbehorende JSON-bestand.","By default we check the latest stable version. For earlier Trust releases, also select their JSON file.","Standardmäßig prüfen wir die aktuelle stabile Version. Bei älteren Trust-Versionen auch die passende JSON-Datei auswählen.","La dernière version stable est vérifiée par défaut. Pour une ancienne version Trust, choisissez aussi son fichier JSON.","Se comprueba la última versión estable. Para versiones anteriores de Trust, elige también su archivo JSON."],
  ['Intrekkingslijst','Revocation list','Sperrliste','Liste de révocation','Lista de revocación'],
  ['Geen ingetrokken versies','No revoked releases','Keine gesperrten Versionen','Aucune version révoquée','Ninguna versión revocada'],
  ['Geen geldige lijst beschikbaar','No valid list available','Keine gültige Liste verfügbar','Aucune liste valide disponible','No hay lista válida disponible'],
  ['Geldig tot','Valid until','Gültig bis','Valable jusqu’au','Válida hasta'],
];
$txt=static fn(int $i):string=>e($copy[$i][$idx===false?0:$idx]);
require __DIR__.'/inc/header.php'; ?>
<link rel="stylesheet" href="/assets/trust.css">
<section class="shell trust-page">
  <header><span class="eyebrow">LOCALDECK TRUST 2.0 · WINDOWS X64</span><h1><?= $txt(0) ?></h1><p><?= $txt(1) ?></p></header>
  <article data-trust-check data-policy="<?= e($status) ?>" data-root="<?= e(json_encode($root,JSON_THROW_ON_ERROR)) ?>"
    data-pass="<?= $txt(4) ?>" data-test="<?= $txt(5) ?>" data-fail="<?= $txt(6) ?>" data-busy="<?= $txt(7) ?>">
    <label><?= $txt(2) ?><input required type="file" accept=".exe,.zip"></label>
    <details><summary><?= $txt(3) ?></summary><input type="file" aria-label="Trust JSON" accept=".json"></details>
    <p><?= $txt(9) ?></p>
    <button class="button primary" type="button"><?= $txt(0) ?></button>
    <output role="status" aria-live="polite"></output>
  </article>
  <aside><h2>LocalDeck Trust ≠ Authenticode</h2><p><?= $txt(8) ?></p>
    <small>RSA 3072 · SHA-256</small><code><?= e($root['keyId']) ?></code>
    <h2><?= $txt(10) ?></h2>
    <?php if ($policy): ?>
    <p><?= $policy['revoked'] ? e(implode(' · ',$policy['revoked'])) : $txt(11) ?></p>
    <a href="/downloads/trust-policy.json"><?= $txt(13) ?> <?= e(gmdate('Y-m-d H:i',$policy['expiresAt'])) ?> UTC ↗</a>
    <?php else: ?><p><?= $txt(12) ?></p><?php endif; ?>
    <a class="button secondary" href="<?= e(with_language('downloads.php')) ?>">Downloads</a>
    <a class="button secondary" href="https://github.com/Platinum-Radio/LocalDeck/blob/main/CODE_SIGNING_POLICY.md">GitHub ↗</a>
  </aside>
</section>
<script src="/assets/trust.js?v=2" defer></script>
<?php require __DIR__.'/inc/footer.php'; ?>
