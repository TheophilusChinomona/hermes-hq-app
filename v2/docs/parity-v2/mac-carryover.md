# HQ v1 to v2 Mac review

16 December 2026 · [Remaining work and verification results](mac-remaining.md) · [Filter the checklist](mac-carryover.csv) · [Review 62 preferences](mac-preferences.csv) · [Earlier comparison](current-workflows.csv) · [Original release findings](current-release.csv)

## Mac implementation status

The working tree covers **96 of 96 original implementation rows** in source. These are 68 partial workflows and 28 companion-window workflows from the initial comparison. The rows overlap. A row can be covered in code while a live account, an Apple entitlement or a supported gateway is still needed to use the feature.

| Review group | Current evidence |
|---|---|
| 96 implementation rows | Read **Current status** and **Implementation and follow-up** in the [checklist](mac-carryover.csv) for the behavior and limits of each workflow. |
| 53 behavior checks | Exercised in fixtures. The notes distinguish simulated, isolated and live dependencies. |
| 119 existing workflows | Retained as the baseline. This is the original source inventory, not a fresh end-to-end certification. |
| 15 Apple and device decisions | Six have Mac implementations. Nine cover mobile navigation, gestures, capture, widgets, device services and private push. |
| One release check | Signed update, restart and rollback are outstanding. |
| 62 preference keys and prefixes | The [preference review](mac-preferences.csv) maps the original keys to their Mac controls, compatibility readers and exceptions. The attachment limit stays on this Mac. The top-edge style belongs to iPhone. |

### What to try first

1. **Right-click the sidebar.** Open a pinned destination, More item, blank area or nested chat menu. Try Shift+F10. Reorder or remove a pin while another chat has an unsent draft. Check that the selected Bot and draft stay put.
2. **Look for scheduled work.** Ordinary chat lists omit cron and internal runs before sorting, pagination and unread counts. Use the Sessions source filters to open a run deliberately. Jobs, run history and Inbox deliveries remain available.
3. **Check project boundaries.** Set a folder for All Bots and another for the current Bot in Typing & shortcuts. Explicit projects take priority. A synced path requires separate local confirmation. An unavailable folder or older gateway must leave the message unsent and recoverable.
4. **Review the rest by area.** Sessions and Projects have filters, row actions, Done and quiet states, repository details, review and handoff. Mac windows, appearance, accessibility, keyboard controls, voice, notifications, sharing, Shortcuts and Device Access have dedicated controls. Gateway-dependent workflows include OpenClaw tools, account management, plugin and MCP setup, messaging and reviewed decisions.

### What still needs real-world verification

- **Signed Mac release.** Exercise the designated beta updater, restart and rollback. The isolated ad hoc package verifies bundle structure, the extension and App Intents metadata. It cannot prove installed Siri discovery, Share menu availability, Apple permission prompts or private push delivery.
- **Live integrations.** Test eligible hardware, microphone and output changes, real notifications, service sign-in, supervised calls and delivery, and payment handoffs with appropriate accounts. The fixture checks did not send real messages or place orders. An HQ pull-request label does not change the remote pull request.
- **Review boundary.** The [remaining-work review](mac-remaining.md) checks the individual behaviors within these broader workflows. The [evidence index](mac-remaining-index.csv) includes a separate assessment of the 81 actions, 40 interaction details and 42 earlier release findings. Use it alongside the original evidence.

## Original comparison and acceptance criteria

The sections below describe the initial gaps. Use the current status columns in the CSV for implementation progress.

## 1. Left sidebar and right-click menus

The original build supported right-click on Bot rows, group chats, ordinary section headings and chat tabs. The following actions now supplement More → Edit pins.

| Target | What to bring over | Checklist |
|---|---|---|
| Pinned destination | Move Up, Move Down, Remove from Sidebar and drag directly on the rail. Disable moves at the ends and protect the last chat list. | L01, L03 |
| More, empty rail or a tool | Add to Sidebar by category, Sidebar Settings, Move to Places and a gateway picker on the collapsed rail when several gateways exist. | L02, L04–05 |
| Blank space in the Bot list | Choose Recent Activity or Manual, Sections or None, show hidden Bots, set Chats Under Bots and show all, pinned only or no Bots. Keep the creation shortcuts. | L06–09 |
| Chat nested under a Bot | Open that chat’s actions without selecting it first. Use the same eligibility rules as Sessions. | L10, L21–23 |

