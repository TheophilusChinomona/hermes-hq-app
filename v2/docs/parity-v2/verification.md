# Verification record

[Audit overview](../hq-v2-parity.md) · [Workflow gaps](gaps.md) · [Conversation checks](chat-and-cards.md) · [Release findings](release.md)

This is a record of local checks from 13–14 December 2026. I used disposable copies, fictional profiles, loopback services and new simulators. No real conversation, login, recipient, order or phone call was used for these comparisons. Source inspection cannot certify a production service or a complete migration.

## Comparison boundaries

| Surface | Reference or candidate | How it was used |
|---|---|---|
| Native HQ 1.0.8 | `hermes-hq-native` at `6f381b1376ddd0a65ffe9dd1d1863c5460d29f2f` | Committed reference for native behavior, tests and source locations. The local checkout also had unrelated uncommitted state. I read the commit directly. |
| Main Mac app | `hq-bot` at `15a7b38ec653efa29aabc26fd7f398affd81b33b` | The fixed baseline for workflow counts and Mac source links. Its source package identifies itself as 0.5.0. |
| Mac Preview | `HQ-2-Preview-2.0.4-arm64.zip` | Verified the extracted bundle, inspected its nested helper and ran the packaged Electron payload with the local test runtime. |
| Public HQ source | `hermes-hq-app` at `96104dafcd1227c34a49a52be01d16fe55af7d4c` | Input for the companion and the separate simulator preview. Mac Catalyst and iOS conditionals affect what can be reached. |
| Native iOS 2.0 | `release/ios-internal/1708` and its HQOriginal archive | Compared staged input to native HQ, inspected the signed archive and used source copies with separate debug identities for simulator tests. |
| Hermes | `hermes-agent` at `0d1146454c1f98757ec420f14ab480c29dc8367e` | Offline history projection, delivery logic and profile configuration tests. The replay never opens a public gateway. |

Source references use paths relative to the named repository or the 1708 staging directory. Use the pinned revision for line locations. The reference commit is deliberately independent of the public companion. A name change, file match or retained screen does not by itself prove identical behavior.

### What counts as a gap

The starting lists were the [258 HQ workflows](../hq-parity.csv), [125 navigation identifiers](../hq-routes.csv) and [100 canonical Hermes keys](../hq-settings.csv). I reconciled the [0.5 handoff](../hq-delivery.csv) against the implementation, searched related native components and tests, checked the packaged and current entry points, and split out behavior that those lists grouped together. The audit supersedes earlier counts for these specific builds. New IDs in the supporting lists refine the original rows.

- **Missing** means I found no equivalent for the named action in the main Mac app after reviewing the closest matching implementation. The companion can still offer it.
- **Partial** means a subset, handoff, incomplete restore path or visible behavior difference remains.
- **In source** covers only the described action. For instance, C49 streams text around tools. Q01–Q76 still govern how that text should be shown.
- **Verify** leaves the verdict open. M72 needs accessibility and adaptive testing across the entire app. S30, S32 and S35 need runtime checks of chat, workspace and policy behavior. Saving a configuration value is only one part.
- **Other platform** separates eight iOS and five Windows workflows. They require their own target and equivalent entry point.

The iOS column is based on related file changes. “Sources match” means the reviewed native paths were retained. It cannot prove matching build flags, services, persistence or hardware behavior. A related gap is a reason to retest that workflow. It does not count a second defect.

### How to find the evidence

