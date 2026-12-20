# HQ Bot v2 for Mac — remaining work

This is the December 16 checkpoint. See the [later Mac verification record](mac-verification.md) for implementation, test evidence and the replacement decision.

16 December 2026 · Source `5a05562a5e` · [Editable workbook](../../outputs/mac-review-20261216/HQ-Bot-Mac-remaining.xlsx) · [Screenshot walkthrough](evidence/mac-walkthrough-20261216.html) · [Evidence index](mac-remaining-index.csv)

**90 open items.** The comparison identified **28 product differences**. The other **62** items cover verification, scope and release. For each product item I checked v1 source and observed representative v2 behavior with fictional data, including the [project drawer at narrow widths](evidence/mac-project-emoji-20261216.png). A sample shows what happened on that path. Confirm the full behavior with the same accounts on both apps before choosing a fix.

**Where the product work is concentrated.** Thirteen items cover [composing](#projects-and-composing) and [commands](#commands-and-parallel-work). Nine cover [saved actions](#saved-actions-and-destinations) and [live cards](#shared-projects-and-live-cards). The other six cover two project behaviors, two notification paths, text-size shortcuts and usage refresh. The counts below track follow-up work only. The 96 broader workflows already covered in source are documented in the [earlier checklist](mac-carryover.md).

**Keep v1 available for now.** The first two product checks are [approval scope (G09)](#commands-and-parallel-work) and [gateway ownership of saved actions (G15)](#saved-actions-and-destinations). The command panel offered to send an approval command as ordinary text. A Favorite saved for the active gateway was incorrectly blocked. No permission changed and no message went to another account in these tests. [Mac beta 2.0.13](#release-checks) passed a live update from 2.0.12. The checks for replacing v1 remain open.

## Where the original requests stand

| Request | Working at this checkpoint | Still to verify |
|---|---|---|
| Sidebar right-click | Right-click a pin or use Shift+F10 to move it. Tests cover changing a different chat without moving the active draft, promoting a More item, the collapsed sidebar and a [full restart with the same order and draft](checks/mac.ts#L572). | QA01 covers the remaining combinations of pointer, keyboard, target, layout and cancellation. [See the tests](../../tests/mac-carryover.spec.ts#L32). |
| Hide cron jobs | Ordinary lists exclude scheduled and internal sessions. A human chat titled “cron” stayed visible [after 105 automated sessions](checks/mac.ts#L660). Tests also covered a resumed run in nested chats, tabs, unread counts and recent results. | QA02 combines paging with sorting, every filter and navigation into the original run from Jobs, history and Inbox. [See the tests](../../tests/mac-carryover.spec.ts#L291). |

Use the [18-screen walkthrough](evidence/mac-walkthrough-20261216.html) to compare menus, pins, the scheduled-run filter, projects, Tiles, appearance and Device Access. It contains fictional data captured earlier that day.

## What to do next

| Work | Open | P0 | P1 | P2 | How to close it |
|---|---:|---:|---:|---:|---|
| [Product differences](#product-differences) | 28 | 2 | 21 | 5 | Confirm the difference against v1. Implement it or document a tested equivalent and add a regression check. |
| [Local checks](#local-checks) | 22 | 4 | 18 | 0 | Exercise the combined edge cases on the candidate and record the outcomes. |
| [Mac and devices](#mac-and-devices) | 9 | 4 | 5 | 0 | Use the installed app, macOS permissions and appropriate hardware. |
| [Live integrations](#live-integrations) | 22 | 10 | 12 | 0 | Use authorized test accounts, representative hosts and controlled recipients. |
| [Scope decisions](#scope-decisions) | 4 | 1 | 2 | 1 | Record the supported behavior, the owner and any accepted limitation. |
| [Release checks](#release-checks) | 5 | 5 | 0 | 0 | Verify the exact archive, recovery process and decision to replace v1. |
| **Total** | **90** | **26** | **58** | **6** | 91 tracked, 1 completed at this checkpoint. |

Priorities are recommendations for this review. **P0** covers account boundaries, sensitive actions, data integrity and release blockers. **P1** covers regular v1 workflows. **P2** covers secondary details and optional scope. A P0 check identifies a risk to test. It does not establish that the app has already failed it. The tasks differ in size and overlap, so the totals cannot establish a percentage complete.

1. **Protect the active account.** Start with G09 and G15. Exercise [QA10, QA11 and QA14](#identity-chat-and-files) and [QA21](#state-usage-and-build) before expanding commands or importing saved actions.
2. **Finish everyday workflows.** Reproduce G01 and G26 in Projects. Work through G02–G14 in the composer, G15–G21 and G27–G28 in Favorites, then G22–G25 for alerts, keyboard controls and refresh behavior.
3. **Set the support boundary.** Resolve [DEC01–DEC04](#scope-decisions) alongside host discovery and migration tests. The result determines where v1 is still needed and which Apple services need signed distribution.
4. **Qualify one release.** Complete the [local](#local-checks), [device](#mac-and-devices) and [service tests](#live-integrations) for that version. Rehearse [update and rollback](#release-checks) with test data before the final replacement decision.

Each item starts with the evidence and then states what to test or change. Product rows include the native v1 path at `650ae3798` alongside a link to the v2 implementation. The source IDs link the work to the [inventory index](mac-remaining-index.csv). Use the shaded Status column in the workbook to track progress. The totals update when an item is marked Done. Deferred and blocked items remain open.

Jump to the [verification results](#verification-results), [navigation paths](#navigation-paths) or [inventory and review limits](#inventory-and-review-limits).

## Product differences

The details below compare behavior within features that may already have a v2 screen. Preserve permissions, review prompts, local drafts and account separation when matching v1.

[Projects and composing](#projects-and-composing) · [Commands and parallel work](#commands-and-parallel-work) · [Saved actions and destinations](#saved-actions-and-destinations) · [Alerts, keyboard and usage](#alerts-keyboard-and-usage) · [Shared projects and live cards](#shared-projects-and-live-cards)

### Projects and composing

- [ ] **G01 · Fix the Custom emoji label in a narrow drawer** · P1 · Projects

  The Custom emoji label wrapped onto 11 lines at both 940 × 832 and 520 × 500, in light and dark appearances. The 318 px drawer left the label column with zero width. [See the narrow project drawer](evidence/mac-project-emoji-20261216.png).

  Open Sessions → Projects → a project → Appearance and new chat defaults. Keep the label legible and the editor, color and default Bot usable by keyboard at this width and the smallest supported window, in light and dark.

  V1 `App/Sessions/ProjectSettingsPage.swift:276` · V2 [ProjectOptions.tsx, line 132](../../src/components/ProjectOptions.tsx#L132) · `L25 L26 W36`

- [ ] **G02 · Restore tailored first-message suggestions** · P1 · Composer

  With a ready model and an empty chat, the fixture offered only Draft a first question. It filled “What can you help me with?” V1 selects three editable starters from the Bot introduction and project.

  Offer appropriate coding, research, notes, writing, project and fallback suggestions. On click recheck that the same chat is empty and has no text, files, links or pending reply. Insert an editable draft without sending.

  V1 `App/Chat/ChatStarters.swift:10` · V2 [ModelReadiness.tsx, line 56](../../src/components/ModelReadiness.tsx#L56) · `D01 D02 C34`

- [ ] **G03 · Complete Hermes slash commands at the caret** · P1 · Composer

  Typing `/mo` or `/help` in a Hermes chat showed Review chat command and no inline command choices. The live command picker is enabled for OpenClaw.

  Filter the current Bot’s commands and aliases while typing. Handle arrows, Escape and Return on partial names. A lone slash, a disabled entry or an argument must never run the first result accidentally.

  V1 `HermesKit/Chat/ComposerDrawerModel.swift:247` · V2 [Composer.tsx, line 81](../../src/components/Composer.tsx#L81) · `D03 D09 C35`

- [ ] **G04 · Complete arguments and insert skills within a sentence** · P1 · Composer

  Neither `/model` st nor a skill prefix in “Use `/no`” offered completion in the Hermes composer. The separate command panel accepts free text and redirects some arguments.

  Use the gateway’s replacement span for supported arguments. Replace only the skill word after whitespace. Keep emoji, suffixes, cursor position, URLs and path fragments intact through edits and delayed responses.

  V1 `HermesKit/Chat/ComposerDrawerModel.swift:388` · V2 [ChatCommands.tsx, line 108](../../src/components/agent/ChatCommands.tsx#L108) · `D04 D05 C35`

- [ ] **G05 · Add file and folder mentions beside Bot mentions** · P1 · Composer

  Typing @ offered Bot names. The @fi and `@folder:` samples produced no file or directory matches. Files and folders have separate attachment controls.

  Complete `@file:` and `@folder:` under the current permitted root. Handle dotfiles, empty results, retry and lost grants. Discard slow replies after changing folder, profile or account. Preserve text on both sides of the caret.

  V1 `HermesKit/Chat/ComposerDrawerModel.swift:496` · V2 [Composer.tsx, line 149](../../src/components/Composer.tsx#L149) · `D06 D08 C36`

- [ ] **G06 · Offer URL, diff and staged-change references inline** · P1 · Composer

  The changes viewer and link chips exist. In the Hermes fixture, `@url:`, `@diff` and `@staged` produced no inline choices.

  Let the user review or remove each reference. Revalidate the repository, staged state and host before submitting. Show clean text in chat, copy and export, without exposing expanded context.

  V1 `HermesKit/Chat/ComposerDrawerModel.swift:430` · V2 [draftLinks.ts](../../src/shared/draftLinks.ts) · `D07 C36 C46`

### Commands and parallel work

- [ ] **G07 · Handle aliases, plugin output and draft-only command results** · P1 · Commands

  A fixture plugin command offered Send as plain text and Copy command. The reviewed message path accepts a skill or four named prompts and expects a skill or send result.

  Resolve aliases safely, honor capability and retirement flags, and handle display, error, prefill, skill and send results distinctly. Do not run unsupported actions or silently submit the command as ordinary text.

  V1 `HermesKit/Chat/SlashRunner.swift:61` · V2 [gateway.ts, line 1048](../../electron/gateway.ts#L1048) · `D09 D10 D15 A45`

- [ ] **G08 · Complete conversation, model and reasoning commands** · P1 · Commands

  Both `/model` alternate and `/reasoning` high led to Open controls in the review panel. New, Stop and Title have individual controls. Alias, argument and scope handling still differs.

  Check `/new`, `/clear`, `/reset`, `/stop`, `/title`, `/help`, `/commands`, `/model` and `/reasoning`. Honor session versus Bot scope, support effort and display arguments where available, and handle busy turns, restricted titles and failure.

  V1 `HermesKit/Chat/SlashRunner.swift:210` · V2 [ChatCommands.tsx](../../src/components/agent/ChatCommands.tsx) · `D11 D12 C33`

- [ ] **G09 · Give the approval-mode command a scoped confirmation** · P0 · Commands

  V1 handles `/yolo` as a session setting. In v2 the same fictional catalog entry offered only Send as plain text or Copy command. The `/approvals` entry offered Open settings. A separate model panel reviews access changes. [See the approval command choices](evidence/mac-approval-command-20261216.png).

  Reuse the existing review flow on a fictional gateway. Show the Bot, session and effect before applying. Cancellation, refusal, stale scope and read-only access must leave the policy unchanged. Never forward the command to the model.

  V1 `HermesKit/Chat/SlashRunner.swift:644` · V2 [ChatCommands.tsx, line 29](../../src/components/agent/ChatCommands.tsx#L29) · `D13 S35`

- [ ] **G10 · Support permitted gateway command operations** · P1 · Commands

  With `/branch` advertised by the test gateway, the panel offered only plain text and copy. Other commands route to a related page or report without applying the requested arguments.

  Check `/branch`, `/fork`, `/resume`, `/sessions`, `/switch`, `/tools`, `/reload`, `/fast`, `/insights`, `/toolsets`, `/cron`, `/kanban` and `/curator`. Match v1’s allowed operations, enforce server restrictions and show refusals. Keep unsupported verbs disabled.

  V1 `HermesKit/Chat/AuthorityConvenienceSlash.swift:5` · V2 [ChatCommands.tsx, line 13](../../src/components/agent/ChatCommands.tsx#L13) · `D14 C09 W01 W07`

- [ ] **G11 · Separate queue management from a queued message** · P1 · Commands

  The `/queue` list sample offered Send `/queue` to the Bot, while `/q` clear offered only plain text or copy. The separate queue editor is already available.

  Support `/queue` and `/q`, distinguish a prompt from inspection or edits, reject unknown variants and preserve item order. Reconcile a busy-to-idle race with one accepted send.

  V1 `HermesKit/Chat/SlashRunner.swift:216` · V2 [agent.ts, line 342](../../src/shared/agent.ts#L342) · `D17 D24 C37`

- [ ] **G12 · Finish context compression and in-chat command results** · P1 · Commands

  The `/compress` sample led to Open controls. Report results live in the review panel and can disappear when it closes.

  Support `/compress` and `/compact` with preview, stale-state and concurrent-run handling. Retain supported `/status` and report results with their originating chat, including errors and copy behavior. Reopen after a timeout without running twice.

  V1 `HermesKit/Chat/SlashRunner.swift:413` · V2 [ChatCommands.tsx, line 113](../../src/components/agent/ChatCommands.tsx#L113) · `D20 D21 M63`

- [ ] **G13 · Bring /btw and /side to Hermes** · P1 · Side work

  With `/btw` and `/side` available in the test catalog, the Hermes panel offered only plain text and copy. OpenClaw has Side Chat, and Hermes offers separate threads.

  Ask during a running Hermes turn. Keep the main stream active, contain the answer and error in the originating session, and restore the side result once after a switch, close or reconnect.

  V1 `HermesKit/Chat/SideTasks.swift:18` · V2 [clawCommands.ts, line 26](../../src/shared/clawCommands.ts#L26) · `D18 D29 C10`

- [ ] **G14 · Restore /bg and /background submissions and late results** · P1 · Side work

  The `/bg` and `/background` samples offered only plain text and copy. V2 can track existing background work.

  Start a background request on a fixture. Show accepted, refused, lost and finished states, reconcile a changed session ID, keep late results off the wrong chat and purge them on account removal.

  V1 `HermesKit/Chat/SideTasks.swift:19` · V2 [ChatCommands.tsx](../../src/components/agent/ChatCommands.tsx) · `D19 D29 C54`

### Saved actions and destinations

- [ ] **G15 · Recognize a saved action on its own gateway** · P0 · Favorites

  A fixture Favorite with the active remote gateway’s exact ID was disabled as “Assigned to another gateway.” Both launch and edit reject every nonempty `gatewayId`. V1 checks for a mismatch. [The editor also checks the gateway](../../src/components/quick/ActionEditor.tsx#L130). [See the blocked Favorite](evidence/mac-saved-gateway-20261216.png).

  Using a fictional v1 export, resolve a saved gateway to the correct account. Require a reviewed remap if identity is uncertain. Same-named Bots on a different gateway must never receive the action. Preserve unknown fields on sync.

  V1 `HermesKit/Intents/QuickTiles.swift:929` · V2 [launch.ts, line 16](../../src/components/quick/launch.ts#L16) · `A19 A23 A50 A51 M23 S03`

- [ ] **G16 · Start a chat in the project saved on the action** · P1 · Favorites

  A New Chat Favorite with an existing fixture project stopped at “Review this project in Projects before starting a chat.” The normal composer and Shortcuts have separate project paths. [See the New Chat action](evidence/mac-project-action-20261216.png).

  Pick and persist a Bot and project. Validate both before launching. Respect draft versus reviewed send, preserve an existing draft, and explain a missing or archived project without falling back to a different one.

  V1 `HermesKit/Intents/QuickTiles.swift:800` · V2 [launch.ts, line 99](../../src/components/quick/launch.ts#L99) · `A19 L26 M24`

- [ ] **G17 · Honor where a preset message or saved prompt should go** · P1 · Favorites

  The Send Message and saved prompt editors had no stay-or-open setting. Send uses `quickSend` and a saved prompt starts a draft. V1 stores a destination choice.

  Restore the per-action behavior for messages and prompts. Show the recipient and text before a send, handle edited or missing snippets and substitutions, preserve other drafts, and deliver once. Keep an explicit draft-only choice.

  V1 `HermesKit/Intents/QuickTiles.swift:804` · V2 [launch.ts, line 42](../../src/components/quick/launch.ts#L42) · `A22 A44 C34`

- [ ] **G18 · Restore task ownership and named list filters** · P1 · Favorites

  The task card offered Open tasks, Assigned to me, Due today and All tasks. Named lists were absent. Quick task creation hard-codes the owner to me and can broaden a saved filter.

  Allow the intended assignee and list at entry. Resolve named list IDs on the current account. Show unavailable lists explicitly, honor the selected view in Tasks and support the existing notes flag without silently broadening the selection.

  V1 `HermesKit/Intents/QuickTiles.swift:816` · V2 [TaskCard.tsx, line 18](../../src/components/quick/TaskCard.tsx#L18) · `A24 A29 R91 W13 W14`

- [ ] **G19 · Open the chosen folder on the correct host** · P1 · Favorites

  A saved folder with a path exposed a Folder hint field. The launcher always asks for a folder and does not resolve the saved target or a remembered local authorization.

  Save a specific target and validate the Bot and host. Request local consent on first use or after revocation, reuse an appropriate grant when possible and handle moved folders. A synced path alone must never grant access.

  V1 `HermesKit/Intents/QuickTiles.swift:836` · V2 [launch.ts, line 129](../../src/components/quick/launch.ts#L129) · `A48 W31 Y60`

- [ ] **G20 · Match chat search and Quick Ask destinations** · P2 · Favorites

  The Search Favorite opened global search. Quick Ask offered starter text and no default-open choice. Its Open chat action is manual.

  Offer the saved all-chats search route. Respect the Quick Ask stay-or-open preference for the chosen profile, preserve typed or dictated content on failure and return to the original Favorites page on cancel.

  V1 `HermesKit/Intents/QuickTiles.swift:814` · V2 [Ask.tsx](../../src/components/quick/Ask.tsx) · `A27 A46 R106 M26`

- [ ] **G21 · Show the right branch and preview for a saved session** · P2 · Favorites

  Before opening a saved chat with a seeded preview, its card repeated the title and left the preview blank. The card reads an in-memory thread and lacks a branch label.

  After a cold start, show the exact saved chat’s Bot, title, branch and safe preview when available. Open the saved session even if another chat is newer, or clearly mark it unavailable.

  V1 `App/QuickActions/FavoriteLiveCards.swift:761` · V2 [LiveCards.tsx, line 137](../../src/components/quick/LiveCards.tsx#L137) · `A34 R96 M25`

### Alerts, keyboard and usage

- [ ] **G22 · Route credit changes by the gateway’s event key** · P1 · Notifications

  The notification classifier filed `credits.depleted` and `credits.restored` as work with the neutral title “Update” and as billing with “Billing”. It uses the kind or title. V1 reads the event key.

  Use the event key and ID, distinguish pause from restoration, and exercise duplicate events, clear, snooze, foreground behavior and the independent Credits switch. A second genuine depletion after restoration should still alert.

  V1 `App/Notifications/NotificationHub.swift:301` · V2 [notifications.ts, line 68](../../src/shared/notifications.ts#L68) · `A76 M35 M37`

- [ ] **G23 · Catch completed background processes outside the chat** · P1 · Notifications

  With another chat visible, a failed background process sent `terminal.close`. V2 made zero `process.list` calls and raised no alert. A subsequent generic notification produced one alert. V1 uses the process ID to look up the result.

  Resolve a finished process against its original gateway, Bot and session. Notify once when appropriate, retain failures, suppress redundant foreground noise, and open the correct session after a restart.

  V1 `App/Notifications/AppModel+Notifications.swift:533` · V2 [gateway.ts, line 45](../../electron/gateway.ts#L45) · `A75 C54 M35`

- [ ] **G24 · Match app and Terminal text-size shortcuts** · P2 · Mac keyboard

  The running app’s menu used Electron zoom roles for Command plus, zero and minus. V1 changes the app text-size preset or just Terminal text when Terminal has focus.

  Step and reset the matching setting. Keep app and terminal text sizes independent, respect editor focus and limits, and verify the menu, keyboard and saved preference agree after restart.

  V1 `App/Root/KeyCommands.swift:276` · V2 [main.ts, line 1973](../../electron/main.ts#L1973) · `H29 H30 H31 M18 S05 M60`

- [ ] **G25 · Remove recurring idle reads from the sidebar meter** · P2 · Usage

  Triggering the visible window’s 120-second timer added one catalog read for the selected Bot. V1 uses events and a single reset timer. On-demand reads are already separate.

  Refresh on relevant account, catalog, turn, wake, reset and manual events. Instrument idle visible and hidden windows. Confirm no periodic traffic while idle, accurate reset times and no cross-account usage.

  V1 `App/Mac/MacSidebarUsage.swift:96` · V2 [UsageLimits.tsx, line 103](../../src/components/UsageLimits.tsx#L103) · `D31 F37 M20 W40`

### Shared projects and live cards

- [ ] **G26 · Include every participating Bot in a shared project** · P1 · Projects

  Jasper owned the project, Atlas was the saved default and Tulip had a visible chat in the same folder. The project offered only Jasper or Ask every time, selected Jasper and omitted Tulip’s chat. V1 pools all three roles. [See the default Bot in the project](evidence/mac-project-default-20261216.png).

  Use three distinct roles, including a Bot with sessions but no project record. Pool each eligible chat once, show the correct Bot count and default, and keep hidden, archived and internal sessions out. Do not grant a new folder implicitly.

  V1 `App/Chat/BotChatProjects.swift:3` · V2 [ChatDirectory.tsx, line 243](../../src/components/ChatDirectory.tsx#L243) · `D28 C08 W36`

- [ ] **G27 · Add goal pace and stall information** · P2 · Favorites

  An overdue goal showed 0 of 1 complete, its date, lead and a task note. The card lacked the separate pace and stall summary v1 calculates for the goal. A task’s waiting note can still appear.

  Show the same pace and stall information when available, with a sensible compact fallback. Verify the next task, overdue work, plan review and an in-place completion after a refresh.

  V1 `App/QuickActions/FavoriteLiveCards.swift:386` · V2 [TaskCard.tsx, line 40](../../src/components/quick/TaskCard.tsx#L40) · `A30 R92 W22`

- [ ] **G28 · Use gateway health and activity beyond open chats** · P1 · Favorites

  The fixture gateway reported one disconnected platform and one running chat outside the window. The cards showed Connected, 0 active chats and 0 running. They count loaded threads, while v1 also uses the host report. [See the two activity cards](evidence/mac-gateway-activity-20261216.png).

  Use the current gateway’s report for platform outages and running work. Mark stale or partial data clearly. Test a failed channel with healthy chats, a helper outside the open chats, recovery and navigation to its owner.

  V1 `App/QuickActions/FavoriteLiveCards.swift:1038` · V2 [LiveCards.tsx, line 94](../../src/components/quick/LiveCards.tsx#L94) · `A31 A37 A40 R93 R99 R102`

[Back to work counts](#what-to-do-next)

## Local checks

These checks extend the automated suite. Several already have passing tests for a subset of the scenarios. Close a row after the entire acceptance check passes on the intended build.

[Sidebar, lists and projects](#sidebar-lists-and-projects) · [Navigation, keyboard and appearance](#navigation-keyboard-and-appearance) · [Identity, chat and files](#identity-chat-and-files) · [Saved work and dashboards](#saved-work-and-dashboards) · [State, usage and build](#state-usage-and-build)

### Sidebar, lists and projects

- [ ] **QA01 · Recheck every context menu with the keyboard and pointer** · P1 · Sidebar

  The current Mac tests pass for reordering pins, focusing child menus, preserving drafts and promoting a page from More. The full layout and relaunch matrix remains.

  Right-click a pin, More, blank rail, tool, Bot, heading, tab and nested chat. Repeat with Shift+F10 and a collapsed rail. Move, promote, hide, reorder and remove. Protect the last chat list. Cancel without changing the active Bot, gateway or draft. Restart and compare order.

  [mac-carryover.spec.ts](../../tests/mac-carryover.spec.ts) · `L01-L10 M14 C21`

- [ ] **QA02 · Verify cron and internal runs stay out of everyday lists** · P1 · Sessions

  Current tests pass for human titles, source filters and resumed cron runs in tabs, nested chats, badges and Recents. Combine these with paging, sorting and explicit run access on the release candidate.

  Mix human chats, cron, system runs and a person’s chat titled “cron”. Check Recents, All Bots, nested chats, tabs, search, counts, unread, sorting and page boundaries. Opt in to hidden sources and confirm Jobs, history and Inbox still open the correct run.

  [mac-carryover.spec.ts](../../tests/mac-carryover.spec.ts) · `L11-L14 L18 C01 W04-W06`

- [ ] **QA03 · Exercise list filters and actions on the selected row** · P1 · Sessions

  Filtering, sorting, grouping and per-row actions exist. Combined states and off-screen ownership are the remaining regression risk.

  Combine source, status, age, group, row detail and project visibility. Exercise pin, unread, rename, mute, archive, undo, restore and confirmed delete in All Bots. Check inactive rows, empty results, saved tabs and restoration without replacing an unrelated draft.

  [chat-directory.spec.ts](../../tests/chat-directory.spec.ts) · `L15-L23 C03-C07 C22 C57`

- [ ] **QA04 · Verify defaults, pin scope, notifications and Done rules** · P1 · Projects

  Project controls and known-folder matching are present. Local and server project membership can diverge.

  Test All Bots, Bot overrides and explicit project precedence. Cancel, move, rename and lose access to a folder. Check the visible mute indicator, project-only silence, quiet days, Done on merge, reopen and pin scope. Incompatible hosts must preserve an unsent draft.

  [session-drawer.spec.ts](../../tests/session-drawer.spec.ts) · `L24-L29 D28 D30 S33 Y34 Y59 W36`

### Navigation, keyboard and appearance

- [ ] **QA05 · Walk every applicable Mac route and its entry points** · P1 · Navigation

  The route inventory predates the primary Mac additions. A “Missing” entry there can already have a current screen.

  From chat try the ordinary route, the pin if allowed and direct search. Record actual clicks. Expect one from a pin, two through More, and two via Settings at 1440 px or up to three at 520 px. Check retired aliases, filtered destinations, return navigation, last selection and draft. Cover Hermes and OpenClaw.

  [placement-workspace.spec.ts](../../tests/placement-workspace.spec.ts) · `M14 M15 S01 M89 F13 N001-N097`

- [ ] **QA06 · Run the complete Mac shortcut and focus matrix** · P1 · Mac keyboard

  Menu and shortcut tests cover the new mappings. A mapping alone does not establish focus behavior in every window.

  Exercise new chat variants, close versus close window, find next and previous, search, Favorites, composer actions, send, Escape, archive, delete, numbered destinations, Back, refresh, sidebars, Terminal tabs and Settings. Hold and release Command. Verify modal and editor priority.

  [desktop-keys.spec.ts](../../tests/desktop-keys.spec.ts) · `M18 M19 M20 C59 S13 D32-D34 F17 H01-H06 H08-H36 Y30-Y33`

- [ ] **QA07 · Test restoration, independent windows and focus races** · P1 · Mac windows

  Settings, Tasks and file windows detach. The earlier review called out a long Side Chat title and focus returning from a helper.

  Drag both dividers and reopen Steps, Files and Helpers per chat. Open two file windows, change Bot, close the owner and remove the account. Test dirty editors, tab order, full-screen, display changes, long titles, immediate row selection and Enter after leaving a helper.

  [utility-windows.spec.ts](../../tests/utility-windows.spec.ts) · `M16 M17 L31 D35 D37 F41 F42`

- [ ] **QA08 · Review compact layouts and every Mac preference treatment** · P1 · Appearance

  The side-chat header passed 128 resizes across light, dark and motion settings. The project emoji label still wrapped at both test widths. More combinations remain to be reviewed.

  Use fictional data at 520 × 500 where supported, the narrow drawer and normal sizes. Check both appearances, contrast, scale, reduced motion and transparency, skin resets, bubbles, icons, avatar activity, startup, tips and composer. Reopen old values and preserve unknown fields.

  [mac-appearance.spec.ts](../../tests/mac-appearance.spec.ts) · `M72 M91 S05-S10 S12 S15 Y01-Y10 Y12-Y29 Y36 Y37 Y47-Y50 Y61`

### Identity, chat and files

- [ ] **QA09 · Protect Bot identity, room history and scoped edits** · P1 · Bots and rooms

  Bot and group management exist. Renames, deleted members and repeated names can expose ownership errors.

  Check handles, portraits, duplicate, compare, instructions recovery, mute and delete protection. Exercise legacy and hosted rooms, membership, routing, mentions, stopped rounds, paused approvals, disband and resume. Keep the signed-in identity and local display name distinct.

  [bot-profiles.spec.ts](../../tests/bot-profiles.spec.ts) · `C17-C20 C23-C30 M61 M62`

- [ ] **QA10 · Replay hidden content, literal user text and all readers** · P0 · Chat safety

  This build matched all 72 probes directly and after resume. Gateway-only history missed four. The storage test recovered those four in the Mac app. Other readers and release builds still need checks.

  Rerun all probes for streaming, stored and resumed histories. Preserve code, literal user text, attachments and visible answers. Keep reasoning, context and quiet completions out of previews, search, copy, export, notifications, accessibility and speech. Keep failures visible.

  [chat-visibility.test.ts](../../tests/chat-visibility.test.ts) · `F01-F04 F09 Q01-Q32 Q68-Q76 C32 C49 C52 B01-B72`

- [ ] **QA11 · Reconcile active turns, queued sends and missed replies** · P0 · Chat recovery

  The isolated Hermes run caught and verified a fix for Edit disappearing on queued text. Only the revision reached history. Swift tests checked the same message format. Network loss during navigation still needs coverage.

  Test a rejected first Auto send, accepted retry, re-entry, explicit Steer and Queue, redirect, late completion, session ID change and a closed chat. Exclude commands, cards and recordings from guidance. Show one user message, one result and the previous reading position.

  [busy-mode.spec.ts](../../tests/busy-mode.spec.ts) · `D22-D26 C37 C38 S11 Y35 Q17 Q31 Q70-Q73 R65`

- [ ] **QA12 · Verify edits, branching, sharing and transcript privacy** · P1 · Chat editing

  The conversation tools and `/save` flow exist. Saved bytes and restored edits need the same checks as the visible UI.

  Exercise edit and rerun, regenerate, rewind, branch, excerpt reply, reactions and Find across page boundaries. Save Markdown, HTML and JSON with a filename, redaction and cancellation. Inspect the files for unintended private content and missing literal code.

  [conversation.spec.ts](../../tests/conversation.spec.ts) · `C09 C11-C16 C31 C32 D16 Q26-Q30 Y23 Y24`

- [ ] **QA13 · Check grouped updates, long tool output and helpers** · P1 · Chat activity

  Progress summaries, helper controls and grouped activity have separate paths and display preferences.

  Compare live and completed layouts. Preserve order across tools, teammate waits, background updates, date boundaries and paging. Expand large values, copy a full run, find a folded row and stop only a revalidated helper. Keep final answers, failures and outstanding decisions visible.

  [chat-activity.spec.ts](../../tests/chat-activity.spec.ts) · `C49 C51-C54 C60 C61 W38 S08 S09 Q33-Q57 Q63-Q67 R39-R47 R85 R86`

- [ ] **QA14 · Verify staged decisions, expiry and exactly one receipt** · P0 · Approvals and cards

  All 25 decision scenarios passed against the local fixture, including changed totals and expired orders. Races with a second client still need coverage.

  Cover protected inputs, approval, clarification, proposed replies, external alerts, ask-to-act, goal or list proposals and closure with Undo. Test edited recipients, claim changes, expired prompts, duplicates, changed frames, lost responses and relaunch. Never infer a successful action.

  [result-cards.spec.ts](../../tests/result-cards.spec.ts) · `C29 C39 C40 C55 C56 M65-M68 D27 F07 F11 R01-R29 R33-R38 R81-R88`

- [ ] **QA15 · Round-trip attachments, viewers and generated work** · P1 · Attachments and files

  Mac file viewers, upload recovery and safe workbook previews exist. Imported files may lack local permission.

  Paste, upload, cancel, retry and restore large or missing files. Test image markup, media, tables, generated pages, notes, diagrams and pinned artifacts. Open a multi-sheet workbook with blanks and long cells, search, sort and copy while preserving original order. Never execute workbook formulas.

  [TablePreview.tsx](../../src/components/TablePreview.tsx) · `C41 C42 C44-C48 C62 M69 M70 W30-W35 D36 R45-R57 Y21 Y22 Y60`

### Saved work and dashboards

- [ ] **QA16 · Run all 33 action types, including synced records** · P1 · Favorites

  The current registry names every action in A19 through A51. Some saved parameters and live card details differ from v1.

  Round-trip a v1 board with pages, sizes, sections, ordering and unknown kinds. Exercise every launcher and live card after switching accounts, going offline and deleting a target. Interrupt a multi-step routine, confirm progress and prevent duplicate sends, jobs and approvals.

  [quick-actions.spec.ts](../../tests/quick-actions.spec.ts) · `M23-M26 A19-A51 R89-R106 Y51 Y53`

- [ ] **QA17 · Retest the full task lifecycle and account disablement** · P1 · Tasks and goals

  Local tests cover task documents, proposals, reminders, goals and disablement. Real system reminders are a separate check.

  Create, parse, assign, bulk-edit, reschedule, repeat across time changes and complete. Check lists, steps, attachments, weekly planning, suggestions, capture, goal teams, check-ins and deliverables. Disable and restore Tasks without losing IDs or firing withdrawn reminders.

  [tasks-workspace.spec.ts](../../tests/tasks-workspace.spec.ts) · `W13-W23 S34 C55 C56 M90 R33-R38`

- [ ] **QA18 · Verify the complete path from creation to delivery** · P1 · Kanban and jobs

  Existing suites exercise work and scheduled deliveries. Reviewing cron visibility alone would miss management regressions.

  Create and edit schedules from a blueprint. Pause, resume, run once, inspect history and retire. Test quiet and failed deliveries, prompts and deduplication in Inbox. Exercise Kanban estimates, evidence, dependencies, logs, execution settings, recovery, moves and archive.

  [Jobs.tsx](../../src/components/Jobs.tsx) · `W01-W12 Y58 Q58-Q62`

- [ ] **QA19 · Repeat shared dashboard and restoration checks** · P1 · Tiles

  The iPhone and iPad simulator checks passed for Tiles and tabs at this checkpoint. Cross-client restoration on the release build remains open.

  Generate, edit, duplicate, schedule, roll back, restore and share a tile. Check page order, pins, disabled Bots and retries on two clients. Run shared dashboard tests in npm run check and npm run test:ios-tiles for shared changes. Keep drafts and approvals local.

  [tiles-workspace.spec.ts](../../tests/tiles-workspace.spec.ts) · `W24-W29 S22 Y47 Y48 Y62 A28 R90`

### State, usage and build

- [ ] **QA20 · Recheck all mapped preferences and independent local state** · P1 · Settings and sync

  The 62-row key inventory includes 57 Mac controls, three compatibility entries, one iPhone-only key and one device-only limit.

  Round-trip the 61 Mac-relevant entries using fresh and upgraded profiles. Test opt-in libraries, prompts, commands, models, speech, edits, deletion conflicts and reset from both directions. Leave the attachment limit local and preserve unknown values. Keep approval grants and drafts off sync.

  [sync.spec.ts](../../tests/sync.spec.ts) · `M11 S01-S04 S15 Y01-Y10 Y12-Y62`

- [ ] **QA21 · Prove account isolation, warm start and offline recovery** · P0 · Gateways

  Three consecutive runs passed delayed upload, name collisions, read-only controls, offline recovery and separate drafts. Exercise broader recovery after the Favorites and account work.

  Switch gateways during a delayed upload, open viewer, prompt, background job and unsent draft. Exercise All Gateways, logout, offline launch, retry, wake and a slow host alongside a healthy one. Verify no data, unread counts, permissions or alerts cross accounts.

  [remote-gateways.spec.ts](../../tests/remote-gateways.spec.ts) · `M04-M06 M09-M12 F10 F13 C38`

- [ ] **QA22 · Recheck usage accuracy and delivery preferences** · P1 · Usage and alerts

  Meter focus, selected Bot, mutes and mock notification actions have coverage. Key-only credit events and completed processes need targeted cases.

  Compare expanded and collapsed limits to Usage for multiple accounts, resets and offline data. Test every category independently, timed and project mutes, hidden previews, active-chat suppression, plugin events, lookalike names and stale routes after logout.

  [notifications.test.ts](../../tests/notifications.test.ts) · `D30 D31 F37 M35 M37 M39 M64 A71-A77`

- [x] **QA23 · Record the complete test run for this checkpoint** · P0 · Build checks

  The complete desktop, design and policy checks passed after correcting OpenClaw search and restoring editable queued text. Recheck the exact release candidate under REL01. [Review the results](#verification-results).

  The isolated source and the merged app files agree. See the checklist for the exact test counts and any limits. This check covers the current source only.

  [mac-beta.md](../../docs/mac-beta.md) · `M21 F15 F35`

[Back to work counts](#what-to-do-next)

## Mac and devices

These checks require macOS integration or hardware. A packaged entitlement, prompt shown by a test double or discovered metadata entry cannot verify the installed experience.

[System controls and delivery](#system-controls-and-delivery) · [Extensions and device permissions](#extensions-and-device-permissions)

### System controls and delivery

- [ ] **OS01 · Check keyboard, VoiceOver and system preferences on a real Mac** · P1 · Mac controls

  Fixtures synthesize title-bar settings and keyboard input. Global shortcut registration, system conflicts and spoken announcements depend on the Mac.

  Check global New Chat and Share shortcuts, collisions, input methods, double-click settings, Command hints and keyboard selection in every list. Run VoiceOver through toolbar, drawers, menus and status changes. Test Reduce Motion, Increase Contrast, transparency and any supported haptics.

  [mac-accessibility.spec.ts](../../tests/mac-accessibility.spec.ts) · `M18-M20 M71 M72 D32-D34 S07 S13 Y30-Y33`

- [ ] **OS02 · Exercise native delivery, Touch ID and stale buttons** · P0 · Notification actions

  Fixtures simulated the authentication prompt. Reopened notification buttons deliberately route into chat for another review.

  Check allowed and denied notification permission, background, sleep, cold launch, signing out and multiple windows. Approve once or deny only the live pending local or gateway request. Cancel authentication and settle on another device during the prompt. Expired actions must never execute.

  [notifications.ts](../../electron/notifications.ts) · `M35 M37-M39 A71-A75 A78-A81 F11 F32`

- [ ] **OS03 · Verify reminders while the app is closed and Apple import** · P1 · Reminders

  On normal quit the Mac scheduler selects up to 60 pending reminders. The Reminders importer has isolated tests.

  Check denied permission, 61 or more due items, edit, complete, delete, time-zone change, sleep, relaunch and task disablement. Import open items from a test list twice. Review unsupported repeats and preserve source links without duplicates or altered originals.

  [quitReminders.ts](../../electron/quitReminders.ts) · `M30 M90 W15 F32`

### Extensions and device permissions

- [ ] **OS04 · Verify the installed Share extension and incoming drafts** · P1 · System sharing

  The ad hoc package contains the extension. A development fixture cannot prove macOS discovery, activation and account routing.

  From Finder, Safari and a text selection, invoke Share with HQ open and closed. Check multiple files, unsupported types, limits, cancellation, a locked or missing account and duplicate activation. Keep the intended draft intact until reviewed.

  [macShare.ts](../../electron/macShare.ts) · `M27 S13 C15 C41 C42 F32 Y33`

- [ ] **OS05 · Discover and execute all ten current Mac intents** · P1 · Siri and Shortcuts

  The ad hoc package validated ten intents and their provider. Signed discovery, entity selection and actual Siri invocation remain open.

  On an installed candidate run Ask, New Chat, Open Bot Chat, Talk, Voice Note, Open Favorites, Add Task, Get Tasks, Complete Task and Run Job. Use duplicate names, a changed project, a disabled job, locked or signed-out state, cancellation and retry. Verify one correct result.

  [MacShortcuts.swift](../../electron/mac/MacShortcuts.swift) · `M28 A52-A60 A65 F32`

- [ ] **OS06 · Check local registration, Contacts and Location consent** · P0 · Device Access

  Native bridges and synthetic permission tests exist. Behavior depends on the installed gateway plugin, system consent and lock state.

  Use a test account. Pair, pause, revoke and forget this Mac. Limit returned contact fields for duplicate names. Check city, address and exact location, precision downgrade, locked and background behavior. Revocation must invalidate pending work and leave a safe activity record.

  [macAccess.ts](../../electron/macAccess.ts) · `M31 M32 A01 A02 F32`

- [ ] **OS07 · Check Calendar and Reminders reads and writes** · P0 · Device Access

  EventKit requests have separate grants. A fixture cannot establish how the OS and a real store handle revocation or duplicate writes.

  With disposable calendars and lists, verify date ranges, all-day and time-zone boundaries, visible lists, read-only and write-only behavior. Try stale, completed and deleted items, retry a creation and revoke mid-request. Only the intended record may change once.

  [Events.swift](../../electron/mac/Events.swift) · `M31 M32 A03-A07`

- [ ] **OS08 · Test limited Photos access and reviewed Mail drafts** · P0 · Device Access

  The Mac path distinguishes photo search from transfer and stages email for manual review. V1 Mac also excludes phone text drafts.

  Use synthetic assets. Check a restricted library, stale selection, independent send permission, revocation and the selected JPEG copy. Verify To, Cc, subject, body and discard in Mail. Resolve unsupported attachment input explicitly. No automatic sends.

  [macRequests.ts](../../electron/macRequests.ts) · `M31 M33 A12 A13 A18`

- [ ] **OS09 · Verify microphone, speaker and playback transitions** · P1 · Voice and audio

  Synthetic tone and voice fixtures cannot reproduce real device changes, acoustic feedback or OS interruptions.

  Test denied and restored mic or speech access, live dictation, shortcut release, lock, cancel, correction words, memo preview and playback speed. Switch Bluetooth and built-in devices during Talk and read-aloud, interrupt, sleep, reconnect, mute and end from the Dock. Keep the right Bot and transcript.

  [voice-preferences.spec.ts](../../tests/voice-preferences.spec.ts) · `M41-M46 M71 D38 A20 A21 A41 A46 R59 R60 Y38-Y46 Y52`

[Back to work counts](#what-to-do-next)

## Live integrations

Use authorized test environments for migration, provider access and external effects. Use sandbox or controlled recipients for messages, calls, bookings and payment handoffs. Record the host version, permissions and outcome, including any lack of support.

[Migration and account boundaries](#migration-and-account-boundaries) · [History, services and sign-in](#history-services-and-sign-in) · [Projects, tools and maintenance](#projects-tools-and-maintenance) · [Delivery, voice and transactions](#delivery-voice-and-transactions) · [OpenClaw hosts](#openclaw-hosts)

### Migration and account boundaries

- [ ] **INT01 · Rehearse migration from a real earlier Mac installation** · P0 · Migration

  The importer previews incomplete histories, missing grants, skipped data and unsupported settings. A clean fixture cannot represent a long-lived profile.

  Use a backed-up test copy. Compare Bot identity, projects, chat history, pins, orders, files, preferences, tasks, Favorites, model choices and missing references. Re-import without duplicates, explain every skipped item and restore the prior state. Keep sign-ins, grants and decisions separate.

  [HQImport.tsx](../../src/components/HQImport.tsx) · `M13 S04 F14 F18`

- [ ] **INT02 · Prove local restore, gateway backup and two-client sync independently** · P0 · Backup and sync

  These paths use separate formats and ownership. Mock sync and disposable gateway results do not establish recovery on another installation.

  Restore an older valid backup to a fresh profile. Reject corrupt or mismatched data without changing the target. Exercise remote backup and verified restore with a second client, concurrent edits, tombstones and opt-out. Compare counts and local-only state after relaunch.

  [gateway-backup.spec.ts](../../tests/gateway-backup.spec.ts) · `M11 M13 S03 S04 F18`

- [ ] **INT03 · Compare real local, remote and read-only capabilities** · P0 · Remote access

  Tasks, Kanban and local memory are restricted in remote windows. Other actions depend on the host version or a plugin. Earlier fixtures blocked twelve local operations.

  Use current and older hosts plus a read-only account. Check first launch, protected login, renewal, SSH forwarding, trust changes, reconnect and logout. Record per-host results for files, Jobs, Tasks, memory, Kanban, Tiles and administration. Distinguish client omissions from host limitations.

  [availability.ts](../../src/shared/availability.ts) · `M01-M06 M09 M10 M12 F10 F16`

- [ ] **INT04 · Exercise account provisioning and Cloud Desktop** · P1 · Cloud

  Portal login, dashboard login and sandboxed Desktop use different sessions. Provisioning and cost estimates depend on a real test account.

  Use a controlled tenant. Check sign-in, wrong-account rejection, create or wake, version selection, disk, relay, environment, usage estimates and lifecycle recovery. Verify an interrupted action is never repeated by guessing. Use a test allocation for any billable operation.

  [cloud-gateways.spec.ts](../../tests/cloud-gateways.spec.ts) · `M07 M08`

### History, services and sign-in

- [ ] **INT05 · Verify recovery on different gateway history formats** · P0 · Chat history

  The fallback second read requires a matching single-page snapshot with at most 90 stored messages. A display-only host can omit a model change, failed step or card receipt.

  Recheck the four known probes on full, display-only, reset, stale and multi-page histories around the 90-message boundary. Preserve each available outcome once. Record unavailable evidence honestly, keep later cursors safe and never recreate an actionable approval from ambiguous history.

  [displayHistory.ts, line 38](../../electron/displayHistory.ts#L38) · `F05 F06 F08 B16 B35 B41 B42 C38 C51`

- [ ] **INT06 · Reproduce network loss and competing decisions across clients** · P0 · Live collaboration

  The recorded runs use fixtures or isolated processes for claims, uploads, room changes and interrupted sends.

  Interrupt a controlled send and upload, complete a reply off-screen, and have another client claim, answer or expire a request while the first is offline. Check a changed session identifier, hosted group pause, local draft and restored scroll position. Require one final result and no cross-client secrets.

  [continuity.spec.ts](../../tests/continuity.spec.ts) · `M06 M10 M11 C27-C30 C37-C40 D24-D27 F10 F11`

- [ ] **INT07 · Validate runtime effects of all 100 Hermes settings** · P1 · Configuration

  The current offline check found 98 keys on a fresh profile and 99 on a seeded one. All 95 generic edits reloaded and seven invalid writes were rejected. Service behavior still needs verification. [Review the 100 setting results](evidence/mac-settings-20261216.csv).

  Reconcile all keys against the current schema. Exercise alternate memory and context engines, toolsets, the Singularity image plugin, model fallback lists and speech-provider setup. Verify effects after restart for chat, images, approvals, redaction, checkpoints, file access, terminal backends, limits, retention and delegation.

  [hq-v2-settings.csv](../../docs/parity-v2/hq-v2-settings.csv) · `S18 S23 S30-S36 S47 F19 F20 K001-K100`

- [ ] **INT08 · Test sign-in, failure recovery and model routing with actual providers** · P1 · Models and billing

  Fixtures cover setup, saved configuration, usage and credentials. Provider discovery, billing accuracy and fallback require controlled accounts.

  Connect and revoke provider access. Test custom endpoints, aliases, keys and rotation, plan windows, cost, model presets, Fast Mode, effort, context overrides, fallback order, helper routes, Mixture of Agents and Tile models. Force a safe provider refusal and confirm the intended fallback and account.

  [model-settings.spec.ts](../../tests/model-settings.spec.ts) · `S16-S27 S29 M64 C33 W40 Y54-Y57 Y62 K001-K004 K039 K054-K059`

- [ ] **INT09 · Exercise authentication and revocation with test credentials** · P0 · Secrets and autofill

  Protected prompts, approved reveals and vault changes are implemented. The installed OS, a password manager and browser origin all affect the result.

  Use disposable logins. Test unlock, one-time codes, locked input, cancellation, environment reveal, website scope, 1Password connection, source changes, revoked access, tab navigation and a changed domain before fill. Inspect logs, copied output and receipts for leaks.

  [ProtectedPrompt.swift](../../electron/mac/ProtectedPrompt.swift) · `M54 M65 S28 S41 S42 R04`

### Projects, tools and maintenance

- [ ] **INT10 · Verify repository review and real session imports** · P1 · Projects and imports

  Branch review, annotations and handoff exist. Changing an HQ label changes local tracking. The earlier audit left real Claude Code and Codex imports open.

  Use a disposable repository with open, failed and merged changes. Follow branch status and checks, annotate lines, prepare a reviewed request and verify Done on merge against the host. Import real-format test sessions into a chosen Bot twice and reconcile history, skipped rows and artifacts.

  [ProjectReview.tsx](../../src/components/ProjectReview.tsx) · `L29 L30 W32 W37 W42 R58`

- [ ] **INT11 · Exercise diagnostics, restart and a gateway upgrade** · P0 · Gateway maintenance

  Doctor, status, update review and receipts exist. This flow changes the gateway and is independent of the Mac application updater.

  Use a disposable supported host and an older one. Inspect diagnostics, backup and security review. Test active work, refusal, cancellation, disconnect, partial failure, restart and reconnect. Show a durable, correctly scoped result and recover the previous state on failure.

  [maintenance.ts](../../electron/maintenance.ts) · `W39 D39 D40`

- [ ] **INT12 · Verify live browser, desktop and terminal handoff** · P1 · Browser and computer

  Viewer and control fixtures cover detaching and account boundaries. Remote transports, real profiles and host permissions vary.

  Test a local and supported remote workspace. Check tabs, private previews, shared page control, profile conflicts, cloud browser, screens, scaling, screenshots and Terminal tabs. Change host during a session. Verify grants, clipboard review, reconnect, persistent shells and clean release of control.

  [display-control.spec.ts](../../tests/display-control.spec.ts) · `M50-M60 L31 S37 S38 K025-K027 R63 R64`

- [ ] **INT13 · Exercise install, upgrade, removal and connector recovery** · P1 · Tools and plugins

  Marketplace and sandboxed pages have local coverage. Live catalogs, OAuth callbacks and tool permissions depend on actual services.

  Use known test extensions and a controlled MCP server. Check trust review, skill protection, Git installation, plugin updates, GBrain, dynamic pages, Star Map, backend selection, secret references, OAuth, individual tool grants, revoked access and connector diagnostics. Verify recovery after reinstall.

  [mcp-policies.spec.ts](../../tests/mcp-policies.spec.ts) · `W41 W45 W46 W48 W50-W53 S47-S49 S52 K040`

- [ ] **INT14 · Verify Nous and Composio grants stay separate** · P1 · Connected accounts

  The account, affected-Bot and permission controls are present. External consent, organization locks and expiry still need a service-backed run.

  Connect multiple test accounts, rename, reconnect and revoke one. Check each Bot’s effective tool access, locked organization policy and removal review. Confirm the other account and the other service retain their own independent permissions.

  [nous-accounts.spec.ts](../../tests/nous-accounts.spec.ts) · `S50 S51 W50`

### Delivery, voice and transactions

- [ ] **INT15 · Verify authorized channel delivery and receipts** · P0 · Messaging

  Pairing, Telegram setup, webhooks, outbound review and alert cards have local coverage. No real recipient delivery is established by those tests.

  Use a controlled inbox. Test pairing and removal, QR or link expiry, webhook routing, skill selection, recipient edits including Cc and Bcc, blocked and duplicate actions, reply threading and cancellation. Match one reviewed submission to its actual receipt. Never send a test to an uninvolved recipient.

  [reviewedDelivery.ts](../../electron/reviewedDelivery.ts) · `M66-M68 M86 M87 W43 W44 R10-R29`

- [ ] **INT16 · Verify scheduled work and suggestions on an actual host** · P1 · Proactivity

  Check-in, Cron and Inbox fixtures do not establish unattended delivery through a live gateway.

  Use a disposable schedule. Exercise quiet hours, pause, run now, errors, notification routing, silent completion, multi-Bot ownership, suggestion Start, dismiss and Undo. Confirm a scheduled run stays out of ordinary chats while its intended delivery remains reachable.

  [checkins.spec.ts](../../tests/checkins.spec.ts) · `M88 S39 S40 W01-W06 A43 R30-R32 R105 Q58-Q62`

- [ ] **INT17 · Exercise transcription, speech and realtime delegation** · P1 · Voice services

  Audio hardware and service authorization fail independently. A working microphone alone cannot validate remote speech results.

  Use a supported test provider for transcription, playback, live Talk and delegation. Test token expiry, dropped streams, reconnect, a refused tool, interruption, summary and replay. Confirm voice selection, no duplicated transcript or spoken reply, and a usable fallback without service access.

  [live-voice.spec.ts](../../tests/live-voice.spec.ts) · `M41-M46 S30 K060-K100 R59 R60`

- [ ] **INT18 · Verify provisioning, call review, supervision and history** · P0 · Phone service

  The prior package check located the samplehost endpoint. It did not establish provisioning or a real supervised call.

  Use a test line and authorized endpoint. Check account and number setup, calling limits, exact recipient review, cancel, failure, connect, supervise, interrupt and hang up. Reconcile one result with history after restart. Use non-billable test paths unless a live charge is specifically approved.

  [phone.spec.ts](../../tests/phone.spec.ts) · `M47-M49 F12 R61 R62`

- [ ] **INT19 · Prove checkout, cancellation and booking safeguards** · P0 · Shopping and travel

  Product, order, flight and hotel controls exist. A rendered confirmation cannot establish a real provider outcome.

  Use test-mode Link or Shop Pay and sandbox inventory. Check exact options, price or fare alerts, totals, changed offers, handoff, refusal, cancellation, interrupted returns and delayed receipts. Demonstrate that a second click or switch never duplicates a charge, order or reservation.

  [order-review.spec.ts](../../tests/order-review.spec.ts) · `S43 W56-W59 R67-R80`

### OpenClaw hosts

- [ ] **INT20 · Validate pairing, chat and management on deployed hosts** · P1 · OpenClaw

  The Mac client passed local token, password and setup-code pairing on OpenClaw 2026.10.2, plus 17 management views and 60 commands. Both Apple simulators passed sign-in, chat and return to a draft.

  Try discovery, pairing, changed trust, reconnect, device removal, chat, `/btw`, quoted context and recovery. Check model choice, web search, voice, approval rules, profiles, nodes, configuration, secrets and logs on a restricted and a full account. Preserve drafts and separate Workspace identity.

  [check-openclaw.ts](../../scripts/check-openclaw.ts) · `M73-M76 F13 F33 R66 N029-N037`

- [ ] **INT21 · Verify extensions, memory and knowledge on a supported host** · P1 · OpenClaw

  Fictional services cover management flows that depend on optional plugins, channel providers or installed engines.

  Test ClawHub and Workshop, plugin consent, MCP, channel pairing, import preview, interruptible backfill, rollback, search citations, Wiki, Dreaming and repairs. Check missing capabilities, stale plans and denied grants without silently changing another agent.

  [claw-memory.spec.ts](../../tests/claw-memory.spec.ts) · `M77 M78 F33`

- [ ] **INT22 · Verify work management and the live workspace** · P1 · OpenClaw

  Workboards and activity have fixture tests. Live workspace used simulated services plus a local screencast.

  Check Questions, Workboard, dashboard widgets, meetings, activity, Ask OpenClaw, files, workers, projects, portals and GitHub review. Exercise browser, desktop and terminal with management on, off and revoked. Verify ownership after reconnect.

  [claw-workspace.spec.ts](../../tests/claw-workspace.spec.ts) · `M79 M80 F33`

[Back to work counts](#what-to-do-next)

## Scope decisions

Record the scope decision before counting any of these as missing Mac functionality. Retain a documented v1 route where the replacement cannot yet cover it.

- [ ] **DEC01 · Settle private push support for the signed Mac identity** · P0 · Private push

  Local Mac notifications exist. The installed push gateway uses the v1 Apple topic. There is no verified v2 private-push registration or delivery.

  If required for replacement, provision the matching app identity and gateway topic. Test consent, delivery while closed, privacy, deduplication, token renewal and logout. Otherwise explicitly document which alerts require HQ to be running before approving replacement.

  [mac-carryover.md](../../docs/parity-v2/mac-carryover.md) · `M36 M35 F32`

- [ ] **DEC02 · Determine how saved v1 actions survive the bundle change** · P1 · Legacy Shortcuts

  V1 includes hidden DispatchOpenBotIntent and DispatchMemoIntent. The ten visible v2 actions do not include those legacy identifiers. The preview has a distinct bundle identity.

  Open representative saved shortcuts with v1 retained. Confirm whether the OS can resolve them to v2. Preserve compatible identifiers where possible, or provide a tested remap to Open Bot Chat and Record Voice Note. Do not duplicate discovery or target a different Bot.

  [MacShortcuts.swift](../../electron/mac/MacShortcuts.swift) · `A61 A62 M28 M13`

- [ ] **DEC03 · Decide whether a new native Mac widget is in scope** · P2 · Widgets

  The inherited widget and Home Screen checks describe the mobile extension. The Mac has Dock commands and Open Quick Actions, with no new desktop WidgetKit target in this review.

  Record a mobile-only disposition or scope a separate signed Mac widget. If included, verify app group isolation, configuration, safe sign-out, refresh, task completion and Tile deep links. Keep mobile-only checks out of the Mac fix count.

  [mac-carryover.csv](../../docs/parity-v2/mac-carryover.csv) · `M29 A64-A68 F32`

- [ ] **DEC04 · Agree which remote and older hosts v2 must replace** · P1 · Gateway coverage

  The primary client enforces some local-only operations. Remote feature support and a separate Workspace login can affect whether v1 is still needed.

  Use the results of INT03 and INT20. For every supported host, record where a native v1 action still has no v2 path. Specify an equivalent supported route, add a scoped implementation ticket or document an accepted limitation. Preserve read-only enforcement.

  [availability.ts](../../src/shared/availability.ts) · `F13 F16 F33 M12`

[Back to work counts](#what-to-do-next)

## Release checks

**Mac beta follow-up · 16 December 2026, 16:28 UTC.** HQ 2 Preview 2.0.13 shipped through the [Mac beta channel](../mac-beta.md) for Apple silicon on macOS 26 or later. It uses source `c800565e483442a35b08ec7026af0316d58f7dae` and native base `96104dafcd1227c34a49a52be01d16fe55af7d4c`. The 236,978,412-byte ZIP has SHA-256 `d2a137acacf5ad96732504613c2cef28282f5ec48f1839decaba784149551ba8`. Apple notarized the build. Gatekeeper accepted the extracted app and Workspace. The downloaded ZIP matched the signed and stapled archive byte for byte. The stable appcast stayed unchanged.

The final source passed 807 unit tests, 451 desktop tests, three design rules, 153 design scenarios and six policy and feed checks. The signed app passed the original sidebar and scheduled-session checks. Four isolated Hermes runs covered the packaged app and gateway. After choosing **Later**, changing focus now preserves **Restart to Update…**. The first package lost that label and was never published.

The five items below track a future v1 replacement. Their acceptance criteria extend beyond the isolated beta checks.

Use the exact signed build intended for replacement. Keep the installer, test profile and corresponding backup together for rollback.

- [ ] **REL01 · Freeze and identify a reproducible Mac candidate** · P0 · Candidate

  The original review used a development build. The beta record covers the signed preview. Freeze a new candidate when the replacement scope is settled.

  After the intended fixes, record the commit plus working-tree manifest, dependency and native source versions, app and companion identities, build numbers, architecture and exact test results. Retain the prior installer and a verified backup before rehearsing replacement.

  [package.mjs](../../scripts/package.mjs) · `M21 F14 F15 F35`

- [ ] **REL02 · Verify signing, notarization and the actual archive** · P0 · Distribution

  The beta passed checks for seven signed components, ten Shortcuts, 78 native menu destinations and Keychain persistence. Clean-Mac installation and system-wide extension discovery remain to be checked.

  Produce a reviewed Apple silicon candidate through the beta process. Check signing, entitlements, notarization ticket, icon, extension discovery, updater channel, packaged menus, vault and Workspace. Extract the exact archive on a clean Mac and record its checksum.

  [mac-beta.md](../../docs/mac-beta.md) · `M21 F14 F15 F32`

- [ ] **REL03 · Rehearse the beta updater with active work** · P0 · Upgrade

  In an isolated 2.0.12 copy, **HQ 2 Preview → Check for Updates…** (two clicks) fetched 2.0.13 from the live feed. After **Later** and quit, the updated app reopened with the same Bot, sidebar order, unsent draft and file. It sent nothing and approved nothing. The automatic follow-up check stayed quiet. The immediate restart button was tested with a stand-in for the relaunch call.

  Install the preceding supported preview in a test account. Exercise automatic and manual checks, Later, interrupted download, rejected package, Restart and Install and relaunch. Check open work, drafts, attachments, background alerts, pending requests and stable v1 coexistence. Repeat the critical smoke tests.

  [betaUpdates.ts](../../electron/betaUpdates.ts) · `M21 F14 F15 F35`

- [ ] **REL04 · Prove recovery from an unsuccessful update** · P0 · Rollback

  The beta rejected interrupted and damaged test downloads. In a separate rehearsal the updater recovered after a simulated outage, installed 2.0.13 and preserved the draft. Restoring the earlier installer with its matching 2.0.12 test backup and upgrading again also preserved the Bot, pins, draft and file. Other data and side effects still need coverage.

  Rehearse a failed update and an intentional rollback on test data. Restore the previous app with its matching backup, verify identity, projects, drafts, settings, files and jobs, then re-upgrade. Confirm no repeated sends, payments, reminders or approvals.

  [mac-beta.md](../../docs/mac-beta.md) · `M21 F14 F18 F35`

- [ ] **REL05 · Make a documented go or hold decision** · P0 · Replacement

  The release decision covers the unlisted Mac beta. Keep the stable client available while the remaining product, migration and live delivery risks are open.

  Review the exact archive, handoffs, supported host matrix, known exceptions, failed or skipped checks, and recovery proof. Inspect diagnostics redaction, What’s New, privacy, license and help links. Record accepted scope and unresolved risks. Keep v1 available until the replacement decision is supported.

  [mac-carryover.md](../../docs/parity-v2/mac-carryover.md) · `M21 F15 F35 S44 S45 M89`

[Back to work counts](#what-to-do-next)

## Verification results

The isolated copy started with a clean dependency install. The review used the source at `5a05562a5e` with the same application files as the tests. The app includes the Mac search correction in `60f3a24` and the queue fix in `4a073e0`. The later commit added the Mac diagnostic and fixed its clean build. The final review adds documentation, evidence and two opt-in tests of the original requests. The application code and standard test suites are unchanged.

| Check | Result and limits |
|---|---|
| `npm run check` | Type checking and production build passed. 806 unit tests and 451 Electron tests passed. All 13 Mac carryover scenarios passed, including the two original requests. |
| `npm run check:design` | 3 design rules and 153 Electron checks passed. The first run had two OpenClaw failures because an appearance keyword outranked the connection. Both passed after the [search correction](../../src/components/Search.tsx#L399). Existing screenshot references were kept. |
| Repository review and beta feed | 6 tests passed across [PR checks](../../.github/check-pr.test.mjs) and the [beta feed](../../website/beta.test.mjs). |
| Mac app bundle | `node scripts/package.mjs --isolated` passed on Apple silicon, including the Share extension, ten App Intents, their shortcut provider and a strict deep signature check. This used ad hoc signing. Installed discovery, distribution signing, notarization and updates remain open. |
| Apple simulators | `npm run test:ios-tiles` passed the dashboard contract, tab checks and native Tiles UI on iPhone 16 in light mode and iPad mini (A17 Pro) in dark mode with reduced motion. Separate question and More tests passed on both, including Settings and search. These used disposable simulators. Xcode also emitted exit-code-zero diagnostics during assembly. The simulator runs ended with zero failures. |
| Offline settings | The [settings test](checks/settings.py) used synthetic profiles with networking disabled and local Hermes at `3158e0779ad`. It found 98 of 100 reviewed keys in a fresh profile and 99 after seeding. All 95 generic edits reloaded. Seven invalid writes left the profile unchanged. The old free-text mode sample was rejected and became a negative test. [Inspect each key](evidence/mac-settings-20261216.csv). |
| Chat replay | The current build reproduced the results in [all 72 cases](current-replay.csv). Direct input matched 72. The shorter gateway history matched 68. Loading matching stored history brought the result to 72. B16 lost a model notice, B35 a failed step, B41 a task receipt and B42 a proposal. A display-only host can still omit these. See INT05. |
| Test gateway on this Mac | OpenClaw 2026.10.2 passed token, password and setup-code pairing, reconnect, 17 management views and 60 commands. A fictional local model tested selection, a document upload, a streamed answer, history and the unread mark. A deployed host remains under INT20–INT22. |
| OpenClaw on mobile | Simulated iPhone and iPad both passed connection, a test chat, Settings search, Workboard and return to an unsent draft against a disposable loopback gateway. The iPhone runner reported delays waiting for an animation and completed with zero failed assertions. |
| Profile registry | The isolated Hermes check retained the pinned state, original session, text and paused job across a handle change. Removal used a disposable named profile. |
| Voice memo release | One full run passed 450 of 451 Electron tests. The remaining case kept a memo open for review on release in an empty chat. Eight consecutive diagnostic runs then preserved both behaviors, sending once from an empty chat and retaining a draft for review. The original test also passed in the subsequent full run. I could not reproduce the failure or establish its cause. Retain the real-device checks under OS09. |
| Navigation | The [native route check](../../scripts/check-workspace-routes.py) validated 78 destinations and rejected invalid links under both Mac URL schemes. The mobile model checks also exercised 32 menu combinations, draft restoration, account separation and job, board and task input. |
| Sidebar and run visibility | In two extra [fixture checks](checks/mac.ts#L570), the collapsed sidebar responded to More, Shift+F10, Escape and a right-click in empty space. The last chat list was protected. Pin order and an unsent draft survived a reload and a full restart. A human chat titled “cron” appeared after two 50-row pages and five more automatic entries, also in All Bots. Scheduled, one-off and background filters worked. Turning background runs on and off restored the ordinary list. Neither check submitted a prompt. These checks passed alongside the 13 observations on both builds. |
| Mac diagnostics | [Thirteen opt-in scenarios](checks/mac.ts) sampled all 28 product items. Running them with the prebuilt app and a clean build gave the same 51 printed observations. These scenarios test the setup and capture behavior. A successful run leaves the product differences open. The test catalog offered 13 commands. None were dispatched. |
| Account boundaries | A first run timed out opening a window. An old assertion also assumed all 12 tools were local. The [revised check](checks/accounts.ts) verified eight local-only tools and four account-scoped remote reads with edits blocked in read-only mode. Three consecutive repeats passed, including upload isolation, alerts, offline restart and reconnection. |
| Further Mac checks | The [helper test](checks/helpers.ts) preserved the newer focus choice and parent draft. The [resize check](checks/resize.ts) took 128 samples across the two appearances and motion settings without overflow. All 25 [decision scenarios](checks/decisions.ts) passed with test data. |
| Hermes desktop | The [isolated test](../../scripts/isolated.ts) exercised a disposable profile, streaming, reloading, file and image transfer, group delivery and an edit while a reply was running. Only the replacement reached history. The first attempts found old test selectors and a real problem with batch metadata hiding Edit. The desktop and [Swift checks](../../tests/ios-models/QueuedPrompt.swift) now keep plain queued text editable and preserve prepared context. |
| Recovery and audio | The same isolated runner recovered the four abbreviated events in Electron, two file references across 114 stored rows, two deliveries and one retained draft. The audio checks covered captions, exact audio bytes, transcription, single delivery after reconnect, playback at 1.5× on a second client and a ten-minute upload. Physical microphone and speaker checks remain under OS09. |
| Audit references | The [original validator](checks/validate.py) checked 1,184 distinct IDs in 13 historical tables, 264 Mac citations, 1,227 native HQ citations and 51 iOS citations. The [subsequent review](checks/current.py) resolved 453 local and 337 Apple paths against the assembled source. These overlap the 1,024 rows indexed for this list. |

The 95 edits exclude a separately tested fallback list, two single-choice fields, dedicated toolset setup and a plugin field preserved outside the editor. Live settings effects remain under INT07. No production messages, paid transactions, release uploads or user profile migrations were performed for this review.

### Repeat the product observations

Run these commands from a clean Mac checkout with the local Hermes source and HQ Tasks test dependencies available. The [runner](checks/replay.py) stages a temporary app and uses fictional profiles. The second command builds from source. Use the final command to compare an existing production build. The two QA examples assert expected results. The other 13 scenarios capture product behavior. Search the output for the G numbers, command names and card or editor labels, then compare the displayed behavior with the acceptance checks above.

```sh
npm ci
python3 -B docs/parity-v2/checks/replay.py --mac
npm run build
python3 -B docs/parity-v2/checks/replay.py --built --mac
```

The [earlier verification instructions](current.md#repeat-the-checks) describe the history, account, device and integration test commands.

## Navigation paths

Count from an open chat unless the row names Welcome. Counts stop at the destination. Credential entry and approval steps stay separate. The search and queue fixes use existing controls. They add no destination.

| Platform | Ordinary path | Pin and search |
|---|---|---|
| Mac | More → work page takes 2 clicks. Settings → configuration takes 2 at 1440 px and up to 3 at 520 px, including the navigation button when needed. | A pin opens in 1 click. Search or ⌘K goes directly to a matching destination. [Placement checks](../../tests/placement-workspace.spec.ts#L43). |
| Mac OpenClaw | More → Gateways → Connect to OpenClaw takes 3 clicks. Welcome → Connect to OpenClaw takes 1. | A pinned Gateways page → Connect takes 2. Enter “OpenClaw” or “open claw” in Search, then Return. The connection ranks above a theme keyword, while an exact destination retains priority. [Gateway checks](../../tests/open-claw.spec.ts#L18) and [Workspace checks](../../tests/settings-search.spec.ts#L88). |
| Mac queued text | With a reply running and Queue selected, choose Queue message, then Edit queued message. That takes 2 clicks. Press Return to save. | Edit requires a supported session and plain text. The script verifies the replacement in history. iPhone and iPad share the message-format check. This test does not establish that their queue controls look or work identically. |
| iPhone | More → work page takes 2 taps. More → Settings → configuration takes 3. Welcome → OpenClaw takes 1. | Supported tab pins open in 1 tap. Use More search for destinations and Settings search for configuration. [Native checks](../../tests/ios/Workspaces.swift#L6). |
| iPad | More → work page takes 2 taps. More → Settings → configuration takes 3. Welcome → OpenClaw takes 1. | Supported sidebar pins open in 1 tap. More and Settings have their own search controls. [Native OpenClaw checks](../../tests/ios/OpenClawGateway.swift#L7). |

## Inventory and review limits

The comparison uses the native v1 reference at `650ae3798` and the public source at `83273eb8`. The simulator build and path validator used the public source pinned by this project at `96104dafcd` with the local overlays. The review combines source inspection, recorded evidence and the specific fresh tests above. The full v1 and v2 apps have yet to be exercised side by side with equivalent accounts. The [earlier Mac checklist](mac-carryover.md) measured broad implementation coverage. This list checks finer behavior inside those workflows.

Of the 258 earlier workflows, 253 apply to this comparison. M81–M85 were Windows-only. The Mac checklist adds 31 interaction details. Its 284 rows include 68 originally partial workflows and 28 originally in a companion window, all covered in source. Another 53 have fixture evidence, 119 were retained as a baseline, 15 concerned device applicability and one covers release. The 62 preference rows include 57 Mac controls, three compatibility readers, one local attachment limit and one iPhone-only setting.

The [evidence index](mac-remaining-index.csv) keeps the original IDs, review basis, related work and notes. It includes a fresh assessment for all 81 action rows, 40 interaction details and 42 historical release findings. A previous “Missing” or “Differs” label belongs to its earlier build. Read the related work and evidence together for current status. An excluded row can still matter on another platform.

| Inventory | Rows | Outside Mac scope | What it covers |
|---|---:|---:|---|
| [Mac workflows](mac-carryover.csv) | 284 | 7 | The original status is retained. A broad row can contain a narrower product gap. |
| [Preferences](mac-preferences.csv) | 62 | 1 | Control, compatibility reader, local setting or mobile-only preference. |
| [Actions](hq-v2-actions.csv) | 81 | 11 | Current review of device actions, Favorites, intents, widgets and notifications. |
| [Details](hq-v2-details.csv) | 40 | 0 | Current review of the composer, commands, recovery, projects and Mac controls. |
| [Release findings](current-release.csv) | 42 | 16 | Current relevance of earlier release findings. Earlier failure titles are historical. |
| [Shortcuts](hq-v2-shortcuts.csv) | 36 | 1 | Legacy key bindings to verify with current menus, focus and window handling. |
| [Routes](hq-v2-routes.csv) | 125 | 28 | Mac entry points, including restricted destinations. Windows routes are excluded. |
| [Hermes settings](hq-v2-settings.csv) | 100 | 0 | Current offline review of 100 settings. Service effects still require live testing. |
| [Chat and cards](hq-v2-chat.csv) | 182 | 0 | Scenario checklist for rendering, recovery, review cards, media and Favorites. |
| [Replay probes](current-replay.csv) | 72 | 0 | Replayed directly, through the gateway and with a matching stored history. |
| **Total** | **1,024** | **64** | **960 source rows link to the work register.** Several can map to one item and one row can map to several items. |

Retain the [earlier verification report](current.md), [workflow comparison](current-workflows.csv), [release findings](current-release.csv) and [beta instructions](../mac-beta.md) as historical and procedural references. Earlier build logs and mobile-only comparison files provide supporting evidence. Counting their rows again would double-count the same cases.

[Back to work counts](#what-to-do-next)
