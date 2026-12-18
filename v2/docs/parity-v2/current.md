# HQ Bot desktop and Apple verification

For the 16 December Mac checkpoint, see the [remaining work and verification results](mac-remaining.md). The results below describe the earlier build.

**Decision — local review only.** Keep the existing clients available. The primary Mac app still has partial workflows, some features open the separate HQ Workspace client, and distribution gates remain. No update was published.

This review covers the working files captured at 6:19 p.m. Chicago time on December 14, 2026, plus the fix for the search field shadow under Reduce Transparency. The base commit was `5c5b281be96ade8e2ac96054dc127cc17c9fad94`. The copy includes work from the other sessions on dashboards, More, connections and the session list. It also includes changes to history, file indexing, tile requests, handle changes, memo storage and upload recovery. The Apple test helper now waits asynchronously while a simulated disk write holds a lock. The source manifest identifies the exact files reviewed, including uncommitted changes.

[Build evidence](current-build.csv) · [258 workflows](current-workflows.csv) · [42 release findings](current-release.csv) · [72 chat comparisons](current-replay.csv) · [95 opt-in tests](current-native-retests.csv) · [Native source comparison](current-native-sources.csv)

## Stopping point

The desktop checks passed on the captured version. The iPhone simulator reported 8,928 passes, 95 opt-in skips and one failure. The settings load took 324 ms against a 280 ms limit. The same check passed on iPad in 153 ms. The iPad run was canceled for review after 3,820 passes and eight opt-in skips. Xcode lists the cancellation as one failed case. Neither the iPhone timing rerun nor the separate menu and large-text review ran. Both devices reported an audio test thread priority warning.

An earlier version passed 8,929 default tests on each simulator. All 95 opt-in tests passed separately on each device for the captured version. The local review includes both sets of default results in the Apple register.

Later work changed the Sessions control to Chats and Projects, extended the extra sessions page across the bottom menu and revised six navigation icons. Those edits are separate from the archived builds. Broader regression tests of the later edits stopped at the requested review point.

## Start the review

1. Open the checklist beside the local builds. **Compare working files** opens the changes since the checkpoint or the base commit. In the checklist, choose **Original gaps** and **P0 only** for the 49 initial high-priority gaps. Expand an item for its original acceptance steps, current behavior, code and test references. A check mark records your review in this browser.
2. In an isolated chat with a test Bot, open **+ → Voice memo**. Tap once, record and stop. Listen, edit the transcript if enabled, add a caption and send to the test Bot. Reopen the conversation and play the attachment. A hold of at least a second can send on release in an empty ready chat. Slide left to cancel, up to lock, or turn off **Send memo on release** for review every time.
3. In **Chat replay**, select **Needs resume**. Then return to **Workflows** and search for **C55** to inspect the saved task receipt and proposal. A missing result must never be treated as proof that a tool succeeded.
4. Open **Gateways** and inspect background checks for a second account. The choice is local to this launch. Check the selected Bot, account and draft after switching. Native destinations in **HQ Workspace** have their own account selection.
5. In the iOS simulator, check page actions in Tasks, Jobs and Kanban. Switch tabs and appearances, reopen the keyboard, and try the count preference and custom pins. Check system accessibility settings on a physical phone and tablet before release.
6. In **Release**, choose **Needs follow-up** and **P0 only** to see the 14 highest-priority release findings that remain open. Their titles describe the original findings. Open a row for the current behavior, remaining checks and evidence.

## What the audit establishes

The [original audit](../hq-v2-parity.md) compared native HQ with a much earlier desktop build, Mac Preview 2.0.4 and iOS build 1708. Its 81 missing and 124 partial Mac workflows form the 205 original gaps. The historical files are preserved. Each original workflow and release finding now has an implementation path, evidence and a description of the limits in the review copy.

| Primary Mac assessment | All workflows | Original gaps | Original P0 gaps |
|---|---:|---:|---:|
| In source | 119 | 87 | 12 |
| Partial | 51 | 49 | 14 |
| Needs a runtime check | 37 | 31 | 13 |
| Workspace only | 30 | 30 | 5 |
| Apple-specific | 15 | 7 | 4 |
| Other platform | 5 | 0 | 0 |
| Release check | 1 | 1 | 1 |
| **Total** | **258** | **205** | **49** |

**79 of the original 205** are still partial or available only in Workspace. Another 31 require runtime verification. “In source” identifies a primary desktop implementation. It does not certify that every acceptance step passed in production. Counting the 87 as closed would overstate the evidence.

