# HQ Bot 0.5.0 migration preview

**Keep your current HQ clients installed.** This local preview brings daily workflows into the desktop app and gives the Mac bundle a second window for native tools. The main chat connects to your local Hermes installation. The second window asks you to sign in to a gateway. Each window can have a different account, bot and conversation selected.

[Review the 258 workflows](hq-delivery.csv) · [Read the original audit](hq-parity.md) · [Look up previous navigation IDs](hq-routes.csv) · [Inspect Hermes configuration coverage](hq-settings.csv)

The checklist keeps every original ID, scope and acceptance check. **Desktop change** identifies a workflow touched by this release. **Separate gateway** points to a native entry in the bundled app. Neither label guarantees complete coverage. The remaining groups identify existing behavior to retest, migrations still open and checks requiring a service, another platform or a signed device.

The [source comparison](../scripts/check-native-sources.py) found all 352 distinct cited files in the pinned public source. Of those, 323 have the same Git contents as the audited revision. The checklist names the differing files for the 26 workflows they affect. This check compares unmodified sources, including platform-specific code and tests. File equality alone establishes neither inclusion in a build nor working behavior.

## What to try first

In the main Mac window, press **⌘ ,** for **Settings**. **This Mac** holds local preferences. **Bot** holds instructions, models and permissions for the selected profile. **Hermes services** holds provider accounts, apps, channels and setup. The sidebar sliders and **⇧ ⌘ ,** open the same window at **Bot → Advanced settings**. [See the Hermes guide](hermes.md) for the full list.

1. Open a familiar chat and leave text in the composer. Switch to Jobs, Kanban or Files with the left rail and return to Chat. Check that the draft and selected chat are intact. More opens Tasks, Tiles, Inbox, Projects and other tools in two clicks. Pin one to make it a single click. Goals stays inside Tasks.
2. In **Inspector → Sessions**, try filtering, pinning and restoring an archived chat. Try branch, selection, revision and rewind on a disposable chat. Deletion has a short Undo window. A rewind changes the original history. A replacement send can fail after a successful rewind, in which case retry the replacement.
3. **Settings → Chat & browser → Show tool steps** enables inline activity. Under **Live tool calls**, choose One line, Rows, Bubbles, At the bottom or In header. Completed activity can be collapsed separately. The inspector continues to show tool details. In compact reply threads, keep the details local to the thread.
4. Use the composer’s **+ → Prompt library** to append a favorite without sending. If a send is uncertain, review **Settings → Backup & recovery → Unconfirmed messages**. Inspect the original conversation before resending. Dismissing a recovery copy leaves an in-memory retry alone. On restart, verify attachments and choose their files again. If encryption is unavailable, the app warns that durable recovery is unavailable.
5. Use **Files → Browse folder** to select a folder in the system picker. The current workspace may be suggested. **Changes** separates staged and working diffs. Untracked files open in the preview. No writes to the repository are needed. Folder grants expire on leaving the browser. Selecting an ordinary chat file can also lead back to its source chat. A file question adds the reviewed path and question to a draft.
6. In **Settings → Backup & recovery → Backup**, export before importing. Preview the recognized layout, appearance and pin changes. Older destination aliases can resolve to Tiles, Kanban and Quick Actions. Unavailable IDs stay inactive. The export excludes bots, conversations, secrets, saved prompts, permissions, drafts and attachments.

[Prompt library](hq-05-prompts.png) · [Tool calls in bubbles](hq-05-tool-bubbles.png) · [Tool calls below the title](hq-05-tool-header.png) · [Staged Git change](hq-05-diff.png) · [Native iPhone sign-in](hq-05-ios.png)

## iPhone shortcuts

After sign-in, the robot icon opens **Bots**, the bubbles open **Sessions**, the calendar opens **Jobs** and the four circles open **More**. Tap an icon or hold the selected tab and slide across the row. Lift to choose. The highlight turns into Liquid Glass while you navigate and returns to a flat color when it settles. The row stays under the composer while reading a chat. The keyboard covers it while typing. Switching between tabs keeps each tab’s navigation stack. Tapping the selected tab again returns to its root or scrolls that list to the top.

On **Bots**, tap the magnifier to search. Tap **⋯** to open **All Chats**, change **Filter and Sort**, or create a bot, group chat or section. The menu follows what the gateway supports. The chat drawer stays available when Sessions is unpinned. Tap an active filter above the list to clear it.

**Sessions** is one tap from the default dock. In Hermes, choose **Chats** for pinned and recent chats or **Projects** for folders. Both views share the search field and filters just above the dock. Pinned chats appear one per row with a preview under the title. Tap a folder to open its page and see its chats. Go back to return to your projects or search results. Chats with no project stay in **Other chats**.

**More** lists every available tool, including pinned ones. Tap anywhere on a row to open the tool. Pinned tools return to their existing tabs. On iPhone, swipe left on a row and tap **Pin**, or hold the row and choose **Pin to Tab Bar**. Type or dictate into Search above the tabs.

