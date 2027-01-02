<p align="center">
  <img src=".github/assets/localdeck-github-social-preview.png" alt="LocalDeck — modern local PHP development for Windows" width="100%">
</p>

<h1 align="center">LocalDeck</h1>

<p align="center">
  A modern, offline-first local PHP development environment built exclusively for Windows.
</p>

<p align="center">
  <a href="https://localdeck.nl/?lang=en">Website</a> ·
  <a href="https://localdeck.nl/updates.php?lang=en">Latest updates</a> ·
  <a href="https://localdeck.nl/downloads.php?lang=en">Downloads</a> ·
  <a href="https://localdeck.nl/wiki.php?lang=en">Documentation</a> ·
  <a href="https://localdeck.nl/community.php?lang=en">Community</a>
</p>

<p align="center">
  <img alt="Windows 11; Windows 10 compatibility" src="https://img.shields.io/badge/Windows-11%20%7C%2010%20compatibility-1677ff?style=flat-square&logo=windows11&logoColor=white">
  <img alt="PHP 8.2 through 8.6" src="https://img.shields.io/badge/PHP-8.2%E2%80%938.6-777bb4?style=flat-square&logo=php&logoColor=white">
  <img alt="LocalDeck 2.5.0 Windows x64" src="https://img.shields.io/badge/source-2.5.0-1677ff?style=flat-square">
  <img alt="Offline-first" src="https://img.shields.io/badge/runtime-offline--first-18bfe8?style=flat-square">
  <a href="LICENSE"><img alt="Apache License 2.0" src="https://img.shields.io/badge/license-Apache--2.0-2ea44f?style=flat-square"></a>
</p>

LocalDeck brings a complete local web-development stack into one polished Windows desktop application. Start every service individually, manage projects and databases, create local domains with automatic HTTPS, inspect captured email, and choose whether the stack runs only with LocalDeck or as persistent Windows services.

The complete runtime is included. The standard setup requires no LocalDeck account, license key, online activation, or separate component downloads.

## What's new in 2.5.0

- Search the workspace by project name, address, PHP version or database. Keep your filters as you page through the results.
- Open an empty website folder without adding an index file. LocalDeck shows a temporary welcome page without writing to the folder.
- LocalDeck checks for damaged settings and conflicting edits before saving. Its recovery copy covers workspace settings only. Back up site files and databases separately.
- LocalDeck does less work at startup and in the background. Common errors now have clearer messages in English and Dutch.

### Also included from 2.4.0

- Find projects in a compact workspace, pin favorites and switch between Dutch and English.
- In PHP Manager, choose a PHP version per website, check compatibility and try a configuration before applying it.
- Schedule PHP scripts in LocalDeck. Jobs run only while the app is running, including when minimized to the notification area. Fully quitting stops the scheduler.
- Create a project from the application catalog or use an existing site. Catalog checks are separate from LocalDeck version checks.
- Included PHP builds: 8.2.37, 8.3.38, 8.4.29, 8.5.14 and 8.6.1.

### Manual version checks

