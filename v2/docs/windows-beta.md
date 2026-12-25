# HQ 2 Preview for Windows

Not released yet. Builds go to testers only once they are signed.

## Build

On a Mac or a PC, `npm run build`, then `node scripts/package-windows.mjs --arch=all` writes an app folder for each processor to `release/`. On a PC with [Inno Setup 6](https://jrsoftware.org/isinfo.php), add `--installer` for `HQ-2-Preview-<version>-<arch>-setup.exe`. The version comes from `scripts/beta.json`.

The installer is for the current user and needs no administrator. It goes to `%LOCALAPPDATA%\Programs\HQ 2 Preview`, adds a Start menu shortcut, and replaces an earlier version in place. Uninstalling removes the app, the shortcut and its `hermes://` links. Chats and settings stay for a later install.

## Sign

Set `HQ_WINDOWS_SIGN` to a complete signing command with `$f` where the file goes, for example `"C:\…\signtool.exe" sign /fd sha256 … $f`. It signs the app, its libraries, the installer and the uninstaller. Keep the same publisher for every release: an installed copy refuses an update from any other.

## Updates

Only signed builds look for updates, 30 seconds after launch, every six hours, and from **Help → Check for Updates…**. The app asks `/beta/windows/<arch>/<installed-version>`, downloads the installer, and checks its size, SHA-256, publisher and version before offering **Restart and Install** or **Later**. Later installs when HQ quits.

The feed in [website](../website) reads `beta/latest-windows.json`:

```json
{ "version": "2.1.0", "x64": { "sha256": "…", "size": 1 }, "arm64": { "sha256": "…", "size": 1 } }
```

Upload both installers under `beta/` before changing that file, and never change an installer that is already published. The live site does not have these routes yet.

## Check

`packaging/windows/ci.yml` runs on a Windows test machine. Its installer job signs two versions with a made-up publisher, installs the first, lets it update itself to the second, installs over a running copy, and uninstalls. `check-installer.ps1` trusts that publisher and redirects gethqapp.com on the machine it runs on, so never run it on a PC someone uses.
