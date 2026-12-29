# Code signing policy

This policy describes how LocalDeck release artifacts are built, reviewed, signed, verified, and published.

## Project identity

- Source repository: <https://github.com/Platinum-Radio/LocalDeck>
- Product website: <https://localdeck.nl/>
- License: [Apache License 2.0](LICENSE)
- Security policy: [SECURITY.md](SECURITY.md)
- Privacy policy: [PRIVACY.md](PRIVACY.md)
- Third-party software: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)

## Manual Windows downloads: 2.2.1

This is a separate, manual-only Windows x64 release route. It does not extend an earlier exception or authorize an automatic update. Before publishing, the maintainer must review the source commit, successful source checks, exact filenames, byte counts, SHA-256 digests and evidence for the actual files. Record any untested Windows scenarios explicitly. A rebuild requires fresh verification and approval. See the [release checklist](docs/RELEASE-CHECKLIST.md).

Publish only the installer, extract-only ZIP and `SHA256SUMS.txt` under **v2.2.1** on the approved source commit. The installer and LocalDeck executable are not Authenticode-signed. No LocalDeck Trust update receipt is issued. State this clearly: Windows may block unsigned software, and a matching hash does not identify the publisher.

Do not mark this release as GitHub Latest. Keep the existing stable and beta feeds and the older clients' signed release, revocation and recovery paths intact. LocalDeck 2.2.1 only compares a version number on request. The [version endpoint](https://localdeck.nl/api/version.php) is not an update manifest, a package source or a trust decision.

## Manual Windows downloads: 2.2.0 only

The maintainer may release **only** the [recorded Windows x64 pair](docs/manual-220.json) from [reviewed source #23](https://github.com/Platinum-Radio/LocalDeck/pull/23) for manual download, without an Authenticode signature or a LocalDeck Trust receipt. This is separate from signed updates. It requires explicit maintainer review and merge of this policy, the exact hashes, sizes and source commit, successful source checks and the [manual release checklist](docs/RELEASE-CHECKLIST.md). It does not cover rebuilds, a different tag or later versions.

The evidence is 243 local automated tests, offline runtime and service tests, an extracted installer payload check, a folder-mode startup and two migration plans. This is **not** a completed clean Windows matrix, installation test on all supported builds or proof of SmartScreen reputation. Disclose the test limits and that Windows can block the files.

Do not mark this release as GitHub Latest, add it to an automatic feed or the verified download catalogue, create a Trust receipt, or present the checksums as publisher authentication. No change to signed-update verification, recovery, revocations, client preferences or Authenticode release requirements is authorized by this exception.

## LocalDeck Trust (signed update channel for earlier clients)

The maintainer signs the release manifest, not the Windows executable. LocalDeck Trust does not provide an Authenticode identity. Windows may block unsigned applications. It never satisfies the signed-only preference. See [the operating procedure](docs/TRUST.md). No third-party signing service, certificate installation or account is required to verify updates. Authenticode remains a separate optional build route.

The 2.0.1 exception did not carry over. The maintainer separately approved the [specific 2.1.0 Windows x64 pair](UPDATES.md) without Authenticode or the complete clean Windows matrix. The verified signed payload has SHA-256 `cfbdde587cd0d7be58bff9a82257f2fb7c467cc7a5a5179de9465562baccd6ec`, `windowsTested: false` and `signed: false` in the manifest. This approval does not cover rebuilds or later versions. The standard approval script is unchanged. Trust candidates are private until the source, artifact hashes and Windows evidence are reviewed and separately approved. The controls below apply separately to the optional Authenticode route.

## Team roles

- Committer and reviewer: [Platinum-Radio](https://github.com/Platinum-Radio)
- Release and signing approver: [Platinum-Radio](https://github.com/Platinum-Radio)
- External contributors: contributors listed in the [repository history](https://github.com/Platinum-Radio/LocalDeck/graphs/contributors)

All maintainers with release or repository access must use multi-factor authentication. Contributions from people without direct commit access require review before merge. A signing request requires a separate, explicit release approval; a successful build alone is not approval to sign or publish.

## Trusted build origin

Authenticode-signed public artifacts must:

1. originate from the public LocalDeck repository;
2. be built from an immutable commit and version tag on a GitHub-hosted Windows runner;
3. use the committed `pnpm-lock.yaml` with frozen dependency resolution;
4. use runtime sources fixed by version, size, SHA-256, license, and upstream URL in `runtime-packages/runtime-sources.json`;
5. pass the source integrity workflow and all LocalDeck release checks;
6. be uploaded as a GitHub Actions artifact before signing;
7. pass origin verification, malware scanning, configured artifact rules, and manual approval;
8. be Authenticode-verified after signing; and
9. receive release SHA-256 values only after signing is complete.

Fork pull requests never receive signing credentials and cannot submit release-signing requests.

## What may be signed

The LocalDeck project may sign only LocalDeck artifacts produced by its trusted workflow. It does not apply the LocalDeck release signature to unrelated upstream binaries. Upstream runtime files may be included under their original licenses and signatures if redistribution is permitted.

The intended signed outputs are:

- the LocalDeck application executables and project-owned helpers;
- the Windows NSIS installer; and
- the outer release package where the signing format supports it.

A release fails closed if a required signature, timestamp, publisher, or verification result is missing.

## Privacy and user control

LocalDeck does not transfer project files, databases, captured messages, local certificates, private keys, or diagnostic contents to the release service. Network requests occur only for documented features that the user enables or invokes, apart from the configurable update check described in [PRIVACY.md](PRIVACY.md). Telemetry is not implemented.

The installer and application warn before privileged system changes. Windows-service registration, trusted local certificate installation, hosts or DNS changes, and complete project deletion require an explicit user action. LocalDeck includes an uninstall path and documents which project and runtime data may remain.

## Verification

Users can verify a signed release in PowerShell:

```powershell
Get-AuthenticodeSignature -LiteralPath '.\LocalDeck-Setup.exe' | Format-List Status, StatusMessage, SignerCertificate, TimeStamperCertificate
Get-FileHash -LiteralPath '.\LocalDeck-Setup.exe' -Algorithm SHA256
```

For Authenticode releases, the Authenticode status must be `Valid`, the publisher must match the release metadata, and the SHA-256 value must match both GitHub Releases and LocalDeck.nl.

## Revocation and incidents

If a signing credential, workflow, release artifact, or maintainer account may be compromised, publishing stops immediately. Maintainers will preserve evidence, notify any applicable issuer, revoke affected trust where required, remove affected downloads, publish a security notice, and issue a clean replacement from a reviewed commit.
