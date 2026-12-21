# HQ 2.0 feature parity audit

> **Historical baseline.** The findings below describe the versions identified in this audit. For the 16 December Mac review, see [remaining work and verification results](parity-v2/mac-remaining.md). The [earlier verification report](parity-v2/current.md), [workflow inventory](parity-v2/current-workflows.csv) and [chat replay results](parity-v2/current-replay.csv) preserve the previous comparison.

**Release recommendation — keep native HQ available.** The Mac app still loses some user text, shows internal context in ordinary conversation and lacks several ways to review or act on a result. The iOS candidate retains most of native HQ, with a shorter list of changes that need fixing or acceptance. A clean run of the existing Mac tests did not catch the chat differences.

[Open the filterable workbook](../outputs/hq-v2-15a7b38/HQ-2-Parity.xlsx) · [Read all 205 Mac gaps](parity-v2/gaps.md) · [Inspect calmer chat and rich cards](parity-v2/chat-and-cards.md) · [Review 42 release findings](parity-v2/release.md) · [See the evidence and rerun checks](parity-v2/verification.md)

This audit compares native HQ 1.0.8 at `6f381b137` with HQ Bot for Mac at `15a7b38`, the packaged Mac Preview 2.0.4 and iOS 2.0 build 1708. The Mac source still reports 0.5.0. The separate HQ Workspace companion and the later development snapshots are identified where they matter. The counts below refer to the **main Mac app at the pinned revision**. They do not describe 205 missing iPhone features.

## How much is left

Of 258 inherited workflows, **81 are missing and 124 are partial on Mac**. I would check 49 of those first because they involve account access, loss of work, sensitive data or actions on someone’s behalf. Four more need direct verification, 36 have the named action in source and 13 belong to other platforms. Priorities are my assessment. A source match still needs a regression test.

