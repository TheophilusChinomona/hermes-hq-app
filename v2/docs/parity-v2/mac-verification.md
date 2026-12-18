# Mac v2 verification

See the [five follow-up checks](mac-known-gaps.md) for provider keys, closed-app alerts, compact history, Shortcuts and recurring deadlines after the 2.0.16 beta.

## Replacement decision

**Keep v1 installed.** The local Mac preview is for evaluation. It runs under its own application identity and stores app preferences separately. If you connect it to an existing Hermes installation, changes to that gateway, its files or its conversations affect the shared account.

This review uses the private native v1.0.8 source at `650ae3798`, the packaged workspace source at `96104dafcd` and the [December 16 register](mac-remaining.md). The target is Mac. The iPhone and iPad dashboard simulators supply an additional shared-format check. They do not establish full mobile parity.

## How to read the evidence

The [verification register](mac-verification.csv) has one row per work item. It records the kind of test, the files that exercise the behavior, the observation and the remaining check. The [source index](mac-remaining-index.csv) has 1,024 distinct entries. Of these, 960 map to one or more of the 91 work items and 64 concern other platforms. Multiple entries can share a test. The row count is an inventory count.

- **Mac UI** uses Electron on a Mac Studio with disposable preferences, fictional conversations and controlled gateway replies.
- **Local Hermes**, **Local Git** and **Local add-on** use real software in isolated directories. Local model, speech and channel substitutes keep requests off paid providers.
- **Loopback** exercises the transport and application through temporary local endpoints. No public account, tenant or external recipient is involved.
- **Native component** runs compiled native code, inspects built metadata or tests an extension with controlled inputs. Signed installation, real data and system authorization have their own checks.
- **Simulated service** tests the application's handling of controlled responses. Service-side fulfillment remains open.
- **Replay** compares the same 72 fictional cases in the direct reader, compact gateway projection and resumed conversation. Direct and resumed history matched all 72. The compact projection alone differed for model-change notices, a failed housekeeping step, a task receipt and a proposal (B16, B35, B41 and B42). An older gateway that omits these details must supply authoritative history for full recovery.
- **Scope**, **Local package** and **Hold** identify decisions and release work. A successful build cannot verify a native entitlement or a production update.

## Mac routes

| From an open chat | Actions |
|---|---|
| Pinned work destination | 1 click |
| More → Favorites, Tasks, Kanban, Tiles or Files | 2 clicks |
| Search → type the destination → Return | 1 click plus typing and Return |
| Settings → Voice & microphone, Device Access or Backup & recovery | 2 clicks, or 3 with the compact navigation button |
| Bot Info → Instructions | 3 clicks including the Bot menu |
| Composer attachment, or Talk with an empty composer | 1 click |
| Start and finish dictation | Press ⇧⌘D twice, or use Chat → Dictate with Hermes twice |
| Change the dictation shortcut | Settings → Voice & microphone → Dictation shortcut → Record shortcut… takes 4 clicks plus the key combination |
| Open a Kanban task | 3 clicks via More, 2 from a pin |
| Undo a completed task archive | 1 click on Undo archive. An unfinished task needs one more confirmation. |
| Share → Open draft | 6 actions in the tested flow, before an explicit send |
| Settings → Voice & microphone → Phone calls | 3 clicks, or 4 with compact navigation |
| Composer actions → Phone call → Review call → Place call | 4 clicks plus local approval, or 3 clicks from a proposal |
| Return to active call → End call | 2 clicks |
| Review a finished call and add the result to the draft | 3 clicks from chat, plus 1 to include the transcript |
| Settings → Vault & keys → Shopping & payments | 3 clicks, or 4 with compact navigation |
| Review a product, flight or hotel and request checkout or booking | 2 clicks from the offer. Payment or reservation needs separate approval. |

## Behavior worth checking

- Existing Control-Command-D and Control-Command-M choices and Off remain available. The default on Mac is Shift-Command-D. A settings file that contains a v1 shortcut offers a separate, initially unselected import choice.
- In live voice, enable **Review transcript after call** for that call. Sending the reviewed transcript creates a new message in the original chat and can use model credits. It leaves an existing draft alone. Delegated requests have their own reviews. The local preview does not automatically post a conversation on hang-up.
- A phone call can continue at the provider if you quit. End the call before closing to avoid unexpected charges. A missing dial receipt requires checking the provider first. The test service did not place any real calls.
- The composer supports 16 attachments. The native Share extension and group chat have separate limits. Kanban evidence accepts up to 25 MB per file.
- Archive Undo uses the original Kanban board, stage and task revision. It refuses a stale receipt or a change that would terminate a dependent worker. A running card must be reclaimed before changing stages.
- App-originated repeating task completion uses the intended wall-clock time across daylight saving changes. A separate client completing through an older add-on can still advance a fixed UTC offset.
- A saved folder authorization applies to one window. Approvals, credentials and unsent drafts stay local. For Shortcuts, follow the [migration guide](mac-shortcuts.md) to review the two hidden v1 actions on the correct account.

## Release checks still required

The private push topic needs a matching signed identity. Delivery while closed, Touch ID, actual Siri workflows, Finder and Safari Share activation, system privacy prompts, Apple data stores, Mail drafts, physical audio and VoiceOver require a consenting test Mac. Provider accounts, cloud allocation, paid calls, real messaging, purchases and bookings require authorized test services. A distribution candidate still needs Developer ID signing, notarization, clean-machine installation and update and rollback rehearsals. No live customers or production accounts were used for these checks.

## Reproduce

Run `npm run check:design` and `npm run check` with the local Hermes source installation and the HQ Tasks test dependency available. Use the [isolated test commands](../../README.md) for actual gateway, scheduler, import, backup, plugin, command and transport tests. Use `npm run test:ios-tiles` on a Mac with the simulator toolchain for the shared dashboard. The Apple silicon preview is built by `npm run package:local-v2`.

The following command validates all cross-references. To generate the feature checklist, also pass `--export` with a CSV path outside this directory. Add `--check-log` with the complete successful output of the same revision's `npm run check` to include per-suite Electron results. Add `--replays` with the folder containing the three replay CSVs to include the measured results for each probe.

```sh
python3 docs/parity-v2/checks/mac_verification.py
```
