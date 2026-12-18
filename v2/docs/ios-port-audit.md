# HQ 2 on iPhone compared with the new Mac app

[Full iPhone and iPad redesign plan](ios-rebuild.md) · [Prioritized checklist](ios-rebuild.csv) · [Mac entry points](ios-mac-routes.csv)

13 December 2026 · Mac HQ 2 Preview 2.0.2, main window · iOS 2.0 build 1706, Hermes account

**The iPhone build updates navigation and parts of the Bot experience. It still opens the previous Tasks, Kanban, Jobs and Tiles screens.** Someone checking off work, assigning a card or opening a chat menu meets the old interface immediately. The next release should start with Tasks, Kanban and the menus that lead to them.

## What changed from iOS build 1705

I compared the Swift sources staged for 1706 with the previous native release tag, `build-1705` (`622ae481d`). Of the 1,481 existing Swift files under `App` and `HermesKit`, 22 changed. Three were added and none removed. **103 of 104 files under `App/Pages` are byte-for-byte identical.** The single edit lets the Settings label fit in More.

| Native area | Unchanged Swift files | What changed in 1706 |
| --- | ---: | --- |
| Tasks and Goals | 30 of 30 | No changes in either directory |
| Kanban | 9 of 9 | No changes |
| Jobs, including the delivery inbox | 8 of 8 | No changes |
| Artifacts, including Tiles | 17 of 17 | No changes |
| More and its subpages | 32 of 33 | Settings label sizing and padding |
| Chat menus | 24 of 27 | Model card, model panel and model picker only |
| Settings | 51 of 54 | Model and configuration pages, tab editor |
| Browser, reply threads and groups | 31 of 31 | No changes in those directories |

The meaningful updates are the [phone dock](../native/PhoneDock.swift), [Bots toolbar](../native/phone-bots.patch), [Sessions chats and projects](../native/PhoneSessions.swift), [Bot Info](../native/PhoneBotInfo.swift), [face editor](../native/phone-faces.patch) and [model controls](../native/phone-models.patch). The [dock patch](../native/phone-dock.patch) also adjusts chat and composer positioning. The [build script](../scripts/workspace.py) shows how the simulator gets these changes.

File counts measure where the implementation changed. They cannot measure the percentage of features complete. A shared change can affect several screens. The earlier [migration inventory](hq-parity.md) asked which native HQ workflows had reached desktop. This review asks the reverse question, using the main Mac window as the reference. The separate HQ Workspace window shares native HQ ancestry and has its own account.

## First release priorities

### 1. Tasks should open on work you can do immediately

[Mac Tasks](workspace-tasks.png) opens **Today** with the tasks themselves, quick entry, view switching, search and filters together. The iPhone root is still an overview of smart tiles, suggestions, lists and Bots. Selecting Today pushes another screen. Adding a task opens a sheet. With the default dock, reaching Today takes **More → Tasks → Today**, three taps.

**Target** — Open Today in two taps via More or one when pinned. Put quick entry and the current list together. Make Upcoming, Inbox, custom lists, Bots, All and Logbook easy to switch between. Keep Goals, suggestions, recurring tasks, steps and bulk edits inside Tasks. Preserve the useful task-specific chat on iPhone.

**Why this goes first** — The action also differs. On Mac, Ask opens an editable draft. On iPhone, adding a task with a helper can send a question or start work immediately. The sheet explains this choice. Make saving an assignment and asking the Bot to start distinct actions. Test both, including when a Bot is preselected, and verify that a concurrent edit on Mac leaves the iPhone draft intact.

Evidence in [Mac Tasks](../src/components/Tasks.tsx) and [its tests](../tests/tasks-workspace.spec.ts), plus native `TasksViewController.swift` (overview, show, newTask), `NewTodoSheet.swift` and `TodoSheet.swift` (openChat).

### 2. Kanban should show the board and make dispatch deliberate

[Mac Kanban](workspace-kanban.png) shows columns together, distinguishes shared board scope from the assignee filter, and starts new cards **Blocked**. iPhone shows one status list at a time with chips. Search matches title, body and ID. The creation form offers **Triage** and **Ready**. Opening it from Ready preselects Ready and can also preselect a Bot. Saving can make a card eligible for pickup.

**Target** — Show neighboring columns on a horizontally scrolling board with counts and a persistent assignee filter. Retain the list as a compact option. Keep dependencies, comments, attachments, runs, logs and recovery within the card. Default to a state that cannot start work. If the gateway cannot create a blocked card, explain the available choices before saving. Require an explicit Queue action for Ready.

**Check** — From Ready, create a draft card on a shared board, change the assignee, and save without dispatch. Confirm the result on Mac. Queue a second card deliberately using a fictional worker. Verify board, filter, card position and original chat draft on return.

Evidence in [Mac columns](../src/components/agent/KanbanColumns.tsx), [creation controls](../src/components/agent/KanbanTools.tsx) and [board checks](../tests/board-workspace.spec.ts), plus native `KanbanViewController.swift` (boardMode, newTask), `NewTaskSheet.swift`, `KanbanModel.swift` and `KanbanStore.swift`.

### 3. Update the menus as one system

