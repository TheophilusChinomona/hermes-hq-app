# HQ 2 Android workflow checks

Use this map with the [iPhone and iPad acceptance scenarios](../docs/ios-rebuild.csv) and [individual delivery requirements](../docs/hq-delivery.csv). It identifies code and repeatable checks. Passing a scenario covers the actions it exercises. It cannot certify every variation of an entire feature.

The phone and tablet use the same saved tabs. A visible pin takes one tap. Work via More takes two taps. Settings starts at More → Settings and a configuration page takes three taps in total. A nested detail takes another selection. Search should open the exact destination and Back should restore the previous chat or list. The menu filters out unsupported gateways and unavailable permissions.

| # | iOS area and original IDs | Android route and verification | Start in |
| --- | --- | --- | --- |
| 1 | Launch and gateway setup<br>M01-M08 | Welcome → I have an address or Connect to OpenClaw. Try Help me connect my Bot and Advanced setup. Return from an update without losing the address. | [Welcome](app/src/main/java/com/hqbot/android/Welcome.kt) |
| 2 | Continuity and migration<br>M09-M13 | Reopen the app with two saved accounts, then test upgrade and rollback separately. | [Vault](app/src/main/java/com/hqbot/android/Vault.kt) |
| 3 | Navigation and search<br>M14 M15 M22 | More → Tasks, or swipe or hold a page in More to pin it. Undo, switch tabs and search. With multiple saved gateways, tap the directory title to switch accounts. | [Navigation](app/src/main/java/com/hqbot/android/Navigation.kt) |
| 4 | Shared menus and controls<br>M18 M72 | Open a sheet, dismiss its child, and switch tabs with a hardware keyboard. | [PageSearchBar](app/src/main/java/com/hqbot/android/PageSearchBar.kt) |
| 5 | Appearance and feedback<br>S05-S07 M71 | Settings → Appearance. Try contrast, dark mode, a backdrop, and a new launcher icon. | [Skin](app/src/main/java/com/hqbot/android/Skin.kt) |
| 6 | Tasks<br>W13-W21 M90 | More → Tasks. Review scheduling, owner, steps, reminders, task chat, and conflicting edits. | [WorkTasks](app/src/main/java/com/hqbot/android/work/WorkTasks.kt) |
| 7 | Goals<br>W22 W23 | More → Goals. Change a milestone and return to its linked chat. | [WorkGoals](app/src/main/java/com/hqbot/android/work/WorkGoals.kt) |
| 8 | Kanban<br>W07-W12 | More → Kanban. Check assignment, dispatch, worker output, dependencies and attachments. | [WorkKanban](app/src/main/java/com/hqbot/android/work/WorkKanban.kt) |
| 9 | Bots and identity<br>M91 C17-C23 | Bots → Bot actions. Edit a face or section and verify a linked Bot opens on its own gateway. | [Roster](app/src/main/java/com/hqbot/android/Roster.kt) |
| 10 | Chat history<br>C01-C08 C32 C57 C58 | Sessions → conversation. Search older messages, switch Bots, restore drafts and undo an archive. | [SessionDirectory](app/src/main/java/com/hqbot/android/SessionDirectory.kt) |
| 11 | Chat and composer<br>C33-C36 C59 | Chat → composer. Read a prompt or model setting, switch tabs and return to the unsent draft. | [Conversation](app/src/main/java/com/hqbot/android/Conversation.kt) |
| 12 | Delivery and requests<br>C37-C40 M65-M68 | Chat → pending question or More → Unconfirmed messages. Recover an interrupted request without repeating it. | [TurnDelivery](app/src/main/java/com/hqbot/android/TurnDelivery.kt) |
| 13 | Message actions and threads<br>C09-C16 C31 | Chat → message actions. Reply, branch, edit, react or review an export. | [TurnMenus](app/src/main/java/com/hqbot/android/TurnMenus.kt) |
| 14 | Conversation details<br>M16 M63 | Chat actions → Info. Inspect a live and a saved conversation and return to the selected Bot. | [SessionInfoHost](app/src/main/java/com/hqbot/android/SessionInfoHost.kt) |
| 15 | Live activity and helpers<br>C49 C51-C56 C60 C61 W38 | Chat → activity, or More → Spawn Tree. Follow a helper back to its conversation. | [SpawnTree](app/src/main/java/com/hqbot/android/SpawnTree.kt) |
| 16 | Groups<br>C24-C30 | More → Group Chats. Check membership, mentions, approvals, interruptions and private chat separation. | [GroupsPage](app/src/main/java/com/hqbot/android/groups/GroupsPage.kt) |
| 17 | Bot management<br>M61 M62 | Settings → Bot Profiles or Instructions. Switch Bots during a local edit and reopen it. | [ProfileHost](app/src/main/java/com/hqbot/android/ProfileHost.kt) |
| 18 | Media and rich messages<br>C41-C45 C47 C48 C62 M69 M70 | Chat → attachment or rich reply. Mark up a copy, inspect tables, diagrams and equations and retry one upload. | [ChatMedia](app/src/main/java/com/hqbot/android/ChatMedia.kt) |
| 19 | Jobs and results<br>W01-W06 | Jobs → schedule or More → Inbox. Verify edits, a single run, and read state across Bots. | [WorkJobs](app/src/main/java/com/hqbot/android/work/WorkJobs.kt) |
| 20 | Projects<br>W36 W37 | Sessions → Projects. Filter, change the project mark and review a pull request without merging it. | [ProjectHost](app/src/main/java/com/hqbot/android/ProjectHost.kt) |
| 21 | Files and Changes<br>C46 W30-W35 | More → Files, Changes or Artifacts. Read a note, review a diff and draft a question in the source chat. | [LibraryPage](app/src/main/java/com/hqbot/android/library/LibraryPage.kt) |
| 22 | Tiles<br>W24-W29 | More → Tiles. Review a generated page, change its schedule and restore a previous version. | [TileHost](app/src/main/java/com/hqbot/android/TileHost.kt) |
| 23 | Quick Actions<br>M23-M26 | More → Favorites. Choose a saved action, inspect its Bot and cancel before sending. | [QuickHost](app/src/main/java/com/hqbot/android/QuickHost.kt) |
| 24 | Browser<br>M50-M56 | More → Browser. Switch tabs, review page access and return to the original chat. Chat title → Profile and Window changes this Bot’s browser. | [BrowserPage](app/src/main/java/com/hqbot/android/BrowserPage.kt) |
| 25 | Computer and terminal<br>M57-M60 | Chat → Computer or More → Terminal. Check viewer selection, control requests and step history. | [ViewerBridge](app/src/main/java/com/hqbot/android/ViewerBridge.kt) |
| 26 | Voice and calls<br>M41-M49 | Chat → waveform for Voice call. Hold it for options or use + → Talk while composing. Tap the mic to dictate or hold for a memo. Check release to review, slide to cancel or lock, and + → Voice memo. In GPT-Live, review a Bot request, match its reply and reconnect without repeating it. Check Read Replies Aloud on new, visible replies. | [Composer](app/src/main/java/com/hqbot/android/ComposerVoice.kt) · [VoiceCall](app/src/main/java/com/hqbot/android/VoiceCall.kt) |
| 27 | Notifications and presence<br>M35-M40 | Settings → Notifications. Check cold delivery, Follow alerts, redaction, gateway switching, duplicates, remote settlement and revocation. | [AlertDelivery](app/src/main/java/com/hqbot/android/AlertDelivery.kt) |
| 28 | Check-ins<br>M88 S39 S40 | Settings → Proactivity. Inspect a check-in, hide one suggestion and undo. | [CheckInPage](app/src/main/java/com/hqbot/android/CheckInPage.kt) |
| 29 | Apple services<br>M27-M34 | Android Share → HQ or Chat → + → Personal tools. Review a recipient, calendar event or local action. | [ShareHost](app/src/main/java/com/hqbot/android/ShareHost.kt) |
| 30 | Settings and backup<br>S01-S04 | Settings → Backup & Reset. Review a scoped import or reset and preserve other settings. | [BotBackup](app/src/main/java/com/hqbot/android/BotBackup.kt) |
| 31 | Chat preferences<br>S08-S15 | Settings → Chat. Check composer preferences and Bot-specific settings while drafts remain open. | [BotChatSettings](app/src/main/java/com/hqbot/android/BotChatSettings.kt) |
| 32 | Models and delegation<br>S16-S24 M64 | Settings → Models, or Chat → Model → Prices. Review a choice, compare allowances and cancel changes. | [ModelPolicyHost](app/src/main/java/com/hqbot/android/ModelPolicyHost.kt) |
| 33 | Providers and billing<br>S25-S29 | Settings → Providers or Billing. Check scoped access, cancellation and concealed values. | [Providers](app/src/main/java/com/hqbot/android/services/Providers.kt) |
| 34 | Hermes configuration<br>S30-S38 | More → Settings → Hermes Agent or Browser settings. Check read-only access, per-Bot choices, the account default and exceptions. | [HermesConfig](app/src/main/java/com/hqbot/android/services/HermesConfig.kt) |
| 35 | Memory and learning<br>W41 | More → Memory or Star Map. Edit a test note and follow usage for a particular Bot. | [Learning](app/src/main/java/com/hqbot/android/Learning.kt) |
| 36 | Skills, extensions and apps<br>W45 W46 W48 W50-W53 S47-S52 | More → Skills & Plugins, Connect Apps, Plugin pages or GBrain. Review the selected Bot before a change. | [Marketplace](app/src/main/java/com/hqbot/android/services/Marketplace.kt) |
| 37 | Channels and webhooks<br>M86 M87 W43 W44 | More → Settings → Messaging or Webhooks. Replace a field, check a pairing after a peer change, and test the route on one Bot. | [Messaging](app/src/main/java/com/hqbot/android/services/Messaging.kt) |
| 38 | Status, usage and import<br>W39 W40 W42 | More → Status & Maintenance or Usage. Settings → Import Sessions lets you choose the receiving Bot. | [Insights](app/src/main/java/com/hqbot/android/Insights.kt) |
| 39 | Vault and services<br>S41-S43 W56-W59 | Chat → offer card. Compare results, review drafts, confirm an exact request and rehearse a one-time provider handoff. Check a stale order and a disconnected account. | [ChatComparisons](app/src/main/java/com/hqbot/android/ChatComparisons.kt) |
| 40 | Support and diagnostics<br>M89 S44 S45 | Settings → About → Help and diagnostics. Inspect the exact export and cancel. | [SupportPage](app/src/main/java/com/hqbot/android/support/SupportPage.kt) |
| 41 | OpenClaw<br>M73-M80 | Welcome → Connect to OpenClaw. Recheck grants, Workspace pages, schedules, memory and session recovery. | [ClawGateway](app/src/main/java/com/hqbot/android/ClawGateway.kt) |
| 42 | Platform adaptation<br>M17 M19-M21 | Switch phone and tablet widths. Check keyboard navigation, tab selection, deep links and interrupted drafts. | [Home](app/src/main/java/com/hqbot/android/Home.kt) |