Tap the gear at the top right to open **Settings**. The tabs and bottom input stay hidden as you move through Settings. Close it to return to your place in More. Choose **Edit Tabs** to change the shortcuts. Existing custom layouts can show up to four pins plus More. **Use Default Tabs** restores the phone layout. The iPad keeps its own defaults.

[Bots](hq-05-phone-bots.png) · [Bot actions](hq-05-phone-actions.png) · [Chats](hq-05-phone-inbox.png) · [Projects](hq-05-phone-projects.png) · [Light chat](hq-05-dock-light.png) · [Dark chat with a saved draft](hq-05-dock-dark.png) · [More and the Settings gear](hq-05-dock-more.png)

## Bot Info and model controls

On iPhone, tap the bot and model at the top of a compact chat and choose **Bot Info**. From **Bots**, hold a bot and choose **Bot Info**. In the main Mac window, right-click a bot and choose **Bot Info** or use **⋯ → Bot Info** in the chat header. Opening Bot Info for the current bot keeps the active conversation and draft in place.

| Change | iPhone with Hermes | Main Mac window |
| --- | --- | --- |
| This chat’s model | Tap the chat title and choose a favorite or **All Models…**. Classic layout keeps this near the composer. | Choose **+ → Model**. Search by model or filter by provider. |
| This chat’s effort | Tap the title, then **Thinking & Controls…**. Adjust **Thinking**. With Quick Swipe to Thinking enabled, swipe up from the message field and slide sideways. | In a saved, idle chat, choose **+ → Model**, select a supported effort and apply. **Default** follows the profile. |
| Default model for the bot | **Bot Info → Brain → Default Model**. Search across providers or enter a custom model. | **Bot Info → Brain → Default model**. Confirm any provider change. |
| Default effort | **Bot Info → Brain → Reasoning Effort** when available. **More → Settings → Models → Main Model** also has effort and Fast Mode. Check the bot name before changing these. | **Bot Info → Brain → Reasoning effort** opens **Settings → Model & reasoning** for that bot. Choose an effort, review changes and save to Hermes. |
| Name, description or face | Choose **Edit** in Bot Info or tap the face directly. Choose **Edit Face** if the photo menu opens. | Click the name or description in Bot Info. Click the face for shapes, colors or a photo. |

On iPhone, **About → Model & reasoning** leads straight to Brain. Chats, Artifacts and Settings stay within the bot when available. The gateway, model and permissions determine which actions appear.

[Bot Info](profile-iphone-about.png) · [Brain](profile-iphone-brain.png) · [Default model](profile-iphone-models.png) · [Default effort](profile-iphone-effort.png) · [Chat controls](profile-iphone-thinking.png)

In **Edit Face**, choose Shapes, Matrix, Robot, Dots, Orb, Pixel or Emoji in **Themes**. **Customize** shows controls for the selected theme. Use the play button to preview working motion or try Shuffle and Undo before saving. Photos stay still. Reduce Motion disables the preview and Low Power Mode limits motion to the active chat header.

[Themes](profile-iphone-faces.png) · [Customize](profile-iphone-customize.png) · [Mac Bot Info](profile-mac-brain.png) · [Mac face editor](profile-mac-face.png) · [Mac chat controls](profile-mac-model.png)

On Mac, **Bot Info → Profile & connections** shows how many MCP servers are enabled. Expand **MCP servers** to see the names, with enabled servers first. **Tools & permissions** opens Settings for that bot. Switches take effect immediately across Hermes clients. **Connect apps** opens the app catalog. The profile moves above the tabs when space is tight.

[Mac connections](profile-mac-settings.png) · [Compact Mac profile](profile-mac-compact.png)

The main Mac window uses 13 shapes, photos and its own simpler face animations. The separate HQ Workspace window keeps HQ’s native controls and its own account.

## Local work and its limits

| Area | What changed | What to verify on your setup |
| --- | --- | --- |
| Sessions and messages | Filters, date groups, read state, archive and restore, staged deletion, branch, selected quotes, editing, regeneration, rewind and individual Find matches | History access varies by Hermes version. Without the local history reader, some filters rely on changes acknowledged on this Mac. Needs you shows known requests. |
| Delivery and approvals | Encrypted review copies by local profile home, receipt checks when available, request matching, expiry handling, reconnect support and non-secret clarification drafts | Relative deadlines start on first observation. Access and network denials can carry a reason. A canonical approval uses the choices and generation accepted by Hermes. Never put secrets in ordinary prompts. |
| Jobs and Inbox | Prompt schedules, blueprints, edits, history, results, cross-bot review and opt-in delivery alerts | Advanced operations depend on a verified local Hermes install. Use Hermes to edit scripts and monitors. Verify live delivery separately. |
| Tasks and Goals | List and bulk actions, quick-entry review, calendar, due times, recurrence, reminders, suggestions, linked work, milestones, teams and check-ins | Requires the shared HQ add-on. Repeats follow the add-on’s supported presets. Desktop reminders and alerts require the app to be running. |
| Kanban | Manage boards, ready or blocked work, assignments, dependencies, activity, log tails, attachments, recovery and estimates | Refreshes on focus and by polling. Dispatch and estimates can consume resources. Confirm the selected board and bot before proceeding. |
| Tiles | Reviewable requests and actions, schedules, pause and resume, failure recovery, snapshots, version restore, page controls and suggestions | Script execution stays disabled. Supported interactive actions create reviewable drafts. A host must produce the requested tile. Check replies and approve previews. |
| Files | Per-bot repeat counts, hidden files, source navigation, local folders, Git diffs, filterable CSV and TSV tables, and draft questions | The chat index covers loaded conversations. Large or irregular tables use text or Finder. Use the native library for broader artifact workflows. |

