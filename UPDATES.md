# LocalDeck updates

This page highlights the most important user-facing changes. For the complete technical history, see the [changelog](CHANGELOG.md).

## 2.5.0 — Your local workspace

Find sites by name, address, PHP version or database and keep your filters while paging through results. Empty project folders have a temporary welcome page and a shortcut to the site folder. The app does less work at startup and checks for conflicting changes before saving a workspace.

**Upgrading from 2.4.0:** back up your sites and databases, stop services and fully quit LocalDeck from the notification area. Use [LocalDeck.nl](https://localdeck.nl/downloads.php?lang=en) for the latest Windows x64 installer or ZIP. Complete the download check and compare the file's SHA-256 with the value on the page. Extract a ZIP into a new writable folder and keep the previous workspace until you have checked your projects and databases.

The EXE and ZIP are unsigned and Windows may block them. Checking for updates does not install anything. GitHub hosts the source code, not the 2.5.0 Windows files.

## 2.4.0 — Workspace Edition

Find sites quickly in a compact workspace, pin favorites and switch between English and Dutch. PHP Manager 2.0 lets you check compatibility, try a configuration and choose a different PHP version for each site. This release includes PHP 8.2.37, 8.3.38, 8.4.29, 8.5.14 and 8.6.1.

Schedule PHP scripts while LocalDeck is running. Minimizing to the tray keeps the scheduler active; quitting the application stops it. Install catalog applications into an existing site or create a new project. Optional catalog synchronization does not update LocalDeck.

**Upgrading from 2.2.1:** back up sites and databases, stop services and fully quit LocalDeck. Choose the [Windows installer or extract-only ZIP](https://localdeck.nl/downloads.php?lang=en) for x64. Verify the SHA-256 for the file you choose. Extract the ZIP to a new folder. Keep the old workspace until your sites and databases have been checked.

Downloads are manual and unsigned. Windows may block them. Use the version number, not GitHub’s Latest badge, which older clients use for their original update channel.

## 2.2.1 — Check for updates when you choose

- Select **Check for updates** to compare your installed version with the number on LocalDeck.nl. LocalDeck does not check at startup or in the background.
- If a newer version is available, choose whether to open the [official download page](https://localdeck.nl/downloads.php) in your browser. The app never downloads or installs a LocalDeck update.
- The version check does not certify the files. Use the SHA-256 checksums for the version you select. Windows may block unsigned files.

Look for **v2.2.1** in [GitHub Releases](https://github.com/Platinum-Radio/LocalDeck/releases), not the Latest label used by older clients. Back up your sites and databases, stop services and quit LocalDeck from the notification area. Run the EXE installer or extract the ZIP into a new writable folder.

## 2.2.0 — LocalDeck Trust 2.0 · release candidate

- Service controls show progress and coordinate duplicate requests, including dependencies.
- First setup uses HTTP without installing a root certificate. Choose **Websites → Local HTTPS** to opt in later. Existing certificates are preserved.
- LocalDeck Trust checks application files, supports verified repairs and uses a signed revocation list. The EXE and ZIP do not require Authenticode for this release path. Windows may still block unsigned files.

## 2.1.0 — LocalDeck Trust · 2026-12-27

[Download the Windows x64 installer (EXE) or extract the ZIP](https://github.com/Platinum-Radio/LocalDeck/releases/tag/v2.1.0). Back up your sites and databases first.

**Verification:** LocalDeck Trust signs the update manifest. The Windows binaries are not Authenticode-signed. The maintainer approved a one-time exception for these two files only. All 214 automated tests passed on the Windows 11 26H2 development PC. Clean 24H2, 25H2 and 26H2 installations, SmartScreen and Smart App Control remain unverified.

SHA-256 for [the release build](https://github.com/Platinum-Radio/LocalDeck/commit/4e7dfe4458fcb7348af83ac9edaf55ed65b908e5) and its Trust receipt:

```text
535e81f8993aa1108b5b6d2d6991e8d5dc3c64f1ceda55aa20ca11a509eae9e6  LocalDeck-2.1.0-Windows-Setup-x64.exe
51f90022a43b2b2acd85f1cc6cda60c92a89dbd11e8146dc162a2d15f13b8af8  LocalDeck-2.1.0-Windows-x64.zip
092e353e3a311749a0cd147426d969cb57cae0b2e2e090cfdca6c47581f333ec  LocalDeck-Trust.json
```

- The Update Center verifies the release signature with its built-in public key.
- Mismatched versions, tampered updates and expired approvals are rejected.
- LocalDeck checks the size and SHA-256 of both the installer and the ZIP.
- Verify a downloaded file on the website without uploading it.
- LocalDeck Trust is separate from Windows publisher certification.

See [LocalDeck Trust](docs/TRUST.md) for signing scope and [the Windows matrix](docs/WINDOWS-TEST-MATRIX.md) for release requirements.

## 2.0.1 — Windows x64

**Test coverage:** 194 automated tests passed on a Windows 11 26H2 development PC. Clean Windows 11 installations (24H2, 25H2 and 26H2), SmartScreen and Smart App Control have not been verified. This is not an ARM64 release.

SHA-256 for the [Windows build](https://github.com/Platinum-Radio/LocalDeck/commit/3611ae4fbe99d5d9e361de68767560725acb3cd3):

```text
73f64ecb24d75268687b00d3befeeb5747341ae2ab509cf31503bcbd5c740500  LocalDeck-2.0.1-Windows-Setup-x64.exe
b60c88bc479ca2ff29f6c90ceccdcfe0be02d3fd585b35841a3f79a6881226c7  LocalDeck-2.0.1-Windows-x64.zip
```

The window now fits smaller Windows desktops at higher display scaling, accounting for the taskbar. With LocalDeck Connect enabled, a link from the website opens the PHP, WordPress, Laravel or Symfony wizard. You review the settings before anything is created.

LocalDeck now checks the identity and size of files used for maintenance, deployment history and project discovery. Capsule exports and new SQLite databases use exclusive creation. The dashboard migrates existing favorites to separate flags without keeping a list of project IDs in browser storage.

phpMyAdmin now has a separate PHP opcode cache for each installation. This fixes a startup failure when running another LocalDeck installation on different ports, and applies to both app and Windows service configurations.

If your installation is newer than the selected update channel, the Update Center and its notification show both versions. Package details from the older release are hidden. The 14 offline server packages are unchanged.

The 2.0.1 installer and the application inside the ZIP are unsigned. Windows may block them. Compare the full SHA-256 with the published values before opening either file. A checksum does not authenticate the publisher. Signed-only installations will not install this update. See [published downloads](https://localdeck.nl/downloads.php?lang=en) for availability.

## 2.0.0 — December 26, 2026

LocalDeck 2.0 brings website editing, database management and recovery into one Windows workspace. Press **Ctrl+K** to find a tool or switch projects.

- **Dashboard and websites:** Pin sites, switch between tiles and a list, rearrange live graphs and review missing project folders. Moving a supported site to Trash keeps the live database and saves a SQL copy.
- **Test environments:** Create an isolated copy with its own ports and linked MySQL database. Export encrypted `.localdeck` capsules. Database dumps from other installations are extracted offline for review.
- **Website Studio:** Work across tabs, check PHP syntax and preview a page at different screen sizes. WordPress tools include temporary maintenance mode and a restore-point check before updates.
- **Database Studio:** Browse records, inspect relationships, compare schemas and edit supported InnoDB tables with a backup before changes.
- **Monitoring and repair:** See per-site HTTP response times and server-wide MySQL timing statistics. Doctor Pro previews port changes and supports undo during the current session.
- **Deployment rehearsals:** Compare changes locally for SFTP, FTPS, Plesk, DirectAdmin and GitHub. Rehearsals do not publish files or modify remote servers.
- **Update Center:** Review local package versions, verify SHA-256 checksums and choose a release channel.

The Windows x64 installer and extract-only ZIP both include the full application and all 14 offline packages. The bundled server versions are unchanged from 1.2.1. Optional engines, Docker Desktop and Ollama with a local model are separate installations.

**Upgrading?** Back up your sites and databases first. Stop services and quit LocalDeck from the notification area. Keep the existing installation until you have checked your projects in 2.0. Do not extract the ZIP over a preview or a running workspace.

## 1.2.1 — December 2, 2026

Apache now reconciles its managed listening port with the port shown in the dashboard. This fixes a false startup failure when Apache was listening successfully, but on a different port. Custom address and protocol directives are preserved.

PHP FastCGI now uses a separate Windows opcode cache for each runtime folder. A second LocalDeck installation using different ports can start PHP while the first one stays online.

If the official website feed is unreachable, the Update Center can check GitHub for the same stable or beta channel. Folder installations offer a SHA-256-verified ZIP instead of an installer; the running folder is not replaced automatically. Closing the notification no longer clears the check result. The bundled server versions are unchanged.

Get the **Windows installer (EXE)** or **extract-only ZIP** from the [1.2.1 release](https://github.com/Platinum-Radio/LocalDeck/releases/tag/v1.2.1). If an older version cannot reach the website feed, use that link to upgrade manually.

## 1.2.0 — November 21, 2026

- A refreshed desktop foundation with Electron 45, React 19, Vite 8, and TypeScript 7.
- Component-aware update information now shows package size, server-runtime impact, and every changed application component.
- A refined responsive workspace for 1280×720, laptop, 1080p, ultrawide, and 4K displays, with improved keyboard focus and reduced-motion support.
- Dependency hardening reduced the audit result to zero known vulnerabilities.
- GitHub now runs locked Windows builds, dependency auditing, and extended CodeQL analysis for every source change.
- The fully offline server stack remains bundled and verified, including PHP 8.2 through 8.6, Apache, MySQL, phpMyAdmin, Mailpit, Redis, and Composer.
- The website, update feeds, download archive, EXE installer, and extract-only ZIP all use the same verified 1.2.0 release metadata.

## 1.1.0 — November 21, 2026

- Apache 2.4.71, MySQL 8.4.13 LTS, Mailpit 1.34.0, Composer 2.11.2, and the latest security patch for every bundled PHP line.
- PHP 8.6.0 is available per project while PHP 8.5 remains the compatibility default.
- Redis 5 has been replaced with the maintained Redis for Windows 8.10.3 build.
- The offline bundle now contains 14 pinned packages with exact byte sizes and SHA-256 hashes.
- The installable EXE and extract-only ZIP are rebuilt and fully validated before publication.

## 1.1.0-test.1 — August 18, 2026

This prerelease is ready for early Windows testing. It keeps the fully offline runtime of LocalDeck 1.0 while making the application easier to use, more responsive, and substantially more capable.

### Easier every day

- A new simple interface keeps essential controls in view; advanced mode exposes the full developer toolbox.
- The dashboard, navigation, settings, modals, and dense data views now adapt cleanly from 1280 × 720 upward.
- Settings are reorganized into focused sections with search instead of one long page.
- LocalDeck stays available in the Windows notification area when the main window is closed.

### Complete project lifecycle

- The project wizard can prepare a site folder, local domain, PHP runtime, database, and HTTPS certificate as one guided flow.
- Every project receives isolated HTTP and HTTPS ports plus its own trusted local certificate.
- Project removal has an explicit typed warning and cleans associated files, databases, backups, mail addresses, tasks, workers, domains, certificates, and metadata.
- Project Capsules, start profiles, branch environments, snapshots, imports, and migration helpers make repeatable environments easier.

### More reliable control

- Port inspection shows conflicts and process ownership; Port Autopilot can safely move a service to a free port.
- LocalDeck Fix, diagnostics, preflight checks, release gates, and the Debug Inbox turn failures into actionable repairs.
- Apache, PHP, MySQL, phpMyAdmin, Mailpit, and Redis can still run separately, together, in app mode, or as Windows services.
- Localhost, `127.0.0.1`, phpMyAdmin automatic sign-in, Web Management, and Mail Management are verified in the packaged application.

### Developer tooling

- Side-by-side PHP 8.2, 8.3, 8.4, and 8.5 with per-project selection.
- Database Lab, API workspaces, webhook capture, task runner, queue workers, Xdebug support, schema comparison, and anonymized test data.
- Dutch and English interfaces throughout the desktop app and browser-based management pages.

### Smaller offline package

- Build-only tooling and unused Electron locales are excluded from the Windows package.
- Runtime archives are safely recompressed while official runtime contents and integrity hashes remain intact.
- The complete runtime stays embedded: no LocalDeck account, activation, or component download is required.

### Validation

- Full automated validation passes.
- All six real bundled services pass the start-ready smoke test.
- Both the installable EXE and extract-only ZIP are verified before publication.
- SHA-256 hashes are published with every release asset.

[Download the test release](https://localdeck.nl/downloads.php?lang=en) · [Read the complete changelog](CHANGELOG.md) · [Report feedback](https://localdeck.nl/community.php?lang=en)

## 1.0.0 — August 16, 2026

The first public LocalDeck release introduced the all-in-one Windows stack: Apache, PHP 8.2–8.5, MySQL, phpMyAdmin, Mailpit, Redis, Composer, automatic local HTTPS, Dutch and English interfaces, EXE and ZIP distribution, and a fully offline runtime.

[Read the LocalDeck 1.0.0 changelog](CHANGELOG.md#100--eerste-publieke-windows-release)