| Register | Rows | What it gives you |
|---|---:|---|
| [Workflows](hq-v2-workflows.csv) | 258 | Original IDs, Mac status, remaining work, test, source locations, remote scope and iOS cross-references |
| [Chat](hq-v2-chat.csv) | 182 | Q01–Q76 for visible conversation and R01–R106 for cards, including Quick Actions |
| [Replay](hq-v2-observations.csv) | 72 | B01–B72, exact expectation and outcome on both Mac delivery paths |
| [Details](hq-v2-details.csv) | 40 | Composer, commands, conversation and desktop edge cases |
| [Release](hq-v2-release.csv) | 42 | Findings, evidence type, suggested priority and closure test |
| [Mobile](hq-v2-mobile.csv) | 51 | Every changed or added Swift file in the reviewed product directories |
| [Apple tests](hq-v2-apple-tests.csv) | 40 | Each failing inherited iPhone identifier with matched control and available tablet outcomes |
| [Retests](hq-v2-retests.csv) | 95 | Each originally skipped identifier, follow-up setup and results for both apps |
| [Routes](hq-v2-routes.csv) | 125 | Native destinations, access paths, platform restrictions and companion mapping |
| [Actions](hq-v2-actions.csv) | 81 | 18 device requests, 33 Quick Actions, 19 intents or widgets and 11 notification actions |
| [Shortcuts](hq-v2-shortcuts.csv) | 36 | Key equivalents and landing behavior. 19 missing, 13 partial, three in source and one platform-specific |
| [Sync](hq-v2-sync.csv) | 62 | 50 setting records, two libraries and ten key prefixes. 44 missing controls, 17 partial and one platform-specific |
| [Hermes](hq-v2-settings.csv) | 100 | Availability by profile, write result and remaining behavior checks for each key |

The workbook mirrors these registers and adds a summary. The summary uses formulas for workflow, priority, feature area and replay counts. Filter a row by ID and follow its related IDs in the other sheets. The supporting rows overlap one another. They are neither independent defect counts nor an estimate of implementation time.

## Mac results

I used Node 24.16.0 and npm 11.13.0. The app checks ran in isolated copies with the repository’s synthetic Electron fixtures. Passing the general suite means its current expectations were satisfied. The opt-in comparisons ask additional questions.

| Source snapshot | Standard check | Design check |
|---|---|---|
| Pinned source | 102 unit and 139 Electron passed | Three design tests and 76 Electron passed |
| Interim sidebar snapshot | 112 unit and 141 Electron passed | Three design tests and 78 Electron passed |
| Later sidebar and browser snapshot | 113 unit and 141 Electron passed | Three design tests and 78 Electron passed on the isolated rerun. Two previous runs each passed 77 and failed a different case. |

The later snapshots include local work that was absent from the pinned source. For reference, the SHA-256 of the sorted source, Electron and test file hash list was `49bd7c28d90ea5634aa9456d7c96604f210d9ad2e577ea7eac93885e8c161947` for the interim snapshot and `4f8f6f659a9601920cf8cb9c79f7739f3daeb2dbe301b0faeb51372254c8cbaf` for the later one. The latter passed 11 focused usage and rate tests, two plan-meter scenarios, five browser scenarios and reproduced the same 51 chat differences on each path as the pinned source. The initial meter popover had blocked a click. The later CSS passed both scenarios.

### Two intermittent Mac failures

- **Header layout, F41.** The side-chat assertion in `tests/model-pill.spec.ts:70` compared a title ending at 472.5 with actions starting at 400. The test reads three rectangles at different moments. It passed 12 consecutive isolated reruns. I then measured all three rectangles together at 18 distinct widths between 520 and 1,440, with a window height of 500, two appearances and both motion settings. Each target saw 128 resize steps, with repeated returns to the minimum. The first sample had an overlap in 18 steps on the pinned source, 16 on the packaged payload and 18 on the later snapshot. Every instance was at 520. The largest simultaneous overlap was 4.5 CSS pixels. All samples fit at two and four frames, with at least eight pixels of right clearance. A subsequent strict run had 14 initial overlaps, so the frequency varies. The observed 72.5 difference across separate reads overstates the simultaneous overlap.
- **Helper focus, F42.** In `tests/helpers.spec.ts:34`, Escape followed by Enter left the helper activity collapsed. Ten isolated reruns passed. In a controlled timing check I focused the newly returned helper row before the next frame. The deferred focus in `src/components/Helpers.tsx:222–226` moved focus to Collapse, so Enter closed the panel. All four controlled trials reproduced the issue. Reopening the helper recovered its guidance and the parent draft. A fix should honor a newer keyboard choice while retaining focus restoration when nothing else has taken focus.

### Replay and package

The eight comparison groups collect 72 separate expectations. A successful collection can still report differences. The additional TypeScript checks passed type checking inside a disposable test tree. The strict chat, resize and helper focus checks each returned exit code 1 for the unresolved gaps. Each comparison uses a throwaway account. Copy, export and speech delivery are intercepted to check their inputs. No messages were sent to actual recipients.

