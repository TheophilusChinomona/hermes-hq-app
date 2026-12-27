# HQ 2 Preview for Apple silicon and Intel

The unlisted download is at `https://gethqapp.com/beta`. Anyone with the link can download the beta. Keep the path out of public navigation and sitemaps. Both the page and the beta endpoints request no indexing.

Both builds require macOS 26 or later for Workspace. Open **Apple menu → About This Mac**. Choose **Apple silicon** for an Apple M-series chip or **Intel** for an Intel processor. The page lists only published builds.

Quit HQ 2 Preview and its Workspace, unzip the download and drag **HQ 2 Preview** to Applications. Replace a previous preview if prompted. Open it there. The preview uses its own bundle ID, Keychain groups and local profile. Stable HQ stays installed. Previews through 2.0.4 and builds made with `package:mac-preview` require this one-time manual install.

The signed beta checks 30 seconds after launch and every six hours. Use **HQ 2 Preview → Check for Updates…** at any time. Electron downloads a newer signed app and offers **Restart and Install** or **Later**. Choosing Later lets you finish work before quitting. Close the separate Workspace first. The menu also offers **Restart to Update…** until you quit.

## Ship a desktop beta

Use one reviewed checkout and one publisher at a time. A source push alone does not release software. Keep the Apple team, app IDs, preview Workspace profile, pinned native sources and Apple signing configuration described in the [README](../README.md). The Intel launch and Keychain tests on an Apple silicon builder require Rosetta. Check the app on physical Intel hardware when available.

1. Increase the shared version in `scripts/beta.json` and write the matching `release-notes/mac-VERSION.json`. Run `npm run check:design`, `npm run check` and `npm run test:beta`. Review failures before distribution.
2. On a trusted Mac with the signing identity, `npm run package:beta` builds and tests both architectures. The [split build](#separate-build-and-signing-macs) keeps compilation on a separate worker. Both paths check extension architectures, the native menu, the hardened runtime and Keychain persistence.
3. Run `npm run notarize:beta` to submit both apps to Apple, staple each ticket and check the extracted archives with Gatekeeper. Set `HQ_NOTARY_PROFILE` to a notarytool Keychain profile or use the signing host’s App Store Connect configuration. Packaging and notarization accept `-- --arch=x64` or `-- --arch=arm64` for retries.
4. Build and verify [both Windows installers](windows-beta.md#sign) at that same revision. Transfer the verified installers and receipt from the trusted Windows runner to `release/` on the publishing Mac. Set `HQ_WINDOWS_RECEIPT_SHA256` from the authenticated signing job log.
5. Use `npm run publish:beta` with the existing R2 credentials. The publisher checks both signed Mac archives against the shared source fingerprint, compares the Windows installers with the signing receipt, uploads the four immutable files and downloads each to check its size and SHA-256. After rechecking the current version it switches the page and all feeds in one write to `beta/desktop.json`. It checks the live links, the preceding version’s offer and the new version’s HTTP 204. Check an update and restart from the preceding public build on each available platform.
6. Only before the first signed Windows release, use `npm run check:beta:windows` on a builder with the .NET SDK. Transfer `release/windows-check.json` from that build to the publishing Mac. In this case use `npm run publish:beta -- --pending-windows-signing` in place of step 5. Both Windows apps and both native speech modules must match their target architectures. No unsigned downloads are offered. This option stops working once Windows is live.

### Separate build and signing Macs

Run `npm ci` from the same clean sources on both hosts. For each of `arm64` and `x64` on the trusted builder, run `python3 -B scripts/beta-input.py --arch=ARCH`. The job runs the packaged app on an isolated copy, builds the matching Keychain probe and prints a SHA-256 for its signing-input ZIP. Keep credentials off the builder. Transfer the input over the authenticated build connection and compare the digest directly with the build log. On the signing Mac run `python3 -B scripts/beta-input.py --arch=ARCH --seal PATH-TO-INPUT.zip --sha256 BUILDER-DIGEST`. The signer checks the source fingerprint, signs Electron and each sandboxed component, verifies the shipped identities and runs the Keychain probe. Only the final notarized ZIPs can ship.

### Channels and recovery

| Target | Release directory | Feed beneath `/beta/` |
| --- | --- | --- |
| Apple silicon | `release/beta/` | `mac/arm64/<installed-version>` |
| Intel | `release/beta/x64/` | `mac/x64/<installed-version>` |
| Windows x64 | `release/` | `windows/x64/<installed-version>` |
| Windows ARM64 | `release/` | `windows/arm64/<installed-version>` |

The [Worker](../website/beta.mjs) reads one version with a `mac` object and, once enrolled, a `windows` object. Each object must contain both `arm64` and `x64` records with byte size and lowercase SHA-256. The original `beta/latest.json` is a read-only migration fallback. Deploy the Worker when the handler or layout changes. New app versions need only the coordinated publisher.

The running executable selects its own feed. Older clients get a version, HTTPS URL, hash and size. Current and newer clients receive HTTP 204. Retain older files for in-flight updates. Never overwrite a versioned URL. To halt a bad rollout, restore the last verified complete desktop record and issue a higher fixed version. Clients never downgrade.
