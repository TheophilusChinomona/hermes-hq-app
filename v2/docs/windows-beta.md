# HQ 2 Preview for Windows

The website lists Windows x64 and ARM64 together once both installers are signed by a trusted publisher. The shared desktop version comes from `scripts/beta.json`.

## Build

On a Mac or a PC, `npm run build`, then `node scripts/package-windows.mjs --arch=all` writes an app folder for each processor to `release/`. On a PC with [Inno Setup 6](https://jrsoftware.org/isinfo.php), add `--installer` for `HQ-2-Preview-<version>-<arch>-setup.exe`. The version comes from `scripts/beta.json`.

The installer is for the current user and needs no administrator. It goes to `%LOCALAPPDATA%\Programs\HQ 2 Preview`, adds a Start menu shortcut, and replaces an earlier version in place. Uninstalling removes the app, the shortcut and its `hermes://` links. Chats and settings stay for a later install.

The speech engine in `resources/speech` comes from the npm package locked in `package-lock.json`, one for each processor. The build downloads it and checks it against the lockfile.

## What works differently from the Mac

- **On-device speech** needs a model, downloaded in **Settings → Voice & microphone** and kept in the app's data folder: about 71 MB for English, German or French, 156 MB for Spanish, and 682 MB for one that covers 25 other languages and needs about 1.3 GB of memory while listening. Chinese as written in Taiwan and Hong Kong, and Cantonese, are not covered.
- **Maps** are drawn from OpenStreetMap tiles, kept on the PC, with the credit OpenStreetMap asks for.
- **Documents** show their first page. HQ draws Word and PowerPoint files itself in a sealed page without network access, and Windows draws rich text. Older Office files show one only when an app on the PC supplies it.

## Sign

Use an organization [Azure Artifact Signing](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) Basic account with a **Public Trust** certificate profile. A representative must complete Microsoft’s identity validation. Grant only the certificate profile signer role to the release identity at profile scope. Keep the approved subject stable across renewals. The app compares the verified publisher name of its own executable and each update.

Run `npm ci` and `npm run package:beta:windows` on a trusted, authenticated Windows runner with PowerShell 7.4+, Python, Node, NuGet, the Windows SDK SignTool, the .NET SDK and Inno Setup 6. Configure `HQ_SIGNING_ENDPOINT` for the account’s region, `HQ_SIGNING_ACCOUNT`, `HQ_SIGNING_PROFILE` and `HQ_WINDOWS_PUBLISHER` (the exact approved certificate subject). The [release workflow](../packaging/windows/release.yml) is a manual template for the private builder. Use a protected `windows-release` environment and federated Azure login with the client, tenant and subscription ID variables shown there. Keep all account-specific values outside the source tree.

[The signing script](../packaging/windows/release.ps1) supplies the existing `HQ_WINDOWS_SIGN` command to the packager and Inno Setup. It timestamps the app, libraries, installer and uninstaller, verifies signatures, checks the publisher, app architecture and installer version, then writes `release/windows-release.json`. Transfer the two setup files and that receipt together from the reviewed run over an authenticated connection. Set `HQ_WINDOWS_RECEIPT_SHA256` on the publishing Mac from the authenticated signing log, independently of the downloaded files. An unsigned build or test-certificate run cannot produce a production release through this script.

## Updates

Only signed builds look for updates, 30 seconds after launch, every six hours, and from **Help → Check for Updates…**. The app asks `/beta/windows/<arch>/<installed-version>`, downloads the installer, and checks its size, SHA-256, publisher and version before offering **Restart and Install** or **Later**. Later installs when HQ quits.

The [coordinated publisher](mac-beta.md#ship-a-desktop-beta) advances both Windows installers and both Mac ZIPs in the same `beta/desktop.json` release. The website uses the same record. Keep the existing publisher, Inno Setup AppId and immutable filenames for in-place upgrades.

## Check

The [test workflow](../packaging/windows/ci.yml) exercises app packaging and installer updates on x64 and ARM64. Each installer job signs two versions with a disposable test identity, installs the first, lets it update itself to the second, installs over a running copy and uninstalls. Only run `check-installer.ps1` on an isolated disposable runner because it trusts a test publisher and redirects gethqapp.com on that machine.