| Target | Direct matches | With local Hermes functions | Evidence |
|---|---:|---:|---|
| Mac source at 15a7b38 | 21 of 72 | 21 of 72 | Identical expected-outcome map to the packaged payload |
| Mac Preview 2.0.4 application payload | 21 of 72 | 21 of 72 | Extracted from the recorded ZIP and exercised with development Electron |
| Later local snapshot | 21 of 72 | 21 of 72 | Each path matched its results on the pinned source |

The second path applies the real local projection and Bot Chat delivery functions to the designated synthetic rows. It does not exercise a live gateway transport. Twenty observations matched on both paths and 50 differed on both. In B35 the renderer respected a failed tool state in the raw message. The local projection dropped the flag. In B47 the Bot Chat delivery filter removed a live silence signal. The same marker remained visible in ordinary chat. B69 covers a repeated offset within a run. It cannot exclude every duplicate after a reconnect.

The eight payload checks B55–B62 use the same fictional examples as the native test file. They look for visible content or controls. A failed check can mean that the data stayed behind the tool detail, an action was absent or the expected result was missing. They do not imply that an external order, booking or approval was attempted. Read-aloud checks examine the text handed to the speech API. No private transcript was used or inferred.

The standalone ZIP’s SHA-256 is `b9369a561ef38f440f0f1a90e60eacf9164faabf772540e8a29b2170e099d704`. Strict deep code-signature verification passed on the extracted app. The Electron application archive matched the one exercised. That checks the recorded payload and signature. Installation, quarantine, startup services and updates are separate release tests.

The Mac preview and companion each reported version 2.0.4. Neither declared the push entitlement and no Apple app extension was bundled in the Mac ZIP. The packaged Workspace executable contained the placeholder phone host. Compare `App/PhoneCalls/samplehostClient.swift:14` in the public source and `App/PhoneCalls/samplehostClient.swift:14` in build 1708. Inspect the companion separately from links in the main app. The [route handler](../../native/WorkspaceRoute.swift) accepts one of the [39 place IDs](../../native/places.json) and deliberately refuses arguments such as query parameters. Keep credentials and message content out of URLs. Verify context through a safe account-aware handoff.

Compared with the staged preview source, the pinned `src` and `electron` trees had 109 matching, 44 changed and six new TypeScript, TSX, CSS or Python files. The additions cover the helper panel and support code, Bot instructions, settings search and availability. Treat this as a source comparison. Packaged runtime results are limited to the tests actually run.

### Hermes configuration

An empty account supplied 965 fields overall. Of the 100 reviewed keys, 96 appeared in the generic editor, two had dedicated controls and two were absent. A new fictional profile seeded with speech and terminal image settings supplied 966 fields. Speech provider became available. The Singularity image key stayed absent.

On the seeded profile, 95 generic values were changed, saved and read back. Memory provider and context engine each offered one choice. The dedicated fallback model list passed add, reload, stale refusal, reorder, remove and clear. The toolsets setup was identified but left unchanged. Verify real effects, unavailable providers, invalid input, user permissions and version compatibility separately. A local preference and a shared Hermes setting have different ownership and must be tested independently.

## Native iPhone and iPad results

### Source, archive and comparison method

I compared committed blobs with the staging tree in App, HermesKit, HomeWidgetsKit, LiveKit, NotificationService, Packages, ShareExtension, ShareKit, Shared, TalkActivityKit, TalkActivityWidget and Vendor. Of 1,730 Swift inputs, 1,682 matched exactly, 48 changed and none disappeared. The candidate added three, giving 1,733. All 487 other files in these directories matched. The project version moved from 1.0.8 to 2.0. The original and App Store project overlays and the package lock matched. Those checks exclude unrelated repository documentation and test scaffolding.

The archive verifier checked the app and its notification, share and Talk Activity extensions, version 2.0, build 1708, phone and tablet device families, application identities, symbols and strict deep signature. It passed. The archive check does not prove that notifications, widgets, Live Activities, Siri, permissions, routing or background wakeups work on hardware.

