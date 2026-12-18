# Release findings and acceptance tests

[Audit overview](../hq-v2-parity.md) · [Verification record](verification.md) · [Filter the findings](hq-v2-release.csv) · [All Mac gaps](gaps.md)

These findings overlap the workflow list and include shared issues, regressions, test problems, changes in progress and release checks. P0 and P1 indicate my recommended sequence. The same severity can cover a reproduced failure or a high-impact test that is still outstanding.

**Reproduced** means a test or replay showed the result. **Confirmed** means the evidence is in the source, packaging or recorded configuration. **Needs proof** requires a specific additional test. **Protected** marks a behavior worth preserving.

| Section | Findings |
|---|---|
| [Conversation and delivery](#conversation-and-delivery) | F01–F09 |
| [Accounts and distribution](#accounts-and-distribution) | F10–F16 |
| [Shortcuts and settings](#shortcuts-and-settings) | F17–F20 |
| [iPhone and iPad](#iphone-and-ipad) | F21–F32 |
| [Other clients and release scope](#other-clients-and-release-scope) | F33–F35 |
| [Later edits and test fixtures](#later-edits-and-test-fixtures) | F36–F40 |
| [Mac layout and keyboard](#mac-layout-and-keyboard) | F41–F42 |

## Conversation and delivery

### F01 · Tagged reasoning reaches the reader

*P0 · Reproduced · Mac chat · B24 B27–B30 B63 B65 B67–B68 B70–B72*

Fictional tagged text appeared during streaming, after reload, in the Bot list, both searches, copy, read-aloud input and Markdown export. The native reference removes seven tag types and preserves code.

**Acceptance test**<br>
Use the same visible text for each destination. Retest partial tags, Markdown, literal code, malformed and split tags, completed messages and reconnect. Check actual content and match counts.

### F02 · Literal user messages disappear

*P0 · Reproduced · Mac chat · B07–B09 Q01–Q02*

The history matcher removes a user’s `NO_REPLY`, `HEARTBEAT_OK` and a silence marker with an unmatched opening bracket. It accepts user messages and incomplete brackets.

**Acceptance test**<br>
Preserve every literal user word. Classify only the correct source, message type and whole assistant reply. Keep regular prose and recover visible history on reload.

### F03 · Silence depends on the delivery path

*P0 · Reproduced · Mac chat · B01–B06 B46–B47*

Decorated, spaced, localized and bracketed assistant stand-ins appeared in saved chat. The main Bot Chat was quiet only after the gateway delivery filter ran. An ordinary chat still printed the live marker.

**Acceptance test**<br>
Run the same input through live completion, stored history, resumed work, scheduled delivery and previews. A quiet turn must stop its spinner without adding a blank bubble.

### F04 · Internal context becomes conversation text

*P0 · Reproduced · Mac chat · B10–B15 B22–B23*

Memory, routing, heartbeat, task snapshots, steering, historical attachment text and scheduled wrappers reached the reader in synthetic examples.

**Acceptance test**<br>
Show the user’s instruction, requested file and actual result. Keep quoted examples. Avoid a global substring blacklist. Compare markup, preview, export, audio and search.

### F05 · Missing status and recovery information

*P0 · Reproduced · Mac chat · B16–B18 Q68–Q76*

Model switch, failed request and withheld content did not each produce the expected distinct feedback.

**Acceptance test**<br>
Distinguish silent work from withheld, failed, paused, uncertain and cancelled turns. Give only valid actions and test after migration or reconnect.

### F06 · History loses tool failure information

*P0 · Reproduced · Mac and gateway · B35 B41 B54 Q41 R33*

The renderer recognized the supplied error flag. The tested display projection removed it and could strip a saved task result. The panels cannot restore data they never receive.

**Acceptance test**<br>
Verify the gateway contract on a failed quiet tool and a successful task receipt. Preserve a safe reason and necessary typed data through storage and reload. Never hide a failure to reduce clutter.

### F07 · New cards degrade into tool history

*P0 · Reproduced · Mac cards · B55–B62 R10–R32 R67–R80*

HQ accepted all eight test payloads. Mac failed the expected text or action checks for an alert, a draft, a question, a check-in, products, an order, flights and hotels.

**Acceptance test**<br>
Render each valid card and an accessible fallback. Use test doubles for every action. Show recipient, amount or destination accurately. Require an explicit decision and never act on a malformed result.

### F08 · Saved card state and reply envelopes

*P0 · Reproduced · Mac cards · B36–B42 R81–R88*

Past draft and ask context, stock lead text, answer metadata, alert, task receipt and task proposal did not render as expected.

**Acceptance test**<br>
Reopen after an answer elsewhere. Keep one visible outcome and no active duplicate buttons. Restore edits, revised tasks and failures. A replay must never send, buy, book or approve.

### F09 · Completed narration stays in the way

*P1 · Reproduced · Mac chat · B33–B34 B43–B45 B48–B54*

A live note is useful during work. In One Line and At the Bottom the Mac also leaves settled narration visible. Successful housekeeping adds extra rows.

**Acceptance test**<br>
Fold eligible progress into expandable work only for the supported layouts. Keep the final answer, calls with visible failure, user decisions, media, scroll position and all five modes.

## Accounts and distribution

### F10 · Same Bot after a gateway change

*P0 · Needs proof · Mac and gateway · M02 M04 M06 M09–M13 C38 C42*

Separate local and remote windows, account credentials and a native companion create multiple identity boundaries. A profile name is insufficient to restore a chat.

**Acceptance test**<br>
Use two fake gateways with identical names and session IDs. Try offline cold start, revoked access, switch mid-upload, reconnect and restart. Assert that no draft, alert, file or credential crosses an account.

### F11 · Approvals, claims and sensitive actions

*P0 · Needs proof · Mac and gateway · C39 C40 M35–M38 M65–M68 W57 S27 S28 S35 S41–S43*

An available renderer or saved configuration leaves expiry, policy, duplicate actions and cross-device claims unproven.

**Acceptance test**<br>
Test all decisions with fakes. Claim on a second client and retry while offline, expired, read-only or signed out. Verify a refusal, one effect at most, redacted logs and no stale action on return.

### F12 · Phone service points at a placeholder

*P0 · Confirmed · Mac companion · M47–M49*

The compiled 2.0.4 Workspace helper contains api.samplehost.invalid. The public Phone Calls client uses the placeholder. The corresponding 1708 target uses the production service host. No call was made.

**Acceptance test**<br>
Keep provisioning unavailable until the intended integration is packaged. Inspect the shipped binary and test setup, cancellation and failure with a stand-in. Do not enter credentials into a placeholder build.

### F13 · Opening a destination loses context

*P0 · Confirmed · Mac companion · M03 M07 M08 M13 M15 M16*

The bridge accepts a place ID. It does not transport the active gateway, session, selected turn, unsent text or authorization. The separate Workspace may require sign-in. SSH and Cloud search can land at home.

**Acceptance test**<br>
Validate same-account selection and a clear return path before treating a route as a completed port. Test a cold start, a wrong active gateway, unavailable Workspace and an unsupported link.

### F14 · Preview identity and updater boundary

*P0 · Confirmed · Mac distribution · M13 M21 M36 M38*

The standalone preview has its own identity. Its packaging deliberately rejects automatic updaters. The inspected Mac apps do not ship the iOS extensions or APNs entitlement.

**Acceptance test**<br>
Define release identity, update and rollback paths. Test upgrade from the last signed client, secure state migration, safe fallback, background delivery and actions while closed. Keep a working old installation until verified.

### F15 · Source and preview need separate tests

*P1 · Confirmed · Mac distribution · M15 M16 M62 S01 C53*

The staged 2.0.4 source predates the current helper panel, Bot instruction editor, settings search and availability modules. Chat proof agrees across both. Other rows use the newer source.

**Acceptance test**<br>
Package the actual release candidate and rerun all destination, profile and feature tests. Confirm the displayed version, browser component, entitlements and embedded helper use the intended versions.

### F16 · Remote actions have different limits

*P0 · Confirmed · Mac remote · W01–W35 W39 W40 S02 S32*

Current code restricts local tools in remote windows. Kanban, Tasks and local memory are blocked. Jobs, Tiles, folders, setup and diagnostics can expose less than local windows.

**Acceptance test**<br>
Run the remote column against a supported test gateway and a restricted one. Enforce capability checks in both UI and IPC, preserve a route back and never execute a remote request on the Mac by accident.

## Shortcuts and settings

### F17 · Existing shortcuts lead to different actions

*P1 · Confirmed · Mac shortcuts · H01 H03 H09 M18*

HQ maps Command-N to New Chat. Mac opens New Bot. Shift-Command-G opens Gateways. HQ assigns that shortcut to Find Previous. New Chat moved to Shift-Command-N.

**Acceptance test**<br>
Test menus, keyboard help, focus in editors, Find, modal windows, custom key bindings and destinations after reordering. Reconcile each conflicting assignment.

### F18 · Local backup is only part of migration

*P0 · Confirmed · Preferences · S03 S04 Y01–Y62*

The 62 sync records cover settings, libraries and families of keys. Local controls or local import alone do not establish synchronization across profiles or clients.

**Acceptance test**<br>
Restore an older export into a blank account. Verify conflicts, merge versus replacement, unknown keys, rejected writes, sensitive omissions, versioning, disconnect and recovery. Keep local app preferences separate from shared Hermes settings.

### F19 · Configuration coverage depends on the profile

*P0 · Confirmed · Hermes settings · K002 K032 K033 K040 K044 K061*

A new profile omitted speech provider and the Singularity image. Seeding restored the speech provider only. Two fields offered one choice and toolsets needs interactive setup.

**Acceptance test**<br>
Check new and upgraded profiles. Show inherited and overridden values accurately. Test the effective provider and sandbox in a safe fixture. Verify explicit support or retirement of the missing backend field.

### F20 · Writing a field is different from observing its effect

*P1 · Needs proof · Hermes settings · K001–K100 S19 S30 S32 S35*

95 scalar or list fields changed and read back. Fallback ordering and stale writes passed separately. The active runtime and managed-policy outcomes were not exercised for every value.

**Acceptance test**<br>
Restart and check the affected behavior for each setting. Test invalid inputs, an unavailable provider, another editor, read-only accounts, rollback and secrets. Confirm the setting belongs to the intended Bot.

## iPhone and iPad

### F21 · Changed native test contract prevents a clean test build

*P0 · Confirmed · iPhone and iPad · I46 C38*

The original recovery test still references LostSends.maxCharacters. Build 1708 removed that symbol. The broad comparison needed one temporary test-only edit. No product code was patched.

**Acceptance test**<br>
Update the removed size expectation to prove exact text preservation. Keep the limit on retained entries, reject whitespace-only input and run from an unmodified checkout before release.

### F22 · Task filter can abort without a search item

*P0 · Reproduced · iPhone and iPad · T01*

A test using the compact filter fallback crashed in both HQ and v2. UIKit requires the implicit search item to be used in a toolbar. The explicit search item variant passed in the audit.

**Acceptance test**<br>
Handle the missing-item path safely and test the actual search bar with Tasks, Jobs and Library. Check small devices and lifecycle transitions. A general production crash has not been established.

### F23 · Dock loses count and can announce stale issues

*P0 · Reproduced · iPhone · I33 M22 M35 M72*

A generic dot replaced the count and urgency colors. A new issue summary with the same count did not reliably reach the accessibility value. A stand-alone dock test also confirmed this when instantiated on iPad.

**Acceptance test**<br>
Preserve count and urgency without relying on color. Change only the description, change a count, clear both and switch accounts. Verify with VoiceOver on an actual iPhone. iPad normally uses a different bar.

### F24 · Direct Files shortcut becomes nested

*P1 · Reproduced · iPhone and iPad · I09 W31 S10*

With the same folder and an enabled shortcut, HQ opened Files in one tap. Build 1708 required Inspector then Files. Both showed the expected file and subfolder. Check room and read-only eligibility separately.

**Acceptance test**<br>
Retain the enabled shortcut or explicitly document the new interaction. Check an iPhone, iPad and split view, each with a working folder, no folder, a Bot Chat and a normal session.

### F25 · Fresh list no longer promotes active work

*P1 · Confirmed · iPhone · I47 C03 C40*

The default fresh Hermes list no longer promotes separate Needs Input and Working sections. Indicators and filters remain. Project selection can change which waiting rows also enter the general list.

**Acceptance test**<br>
Test a waiting clarification and a running session inside and outside a kept project. Preserve an obvious route to each without duplication, even with a filter or sort applied.

### F26 · Implicit fourth tab is absent

*P1 · Confirmed · iPhone · I49 M14 M22*

An explicit four-item saved order survived. The earlier default did not have to be stored. A returning user without saved pins can now lose their one-tap Workspace entry.

**Acceptance test**<br>
Exercise a fresh install and an upgrade with no stored order. Keep intentionally empty slots, custom pins, OpenClaw and iPad behavior independent. Check the default for each account.

### F27 · Bubble text falls below the app target

*P1 · Reproduced · iPhone and iPad · I51 S06 M72*

A synthetic image with light pixels produced a ratio near 4.493. The inherited app test requires at least 4.59 for this case. HQ passed, v2 failed on both device sizes.

**Acceptance test**<br>
Restore the expected margin. Test personal and Bot colors, bright photos, dark mode, high contrast and long text. Check both actual pixels and readability by eye.

### F28 · Dark launch color discontinuity

*P1 · Reproduced · iPhone and iPad · I51 S05*

Build 1708 kept the launch asset at RGB 22,22,22 and changed the page to 18,18,18. The inherited equality test failed.

**Acceptance test**<br>
Verify a cold launch in both appearances, system appearance changes and the path from splash to restored chat. Align the surfaces if the change is unintended.

### F29 · What’s New still identifies 1.0.6

*P1 · Confirmed · iPhone and iPad · S45*

Build 1708 identifies the app as 2.0 but the current release notes still carry 1.0.6 and the previous seen identifier. An existing user may skip the 2.0 notice.

**Acceptance test**<br>
Test Settings → About → What’s New, a returning user who has seen 1.0.6, a fresh install and review cooldown. Check ID, title, actual changes and version string together.

### F30 · Changed geometry and menu assumptions

*P1 · Needs proof · iPhone and iPad · I13 I14 I45 T01–T40*

Old header, favorite-row, bar, settings and menu expectations failed. A separate test passed eight model panel states at four widths. Both tablet builds jumped 116 pt on a favorite toggle.

**Acceptance test**<br>
Check the approved layouts, focus restoration, large type, motion, archive and undo, menu order, hidden commands and position. Change only tests for explicitly approved design changes.

### F31 · Do not reopen fixed 1706 findings

*P1 · Protected · iPhone and iPad · I16 I46*

1708 retains full unconfirmed message text. Explicit thread context now ends at the selected message. Automatic busy routing still uses the tail. The Mac still needs full side-thread behavior.

**Acceptance test**<br>
Keep a long-message recovery test. Branch through row 2 of a 32-row conversation and verify no later context. Repeat with a missing anchor and a separate automatic busy route.

### F32 · Extensions and private permissions on hardware

*P0 · Needs proof · Apple distribution · M27–M40 A01–A18*

The 1708 archive contains Share, Notifications and Talk Activity extensions. Simulator tests do not establish provisioned push, device access, widgets, Siri or locked-device behavior.

**Acceptance test**<br>
Use dedicated test accounts and devices. Check authorization changes, focus modes, lock screens, app termination, delivery routing, permissions, tap targets, stale actions, revocation and uninstall.

## Other clients and release scope

### F33 · No equivalent primary Mac client

*P0 · Confirmed · OpenClaw · M73–M80*

HQ provides a separate account, gateway, chat, work, capability and system experience. The Electron app primarily serves Hermes. Having a companion entry does not establish equivalent state.

**Acceptance test**<br>
Verify every OpenClaw destination with a fake account, pairing, permissions, reconnect and unavailable features. Keep its data and similarly named Hermes profiles separate.

### F34 · Windows and platform-specific scope

*P1 · Needs proof · Other clients · M81–M85 M22 M29 M34 M40 C02 C43 C58 S14*

The iOS staging tree retains the Windows sources. Their presence does not establish a shipped or verified Windows v2 build. OS-specific functions remain separate from the Mac gap count.

**Acceptance test**<br>
Decide which clients ship as 2.0. For each included OS test installation, entry points, notifications, updates, offline recovery and equivalent controls. Document explicit exceptions per platform.

### F35 · End-to-end replacement criteria

*P0 · Needs proof · Release · All registers*

The standard Mac suite passed. The dedicated checks still found differences. Native test contracts, protected actions, remote behavior and installed permissions still need verification.

**Acceptance test**<br>
For the exact signed candidates require all applicable paths to pass, zero unexplained failures or skips, preserved state after upgrade and rollback and a documented result for every platform-specific exception.

## Later edits and test fixtures

### F36 · A later menu adds another tap to Files

*P1 · Reproduced · iPhone preview · I09 F24 W31 S10*

Opening the folder took three taps on the public iPhone preview with the shortcut enabled. The iPad kept Inspector in the header. The fictional folder contents matched across the tested routes.

**Acceptance test**<br>
Preserve direct folder access for eligible chats and the nested fallback. Test iPhone and iPad with a folder, without a folder, after a gateway change and after restoring a session.

### F37 · Keep the new plan meter usable

*P1 · Protected · Mac in progress · D31 M20*

The pinned Mac revision lacks the sidebar plan meter. A later isolated snapshot added it. An early popover blocked a click. After a CSS change both Electron scenarios and the rate-window tests passed.

**Acceptance test**<br>
Keep the expanded and compact controls, keyboard and pointer access, account scope, time-window reset, refresh and offline states. Confirm the change reaches the distributed build.

### F38 · Pinned Bot order differs in the demo

*P1 · Reproduced · iPhone fixtures · L20 F26*

The nine-Bot demo put Deploys and Research before Hermes in both versions. The expected order starts with Hermes. This is a shared mismatch in a fictional account.

**Acceptance test**<br>
Check the saved order at its source. Preserve explicit order on first sign-in, reconnect, migration, device change and removal of another Bot. Resolve the fixture contract before declaring a regression.

### F39 · Dropped voice stream has two outcomes

*P1 · Reproduced · iPhone fixtures · L80 M41–M49*

The original assertion expects a failure in both apps. A separate check showed that conversation playback can complete by falling back to the phone. With diagnostic fallback disabled the same interruption reports an error.

**Acceptance test**<br>
Define when the app can switch voices. Avoid repeating the spoken prefix. Test both policies, cancellation and a second failure with a real audio route.

### F40 · Mock assumptions obscure the result

*P1 · Confirmed · iPhone fixtures · L31*

Both apps received a different synthetic Bot name than expected in the performance test. Matching the fixture expectation made the focused check pass. Seven question checks needed a mock that preserved request capability state.

**Acceptance test**<br>
Align the fixture contract with the supported client. Re-run the unchanged product with versioned fixtures for old and new gateways. Keep the earlier failure visible.

## Mac layout and keyboard

### F41 · A long side-chat title briefly overlaps actions

*P1 · Reproduced · Mac layout · M72 C01 C33*

At 520 by 500 a long title can overlap the actions by 4.5 CSS pixels immediately after a resize. This occurred in the pinned source, preview payload and later snapshot. All sampled layouts fit after two animation frames.

**Acceptance test**<br>
Read all bounds in one frame. Check Back, the title and header actions throughout a resize and after layout settles in light and dark with either motion setting. Keep the immediate and settled results separate.

### F42 · Returning from a helper can steal focus

*P1 · Reproduced · Mac keyboard · C53 D33 M72*

After Escape, focus moved from a newly selected row to Collapse before Enter. All four controlled timing checks closed the panel. The helper guidance and parent draft survived reopening. The unmodified test failed once and passed ten isolated repeats.

**Acceptance test**<br>
Return from a helper. Focus a row before the next frame and press Enter. Open that helper and preserve both drafts. When the user makes no newer choice, restore focus to the intended control.
