# HQ Bot design and review

This repository contains HQ Bot’s Electron app and native iPhone and iPad integration. Before changing any screen, control, copy or interaction, read the [design guide](DESIGN.md#before-opening-a-pr) and inspect the closest existing example on each platform.

- Follow the [navigation limits](DESIGN.md#navigation-limits). A visible pin takes one action. Work takes two via More. Settings pages take two on desktop, three at ≤800 px and three on iPhone and iPad via More → Settings. Keep details in their parent and count every further selection. Test ordinary entry, supported pins, direct search and return.
- Use the [PR template](.github/pull_request_template.md) and [review rules](CONTRIBUTING.md). Report routes and counts on all three platforms, the reused pattern, evidence from fictional fixtures and actual results. Check the draft with `npm run check:pr -- /path/to/pr.md`.
- Place the change in its owning surface. Preserve the conversation, pins, direct search and current profile. Keep local app preferences separate from shared Hermes settings.
- Start with [the shared components](src/components/ui.tsx), [base styles](src/base.css) and [design tokens](src/tokens.css). Extend a shared pattern once when multiple screens need it. Scope feature layout to that feature.
- Check the [relevant states](DESIGN.md#states-and-recovery), both appearances, increased contrast, reduced motion and transparency, keyboard focus, VoiceOver, large text and the smallest affected layout. Use the fictional desktop and iOS fixtures. Keep personal data, keys and live conversations out of references.
- Run `npm run check:design` for UI changes and `npm run check` before handing off changes to shared behavior. Report any skipped or failing checks.
- For deliberate changes to a shared rule, update the guide, implementation and affected tests together. Inspect the actual screenshot and diff before replacing any reference. Never refresh unrelated snapshots to clear a failure.

## Desktop and iOS parity

Desktop includes Apple silicon and Intel Macs and Windows x64 and ARM64. Apply each desktop change to the shared Electron implementation and test the corresponding behavior on every supported target. Keep native adapters behind the same user-facing behavior wherever the OS permits. Document and test OS-specific exceptions. A Mac-only implementation does not complete a shared desktop change.

Release all desktop targets from the same source and `scripts/beta.json` version through [the coordinated publisher](docs/mac-beta.md). Run `npm run test:beta` and check both Windows architectures even during publisher enrollment. Preserve the existing bundle IDs, installer identity and architecture-specific feeds. Never publish a single architecture, the unsigned signing inputs, or test-certificate installers.

Treat every user-facing feature or behavior change as a desktop, iPhone and iPad change unless the user limits the scope. Inspect both implementations, keep synced formats compatible in both directions, and use the platform’s native controls. Implement and test the corresponding workflow on both before handing off. State any platform limitation explicitly. Keep each device’s approvals and drafts local. For Tiles, include the shared dashboard tests in `npm run check` and run `npm run test:ios-tiles` on a Mac with the simulator toolchain.

## Release notes

Before building an iPhone and iPad release, write `release-notes/ios-BUILD.json`: a one-line summary, short New, Improved and Fixed items, and what to test, in plain English. Copy the shape of an existing note and cover everything since the last public build. A numbered build does not assemble without it. `python3 scripts/release-notes.py testflight ios BUILD` prints the What to Test text, and the same note feeds What Changed in the app, the website and Discord. Never put tester names in it, because this folder is published; pull request authors go in `prs`.

For a Mac release write `release-notes/mac-VERSION.json` in the same shape, with the app’s version as `build`. The build bundles it, and What Changed appears in More and About once the first one exists.