I built disposable copies of both products with Xcode 27.0 on arm64 and ran the same inherited identifiers on clean iOS 26.5 simulators. Build 1708’s original test target did not compile. In the test copy only, I replaced the reference to the removed `LostSends.maxCharacters` at `Tests/Sessions/LostSendsTests.swift:102` with an exact comparison to the submitted 5,000 characters. The retained-entry limit and recovery tests still ran. I did not modify product code to make the tests pass.

The counts below are unique test identifiers, with parameterized cases grouped by identifier. Both sides have identical sets for each comparison. The runs were split to continue after crashes. Counts exclude the extra audit tests. The original failures and skips stay in the first comparison even when later checks explain them.

| Test set | Identifiers | Passed | Failed | Skipped |
|---|---:|---:|---:|---:|
| HQ on iPhone 16 | 9,017 | 8,913 | 9 | 95 |
| Build 1708 source on iPhone 16 | 9,017 | 8,882 | 40 | 95 |
| HQ on iPad mini A17 Pro, targeted | 160 | 157 | 3 | 0 |
| Build 1708 source on iPad mini A17 Pro, targeted | 160 | 144 | 16 | 0 |
| Retest of skipped HQ phone identifiers | 95 | 92 | 3 | 0 |
| Retest of skipped v2 phone identifiers | 95 | 92 | 3 | 0 |

The phone set spans 1,161 suites. The targeted iPad set spans 21 suites and overlaps the phone set. The smaller set cannot establish equivalent coverage of the tablet. The first tablet attempt also reproduced the compact-filter crash. That aborted case is outside the matched 160. “Not in set” in a tablet column means the case was outside that set.

### What the failures mean

- Of **31 failures unique to v2 on iPhone**, 17 compare against an older contract or layout, five involve moved controls, four involve changed defaults, four flag behavior gaps and one combines an old expectation with a tablet concern. Do not replace screenshots or assertions until the new behavior is accepted and checked. The [test register](hq-v2-apple-tests.csv) contains the original names, source lines and next checks.
- Of **nine shared phone failures**, five cleared in both disposable trees after restoring two test resources and normalizing the temporary directory aliases used by a source scan. The missing files were `scripts/default-app-icon.lock` and `scripts/scale-check.py`. Three other failures concerned filter alignment, trailing whitespace in a preview and a GBrain tab animation. One was the compact-filter crash.
- **T01 is an exception during a test.** The compact fallback in `App/Pages/Jobs/JobRowView.swift:350` requested a UIKit search item outside its supported toolbar context. Tests on both products aborted. A separate v2 diagnostic supplying an explicit search item passed four checks on each device size. Many normal callers supply one. There is no proof here of a crash in ordinary user navigation. Test the fallback and the actual Tasks and Jobs entry points.
- **T02 and T03** reproduced a sampled outgoing-bubble contrast ratio of 4.493 against the app test’s 4.59 floor and a dark launch background of RGB 22/22/22 beside a page of 18/18/18. These measurements cover only the samples used in the app’s own tests.
- **T04–T06** cover lost count and urgency information, a stale spoken summary and model selection. On iPad both versions shifted the tapped favorite row by 116 points. Of 16 targeted tablet failures, 13 were unique to the candidate and three shared.
- The [native examples](checks/HQParityExamples.swift) passed all seven grouped checks against both source trees and both device sizes. These assert whole-reply silence, reasoning boundaries and native parsing for the eight card examples. They do not test every action on a live service.
- The [five additional v2 tests](checks/HQV2AuditTests.swift) passed four on each size. Eight model panel states at widths 320, 375, 402 and 440 fit the stated constraints. Explicit pin migration, dock geometry and long-text isolation passed. Updating only the issue summary could leave the dock’s accessibility value stale. The iPad diagnostic explicitly constructs a phone dock. It does not imply the phone dock is the normal tablet navigation.

### Retests of all 95 original skips

Each skipped identifier was run on both sides in separate passes. Ninety-two passed and the same three failed on both. I kept those three visible after diagnostic variants to avoid hiding a difference in the original expectation.