**Acceptance test** — Right-click a different chat while editing a draft. Cancel, then change a pin using the keyboard. The active chat, draft and profile should stay put. Repeat with the sidebar collapsed and verify the saved order after restarting.

Compare v1 `App/Mac/MacSidebar.swift` and `SidebarEditing.swift` with [WorkspaceRail](../../src/components/WorkspaceRail.tsx), [Sidebar](../../src/components/Sidebar.tsx), [BotChats](../../src/components/BotChats.tsx) and [PinEditor](../../src/components/PinEditor.tsx).

## 2. Keep scheduled work out of ordinary chats

- [x] **L11–13** — Match v1’s default visibility rule. Exclude source `cron` regardless of case and IDs beginning with `cron_` even when source is missing. Also exclude `tool`, `oneshot`, `subagent` and `kanban` from ordinary conversations. Apply before ordering, limits and unread counts.
- [x] Check per-Bot Sessions, All Bots, nested chats, tabs, projects, recent results and badges. Include live updates, restored data and subsequent pages. Keep an explicitly opened run reachable.
- [x] **L14** — Provide deliberate access to Scheduled Runs, one-off runs and conversations from other apps. Leave Jobs, run history and Inbox deliveries intact. Hiding a run must never pause a schedule, delete history or mark a message read.

V1 defines the rule in `App/Sessions/SessionGrouping.swift` and the source folders in `HermesKit/Model/ChatSource.swift`. The [shared visibility rule](../../src/shared/sessionVisibility.ts) now covers ordinary lists and derived counts. [Page traversal](../../src/sessionPage.ts) skips hidden pages with a limit and a repeated-cursor guard. Some gateways already filter picker results, so the visible impact depends on what the host returns.

**Acceptance test** — Mix an unread scheduled run, an ID-only cron row, a tool run, a normal chat titled “Cron jobs” and a real unread chat. Only the last two belong in normal lists. The unread count should be one. Check that a hidden first page does not conceal the next page of conversations.

## 3. Sessions and Projects

- [x] **L15–16** — Sort by updated, created, status, tokens, cost or manual order. Group by project, Bot or status, or show a flat recent list. Restore manual group order.
- [x] **L17–20** — Combine status and project filters, clear them together, toggle outside chats, background runs and archives independently, and choose whether project chats appear in Recent. Let users select time, preview, token count, cost and Bot faces.
- [x] **L21–23** — Give All Bots and individual chat rows consistent actions. Include pin, read state, rename, branch, share, export, copy ID, color, reorder, move to project, archive, restore and eligible delete. Several already exist inside a chat.
- [x] **L24–28, W36, S33** — Add project Done and Not Done, quiet-chat cleanup, local pins, project-only visibility, icon, emoji, color, mute, model and reasoning defaults. Restore default folder and stale-chat auto-archive. Preserve favorites, folders and the existing Default Bot choice.
- [x] **L29–30, W37** — Link a repository and publishing target, show the branch detected by Hermes, copy branches, inspect checks and comments, update the HQ label and draft review or merge requests. The gateway has no manual main-branch field. Sending a draft requires review.

The [preference review](mac-preferences.csv) maps the [sync fields](../../src/shared/sync.ts) to their Mac controls. Check both rendering and editing against v1’s `HermesKit/Model/SessionFilterWords.swift` and `App/Sessions/ProjectSettingsPage.swift`. Verify that changing one project leaves another project’s preferences and the current draft intact.

## 4. Original workflows by area

Each ID opens a more specific task or test when filtered in the [CSV](mac-carryover.csv). **Workspace** identifies a workflow that originally required the companion window. Check the current notes for the primary Mac route and its gateway requirements.