| Mac feature area | Missing | Partial | High priority gaps | Examples |
|---|---:|---:|---:|---|
| [Settings and extensions](parity-v2/gaps.md#settings-and-extensions) | 26 | 34 | 10 | Account sync, provider sign-ins, vaults, plugins, MCP, messaging, purchase approvals |
| [Bots and conversations](parity-v2/gaps.md#bots-and-conversations) | 14 | 42 | 18 | Recovery, threads, groups, edits, narration, cards, files and message actions |
| [Access and continuity](parity-v2/gaps.md#access-and-continuity) | 12 | 18 | 12 | SSH, Cloud, gateway changes, migration, offline state, Quick Actions, notifications |
| [Work and files](parity-v2/gaps.md#work-and-files) | 3 | 24 | 2 | Reminders, repeats, Jobs, Goals, Kanban, Tiles, changes, artifacts and project context |
| [Live tools](parity-v2/gaps.md#live-tools) | 12 | 6 | 3 | Voice, phone calls, browser handoff, protected autofill, computer control and terminal |
| [Other clients and accounts](parity-v2/gaps.md#other-clients-and-accounts) | 14 | 0 | 4 | OpenClaw, device permissions, system sharing, shortcuts and task integration |
| **Total** | **81** | **124** | **49** | **205 workflows** |

The [workflow register](parity-v2/hq-v2-workflows.csv) keeps the original IDs and provides acceptance tests, reference locations, remote limitations, companion destinations and iOS changes. A feature can exist locally and still fail for a remote profile. For example, following a link into Workspace can require a second sign-in and does not resume the same conversation or carry a draft.

## What makes chat feel different

[See the two fictional chat examples](parity-v2/chat-and-cards.md#what-appeared-on-mac) · [Run the checks](parity-v2/verification.md#how-to-repeat-the-checks)

I ran 72 checks with fictional messages through the Mac UI, directly and with local Hermes display functions. **51 differed on each path**. The same counts and individual outcomes reproduced in the 2.0.4 package. Fifty differences were common to both paths. The gateway suppressed a Bot Chat silence signal in one case, but also dropped a tool failure flag in another. Fixing only the renderer would leave work unfinished.

| What users see | What must happen | Evidence |
|---|---|---|
| A literal user message can disappear on reload. An assistant’s decorated silence marker can become a reply. | Preserve the speaker’s own words, examples and incomplete brackets. End a genuine silent assistant turn without an empty bubble. | Q01–Q06, B01–B09, B46–B47 |
| Memory, routing text, task snapshots, heartbeat, steering, attachment text and scheduled delivery wrappers can reach chat. | Separate the user’s request and actual result from machine-generated context. Preserve visible captions and quoted examples. | Q07–Q20, Q58–Q67 |
| Tagged reasoning can show while streaming and after reload. | Apply one rule to the final answer, both searches, previews, copy, read-aloud input and export. Handle split and unfinished tags. Keep code literal. | Q21–Q32, B24–B31, B63–B72 |
| Short progress notes can remain as extra replies after work settles. | Fold eligible narration and successful housekeeping into expandable work. Keep failures, choices, attachments and the final answer visible. Honor each layout. | Q33–Q46, B32–B35, B43–B54 |
| Background updates, scheduled questions and repeated deliveries can crowd the transcript. | Group related updates in time order and preserve task, speaker, date, paging and reply boundaries. A decision must remain actionable. | Q47–Q67 |
| A model change, failed request or withheld result can look like a missing response. | Show a concise status with a truthful reason and an appropriate next action. | Q68–Q76, B16–B18 |

Of the **76 quieter-chat checks**, 40 are missing, 27 partial, five present in source and four still need proof. These checks refine the workflows above. [See each rule and exception](parity-v2/chat-and-cards.md#calmer-chat) or [inspect every replay result](parity-v2/hq-v2-observations.csv).

## Which rich cards still need work

All eight new examples accepted by the native helpers missed the expected presentation or controls on Mac. They covered an outbound draft, an ask-to-act question, a message alert, a check-in suggestion, products, an order, flights and hotels. Saved examples also exposed lost task receipts and proposals, redundant lead text and internal answer metadata. Some underlying data remains available in tool history.

The [card checklist](parity-v2/chat-and-cards.md#conversation-cards) contains **106 behavior checks** across 88 conversation checks and 18 Quick Actions checks. Eighty-five are missing and 21 partial. A single card can have several checks for rendering, actions, staleness and recovery.

| IDs | Family | What parity includes |
|---|---|---|
| R01–R09 | Approvals and questions | Review, protected input, recommended answers, minimize, answer later, expiry and settled receipts |
| R10–R20 | Drafts and asks | Recipient and original context, edit, review, send, skip, choices, replacement and different expiration rules |
| R21–R32 | Alerts and check-ins | Tool and plugin alerts, detection, digest, severity, reply, investigation, follow-up, suggestion deck, dismiss and undo |
| R33–R47 | Work | Task and goal proposals, task closure and undo, delegated runs, child reports, steps, large outputs and inline file changes |
| R48–R58 | Results | Images, attachments, generated pages, element comments, pinning, videos, website previews, diagrams, equations, interactive tables and pull requests |
| R59–R66 | Live activity | Memo, voice summary, call approval and result, browser, screen, queue and OpenClaw checklist |
| R67–R80 | Shopping and travel | Compare, select, watch, approve and track a specific order, flight or stay without duplicate action |
| R81–R88 | Card state | Restore full inputs, associate replies and receipts, handle refusal and safe retry, suppress duplicates and respect capabilities |
| R89–R106 | [Quick Actions](parity-v2/chat-and-cards.md#quick-actions-cards) | Configurable dashboards, work, pinned chats, Bot and group cards, health, usage, approvals, running helpers, live tools, proactivity and Quick Ask |

## What changed on iPhone and iPad

Build 1708 retained all 1,730 Swift files in the reviewed native product directories. Of these, 1,682 were byte-identical and 48 changed. Three files were added. The [51-file comparison](parity-v2/hq-v2-mobile.csv) identifies the changed behavior and the test for each. The same native helpers accepted the eight rich-card examples. Rebuilding the Mac card stack on the phone would duplicate existing behavior.

- **Files takes more taps.** With an eligible live Hermes chat, working folder and shortcut enabled, HQ opened Files in one tap. In 1708, Inspector → Files takes two. In the later public iPhone preview, Chat menu → Inspector → Files takes three. The iPad preview keeps the two-tap path. Room and read-only eligibility needs its own check. [See the tested paths](parity-v2/verification.md#opening-a-project-folder).
- **Attention can be harder to see or hear.** A uniform blue dock dot replaces counts and urgency cues. Changing only an issue description can leave an outdated accessibility value. The fresh phone list also stops promoting Needs Input and Working as distinct sections. Filters remain.
- **Pin migration needs both cases.** An explicitly saved four-item order survived. A user relying on the previous implicit fourth Workspace destination can lose one-tap access. Test the two cases separately.
- **Keep the fixes in 1708.** Unconfirmed messages now retain their full text. Explicit thread context ends at the selected message. Those earlier findings should stay closed under regression tests.
- **Reconcile the tests and visuals.** One outdated test prevents a clean test build. The matched phone comparison found 31 failures unique to v2 and nine shared with HQ. Several are old layout or default expectations. The contrast result, launch background, stale badge and shared compact-filter crash merit specific checks. The in-app What’s New entry still identifies 1.0.6.

[Inspect all 40 phone failures and iPad follow-ups](parity-v2/hq-v2-apple-tests.csv) · [Review all 95 originally skipped tests](parity-v2/hq-v2-retests.csv)

## Less visible gaps

- [40 interactions](parity-v2/gaps.md#additional-interactions) cover starter prompts, command aliases and arguments, file and folder mentions, skills, side questions, background work, model-only instructions, draft races, pane sizing, the plan meter and updates during active work. [Source locations](parity-v2/hq-v2-details.csv)
- [125 navigation entries](parity-v2/hq-v2-routes.csv) map destinations, search, pinning and companion access. The [36 shortcuts](parity-v2/hq-v2-shortcuts.csv) include two collisions. ⌘N starts a Bot instead of HQ’s new chat. ⇧⌘G opens Gateways where HQ finds the previous match.
- [81 actions](parity-v2/hq-v2-actions.csv) cover device requests, Quick Actions, system intents and notification responses. Test who owns the action and which account receives the result, including when the app is closed.
- [62 client sync records](parity-v2/hq-v2-sync.csv) distinguish local preferences, libraries and families of related settings. [100 Hermes keys](parity-v2/hq-v2-settings.csv) track gateway configuration separately. Ninety-five values passed a write and reload test. Runtime enforcement and effects still need proof.
- **The packaged Mac Workspace phone client points at a placeholder host.** The compiled helper and the public source identify `api.samplehost.invalid`. The iOS archive input uses the production service host. Verify the intended integration before offering calling in the Mac preview. No call was placed.
- **A side-chat title can briefly overlap the header actions.** A long title at 520 × 500 overlapped by 4.5 CSS pixels during resizing in all three Mac snapshots. The measured gap recovered within two animation frames. This explains why the same design test can fail and then pass. See [F41](parity-v2/release.md#mac-layout-and-keyboard).
- **Helpers can take keyboard focus back.** After Escape, a queued focus change can select Collapse over a newly chosen helper row. Enter then closes the panel. Both drafts survived in the test. See [F42](parity-v2/release.md#mac-layout-and-keyboard).

## Release sequence

1. **Protect the account and existing work.** Migrate pins, session identity, drafts, unsent files and queued messages. Verify offline launch, reconnect, gateway switching, rollback and two profiles with identical Bot names. Require a safe outcome for every pending approval, send and transaction.
2. **Close the chat and card differences.** Rerun all 72 observations on both paths. Add acceptance tests for the remaining Q and R checks. Compare a running turn, a restored turn and a second device acting first.
3. **Finish each workflow end to end.** Test local and remote accounts, direct search and pins, shortcuts, unavailable capabilities, app termination and external entry points. Keep the working context through any handoff.
4. **Test the exact signed builds.** Reconcile every unexplained failure, skip and changed default. Check physical devices, notifications, accessibility, extensions and real provider behavior with controlled test accounts. Retain the prior version until migration and rollback work.

The [release register](parity-v2/hq-v2-release.csv) distinguishes 19 reproduced findings, 14 confirmed observations, seven open checks and two behaviors to protect. These are overlapping findings. Adding the supporting registers to 205 would count the same features several times.