## Native HQ Workspace on the Mac

Use **More → Gateways**, **Settings → General → Gateways**, the **HQ Workspace** application menu or the offline connection button. Search with **⌘ K**. Menu destinations include Quick Actions, Artifacts, Terminal, Spawn Tree, Star Map, Marketplace, GBrain, Providers and Backup & Reset. The menu and search use the same [39 destination identifiers](../native/places.json). The compact More menu offers a subset for pinning.

The desktop sends a destination identifier to the bundled window. Sign in there and check its active gateway before working. The helper can wait for initial sign-in or an open dialog for up to two minutes. Reopen a destination if onboarding took longer, or close native Settings first if it covers an already-selected tab. Available tools depend on the account, engine, gateway capabilities and plugins. A launcher entry alone does not establish access to the service.

The helper has a separate bundle identity and Keychain service. No private sign-in data was copied. There is no automatic handoff of local drafts, active sessions, browser state, credentials, permissions or notification registration. Shared work can still reach the same server if both clients use it. Local app backups do not undo server writes.

## Verified locally

- The desktop suite passed 78 unit tests and 122 Electron scenarios. The separate design run passed its two style checks and 70 scenarios with the reference images unchanged. Formatting passed. The fixtures use fictional conversations, temporary homes and isolated gateway sockets.
- The combined Mac bundle passed signature verification. With local Hermes unavailable, the packaged launcher exposed the offline connection path and all 39 menu entries. It opened the native onboarding screen. Destination behavior after real sign-in remains a separate check.
- With a disposable provider and two temporary Hermes gateways, the packaged app sent and resumed a chat, kept the two histories separate, edited an in-flight queued message, round-tripped files and a group chat, read and updated profile configuration, and exercised local tools.
- The Swift simulator build includes notification, share and Live Activity extensions and isolated Keychain groups. The native test passed on iPhone 16 and iPhone SE simulators in light and dark appearance, with Reduce Motion on for the SE. It checks the Hermes and OpenClaw choices, signs in to a fictional Hermes gateway and exercises tap and drag navigation, keyboard clearance and draft retention in chat. It opens Bot Info and Edit Bot, checks the seven face themes and customization, searches the model catalog and opens the effort controls. The separate WebKit test checks swipe, dismissal, search and opening a matching session.

## Release gates

- Verify real sign-in, token persistence and renewal, SSH, proxy and Cloud access, account switching, OpenClaw and reconnect behavior in a controlled test account.
- Rehearse migration and rollback with known account identities, saved group chats, muted and hidden entries, read state, prompts, drafts and attachment state. Do not delete the previous stores during the rehearsal.
- Use provisioned Apple builds and real devices for push, approval actions, shared Keychain groups, app intents, widgets, share delivery, live activities, background work, calls, hardware permissions and handoff. The simulator preview uses HQ’s Swift navigation with an iPhone-specific tab bar. It does not reproduce every Electron design change.
- Confirm real dispatch, delivery, multi-client conflicts, long-running work, provider billing, remote browser and terminal behavior, and service-specific permissions before switching daily use. The Windows client and release pipeline require separate work.
- Keep prior clients until the relevant acceptance checks pass. The locally signed builds have no production signing, notarization, store submission or automatic update channel.

## Reproduce the builds

Use Node 24, npm, Xcode with Mac Catalyst, XcodeGen and Python 3. Native builds read a Git archive of the public Hermes HQ repository at `96104dafcd1227c34a49a52be01d16fe55af7d4c`. The default source is `~/Projects/hermes-hq-app`. Set `HQ_WORKSPACE_SOURCE` to another local clone containing that commit. The build uses pinned Swift package versions and needs package downloads or a suitable cache. The phone preview targets an Apple silicon simulator with iOS 26 or newer. No existing HQ checkout is edited.

```sh
npm ci
npm run check:design
npm run check
npm run format:check
npm run package:workspace
npm run test:workspace
npm run test:isolated -- "release/HQ Bot-darwin-arm64/HQ Bot.app"
npm run build:ios
npm run test:ios-tabs
npm run test:ios-native
HQ_SIM_DEVICE=com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation HQ_SIM_REDUCE_MOTION=1 npm run test:ios-native
npm run test:ios-drawer
```

The Mac build contains `Contents/Helpers/HQ Workspace.app`. For a standalone Electron build use `npm run package`. The simulator app is in `release/ios-simulator/HQ Bot.app`. The native test uses a fresh simulator and a disposable gateway on the Mac’s loopback interface. The drawer test separately exercises the responsive chat component in a WebKit test host. Neither test signs in to a live account.