- **L20** expected Hermes first in a nine-Bot demo. Deploys and Research came first. Verify the saved order and default before treating this as a migration failure.
- **L31** expected Ivy where the synthetic gateway supplied Sam. Adjusting the expected identity in a separate check allowed sign-in, roster, streaming and reconnect to pass.
- **L80** expected an error for a dropped stream. A separate check showed that conversation mode can complete with fallback playback. Diagnostic mode with fallback disabled reported the failure. The focused performance and voice variant passed 22 tests.
- Nineteen Share fixture tests passed on each side. Seven questions tests initially failed on each. Updating the mock to admit the client field alone was insufficient. Preserving the earlier server-request capability when the field was omitted made all seven pass on both products. Only the mock changed.
- A loopback WebRTC peer carried events in both directions without microphone audio. A dedicated simulator UI test tapped Cancel on the system web sign-in prompt using a local stand-in. The cancellation callback ran once on each product. The opt-in icon export ran in disposable trees, and the original temporary asset contents were restored and hash-checked. Long-session interruption and replay checks also passed.

### Development preview versus the internal build

The public simulator preview is assembled from a different source and patch set. I checked the menu model in 32 combinations, long-text recovery, retention and account or chat isolation. The tab-order checks covered defaults, custom pins, account boundaries, reset, old ordering, OpenClaw and iPad. On a clean iPhone 16 the full fictional navigation test passed, as did a dark, reduced-motion helpers run. I inspected the Inspector fixture image showing the Files entry. These runs used the in-progress patch snapshot with SHA-256 `0d2c808fec82ad5a701484f877428ae73d781a87a1371e95ae6ab78e95e7b43b`.

A subsequent mobile patch snapshot, `ce4fb2f427afb6f32363d7c217d1f009683034f881be2a569665c5b83380449e`, changed menu eligibility code, dock animation and several workspace layouts. Its assembly, tab and menu checks, and simulator build passed. The prior full tour and dark helpers run belong to the earlier snapshot. Neither snapshot is the signed internal archive.

### Opening a project folder

I followed the route all the way from the open conversation to the known file and subfolder on both device sizes. The same loopback account and fictional folder were used in each test. The switch is **off by default** in HQ. I enabled it as a Boolean in each disposable simulator before launching and supplied a live Hermes chat with a working directory. Counts begin in the open chat and end when Files opens. They exclude navigation to the chat and changing the setting.

| Product input | iPhone 16 | iPad mini A17 Pro | Result |
|---|---|---|---|
| Native HQ | Files, one tap | Files, one tap | Both listed the expected file and subfolder |
| 1708 source | Inspector → Files, two taps | Inspector → Files, two taps | Both listed the same two entries |
| Later public preview | Chat menu → Inspector → Files, three taps | Inspector → Files, two taps | Both listed the same two entries |

| Native HQ shortcut | Build 1708 Inspector | Later iPhone menu |
|---|---|---|
| ![Fictional HQ iPhone chat with the folder button next to the action menu](evidence/hq-files.png) | ![Build 1708 with Files in the open Inspector](evidence/build-1708-files.png) | ![Later preview with Inspector nested in the Chat menu and Files visible](evidence/preview-files.png) |

These are fictional simulator captures. The reference case is `UITests/settings/SettingsEndToEndTests+M9.swift:237–275`. For the focused checks I used fresh simulator identities, the public onboarding and session fixture, an enabled `hqn.fileBrowser` preference and the fixture folder. I checked the `workspace.files` table and the `README.md` and `src` entries after each path. The private test builds start on the address form and return to the Bot list. The public preview has a welcome step and opens a first chat. Initial setup attempts assumed the same first-run screens, and a string launch argument did not enable the typed HQ switch. These test setup mismatches were corrected before the six successful comparisons.

The measured result is a change in access cost. File reads were successful. Group chats, read-only sessions, absent folders and split view still need their own checks. Keep a direct route for the eligible case and a discoverable fallback in Inspector.

## How to repeat the checks

Use a trusted local checkout with the repository’s development dependencies installed. The commands below start in the HQ Bot root on macOS. The private and service source paths are inputs to the check. Substitute the local paths for the recorded repositories if they live elsewhere. These helpers are opt-in and do not modify the standard test commands or replace screenshot baselines.