Select **Check for updates** when you want to compare versions. LocalDeck reads only the version number from the [official version endpoint](https://localdeck.nl/api/version.php). If a newer version is available, you can open the [download page](https://localdeck.nl/downloads.php) in your browser and choose the EXE or ZIP yourself.

There are no automatic LocalDeck version checks. The app does not download or install updates. A version match is not a security check. See the [release notes](UPDATES.md).

## What's new in 2.0

Open the **Workbench** or press **Ctrl+K**. Edit a site in Website Studio, check its PHP code, preview different screen sizes and test changes in a separate environment. Use the Database Inspector to explore tables. Drag the top bar to move the window.

Under **Websites → Rename**, preview the proposed folders, addresses, configuration and linked MySQL database before confirming. Shared resources, active database connections and unsupported schema objects block the move. LocalDeck keeps recovery files in the private runtime folder under `rename-history`; it does not rewrite database contents or external domains. Check custom code after moving.

The dashboard adds live graphs, favorite sites and local previews. Monitor shows HTTP timing by site and MySQL timing across the server. Doctor Pro lets you review port changes and undo the last change during the same session.

Save encrypted `.localdeck` capsules or move a supported website to Trash. Trash preserves the live database and a SQL copy. Database dumps from another LocalDeck installation are extracted offline for review. Deployment rehearsals compare files locally without publishing to a remote server.

## Why LocalDeck?

| Local stack control | Project workflow | Safer daily development |
| --- | --- | --- |
| Start and stop Apache, PHP, MySQL, phpMyAdmin, Mailpit, and Redis separately | Create or import PHP, WordPress, Laravel, Symfony, and Drupal projects | Automatic trusted local HTTPS certificates per project |
| Change ports with validation and Port Autopilot | Use dedicated `.localhost` or `.test` domains and project-specific PHP versions | Restore points for files, databases, configuration, and captured mail |
| Run in app mode or as real Windows services | Clone Git projects and create isolated branch environments | Local diagnostics, security checks, release gates, and safe repairs |
| Open localhost, phpMyAdmin, Mail Management, and Web Management from the dashboard | Keep websites and project data together in a portable folder structure | No console windows during normal service operation |

## Included stack

| Component | What it provides |
| --- | --- |
| Apache | Local web server and virtual hosts |
| PHP 8.2–8.6 | Side-by-side runtimes and isolated FastCGI pools per project; PHP 8.5 remains the compatibility default and PHP 8.6 is selectable per project |
| MySQL | Local relational databases, users, backups, imports, and exports |
| phpMyAdmin | Browser-based database management with automatic local sign-in |
| Mailpit + LocalDeck Mail Management | SMTP capture, virtual test inboxes, search, source view, and retention controls |
| Redis | Local cache, sessions, queues, and worker workflows |
| Composer | PHP dependency management and project tasks |
| mkcert, WinSW, and supporting runtimes | Automatic local certificates and optional Windows service mode |

Optional integrations are separate from the bundled stack. Nginx, Caddy, Node.js and Python require compatible local executables. PostgreSQL and MariaDB connections need a running server and a compatible client. Docker inventory requires Docker Desktop. Optional local advice requires Ollama for Windows and a local model. The regular diagnostics work without AI.

## Screenshots

### One control center for the complete stack

![LocalDeck dashboard in English](.github/assets/localdeck-dashboard-en.png)

### Projects, domains, PHP versions, and HTTPS in one view

![LocalDeck projects view in English](.github/assets/localdeck-projects-en.png)

## Two runtime modes

| Mode | Behavior |
| --- | --- |
| **App mode** | Works like a traditional local stack: services run while LocalDeck is active and stop when the application is fully closed. |
| **Windows service mode** | Selected services run independently and can start with Windows. LocalDeck remains the dashboard used to configure and inspect them. |

Closing the main window can minimize LocalDeck to the Windows notification area, so the dashboard disappears without interrupting active work.

## Quick start

1. Open the [LocalDeck download page](https://localdeck.nl/downloads.php?lang=en). GitHub's source ZIP is not the Windows app.
2. Choose the **EXE installer** or the **ZIP extract-only package**, complete the human check and compare the file's SHA-256 with the value on the page. Stop if it differs.
3. Start LocalDeck, select app mode or Windows service mode and complete the built-in offline runtime setup.
4. Select **Start all** or start only the services your project needs.
5. Open `http://localhost`, your project domain, phpMyAdmin, or Web Management directly from the dashboard.

The installed app uses `%APPDATA%\LocalDeck\runtime\www` by default. For the ZIP, extract the whole archive into a new writable folder and run `LocalDeck.exe` there. Keep `localdeck-folder.json` next to the executable. The ZIP workspace uses the `websites` folder alongside `runtime` and `data`.

## Highlights

- Automatic `.localhost` and `.test` project domains
- A dedicated locally trusted certificate for every new or imported project
- Complete project cleanup with a clear confirmation before files, databases, backups, domains, certificates, and LocalDeck metadata are removed
- Port conflict detection, process ownership, safe changes, rollback, and Port Autopilot
- Database creation, inspection, users, backups, snapshots, safe SQL, schema comparison, and anonymized test data
- Local email capture with a richer management interface on top of Mailpit
- One-click project templates and XAMPP, WampServer, and Laragon migration tools
- Project capsules, start profiles, task runners, queue workers, Xdebug tools, API testing, and webhook capture
- English and Dutch interfaces across the desktop app, Web Management, Mail Management, and local start pages
- Manual version checks with a link to the official download page
- Offline runtime installation with no hidden CMD or PowerShell windows during normal use

## Downloads

The source version is **2.5.0**. [LocalDeck.nl](https://localdeck.nl/downloads.php?lang=en) offers only the latest published Windows x64 version. Downloads require a human check in your browser, not an account. The installer and LocalDeck.exe are unsigned. Windows may block them. Choose one format:

| Download | Use it when… |
| --- | --- |
| **EXE installer** · `LocalDeck-<version>-Windows-Setup-x64.exe` | You want the standard Windows installation wizard, shortcuts, and an installed application. |
| **ZIP extract-only** · `LocalDeck-<version>-Windows-x64.zip` | You want to extract LocalDeck into a folder of your choice and run `LocalDeck.exe` directly. |

Both formats include the offline runtime. Compare your download's SHA-256 hash with the matching value on the download page. Before upgrading, back up websites and databases, stop services and quit LocalDeck from the notification area. Do not extract the ZIP over an existing workspace or preview.

GitHub provides the 2.5.0 source and the website link only. GitHub Latest can refer to an older version because earlier clients use it as their update source.

For a concise, human-readable overview of every notable change, see [Latest updates](UPDATES.md).

## Requirements

- Windows 11, 64-bit (primary); Windows 10 22H2 x64 remains a best-effort compatibility target
- Enough free disk space for the application, bundled runtime, databases, and projects
- Administrator approval only when Windows itself requires it, such as service registration, trusted certificate installation, or system DNS/hosts changes

## Privacy and connectivity

LocalDeck is designed for local development. Projects, databases, captured email, logs, certificates, and diagnostics remain on the computer. No LocalDeck account or activation is required. Internet access is limited to documented features, including the manual version check and user-triggered Git, Composer, tool download, SMTP, or online template actions.

See [Privacy](PRIVACY.md) for the exact network behavior of the desktop application and website.

## Open source and code signing

LocalDeck is open-source software under the [Apache License 2.0](LICENSE). Contributions are welcome under the rules in [CONTRIBUTING.md](CONTRIBUTING.md). Bundled runtimes retain their own licenses and are documented in [Third-party notices](THIRD-PARTY-NOTICES.md) and the machine-readable runtime source lock.

The manual 2.5.0 downloads do not use Authenticode or a [LocalDeck Trust](docs/TRUST.md) receipt. A matching SHA-256 checks the file contents, not the publisher's identity. Earlier clients use a separate update channel. See the [Code signing policy](CODE_SIGNING_POLICY.md) and [Security policy](SECURITY.md).

## Development

LocalDeck is an Electron, React, Vite, and TypeScript application. Development is Windows-first.

```powershell
pnpm install
pnpm dev
```

Run the regular project checks with:

```powershell
pnpm check
pnpm build
```

The large redistributable runtime bundles are included in the official LocalDeck downloads but are intentionally not stored in this source repository. Maintainers with the complete offline runtime workspace can additionally run `Validate-LocalDeck.ps1`. Release artifacts are produced only after that start-ready Windows workspace has passed the full validation workflow.

## Documentation and support

- [Documentation and troubleshooting](https://localdeck.nl/wiki.php?lang=en)
- [Latest product updates](https://localdeck.nl/updates.php?lang=en)
- [Questions, bug reports, and ideas](https://localdeck.nl/community.php?lang=en)
- [Latest Windows downloads](https://localdeck.nl/downloads.php?lang=en)
- [Privacy](PRIVACY.md), [security](SECURITY.md), and [support policy](SUPPORT.md)
- [License](LICENSE), [contributing](CONTRIBUTING.md), and [code signing policy](CODE_SIGNING_POLICY.md)

LocalDeck is built for developers who want the convenience of an all-in-one local stack without giving up modern project isolation, automatic HTTPS, recoverability, and transparent service control.