## Run selected scenarios

From this directory, run `python3 scripts/workflows.py` to validate the [test selections](scripts/workflows.txt) against the current checkout. To run an area, first install the debug and instrumentation APKs on a disposable test emulator as described in [the build guide](README.md#check-a-change). Set `SERIAL` to its Android serial. For example, the following selects Tasks and Goals. It uses the same fictional Android fixtures as the full suite.

```sh
cases="$(python3 scripts/workflows.py 6 7)" &&
adb -s "$SERIAL" shell am instrument -w -e fixtureClipboard true -e fixtureLauncher true \
  -e class "$cases" com.hqbot.android.debug.test/androidx.test.runner.AndroidJUnitRunner
```

The installer, upgrade rehearsal, microphone permission tests and companion tests need separate setup. Keep the [upgrade rehearsal](scripts/check-upgrade.sh) and the [shared iOS gateway test](gateway/check_native.py) on dedicated emulators. The latter starts the pinned Hermes and OpenClaw test gateways on loopback. It builds a separate temporary application with a short-lived local certificate. The normal application never acquires that trust.

## Checks outside the emulator suite

The [disposable emulator runner](README.md#check-a-change) enables the synthetic camera and records each selected result. Check a complete run with `python3 -B scripts/workflows.py --results build/shard-*/results.json`. Each method must appear exactly once on the same API level with the same app and test APKs. A skipped test, missing batch or runner interruption fails the audit. A method can cover several areas, so the area counts overlap. Keep focused reruns separate.

- Compare both appearances, larger text, increased contrast, a narrow phone, a tablet in split view, keyboard navigation and TalkBack. Automated semantics checks cannot establish the screen reader experience.
- Rehearse notification delivery while the app process is stopped. The [inbox companion](gateway/README.md) and optional Firebase transport have different provisioning requirements. A local notification alone cannot demonstrate remote delivery.
- Use a test handset for camera orientation, headset changes, recognition service availability, phone permissions, external app pickers and manufacturer background limits. Android uses platform handoffs for device-specific services.
- Check the original Bot, draft, files, pins and pending approval state after a gateway switch. Use fictional accounts. External account linking, provider charges, calls and purchases are outside these test cases.
- The Windows-only rows M81–M85 in the reference matrix do not describe iOS or Android behavior.
