# Bringing HQ forward into HQ Bot

**Replacement audit · 13 December 2026 · HQ Bot 0.4.2**

[Read the 0.5 handoff](hq-0.5.md) · [Check the follow-up for every ID](hq-delivery.csv). The audit below records the original 0.4.2 findings.

**Keep the native clients available.** The highest risk is opening the wrong account, losing a conversation or failing to deliver a decision while the app is closed. The first release rehearsal should start with an existing HQ account and end with a successful return to the previous client.

[Filter the workflow inventory](hq-parity.csv) · [Map old navigation IDs](hq-routes.csv) · [Check Hermes configuration keys](hq-settings.csv) · [Read the evidence and limits](#evidence-and-limits)

## What the next release needs

1. **Protect access and saved work first.** Restore remote gateways, protected sign-in, SSH and Cloud connections. Scope every cache, draft, job, alert, browser and tool request by account as well as bot and session. Migrate pins, muted and hidden items, read markers, saved prompts, presets, custom appearances, older group conversations, uploads and pending sends. Start with [M02](#m02), [M13](#m13), [C27](#c27), [C38](#c38) and [S03](#s03).
2. **Finish daily conversation management.** Keep bubbles, the model in the header, live tool steps next to typing, the right-side session list and the three header controls. Restore global history and archive, recoverable deletion, editing and regeneration of the selected turn, rewind, side threads, draft recovery, approval expiry, question drafts and rich action cards. See [C06](#c06), [C07](#c07), [C11](#c11), [C39](#c39), [M66](#m66) and [S08](#s08).
3. **Complete work from creation through delivery.** Tasks need time and repeat rules, reminders, ideas, bot handoff, linked conversations and deliverables. Preserve shared Goals. Finish Jobs editing, run history, Kanban dispatch and evidence, project repositories and pull requests. Tiles need generation, interaction, schedules, failed-run recovery, versions and rollback. Keep Quick Actions pages, live cards and routines as a separate surface. See [W15](#w15), [M90](#m90), [W22](#w22), [W04](#w04), [W08](#w08), [W27](#w27) and [M23](#m23).
4. **Make the tools behind the controls work.** Files currently centers on conversation attachments. Add the host filesystem, Changes and the full Artifacts library. Preserve the distinction between an embedded browser, shared-page actions, Watch Browser takeover and the computer screen. A remote terminal also needs its own permission and lifecycle. See [W31](#w31), [M52](#m52), [M55](#m55), [M57](#m57) and [M59](#m59).
5. **Stay reachable away from chat.** Test background notifications, authenticated approvals, check-in cards, voice messages, hands-free and realtime voice, calls, computer activity and return to the right conversation. Keep mobile extensions, widgets, accessibility and device permissions working on the platforms that provide them. See [M36](#m36), [M38](#m38), [M42](#m42), [M45](#m45), [M48](#m48) and [M31](#m31).
6. **Carry over account administration and integrations.** Include model favorites, fallback chains, helper and Tile models, providers, credentials, billing, skills, toolsets, MCP permissions, plugin installation and pages, channels, webhooks, import, backups, usage, updates and diagnostics. Preserve account-gated services and decide explicitly how existing OpenClaw users will be supported. See [S17](#s17), [S22](#s22), [S49](#s49), [W52](#w52), [W39](#w39) and [M73](#m73).

## How to use this inventory

Each row describes a user workflow, its closest implementation and a proposed acceptance check. A row may contain several related controls. Counts measure workflow groups, with no weighting for effort, frequency or risk. An incomplete row can contain an important working feature. The counts cannot be converted into a percentage of the app that is finished.

- **Missing** means no equivalent was located in the reviewed client. Check the linked comparison surface before adding another one.
- **Partial** means there is a working piece or a handoff with a named gap.
- **Verify** means source inspection cannot establish the result. Run the check before deciding to build.
- **Present** means both implementations contain the described slice. Keep it in regression coverage. No runtime pass is implied.

**Core** is my proposed Mac replacement checklist. **Extended** covers specialist and account-dependent workflows. Any of these becomes a release requirement for a user who relies on it. **Platform** is native phone, tablet or Windows continuity. Keep the corresponding client supported until there is an equivalent. None of these priorities authorizes retiring a feature.

| Proposed scope | Missing | Partial | Verify | Present | Total |
|---|---:|---:|---:|---:|---:|
| Core | 48 | 98 | 6 | 18 | 170 |
| Extended | 49 | 26 | 0 | 0 | 75 |
| Platform | 13 | 0 | 0 | 0 | 13 |
| **All** | 110 | 124 | 6 | 18 | 258 |

| Workflow group | Missing | Partial | Verify | Present | Total |
|---|---:|---:|---:|---:|---:|
| [Access and continuity](#access-and-continuity) | 18 | 13 | 1 | 0 | 32 |
| [Bots and conversations](#bots-and-conversations) | 20 | 44 | 0 | 8 | 72 |
| [Work and files](#work-and-files) | 15 | 25 | 0 | 3 | 43 |
| [Live tools](#live-tools) | 12 | 6 | 0 | 2 | 20 |
| [Settings and extensions](#settings-and-extensions) | 24 | 36 | 5 | 5 | 70 |
| [Other clients and accounts](#other-clients-and-accounts) | 21 | 0 | 0 | 0 | 21 |
| **All** | 110 | 124 | 6 | 18 | 258 |

## Navigation and settings handoff

Use [the route map](hq-routes.csv) when importing pins or deciding where to expose a missing feature. Its 125 entries include overlapping registry IDs, aliases, conditional sections, one non-page community card and a dynamic plugin template. A registered ID alone says nothing about availability for a particular gateway.

- Preserve a single action for a pinned place, two through More for work and three through Settings for configuration. Keep details in their parent. Support direct search and return to the same bot and draft. These are target navigation costs. No route was moved in this audit.
- Keep Chat, Jobs, Kanban, Tasks, Files, Tiles and Projects reachable through the existing rail and search. Restore destination IDs before showing the saved layout. Apple’s stored `pinned` means Tiles. The retired Apple `favorites` redirects to `quick-actions`. Windows labels that same action page Favorites. Its dashboard entry is `tiles`. The Apple `workspace` slot can resolve to Kanban or Artifacts.
- Account type, installed plugins, permissions and gateway version affect available pages. Preserve unknown pins and show an explanation where appropriate. Test that an old ID never opens the same-named bot on another gateway.
- Keep app preferences, gateway-synced libraries, per-bot Hermes configuration and device permissions distinct. For example, the chat appearance preference is independent of the model’s behavior and the phone’s camera grant.

### Configuration probe

[The field list](hq-settings.csv) covers **100 distinct keys** named by the eight built-in HQ configuration sections. The service tier key occurs on two pages. The list excludes app preferences and custom screens that manage entire records, such as provider accounts, Mixture of Agents presets and billing. Those have workflow entries below.

I ran the HQ Bot configuration reader twice with the installed Hermes source at `0d1146454c1`, isolated temporary homes, external connections blocked in the probe and no real credentials. The second fixture added only a local speech-to-text provider and a synthetic Singularity image value. I used HQ Bot’s own category lookup for field placement.

- The empty profile returned 965 schema entries overall. Of the 100 explicitly named HQ keys, **96** were available for generic editing and **two** were marked special. Use the dedicated controls for `fallback_providers` and `toolsets`.
- **One** additional key, `stt.provider`, appeared as a selector after the provider was set. Verify how a fresh user selects a provider and returns to autodetection.
- **One** key, `terminal.singularity_image`, remained absent in both fixtures. Confirm backend support on the deployment before treating this as a client omission.
- The probe examined field names, types and edit flags only. It did not write through the editor, exercise every provider or prove effective runtime behavior. Server versions and managed profiles can legitimately differ.

## Release rehearsal

Use disposable accounts and fictional data. Run each workflow below for the supported platform and entitlement, keeping evidence of passed, failed or inapplicable checks. Record the build and gateway version alongside each result.

1. **Inventory before switching.** Prepare two gateways with colliding profile names, a local and a remote account, a read-only member and an older plugin version. Record counts and stable identifiers for bots, sessions, side threads, groups, projects, tasks, jobs, boards, files, tiles and library items. Include a draft, a pending upload, an unseen reply and an expired request.
2. **Migrate twice.** Compare identifiers, scope, order, timestamps and counts. Restore native-only local data using supported transfer paths. Require reauthentication when protected credentials cannot transfer. Never copy secrets to a report or plaintext export. Verify the second import creates no duplicates.
3. **Interrupt normal work.** Disconnect during a streamed turn, background a request, reopen offline and answer from another device. Switch gateways with an unsaved edit and a running tool. Check replay, pending decisions, draft restoration and exactly one final result. Confirm a read-only user cannot trigger writes.
4. **Exercise the whole workflow.** Follow a scheduled job into its run, delivery, file, tile and linked discussion. Start from a task suggestion and finish with a reviewed deliverable. Open the same state on another client. Check that an unavailable plugin leaves its saved data intact.
5. **Test platform behavior.** Cover Mac keyboard and independent windows, narrow layouts, both appearances, reduced motion, high contrast, screen reader and large text. Test iPhone edge gestures, iPad split view, notifications and widgets on device. Test Windows activation, toasts and update recovery separately.
6. **Prove rollback.** Reopen the previous client after new-client edits. Confirm access, unchanged history, pending work, pins, scheduled automations and permissions. Keep the prior build available until every applicable missing or partial workflow is restored or has an explicitly agreed continuation path.

## Evidence and limits

The implementation baseline is local native HQ `main` at `6f381b1376ddd0a65ffe9dd1d1863c5460d29f2f` including Apple and Windows source. HQ Bot is the working tree of 0.4.2, including uncommitted files. Source references below use paths relative to those roots and one-based line numbers. Read the native file at the pinned revision using `git show 6f381b137:<path>` from its repository. HQ Bot references point to the audited working files.

I used [HQ’s product overview](https://gethqapp.com/) for platform coverage and watched browsing, [HQ support](https://gethqapp.com/support) for setup and approval behavior, and the [App Store version history](https://apps.apple.com/us/app/hq-a-hermes-agent-client/id6816242629) for released workflows including calls and task features. Local source may be ahead of distribution. Some features need an add-on, a service account, an eligible build or a specific device.

**One follow-up outside the baseline.** The native working copy contains ongoing task attention changes in `HermesKit/Pages/Tasks/TaskAttention.swift` and `TasksStore+Attention.swift`. Before freezing the next version, reconcile the distinction between a bot waiting for input and a new unread task update across lists, goals and widgets. I excluded uncommitted native work from the counts.

This is a source audit and a limited settings probe. I did not use live accounts, send messages, place calls, run a migration, test device behavior or compare every installed third-party plugin. A plugin can supply arbitrary pages at runtime. Audit the actual deployed list before retirement. The [CSV](hq-parity.csv) contains all source anchors, including the closest comparison surface when no implementation was found. The checks describe work still to run.

**HQ Bot audit fingerprint** `069475cf7221412f9b33d2509059d0e44436ad7c80b6a83a1eaa6b6584f6a5ef`

SHA-256 over sorted relative paths and bytes in `src`, `electron`, `scripts`, `tests` and `package.json` for TS, TSX, CSS, Python, MJS and JSON files. Each path and file content ends with a zero byte.

## Access and continuity

[Gateways and continuity](#gateways-and-continuity) · [Navigation and windows](#navigation-and-windows) · [Quick Actions](#quick-actions) · [Notifications and presence](#notifications-and-presence)

### Gateways and continuity

<a id="m01"></a>

**M01 · First-run setup by host** · Partial · Core · Shared

- **HQ** Guided first run, hand setup to Hermes, connect an existing gateway or follow the Mac, Linux, Windows and manual paths. Show compatibility and next steps.
- **HQ Bot** Local discovery, start, retry and setup tools assume access to a local Hermes install. No equivalent remote setup journey.
- **Check** Start on a clean Mac without Hermes and reach a first chat on an existing remote host. Repeat with an outdated gateway.
- **Evidence** HQ `App/Onboarding/OnboardingFlow.swift:243` · HQ Bot `electron/connection.ts:81`

<a id="m02"></a>

**M02 · Gateway accounts and protected sign-in** · Missing · Core · Shared

- **HQ** Choose an endpoint, validate it, probe support, sign in with Nous or credentials, handle an access proxy and recover expired sessions.
- **HQ Bot** Local CLI attachment tickets serve local profiles. Model-provider sign-in is a different workflow.
- **Check** Reconnect a saved remote account after expiry. Exercise a refusal and a proxy challenge without losing the draft.
- **Evidence** HQ `App/SignIn/SignInServiceDriver.swift:19` · HQ Bot `electron/connection.ts:107`

<a id="m03"></a>

**M03 · SSH connection and local forwarding** · Missing · Core · Shared

- **HQ** SSH setup, host-key review, client keys, tunnels and access to services on the remote computer where allowed.
- **HQ Bot** No SSH account entry or tunneled preview transport found.
- **Check** Pair a test host, reconnect after sleep and check the behavior when its identity changes.
- **Evidence** HQ `App/SignIn/SignInServiceDriver.swift:67` · HQ Bot `electron/connection.ts:81`

<a id="m04"></a>

**M04 · Manage saved gateways** · Missing · Core · Shared

- **HQ** Add, select, rename, reauthenticate, sign out or forget one saved endpoint. Keep account secrets in system storage.
- **HQ Bot** The Bot list is a local profile roster. It lacks a saved gateway identity and account lifecycle.
- **Check** Save two endpoints, rename one and remove it without affecting the other.
- **Evidence** HQ `HermesKit/Net/AccountStore.swift:73` · HQ Bot `electron/profiles.ts:71`

<a id="m05"></a>

**M05 · All Gateways and background connections** · Missing · Core · Shared

- **HQ** A unified roster merges multiple accounts, tracks live unread and connection state, and switches to the correct account from a result.
- **HQ Bot** There is one primary local Hermes environment. Bots with the same profile ID on different servers lack a distinct namespace.
- **Check** Use two gateways with a default Bot each. Open the second Bot from a notification and check drafts, attachments, pins and unread counts stay separate.
- **Evidence** HQ `App/Gateways/AppModel+AllGateways.swift:14` · HQ Bot `src/shared/identity.ts:95`

<a id="m06"></a>

**M06 · Safe gateway changes** · Missing · Core · Shared

- **HQ** Guard active voice or recording when switching, return screen control and retain a recording in review with its owner.
- **HQ Bot** Some workspace and recording guards exist, without an account-switch boundary.
- **Check** Cancel switching during a recording, then accept. Confirm the old session releases its devices and does not deliver into the new chat.
- **Evidence** HQ `App/Gateways/GatewaySwitchGuard.swift:9` · HQ Bot `src/store.ts:210`

<a id="m07"></a>

**M07 · Hermes Cloud onboarding** · Missing · Core · Service

- **HQ** Sign into the Cloud account, list or create an agent, choose an available offering, track provisioning, and attach an existing agent.
- **HQ Bot** No Cloud agent picker, billing-aware provisioning or saved Cloud connection found.
- **Check** Using a disposable or simulated account, exercise an existing, sleeping and newly provisioned agent plus a failed start.
- **Evidence** HQ `App/Gateways/CloudGatewayFlow.swift:498` · HQ Bot `electron/connection.ts:107`

<a id="m08"></a>

**M08 · Cloud management and Desktop** · Missing · Extended · Service

- **HQ** Inspect agent status and spend, control start, stop, restart, updates, naming, compute, disk, team access, variables and deletion. Open the hosted Desktop where available.
- **HQ Bot** Local profile and environment controls cover a different host lifecycle.
- **Check** Use a test tenant to inspect costs, preview a change, cancel destructive actions and open the correct hosted workspace.
- **Evidence** HQ `App/Gateways/CloudAgentControls.swift:106` · HQ Bot `src/components/Settings.tsx:428`

<a id="m09"></a>

**M09 · Offline launch and last-known data** · Partial · Core · Shared

- **HQ** Restore the last chat and cached roster, warm recent pages, retain a bounded transcript cache and refresh after reconnect.
- **HQ Bot** The app persists some preferences and text drafts, and has offline settings and retries. No equivalent account-scoped transcript cache was found.
- **Check** Quit, cut the connection and relaunch. Read a recently opened chat and its draft, reconnect, and verify no duplicate messages.
- **Evidence** HQ `App/Offline/LaunchCoordinator.swift:132` · HQ Bot `src/store.ts:374`

<a id="m10"></a>

**M10 · Recovery and workload gating** · Partial · Core · Shared

- **HQ** Connection banners, retry and switch-gateway options, sign-in recovery, power-aware polling and outage backoff.
- **HQ Bot** Reconnect and event replay exist. Multi-gateway, expiry, device lifecycle and sleeping Cloud cases need separate handling.
- **Check** Disconnect during streaming, resume after sleep, expire credentials and verify a single final answer and actionable recovery.
- **Evidence** HQ `App/Offline/OfflineView.swift:93` · HQ Bot `src/store.ts:1069`

<a id="m11"></a>

**M11 · Cross-client reconciliation** · Partial · Core · Shared

- **HQ** Reconcile bot and session metadata, artifact pins and hides, favorites and related read state. Rebase concurrent changes.
- **HQ Bot** Hermes stores shared data, but local app preferences, bookmarks and navigation choices live in HQ Bot storage. No equivalent native sync merge layer found.
- **Check** Change pins, read state and hidden artifacts on two clients, edit offline, then reconnect and compare both clients.
- **Evidence** HQ `App/Sync/SyncHub.swift:36` · HQ Bot `src/store.ts:190`

<a id="m12"></a>

**M12 · Read-only and feature availability** · Partial · Core · Shared

- **HQ** Availability depends on account, capabilities and reachability. Read-only gateways restrict writes and unsupported routes disappear or explain recovery.
- **HQ Bot** Some Hermes operations are guarded and local pages can run offline. Coverage of a remote read-only account is unproven.
- **Check** Test a full gateway, a restricted account and an older gateway. Check search, pins, deep links and direct actions agree.
- **Evidence** HQ `App/Pages/More/Kit/MorePages.swift:26` · HQ Bot `src/shared/agent.ts:313`

<a id="m13"></a>

**M13 · Migration of local state and identities** · Verify · Core · Shared

- **HQ** Native stores split account state, conversation caches, pins, preferences and protected credentials across several stores.
- **HQ Bot** Shared server data may remain usable. No validated importer or upgrade rehearsal from the native app to the Electron profile was found.
- **Check** Use a copy of synthetic legacy data. Record counts and IDs, migrate twice, compare drafts and private data per account, then prove rollback and old-client access.
- **Evidence** HQ `HermesKit/Net/AccountStore.swift:67` · HQ Bot `README.md:105`

### Navigation and windows

<a id="m14"></a>

**M14 · Pin, reorder and restore destinations** · Partial · Core · Shared

- **HQ** Apple clients persist chosen main tabs and More destinations. Mac allows a longer list, phone keeps four plus More and a chat entry.
- **HQ Bot** Rail pins and keyboard navigation exist for ten work areas. Bring forward legacy identifiers, visibility, order and access to unpinned entries.
- **Check** Restore a reordered layout including Sessions, Jobs and a conditional page. Disable and re-enable its service without losing a pin.
- **Evidence** HQ `HermesKit/Settings/TabOrder.swift:12` · HQ Bot `src/workspace.ts:15`

<a id="m15"></a>

**M15 · Open Quickly and direct search** · Partial · Core · Shared

- **HQ** Find chats, bots, places, actions and settings. Results route to their owning window, tab or detail.
- **HQ Bot** Search includes chat and workspace destinations. Extend the index and deep links to missing actions, settings, plugin pages and gateway scopes.
- **Check** Search for an unpinned destination, a nested option and a chat with duplicate names. Open each and return to the previous draft.
- **Evidence** HQ `App/Mac/MacOpenQuickly.swift:14` · HQ Bot `src/components/Search.tsx:58`

<a id="m16"></a>

**M16 · Inspector tabs and workspace restoration** · Partial · Core · Mac

- **HQ** Info, Steps, Files, Helpers, Chats, Terminal and Review sit beside chat. Dynamic panes can hold browsers, threads or other pages with restoration.
- **HQ Bot** The right sidebar, related sessions and Browser work. Complete the missing tools, multiple open panes and saved layout per context.
- **Check** Keep two tool panes and a chat visible, change bots, restart, then restore the right session and tab without showing stale data.
- **Evidence** HQ `App/Mac/MacInspector.swift:12` · HQ Bot `src/components/Inspector.tsx:577`

<a id="m17"></a>

**M17 · Independent Mac windows** · Missing · Core · Mac

- **HQ** Open settings, tasks, a file or another tool independently. Restore or focus an existing viewer and handle account changes.
- **HQ Bot** HQ Bot uses a main window with sheets and panels. Detached work and per-window routing need equivalents.
- **Check** Compare two files while chatting, edit a task, bring its window forward and switch accounts with no stale viewer.
- **Evidence** HQ `App/Mac/MacSettingsWindow.swift:68` · HQ Bot `electron/main.ts:298`

<a id="m18"></a>

**M18 · Menus, typing and keyboard discovery** · Partial · Core · Mac

- **HQ** Context-sensitive commands for chat and tools, shortcut sheet, Command number hints and routing the first typed character into chat when appropriate.
- **HQ Bot** Basic menus and accelerators exist. Reconcile command mappings including New Chat, contextual key routing and discoverability.
- **Check** Use only the keyboard to select a bot, start typing, change panes, invoke a shortcut and return. Never steal typing from search or a dialog.
- **Evidence** HQ `App/Root/ChatMenuBar.swift:46` · HQ Bot `electron/main.ts:250`

<a id="m19"></a>

**M19 · Dock and external entry points** · Missing · Extended · Mac

- **HQ** New chat, Quick Actions and recent shortcuts can bring HQ forward. Dock controls can mute and end an active Talk.
- **HQ Bot** No equivalent dynamic Dock actions found in the Electron menu.
- **Check** Close the window, start a chat from the Dock, then control a live Talk without switching windows.
- **Evidence** HQ `App/Mac/MacDockMenu.swift:48` · HQ Bot `electron/main.ts:238`

<a id="m20"></a>

**M20 · Mac desktop conventions** · Partial · Core · Mac

- **HQ** Sidebar usage indicators, system appearance and window behavior, including double-clicking empty title-bar space according to system settings.
- **HQ Bot** The custom draggable shell, resizers, compact rail and themes cover part of this. Verify window controls and reintroduce usage at a glance.
- **Check** Try both appearances, native zoom/minimize preferences, a collapsed bot list and a narrow resizable window with usage visible.
- **Evidence** HQ `App/Mac/MacTitleBarClick.swift:20` · HQ Bot `src/main.tsx:132`

<a id="m21"></a>

**M21 · Distribute, update and recover the Mac client** · Missing · Core · Mac

- **HQ** App build and distribution channel determine update availability. Check, download, defer, install, restart, recover failures and show changes.
- **HQ Bot** Documented packaging builds a locally signed Mac app. Establish distribution signing, a supported upgrade path and version notes separately from updating Hermes.
- **Check** Upgrade a signed previous build with an active draft and saved sessions. Test deferral, a failed update and reopening the prior version safely.
- **Evidence** HQ `App/Mac/MacAppUpdate.swift:21` · HQ Bot `README.md:128`

<a id="m22"></a>

**M22 · Phone tabs and iPad split view** · Missing · Platform · iOS

- **HQ** Touch tab customization, reselect to scroll up, badges, swipe-back transitions and adaptive sidebars on larger devices.
- **HQ Bot** Responsive Electron layouts and a session drawer can inform the interaction. The macOS package does not deliver the native handset or tablet shell.
- **Check** On a phone reselect a tab, swipe back and inspect the badge state. Rotate an iPad in split view and keep the selected chat and draft.
- **Evidence** HQ `App/Root/MainTabController.swift:109` · HQ Bot `src/components/SessionDrawer.tsx:1`

### Quick Actions

<a id="m23"></a>

**M23 · Personal Quick Actions pages** · Missing · Core · Shared

- **HQ** Maintain multiple personalized pages, named sections, a gallery, presets and a rearrangeable grid with stored sizes and unavailable targets retained.
- **HQ Bot** Dashboard Tiles and workspace pins are separate concepts. No equivalent action page model or migration found.
- **Check** Restore a saved page with legacy Favorites, reorder and resize cards, hide a section and recover unavailable targets.
- **Evidence** HQ `HermesKit/Intents/QuickTiles.swift:10` · HQ Bot `src/workspace.ts:15`

<a id="m24"></a>

**M24 · One-tap actions and routines** · Missing · Core · Shared

- **HQ** New or specific chat, memo, Talk, saved send, task, job, page, search, prompt, slash command, folder, dashboard page, link and multi-step routine actions.
- **HQ Bot** Underlying individual tools exist. Add the saved bindings, bot and gateway targeting, execution feedback and routine controls.
- **Check** Launch a saved prompt and a two-step routine from a cold start. Stop on an unavailable or ambiguous target and report each result.
- **Evidence** HQ `HermesKit/Intents/QuickTiles.swift:12` · HQ Bot `src/components/Prompts.tsx:1`

<a id="m25"></a>

**M25 · Interactive live cards** · Missing · Core · Shared

- **HQ** Show a dashboard tile, tasks, goals, attention queue, bots, groups, individual chats, jobs, boards, gateway health, usage, approvals, active runs, browser or screen previews and proactivity.
- **HQ Bot** No live Quick Actions catalog found. Several underlying sources have individual pages.
- **Check** Check off a task, answer a pending request and run a job from live cards. Confirm state updates on the parent pages and across clients.
- **Evidence** HQ `HermesKit/Intents/QuickTiles.swift:22` · HQ Bot `src/components/Tiles.tsx:1`

<a id="m26"></a>

**M26 · Quick Ask and inline replies** · Missing · Extended · Shared

- **HQ** Open a lightweight typed or dictated question and stream an answer within a card, with the chosen bot and presets.
- **HQ Bot** Chat and voice require their own surfaces. No inline Quick Actions context found.
- **Check** Ask from a card, keep the page position and open the matching bot conversation from the result.
- **Evidence** HQ `HermesKit/Intents/QuickTiles.swift:49` · HQ Bot `src/components/Composer.tsx:1`

### Notifications and presence

<a id="m35"></a>

**M35 · Notification controls by event** · Partial · Core · Shared

- **HQ** Individual settings for approvals, input requests, replies, failures, finished background work, credit changes and plugins, with preview and banner controls.
- **HQ Bot** Desktop enable, per-bot mute and body visibility exist. Add category controls and delivery tests across backgrounds and accounts.
- **Check** Disable only reply previews and a single event type. Test a failed turn, background work and an approval on two bots.
- **Evidence** HQ `HermesKit/Push/NotificationPrefs.swift:22` · HQ Bot `src/components/Settings.tsx:226`

<a id="m36"></a>

**M36 · Push setup and private delivery** · Missing · Core · Service

- **HQ** Enroll and remove devices, check plugin compatibility, guide setup and updates, associate identities, send test notifications and open protected payloads on supported builds.
- **HQ Bot** Electron creates local notifications while running. No push enrollment or decryption service found.
- **Check** Register two devices against a test gateway, receive an alert while the app is suspended, revoke one and verify no readable delivery to it.
- **Evidence** HQ `App/Notifications/PushRegistrar.swift:137` · HQ Bot `electron/main.ts:146`

<a id="m37"></a>

**M37 · Route, deduplicate and clear alerts** · Partial · Core · Shared

- **HQ** Route to the right account, bot, session or task from cold launch. Track which chat is visible and show appropriate in-app peeks, badges and background alerts.
- **HQ Bot** Click routes to a profile and session. A focused window suppresses OS delivery broadly. Check other-chat visibility, task routing, replay and multi-device read state.
- **Check** While reading A receive a reply for B, replay it, launch from a task notification and verify one destination and correct unread counts.
- **Evidence** HQ `App/Notifications/NotificationHub.swift:52` · HQ Bot `electron/main.ts:146`

<a id="m38"></a>

**M38 · Act on an approval from a notification** · Missing · Core · Shared

- **HQ** Approve once with authentication or deny from local and push actions. Eligible iPhone alerts mirror to Apple Watch.
- **HQ Bot** Approval inside the app exists. The desktop notification handler opens a chat and offers no approval actions.
- **Check** Handle an approval from a locked device, reject a second one and expire a third on another client. Never apply an answer twice.
- **Evidence** HQ `App/Notifications/NotificationHub.swift:92` · HQ Bot `electron/main.ts:146`

<a id="m39"></a>

**M39 · Computer activity and attention notices** · Partial · Core · Shared

- **HQ** Show when a bot starts using its computer, expire the indicator, avoid replay noise and offer a route to watch an active browser or screen.
- **HQ Bot** Activity indicators, tool rows and a screen viewer exist. Check computer-specific notices, their timing and direct viewing routes.
- **Check** Start screen use, follow the notice into the correct viewer, reconnect and ensure a completed tool never looks live.
- **Evidence** HQ `App/Presence/PresenceCenter.swift:92` · HQ Bot `src/components/TypingRow.tsx:1`

<a id="m40"></a>

**M40 · Lock Screen and Dynamic Island** · Missing · Platform · iOS

- **HQ** Eligible builds support Live Activities for long turns, grouped work, jobs and Talk, with updates, controls, completion and cleanup. Talk continues with a locked phone and exposes Mute and End.
- **HQ Bot** No ActivityKit extension in the Electron package. Preserve the entitlement and background paths in the mobile release.
- **Check** Start a long job and Talk, lock the device, end each and check no stale activity persists after restart.
- **Evidence** HQ `App/Live/LiveActivityCenter.swift:1` · HQ Bot `scripts/package.mjs:13`

[Back to the inventory](#how-to-use-this-inventory)

## Bots and conversations

[Bots](#bots) · [Chat history](#chat-history) · [Group chats](#group-chats) · [Composer](#composer) · [Delivery](#delivery) · [Message actions](#message-actions) · [Live activity](#live-activity) · [Chat utilities](#chat-utilities) · [Files and media](#files-and-media) · [Rendering](#rendering)

### Bots

<a id="m91"></a>

**M91 · Show activity through the bot’s face** · Partial · Extended · Shared

- **HQ** Dot-matrix and other face styles communicate thinking, reading, searching, running, writing, browsing, messaging, creating, replying, asking, success and failure. Still poses communicate state under reduced motion.
- **HQ Bot** The generated faces blink, animate while working and accept still or photo variants. The full range of state-specific expressions is missing.
- **Check** Trigger a search, browser action, question, error and completed reply. Verify distinct states remain legible when motion is disabled.
- **Evidence** HQ `App/Heads/MatrixHead.swift:1` · HQ Bot `src/components/Face.tsx:24`

<a id="c17"></a>

**C17 · Choose a bot handle independently of its display name** · Partial · Core · Shared

- **HQ** Creation supports name, display title, description and duplicate-name checks. Later editing can change the title and description.
- **HQ Bot** The editor derives a free profile ID from the display name. Manage can change the description later. The separate handle and initial description inputs are missing.
- **Check** Create two bots with identical display titles, distinct chosen handles and descriptions, then confirm mentions resolve to the right profiles.
- **Evidence** HQ `App/Bots/NewBotViewController.swift:61` · HQ Bot `src/components/BotEditor.tsx:28`

<a id="c18"></a>

**C18 · Customize a bot’s portrait** · Partial · Extended · Shared

- **HQ** The edit flow switches between a generated head and uploaded picture, supports framing, removal and recovery when only the picture fails.
- **HQ Bot** The editor supports a shape, color, square image and photo removal. Interactive framing and separate recovery for picture errors are missing.
- **Check** Frame an off-center subject, save, remove the photo and check that a failed photo update preserves the saved title.
- **Evidence** HQ `App/BotInfo/EditBotController.swift:137` · HQ Bot `src/components/BotEditor.tsx:37`

<a id="c19"></a>

**C19 · Duplicate an existing Hermes bot** · Missing · Core · Shared

- **HQ** Duplicate Bot creates a second profile from the selected bot, identifies the copy and provides retry.
- **HQ Bot** New Bot creates a profile. No action to duplicate the selected source bot was found.
- **Check** Duplicate a configured test bot, change the copy’s instructions and verify the original stays intact.
- **Evidence** HQ `App/Bots/BotExtras.swift:108` · HQ Bot `src/components/Sidebar.tsx:103`

<a id="c20"></a>

**C20 · Delete a non-primary bot** · Missing · Core · Shared

- **HQ** A confirmed Delete Bot action is available for eligible profiles and omitted for the primary bot.
- **HQ Bot** Hide and Show preserve the profile. No profile deletion flow was found.
- **Check** Cancel once, delete a disposable profile, reload the roster and verify the primary profile remains protected.
- **Evidence** HQ `App/Bots/BotExtras.swift:23` · HQ Bot `src/components/Sidebar.tsx:120`

<a id="c21"></a>

**C21 · Customize pinned bots and show chats beneath them** · Partial · Core · Shared

- **HQ** Users can organize, hide and reorder bots, show pins as rows, and choose pinned or recent children globally or for one bot.
- **HQ Bot** The roster has sections, hiding, pin tiles and drag order. Nested chat visibility, recent counts and a choice of pin layout are missing.
- **Check** Show only pinned chats under one bot and recent chats under another. Change pin layout and restart to check persistence.
- **Evidence** HQ `App/Bots/BotsOrganizer.swift:50` · HQ Bot `src/components/Sidebar.tsx:120`

<a id="c22"></a>

**C22 · Mute a bot or room for a fixed duration** · Partial · Extended · Shared

- **HQ** Mute offers one hour, eight hours, one week or indefinitely. Users can unmute early.
- **HQ Bot** A local muted-ID list supports toggling with no expiration choice.
- **Check** Mute for one hour, restart and check automatic expiry with a controlled clock. Repeat for a room and unmute manually.
- **Evidence** HQ `App/Bots/BotExtras.swift:31` · HQ Bot `src/components/Sidebar.tsx:96`

<a id="c23"></a>

**C23 · Distinguish the signed-in account from local display identity** · Partial · Core · Shared

- **HQ** Account information identifies the active gateway and signed-in user, including a special label for Nous accounts.
- **HQ Bot** Profile edits a Mac-local display name and photo. That surface does not distinguish a signed-in gateway account or expose the native sign-out destination.
- **Check** Give a device profile a different name from its account. Confirm the active gateway, account identity and sign-out destination remain unambiguous.
- **Evidence** HQ `App/Bots/AccountViewController.swift:16` · HQ Bot `src/components/Details.tsx:78`

### Chat history

<a id="c01"></a>

**C01 · Browse a bot’s other chats and resume a session** · Present · Core · Shared

- **HQ** The drawer lists a bot’s chats and opens a selected conversation.
- **HQ Bot** Other Sessions merges live and saved chats by profile, pages results and opens a chosen thread.
- **Check** Give two bots identically titled chats. Page through the first bot’s history, reopen its chat and confirm the right context.
- **Evidence** HQ `App/Chat/DrawerChatList.swift:5` · HQ Bot `src/components/OtherSessions.tsx:43`

<a id="c02"></a>

**C02 · Open chat history from the iPhone’s right edge** · Missing · Platform · iOS

- **HQ** The phone drawer tracks edge gestures, handles cancellation, velocity and layout direction.
- **HQ Bot** A desktop drawer handles pointer and wheel input. Verify native iPhone edge gestures, safe areas and navigation conflicts separately.
- **Check** On iPhone, cancel a short swipe, complete a quick swipe, switch chats and repeat in a right-to-left layout.
- **Evidence** HQ `App/Chat/PhoneBotChatsDrawer.swift:63` · HQ Bot `src/components/SessionDrawer.tsx:16`

<a id="c03"></a>

**C03 · Triage conversations by state and age** · Partial · Core · Shared

- **HQ** The list distinguishes needs you, working, unread, drafts, archived, other apps and runs, with time groups.
- **HQ Bot** The session list has search and paging. The native state filters and grouped triage workflow are absent.
- **Check** Create a draft and a pending approval, then find both using their filters and verify placement after the turn finishes.
- **Evidence** HQ `App/Chat/DrawerChatList.swift:5` · HQ Bot `src/components/OtherSessions.tsx:43`

<a id="c04"></a>

**C04 · Pin chats and manage per-chat unread state** · Partial · Core · Shared

- **HQ** An eligible session can be pinned, marked unread or marked read. The drawer can clear unread state across chats.
- **HQ Bot** Sidebar actions operate on bot rows. A user cannot independently pin or flag two sessions with the same bot.
- **Check** Mark one side chat unread, pin a different one and restart. Mark all sessions read and confirm the pin remains.
- **Evidence** HQ `App/Chat/Menus/ChatMenus+Actions.swift:90` · HQ Bot `src/components/Sidebar.tsx:78`

<a id="c05"></a>

**C05 · Rename a saved chat** · Present · Core · Shared

- **HQ** A session carries its own editable title.
- **HQ Bot** Rename Chat uses a stored session and the gateway applies a revision-aware change.
- **Check** Rename a saved side chat and reopen it from the drawer. Check that the bot name stays unchanged.
- **Evidence** HQ `HermesKit/Chat/ChatActionsModel.swift:43` · HQ Bot `src/components/Chat.tsx:294`

<a id="c06"></a>

**C06 · Archive, undo and restore chats** · Missing · Core · Shared

- **HQ** Eligible chats can be archived, immediately restored via Undo or found later in Archived. Protected chats have different eligibility.
- **HQ Bot** Session data can carry archive state, but the chat actions lack archive and restore writes. Hiding a bot affects the whole profile.
- **Check** Archive one side chat, undo, archive again, relaunch and restore from Archived. Confirm protected chats stay safe.
- **Evidence** HQ `App/Chat/Menus/ChatMenus+Actions.swift:204` · HQ Bot `electron/gateway.ts:391`

<a id="c07"></a>

**C07 · Delete an eligible saved chat** · Missing · Core · Shared

- **HQ** For eligible chats, hide immediately and defer committing deletion for an eight-second Undo window. Restore the row if the operation fails and preserve primary, task and read-only restrictions.
- **HQ Bot** No corresponding delete, undo or deferred commit flow found in the session menu.
- **Check** Delete two eligible fixture chats, undo the batch and confirm neither was removed. Try a failed commit and a protected chat, then quit during a pending deletion.
- **Evidence** HQ `App/Sessions/SessionsOrganizer.swift:975` · HQ Bot `src/components/Chat.tsx:288`

<a id="c08"></a>

**C08 · Organize sessions under projects** · Partial · Core · Shared

- **HQ** The drawer creates projects, starts chats in a chosen project and exposes project files, favorites, default bot and settings.
- **HQ Bot** Project management handles workspace folders and profiles separately. The session drawer lacks project-scoped creation and navigation.
- **Check** Choose a project default bot, start a chat there, reopen it through that project and find its files and favorites.
- **Evidence** HQ `App/Chat/DrawerActions.swift:63` · HQ Bot `src/components/agent/Projects.tsx:121`

<a id="c09"></a>

**C09 · Branch a whole chat or fork at a message** · Partial · Core · Shared

- **HQ** A chat or eligible message can be branched immediately and the new session opens in place.
- **HQ Bot** Reply threads create a branch on first send from a saved message. A standalone branch action for a whole chat or earlier point is missing.
- **Check** Branch without sending, then branch at an earlier reply. Check parent history and both distinct children after restart.
- **Evidence** HQ `App/Chat/Menus/ChatMenus+Actions.swift:295` · HQ Bot `src/store.ts:645`

<a id="c10"></a>

**C10 · Follow side threads while a main turn runs** · Partial · Core · Shared

- **HQ** Anchored threads provide placement, seen state, handling for queued work, busy routing and failure recovery.
- **HQ Bot** A reply pane saves branch references and can open the thread as a chat. Native thread seen state and busy routing controls are absent.
- **Check** Start a thread during a turn, route a queued follow-up, reopen the parent and verify unread state and failure recovery.
- **Evidence** HQ `App/Chat/Threads/ChatViewController+Threads.swift:8` · HQ Bot `src/components/ReplyPane.tsx:38`

<a id="c32"></a>

**C32 · Find individual matches in chat history** · Partial · Core · Shared

- **HQ** Find highlights each occurrence within a bubble, navigates repeated matches, accepts selected text and searches earlier pages on demand.
- **HQ Bot** Find navigates matching loaded messages. Loading earlier messages is separate and repeated occurrences within a message count once.
- **Check** Search for a repeated phrase in one bubble and in an older page. Step through each occurrence and check selection and scroll position.
- **Evidence** HQ `App/Chat/Find/ChatFindController.swift:38` · HQ Bot `src/components/Chat.tsx:80`

<a id="c57"></a>

**C57 · Switch sessions from the Mac chat’s tab strip** · Missing · Core · Mac

- **HQ** HQ can show the bot chat and prioritized session tabs with working or unread marks, including the selected side chat.
- **HQ Bot** Other Sessions is available from the drawer. There is no persistent bot-scoped session strip above the transcript.
- **Check** Open two chats with one bot, leave one working and switch in both directions through the tabs. Confirm each draft, selected state and status marker.
- **Evidence** HQ `App/Chat/SessionStrip.swift:79` · HQ Bot `src/components/Chat.tsx:239`

<a id="c58"></a>

**C58 · Choose the iPhone edge-swipe destination** · Missing · Platform · iOS

- **HQ** The swipe can show chats or threads, start a side question using the current draft, toggle the browser or be disabled.
- **HQ Bot** The desktop edge gesture opens session history. There is no equivalent mobile gesture preference or draft-preserving side-question shortcut.
- **Check** Choose Threads, then Side Question with an unsent draft. Verify the gesture keeps that draft, adds the command once and sends nothing. Disable it and retest.
- **Evidence** HQ `App/Chat/PhoneBotChatsDrawer.swift:263` · HQ Bot `src/components/SessionDrawer.tsx:16`

### Group chats

<a id="c24"></a>

**C24 · Create and rename a gateway room with local bots** · Present · Core · Shared

- **HQ** A group can be created on a capable gateway and renamed. The picker requires multiple bots.
- **HQ Bot** The editor checks driver capabilities, eligibility and member count. Creation and rename use gateway operations.
- **Check** Create a group of two eligible local bots, rename it and verify the new name and members after reopening.
- **Evidence** HQ `App/Groups/GroupBotsPicker.swift:249` · HQ Bot `src/components/BotEditor.tsx:262`

<a id="c25"></a>

**C25 · Edit membership and inspect a room** · Partial · Core · Shared

- **HQ** Group Info shows individual members, opens eligible bots, links activity, adjusts membership where allowed and changes the room name and picture.
- **HQ Bot** All-local rooms can update members with a revision check. The group avatar combines faces. Full room info, activity, custom photo and bot-to-group entry points are missing.
- **Check** From a bot, find its groups, open member details, change the picture and update eligible seats. Test concurrent membership changes.
- **Evidence** HQ `App/Groups/GroupInfoSheet.swift:90` · HQ Bot `src/components/BotEditor.tsx:295`

<a id="c26"></a>

**C26 · Organize and disband rooms** · Partial · Core · Shared

- **HQ** Rooms support pin, read state, mute, hide, section placement and confirmed deletion, including gateway disbanding.
- **HQ Bot** Room menus allow read state and mute. Bot pinning and movement exclude groups and the gateway operation list lacks disband.
- **Check** Move and pin a room, hide and restore it, then disband a disposable room and verify disappearance on another client.
- **Evidence** HQ `App/Groups/GroupActions.swift:17` · HQ Bot `src/components/Sidebar.tsx:88`

<a id="c27"></a>

**C27 · Continue older app-run groups** · Missing · Core · Shared

- **HQ** When hosting is unavailable or bots cannot be seated, HQ can run the room itself and maintain membership through profiles.
- **HQ Bot** The editor requires a driver and eligible seats. The roster reads gateway rooms. No equivalent path to continue existing app-run rooms was found.
- **Check** Open an existing app-run room on an older gateway, verify history and membership, then send another round without creating a duplicate.
- **Evidence** HQ `HermesKit/Groups/GroupStore.swift:547` · HQ Bot `src/components/BotEditor.tsx:265`

<a id="c28"></a>

**C28 · Address members and stop a group round** · Present · Core · Shared

- **HQ** The room composer suggests mentions and can stop a running round.
- **HQ Bot** HQ Bot offers member mentions and sends group messages and stop requests through the gateway.
- **Check** Mention one member of a two-bot group, verify the addressed response and stop the next round before completion.
- **Evidence** HQ `HermesKit/Groups/GroupRoomSession.swift:166` · HQ Bot `src/components/Composer.tsx:97`

<a id="c29"></a>

**C29 · Handle hosted approvals and paused discussions** · Partial · Core · Service

- **HQ** A pending approval can be answered and a paused discussion resumed. Eligible local seats have individual approval mode controls.
- **HQ Bot** The composer handles a pending group approval. Continue Discussion and per-member approval mode controls are absent.
- **Check** Resolve one member’s approval, continue a paused discussion, change another member’s approval mode and verify both persist.
- **Evidence** HQ `App/Groups/GroupRoomChrome.swift:69` · HQ Bot `src/components/Composer.tsx:203`

<a id="c30"></a>

**C30 · Set a hosted room’s purpose and routing** · Missing · Extended · Service

- **HQ** Room Context edits purpose, notes, routing and lead member, with gateway support checks and a notes size limit.
- **HQ Bot** The group editor handles the name and membership. Context editing and routing writes are absent.
- **Check** Choose a lead bot, save notes, reopen the room, then verify automatic routing appears only on a capable gateway.
- **Evidence** HQ `App/Groups/GroupInfoSheet.swift:380` · HQ Bot `src/components/BotEditor.tsx:249`

### Composer

<a id="c33"></a>

**C33 · Switch models and adjust controls from the chat header** · Partial · Core · Shared

- **HQ** The header menu can surface favorite models and Thinking & Controls. The panel brings model selection, context, thinking, Fast, approval mode and YOLO together when supported.
- **HQ Bot** The header displays the model and provider. The model picker and session details cover overrides, reasoning and context separately. Favorite shortcuts and the full quick-control panel are missing.
- **Check** From an active chat switch to a favorite model, inspect context, change reasoning and check available controls without changing a different bot’s defaults.
- **Evidence** HQ `App/Chat/Attachments/ComposerPlusMenu.swift:126` · HQ Bot `src/components/Chat.tsx:246`

<a id="c34"></a>

**C34 · Save and reuse prompt snippets** · Missing · Core · Shared

- **HQ** The prompt library can save the current draft, edit a reusable prompt and insert one into the composer.
- **HQ Bot** The composer and command catalog provide entry points for files, commands and skills. No equivalent editable prompt library was found.
- **Check** Save a draft as a prompt, edit it, switch chats and insert it into a second draft without sending.
- **Evidence** HQ `App/Chat/Menus/PromptsSheet.swift:11` · HQ Bot `src/components/Composer.tsx:68`

<a id="c35"></a>

**C35 · Favorite frequently used slash commands** · Partial · Extended · Shared

- **HQ** The command catalog supports search and a starred section above regular results.
- **HQ Bot** HQ Bot searches and filters the catalog and can run supported reports, prompts and skills. Missing favorite toggles make repeat access slower.
- **Check** Star two commands, reopen the catalog and verify they appear first. Remove one from favorites without losing the command.
- **Evidence** HQ `App/Chat/Menus/CommandsSheetViewController.swift:117` · HQ Bot `src/components/agent/ChatCommands.tsx:61`

<a id="c36"></a>

**C36 · Attach links as removable context** · Missing · Extended · Shared

- **HQ** Add Link validates and normalizes URLs and stages one removable chip per unique link for the next send.
- **HQ Bot** Users can put URLs into plain message text. The attachment tray has no dedicated link action or deduplication for URL references.
- **Check** Add the same link twice, remove its single chip, re-add and send. Check the link is delivered once alongside the question.
- **Evidence** HQ `App/Chat/Attachments/ChatAttachmentsController.swift:143` · HQ Bot `src/components/Composer.tsx:68`

<a id="c59"></a>

**C59 · Expand and resize a long Mac draft** · Missing · Extended · Mac

- **HQ** The Mac composer offers inline expansion, adjustable height and collapse while retaining the current text position.
- **HQ Bot** The text area automatically grows to a fixed height. No expand button or drag-resize interaction was found.
- **Check** Write a long draft, move the caret into the middle, expand, resize and collapse. Check the caret, quoted text and staged items survive.
- **Evidence** HQ `App/Chat/ComposerView.swift:1883` · HQ Bot `src/components/Composer.tsx:112`

### Delivery

<a id="c37"></a>

**C37 · Edit, steer and discard queued text** · Present · Core · Shared

- **HQ** While a bot works, eligible queued text can be edited or steered and pending items can be discarded.
- **HQ Bot** The queue replaces eligible text, warns about moving it to the end, and supports steering, removal and resume after interruption.
- **Check** Queue three text messages, edit one, steer one, stop the turn, resume and remove a remaining item. Verify server order and no duplicate sends.
- **Evidence** HQ `HermesKit/Chat/LiveChatSession+QueueEdit.swift:36` · HQ Bot `src/components/Prompts.tsx:193`

<a id="c38"></a>

**C38 · Recover interrupted or ambiguous sends after restart** · Partial · Core · Shared

- **HQ** Lost sends are tracked by account, profile and chat on disk. The session reconciles the transcript after reconnect and allows retry or discard for undelivered rows.
- **HQ Bot** The client distinguishes failed and unknown sends and retains retry payloads in memory. A restart loses the retry map after the original draft has been cleared.
- **Check** Drop the connection just after sending, force quit and reopen. Reconcile a delivered message once and recover an undelivered one with retry and discard.
- **Evidence** HQ `HermesKit/Chat/LostSends.swift:48` · HQ Bot `src/store.ts:764`

<a id="c39"></a>

**C39 · Preserve approvals across reconnects and expiry** · Partial · Core · Shared

- **HQ** The approval lifecycle includes replay, expiration, an optional reason and matching the displayed request to the decision.
- **HQ Bot** Prompt cards support approval choices and guard against stale requests. The response path sends the choice without a reason or expected digest. Expired-card handling needs parity.
- **Check** Reconnect with a pending request, change its details elsewhere, then confirm that the stale card cannot approve the change. Check expiry and a reasoned denial.
- **Evidence** HQ `HermesKit/Chat/LiveChatSession+Prompts.swift:67` · HQ Bot `src/components/Prompts.tsx:60`

<a id="c40"></a>

**C40 · Resume a partially answered clarification** · Partial · Core · Shared

- **HQ** Clarification cards support answers, skipping and draft storage by request.
- **HQ Bot** Multi-question, multiple-choice, text and secure responses exist. Partially completed answers live in component state, so leaving the card can discard them.
- **Check** Answer one of several questions, switch chats and return. Confirm the answer remains editable and that skipping clears it.
- **Evidence** HQ `HermesKit/Chat/LiveChatSession+Prompts.swift:152` · HQ Bot `src/components/Prompts.tsx:26`

### Message actions

<a id="c11"></a>

**C11 · Edit and rerun an earlier user message** · Partial · Core · Shared

- **HQ** Edit applies to the selected turn and asks before removing subsequent history.
- **HQ Bot** Edit as new message drafts another send. The original history remains in place.
- **Check** Edit an early prompt, cancel the warning, then confirm and verify the replacement history from a second client.
- **Evidence** HQ `App/Chat/Menus/ChatMenus+Actions.swift:430` · HQ Bot `src/components/Message.tsx:339`

<a id="c12"></a>

**C12 · Regenerate the latest answer in place** · Partial · Core · Shared

- **HQ** Regeneration reruns the latest prompt in place, with running and offline guards and retry after failure.
- **HQ Bot** Ask again restores the previous prompt into the composer for a new send. It does not replace the prior response.
- **Check** Regenerate the last answer and verify exactly one prompt and replacement answer remain after reload.
- **Evidence** HQ `App/Chat/Menus/ChatMenus+Actions.swift:347` · HQ Bot `src/components/Message.tsx:342`

<a id="c13"></a>

**C13 · Rewind the conversation to a specific row** · Missing · Core · Shared

- **HQ** An eligible message offers Rewind to Here with confirmation.
- **HQ Bot** Workspace checkpoint restoration is separate. The message menu has no transcript rewind action.
- **Check** Rewind a disposable chat, reopen it and check the removed turns stay gone while workspace files are untouched.
- **Evidence** HQ `App/Chat/Menus/ChatMenus+Actions.swift:335` · HQ Bot `src/components/Message.tsx:321`

<a id="c14"></a>

**C14 · Reply to an exact excerpt** · Partial · Core · Shared

- **HQ** Selection controls let users quote a specific passage and send it as context.
- **HQ Bot** Reply quotes the message. Selecting a passage lacks the native shortcut into a quoted reply.
- **Check** Highlight a sentence in a long answer, quote it, add a question and verify only the chosen sentence is quoted.
- **Evidence** HQ `App/Chat/SelectionQuoteUI.swift:81` · HQ Bot `src/components/Message.tsx:321`

<a id="c15"></a>

**C15 · Share one answer or the full chat through system destinations** · Partial · Core · Shared

- **HQ** The reply menu can share an individual message. Sharing the full chat fetches earlier text and handles empty chats and failures.
- **HQ Bot** Users can copy, forward to a bot and export locally. The native system share flow for an answer or full chat is missing.
- **Check** Share an answer locally and verify neighboring turns stay private. Then share a long chat and confirm the earliest text is included.
- **Evidence** HQ `App/Chat/Menus/ChatMenus+Actions.swift:387` · HQ Bot `src/components/Message.tsx:354`

<a id="c16"></a>

**C16 · Export a transcript with format and privacy controls** · Partial · Core · Shared

- **HQ** The /save command supports Markdown, HTML or JSON with optional filenames and redaction. Unsupported legacy export requests fail explicitly.
- **HQ Bot** Conversation export pages through text and attachment names into Markdown. JSON export is a bot card. Transcript format choice and redaction controls are missing.
- **Check** Export a long fixture with attachments and synthetic sensitive strings in all three formats. Check redaction and failure behavior on unsupported sources.
- **Evidence** HQ `HermesKit/Chat/TranscriptExport.swift:10` · HQ Bot `src/store.ts:901`

<a id="c31"></a>

**C31 · Show all reactions and counts** · Partial · Extended · Shared

- **HQ** Reaction chips distinguish emoji, show counts when several participants react and support removal.
- **HQ Bot** The renderer and event mapper retain the current user’s emoji. Other authors and aggregate counts are lost.
- **Check** Receive reactions from two authors, add and remove one of your own and check that other reactions survive a reload.
- **Evidence** HQ `App/Chat/Cells/ChatReactionsCell.swift:22` · HQ Bot `src/shared/messages.ts:165`

### Live activity

<a id="c49"></a>

**C49 · Stream answer text around live tool calls** · Present · Core · Shared

- **HQ** Text deltas and tool events arrive in sequence. A waiting indicator yields to a response when it starts.
- **HQ Bot** HQ Bot assembles streamed text segments and tool events, shows the running action beside the typing indicator and opens tool details.
- **Check** Stream text, a pair of overlapping calls and a final answer. Verify no repeated text, no simultaneous stale typing indicator and a usable steps view.
- **Evidence** HQ `HermesKit/Chat/LiveChatSession+Events.swift:237` · HQ Bot `src/shared/messages.ts:264`

<a id="c51"></a>

**C51 · Inspect large tool results and copy an entire run** · Partial · Core · Shared

- **HQ** The steps sheet can request paged previews and full results, handle unavailable data and copy all step summaries.
- **HQ Bot** Details display captured input, output, status and duration with field-level copying. No further output paging or copy-all action was found.
- **Check** Load a long result in several pages, copy the full value and copy step summaries. Verify a missing result explains why it is unavailable.
- **Evidence** HQ `App/Chat/Activity/StepSheets.swift:53` · HQ Bot `src/components/ToolCalls.tsx:19`

<a id="c52"></a>

**C52 · Show provider status and optional thinking rows** · Partial · Core · Shared

- **HQ** HQ distinguishes provider wait messages from ordinary tool progress and can show timed thinking rows when supported.
- **HQ Bot** The typing row displays elapsed time and the latest action. The event reducer lacks the dedicated provider-wait and optional thinking presentation.
- **Check** Use a fixture with a delayed provider, a timed thinking event and a normal response. Check the wait clears and the display preference is respected.
- **Evidence** HQ `HermesKit/Chat/LiveChatSession+Events.swift:244` · HQ Bot `src/shared/chat-steps.ts:43`

<a id="c53"></a>

**C53 · Watch, steer and interrupt individual helpers** · Present · Core · Shared

- **HQ** Helpers can be inspected, sent guidance and stopped independently.
- **HQ Bot** The conversation controls list subagents, fetch their recent output and provide interrupt and steer actions when supported.
- **Check** Start two helpers, inspect output, steer the first and stop the second. Confirm the main conversation continues.
- **Evidence** HQ `App/Chat/Activity/ChatActivityController.swift:1753` · HQ Bot `src/components/agent/Conversation.tsx:369`

<a id="c54"></a>

**C54 · Follow teammate waits and background work in chat** · Partial · Core · Shared

- **HQ** An activity shelf surfaces background work and outstanding teammate deliveries, with open and dismiss controls.
- **HQ Bot** The inspector shows current tools and todos, and conversation controls expose processes. The in-chat teammate wait list and dismissal controls are missing.
- **Check** Start background work and request two teammate responses. Open a teammate and dismiss one wait without hiding the other.
- **Evidence** HQ `App/Chat/Activity/ChatActivityController.swift:324` · HQ Bot `src/components/Inspector.tsx:346`

<a id="c55"></a>

**C55 · Act on task and goal proposals directly in replies** · Missing · Core · Shared

- **HQ** Reply cards let users answer offers for tasks, lists and goal plans, or return to the goal chat to request changes.
- **HQ Bot** The inspector shows task progress. The transcript lacks proposal cards with decisions bound to the original offer.
- **Check** Receive a list offer and a goal plan in chat, request a change, then accept the revision. Confirm the correct goal and list update once.
- **Evidence** HQ `App/Chat/Activity/ChatActivityController.swift:2038` · HQ Bot `src/components/Inspector.tsx:346`

<a id="c56"></a>

**C56 · Confirm or undo a task closure from chat** · Missing · Core · Shared

- **HQ** A completion card supports Mark Done, Keep Open and Undo. A failed write explains the problem without changing the card.
- **HQ Bot** The transcript has no equivalent task closure decision or undo card.
- **Check** Decline a proposed closure, accept a second and undo it. Simulate a rejected write and verify chat and task status agree.
- **Evidence** HQ `App/Chat/Activity/ActivityRows.swift:610` · HQ Bot `src/components/Message.tsx:428`

<a id="c60"></a>

**C60 · Reopen a saved progress summary and its notes** · Partial · Extended · Shared

- **HQ** A chat’s progress details show a stored summary, steps and notes.
- **HQ Bot** The inspector lists pending tools and todos, without the saved progress card and its notes.
- **Check** Open a chat with a stored progress update after restart, inspect the steps and notes, and refresh it during new activity.
- **Evidence** HQ `App/Chat/ChatViewController.swift:3454` · HQ Bot `src/components/Inspector.tsx:346`

<a id="c61"></a>

**C61 · Review grouped updates between replies** · Partial · Extended · Shared

- **HQ** Background results, helper activity and other small updates are grouped. Opening the group shows the timeline and individual steps.
- **HQ Bot** HQ Bot groups tool calls into turns. The broader updates timeline and expandable individual reports are missing.
- **Check** Finish two helpers between user turns, expand their grouped updates and open a step from the first report. Verify ordering survives a reload.
- **Evidence** HQ `App/Chat/UpdateGroups.swift:14` · HQ Bot `src/shared/chat-steps.ts:26`

### Chat utilities

<a id="m61"></a>

**M61 · Compare bot profiles and safely change identity** · Partial · Core · Shared

- **HQ** Search Bot Profiles, inspect model, skills and folder details, validate identifiers, edit metadata and distinguish a display name from a profile rename.
- **HQ Bot** Bot creation, appearance, profile instructions and configuration exist. Confirm cross-profile comparisons and safe server identity changes including dependent references.
- **Check** Create a bot, reject a duplicate identifier, compare two profiles, rename one and verify its history, pins and jobs remain linked.
- **Evidence** HQ `App/Bots/NewBotViewController.swift:45` · HQ Bot `src/components/BotEditor.tsx:46`

<a id="m62"></a>

**M62 · Restore a bot’s unsaved instructions** · Partial · Core · Shared

- **HQ** Edit SOUL.md, offer a recovered draft on return and respect read-only profiles.
- **HQ Bot** The instruction editor reviews the change, checks the expected value and warns before leaving. The in-memory draft needs recovery across interruptions.
- **Check** Crash with unsaved instructions, change the original elsewhere, restart and restore without overwriting the newer version.
- **Evidence** HQ `App/Pages/More/Profiles/SoulEditorViewController.swift:210` · HQ Bot `src/components/agent/ProfileSettings.tsx:12`

<a id="m63"></a>

**M63 · Inspect and copy session details** · Partial · Core · Shared

- **HQ** Combine live and stored session statistics, folder, model, identifiers, gateway context and available repository status in one copyable sheet.
- **HQ Bot** Conversation settings and context statistics exist. Verify complete metadata, linked repository status and a safe copy action.
- **Check** Compare a historic session to a running one and copy the visible details, omitting unknown values and credentials.
- **Evidence** HQ `HermesKit/Chat/SessionInfoRows.swift:1` · HQ Bot `src/components/agent/Conversation.tsx:58`

<a id="m64"></a>

**M64 · Compare model prices and plan headroom** · Partial · Core · Shared

- **HQ** Search model prices by provider, distinguish subscriptions, inspect plan limits, remaining balances and session-specific tokens, cost and credits directly from chat.
- **HQ Bot** The model picker, provider plan windows and usage analytics exist. Verify chat-level pricing comparisons, multi-plan details and per-session balances.
- **Check** From chat compare two models on different plans. Confirm unavailable pricing is clearly distinguished from zero cost and check reset details.
- **Evidence** HQ `HermesKit/Chat/ModelPrices.swift:1` · HQ Bot `src/components/Model.tsx:1`

<a id="m65"></a>

**M65 · Respond to credential and verification prompts** · Partial · Core · Shared

- **HQ** Use specialized login fields, one-time code suggestions, secure inputs, and dictation for eligible questions.
- **HQ Bot** Underlying secret, sudo, vault and connection responses exist. Verify origin-specific login, one-time-code assistance, keyboard and speech behavior separately.
- **Check** Use dummy data to exercise each prompt, cancel and retry, then reopen history and check sensitive fields and notifications for disclosure.
- **Evidence** HQ `App/Questions/LoginWebFields.swift:13` · HQ Bot `electron/gateway.ts:153`

<a id="m66"></a>

**M66 · Review a proposed outbound draft** · Missing · Core · Shared

- **HQ** A draft card shows the target app, recipient, subject and context. Edit, send or decline, recognize superseded drafts and track the result.
- **HQ Bot** No equivalent draft-specific message type or review flow found in generic prompts and tools.
- **Check** Amend a staged test reply, supersede it, decline the old version and confirm the current version can be submitted just once using a simulated service.
- **Evidence** HQ `HermesKit/Drafts/DraftCards.swift:94` · HQ Bot `src/components/Prompts.tsx:68`

<a id="m67"></a>

**M67 · Respond to an ask-to-act card** · Missing · Core · Shared

- **HQ** Review the question and the app involved, choose an option, edit a response or provide a different instruction from an inline strip.
- **HQ Bot** Approval and clarification prompts exist. No equivalent rich ask card attached to a prior message found.
- **Check** Choose a response, replace it with a custom answer and reopen the chat to check state and absence of duplicate actions.
- **Evidence** HQ `App/Asks/ChatViewController+Asks.swift:116` · HQ Bot `src/components/Prompts.tsx:68`

<a id="m68"></a>

**M68 · Reply to an external-channel alert** · Missing · Extended · Service

- **HQ** Recognize incoming messages and digests, open a source or thread, show the original text, reply inline and track delivery.
- **HQ Bot** Desktop alerts and chat replies do not include the external-channel card and destination-specific response state.
- **Check** Open a simulated channel digest, inspect the original, reply to one thread and retry a failed delivery without affecting neighboring rows.
- **Evidence** HQ `App/Alerts/AlertRows.swift:12` · HQ Bot `src/components/Message.tsx:331`

<a id="m69"></a>

**M69 · Expand a reply table into a working view** · Partial · Extended · Shared

- **HQ** Open tables independently, fit or scroll with fixed headings, sort values, follow a row and copy a cell, row, column or tab-separated table.
- **HQ Bot** Markdown tables render inline. No comparable interactive table reader or structured selection found.
- **Check** Sort a mixed numeric table, reset order, scroll both directions and paste a selected column into a spreadsheet.
- **Evidence** HQ `App/Chat/Sheets/TableSheetController.swift:1` · HQ Bot `src/components/Message.tsx:133`

<a id="m70"></a>

**M70 · Preview video and audio in context** · Partial · Extended · Shared

- **HQ** Play supported video in an expanded player or Mac file window and show video thumbnails in chat.
- **HQ Bot** The detail viewer has video and audio controls. Verify previews, poster images, unsupported formats and playback in a detached file window.
- **Check** Open a video from a chat, scrub, expand it, leave chat and verify expected playback and cleanup. Test an unsupported format.
- **Evidence** HQ `App/Chat/Viewer/VideoPlayerController.swift:9` · HQ Bot `src/components/Details.tsx:191`

### Files and media

<a id="c41"></a>

**C41 · Stage, paste and send local files** · Present · Core · Shared

- **HQ** Users can add files, paste or drop content into chat and review staged attachments. A folder can be shared by reference on the host.
- **HQ Bot** The composer picks files, handles file paste, shows staged items and sends them via the local file layer. The local folder chooser sends an explicit folder reference.
- **Check** Pick a document and paste an image, remove one item and send. Confirm the other appears exactly once in the conversation. Test a folder with spaces in its path.
- **Evidence** HQ `App/Chat/Attachments/AttachmentPickerCoordinator.swift:35` · HQ Bot `src/components/Composer.tsx:68`

<a id="c42"></a>

**C42 · Restore attachment drafts and retry individual uploads** · Partial · Core · Shared

- **HQ** Drafts persist per chat with file references. Missing files and interrupted uploads are handled on load and individual uploads can be retried.
- **HQ Bot** Draft text is persisted by key while attachment state is held on the thread. No per-item recovery after restart was found.
- **Check** Stage two files, restart, remove one file externally and verify the remaining draft and item are recoverable. Fail an upload and retry only that item.
- **Evidence** HQ `HermesKit/Attachments/DraftStore.swift:42` · HQ Bot `src/store.ts:298`

<a id="c43"></a>

**C43 · Pick from Photos and capture with the iPhone camera** · Missing · Platform · iOS

- **HQ** The phone flow lets users choose photos and videos, open the camera and hand captured content back to the composer.
- **HQ Bot** Desktop files and paste do not provide the iPhone camera, Photos or recent-photo experience.
- **Check** On iPhone, pick existing media and capture a new image, cancel the next capture, then send the retained attachments.
- **Evidence** HQ `App/Chat/Attachments/AttachmentPickerCoordinator.swift:35` · HQ Bot `src/components/Composer.tsx:68`

<a id="c44"></a>

**C44 · Page, zoom, annotate and share photos** · Partial · Core · Shared

- **HQ** The viewer navigates a message’s photos, zooms, saves, shares and can send a marked-up image back to chat.
- **HQ Bot** The file viewer previews images, video, audio and text. It lacks a multi-photo viewer and annotation round trip.
- **Check** Open the second photo of three, zoom in, draw a correction and send the annotated copy back to the originating chat.
- **Evidence** HQ `App/Chat/Viewer/MediaViewerController.swift:13` · HQ Bot `src/components/Details.tsx:151`

<a id="c45"></a>

**C45 · Read generated pages and ask about a specific element** · Missing · Core · Shared

- **HQ** An HTML page can be viewed with contextual questions and point-specific comments sent back to the bot.
- **HQ Bot** The file preview shows text or media and offers external opening. No interactive page-comment-to-chat path was found.
- **Check** Open a generated page, point to a specific element, ask for a change and verify the bot receives the correct page and element context.
- **Evidence** HQ `App/Chat/Viewer/HTMLPageSheet.swift:31` · HQ Bot `src/components/Details.tsx:190`

<a id="c46"></a>

**C46 · Browse working files and inspect changes from a reply** · Partial · Core · Shared

- **HQ** The chat menu opens the working folder, files and changes. Reply cards can show changed files and diff previews with paths into the workspace.
- **HQ Bot** Workspace Files collects loaded attachments and file links. Session details can change directories. A directory browser, changes view and inline diff drill-down are missing.
- **Check** In a working folder with one unmentioned file, have the bot edit another. Find both files and open the changed lines directly from the reply.
- **Evidence** HQ `App/Chat/Menus/ChatMenus+Actions.swift:104` · HQ Bot `src/components/WorkspaceFiles.tsx:42`

<a id="c62"></a>

**C62 · Pin a generated artifact directly from its chat** · Partial · Core · Shared

- **HQ** The page, image, file or path menu pins an individual artifact to the account’s collection independently of recent chat history.
- **HQ Bot** Saving a message to Library and manually pinning a tile are available. A file-level Pin or Unpin action attached to the original chat artifact is missing.
- **Check** Pin a report from chat, let that chat fall out of recent history and reopen the report from its pinned collection. Unpin it without deleting the file.
- **Evidence** HQ `App/Chat/ChatViewController+Pins.swift:9` · HQ Bot `src/components/Message.tsx:333`

### Rendering

<a id="c47"></a>

**C47 · Typeset formulas and render Mermaid diagrams** · Partial · Extended · Shared

- **HQ** Chat Markdown can typeset equations and display Mermaid diagrams with an image-copy action.
- **HQ Bot** The Markdown renderer handles GitHub-style markup and highlighted code. Formula typesetting and interactive diagram rendering are absent.
- **Check** Render a message with inline and block equations, a table and a Mermaid chart. Verify the chart copies as an image and source remains accessible.
- **Evidence** HQ `App/Chat/Render/MarkdownRenderer.swift:853` · HQ Bot `src/components/Message.tsx:88`

<a id="c48"></a>

**C48 · Display rich website links** · Partial · Extended · Shared

- **HQ** Link chips combine a site icon, title and address with fallback presentation during lookup.
- **HQ Bot** Markdown links and inline images are clickable. The renderer lacks the native website preview chip.
- **Check** Send a standalone web address and a labeled link. Verify title, fallback behavior and stable layout while metadata loads.
- **Evidence** HQ `App/Chat/Cells/LinkChipView.swift:8` · HQ Bot `src/components/Message.tsx:126`

[Back to the inventory](#how-to-use-this-inventory)

## Work and files

[Tasks](#tasks) · [Goals](#goals) · [Kanban](#kanban) · [Jobs](#jobs) · [Tiles](#tiles) · [Files](#files) · [Projects](#projects) · [Subagents](#subagents) · [Insights](#insights) · [Sessions](#sessions)

### Tasks

<a id="m90"></a>

**M90 · Schedule and withdraw task reminders** · Missing · Core · Shared

- **HQ** Schedule upcoming eligible personal reminders under the right account. Reschedule changed deadlines and withdraw alerts for completed tasks while respecting notification limits.
- **HQ Bot** Due dates appear in Tasks. No equivalent system reminder scheduler or account-scoped withdrawal path found.
- **Check** Set a timed reminder, change its deadline and complete it on another device. Verify no stale alert fires, including after reopening the task.
- **Evidence** HQ `App/Pages/Tasks/TasksHub.swift:36` · HQ Bot `src/components/Tasks.tsx:1`

<a id="w13"></a>

**W13 · Capture, assign and complete shared tasks** · Present · Core · Shared

- **HQ** Create a personal task, work with a bot or hand it off, move it to a list, record notes, tags and priority, then finish or reopen it.
- **HQ Bot** The dedicated Tasks client has these fields and uses task revisions. Today, Upcoming, Inbox, bot and list views share those records.
- **Check** Create a shared task, change its assignee, complete and reopen it, then check that both clients see the edit.
- **Evidence** HQ `App/Pages/Tasks/NewTodoSheet.swift:502` · HQ Bot `src/components/Tasks.tsx:365`

<a id="w14"></a>

**W14 · Manage lists, sort and triage in bulk** · Partial · Core · Shared

- **HQ** Edit names and colors, sort or reorder tasks, filter by tag or priority, then move, reschedule, prioritize, complete or delete selected tasks together.
- **HQ Bot** List creation, text search including tags and individual edits exist. Custom list management, explicit sort and filter choices, reordering and batch actions need ports.
- **Check** Rename and recolor a list, filter by tag and priority, move three tasks together and verify their order after reopening.
- **Evidence** HQ `App/Pages/Tasks/TaskListViews.swift:326` · HQ Bot `src/shared/tasks.ts:38`

<a id="w15"></a>

**W15 · Set start dates, timed deadlines and repeats** · Partial · Core · Shared

- **HQ** Schedule a start independently of the deadline, preserve time when rescheduling and choose custom or completion-based repeats.
- **HQ Bot** Task reads include starts and repeats. The editor writes a date-only deadline. Start, time and repeat controls are missing.
- **Check** Create a task starting before a timed deadline, reschedule without changing the time and complete it to check the next occurrence.
- **Evidence** HQ `Tests/Pages/TasksTriageTests.swift:152` · HQ Bot `src/shared/tasks.ts:7`

<a id="w16"></a>

**W16 · Restructure steps and review task history** · Partial · Core · Shared

- **HQ** Reorder or promote steps, duplicate or delete a task, inspect its event history and reopen work from a chronological logbook.
- **HQ Bot** Tasks supports step creation, ownership and checkboxes, and shows completed items in search. Promotion, reordering, duplicate, delete, history and grouped logbook are absent.
- **Check** Move a step, promote it, duplicate the result, delete the copy and check the original task’s event history and completion date.
- **Evidence** HQ `App/Pages/Tasks/TodoSheet.swift:434` · HQ Bot `src/components/Tasks.tsx:471`

<a id="w17"></a>

**W17 · Triage suggestions in Tasks** · Missing · Core · Shared

- **HQ** Review suggestions, dismiss, add or add and start them from Tasks. Distinguish existing work from new proposals.
- **HQ Bot** The visible Tasks workflow is manual. The task API has no suggestion or offer decisions.
- **Check** Dismiss one suggestion, save a second, start a third with a bot and verify only the accepted items become tasks.
- **Evidence** HQ `App/Pages/Tasks/TaskIdeasViews.swift:179` · HQ Bot `src/shared/tasks.ts:38`

<a id="w18"></a>

**W18 · Control automatic capture and preparation** · Missing · Core · Shared

- **HQ** Choose ask-first, automatic or disabled capture from chat, configure background preparation cadence and quiet hours, and enable preparation per task.
- **HQ Bot** The client recognizes a disabled Tasks service. It has no capture preferences or preparation controls.
- **Check** Set ask-first capture, give one task permission to prepare and verify that quiet hours are respected.
- **Evidence** HQ `App/Pages/Tasks/TodoSettingsSheet.swift:186` · HQ Bot `src/components/Tasks.tsx:209`

<a id="w19"></a>

**W19 · Continue a task conversation and review deliverables** · Partial · Core · Shared

- **HQ** Resume a linked conversation, answer a bot, inspect the task page and linked outputs, share a result or ask for changes.
- **HQ Bot** The details show status and summary text and can start a new draft containing the task ID. The linked thread, task page, output viewer and revision request path are absent.
- **Check** Open a task waiting for input, reply in its existing thread, inspect a delivered file and request changes from that same task.
- **Evidence** HQ `App/Pages/Tasks/TodoSheet.swift:570` · HQ Bot `src/components/Tasks.tsx:556`

<a id="w20"></a>

**W20 · Parse quick-entry text before saving** · Missing · Extended · Shared

- **HQ** Read dates, times, repeats, tags and priority from the title, show a parsed preview and let the user keep the literal wording.
- **HQ Bot** Quick entry passes the title to the form as typed. There is no parsing preview or choice to override parsed fields.
- **Check** Type a dated recurring task with a tag and priority. Check the parsed summary, switch back to literal text and verify both save paths.
- **Evidence** HQ `App/Pages/Tasks/NewTodoSheet.swift:72` · HQ Bot `src/components/Tasks.tsx:334`

<a id="w21"></a>

**W21 · Plan a week and narrow the list to one bot** · Partial · Core · Shared

- **HQ** Explore Upcoming by week, select a day, jump back to today, narrow a list by bot and reschedule overdue work together.
- **HQ Bot** Upcoming groups future tasks by date, and Bots groups assigned work. A navigable week strip, date selection, per-list bot filter and overdue shortcuts are missing.
- **Check** Move forward a week, pick a day and a bot, return to today and move the overdue group to tomorrow without changing timed deadlines.
- **Evidence** HQ `App/Pages/Tasks/TasksViewController.swift:780` · HQ Bot `src/components/Tasks.tsx:246`

### Goals

<a id="w22"></a>

**W22 · Track goals across tasks and bots** · Missing · Core · Shared

- **HQ** Create and find goals in Tasks, maintain why and due dates, manage ordered dated milestones and numeric progress, and link or complete contributing tasks.
- **HQ Bot** Ongoing work manages the current session’s goal and subgoals. Tasks has no shared goal list, milestone model or links to HQ goals.
- **Check** Create a goal with a target and two milestones, attach a task, advance its metric, then find the goal again outside the session.
- **Evidence** HQ `App/Pages/Tasks/TasksViewController.swift:2841` · HQ Bot `src/components/agent/Ongoing.tsx:140`

<a id="w23"></a>

**W23 · Coordinate goal teams, check-ins and plans** · Missing · Core · Shared

- **HQ** Select team bots and a lead, schedule reviews, ask for a plan, review proposed actions and undo an acceptance.
- **HQ Bot** There is no goal team, review schedule or proposal flow in the session controls or Tasks API.
- **Check** Assign a lead and helper, set a check-in, request and accept a plan, then undo it and verify its tasks.
- **Evidence** HQ `App/Pages/Goals/GoalTeamSheet.swift:297` · HQ Bot `src/components/agent/Ongoing.tsx:140`

### Kanban

<a id="w07"></a>

**W07 · Manage boards across profiles** · Partial · Core · Shared

- **HQ** Find, select, create, rename and delete boards with read-only protections, default-board protection and fallback when selection disappears.
- **HQ Bot** The shared board picker and creation form work. Board search, rename, removal and the associated fallback path are missing.
- **Check** Create and rename a board, delete it while selected, confirm fallback and deny deletion of the default board.
- **Evidence** HQ `App/Pages/Kanban/KanbanViewController.swift:1268` · HQ Bot `src/components/agent/Workspace.tsx:393`

<a id="w08"></a>

**W08 · Create and dispatch work with execution options** · Partial · Core · Shared

- **HQ** Choose assignee, starting lane, priority, skills and goal mode during creation.
- **HQ Bot** The form takes title and details and creates blocked work. Priority and assignment can be edited afterward. Initial routing, skills and goal mode are absent.
- **Check** Create a ready item with an assignee, skill and priority, then confirm its state from another client.
- **Evidence** HQ `App/Pages/Kanban/NewTaskSheet.swift:245` · HQ Bot `src/components/agent/Workspace.tsx:496`

<a id="w09"></a>

**W09 · Move, recover and retire work** · Partial · Core · Shared

- **HQ** Move between allowed stages, assign work, comment with requeue, reclaim a task and delete where permitted.
- **HQ Bot** Editing, assignment, commenting, block, unblock, complete and archive exist. General moves, requeue with a comment, reclaim and delete need coverage.
- **Check** Move a task to a valid stage, reclaim a stuck assignment, requeue with feedback and distinguish archive from deletion.
- **Evidence** HQ `App/Pages/Kanban/KanbanViewController.swift:1177` · HQ Bot `src/components/agent/Task.tsx:198`

<a id="w10"></a>

**W10 · Follow dependencies, activity and live logs** · Partial · Core · Shared

- **HQ** See waiting and dependent work, follow linked tasks, inspect activity, runs and live logs. Board events refresh work and counts.
- **HQ Bot** Task details list comments and run summaries. The board exposes manual refresh and a 500-item limit. Dependency navigation, a live log and event-driven board updates are missing.
- **Check** Open a blocked task, follow its dependency, complete it from another client and check stage, counts, activity and log updates.
- **Evidence** HQ `App/Pages/Kanban/KanbanTaskSheet.swift:648` · HQ Bot `src/components/agent/Task.tsx:254`

<a id="w11"></a>

**W11 · Attach evidence to a card** · Missing · Core · Shared

- **HQ** Choose photos or files and upload them to a task for later inspection.
- **HQ Bot** The task sheet supports text comments and run records with no task attachment controls.
- **Check** Attach an image and a document, reopen the task on a second client and retrieve both.
- **Evidence** HQ `App/Pages/Kanban/KanbanTaskAttachments.swift:16` · HQ Bot `src/components/agent/Task.tsx:198`

<a id="w12"></a>

**W12 · Request an effort estimate for a card** · Missing · Extended · Shared

- **HQ** Ask a model to estimate work from the open card and read the answer there. A delayed result stays associated with its own task.
- **HQ Bot** The card has editing, assignment and state actions. An estimate action and result are missing.
- **Check** Request an estimate, open a linked card before the response arrives and verify the result stays with the original work item.
- **Evidence** HQ `App/Pages/Kanban/KanbanTaskSheet.swift:329` · HQ Bot `src/components/agent/Task.tsx:198`

### Jobs

<a id="w01"></a>

**W01 · Find, pause, resume and remove a job** · Present · Core · Shared

- **HQ** Search schedules, inspect state and pause, resume or delete a job.
- **HQ Bot** The profile Jobs list supports state filters, search, next and last run fields and confirmed management actions.
- **Check** Search for a job, pause and resume it, then confirm deletion and reopen the list.
- **Evidence** HQ `App/Pages/Jobs/JobsViewController.swift:608` · HQ Bot `src/components/Jobs.tsx:105`

<a id="w02"></a>

**W02 · Build and edit schedules** · Partial · Core · Shared

- **HQ** Pick a bot, build a schedule with frequency controls, choose result delivery and a model when available, then edit the saved job.
- **HQ Bot** Creation takes a name, prompt and schedule expression in the current profile. Delivery is displayed on existing jobs. Editing, structured timing and destination or model selection are missing.
- **Check** Create a weekly job with a delivery target and model, reopen it and change the time without losing its identity or history.
- **Evidence** HQ `App/Pages/Jobs/JobEditorView.swift:41` · HQ Bot `src/components/Jobs.tsx:191`

<a id="w03"></a>

**W03 · Start from a blueprint** · Missing · Extended · Shared

- **HQ** Browse job blueprints, fill their custom fields and create a configured schedule.
- **HQ Bot** New job has one generic form.
- **Check** Choose a blueprint with required fields, complete it and inspect the saved prompt and schedule.
- **Evidence** HQ `App/Pages/Jobs/JobsViewController.swift:399` · HQ Bot `src/components/Jobs.tsx:191`

<a id="w04"></a>

**W04 · Run on demand and inspect past results** · Partial · Core · Shared

- **HQ** Run immediately at creation or later, browse individual runs and open a run session or saved output.
- **HQ Bot** The details show the most recent run time, status and error. Manual execution, history and per-run navigation are absent.
- **Check** Run a paused job on demand, compare two results and follow each run back to the correct output.
- **Evidence** HQ `App/Pages/Jobs/JobEditorView.swift:681` · HQ Bot `src/components/Jobs.tsx:309`

<a id="w05"></a>

**W05 · Track jobs across bots and resolve issues** · Partial · Core · Shared

- **HQ** Change bot scope, surface overdue jobs, react to cron changes and dismiss an issue.
- **HQ Bot** The list is bound to one profile and exposes status and manual refresh. Cross-bot triage, overdue badges and issue dismissal need work.
- **Check** Trigger an overdue job in a second bot, find it from the combined list, dismiss its issue and check the badge after refresh.
- **Evidence** HQ `App/Pages/Jobs/JobsViewController.swift:187` · HQ Bot `src/components/Jobs.tsx:99`

<a id="w06"></a>

**W06 · Read scheduled deliveries in Inbox** · Partial · Core · Shared

- **HQ** Filter all or unread deliveries, open a delivery and mark it read on open, or change read state manually.
- **HQ Bot** Inbox shows up to 200 results with filters, session links and manual read toggles. The open action has no explicit mark-read call.
- **Check** Open an unread delivery, return to Inbox, verify the unread count fell, then mark it unread and reload.
- **Evidence** HQ `App/Pages/Jobs/CronInboxViewController.swift:43` · HQ Bot `src/components/agent/Projects.tsx:27`

### Tiles

<a id="w24"></a>

**W24 · Organize dashboard pages and pins** · Present · Core · Shared

- **HQ** Create or rename pages, move pins between pages, reorder, change size and unpin items.
- **HQ Bot** Tiles supports page management, tile editing and reordering, pinning from chat, files and web links, and jumping to the source chat.
- **Check** Pin a chat file, move it to a new page, resize and reorder it, reopen the dashboard and check its source conversation.
- **Evidence** HQ `App/Pages/Artifacts/ArtifactsViewController.swift:1695` · HQ Bot `src/components/Tiles.tsx:119`

<a id="w25"></a>

**W25 · Generate, revise and duplicate a tile** · Partial · Core · Shared

- **HQ** Ask a bot to make a tile, track work in progress, restore pending work, then request changes or generate a duplicate with variations.
- **HQ Bot** Ask a Bot opens a draft requesting an attachment for manual pinning. Edit changes title, size and page. The creation lifecycle and content revision or duplication are missing.
- **Check** Request a new tile, reopen HQ while it is being made, verify that it appears, then ask for a variation while preserving the original.
- **Evidence** HQ `App/Pages/Artifacts/NewTile.swift:346` · HQ Bot `src/components/TileEditor.tsx:123`

<a id="w26"></a>

**W26 · Interact with a live tile** · Partial · Core · Shared

- **HQ** Live tiles can refresh and send a button action to the owning bot.
- **HQ Bot** The isolated preview supports timed static refresh but strips active elements. There is no trusted path for a tile action to reach its bot.
- **Check** Open a trusted tile, trigger a button, confirm only its owner receives the action and verify refreshed content. Check that an untrusted attachment stays inert.
- **Evidence** HQ `App/Pages/Artifacts/LiveTiles.swift:382` · HQ Bot `src/components/TilePreview.tsx:8`

<a id="w27"></a>

**W27 · Schedule updates and recover failures** · Partial · Core · Shared

- **HQ** Attach a job, choose cadence and model, update now, pause or resume a tile or whole page, inspect a failed run and ask a bot to fix it.
- **HQ Bot** An existing job ID links to the profile’s Jobs list. Creation explicitly asks for no scheduling. Job-specific controls, page actions and recovery are absent.
- **Check** Schedule a tile, pause and resume its page, force an update, follow the failed run and retry it.
- **Evidence** HQ `App/Pages/Artifacts/TileUpdates.swift:223` · HQ Bot `src/components/Tiles.tsx:131`

<a id="w28"></a>

**W28 · Browse versions, roll back and share a snapshot** · Missing · Core · Shared

- **HQ** Inspect older versions and their previews, confirm rollback and share a tile as an image.
- **HQ Bot** The dashboard retains native metadata, but its action menu offers no version viewer, restore or image export.
- **Check** Inspect two earlier versions, restore one, check the live tile and export the restored image.
- **Evidence** HQ `App/Pages/Artifacts/TileVersionsSheet.swift:132` · HQ Bot `tests/tiles.test.ts:77`

<a id="w29"></a>

**W29 · Personalize pages and discover tile ideas** · Partial · Extended · Shared

- **HQ** Choose page icons, reorder pages with drag or menu actions and browse suggestions ranked for the selected bot.
- **HQ Bot** Page options support rename and removal. Tile creation takes a free-form request. Page icons, page order and ranked ideas are missing.
- **Check** Change an icon, reorder two custom pages, relaunch and verify the order. Switch bots and inspect suggested tiles.
- **Evidence** HQ `App/Pages/Artifacts/DashboardPagesBar.swift:157` · HQ Bot `src/components/Tiles.tsx:214`

### Files

<a id="w30"></a>

**W30 · Browse the artifact library across conversations** · Partial · Core · Shared

- **HQ** Search and filter the library by bot and kind, browse images and dated results, open or share items, jump to the originating chat and pin to Tiles.
- **HQ Bot** Files searches attachments and file links in loaded chats for one bot. It lacks a cross-bot library independent of opened conversations and direct library actions for sharing, locating and pinning.
- **Check** Without opening the source thread, locate an older image and document from different bots, pin one and follow it to its chat.
- **Evidence** HQ `App/Pages/Artifacts/ArtifactsViewController.swift:16` · HQ Bot `src/components/WorkspaceFiles.tsx:29`

<a id="w31"></a>

**W31 · Browse the bot’s actual working directory** · Missing · Core · Shared

- **HQ** Choose a host folder or use the chat’s folder, switch bots, navigate nested folders, preview and share files or copy their paths.
- **HQ Bot** Files is a chat attachment index. It has no host directory listing, working root selector or folder navigation.
- **Check** Choose a folder containing a file never sent in chat, open a subfolder, inspect that file and return to the chat’s folder.
- **Evidence** HQ `App/Pages/More/Workspace/MoreWorkspacePages.swift:437` · HQ Bot `src/components/WorkspaceFiles.tsx:29`

<a id="w32"></a>

**W32 · Review repository changes and per-file diffs** · Missing · Core · Shared

- **HQ** Detect the repository for a selected directory, browse changed paths and inspect the diff for one file.
- **HQ Bot** Session file checkpoints exist. There is no Changes destination or repository diff viewer.
- **Check** Choose a nested repository folder, inspect a changed file and a deletion, then choose a directory outside Git and verify the fallback.
- **Evidence** HQ `App/Pages/More/Workspace/MoreWorkspacePages.swift:13` · HQ Bot `src/workspace.ts:15`

<a id="w33"></a>

**W33 · Follow linked notes and inspect spreadsheets** · Partial · Core · Mac

- **HQ** Follow linked notes and heading fragments. Mac also displays workbook sheets and delimited data in a searchable, sortable, copyable table with a fallback viewer.
- **HQ Bot** The basic media and text preview can fall back to Finder. It lacks linked-note navigation and an in-app workbook table.
- **Check** Follow a relative note link to its target heading and navigate back. Open a two-sheet workbook, change sheets, sort, find and copy cells.
- **Evidence** HQ `App/Pages/Artifacts/ArtifactLinkedNotes.swift:21` · HQ Bot `electron/files.ts:108`

<a id="w34"></a>

**W34 · Manage repeated and hidden artifacts** · Partial · Extended · Shared

- **HQ** Aggregate repeated file mentions with counts. Hide an artifact for one bot across chats and remove its associated pin without deleting the source file.
- **HQ Bot** The chat index keeps the latest occurrence for each path. Repeat counts, persistent per-bot hiding and linked pin cleanup are absent.
- **Check** Reference one file from several chats, verify its count, hide it and check that it disappears from that bot’s library and pins only.
- **Evidence** HQ `Tests/Pages/ArtifactRepeatsTests.swift:45` · HQ Bot `src/components/WorkspaceFiles.tsx:46`

<a id="w35"></a>

**W35 · Ask about an open artifact** · Missing · Core · Shared

- **HQ** Send a contextual question from a text or HTML viewer when a conversation is available, while omitting the composer for read-only pages.
- **HQ Bot** The preview can show media and plain text or reveal the file in Finder. It has no artifact-aware prompt field.
- **Check** Ask about a file while viewing it, verify the correct bot and file context and check the same page under read-only access.
- **Evidence** HQ `App/Pages/Artifacts/ArtifactTextViewController.swift:435` · HQ Bot `src/components/Details.tsx:174`

### Projects

<a id="w36"></a>

**W36 · Organize project conversations and defaults** · Partial · Core · Shared

- **HQ** Keep chats and pins local to a project, search its chats, auto-move quiet chats to Done, customize the icon and color, and choose bot, model and reasoning defaults for new chats.
- **HQ Bot** Projects can create, edit, activate, archive, link folders and open project chats. Its flat list lacks local pins, project chat search, Done rules, visual identity and project-specific chat defaults.
- **Check** Set a project’s default bot and model, start a chat there, pin it locally, search for it and verify that another project keeps its own defaults.
- **Evidence** HQ `App/Sessions/ProjectPage.swift:524` · HQ Bot `src/components/agent/Projects.tsx:86`

<a id="w37"></a>

**W37 · Follow branches and pull requests from project chats** · Missing · Core · Shared

- **HQ** Select a coding repository, show branches, pull request status, checks and diff size, filter by state, start a CI fix or merge an eligible request.
- **HQ Bot** Project folders can be linked and marked primary. The conversation list flattens repository groups and offers no pull request state or actions.
- **Check** Use a test repository with one failing and one ready request. Follow the failing check into a fix and verify merge confirmation and project Done behavior.
- **Evidence** HQ `App/Sessions/ProjectSettingsPage.swift:113` · HQ Bot `src/components/agent/Projects.tsx:93`

### Subagents

<a id="w38"></a>

**W38 · Monitor the gateway-wide Spawn Tree** · Partial · Core · Shared

- **HQ** Follow live workers grouped by bot and chat, see status totals, model, tools, time and paused gateway state, then open the source chat or copy the task.
- **HQ Bot** Activity lists, tails, steers and interrupts workers for one session. Cross-bot grouping, hierarchy, status totals and navigation from a gateway overview are absent.
- **Check** Run workers in two bot conversations, compare them in one view, follow a child task to its chat and observe completion without changing the selected bot manually.
- **Evidence** HQ `App/Pages/More/SpawnTree/SpawnTreePage.swift:103` · HQ Bot `src/components/agent/Conversation.tsx:355`

### Insights

<a id="w39"></a>

**W39 · Inspect gateway health and maintain Hermes** · Partial · Core · Shared

- **HQ** Command Center combines gateway, Hermes version, active sessions, messaging health and logs with update checks, confirmed restart or update and maintenance output.
- **HQ Bot** System shows version, gateway status, setup, diagnostics and logs. The combined live status and dedicated Hermes update, restart and output workflow are missing.
- **Check** Compare status and connected channel counts with a test gateway. Check for an update, confirm a test restart and verify progress, logs and reconnection.
- **Evidence** HQ `App/Pages/More/CommandCenter/StatusDashboard.swift:240` · HQ Bot `src/components/agent/Features.tsx:669`

<a id="w40"></a>

**W40 · Compare usage across the whole gateway** · Partial · Core · Shared

- **HQ** See all bots together over 7, 30 or 90 days, chart tokens or sessions and inspect model breakdowns, estimates and busiest day.
- **HQ Bot** Usage analytics has periods, daily charts, totals, model, skill and tool views. It requests the selected profile’s history. A gateway-wide rollup and busiest-day summary are missing.
- **Check** Run work under two profiles, verify the combined daily totals against native HQ for each period and inspect the busiest date.
- **Evidence** HQ `App/Pages/More/CommandCenter/UsageDashboard.swift:77` · HQ Bot `src/components/agent/Diagnostics.tsx:101`

<a id="w41"></a>

**W41 · Explore skills and memory on Star Map** · Partial · Extended · Shared

- **HQ** Switch between an interactive map and list, filter skills, inspect a node’s details and usage, and expand memory cards.
- **HQ Bot** Memory has searchable notes and a learning history listing memory and skill entries. Star Map, node selection and its filters are absent.
- **Check** Switch between the map and list, filter to a skill, inspect usage and expand a related memory entry.
- **Evidence** HQ `App/Pages/More/StarMap/StarMapPage.swift:68` · HQ Bot `src/components/agent/Workspace.tsx:83`

### Sessions

<a id="w42"></a>

**W42 · Import external coding conversations** · Missing · Core · Shared

- **HQ** Select Claude Code or Codex, search external history, preview turns, select a destination bot and import. Reopening an imported chat avoids creating a duplicate.
- **HQ Bot** The session drawer lists existing Hermes chats. There is no foreign history browser, preview or import flow.
- **Check** Preview and import a fixture from each source into the selected bot, reopen the same source and verify that it resolves to one Hermes chat.
- **Evidence** HQ `App/Pages/More/ImportSessions/ImportSessionsPage.swift:72` · HQ Bot `src/components/SessionDrawer.tsx:8`

[Back to the inventory](#how-to-use-this-inventory)

## Live tools

[Browser, computer and terminal](#browser-computer-and-terminal) · [Audio and calls](#audio-and-calls)

### Browser, computer and terminal

<a id="m50"></a>

**M50 · Browse beside chat and ask about a link** · Present · Core · Shared

- **HQ** Open a browser pane from the toolbar, use multiple tabs, navigate and bring the current address into the composer.
- **HQ Bot** The isolated guest engine, tabs, navigation, search and Ask action cover this narrow flow. Keep it while adding collaboration.
- **Check** Open two pages, switch tabs, use Ask and confirm the intended page title and URL reach the correct draft.
- **Evidence** HQ `App/Browser/PreviewTab.swift:5` · HQ Bot `src/components/BrowserPane.tsx:108`

<a id="m51"></a>

**M51 · Persist and reopen browser workspaces** · Partial · Core · Shared

- **HQ** Keep sign-ins scoped to an account, pins by profile, restorable tabs and active page by chat. Support detached Mac viewing and link-opening preferences.
- **HQ Bot** Tabs share an in-memory session within one chat. Restoration, deliberate sign-in persistence, profile pins and pop-out need a privacy-aware migration.
- **Check** Pin a page, sign in with a test account, restart, switch gateways and verify restored tabs and cookies stay inside the intended account.
- **Evidence** HQ `App/Browser/PreviewWorkspace.swift:41` · HQ Bot `electron/browser.ts:10`

<a id="m52"></a>

**M52 · Collaborate on the same live page** · Missing · Core · Shared

- **HQ** A gateway can open, close, read, navigate, act on and annotate the live preview tab, with visible highlights and scoped requests.
- **HQ Bot** Ask inserts page context in text. No implementation of the shared preview command bridge found.
- **Check** Ask a bot to read a selected test page and highlight a control. Switch chats mid-action and confirm the other tab is untouched.
- **Evidence** HQ `App/Browser/PreviewTab.swift:7` · HQ Bot `src/components/BrowserPane.tsx:108`

<a id="m53"></a>

**M53 · Private app previews** · Missing · Extended · Service

- **HQ** Resolve preview addresses on the connected host, including local addresses reached through supported forwarding, with teardown and error handling.
- **HQ Bot** Local desktop browsing exists. No equivalent route for a remote gateway’s private preview server found.
- **Check** Open a fixture web app on a remote loopback address. Switch accounts, invalidate the old route and handle an unavailable host.
- **Evidence** HQ `App/Browser/PreviewReach.swift:37` · HQ Bot `src/shared/browser.ts:1`

<a id="m54"></a>

**M54 · Protected browser autofill** · Missing · Extended · Service

- **HQ** Match the page origin to 1Password or Hermes Vault logins. Bind a chosen fill to the same document and invalidate it on navigation.
- **HQ Bot** No matching login picker or document-bound fill integration found in the browser.
- **Check** With dummy credentials change documents after selection. Refuse the stale fill and ensure no secret enters chat or logs.
- **Evidence** HQ `App/Browser/PreviewVault.swift:4` · HQ Bot `electron/browser.ts:10`

<a id="m55"></a>

**M55 · Watch Browser and take control** · Missing · Core · Service

- **HQ** Discover the browser the bot actually runs, watch its stream, select tabs, respond to dialogs, take over for manual input and return control.
- **HQ Bot** The embedded browser and remote computer screen are separate implementations. No dedicated watched-browser stream found.
- **Check** Start browser work on a test bot, join its exact tab, take over a form, return control and reconnect after the session ends.
- **Evidence** HQ `App/Browser/BrowserViewerController.swift:146` · HQ Bot `src/components/BrowserPane.tsx:74`

<a id="m56"></a>

**M56 · Select and refresh the browser profile** · Missing · Extended · Service

- **HQ** For supported plugins select bot-owned or copied Chrome profiles, refresh sign-ins, change visible window mode and confirm transfer of browser management.
- **HQ Bot** No bot browser profile picker or refresh workflow found. The user-facing embedded browser has its own storage.
- **Check** Change one bot’s browser profile, refresh its sign-in, check an older plugin and decline a management transfer.
- **Evidence** HQ `App/Browser/BrowserChoiceController.swift:4` · HQ Bot `src/shared/agent.ts:208`

<a id="m57"></a>

**M57 · Watch the bot’s computer and take control** · Present · Core · Service

- **HQ** View a bot’s screen, take the input lease and hand it back.
- **HQ Bot** A remote display relay, viewer and take or give control actions exist for supported profiles.
- **Check** Connect a test display, take and return control, open a second viewer and verify the first cannot continue typing after lease loss.
- **Evidence** HQ `App/Screen/ScreenViewerController.swift:80` · HQ Bot `src/components/Screen.tsx:107`

<a id="m58"></a>

**M58 · Advanced display controls and screenshots** · Partial · Extended · Service

- **HQ** Setup guidance, fit, special keys, input modes, lost-control recovery, latest images, step screenshots, zoom and expired-image handling.
- **HQ Bot** The viewer supports reconnection and input ownership. Verify advanced input, contested control and screenshot history alongside each tool step.
- **Check** Lose the lease, recover it with consent, send a modifier combination and review a previous step after its image expires.
- **Evidence** HQ `App/Screen/ScreenControlBar.swift:7` · HQ Bot `src/components/Screen.tsx:120`

<a id="m59"></a>

**M59 · General terminal on the bot’s computer** · Missing · Core · Service

- **HQ** Open a shell for the selected computer with opt-in, device lock, add-on checks, background privacy and per-computer permissions.
- **HQ Bot** A local terminal runs approved Hermes CLI commands and setup wizards. No general remote terminal connection or device unlock flow found.
- **Check** Decline setup, enable it for one computer only, unlock and return after backgrounding. Confirm another gateway inherits no permission.
- **Evidence** HQ `App/Terminal/TerminalViewController.swift:1` · HQ Bot `electron/terminal.ts:85`

<a id="m60"></a>

**M60 · Persistent terminal sessions and controls** · Missing · Extended · Service

- **HQ** Manage shell tabs, reconnect during retention, start or end a shell, clear, copy, review multiline paste, send special keys and choose a font.
- **HQ Bot** Existing terminal presentation and process lifecycle are tied to a local CLI action.
- **Check** Create two remote shells, leave and reattach, check multiline paste confirmation, end one shell and verify the other survives.
- **Evidence** HQ `App/Terminal/TerminalViewController.swift:5` · HQ Bot `electron/terminal.ts:128`

### Audio and calls

<a id="m41"></a>

**M41 · Live dictation and transcription choices** · Partial · Core · Shared

- **HQ** Dictation, live partial words, supported on-device recognition, optional Parakeet model and gateway transcription with availability checks.
- **HQ Bot** Microphone selection and recording to local Hermes transcription exist. Verify live partial text, provider choice, fallback and cancellation. The transcription provider selector appears in the tested schema only after a provider is configured.
- **Check** Dictate into an existing draft, change microphone, interrupt or deny access and retry offline without losing text.
- **Evidence** HQ `HermesKit/Voice/DictationRecorder.swift:1` · HQ Bot `src/components/Composer.tsx:152`

<a id="m42"></a>

**M42 · Voice notes as messages** · Missing · Core · Shared

- **HQ** Record, slide to cancel or lock, support accessible recording, preview, upload the audio, preserve transcript and waveform, replay and change speed.
- **HQ Bot** The recording workflow produces text. No complete send-and-replay memo path located.
- **Check** Cancel a recording, lock the next one, preview it, send through a reconnect and replay from another client at a different speed.
- **Evidence** HQ `HermesKit/Voice/MemoGesture.swift:46` · HQ Bot `src/voice.ts:27`

<a id="m43"></a>

**M43 · Speech synthesis and playback** · Partial · Core · Shared

- **HQ** Gateway speech clips and device voices, voice selection, samples, playback control, text cleanup, routing and audio interruptions.
- **HQ Bot** Local speech synthesis, bot voice and speed exist. Connect configured speech providers and verify sample, device fallback and interruption handling.
- **Check** Choose different voices for two bots, preview, play a long reply and switch outputs without overlapping audio.
- **Evidence** HQ `HermesKit/Voice/VoiceGateway.swift:24` · HQ Bot `src/voice.ts:4`

<a id="m44"></a>

**M44 · Hands-free Talk and prompts** · Partial · Core · Shared

- **HQ** Turn detection and echo handling, stop words, mute, spoken replies, interruption, voice questions, minimization and transcript continuity.
- **HQ Bot** A record, transcribe, send and speak loop pauses on prompts. Finish voice answers, interruption rules, minimized state and restoration.
- **Check** Speak multiple turns, interrupt speech, answer an allowed clarification, mute and return to the transcript with each message once.
- **Evidence** HQ `HermesKit/Voice/TalkLoop.swift:9` · HQ Bot `src/components/Voice.tsx:10`

<a id="m45"></a>

**M45 · Realtime voice and delegation** · Missing · Extended · Service

- **HQ** Supported realtime providers including GPT-Live and Grok Live, live voice samples, temporary session credentials, bidirectional audio, agent delegation and session records.
- **HQ Bot** No equivalent realtime provider session or voice-to-agent handoff found.
- **Check** Connect a configured provider, interrupt audio, delegate one task, reconnect and review the resulting chat record.
- **Evidence** HQ `HermesKit/Voice/GrokLiveVoice.swift:1` · HQ Bot `src/components/Voice.tsx:10`

<a id="m46"></a>

**M46 · Voice diagnostics and sound feedback** · Partial · Extended · Shared

- **HQ** Voice readiness, diagnostics, audio-session arbitration and connection or completion cues.
- **HQ Bot** Microphone, transcription and playback errors surface locally. Match provider diagnostics, route conflicts and feedback controls where enabled.
- **Check** Simulate a missing voice provider, denied microphone and an interrupted recording. Check recovery instructions and muted cues.
- **Evidence** HQ `HermesKit/Voice/VoiceDiagnosticsFacts.swift:1` · HQ Bot `src/components/Voice.tsx:29`

<a id="m47"></a>

**M47 · Phone service provisioning** · Missing · Extended · Service

- **HQ** Samplehost setup and readiness checks for account, number, resources and voice settings with guided repair.
- **HQ Bot** Generic Hermes voice settings provide no equivalent phone provisioning workflow.
- **Check** Use a test configuration to detect missing resources, exercise repair and verify the selected number without placing a real call.
- **Evidence** HQ `App/PhoneCalls/PhoneSettingsModel.swift:100` · HQ Bot `src/shared/agent.ts:416`

<a id="m48"></a>

**M48 · Review and supervise bot calls** · Missing · Extended · Service

- **HQ** Review a proposed destination and purpose before starting. Track call state, live transcript and questions, give instructions and hang up.
- **HQ Bot** The chat audio loop has no telephone proposal or call controller.
- **Check** With a simulated provider reject a proposal, approve a separate one, answer a request, interrupt it and verify the call ends once.
- **Evidence** HQ `App/PhoneCalls/PhoneCallController.swift:25` · HQ Bot `src/components/Voice.tsx:10`

<a id="m49"></a>

**M49 · Call results and history** · Missing · Extended · Service

- **HQ** Deliver a result card to its originating chat. Review transcript and outcome, restore pending delivery, delete selected or all local history.
- **HQ Bot** No telephone transcript, history or result-card path located.
- **Check** Simulate disconnection at completion, reopen the originating thread, verify a single result and remove the saved record.
- **Evidence** HQ `App/PhoneCalls/PhoneChatCards.swift:3` · HQ Bot `src/components/Message.tsx:1`

[Back to the inventory](#how-to-use-this-inventory)

## Settings and extensions

[Settings](#settings) · [Appearance](#appearance) · [Chat preferences](#chat-preferences) · [Interaction preferences](#interaction-preferences) · [Models](#models) · [Delegation](#delegation) · [Providers](#providers) · [Hermes settings](#hermes-settings) · [Proactivity](#proactivity) · [Capabilities](#capabilities) · [Apps](#apps) · [Messaging](#messaging) · [Passwords](#passwords) · [Shopping](#shopping) · [Travel](#travel) · [Support](#support)

### Settings

<a id="s01"></a>

**S01 · Find a setting and return to it** · Partial · Core · Shared

- **HQ** Availability changes with gateway capabilities and platform. Search routes and restored settings use stable destination IDs. Chat links can reveal the exact control.
- **HQ Bot** Search reaches app categories, agent pages and individual Hermes fields. Several native destinations and local row links are absent.
- **Check** Find a nested chat setting, reopen it after relaunch and repeat when the gateway is unavailable.
- **Evidence** HQ `App/Settings/SettingsDirectory.swift:40` · HQ Bot `src/components/Search.tsx:179`

<a id="s02"></a>

**S02 · Edit the right bot and handle stale writes** · Present · Core · Shared

- **HQ** A bot-specific store keeps writes on their original profile when switching between model or advanced settings.
- **HQ Bot** The Agent profile selector, unsaved-change prompt, per-profile config requests and revision checks cover this workflow.
- **Check** Stage changes for bot A, switch to B, discard, then save from A after an external edit. Verify the conflict and both stored profiles.
- **Evidence** HQ `App/Settings/Config/SettingsBotScope.swift:5` · HQ Bot `src/components/agent/AgentHub.tsx:160`

<a id="s03"></a>

**S03 · Sync choices and libraries across clients** · Missing · Core · Shared

- **HQ** Settings and library documents merge per key across devices. Saved prompts, word fixes, favorites, presets and account-specific choices travel. Device layout, backgrounds and sign-ins stay local.
- **HQ Bot** App preferences use local persistence. Shared Hermes configuration covers a different set of data. No HQ settings and library merge was found.
- **Check** Change theme on one client and save a prompt on another while offline. Reconnect both and verify both edits survive without changing local pane sizes or crossing accounts.
- **Evidence** HQ `HermesKit/Settings/SettingsSync.swift:14` · HQ Bot `src/store.ts:124`

<a id="s04"></a>

**S04 · Export, import and reset settings** · Partial · Core · Shared

- **HQ** Export gateway settings without keys, passwords or tokens. Preview imports and confirm tool removal separately. Reset settings while keeping keys, bots and chats.
- **HQ Bot** System links to Hermes backup commands. No equivalent HQ file import, secret filtering or scoped reset flow was found.
- **Check** Export a test profile with dummy credentials, check the file, cancel an import that clears tools and confirm keys, bots and chats survive a test reset.
- **Evidence** HQ `App/Settings/BackupResetPage.swift:90` · HQ Bot `src/components/agent/Features.tsx:746`

### Appearance

<a id="s05"></a>

**S05 · Theme, contrast, scale, density and reset** · Partial · Extended · Shared

- **HQ** Choose the available native or desktop look, theme, light or dark mode, density, UI scale and high contrast. Supported looks expose corners and Mac window transparency. Appearance can be reset independently.
- **HQ Bot** System, Light, Dark, accent, compact sidebar and Electron zoom exist. The broader appearance controls and independent reset are missing.
- **Check** Set a high-contrast theme, increase scale and change density. Relaunch, reset appearance and verify chat preferences survive.
- **Evidence** HQ `App/Settings/Appearance/AppearancePage.swift:165` · HQ Bot `src/components/Settings.tsx:106`

<a id="s06"></a>

**S06 · Personalize bubbles and backgrounds** · Missing · Extended · Shared

- **HQ** Choose chat and composer styling, message color and bubble treatment. Customize app and chat backgrounds independently with inheritance, wash and blur.
- **HQ Bot** Bubble styling follows the shared stylesheet. Accent choice does not expose these independent controls.
- **Check** Override one chat background, adjust blur and message color, then restore the app background and check legibility in both modes.
- **Evidence** HQ `App/Settings/Theme/ThemeSettingsView.swift:301` · HQ Bot `src/chat.css:92`

<a id="s07"></a>

**S07 · Customize activity indicators, top edge and app icon** · Missing · Extended · Shared

- **HQ** Choose the thinking bar and working ring, available top-edge treatments and alternate app icons on supported devices.
- **HQ Bot** The typing indicator and app appearance controls have no corresponding preferences.
- **Check** Change a supported icon, run a tool with the working ring on and off, then relaunch and verify the chosen look.
- **Evidence** HQ `App/Settings/Appearance/AppearancePage.swift:337` · HQ Bot `src/components/TypingRow.tsx:20`

### Chat preferences

<a id="s08"></a>

**S08 · Choose where tool calls appear and what stays** · Partial · Core · Shared

- **HQ** Rows, One Line, At the Bottom, Bubbles and In Header control live steps. Keep or Hide controls completed work separately. Hidden runs keep failures accessible and allow an individual run to be revealed.
- **HQ Bot** The typing row, folded steps and inspector cover common use. The global Show tool steps switch leaves out the other placements and independent after-reply preference.
- **Check** Run a multi-tool reply and a failing call in each placement. Hide completed work, then reveal a single reply’s steps. Reopen a single hidden run and check how failures appear.
- **Evidence** HQ `HermesKit/Activity/ToolCallSettings.swift:28` · HQ Bot `src/components/TypingRow.tsx:20`

<a id="s09"></a>

**S09 · Choose file change summaries and reactions** · Missing · Core · Shared

- **HQ** Display the per-reply files changed card folded, expanded or off. Message reactions have a separate switch.
- **HQ Bot** General includes a tool-step toggle. There is no equivalent file-change display policy or reaction preference.
- **Check** Edit two files in a fixture run, compare all three states and verify reaction visibility is independent.
- **Evidence** HQ `App/Settings/ChatSettingsPage.swift:147` · HQ Bot `src/components/Settings.tsx:165`

<a id="s10"></a>

**S10 · Customize composer, toolbar and link handling** · Partial · Extended · Shared

- **HQ** Choose Compact or Classic composer, show a file browser shortcut or other chats at the top, and select how links open from installed browser choices.
- **HQ Bot** The composer, other sessions and embedded browser are available. The placement and style switches and per-app external link destination are absent.
- **Check** Turn on the other-chat strip, switch composer style and route a link to a chosen browser while keeping the draft.
- **Evidence** HQ `App/Settings/ChatSettingsPage.swift:208` · HQ Bot `src/components/Chat.tsx:216`

<a id="s11"></a>

**S11 · Set the default for sending while busy** · Partial · Core · Shared

- **HQ** Auto, Steer and Queue let users choose how a second instruction reaches an active run.
- **HQ Bot** Sends during runs support queueing and steering an admitted prompt. A matching persisted three-way app policy was not found. Check any installed Hermes busy-input setting separately.
- **Check** Select each policy and send a second message during an active tool call. Verify which run receives it and that no message is duplicated.
- **Evidence** HQ `App/Settings/AppPreferences.swift:286` · HQ Bot `src/store.ts:791`

<a id="s12"></a>

**S12 · Control startup, project prompts, splash and tips** · Partial · Extended · Shared

- **HQ** Select fresh chat or reopen last chat where available, ask for a project on new chats and show or hide the intro and in-app tips.
- **HQ Bot** Active-room restoration, new chat and suggestions exist. No corresponding launch, prompt-for-project, splash or tips switches were found.
- **Check** Relaunch with each startup choice and make a new chat with project prompting enabled. Cancel the picker and verify the old draft survives.
- **Evidence** HQ `App/Settings/ChatSettingsPage.swift:189` · HQ Bot `src/store.ts:394`

<a id="s13"></a>

**S13 · Configure Mac new-chat shortcut and Share Menu shortcut** · Missing · Extended · Mac

- **HQ** Choose what Command-N opens and set its default bot and project. Open Mac Share Menu settings from the app.
- **HQ Bot** Command-N creates a bot and Shift-Command-N starts a chat. No configurable routing or shortcut to Share Menu settings was found.
- **Check** Assign a bot and project to Command-N, test with another bot active and verify the shortcut degrades safely after that project is removed.
- **Evidence** HQ `App/Settings/ChatSettingsPage.swift:380` · HQ Bot `electron/main.ts:251`

<a id="s14"></a>

**S14 · Choose mobile gestures, side button bot and camera defaults** · Missing · Platform · iOS

- **HQ** Route the edge swipe and tab to Chats, Side Question, Threads, Browser or Off. Set quick thinking swipe, Action Button or Shortcuts bot and camera flash memory.
- **HQ Bot** Electron exposes a sessions drawer. Native gesture preferences, system shortcuts and camera defaults require the mobile client.
- **Check** On iPhone switch the edge destination, tap the edge tab, test the shortcut with Ask Every Time and reopen the camera after changing flash.
- **Evidence** HQ `App/Settings/AppPreferences.swift:405` · HQ Bot `src/components/SessionDrawer.tsx:126`

<a id="s15"></a>

**S15 · Set a device attachment ceiling** · Partial · Core · Shared

- **HQ** Largest Attachment is an app limit on this device, including when the control appears inside gateway Chat Behavior.
- **HQ Bot** The file picker and paste path enforce fixed 100 MB and 25 MB ceilings respectively. The user cannot choose a smaller shared app ceiling.
- **Check** Set a lower attachment limit, choose and paste files either side of it, and verify another client keeps its own limit.
- **Evidence** HQ `App/Settings/ChatSettingsPage.swift:357` · HQ Bot `electron/files.ts:28`

### Interaction preferences

<a id="m71"></a>

**M71 · Completion cues, haptics and dictation shortcuts** · Partial · Extended · Shared

- **HQ** Adjust completion sounds, mobile feedback and the local keyboard combination for dictation independently of Hermes configuration.
- **HQ Bot** Audio preferences exist. Check dedicated completion sound selection, platform feedback and configurable dictation hotkeys.
- **Check** Change the dictation key, turn off completion cues and verify the other device’s local settings are unchanged.
- **Evidence** HQ `App/Settings/SoundsHapticsPage.swift:1` · HQ Bot `src/components/Settings.tsx:221`

<a id="m72"></a>

**M72 · Accessible and adaptive equivalents** · Verify · Core · Shared

- **HQ** Native accessibility labels, announcement policies, validation feedback, reduced motion and adaptive text apply throughout controls, lists and chat.
- **HQ Bot** There are accessibility attributes, focus handling, reduced-motion styles and design checks. End-to-end parity requires assistive technology and device tests.
- **Check** With VoiceOver and keyboard alone approve a request, open a nested page and return. Repeat in both appearances, reduced motion, high zoom and smallest supported width.
- **Evidence** HQ `App/Kit/Accessibility/HQAnnounce.swift:7` · HQ Bot `src/base.css:692`

### Models

<a id="s16"></a>

**S16 · Choose a default provider and model per bot** · Present · Core · Shared

- **HQ** Select a model from the provider catalog for a specific bot.
- **HQ Bot** The model picker distinguishes a profile default from a chat override, confirms expensive model changes when requested and refreshes the active selection.
- **Check** Set a default on bot A, temporarily override it in a chat and verify a new chat and bot B retain their defaults.
- **Evidence** HQ `App/Settings/Config/ModelPages.swift:369` · HQ Bot `src/components/Model.tsx:13`

<a id="s17"></a>

**S17 · Remember model choices, effort and Fast Mode** · Partial · Core · Shared

- **HQ** Remember reasoning and Fast Mode per model, favorite and recent choices, wait for a valid catalog, and clear them. Mac can link a Hermes Desktop folder for sync.
- **HQ Bot** Reasoning effort and service tier are routed to configuration. No favorites or recent list, per-model recall or Hermes Desktop folder link was found.
- **Check** Favorite two models with different effort and speed settings, alternate between them, restart with a slow catalog, then clear favorites.
- **Evidence** HQ `HermesKit/Store/ModelPrefs.swift:271` · HQ Bot `src/components/Model.tsx:26`

<a id="s18"></a>

**S18 · Set and validate a context window** · Partial · Core · Shared

- **HQ** Show the default model’s reported context length, choose Automatic, presets or a custom size, flag problematic values and link to compression.
- **HQ Bot** The runtime editor includes context length where available. The conversation view shows live context usage and compression. No matching model-aware size chooser was found.
- **Check** Use Automatic on two models with different lengths, enter a custom limit, check warnings and confirm the actual length in a fresh chat.
- **Evidence** HQ `App/Settings/Config/ContextWindowPage.swift:17` · HQ Bot `src/components/agent/Features.tsx:329`

<a id="s19"></a>

**S19 · Maintain an ordered fallback chain** · Present · Core · Shared

- **HQ** Add backup providers and models, move them up or down and remove them.
- **HQ Bot** A dedicated fallback editor and Hermes parser validate and persist the ordered sequence.
- **Check** Add two test fallbacks to one bot, reorder them, reopen the editor and remove one. Confirm unrelated route metadata survives.
- **Evidence** HQ `App/Settings/Config/ModelPages.swift:642` · HQ Bot `src/components/agent/Features.tsx:349`

<a id="s20"></a>

**S20 · Assign helper models by task** · Partial · Core · Shared

- **HQ** Choose a provider and model per helper task such as vision, compression or titles. Return individual tasks to Use Main Model.
- **HQ Bot** Auxiliary fields and masked credential references have editing paths. The task-specific chooser and one-step inheritance reset are missing.
- **Check** Move only vision to another model, verify a request uses it, then restore inheritance and change the main model.
- **Evidence** HQ `App/Settings/Config/ModelPages.swift:834` · HQ Bot `src/components/agent/Features.tsx:337`

<a id="s21"></a>

**S21 · Maintain named Mixture of Agents presets** · Partial · Extended · Shared

- **HQ** Create or copy presets, pick a default, manage reference models and an aggregator, check completeness and remove presets.
- **HQ Bot** The specialized sequence editor targets the default preset’s references. Generic fields may expose other values, but there is no equivalent named preset lifecycle.
- **Check** Copy a preset, change its aggregator and references, make it default, confirm it appears in model selection, then delete the old copy.
- **Evidence** HQ `App/Settings/Config/ModelPages.swift:1022` · HQ Bot `src/components/agent/Features.tsx:342`

<a id="s22"></a>

**S22 · Set default and fallback models for Tile jobs** · Missing · Core · Shared

- **HQ** Gateway-wide selections update scheduled Tile jobs, honoring individual overrides. Review estimated activity and pause or resume all updates.
- **HQ Bot** The Tile bridge preserves server fields. No gateway-level Tile model or fallback selector, reconciliation or collective update control was found.
- **Check** Set a default and fallback on two bots, keep one Tile override, inspect both saved jobs, then pause and resume updates together.
- **Evidence** HQ `App/Settings/Config/ConfigPages.swift:217` · HQ Bot `electron/tiles.ts:40`

### Delegation

<a id="s23"></a>

**S23 · Recover unavailable backends and set subagent policy** · Partial · Core · Shared

- **HQ** Select a backend, explain an unavailable plugin and switch back to Default. Choose main or independent model, reasoning, iteration, concurrency and timeout limits.
- **HQ Bot** Delegation configuration, keys and fallback policies have dedicated or schema editors. Missing-backend diagnosis and guided recovery are absent.
- **Check** Select a fixture backend that becomes unavailable, return to Default, set limits and run a delegated task under that profile.
- **Evidence** HQ `App/Settings/Config/SubagentsPage.swift:945` · HQ Bot `src/shared/agent.ts:390`

<a id="s24"></a>

**S24 · Save and reuse subagent model routes** · Partial · Extended · Service

- **HQ** Where supported, add, order, edit and delete model routes with provider, custom endpoint, effort, speed tier, eligible Daybreak option and fallbacks. Save, apply or overwrite route presets.
- **HQ Bot** The delegation fallback editor and generic fields cover portions. Gateway profile routing serves messaging accounts. No equivalent model-route preset manager was found.
- **Check** Create two routes and a fallback, save a preset, alter the routes, reapply it and verify the actual delegated model.
- **Evidence** HQ `App/Settings/Config/SubagentsPage.swift:1198` · HQ Bot `electron/agent.py:479`

### Providers

<a id="s25"></a>

**S25 · Rename and curate provider and model menus** · Missing · Extended · Shared

- **HQ** Rename providers and models without changing their IDs. Show or hide providers or individual models, including bulk selection. Add a model ID to a built-in provider’s menus.
- **HQ Bot** Catalog search and model selection exist. No display alias or persistent menu visibility controls were found.
- **Check** Rename a provider and model, hide the others, then verify the menus and original request IDs after relaunch.
- **Evidence** HQ `App/Settings/Config/ProviderManagerPages.swift:799` · HQ Bot `src/components/Model.tsx:34`

<a id="s26"></a>

**S26 · Add and edit custom endpoints and discovered models** · Partial · Core · Shared

- **HQ** Browse built-in and custom providers, choose endpoint and API mode, retain, replace or remove credentials, test the connection, discover or enter model IDs and set a default.
- **HQ Bot** Interactive model setup includes custom endpoints. Inline key changes exclude user-defined providers. Confirm edit, discovery and removal coverage before relying on the wizard.
- **Check** Add a fixture endpoint, discover models, add a manual ID, save a default, change the URL without losing the credential and remove the provider.
- **Evidence** HQ `App/Settings/Config/CustomProviderPages.swift:282` · HQ Bot `src/components/agent/Features.tsx:190`

<a id="s27"></a>

**S27 · Manage provider sign-ins and rotating credentials** · Partial · Core · Service

- **HQ** Review inherited and active accounts, authorize supported providers, add or remove specific accounts and choose how to switch when one runs out.
- **HQ Bot** API-key add or replace, provider disconnect, interactive setup and a credential pool console entry exist. The page lacks equivalent individual account controls and visible strategy choices.
- **Check** Connect two fixture accounts, choose a strategy, simulate one becoming unavailable and remove only that account while preserving inherited credentials.
- **Evidence** HQ `App/Settings/Config/ProviderAccountsSection.swift:66` · HQ Bot `src/components/agent/Features.tsx:215`

<a id="s28"></a>

**S28 · Manage environment values and approved reveal** · Partial · Core · Shared

- **HQ** Find and edit keys, numeric values and switches, follow key acquisition links, remove keys and show, copy or hide an existing value when the gateway permits.
- **HQ Bot** The keyring supports concealed replacement, custom names and reviewed removal. Existing values deliberately stay hidden. The native reveal path requires an explicit product decision.
- **Check** On a disposable profile, set a key and a numeric setting, exercise the allowed and denied reveal paths, then remove the key without exposing it in logs.
- **Evidence** HQ `App/Settings/Config/KeysPages.swift:330` · HQ Bot `src/components/agent/Environment.tsx:78`

<a id="s29"></a>

**S29 · Inspect Nous billing and allowances** · Partial · Extended · Service

- **HQ** Show free-tier, signed-out and subscribed states, account, balance, masked payment method, auto-reload, plan and top-up balances, renewal and an eligible portal link.
- **HQ Bot** Usage includes provider plan windows and renewal information. Account balance, payment method, auto-reload and the full Nous breakdown are missing.
- **Check** Compare free, signed-out and paid fixture accounts. Check separate balances and portal availability in the appropriate distribution.
- **Evidence** HQ `App/Settings/Config/VaultBillingPages.swift:316` · HQ Bot `src/components/Settings.tsx:428`

### Hermes settings

<a id="s30"></a>

**S30 · Edit chat behavior and image input** · Verify · Core · Shared

- **HQ** Set personality, timezone, reasoning visibility, clarification timeout and how images enter the model.
- **HQ Bot** The full configuration editor routes behavior and agent fields from the installed schema. Exact writable keys and the effective behavior vary by profile and version.
- **Check** Compare all five fields against a fixture gateway, save a change to each and verify a new chat, including an image and a clarification.
- **Evidence** HQ `HermesKit/Settings/ConfigSchema.swift:203` · HQ Bot `src/shared/agent.ts:379`

<a id="s31"></a>

**S31 · Set memory and compression policy** · Verify · Core · Shared

- **HQ** Enable persistent memory and the user profile separately. Control their size limits, provider, context engine, compression threshold and target, recent-turn protection, automatic threshold changes and timeout.
- **HQ Bot** The memory and auxiliary categories expose available schema fields. There is also a session compression preview. The stored policy still needs a full round trip.
- **Check** Set independent limits and a low threshold, reopen settings and run a long fixture session. Check the protected recent turns and target size.
- **Evidence** HQ `HermesKit/Settings/ConfigSchema.swift:237` · HQ Bot `src/shared/agent.ts:385`

<a id="s32"></a>

**S32 · Control workspace discovery, shell and files** · Verify · Core · Shared

- **HQ** Set the default working directory, repository scan toggle, roots and exclusions, shell persistence, environment passthrough, execution mode and file-read limit.
- **HQ Bot** The Workspace and terminal schema and list editors cover the field families. Verify discovery keys and list types on each supported installation.
- **Check** Configure two fixture folders, exclude one and reopen. Check the resulting project list, shell location, permitted test variable and file truncation.
- **Evidence** HQ `HermesKit/Settings/ConfigSchema.swift:210` · HQ Bot `src/shared/agent.ts:398`

<a id="s33"></a>

**S33 · Auto-archive sessions and set the default project folder** · Partial · Core · Shared

- **HQ** Archive stale unpinned chats after a chosen interval without deleting them. Set or clear an account-specific default folder used before the workspace fallback.
- **HQ Bot** Session settings may expose auto-archive fields. Project selection exists. The HQ account-level folder override and full archive behavior need coverage.
- **Check** Choose an override, start a new chat, clear it and verify fallback. Age a pinned and unpinned chat past the threshold and verify both remain recoverable.
- **Evidence** HQ `App/Settings/Config/ConfigPages.swift:143` · HQ Bot `src/shared/agent.ts:435`

<a id="s34"></a>

**S34 · Disable and restore Tasks for the account** · Missing · Core · Shared

- **HQ** Switch Tasks off without deleting the list. Hide its navigation, stop associated preparation and task tools and restore the prior state if saving fails.
- **HQ Bot** The client recognizes a disabled Tasks service. No equivalent account control coordinating the service and app was found.
- **Check** Disable Tasks with an existing list, verify it leaves navigation and bots stop task work, then re-enable and check the original list. Repeat with a failed save.
- **Evidence** HQ `App/Settings/Config/ConfigPages.swift:148` · HQ Bot `src/components/Tasks.tsx:209`

<a id="s35"></a>

**S35 · Configure approval, privacy and checkpoint policies** · Verify · Core · Shared

- **HQ** Configure approval modes and timeout, MCP reload confirmation, command allowlist, secret redaction, private URLs and checkpoint creation.
- **HQ Bot** The Safety and privacy category maps these prefixes. Some values may be protected, referenced or unavailable. A conversation checkpoint view alone cannot prove policy enforcement.
- **Check** Compare the writable keys on a fixture profile. Save restrictive settings and confirm the approval prompt, redaction, blocked private URL and checkpoint creation.
- **Evidence** HQ `HermesKit/Settings/ConfigSchema.swift:221` · HQ Bot `src/shared/agent.ts:404`

<a id="s36"></a>

**S36 · Set agent limits, terminal backend and output retention** · Partial · Core · Shared

- **HQ** Set turns, retries, service tier, tool-use enforcement, terminal backend, image and timeout, output byte, line and line-length caps and snapshot retention.
- **HQ Bot** The configuration editor routes these to behavior, models, workspace, tools and safety. Version-specific enums, images and limits need validation. The installed adapter omitted terminal.singularity_image even with a seeded test value. Confirm backend support before porting.
- **Check** Save a nondefault backend in an isolated test profile, verify its image and timeout, then check turn, output and snapshot caps on a fixture run.
- **Evidence** HQ `HermesKit/Settings/ConfigSchema.swift:248` · HQ Bot `src/shared/agent.ts:379`

<a id="s37"></a>

**S37 · Resolve real browser profile and network conflicts** · Partial · Core · Shared

- **HQ** Control real-profile use and private URL routing. Detect an overriding remote debugging endpoint, cloud provider or browser engine and offer the relevant fix.
- **HQ Bot** The browser schema can expose individual fields. The chat browser is separate. No equivalent conflict diagnosis and hand-back workflow was found.
- **Check** Set a fixture profile with a conflicting endpoint, resolve the conflict and then turn real-profile use off. Verify the effective browser each time.
- **Evidence** HQ `HermesKit/Settings/ConfigSchema.swift:230` · HQ Bot `src/shared/agent.ts:410`

<a id="s38"></a>

**S38 · Manage Browser Use Cloud across bots** · Missing · Extended · Service

- **HQ** Review cloud browser setup, save, replace or remove the host-side key and apply the choice across eligible bots with a list of skipped exceptions.
- **HQ Bot** The keyring and browser settings expose pieces. No Browser Use Cloud setup or bulk action with an exception report was found.
- **Check** Apply the cloud choice to two eligible bots and one exception, inspect the skipped list, revert and remove a disposable key.
- **Evidence** HQ `App/Settings/Config/ConfigPages.swift:133` · HQ Bot `src/components/agent/Environment.tsx:78`

### Proactivity

<a id="m88"></a>

**M88 · Act on a check-in suggestion deck** · Missing · Extended · Service

- **HQ** Swipe through structured suggestions, start one, hide or undo a dismissal, and reconcile pending, expired and completed decisions across devices.
- **HQ Bot** No dedicated check-in deck or persisted decisions found in chat.
- **Check** Hide a suggestion while offline, undo it, start another from a second client and verify reconciliation prevents duplicate work.
- **Evidence** HQ `HermesKit/Proactivity/ProactiveDeckCards.swift:49` · HQ Bot `src/components/Message.tsx:331`

<a id="s39"></a>

**S39 · Install and operate bot check-ins** · Missing · Extended · Service

- **HQ** Install or update Proactivity per bot, recover after restart, check in now, review open items and history, and pause or resume check-ins.
- **HQ Bot** Generic plugin, activity and scheduling surfaces lack the Proactivity status, actions and history flow.
- **Check** Install on a fixture bot, perform a check-in, find its item and history, pause until tomorrow and resume early.
- **Evidence** HQ `App/Settings/ProactivityBetaPage.swift:738` · HQ Bot `src/components/agent/Features.tsx:496`

<a id="s40"></a>

**S40 · Set the scope, pace and delivery of check-ins** · Missing · Extended · Service

- **HQ** Choose pacing, morning behavior, quiet hours, sources, delivery, focus and skip guidance, read-only follow-ups, chat lookback, small-model use and teammate bots.
- **HQ Bot** Plugin options can expose declared fields. No matching guidance, source selection or advanced Proactivity workflow was found.
- **Check** Set quiet hours and a source, include one teammate and exclude a topic. Reopen the settings and verify an eligible check-in respects all four choices.
- **Evidence** HQ `App/Settings/ProactivityBetaPage.swift:1103` · HQ Bot `src/components/agent/Extensions.tsx:82`

### Capabilities

<a id="w45"></a>

**W45 · Find and install from Marketplace** · Missing · Core · Shared

- **HQ** Browse skills and plugins together, filter by tier, category and tag, sort, inspect source and prerequisites and choose the receiving bot before installation.
- **HQ Bot** The app catalog contains connectors and installed skills. Extensions has installed plugins, an MCP catalog and command handoffs. The native combined Marketplace and guided installs are missing.
- **Check** Filter to a category, inspect a plugin’s source and a skill’s instructions, install to a second bot and check only that bot changed.
- **Evidence** HQ `App/Capabilities/Marketplace.swift:152` · HQ Bot `src/components/Apps.tsx:60`

<a id="w46"></a>

**W46 · Inspect and protect installed skills** · Partial · Core · Shared

- **HQ** Read instructions, turn a skill on or off, lock it against agent edits when supported and confirm uninstall. Include the source, tags and instructions before installation.
- **HQ Bot** Skills lists installed entries, toggles availability and starts a message. Installation and updates route through commands. Reading the instructions, locking and direct uninstall need UI.
- **Check** Read a skill, lock it, refresh to confirm persistence, turn it off and uninstall a disposable copy.
- **Evidence** HQ `App/Capabilities/SkillPageController.swift:94` · HQ Bot `src/components/Apps.tsx:178`

<a id="w48"></a>

**W48 · Connect and test an MCP server** · Present · Core · Shared

- **HQ** Add from the connector directory or use a web address, authenticate, check connectivity, control access for a bot and remove a configured server.
- **HQ Bot** Extensions includes a catalog, web server setup, authentication choices, connection tests and removal. Permissions controls server availability.
- **Check** Add a test web server, sign in, run its connection test, disable access for the profile, then remove it.
- **Evidence** HQ `App/Capabilities/ConnectorDirectory.swift:355` · HQ Bot `src/components/agent/Extensions.tsx:347`

<a id="w50"></a>

**W50 · Find and diagnose unhealthy connectors** · Partial · Core · Shared

- **HQ** Surface problems across bots in Capabilities, inspect a connector’s redacted configuration and read its own logs.
- **HQ Bot** Extensions exposes per-profile server state and tests. Logs are separate. Cross-bot issue badges, a redacted configuration viewer and connector-scoped logs are missing.
- **Check** With one failing connector on another bot, follow the warning to its configuration and logs, verify secrets stay hidden and check that recovery clears the warning.
- **Evidence** HQ `App/Capabilities/ServerIssueSweep.swift:107` · HQ Bot `src/components/agent/Extensions.tsx:452`

<a id="w51"></a>

**W51 · Maintain installed plugins and updates** · Partial · Core · Shared

- **HQ** Manage plugin state and settings, show available updates, enable automatic checks, run updates and hand off unfinished work to a bot.
- **HQ Bot** Extensions lists and configures plugins and can toggle them. The check schedule, update badges and guided update or recovery workflow are missing.
- **Check** Check a fixture plugin with an available update, install it, follow any remaining steps and confirm its configured state persists.
- **Evidence** HQ `App/Capabilities/PluginsSections.swift:180` · HQ Bot `src/components/agent/Features.tsx:496`

<a id="w52"></a>

**W52 · Open plugin-provided pages** · Missing · Extended · Service

- **HQ** Discover plugin dashboards across bots, open a named page from More and choose the owning bot to load its content.
- **HQ Bot** Plugin settings and toggles exist. There is no dynamic page registration or plugin dashboard host.
- **Check** Expose the same plugin page on two bots, open one destination, switch bots and verify that it loads the right content.
- **Evidence** HQ `App/Integration/M2Wiring.swift:220` · HQ Bot `src/components/agent/Extensions.tsx:82`

<a id="w53"></a>

**W53 · Set up and open GBrain** · Missing · Extended · Service

- **HQ** Select the bot, install or enable GBrain if supported, handle an externally uninitialized or read-only installation and open the plugin page.
- **HQ Bot** Memory has bot notes and learning history. There is no GBrain access page, setup or knowledge-base dashboard.
- **Check** On a gateway with GBrain initialized, open it on the intended bot. Verify a read-only gateway explains unavailable setup actions.
- **Evidence** HQ `App/Capabilities/PluginPages/GBrainHome.swift:156` · HQ Bot `src/components/agent/Workspace.tsx:129`

<a id="s47"></a>

**S47 · Configure a toolset’s backend, model and keys** · Partial · Core · Shared

- **HQ** Choose tools by bot and configure supporting providers, models and keys. Search and extraction can use independent backends. Clearing all enabled groups prompts for confirmation. Guide one-time tool installation and show the resulting state.
- **HQ Bot** Toolset toggles, a tools wizard and keyring exist. Inline provider readiness, per-function selection and the last-group confirmation need parity checks.
- **Check** Assign different test providers to search and extraction, replace one key and attempt to turn off the last enabled toolset. Cancel and check the configuration.
- **Evidence** HQ `App/Capabilities/ToolsetSetupSections.swift:111` · HQ Bot `src/components/Settings.tsx:279`

<a id="s48"></a>

**S48 · Configure command servers and advanced MCP authentication** · Partial · Core · Shared

- **HQ** Run a command server with arguments, working directory and environment. Configure custom headers for advanced web integrations. Inspect discovered tools.
- **HQ Bot** The MCP editor supports catalog and remote URL setup, OAuth or bearer, testing, login, key changes and removal. Custom command setup, advanced headers and per-server logs lack the same direct flow.
- **Check** Add a disposable command server with arguments and working directory, then a web fixture with a custom header. Verify both tool lists and remove each server.
- **Evidence** HQ `App/Capabilities/AddConnectorController.swift:16` · HQ Bot `src/components/agent/Extensions.tsx:282`

<a id="s49"></a>

**S49 · Enforce permissions on individual MCP tools** · Missing · Core · Service

- **HQ** Edit and review a draft of tool restrictions. Supported add-ons distinguish Always Allow, Auto-review, Needs Approval and Blocked. Older gateways offer only enforceable choices.
- **HQ Bot** A server toggle and tool descriptions exist. Per-tool rules and capability-aware permission levels were not found.
- **Check** Block one fixture tool and require approval for another on the same server. Verify enforcement, reopen the draft and confirm unsupported levels disappear on an older gateway.
- **Evidence** HQ `App/Capabilities/ConnectorPageController.swift:439` · HQ Bot `src/components/Settings.tsx:334`

<a id="s52"></a>

**S52 · Install from Git and remove plugins** · Partial · Core · Service

- **HQ** Inspect plugin instructions, install from a Git source, configure the copy and uninstall it from the chosen bot.
- **HQ Bot** The installed plugin options and state are editable. Package management requires a console handoff.
- **Check** Install a trusted fixture plugin from a test repository on two bots, change its settings and uninstall only the selected copy.
- **Evidence** HQ `App/Capabilities/PluginsSections.swift:49` · HQ Bot `src/components/agent/Features.tsx:496`

### Apps

<a id="s50"></a>

**S50 · Manage connected Nous accounts and tool access** · Partial · Core · Service

- **HQ** Manage multiple named accounts, reconnect or disconnect, toggle account-wide app access, honor organization restrictions and set tool rules individually or in read-only and non-destructive groups.
- **HQ Bot** Connect apps supports the catalog, sign-in status polling, reconnect and a tool list. One record per connector is displayed. No named account management, disconnect or group policy editor was found.
- **Check** Connect two sandbox accounts, rename one, select Read Only, check an organization-locked tool and disconnect one account while the other stays connected.
- **Evidence** HQ `App/Capabilities/Managed/ManagedAppController.swift:447` · HQ Bot `src/components/Apps.tsx:71`

<a id="s51"></a>

**S51 · Connect Composio separately and grant bot access** · Missing · Extended · Service

- **HQ** Set up a Composio session and key, browse and authorize toolkits, manage account identities and grant or remove access for one or all bots.
- **HQ Bot** The Hermes connector catalog and MCP setup do not expose this independent Composio account and per-bot setup flow.
- **Check** Connect a sandbox toolkit and check that no bot receives access before selection. Enable one bot, confirm isolation, then remove the grant.
- **Evidence** HQ `App/Capabilities/CapabilitiesHub.swift:100` · HQ Bot `src/components/Apps.tsx:60`

### Messaging

<a id="m86"></a>

**M86 · Set up and test a channel** · Partial · Core · Shared

- **HQ** Discover and install supported channel integrations, manage redacted credentials, enable or disable delivery, test the platform and guide restart when live application fails.
- **HQ Bot** Channel editing is available. Catalog installs hand off to the console. Guided installation, connection tests and apply or restart feedback need verification.
- **Check** Add an integration in a sandbox, replace a credential, test an expired credential and verify a restart request appears only when required.
- **Evidence** HQ `App/Pages/More/Messaging/MessagingModel.swift:228` · HQ Bot `src/components/agent/Environment.tsx:333`

<a id="m87"></a>

**M87 · Review messaging pairings** · Present · Core · Shared

- **HQ** Inspect a pairing request, approve a person and revoke an approved pairing.
- **HQ Bot** The pairing editor and local Hermes operations expose the matching review actions.
- **Check** Use a synthetic pairing request, approve it and revoke it. Refresh the list on another client and confirm the correct identity changed.
- **Evidence** HQ `App/Pages/More/Messaging/MessagingModel.swift:350` · HQ Bot `src/components/agent/Messaging.tsx:26`

<a id="w43"></a>

**W43 · Guide Telegram setup with a link or QR code** · Partial · Extended · Service

- **HQ** Open Telegram directly or scan a QR code, wait for connection, restart an expired link and see the connected bot.
- **HQ Bot** Channel fields, gateway setup and direct message pairing exist. There is no Telegram-specific link or QR session with expiry and completion handling.
- **Check** Start setup, let a test link expire, start over and verify the linked bot and platform state after approval.
- **Evidence** HQ `App/Pages/More/Messaging/MessagingPages.swift:396` · HQ Bot `src/components/agent/Environment.tsx:387`

<a id="w44"></a>

**W44 · Route webhook payloads and assign skills** · Partial · Extended · Shared

- **HQ** Configure description, events, skills, instructions, delivery destination, optional chat ID and payload-only mode. Copy the generated secret once.
- **HQ Bot** Webhooks already supports listing, creating, enabling, disabling, deleting and copying URLs. Creation takes events, prompt, signature and a user-supplied secret. Skills, destination, payload-only and one-time generated-secret controls are missing.
- **Check** Create a disposable route with a skill and target chat, copy its secret once and verify payload-only delivery before disabling and deleting it.
- **Evidence** HQ `App/Pages/More/Webhooks/WebhooksPages.swift:612` · HQ Bot `src/components/agent/Messaging.tsx:220`

### Passwords

<a id="s41"></a>

**S41 · Manage website-scoped vault records** · Partial · Core · Shared

- **HQ** List, add and delete eligible site-specific logins, payment cards and addresses.
- **HQ Bot** Vault search lists items and source state. Add opens the interactive setup wizard. Inline typed forms and eligible-item deletion are missing.
- **Check** Add one disposable record of each kind, confirm its website restriction and delete a permitted record without disclosing a secret in chat.
- **Evidence** HQ `App/Settings/Config/PasswordsPage.swift:125` · HQ Bot `src/components/Settings.tsx:348`

<a id="s42"></a>

**S42 · Control password sources and 1Password access** · Partial · Core · Service

- **HQ** Enable, lock and unlock sources. Authorize or change selected 1Password vaults, disconnect access and resolve a login request by finding and moving a matching item or entering it manually.
- **HQ Bot** Vault reports installed, enabled and unlocked states. No corresponding source mutators, vault consent or login-move flow was found.
- **Check** Grant access to one test vault, lock and unlock it, resolve a fixture login without chat exposure, then revoke access and check subsequent requests.
- **Evidence** HQ `App/Settings/Config/PasswordsPage.swift:271` · HQ Bot `src/components/Settings.tsx:378`

### Shopping

<a id="w56"></a>

**W56 · Compare products and request purchase or alerts** · Missing · Extended · Service

- **HQ** Browse product cards, expand results, inspect photos and details, ask to buy an item or watch a price drop or stock change.
- **HQ Bot** Message bubbles render text and attachments. The product gallery, detail sheet and product-specific actions are absent.
- **Check** Render a fixture with available and unavailable products, open the gallery, request a price watch and confirm only the unavailable item offers a stock alert.
- **Evidence** HQ `App/Shopping/ProductCardsView.swift:107` · HQ Bot `src/components/Message.tsx:420`

<a id="w57"></a>

**W57 · Review and respond to a pending order** · Missing · Extended · Service

- **HQ** Inspect item and amount details, choose pay or cancel once and continue to the supported approval page where required.
- **HQ Bot** Generic questions and approvals have no structured order review, item detail, payment handoff or recorded order decision.
- **Check** Using mock checkout data, inspect the order total, cancel once, then test approval on a separate order and verify that the handoff cannot fire twice.
- **Evidence** HQ `App/Shopping/OrderCardView.swift:62` · HQ Bot `electron/gateway.ts:153`

<a id="s43"></a>

**S43 · Set up Stripe Link and Shop Pay** · Missing · Extended · Service

- **HQ** Connect, review and disconnect Stripe Link, manage cards in Link, enable or disable Shop Pay and sign in again through the connector as needed.
- **HQ Bot** The connector catalog does not provide the native wallet status, card handoff or guided checkout setup.
- **Check** Use a sandbox wallet to test authorization, cancellation, reconnect and disconnect. Check the separate purchase approval prompt without completing a charge.
- **Evidence** HQ `App/Settings/Config/ShoppingPaymentsPage.swift:276` · HQ Bot `src/components/Apps.tsx:153`

### Travel

<a id="w58"></a>

**W58 · Compare flights and request booking or fare alerts** · Missing · Extended · Service

- **HQ** Inspect flight cards, itinerary legs, baggage and change rules, watch a fare or ask to book. Choosing a different flight after a request requires confirmation.
- **HQ Bot** No dedicated flight results, itinerary sheet, fare watch or booking request state appears in the message renderer.
- **Check** Use mock itineraries, inspect a connection and fare restrictions, watch the fare and verify the confirmation when changing a booking request.
- **Evidence** HQ `App/Travel/FlightDetailSheet.swift:78` · HQ Bot `src/components/Message.tsx:420`

<a id="w59"></a>

**W59 · Compare hotels and request booking or rate alerts** · Missing · Extended · Service

- **HQ** Browse hotel cards and photos, compare nightly and total prices, inspect location on a map, watch rates and request or change a booking.
- **HQ Bot** The generic renderer lacks hotel-specific results, pricing and location views or watch and booking actions.
- **Check** With hotel fixtures, page through images, inspect total and location, watch a rate and confirm a request to switch properties.
- **Evidence** HQ `App/Travel/HotelDetailSheet.swift:155` · HQ Bot `src/components/Message.tsx:420`

### Support

<a id="m89"></a>

**M89 · Community help in More** · Missing · Extended · Shared

- **HQ** A dismissible community invitation and a durable footer link remain available independently of search and pins.
- **HQ Bot** No equivalent community destination found in the workspace menu.
- **Check** Dismiss the invitation, relaunch and confirm a persistent help link remains accessible without taking up a pin.
- **Evidence** HQ `App/Pages/More/CommunityInvite.swift:1` · HQ Bot `src/components/WorkspaceRail.tsx:7`

<a id="s44"></a>

**S44 · Inspect app diagnostics and control log sharing** · Partial · Core · Shared

- **HQ** Inspect startup timings, gateway state, grouped errors, stability and reports. Copy sanitized diagnostics, share logs, control detailed logging and performance uploads independently and mark a slow moment.
- **HQ Bot** Version copying, Hermes Doctor, analytics and searchable agent logs exist. They lack the client diagnostics package, local recording controls, opt-in upload and timing marker.
- **Check** Trigger a fixture error and flag a slow interaction with upload disabled. Inspect a copied report for redaction and check local log export without sending anything.
- **Evidence** HQ `App/Settings/DiagnosticsView.swift:22` · HQ Bot `src/components/Settings.tsx:551`

<a id="s45"></a>

**S45 · Read release notes, privacy and licenses** · Partial · Extended · Shared

- **HQ** About links to What’s New, support and privacy, opens individual open-source license texts and offers rating where eligible.
- **HQ Bot** Installed versions and help exist. No equivalent release-note, privacy and license reader was found.
- **Check** Open a release entry, a dependency’s full license and the privacy link, including an offline check for bundled notices.
- **Evidence** HQ `App/Settings/AboutView.swift:54` · HQ Bot `src/components/Settings.tsx:513`

[Back to the inventory](#how-to-use-this-inventory)

## Other clients and accounts

[Apple integrations](#apple-integrations) · [Windows client](#windows-client) · [OpenClaw accounts](#openclaw-accounts)

### Apple integrations

<a id="m27"></a>

**M27 · Receive a system share** · Missing · Extended · Shared

- **HQ** Share text, links, photos and files from another app to a chosen bot with a message, progress, cancellation and recovery.
- **HQ Bot** Attaching items inside chat and exporting a conversation cover different directions. Preserve the incoming share extension where distributed.
- **Check** From another app share a link and two photos, pick a bot, cancel once and retry without duplicate sends.
- **Evidence** HQ `ShareExtension/ShareModel.swift:9` · HQ Bot `src/components/Composer.tsx:1`

<a id="m28"></a>

**M28 · Shortcuts, Siri and app intents** · Missing · Extended · Shared

- **HQ** Ask a bot, start or open a chat, Talk or record a memo, add, fetch or complete tasks, run a job and continue to the right conversation. Preserve existing intent identities.
- **HQ Bot** Menu shortcuts exist. Apple automation entry points and saved workflows have no equivalent in this package.
- **Check** Run a previously saved Shortcut while HQ is closed, execute an allowed action once and open the intended result.
- **Evidence** HQ `App/Intents/AskBotIntent.swift:51` · HQ Bot `electron/main.ts:250`

<a id="m29"></a>

**M29 · Home Screen shortcuts and widgets** · Missing · Platform · iOS

- **HQ** Bot and action shortcuts, Tasks widgets and tile previews, size variants, refresh, deep links and Add to Home Screen guidance.
- **HQ Bot** No widget or phone extension is distributed with the Mac client.
- **Check** Use a task widget and a tile widget, switch accounts and confirm the refreshed pictures and links remain private and correct.
- **Evidence** HQ `App/Intents/QuickActions.swift:136` · HQ Bot `scripts/package.mjs:13`

<a id="m30"></a>

**M30 · Apple Reminders and task intents** · Missing · Extended · Shared

- **HQ** Bring selected reminders into HQ Tasks and expose supported task operations to Apple’s intent system.
- **HQ Bot** Shared task lists exist. No system Reminders bridge found.
- **Check** Import a list with due dates, verify completion and check repeat import behavior. Revoke system permission and confirm clear feedback.
- **Evidence** HQ `App/Pages/Tasks/TodoSettingsSheet.swift:226` · HQ Bot `src/components/Tasks.tsx:1`

<a id="m31"></a>

**M31 · Device Access permissions and history** · Missing · Extended · Shared

- **HQ** Opt in on each device by category and scope. Enforce OS permissions, locking restrictions and gateway identity. Review recent requests and revoke access.
- **HQ Bot** No corresponding Device Access request handler or audit surface found. Local file permissions cover a different workflow.
- **Check** Allow one narrow capability, refuse another, lock or sign out and inspect a redacted local history. Ensure the gateway cannot reuse old grants.
- **Evidence** HQ `App/DeviceAccess/DeviceAccessCenter.swift:12` · HQ Bot `electron/main.ts:168`

<a id="m32"></a>

**M32 · Contacts, location, calendar and reminders** · Missing · Extended · Shared

- **HQ** Scoped contact lookup, selectable location precision, reminder list read and edit, calendar read and add with separate permissions.
- **HQ Bot** No device-side services found for these gateway requests.
- **Check** Test approximate location, restricted contact fields and read-only calendar. Confirm event edits and unauthorized writes remain blocked.
- **Evidence** HQ `HermesKit/Device/DeviceAccess.swift:51` · HQ Bot `electron/main.ts:177`

<a id="m33"></a>

**M33 · Photos and reviewed drafts** · Missing · Extended · Shared

- **HQ** Find photos with separate permission to send copies. Stage email on supported devices and text on phones for explicit user review and sending.
- **HQ Bot** A file picker does not provide scoped lookup or system draft review.
- **Check** Deny sending a found photo, review an email draft and discard a text draft. Verify nothing leaves the device without authorization.
- **Evidence** HQ `HermesKit/Device/DeviceAccess.swift:90` · HQ Bot `src/components/Composer.tsx:1`

<a id="m34"></a>

**M34 · Phone-only device services** · Missing · Platform · iOS

- **HQ** Bot-owned alarms and timers, read-only Health summaries when unlocked, motion and steps, music status and playback controls.
- **HQ Bot** Keep these services in the native mobile client with their individual permissions and platform restrictions.
- **Check** Test alarm ownership, denied Health and motion permissions, locked-device behavior and playback opt-out.
- **Evidence** HQ `HermesKit/Device/DeviceAccess.swift:98` · HQ Bot `scripts/package.mjs:13`

### Windows client

<a id="m81"></a>

**M81 · Windows distribution, activation and updates** · Missing · Platform · Windows

- **HQ** A Windows client registers native features and handles update discovery, download, application and failure recovery.
- **HQ Bot** The supplied packaging script targets macOS. Keep the Windows build available until a Windows replacement is tested.
- **Check** Install over a prior Windows build in a test account, preserve preferences, simulate an update failure and verify launch and recovery.
- **Evidence** HQ `windows/src/HermesHQ.Windows/Shell/FeatureRegistry.cs:10` · HQ Bot `scripts/package.mjs:13`

<a id="m82"></a>

**M82 · Windows taskbar and workspace integration** · Missing · Platform · Windows

- **HQ** Jump List entries for new chat, Open Quickly, settings and recent bots, activation arguments, native file drag-out, chat tabs and separate viewers.
- **HQ Bot** Desktop analogues exist in the Mac app. There is no supported Windows distribution here.
- **Check** Activate a recent bot from the taskbar, navigate with the keyboard, detach a file and drag it into a test folder.
- **Evidence** HQ `windows/src/HermesHQ.Windows/Services/WindowsShellIntegration.cs:19` · HQ Bot `electron/main.ts:250`

<a id="m83"></a>

**M83 · Windows notification actions** · Missing · Platform · Windows

- **HQ** Windows local toast delivery and activation, with approval actions for eligible fully displayed requests.
- **HQ Bot** Mac notifications currently route clicks to chat. Validate Windows toast registration, eligibility and background handling separately.
- **Check** On a test Windows build compare eligible and truncated approval messages. Verify activation and dismissal after another client responds.
- **Evidence** HQ `windows/src/HermesHQ.Windows/Features/Notifications/NotificationsFeature.cs:29` · HQ Bot `electron/main.ts:146`

<a id="m84"></a>

**M84 · Briefs and Presence Mode** · Missing · Platform · Windows

- **HQ** Windows routes eligible scheduled messages to Briefs with a badge, presence preference and collapsed system turns.
- **HQ Bot** Inbox handles deliveries. Windows-specific Briefs routing and presence semantics require separate checks.
- **Check** Run two simulated scheduled deliveries with different routing preferences and confirm the correct destination, badge and chat divider.
- **Evidence** HQ `windows/src/HermesHQ.Windows/Features/Briefs/BriefsFeature.cs:18` · HQ Bot `src/workspace.ts:15`

<a id="m85"></a>

**M85 · Windows feature entry points** · Missing · Platform · Windows

- **HQ** Windows registers Coding Pipeline, Project Repository, Phone Calls history, plugin pages and Connect Apps in addition to the baseline Places list.
- **HQ Bot** The Mac rail omits these Windows entry points. Related shared workflows have their own checks.
- **Check** On Windows launch each registered feature by search and a pin, and verify navigation and back behavior with missing services.
- **Evidence** HQ `windows/src/HermesHQ.Windows/Features/Coding/CodingFeature.cs:41` · HQ Bot `src/workspace.ts:15`

### OpenClaw accounts

<a id="m73"></a>

**M73 · Discover, pair and reconnect OpenClaw** · Missing · Extended · OpenClaw

- **HQ** Discover a gateway, enter a setup link or use a supported QR flow, manage device identity and reconnect through the OpenClaw protocol.
- **HQ Bot** The connection layer targets Hermes profiles. A separate OpenClaw account adapter was not found.
- **Check** Pair a test gateway, revoke it, reconnect with fresh credentials and verify Hermes account switching remains isolated.
- **Evidence** HQ `HermesKit/OpenClaw/OpenClawDiscovery.swift:33` · HQ Bot `electron/connection.ts:107`

<a id="m74"></a>

**M74 · Continue OpenClaw chats and side chats** · Missing · Extended · OpenClaw

- **HQ** Restore runs and managed sessions, stream replies, handle attachments and native commands, create side chats and resume history.
- **HQ Bot** No matching message translation, session directory or side-chat transport found.
- **Check** Open an old chat, start a side thread, attach a file, reconnect during streaming and compare both histories.
- **Evidence** HQ `HermesKit/OpenClaw/OpenClawChat.swift:71` · HQ Bot `electron/gateway.ts:336`

<a id="m75"></a>

**M75 · OpenClaw models, search, voice and approvals** · Missing · Extended · OpenClaw

- **HQ** Configure providers, models, web search, speech and execution approvals in OpenClaw. Resolve outstanding Questions.
- **HQ Bot** Hermes configuration, approvals and voice settings use their own backend and policies.
- **Check** Change a test agent’s model and web search settings, open Questions and answer a pending request from another client.
- **Evidence** HQ `App/Settings/SettingsNavigator+OpenClaw.swift:28` · HQ Bot `src/shared/agent.ts:208`

<a id="m76"></a>

**M76 · OpenClaw profile, secrets and gateway administration** · Missing · Extended · OpenClaw

- **HQ** Profile and activity, Secrets & Env, gateway config, devices and nodes, status, Labs, Debug & Logs, About & Updates and synchronized themes.
- **HQ Bot** No OpenClaw settings directory, management transport or theme synchronization found.
- **Check** Open a paired node, inspect redacted diagnostics, exercise a safe configuration change and revoke device access.
- **Evidence** HQ `App/Settings/SettingsDirectory.swift:20` · HQ Bot `src/shared/agent.ts:208`

<a id="m77"></a>

**M77 · OpenClaw skills, plugins, MCP and channels** · Missing · Extended · OpenClaw

- **HQ** Discover installed skills and libraries, use Skill Workshop, manage plugins, MCP servers and messaging channels.
- **HQ Bot** Hermes tools do not target the OpenClaw registries.
- **Check** Install a test skill in the correct account, inspect a plugin, check a channel and return to the same agent.
- **Evidence** HQ `App/Integration/M2Wiring.swift:142` · HQ Bot `src/shared/agent.ts:208`

<a id="m78"></a>

**M78 · OpenClaw memory and knowledge** · Missing · Extended · OpenClaw

- **HQ** Dreaming, Memory & Wiki, memory import and agent-scoped selection.
- **HQ Bot** No OpenClaw data model or import workflow found.
- **Check** Preview a known memory source, verify destination identity, import and locate the result in the selected agent’s memory.
- **Evidence** HQ `App/Settings/SettingsNavigator+OpenClaw.swift:46` · HQ Bot `src/workspace.ts:15`

<a id="m79"></a>

**M79 · OpenClaw work and insights** · Missing · Extended · OpenClaw

- **HQ** Workboard with attention filters, dashboards, activity, Ask OpenClaw with questions and approvals, and meeting records.
- **HQ Bot** No corresponding OpenClaw workspace or account-specific actions found.
- **Check** Follow an item from Workboard to activity, open a dashboard and a meeting, then answer a request in Ask OpenClaw.
- **Evidence** HQ `App/OpenClaw/OpenClawWorkboardView.swift:30` · HQ Bot `src/workspace.ts:15`

<a id="m80"></a>

**M80 · OpenClaw systems and live workspace** · Missing · Extended · OpenClaw

- **HQ** Agent Files, Live Workspace, Systems, worktrees and Portals with gateway-specific routing and refresh.
- **HQ Bot** The Hermes workspace has different resources. No compatible connection found for these views.
- **Check** Open the selected agent’s files, switch live sessions and inspect a system and portal without retaining the prior account’s data.
- **Evidence** HQ `App/Settings/SettingsNavigator+OpenClaw.swift:52` · HQ Bot `src/workspace.ts:15`

[Back to the inventory](#how-to-use-this-inventory)
