# LocalDeck Trust · Windows x64

## 2.2.1: version information only

**Check for updates** reads `https://localdeck.nl/api/version.php` on demand. The response has just two fields, for example `{"schemaVersion":1,"version":"2.2.1"}`. The app compares the number locally. For a newer release the user can open [the official download page](https://localdeck.nl/downloads.php) in a browser. The app does not fetch or install an update package.

This check is not release certification. Follow the [manual 2.2.1 checklist](RELEASE-CHECKLIST.md). The remaining sections document the older Trust channel, not the manual release procedure. Preserve the existing feeds and GitHub Latest for clients that rely on them.

## Trust 2.0 (desktop 2.2.0)

The original pinned RSA key and v1 release envelope remain readable by 2.1.0.
For 2.2.0 the signed payload also binds the SHA-256 of the full
`resources/installer/app-integrity.json` inventory. The app scans that inventory
locally at launch. An offline match only indicates consistency; a modified app
cannot attest to itself. Online verification needs the signed release receipt
and a current revocation policy. Never use the recovery feature as a substitute
for an independent reinstall after suspected compromise.

### Revocation policy

1. Prepare the public policy on the approval workstation using the existing CNG
   key. Only for the first policy use `scripts/trust/New-TrustPolicy.ps1 -Initial -OutputFile <new-file>`.
   Inspect the listed withdrawals before confirming. For every subsequent issue
   provide `-Previous <last-signed-file>` instead of `-Initial`, optionally
   adding `-Revoke 2.2.0` for an actual incident. Keep every prior signed file.
2. Verify the signed JSON with `verifyPolicy` and install the new file atomically
   as `downloads/trust-policy.json` on the website, before publishing any 2.2+
   Trust update. No key is placed on the web host. Renew before 90 days. The website
   monitor reports a failure seven days before expiration. Keep the policy in
   place during website migrations; use the same path on staging for tests.
3. Online actions require a fresh, valid policy. The desktop client persists
   signed evidence to reject policy rollback, conflicting timestamps and
   removal of a listed withdrawal. Offline work continues. The initial fetch
   cannot detect withholding of a newer still-valid statement. Restricted
   networks may prevent online recovery even when GitHub is reachable.
4. Revocation blocks website redirects and new Trust 2 downloads, not already
   running copies, older clients, or third-party mirrors. For an incident also
   remove the public assets through their respective publication procedures,
   replace the feed and publish a security advisory.

### Recovery and distribution

- Keep the explicitly selected previous version in `electron/release-info.json`
  up to date at build time. Recovery is never a feed-selected URL. Both the
  installed and previous packages must have a current release receipt for their
  respective operation. The only approved legacy rollback is the exact 2.1.0
  receipt. Its existing expiration and lack of Trust 2.0 still apply.
- Repair runs after explicit confirmation in application mode with restore
  points enabled. The ZIP helper rechecks the archive, stages missing and changed
  files only, and keeps displaced files in the local trial directory. A failed
  trial rolls back when the app has closed. Installer mode starts the verified
  installer interactively. The user must choose the existing installation path.
  Windows can still block it. Back up data separately before changing versions.
  No automatic database downgrade, no automatic trust of a new certificate.
- The full x64 test on an isolated local build is `scripts/qa/Test-NativeCandidate.ps1`.
  After the candidate build, run `scripts/qa/Test-TrustPair.ps1 -Build <build-id>`,
  `node scripts/qa/test-trust-web.cjs <build-id>` (ephemeral key only), and
  `scripts/qa/Test-StorePackage.ps1 -Build <build-id>` for the separate
  [MSIX feasibility check](STORE-220.md). The browser check uses the real
  candidate files but never authorizes or uploads them.

The following describes the original key ceremony and release process. Replace
the example version with the candidate version. No previous exception applies.

LocalDeck 2.1.0 pins an RSA-3072 public key. An approval covers the release channel, full version, source commit, issuance and expiry, notes, download links, sizes and SHA-256 of **both** packages. A Trust signature does not sign the PE files or establish Windows publisher reputation. The first install still requires an independent trusted source. Do not disable Windows protections. Authenticode-only clients do not accept this route.

## Approval workstation

Use an isolated Windows account and PowerShell 7.5+. The Windows CNG key is user-scoped, non-exportable and restricted to signing. Never initialize on CI, the web host, a shared machine or untrusted code. Only the public SPKI and fingerprint belong in source. The key is software-backed: software running as that user could still request signatures. Keep third-party builds off the approval workstation and review scripts before running them.

- `scripts/trust/Initialize-Trust.ps1` checks the existing key and prints public data. Only an initial ceremony uses `-Create`. Pin matching JSON in the app and website. Current SHA-256: `4c699ff2169be9234668168b2c20baa7f942413f7731be5d792e1e7b8b49ef50`.
- For planned rotation, ship a reviewed bridge release under the old key containing the new approved public key before retiring the old workstation. Existing older clients will require a verified bridge or a manual reinstall. If the private key is lost or compromised, suspend publication, revoke affected downloads, issue a security notice, and independently distribute a reviewed build with a new pin. No silent key replacement over the network.
- Trust v1 signs exact UTF-8 bytes with RSA PKCS#1 v1.5 / SHA-256. The public envelope includes a base64 payload and signature. Only purpose `LocalDeck/windows-x64/release/v1` authorizes production; `candidate/v1` is never valid as an update. A signed feed expires after 180 days: issue a reviewed newer version before expiry. This is not a full TUF implementation; it does not prevent withholding a release. The app rejects downgrades and rechecks the approved package before download.

## Release procedure

1. Merge the reviewed change via PR. Use a clean checkout of remote main with locked dependencies, validated offline packages and reviewed builder cache. Run `Validate-LocalDeck.ps1` and `scripts/qa/Test-NativeCandidate.ps1`. Build via `./Publish-LocalDeck.ps1 -TrustCandidate -PrepareCandidate -DownloadBaseUrl https://localdeck.nl/downloads/releases/2.1.0`. Never distribute a work directory.
2. Copy the sealed candidate to a new private QA directory. Use `./scripts/trust/Approve-Release.ps1 -Preview -Candidate <QA>` for a test-only verification receipt. Verify with the local checker. Keep the two original files unchanged.
3. Complete [every Windows row](WINDOWS-TEST-MATRIX.md) on the same pair. Store reports privately. An evidence JSON contains a tests array with one record per Windows 11 release (24H2, 25H2, 26H2): windows11, arch (x64), exe and zip (full SHA-256), plus boolean clean, setup, extract, app, services, smartScreen, smartAppControl, reboot, uninstall and matrixComplete. These are operator attestations, not automatic detection. Missing or false results block publication.
4. Only after explicit maintainer approval, run `./scripts/trust/Approve-Release.ps1 -Candidate <QA> -Publish -Evidence <report.json>`. Check the details before typing the exact release confirmation. This command finalizes into downloads, creates a GitHub draft, verifies its digests, then publishes. On interruption inspect the existing directory and draft manually. Never overwrite a release.
5. The separately hosted Website 3.0 checks the release on its next approved sync. Use verify mode for manual confirmation in the authenticated release panel. Confirm the live windows.json and both HEAD responses. The public verifier processes files locally; it does not replace an independent pinned client if the website itself is compromised.