| Area | Work to bring over or finish | IDs |
|---|---|---|
| Mac windows | Independent Settings, Tasks and file windows. Restore inspector state and direct access to Steps, Files and Helpers. Check detached Watch Screen and Watch Browser separately from regular browser tabs. | M16–17, L31 |
| Setup and migration | Host installation and repair, SSH trust and forwarding, Cloud provisioning, wake, hosted Desktop and administration. Explain which v1 data was skipped during import. Keep credentials separate. | M01, M03, M07–08, M13 |
| Tasks and Kanban | Schedule reminders that work while HQ is quit. Update board dependencies, activity and logs from live gateway events. | M90, W10 |
| Gateway tools | Spawn Tree across all chats, maintenance and update receipts, usage history and comparisons, Star Map and external coding session import. | W38–42 |
| Browser and passwords | SSH localhost previews, profile and network conflict checks, Browser Use Cloud, website credential editing, source selection and 1Password vaults. | M53, S37–38, S41–42 |
| Voice and calls | Partial dictation, recognition choices, full-duplex voice, delegation, audio diagnostics, phone setup, call review, supervision, history and transcripts. | M41, M45–49 |
| Appearance and startup | App-wide looks, contrast, scale, density, corners, chat backgrounds, bubble styling, composer and toolbar controls, launch choices, project prompts, tips, completion sounds and dictation shortcuts. | S05–06, S10, S12, M71 |
| Models and accounts | Saved helper routing presets, custom endpoints and discovery, account rotation and revocation, authorized key reveal, billing and allowance details. | S24, S26–29 |
| Skills and plugins | Combined Marketplace, skill protections, plugin pages, GBrain and guided toolset configuration. | W45–46, W52–53, S47 |
| Connected apps | Connector diagnostics, command-based MCP servers, advanced authentication, individual tool permissions, named Nous connections and Composio project and Bot grants. | W50, S48–51 |
| Messaging | Provider-specific channel setup and test delivery, Telegram link or QR pairing, webhook routing and skill assignment. | M86, W43–44 |
| Shopping and travel | Expanded product, flight and hotel details, fare and rate terms, Stripe Link and Shop Pay account setup. | W56, W58–59, S43 |
| Help and support | Community links, reviewable support reports, release notes, privacy and full licenses. | M89, S44–45 |
| OpenClaw | Finish discovery, certificate-pinned setup, side chats and advanced settings. Bring agent and gateway administration, integrations, memory, work pages, files, systems and live workspace into the primary client. | M73–80 |

**Already in v2** — Keep direct OpenClaw sign-in, encrypted device identity, chat and history, model selection and live command decisions. Also preserve Mac workspace tabs, Sessions in the inspector, Bot faces, chat search, voice memos and the Dock menu. The [older assessment](current.md) predates several of these changes. See [OpenClaw chat](../../electron/openClawChat.ts), [sign-in](../../src/components/OpenClawSignIn.tsx) and the [companion destination list](../../native/places.json).

## 5. Verification at the review checkpoint

The full `npm run check` passed 789 unit tests and 436 Electron tests before the last preference changes. The first `npm run check:design` passed its CSS checks and 151 of 153 Electron cases. Two placement assertions still expected the previous This Mac section. They were updated for Device Access, and both passed on rerun. Only the reviewed navigation reference changed.

On the checkpoint build, **805 unit tests and 47 focused Electron tests passed**. The focused set covered the sidebar and run filters, project folders and recovery, search and placement, pin order, themes, visual references, model controls, sync, voice and dashboard views. A full combined rerun after the final preference work is still due.

The isolated `npm run test:ios-tiles` run passed shared dashboard and tab-order checks, iPhone 16 in light mode, and iPad mini in dark mode with reduced motion. It used disposable simulators and a separate build folder.

The arm64 package passed strict ad hoc signature checks, app and Share extension manifest validation, and discovery of all ten App Intents in the packaged metadata. An earlier disposable OpenClaw run exercised 17 management views and 60 gateway commands. Nothing was installed over the current app or published.

## Scope and evidence

The later preference review also used the public v1 snapshot at `83273eb8`. The original comparison was a source review of native HQ v1 at `650ae3798` and the HQ Bot v2 working tree based on `03259cc`, including local changes. It combines a focused comparison of sidebar, session, project and Mac controls with the prior 258-workflow inventory. The full apps were not exercised side by side. References inherited from the earlier audit can point to older line numbers. In the CSV, v1 paths and paths prefixed `HQ/` refer to the native repository.

The checklist carries forward 253 workflows after excluding five Windows-only rows. It adds 31 interaction-level rows, which overlap broader workflows. **Do not sum these as unique missing features.**

| Disposition | Rows | How to use it |
|---|---:|---|
| Partial | 68 | Implement the missing part or direct interaction. Includes 30 detailed rows. |
| Workspace | 28 | Bring the companion workflow into the primary Mac client. |
| Check | 53 | Verify behavior before calling it missing. Includes one detailed viewer check. |
| Baseline | 119 | Previously found in source. Retain as regression coverage. |
| Scope | 15 | Apple device or extension behavior requiring a Mac applicability decision. |
| Release | 1 | Verify the signed distribution and recovery path. |