Among the 49 original P0 gaps, 14 are partial and five are handled entirely in Workspace. Those five cover supervising calls (**M48**), individual tool permissions (**S49**), password sources (**S42**), payment setup (**S43**) and OpenClaw controls (**M75**). A decision to keep the separate Workspace sign-in affects the scope of all five.

There are 160 desktop paths, 47 spanning desktop and Workspace, 30 available only in Workspace, 15 specific to Apple clients, five for other platforms and one release decision. Four of the desktop-only paths remain partial. Import **M13** deliberately leaves account credentials and full caches behind. **C51**, **C55** and **C56** depend on what the gateway retains and can return.

Of the 42 release findings, 23 have local verification. The rest break down into six runtime checks, four device checks, three external dependencies, three separate-client decisions and three signed-candidate checks. Use the **Release** section to see each requirement and its original ID.

## Chat, recordings and continuity

- **Voice memos.** Recording, lock and cancel gestures, keyboard controls, review, speed, optional transcription, captioned attachments, recovery and playback use the conversation that started the recording. A gateway can retain a local path inside its workspace, so sending a new recording now transfers the WAV bytes even on this Mac. The isolated check records a tone and obtains a test transcript. After a gateway restart, the app verifies the Bot, restores the draft and sends only on request. A byte comparison and playback after reload check the stored file. After the first client’s disposable data is removed, a second client plays the memo at 1.5×. The maximum-length test also verifies all ten minutes of generated audio after upload. A separate Studio fixture rejected the first upload, then accepted a keyboard retry and streamed the stored audio using authenticated range requests. The remote chat submitted one message and the local draft stayed intact. The play icon uses the shared button colors in both appearances. Pending file labels clear on a reply even if the upload events arrive late. This change cannot restore a missing file from an older message. Real microphone quality, speech accuracy and output routes still need a device.
- **Talk.** An ordinary clarification can be heard or dictated and reviewed before submission. Sensitive approval and credential prompts remain explicit. Minimizing releases capture. On Apple, a dropped stream is reported in diagnostics. Conversation playback can fall back locally, skipping complete sentences based on an estimate of elapsed audio.
- **Conversation history.** All 72 examples matched with direct input and with matching stored history. The compact gateway projection alone matched 68. It dropped the model notice **B16**, failed step **B35**, task receipt **B41** and proposal **B42**. The strict compact-only run exits with an error for those cases. This remains a compatibility limit for a display-only host.
- **Real storage check.** Hermes marks a cursorless first page as a reset. The desktop now treats a reset as an invalidation when following a cursor. On an incomplete single page of up to 90 stored messages it can request a matching session snapshot. The client checks session, profile, authority, subscription, revision, generation and replay position. An isolated Hermes database reproduced the failure. The packaged app displayed all four recovered items after the fix. Unknown fields stayed out of the displayed history. Long, paged or unavailable histories do not get an unbounded second read.
- **Delivery and Files.** An interrupted send can be settled by a matching stored user turn. Files can index a chat that has never been opened. Both use the same first-page rule as chat. A disposable 114-row conversation exercised two pages, two file references, two matching deliveries and one missing message that had to stay in drafts. A reset on a later page keeps an unconfirmed message available for review and preserves the last complete file index. It also prevents a side thread from using a stale starting message or a tile from pairing a request with an unrelated reply.
- **Hermes settings.** A network-disabled audit matched the original 100 keys against a fresh profile and a seeded one. The profiles returned 98 and 99 of those keys respectively. The speech provider appeared only in the seeded profile. The Singularity image setting belongs to a separate plugin and remained absent from the generic editor. Its configured value survived. The historical 32,768-token sample fell below the current minimum. It now tests rejection. A 64,000-token override was saved and cleared to Automatic. A new adapter process read all 95 edited values, including Automatic. Two fields had one option each. Fallback ordering and stale updates passed separately, and interactive tool setup remained untouched. These checks do not exercise running providers or containers.
- **Decisions in chat.** The eight original card types passed an additional 25 checks in Electron. For 22 actions, the test opened the form, cancelled with Escape and verified that only explicit confirmation delivered a decision to the intended fictional profile. Reopening the chat preserved the receipt, with no new request and no duplicate controls. Three more tests checked malformed data, a read-only alert, invalid totals, expiry and a price change during review. A keyboard user could inspect the original tool input and output for the malformed product. The test replaced the external launcher with an in-memory recorder for Link and PayPal. No browser, payment, booking, message or alert reached a real service.
- **Workspace.** The packaged menu matched all 78 labels and groups. A separate test called each menu action with the external launcher replaced by a recording function. Gateways opened locally and the other 77 actions selected the expected Workspace helper and URL. Both URL schemes passed native route validation. Opening a signed-in service and transferring account state were outside the test.
- **Account isolation.** Three consecutive runs paired a local gateway with a simulated Studio host. Both had the same Bot name and session ID. The test switched windows during a delayed upload. Only the original gateway received the file and message. A simulated notification opened the owning chat while the other window stayed on another Bot. A restart in offline mode, a simulated 401 and a new sign-in restored each profile’s own draft and attachment. File grants were unavailable until the profile was confirmed. Both ordinary and read-only remote windows rejected twelve local-only operations. The read-only setting stayed local to its gateway. Test actual hosts and sleep behavior separately.
- **Other accounts.** Background roster checks can update unread counts for an opted-in gateway while its window is closed. A disposable multiplexed gateway also verified a Bot handle change, including the original session, pin and paused job. The client now waits through a full 30-second registry refresh if needed. Only the roster read is repeated. Desktop settings, credentials and native Workspace identity remain separate.
- **Sessions.** Pinned conversations include previews. Projects have their own pages. The right-edge drawer stays with the active Bot. Check that a search survives switching between Inbox and Projects and that returning to a conversation preserves its draft.
- **Connections.** Connect apps groups expired access separately from connected apps. Reconnecting uses the selected account. The Workspace links open Connectors or Composio. Review Bot permissions before granting access. The accounts in the screenshots are fictional.
- **Display accessibility.** The input follows the shared Reduce Transparency setting, including changes while a page is open. With the setting enabled, a solid strip covers the glass controls’ shadow between the input and the dock or keyboard. The field and dock keep their original positions.
- **Dashboards.** Dashboard cards and reports use HQ type styles and colors. The monitor sheet uses the standard glass treatment and opens at full height with accessibility text sizes. On a device, check long labels and switch text sizes while the monitor is open.
- **Apple sharing.** The local patches serialize renewal within one process. A fixture exercises two senders through 100 expirations. Shared Keychain access across separate processes still requires a properly provisioned app and extension.

