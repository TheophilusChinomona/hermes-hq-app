# HQ 2 Preview for Apple silicon

The unlisted download is at `https://gethqapp.com/beta`. Anyone with the link can download the beta. Keep the path out of public navigation and sitemaps. Both the page and the beta endpoints request no indexing.

Quit HQ 2 Preview and its Workspace, unzip the download and drag **HQ 2 Preview** to Applications. Replace a previous preview if prompted. Open it there. The preview uses its own bundle ID, Keychain groups and local profile. Stable HQ stays installed. Previews through 2.0.4 and builds made with `package:mac-preview` require this one-time manual install.

The signed beta checks 30 seconds after launch and every six hours. Use **HQ 2 Preview → Check for Updates…** at any time. Electron downloads a newer signed app and offers **Restart and Install** or **Later**. Choosing Later lets you finish work before quitting. Close the separate Workspace first. The menu also offers **Restart to Update…** until you quit.

## Ship a new beta

Only publish a reviewed build from a trusted Mac. Source pushes alone do not release software. Use the same Apple team and bundle identifiers, the preview Workspace profile, Xcode and pinned native source described in the [README](../README.md). Authenticate Wrangler for the existing HQ Cloudflare account. For notarization, use a notarytool Keychain profile in `HQ_NOTARY_PROFILE`, or the signing Mac’s existing App Store Connect API environment.

1. Increase the 2.x.y version in `scripts/beta.json`. Keep one publisher active at a time. Never change a ZIP already published at a versioned URL.
2. Run `npm run check:design`, `npm run check` and `node --test website/beta.test.mjs`. Review failures before distribution.
3. Run `npm run package:beta`. This creates a signed Apple silicon bundle and ZIP under `release/beta`, with menu and vault checks. Run `npm run notarize:beta` to submit the app to Apple, staple the ticket and verify the extracted ZIP with Gatekeeper.
4. Run `npm run publish:beta` to publish the verified ZIP under `hermes-hq-downloads/beta/`. The publisher verifies the public ZIP against its local SHA-256 before switching `beta/latest.json`. It checks the old and current versions against the live feed. Check the page and run Check for Updates from a copy of the preceding beta.

The Worker serves a single release record with `version`, `size` in bytes and lowercase hexadecimal `sha256`. The download URL is derived from that version. The beta uses the [Electron macOS updater](https://www.electronjs.org/docs/latest/api/auto-updater) with a [Squirrel.Mac](https://github.com/Squirrel/Squirrel.Mac) endpoint at `/beta/mac/arm64/<installed-version>`. It returns HTTP 204 for the current version and newer clients. An older client gets the HTTPS ZIP URL, version, hash and size. Keep earlier ZIPs available for in-flight downloads. To stop distribution of a bad build, restore the previous verified manifest and publish a higher fixed version for affected Macs.

## Website integration

The preview page uses the site’s shared `/style.css`, local Inter font, HQ artwork and fictional desktop screenshots under `/art/`. Keep the site’s `src/beta.mjs` and this repository’s [reference module](../website/beta.mjs) together when editing the page. Verify both appearances with a local release record. The page needs no JavaScript.

The active gethqapp.com Worker uses the existing DOWNLOADS bucket. The beta module and routing change are kept in [website](../website) for reference. When preparing a fresh Worker checkout, compare with the live site first. Copy `beta.mjs` into its `src` directory and apply `worker.patch` at the site root only if those routes are missing. Verify the beta module, Worker, assets, stable appcast and existing host redirects before deploying. For an empty channel, deploy the Worker first and use `npm run publish:beta -- --initial` to create the first release record. Subsequent beta releases require no Worker deploy. Keep the native Mac and Windows downloads and stable Sparkle feed independent.