```sh
checks=docs/parity-v2/checks
hq="$HOME/Projects/hermes-hq-native"
hermes="$HOME/.hermes/hermes-agent"
ios=release/ios-internal/1708
preview=release/mac-preview/HQ-2-Preview-2.0.4-arm64.zip

python3 -B "$checks/validate.py"
python3 -B "$checks/validate.py" --hq "$hq" --ios "$ios"
python3 -B "$checks/replay.py"
python3 -B "$checks/replay.py" --gateway "$hermes"
python3 -B "$checks/replay.py" --preview-zip "$preview"
python3 -B "$checks/replay.py" --preview-zip "$preview" --gateway "$hermes"
python3 -B "$checks/replay.py" --resize
python3 -B "$checks/replay.py" --helpers
python3 -B "$checks/settings.py" --gateway "$hermes"
```

- [Validate the registers](checks/validate.py) checks all rows, ID uniqueness, parent links, reciprocal probe and file mappings, canonical coverage and source line ranges. The recorded result verified 264 distinct Mac references in 94 files, 1,227 HQ references in 462 files and 51 iOS references in 51 files. With both native inputs available it also compares all reviewed product files. The default run explicitly skips unavailable private and iOS references. Git must contain the recorded Mac commit. Source references establish where to investigate. They cannot prove the absence of a feature by themselves.
- [Replay the examples](checks/replay.py) makes a temporary copy of the current local source and the fictional Electron fixture. It builds the copy or extracts the recorded preview application payload. A mismatched preview fingerprint stops the run. [The UI cases](checks/probe.ts) print changes from the recorded outcomes. [The optional projection](checks/project.py) runs with a temporary home and disabled network calls. The direct and gateway paths must be checked separately.
- [Resize](checks/resize.ts) measures three simultaneous rectangles at the start of each step and again after two and four animation frames. [Helpers](checks/helpers.ts) deliberately gives focus to the returning row before the queued restoration. It verifies that the two drafts survive. This last test needs the later helper panel and therefore runs against source.
- [The settings check](checks/settings.py) calls the local adapter with fresh, temporary profiles. It blocks Python network connections and does not write to the active Hermes profile. The local Hermes source needs its own working `venv/bin/python`. It checks the recorded schema and sample edits. A newer version may need different examples.
- For a release test, use `--strict` with each replay invocation. In ordinary mode a complete collection reports differences without failing for those differences alone. Strict mode returns a failure when a recorded expectation is unmet. A broken fixture or incomplete collection is also a failure. Keep the baseline results when a future build improves, then review each changed ID before updating the evidence.

For native examples, add [HQParityExamples.swift](checks/HQParityExamples.swift) to the test target of disposable native trees. Add [HQV2AuditTests.swift](checks/HQV2AuditTests.swift) only to the v2 target. These files import the app with test access. Generate the test projects from the corresponding staged source, use a new simulator and a separate application and keychain identity. Resolve the missing test-only constant described above before compiling the candidate. The evidence register lists each failing identifier and the conditions for tests requiring a mock service.

## When parity can be claimed

1. Account switching, reconnect and migration restore the right profile, session, pins, queue, drafts, attachments, side threads and unread state. An interrupted send cannot silently vanish or deliver twice. Check a return to the previous release.
2. Visible conversation agrees across live, saved, resumed, scheduled, projected and copied content. Synthetic internal markers stay out of results and speech. User text, code, decisions and failures survive. All applicable replay, keyboard and sizing checks pass in strict mode.
3. Each card survives paging, reconnect and an action taken on a second device. Expired, refused and duplicate actions leave correct receipts. Test high-impact flows with controlled service test accounts and explicit review.
4. Every inherited action has an accessible route on each supported platform, or a reviewed exception. Test direct search, pin order, shortcuts, small windows, both appearances, keyboard navigation, screen readers, larger text, increased contrast and reduced motion. Inspect the actual signed candidates with permissions granted, refused and revoked.
5. Reconcile every failed, skipped or changed expectation in the signing, simulator, device and service checks. Use a clean release install, an existing account upgrade and rollback. Check Windows on Windows if included. Confirm push delivery, lock-screen actions, extension execution, external links, default browser, phone calls, audio routing and remote tools on the intended hardware. None of those outcomes follows from source similarity alone.