## Native source and build scope

The source comparison covers the 352 native files cited by the 258 original workflows. It compares the original HQ revision `6f381b1376ddd0a65ffe9dd1d1863c5460d29f2f` with the public Hermes HQ app revision `96104dafcd1227c34a49a52be01d16fe55af7d4c`. Of those files, 323 matched exactly, 19 had comment changes, two had example or test identity edits, and eight used provider placeholders. Eight Windows paths fall outside both Apple builds.

After assembly, 320 Workspace files matched the original byte for byte, 19 matched the public edit and five carried local edits. On iOS the corresponding counts were 292, 16 and 36. These are source comparisons. Runtime coverage is recorded separately. Paths beginning with `HQ/` in the review refer to the assembled public native sources. The local package includes the referenced excerpts and license. The native build uses the full pinned archive.

The Mac archive includes HQ Bot 0.5.0 and the HQ Workspace 1.0.8 companion. The native clients use the repository’s Release configuration with Swift optimization disabled. These are functional checks. Measure performance again with production optimization. The mobile archive is an arm64 iOS Simulator preview. Both use ad hoc signatures. The preview identity, extension entitlements, keychain groups and updater for a distributed candidate must be tested on that candidate. The phone client contains the provider API endpoint. Callback hosts reserved for external integration have not been configured for live calls.

## Release gates

- **Accounts and work.** Use authorized test accounts on representative hosts. Exercise authentication, gateway loss during work and uploads, sleep and wake, read-only enforcement, approval expiry, competing edits, queues, recovery, migration and rollback. Test provisioning and revocation outside the local fixtures.
- **Hardware.** Check VoiceOver, large text, actual recording and speech routes, system notifications and biometric prompts. Verify Apple sharing, widgets, watch behavior and cross-device delivery on provisioned hardware.
- **Services and separate clients.** Verify hosted and OpenClaw behavior, provider credentials, SSH, messaging, calls, payment and booking flows with approved test systems. No real purchase, provider provisioning, customer message or call was made for this review. Decide which features may remain in the separate client.
- **Distribution.** Verify the exact signed candidates, account isolation, updater behavior and a rollback path before replacing an installed client. The review apps were not installed over an existing copy, notarized, uploaded or sent to TestFlight.