| Entry point | Current difference | What to bring across |
| --- | --- | --- |
| [Mac More](workspace-more.png) / [iPhone More](hq-05-dock-more.png) | Mac lists tools with visible pin controls. The iPhone uses its existing mix of tiles and lists, hold menus and Edit Tabs. | Keep a visible pin action beside each eligible tool, stable ordering, search aliases, saved layouts and gateway restrictions. |
| [Mac chat](hq-bot.png) / [iPhone chat](hq-05-dock-light.png) | Mac leads with Share, Find and New chat. The usual iPhone menu leads with Find, Pin and Archive. Share and Info can be nested under More. | Put frequent actions first, group less common actions by purpose and move destructive actions away from routine navigation. |
| Composer **+** and title | Mac groups files, apps, commands, prompts, model and history under **+**. iPhone uses a context sheet, the title menu and **⋯**. | Keep camera, photos and voice. Make prompts, commands, history and new chat easy to find and retain the title shortcut for model and thinking. |
| Message and item menus | Mac offers Save to Library. iPhone has Save as Prompt for eligible messages and pins for artifacts. These serve different purposes. | Make saving a message distinct from reusing a prompt. Use consistent names for edit, share, duplicate, archive and remove across lists and details. |

**Check** — From another tab, reach pinned work in one tap, available unpinned work in two via More and configuration in three via More → Settings. Direct search should open the same destination. Check long labels, large text, a small phone, keyboard navigation, VoiceOver, both appearances and Reduce Motion. Leave a draft and verify the same Bot, gateway, session, attachment and scroll position on return.

Evidence in [WorkspaceRail](../src/components/WorkspaceRail.tsx), [Chat](../src/components/Chat.tsx), [Composer](../src/components/Composer.tsx) and [Message](../src/components/Message.tsx), plus native `MoreLauncher.swift`, `MorePinning.swift`, `ChatMenus.swift`, `ChatActionsModel.swift` and `ComposerPlusMenu.swift`.

## Two behavior gaps to fix alongside the first release

- **Interrupted sends can lose the end of a message.** A local test of the 1706 recovery store reloaded 2,000 of 2,013 characters. The final instruction disappeared. Mac keeps the full submitted text, attachment names and a receipt when available. Preserve the original message for review, identify missing attachments and never automatically retry. Test after relaunch and after switching accounts. See [Mac recovery](../electron/recovery.ts) and native `HermesKit/Chat/LostSends.swift`.
- **A reply to an older message can take context from later messages.** Mac branches through the selected message. The iPhone uses recent history with an anchor tag. In a 32-message fixture, replying to message 2 produced context starting at message 9 and including message 32. The tag still said 2. For explicit replies, include the selected turn and exclude later turns. Preserve the separate iPhone option to start parallel work while a Bot is busy. See [Mac branching](../electron/gateway.ts), [thread test](../tests/threads.spec.ts) and native `ThreadStore.swift` and `ThreadSeed.swift`.

## Remaining work in order

| Priority | Area | Difference and acceptance check |
| --- | --- | --- |
| Next | Conversation details and Library | Mac groups Activity, Library, Tool calls and Sessions. iPhone spreads related actions across Info, Artifacts, per-reply Steps and the right-edge drawer. Add one chat-scoped entry point. Retrieve saved text, links, files and earlier calls without leaving the chat. Preserve group boundaries. |
| Next | Browser | Mac has a dedicated, isolated per-chat browser. The iPhone has Watch Browser and a collaborative preview path. The native globe and direct preview menu are Mac-gated. Keep those modes distinct. Opening a private page and using Ask should add the title and link to a draft without granting Bot access. |
| Next | Jobs and Inbox | iPhone retains grouped lists, swipes and editor sheets. Scheduled deliveries are under Jobs → Inbox when supported. Sessions → Chats shows conversations. Make results discoverable by name, check history, edit and pause a job, then open a delivery for the correct Bot. |
| Next | Files, Changes and Tiles | Mac combines chat files and chosen local folders. iPhone separates gateway Files, Changes and Artifacts. Bring chat files and source links together. Keep storage scope explicit. Native live tiles support interaction and prompt confirmation. Mac uses approved static previews and editable drafts. Keep the effect of a tap clear. |
| Later | Bot management and settings | Mac groups apps and MCP access under Bot Info → Settings → Connections. iPhone has separate Connectors and Capabilities pages. Link the selected Bot to its existing editors and show access counts. Keep device preferences separate from shared configuration. |
| Later | Memory, Skills and Subagents | Mac has a Bot notes and user profile editor. Native Star Map shows memory cards, and memory settings configure behavior. I found no equivalent Hermes note editor. Expose supported edits, retain Brain → Skills, and make Subagents search lead to Spawn Tree or the current chat’s helpers as appropriate. |
| Separate review | iPad and device services | The new dock is phone-only. Validate iPad split layouts independently. Retain native push, Live Activities, share extension, calls and gateway support. Verify these on provisioned hardware before claiming replacement coverage. |

## Verification boundary

All 21 targeted Electron scenarios passed, covering Tasks and Goals (4), Kanban (2), chat header (5), Browser (5), Inspector (4) and threads (1). The three desktop recovery and routing tests and the Swift tab-order checks also passed. I did not rerun the full desktop suite or the iOS simulator suite for this review.

This comparison uses the staged 1706 source, the archive’s version metadata, the Mac package, local source and fictional fixture images. The source check compared Git blob IDs for every Swift file in the two named trees. The recovery and thread examples ran isolated Swift code from 1706 with synthetic inputs and stand-ins for surrounding app types. They establish what those routines return. Live delivery, dispatch and real-device behavior were outside this review.

For future builds, capture the same fictional Tasks list, Ready board, chat menu and More screen on each platform. Compare the initial screen, next action, saved state and return path. A passing navigation test alone cannot establish that the destination has been ported.