## Repeat the checks

The captured toolchain used Node 24.16.0, Electron 44.10.2, Playwright 1.66.0, TypeScript 6.0.3, Xcode 27.0 (27A266a) and Apple Swift 6.4. The simulator SDK was 27.0 and the runtime was iOS 26.5. The isolated integrations used a local Hermes checkout at `0d1146454c1f98757ec420f14ab480c29dc8367e` with existing working changes. The gateway is a separate dependency. The review copy excludes its source and account data.

Use an isolated checkout with the dependencies from `package-lock.json`. Desktop integration requires the local Hermes source installation and its Python environment. The voice integration also uses FFmpeg. Native assembly requires Xcode, XcodeGen and the pinned public checkout. The [desktop guide](../../README.md) describes the build and fixture options.

```sh
npm ci
npm run check
npm run check:design
npm run test:isolated
npm run test:isolated -- --memo
npm run test:isolated -- --history
npm run test:isolated -- --registry
npm run test:ios-tabs
bash scripts/check-mobile-workspace.sh
bash scripts/check-dashboard-ios.sh
python3 -B scripts/check-workspace-routes.py
```

For the packaged Mac app and the simulator workflows, run the following in that same isolated copy. Each interface test uses a new simulator and test account. The last two commands deliberately select a Debug app. Both fixture hooks are absent from the local review archives.

```sh
npm run package:workspace
npm run test:workspace
npm run build:ios
HQ_SIM_PAGE_INPUTS=1 npm run test:ios-native
HQ_SIM_SESSIONS=1 npm run test:ios-native
HQ_SIM_TILES=1 HQ_SIM_APPEARANCE=dark HQ_SIM_REDUCE_MOTION=1 \
  HQ_SIM_DEVICE=com.apple.CoreSimulator.SimDeviceType.iPad-mini-A17-Pro npm run test:ios-native
python3 -B scripts/workspace.py --ios-simulator --debug-simulator
HQ_SIM_APP="$PWD/release/ios-debug/HQ Bot.app" HQ_SIM_REDUCE_TRANSPARENCY=1 \
  HQ_SIM_PAGE_INPUTS=1 npm run test:ios-native
HQ_SIM_APP="$PWD/release/ios-debug/HQ Bot.app" HQ_SIM_CONNECTIONS=1 \
  HQ_SIM_GATEWAY_KEY=1 HQ_SIM_APPEARANCE=dark \
  HQ_SIM_DEVICE=com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch-M4-8GB npm run test:ios-native
```

For the replay, set `HERMES_SOURCE` to a trusted checkout with its virtual environment. The second command is the strict compact-only comparison. Run the third command independently even when the second reports the four missing outcomes.

```sh
python3 -B docs/parity-v2/checks/replay.py --built --strict
python3 -B docs/parity-v2/checks/replay.py --built --strict --gateway "$HERMES_SOURCE"
python3 -B docs/parity-v2/checks/replay.py --built --strict --gateway "$HERMES_SOURCE" --resume
python3 -B docs/parity-v2/checks/replay.py --built --strict --helpers
python3 -B docs/parity-v2/checks/replay.py --built --strict --resize
python3 -B docs/parity-v2/checks/replay.py --built --decisions
python3 -B docs/parity-v2/checks/replay.py --built --accounts
python3 -B docs/parity-v2/checks/settings.py --gateway "$HERMES_SOURCE"
```

To check the recorded evidence, use the extracted `Source` directory and its `HQ` excerpts, or substitute a fully assembled simulator tree. The native register matches each default skip to its own opt-in run by name. With no arguments the script validates the saved inventory. To record a new run pass the default log and opt-in logs for each simulator using `--phone` and `--ipad`.

```sh
python3 -B docs/parity-v2/checks/current.py --apple-tree HQ
python3 -B docs/parity-v2/checks/native.py
python3 -B docs/parity-v2/checks/review.py ../Review.html --source
```

The [original verification notes](verification.md) describe how the historical comparisons were made. This review rechecked 1,184 original IDs across 13 registers. It also confirmed 264 Mac, 1,227 native HQ and 51 build 1708 source references against their historical versions. The [source comparison script](checks/sources.py) accepts the two original Git checkouts and the two complete assembled trees. The review package intentionally omits raw gateway logs, credentials, simulator containers and dependency caches.
