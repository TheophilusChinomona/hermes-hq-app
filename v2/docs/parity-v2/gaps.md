# All 205 Mac workflow gaps

[Audit overview](../hq-v2-parity.md) · [Source locations and tests](hq-v2-workflows.csv) · [Chat and cards](chat-and-cards.md) · [Release findings](release.md)

Mac source at 15a7b38. **81 missing and 124 partial.** Each item says what is missing or what has to survive the port. Search the stable ID in the workbook for the HQ behavior, a test, both source locations, remote restrictions and related iOS changes. A command that opens another app counts as a handoff.

P0 marks the 49 gaps I would check first because of access, lost work, private information or actions that affect other people. P1 covers daily use and specialist tools. P2 covers refinements. All three belong in a full parity release.

| Area | Missing | Partial | Total | P0 |
|---|---:|---:|---:|---:|
| [Access and continuity](#access-and-continuity) | 12 | 18 | 30 | 12 |
| [Bots and conversations](#bots-and-conversations) | 14 | 42 | 56 | 18 |
| [Work and files](#work-and-files) | 3 | 24 | 27 | 2 |
| [Live tools](#live-tools) | 12 | 6 | 18 | 3 |
| [Settings and extensions](#settings-and-extensions) | 26 | 34 | 60 | 10 |
| [Other clients and accounts](#other-clients-and-accounts) | 14 | 0 | 14 | 4 |
| **All** | **81** | **124** | **205** | **49** |

Also see [four unresolved workflows](#four-workflows-that-need-proof), [separate platform requirements](#other-platforms) and [40 finer checks](#additional-interactions). For the 36 narrow actions already found in source, use the [complete inventory](hq-v2-workflows.csv).

## Access and continuity

### Gateways and continuity

- **M01 · First-run setup by host**<br>
  *Partial · P1*<br>
  Local discovery and adding an HTTPS gateway work. The guided choice of host, installation handoff, version check and repair paths are incomplete.
- **M02 · Gateway accounts and protected sign-in**<br>
  *Partial · P0*<br>
  HTTPS Nous browser sign-in, renewal and cancellation exist. Cover credentials, access-proxy challenges and recovery for older or incompatible gateways.
- **M03 · SSH connection and local forwarding**<br>
  *Missing · P1*<br>
  No SSH host enrollment, trust review, key selection, tunnel lifecycle or forwarding of private preview services in this window.
- **M04 · Manage saved gateways**<br>
  *Partial · P0*<br>
  Encrypted accounts, reopen, reauthenticate and forget exist. Renaming requires sign-in. Verify distinct identities on one endpoint and sign-out without losing other accounts.
- **M05 · All Gateways and background connections**<br>
  *Missing · P1*<br>
  One account per window. No merged All Gateways list with background reachability, unread counts and account-specific results.
- **M06 · Safe gateway changes**<br>
  *Partial · P0*<br>
  Windows separate accounts. Check the outgoing microphone, Talk, screen control and pending voice review when activating another window or closing the owner.
- **M07 · Hermes Cloud onboarding**<br>
  *Missing · P1*<br>
  No cloud agent picker, creation, compute selection, provisioning progress, attachment or sleeping-agent recovery.
- **M08 · Cloud management and Desktop**<br>
  *Missing · P2*<br>
  No hosted agent lifecycle, team, spend, storage, environment or hosted Desktop management.
- **M09 · Offline launch and last-known data**<br>
  *Partial · P0*<br>
  Preferences and text drafts persist. Offline launch lacks an equivalent account-scoped roster, recent transcripts, page cache and reconciled return to the last chat.
- **M10 · Recovery and workload gating**<br>
  *Partial · P0*<br>
  Reconnect, replay and retry exist. Verify outage backoff, power state, token expiry, sleep, cloud wake and one final answer after a gap.
- **M11 · Cross-client reconciliation**<br>
  *Partial · P0*<br>
  Some profile and session changes sync. Local read markers, hidden artifacts, bookmarks, layouts and libraries need cross-client conflict handling.
- **M12 · Read-only and feature availability**<br>
  *Partial · P0*<br>
  Some remote pages and write paths are guarded. Check every menu, shortcut, pin and write on read-only, legacy, offline and plugin-limited gateways.
- **M13 · Migration of local state and identities**<br>
  *Partial · P0*<br>
  The preference importer handles selected settings and pin aliases. It cannot migrate native credentials, group history, read state, unsent work, files, libraries or caches.

### Navigation and windows

- **M14 · Pin, reorder and restore destinations**<br>
  *Partial · P1*<br>
  Rail pin, unpin and reset exist. Restore native ordering, separators, per-account layouts, hidden slots and a reorder control. Preserve dormant IDs.
- **M15 · Open Quickly and direct search**<br>
  *Partial · P1*<br>
  Search reaches Bots, settings and tools. Check cross-profile history, dynamic plugin pages, all old aliases, deep targets, unavailable controls and focus restoration.
- **M16 · Inspector tabs and workspace restoration**<br>
  *Partial · P1*<br>
  Activity, Library, Tool calls and Sessions exist. Browser and thread borrow the pane. Native dynamic tabs, simultaneous views, terminal, review and restoration remain incomplete.
- **M17 · Independent Mac windows**<br>
  *Partial · P1*<br>
  Gateway windows and a separate companion exist. Restore independent Settings, Tasks, file viewers and tools with per-item focus, state and account ownership.
- **M18 · Menus, typing and keyboard discovery**<br>
  *Partial · P1*<br>
  Core shortcuts and menus exist. Restore command-number hints, window-aware actions and typing into the appropriate composer without stealing editor input.
- **M19 · Dock and external entry points**<br>
  *Missing · P1*<br>
  No equivalent Dock quick launch, recent routes, global new-chat action or active Talk mute and end controls.
- **M20 · Mac desktop conventions**<br>
  *Partial · P2*<br>
  Window size and system color mode persist. Check system title-bar double click, native toolbar behavior, usage indicators and restoration across displays.
- **M21 · Distribute, update and recover the Mac client**<br>
  *Partial · P0*<br>
  Private signed packaging exists. No preview update feed, check, defer, recovery, restart or in-app release history matching the old distribution channel. The inspected 2.0.4 release excludes an automatic updater.

### Quick Actions

- **M23 · Personal Quick Actions pages**<br>
  *Missing · P1*<br>
  No personal Quick Actions canvas with pages, sections, gallery, presets, rearrangeable sizes and retained unavailable targets.
- **M24 · One-tap actions and routines**<br>
  *Missing · P1*<br>
  No configurable one-tap action or multi-step routine for chat, memo, Talk, send, work, prompts, commands, folders, links or dashboards.
- **M25 · Interactive live cards**<br>
  *Missing · P1*<br>
  Tiles do not supply the Quick Actions live cards for approvals, tasks, work, usage, running chats, screen, browser and check-ins.
- **M26 · Quick Ask and inline replies**<br>
  *Missing · P2*<br>
  No quick typed or dictated question, profile preset and streaming answer inside a shortcut card.

### Notifications and presence

- **M35 · Notification controls by event**<br>
  *Partial · P1*<br>
  Desktop alerts, previews, per-Bot mute and Inbox opt-in exist. Restore categories for decisions, questions, failures, completions, credits and plugins.
- **M36 · Push setup and private delivery**<br>
  *Missing · P0*<br>
  Local notifications need an active app. No equivalent device enrollment, test, key lifecycle, add-on compatibility and protected background push.
- **M37 · Route, deduplicate and clear alerts**<br>
  *Partial · P0*<br>
  Task and delivery clicks route locally. Confirm background sessions, duplicate events, cold launches, focused windows with a different chat, badges, peeks and clearing.
- **M38 · Act on an approval from a notification**<br>
  *Missing · P0*<br>
  No authenticated Allow Once or Deny from the alert with expiry and answer reconciliation. Check Watch mirroring on eligible phones.
- **M39 · Computer activity and attention notices**<br>
  *Missing · P1*<br>
  Screen viewing is available on request. No equivalent start-of-computer-use notice with deduplication, expiry and a link to watch.

## Bots and conversations

### Bots

- **M91 · Show activity through the bot’s face**<br>
  *Partial · P1*<br>
  Bot shapes and a working animation exist. Restore the activity-specific faces for reading, thinking, browsing, messaging, asking, success and failure, including still poses.
- **C17 · Choose a bot handle independently of its display name**<br>
  *Partial · P1*<br>
  A handle is generated from the name. Let the user choose and validate a distinct handle, title and description before creating a Bot.
- **C18 · Customize a bot’s portrait**<br>
  *Partial · P1*<br>
  Shape, color, shuffle, photo and undo exist. Restore crop and framing controls, native face styles and retrying only the failed picture.
- **C19 · Duplicate an existing Hermes bot**<br>
  *Missing · P1*<br>
  No duplicate-from-selected-Bot workflow with a separately identified copy and a safe retry.
- **C20 · Delete a non-primary bot**<br>
  *Missing · P1*<br>
  Hiding is available. Confirmed deletion of an eligible non-primary Bot is absent from the profile controls.
- **C21 · Customize pinned bots and show chats beneath them**<br>
  *Partial · P1*<br>
  Pin, reorder, hide and sections work. Restore pins as rows and global or per-Bot choices for pinned and recent child chats beneath the Bot.
- **C22 · Mute a bot or room for a fixed duration**<br>
  *Partial · P1*<br>
  Only an on or off mute. Add automatic expiry at one hour, eight hours or one week and early unmute for Bots and rooms.
- **C23 · Distinguish the signed-in account from local display identity**<br>
  *Partial · P1*<br>
  The footer prefers a gateway label over local identity. Expose the signed-in user, Nous status and distinction between account and local display settings.

### Chat history

- **C03 · Triage conversations by state and age**<br>
  *Partial · P1*<br>
  Per-Bot state and age filters exist. Restore a combined all-Bot inbox, project filters and attention from settled answerable cards.
- **C04 · Pin chats and manage per-chat unread state**<br>
  *Partial · P1*<br>
  Pin and read controls exist. Remote pinned, unread and archived queries are restricted. Check partial lists, concurrent arrival during bulk mark-read and cross-device sync.
- **C06 · Archive, undo and restore chats**<br>
  *Partial · P0*<br>
  Archive, eight-second Undo and Archived restore exist per Bot. Prove protected task chats and externally changed rows cannot be archived through stale menus.
- **C07 · Delete an eligible saved chat**<br>
  *Partial · P0*<br>
  Delayed delete, Undo and draft guards exist. Verify task-owned, unloaded read-only and active chats, failed commits, bulk operations and quit during the delay.
- **C08 · Organize sessions under projects**<br>
  *Partial · P1*<br>
  Projects and folders exist in a separate tool. Bring create, new chat, favorite, default Bot, project files and settings together in the session drawer.
- **C10 · Follow side threads while a main turn runs**<br>
  *Partial · P0*<br>
  An anchored branch and separate draft exist. Missing full thread lists, read state, busy routing, queue drain, automatic return, context bridging and recovery.
- **C57 · Switch sessions from the Mac chat’s tab strip**<br>
  *Missing · P1*<br>
  No per-Bot horizontal chat tabs with priority, selected side chat, running state, unread marks and tab context menus.

### Group chats

- **C25 · Edit membership and inspect a room**<br>
  *Partial · P1*<br>
  Member list and eligible edits exist. Restore full group info, individual Bot links, room picture, activity and capability-aware member administration.
- **C26 · Organize and disband rooms**<br>
  *Partial · P1*<br>
  Some roster organization and mute controls apply. Cover room sections, pin and read synchronization, confirmed removal and gateway disband.
- **C27 · Continue older app-run groups**<br>
  *Missing · P0*<br>
  The app reads gateway-hosted rooms. No fallback host or migration path found for older client-run conversations and unseatable members.
- **C29 · Handle hosted approvals and paused discussions**<br>
  *Partial · P0*<br>
  A pending group approval can be answered. Restore paused discussion resume, per-seat approval modes, multiple decisions, expiry and remote settlement.
- **C30 · Set a hosted room’s purpose and routing**<br>
  *Missing · P1*<br>
  No Room Context editor for purpose, bounded notes, routing policy and lead Bot, including unsupported-gateway behavior.

### Composer

- **C33 · Switch models and adjust controls from the chat header**<br>
  *Partial · P1*<br>
  The model label and composer picker handle model and effort. Restore a direct header picker, favorites, context, Fast, approval mode and full-access controls where eligible.
- **C35 · Favorite frequently used slash commands**<br>
  *Partial · P1*<br>
  A saved slash command can be starred in the prompt library. Add favorites to the searchable command catalog with availability and argument handling.
- **C36 · Attach links as removable context**<br>
  *Missing · P1*<br>
  Pasting a URL or asking about a page adds text. Dedicated validated, deduplicated, removable link attachments are absent.
- **C59 · Expand and resize a long Mac draft**<br>
  *Partial · P1*<br>
  The field grows with text. Restore explicit expansion, drag height, collapse, caret and scroll position for long drafts.

### Delivery

- **C38 · Recover interrupted or ambiguous sends after restart**<br>
  *Partial · P0*<br>
  A protected recovery copy can retain text and file names. Reconcile ambiguous acceptance, reattach individual files, restore the owner safely and prevent duplicate retries.
- **C39 · Preserve approvals across reconnects and expiry**<br>
  *Partial · P0*<br>
  Review matching, replay, expiry and optional denial reasons exist. Add durable outcomes under the originating turn, external settlement, authenticated background decisions and stale-action recovery.
- **C40 · Resume a partially answered clarification**<br>
  *Partial · P0*<br>
  Unchanged prompts keep in-memory drafts on reconnect. Check process restart, partial locks, late answers, pending siblings, question history and a decision from another device.

### Message actions

- **C11 · Edit and rerun an earlier user message**<br>
  *Partial · P0*<br>
  Edit rewinds a saved user turn before resending. Attachments and protected turns are excluded. Verify loss-free recovery after rewind succeeds and submission fails.
- **C12 · Regenerate the latest answer in place**<br>
  *Partial · P0*<br>
  Regeneration uses the latest eligible saved text prompt. Compare attachment prompts, unloaded history, interrupted runs and the retry path after a committed rewind.
- **C15 · Share one answer or the full chat through system destinations**<br>
  *Partial · P1*<br>
  Full history paging and saving a Markdown transcript exist. Missing system sharing of an individual answer and full-chat destination choices, including share-safe card text.
- **C16 · Export a transcript with format and privacy controls**<br>
  *Partial · P0*<br>
  Desktop writes Markdown from message text. No equivalent HTML or JSON transcript, redaction controls or reliable treatment of private markup, card markers and partially loaded groups.
- **C31 · Show all reactions and counts**<br>
  *Partial · P1*<br>
  Only one reaction attributed to the user survives projection. Restore other participants, counts, multiple emoji, room support and reaction visibility preferences.

### Live activity

- **C51 · Inspect large tool results and copy an entire run**<br>
  *Partial · P1*<br>
  Results truncate after 24,000 characters. Add a paged full-output request, explicit unavailable or expired state and copy all steps for one run.
- **C52 · Show provider status and optional thinking rows**<br>
  *Partial · P1*<br>
  A generic working row, verbs and elapsed time exist. Restore provider wait and fallback status, timed reasoning controls and appropriate hidden-text treatment.
- **C54 · Follow teammate waits and background work in chat**<br>
  *Partial · P1*<br>
  Helpers, subprocesses and session activity exist. Restore the conversation shelf for teammate waits, background results, attention and dismissal with links to the owning work.
- **C55 · Act on task and goal proposals directly in replies**<br>
  *Missing · P1*<br>
  No task, list or goal proposal card in a reply with accept, revise, inspect, return to goal chat and failure state.
- **C56 · Confirm or undo a task closure from chat**<br>
  *Missing · P0*<br>
  No in-chat task closure review with Mark Done, Keep Open, Undo and honest failed-write recovery.
- **C60 · Reopen a saved progress summary and its notes**<br>
  *Partial · P1*<br>
  Tool groups and live helper details exist. Restore the saved progress summary, timeline, notes and exact run identity after reopening.
- **C61 · Review grouped updates between replies**<br>
  *Missing · P1*<br>
  No chronological Updates group for background work, bot exchanges, repeated scheduled briefings, file-only turns and helper results. Tool grouping covers a different subset.

### Chat utilities

- **M61 · Compare bot profiles and safely change identity**<br>
  *Partial · P1*<br>
  Bot Info and profile controls exist. Restore searchable side-by-side profile facts, folder and skill comparison, separate handle changes and validated identity migration.
- **M62 · Restore a bot’s unsaved instructions**<br>
  *Partial · P0*<br>
  Staged instruction review and conflict guards exist. Persist an unsaved draft by account and Bot and recover it after closure or restart, respecting read-only access.
- **M63 · Inspect and copy session details**<br>
  *Partial · P1*<br>
  Session and context data are scattered. Add one copyable facts view with stored and current IDs, gateway, folder, model, repository, usage and status.
- **M64 · Compare model prices and plan headroom**<br>
  *Partial · P1*<br>
  Usage and context totals exist. Restore searchable model pricing, per-session spend, subscription and credit headroom integrated into chat.
- **M65 · Respond to credential and verification prompts**<br>
  *Partial · P0*<br>
  Secure inputs exist for secret, sudo and Vault challenges. Verify specialized account forms, one-time-code suggestions, authorized dictation, cancellation and no retention.
- **M66 · Review a proposed outbound draft**<br>
  *Missing · P0*<br>
  draft_message appears as a generic step. Restore the recipient and thread preview, review, edit, explicit Send or Don’t Send, replacement rules and delivery receipts.
- **M67 · Respond to an ask-to-act card**<br>
  *Missing · P0*<br>
  ask_to_act has no interactive card. Restore source, quoted context, recommendation, alternatives, optional prepared reply, edit and a distinct send confirmation.
- **M68 · Reply to an external-channel alert**<br>
  *Missing · P0*<br>
  Structured tools, plugin cards and alert prose do not yield the native alert with thread, source, digest, reply, tailored actions and delivery status.
- **M69 · Expand a reply table into a working view**<br>
  *Partial · P1*<br>
  Markdown tables scroll. Delimited files have a separate viewer. Restore an expanded chat table with fixed headings, sort, row tracking and cell, row, column or TSV copy.
- **M70 · Preview video and audio in context**<br>
  *Partial · P1*<br>
  The file dialog plays some audio and video. Restore inline thumbnails, expanded media playback, navigation and a reusable independent viewer.

### Files and media

- **C42 · Restore attachment drafts and retry individual uploads**<br>
  *Partial · P0*<br>
  Files remain staged in memory and recovery lists names. Restore persistent per-chat references, per-file progress, missing-file repair, retry and cleanup.
- **C44 · Page, zoom, annotate and share photos**<br>
  *Partial · P1*<br>
  An image preview exists. Restore paging through related media, zoom, markup, save, system sharing and returning a marked-up image to the composer.
- **C45 · Read generated pages and ask about a specific element**<br>
  *Missing · P1*<br>
  No contextual HTML page card with element selection, comments, linked revisions and a question about a specific point. Tiles can display a limited static preview.
- **C46 · Browse working files and inspect changes from a reply**<br>
  *Partial · P1*<br>
  Folder-scoped local Git inspection works. Restore changed-file cards, inline edit previews and direct jumps to the matching bot folder or revision from a reply.
- **C62 · Pin a generated artifact directly from its chat**<br>
  *Partial · P1*<br>
  A loaded chat file can be selected for Tiles. Restore one-step pinning from a generated page, media, file or path into the durable account artifact collection.

### Rendering

- **C47 · Typeset formulas and render Mermaid diagrams**<br>
  *Missing · P1*<br>
  Markdown, highlighted code and tables exist. Math typesetting, Mermaid diagrams, image copy and their failure fallbacks are missing.
- **C48 · Display rich website links**<br>
  *Partial · P1*<br>
  Web anchors and image-link buttons exist. Restore a rich chip with title, favicon, address, lookup fallback, cache and link-opening preference.

## Work and files

### Tasks

- **M90 · Schedule and withdraw task reminders**<br>
  *Partial · P0*<br>
  Polling, local receipts and withdrawal work while the app runs. Cover scheduling across quit, system limits, time changes, suspended accounts and duplicates on another device.
- **W14 · Manage lists, sort and triage in bulk**<br>
  *Partial · P1*<br>
  List names, colors, filters, sorting and bulk changes exist. Resolve manual ordering, the 200-row selection cap and retries after partial success.
- **W15 · Set start dates, timed deadlines and repeats**<br>
  *Partial · P1*<br>
  Dates, timed due values and supplied repeat choices exist. Check arbitrary intervals, completion-relative repeats, time-zone changes and preserving unsupported rules.
- **W19 · Continue a task conversation and review deliverables**<br>
  *Partial · P1*<br>
  Continue chat, open references and prepare a change request exist. Complete sharing, inline answer routing and review of all result types across devices.

### Goals

- **W23 · Coordinate goal teams, check-ins and plans**<br>
  *Partial · P1*<br>
  Teams, lead, weekly review, proposed-plan draft and proposal review in Tasks exist. Complete in-chat plan acceptance, changes, linked discussion and undo across clients.

### Kanban

- **W10 · Follow dependencies, activity and live logs**<br>
  *Partial · P1*<br>
  Dependencies, evidence, runs, activity and logs exist. The board polls every eight seconds. Prove live log continuity, push events, counts and clean recovery on board switch.

### Jobs

- **W02 · Build and edit schedules**<br>
  *Partial · P1*<br>
  Frequency, custom schedule, Bot, delivery and model fields exist for supported local prompt jobs. Cover non-prompt jobs, all delivery modes, remote edit and preservation of unknown settings.
- **W03 · Start from a blueprint**<br>
  *Partial · P1*<br>
  Local blueprint loading and review exist. Verify every required template field, a missing integration, stale templates and remote access.
- **W04 · Run on demand and inspect past results**<br>
  *Partial · P1*<br>
  There are local run-now and run-history paths. Confirm actual dispatch, delayed output, failed creation followed by retry, session links and remote history.
- **W05 · Track jobs across bots and resolve issues**<br>
  *Partial · P1*<br>
  Combined attention and per-profile dismissal exist. Check all-Bot filtering, event freshness, overdue jobs, paused gateways and recurrence after a new error.

### Tiles

- **W25 · Generate, revise and duplicate a tile**<br>
  *Partial · P1*<br>
  New, revise and variation requests pass through a draft and a result review. Restore reliable in-progress state and result association through cancellation, restart and a different device.
- **W26 · Interact with a live tile**<br>
  *Partial · P0*<br>
  HTML is scriptless and offline. Explicit actions stage a reviewable request. Reconcile native live refresh and interactive elements without granting untrusted pages automatic send or file access.
- **W27 · Schedule updates and recover failures**<br>
  *Partial · P1*<br>
  Job links, schedule editing, update and page controls exist. Verify the full fix-and-rerun loop, stale data, orphan jobs, model fallback and a partially failed batch.
- **W28 · Browse versions, roll back and share a snapshot**<br>
  *Partial · P1*<br>
  Local HTML version preview, restore and snapshot copy exist. Check cross-client histories, remote rollback, share destinations and recovery when the file or version index changes.

### Files

- **W30 · Browse the artifact library across conversations**<br>
  *Partial · P1*<br>
  Only loaded conversations feed the file list. Restore the full account artifact index, date and kind views, media shelf, sharing, stable pinning and source links.
- **W31 · Browse the bot’s actual working directory**<br>
  *Partial · P1*<br>
  A user-selected local folder can be browsed. Add the remote Bot filesystem, current chat working folder, permission-aware jumps, portable paths and sharing.
- **W32 · Review repository changes and per-file diffs**<br>
  *Partial · P1*<br>
  Staged and working Git diffs are available under a local folder grant. Restore remote repository discovery and a direct handoff from a changed-file card.
- **W33 · Follow linked notes and inspect spreadsheets**<br>
  *Partial · P1*<br>
  Delimited data has a dedicated viewer. Restore native workbook sheets, linked notes, heading navigation, full copy options and fallback rendering.
- **W34 · Manage repeated and hidden artifacts**<br>
  *Partial · P1*<br>
  Repeat counts and local hiding exist for loaded files. Missing account-wide reconciliation of hidden items, related pin removal and restoration across all chats.
- **W35 · Ask about an open artifact**<br>
  *Partial · P1*<br>
  The file viewer can stage a path and question. Complete HTML context, remote source identity and read-only handling without displacing a draft or reply target.

### Projects

- **W36 · Organize project conversations and defaults**<br>
  *Partial · P1*<br>
  Basic projects, folders and conversations exist. Restore project-specific pins, quiet-chat rules, Done, icons, color, Bot, model and reasoning defaults.
- **W37 · Follow branches and pull requests from project chats**<br>
  *Missing · P1*<br>
  No integrated repository and branch picker, pull-request pipeline, checks, diff comments, CI repair and eligible merge from a project chat.

### Subagents

- **W38 · Monitor the gateway-wide Spawn Tree**<br>
  *Partial · P1*<br>
  Subagents and process controls exist. Restore the live cross-Bot tree, per-chat hierarchy, totals, models, timing, paused state and source jumps.

### Insights

- **W39 · Inspect gateway health and maintain Hermes**<br>
  *Partial · P1*<br>
  Local diagnostics, setup and logs exist. Complete one gateway-wide status and maintenance view with versions, active work, messaging, restart, update and recovery.
- **W40 · Compare usage across the whole gateway**<br>
  *Partial · P1*<br>
  There are usage and provider views. Verify complete all-Bot history, 7, 30 and 90 day charts, model totals, cost estimates and busiest-day drilldown.
- **W41 · Explore skills and memory on Star Map**<br>
  *Missing · P2*<br>
  Skills and memory lists exist. The interactive map, map to list switching, related nodes, usage and expandable memory cards are absent.

### Sessions

- **W42 · Import external coding conversations**<br>
  *Missing · P1*<br>
  No native Claude Code or Codex session picker, search, turn preview, target selection and duplicate-safe import in the primary window.

## Live tools

### Browser, computer and terminal

- **M51 · Persist and reopen browser workspaces**<br>
  *Partial · P1*<br>
  The partition and tab store are in memory. Restore account sign-ins, profile pins, per-chat selected tabs after relaunch, detached viewing and browser preferences.
- **M52 · Collaborate on the same live page**<br>
  *Missing · P1*<br>
  No gateway contract for reading or acting on the same preview, pointing at elements, highlighting changes or rejecting requests for a different chat.
- **M53 · Private app previews**<br>
  *Missing · P1*<br>
  The page opens on this Mac. There is no connected-host preview resolution, tunnel lifecycle or clear recovery for a remote localhost link.
- **M54 · Protected browser autofill**<br>
  *Missing · P0*<br>
  No origin-matched password chooser or document-bound fill. Never pass credentials to a different tab or document after navigation.
- **M55 · Watch Browser and take control**<br>
  *Missing · P1*<br>
  No discovery, stream, tab and dialog handling, manual takeover or return for the Bot’s browser. The separate computer screen is a different feed.
- **M56 · Select and refresh the browser profile**<br>
  *Missing · P1*<br>
  Missing browser ownership choice, Chrome profile copy and refresh, sign-in handoff, visible mode and confirmation when changing control.
- **M58 · Advanced display controls and screenshots**<br>
  *Partial · P1*<br>
  Basic reconnect and control exist. Complete setup, display and key modes, step screenshot history, zoom and unavailable or expired image handling.
- **M59 · General terminal on the bot’s computer**<br>
  *Missing · P0*<br>
  The terminal runs local setup wizards and CLI chat. General shells need opt-in, access checks, a lock, privacy on backgrounding and separate grants for each computer.
- **M60 · Persistent terminal sessions and controls**<br>
  *Missing · P1*<br>
  Setup has terminal input and selection. Missing retained shell tabs, reconnect, paste review, key bar, font and explicit end-session controls.

### Audio and calls

- **M41 · Live dictation and transcription choices**<br>
  *Partial · P1*<br>
  The Mac records then transcribes via local Hermes. Add live partials, on-device recognition options, Parakeet, route availability and fallback.
- **M42 · Voice notes as messages**<br>
  *Missing · P1*<br>
  Dictation inserts text. Missing an audio message, lock and cancel gestures, accessible controls, review before upload, waveform, transcript and speed control.
- **M43 · Speech synthesis and playback**<br>
  *Partial · P1*<br>
  System speech and per-Bot voice and speed exist. Restore gateway clips, voice samples, cleaned spoken text, routing and interruption recovery.
- **M44 · Hands-free Talk and prompts**<br>
  *Partial · P1*<br>
  Listening, auto-stop, mute and spoken replies work in a modal. A prompt closes it. Add spoken questions, echo and stop handling, minimization and resumption.
- **M45 · Realtime voice and delegation**<br>
  *Missing · P1*<br>
  Missing realtime provider setup, samples, temporary session credentials, streaming duplex audio, handoff to the agent and a durable voice session record.
- **M46 · Voice diagnostics and sound feedback**<br>
  *Partial · P2*<br>
  There are microphone and speaking controls. Complete readiness tests, diagnostics, audio ownership and connection or completion sounds.
- **M47 · Phone service provisioning**<br>
  *Missing · P1*<br>
  No guided call account, phone number, voice and resource setup or readiness repair.
- **M48 · Review and supervise bot calls**<br>
  *Missing · P0*<br>
  No outbound call review of destination and purpose, start confirmation, transcript, question, instruction, hang-up and recovery flow.
- **M49 · Call results and history**<br>
  *Missing · P1*<br>
  No call result card, transcript and outcome history, durable return to the original chat or selective history removal.

## Settings and extensions

### Settings

- **S01 · Find a setting and return to it**<br>
  *Partial · P1*<br>
  Settings search, field links and local capability checks exist. Verify old links, exact-control focus, restoration and dynamic availability after changing accounts.
- **S03 · Sync choices and libraries across clients**<br>
  *Partial · P1*<br>
  Shared Hermes fields persist and selected local preferences export. Missing the full per-key merge, library sync, account separation and device-only exclusions.
- **S04 · Export, import and reset settings**<br>
  *Partial · P0*<br>
  Local appearance, layout and destinations can be previewed and restored. Missing a safe gateway export, separate removal approval and reset retaining secrets, Bots and chats.

### Appearance

- **S05 · Theme, contrast, scale, density and reset**<br>
  *Partial · P2*<br>
  System, light, dark, accent and compact sidebar exist. Fill in native looks, density, contrast, UI scale, corners, transparency and appearance-only reset.
- **S06 · Personalize bubbles and backgrounds**<br>
  *Missing · P2*<br>
  Missing separate bubble and composer styles, chat colors, app or chat backgrounds, inheritance, wash and blur.
- **S07 · Customize activity indicators, top edge and app icon**<br>
  *Missing · P2*<br>
  Working UI exists without the full thinking indicator and ring preferences, top-edge choices or supported icon changes.

### Chat preferences

- **S08 · Choose where tool calls appear and what stays**<br>
  *Partial · P1*<br>
  All five layout choices and Keep or Hide exist. Preserve failures and per-run reveal with hidden steps. Fold eligible narration only in matching compact layouts.
- **S09 · Choose file change summaries and reactions**<br>
  *Missing · P1*<br>
  Missing folded, expanded and off preferences for a per-reply file summary and the independent message-reaction switch.
- **S10 · Customize composer, toolbar and link handling**<br>
  *Partial · P2*<br>
  External links and composer shortcuts exist. Missing composer design, top toolbar choices, installed-browser picker and preferred opening behavior.
- **S11 · Set the default for sending while busy**<br>
  *Missing · P1*<br>
  Running sends are queued and eligible queued items can be steered. Missing a saved Auto, Steer or Queue policy for new instructions.
- **S12 · Control startup, project prompts, splash and tips**<br>
  *Missing · P2*<br>
  No equivalent controls for fresh or last chat at startup, automatic project question, splash and dismissible tips.
- **S13 · Configure Mac new-chat shortcut and Share Menu shortcut**<br>
  *Missing · P2*<br>
  New chat has a fixed shortcut. Missing configurable Command-N destination, Bot and project defaults and a shortcut to macOS Share Menu settings.
- **S15 · Set a device attachment ceiling**<br>
  *Missing · P1*<br>
  Picker and paste limits are hard-coded and differ across surfaces. Restore one visible on-device ceiling, respecting stricter transport limits.

### Interaction preferences

- **M71 · Completion cues, haptics and dictation shortcuts**<br>
  *Partial · P2*<br>
  Microphone choice and desktop alerts exist. Missing separate completion sounds, dictation hotkey and phone haptic equivalents where supported.

### Models

- **S17 · Remember model choices, effort and Fast Mode**<br>
  *Partial · P1*<br>
  Effort and a service tier exist. Missing native per-model effort and Fast Mode memory, favorites, recents, reset and optional Desktop folder sync.
- **S18 · Set and validate a context window**<br>
  *Partial · P1*<br>
  A numeric override with zero for Auto persists. Add detected size, presets, risky-value guidance and a direct link to compression.
- **S20 · Assign helper models by task**<br>
  *Partial · P1*<br>
  Auxiliary fields are discoverable in advanced settings. Complete a per-purpose model picker and explicit return to the main model for each helper.
- **S21 · Maintain named Mixture of Agents presets**<br>
  *Partial · P1*<br>
  Default reference models have an editor and a wizard opens full setup. Add named preset create, copy, validation, default, aggregator and delete in the app.
- **S22 · Set default and fallback models for Tile jobs**<br>
  *Partial · P1*<br>
  Per-tile jobs and page actions exist. Restore gateway defaults and fallbacks, individual override precedence, activity estimates and gateway-wide pause or resume.

### Delegation

- **S23 · Recover unavailable backends and set subagent policy**<br>
  *Partial · P1*<br>
  Delegation settings and ordered fallbacks exist. Diagnose unavailable backends, restore Default and verify model inheritance, limits and reasoning together.
- **S24 · Save and reuse subagent model routes**<br>
  *Missing · P1*<br>
  No complete reusable subagent routes with ordering, endpoint, effort, speed, eligibility, per-route fallback and save, apply or overwrite of presets.

### Providers

- **S25 · Rename and curate provider and model menus**<br>
  *Missing · P2*<br>
  Filtered catalogs do not support persistent provider and model aliases, bulk visibility choices or appending model IDs to built-in menus.
- **S26 · Add and edit custom endpoints and discovered models**<br>
  *Partial · P1*<br>
  Basic provider choices and sign-in exist. Complete custom endpoint and API mode, retain or replace credentials, test, discover, add IDs and set a default.
- **S27 · Manage provider sign-ins and rotating credentials**<br>
  *Partial · P0*<br>
  Supported key and sign-in management exists. Complete named and inherited accounts, single-account removal, rotation policy and exhaustion recovery.
- **S28 · Manage environment values and approved reveal**<br>
  *Partial · P0*<br>
  Local environment search, replacement and deletion exist. Values stay hidden. Scope any supported reveal and copy to explicit permission and verify acquisition help and typed controls.
- **S29 · Inspect Nous billing and allowances**<br>
  *Partial · P1*<br>
  The provider can return plan, allowance, renewal, top-ups and balance. Missing complete signed-out, free, subscription, payment, auto-reload and portal states.

### Hermes settings

- **S31 · Set memory and compression policy**<br>
  *Partial · P1*<br>
  Sizes, memory flags and compression settings persist. The installed engine and memory provider selectors each had only one option. Check alternate providers and effective context.
- **S33 · Auto-archive sessions and set the default project folder**<br>
  *Missing · P1*<br>
  Manual archive and linked folders exist. Restore policy for stale unpinned chats and account-wide default folder precedence before the workspace fallback.
- **S34 · Disable and restore Tasks for the account**<br>
  *Missing · P1*<br>
  Per-item preparation has controls. No account-wide off switch that withdraws Tasks, its tools and preparation, preserves the lists and rolls back on failure.
- **S36 · Set agent limits, terminal backend and output retention**<br>
  *Partial · P1*<br>
  Limits and most backend fields persisted. The Singularity image key was absent even when seeded. Distinguish unsupported backend from a missing editor on the target deployment.
- **S37 · Resolve real browser profile and network conflicts**<br>
  *Partial · P1*<br>
  Real-profile and private-route toggles save. Missing conflict detection and targeted fixes for a debugging endpoint, cloud provider or incompatible engine.
- **S38 · Manage Browser Use Cloud across bots**<br>
  *Missing · P1*<br>
  Raw environment editing cannot manage Browser Use Cloud across Bots, replace or clear its host key and show exactly which profiles were skipped.

### Proactivity

- **M88 · Act on a check-in suggestion deck**<br>
  *Missing · P1*<br>
  Missing check-in recommendation cards, start, hide, undo, synchronized decision state and expiry or replacement of an older deck.
- **S39 · Install and operate bot check-ins**<br>
  *Missing · P1*<br>
  No per-Bot Proactivity installer and restart repair, immediate check-in, open item list, history or pause and resume controls.
- **S40 · Set the scope, pace and delivery of check-ins**<br>
  *Missing · P1*<br>
  No integrated check-in schedule, quiet hours, sources, delivery, guidance, read-only follow-ups, history limits, model cost and teammate settings.

### Capabilities

- **W45 · Find and install from Marketplace**<br>
  *Partial · P1*<br>
  Apps and installed skills are searchable. Complete the combined installable skill and plugin catalog, tiers, filters, ordering, source review, prerequisites and receiving Bot.
- **W46 · Inspect and protect installed skills**<br>
  *Partial · P1*<br>
  Installed skills can be found and enabled. Verify full instructions, tags and provenance. Add supported edit locks, preinstall inspection and confirmed uninstall.
- **W50 · Find and diagnose unhealthy connectors**<br>
  *Partial · P1*<br>
  Per-Bot status and tests exist. Add cross-Bot health, redacted configuration and connector-specific logs with actionable recovery.
- **W51 · Maintain installed plugins and updates**<br>
  *Partial · P1*<br>
  Plugin flags and settings exist. Package operations rely on commands. Add update discovery, automatic checks, in-app update progress and handoff of incomplete work.
- **W52 · Open plugin-provided pages**<br>
  *Missing · P1*<br>
  The extension list lacks dynamic plugin dashboards, per-Bot page ownership, restored destinations and named More or search entries.
- **W53 · Set up and open GBrain**<br>
  *Missing · P1*<br>
  Missing guided GBrain setup, enablement, external initialization and read-only states, owning Bot choice and opening the live plugin page.
- **S47 · Configure a toolset’s backend, model and keys**<br>
  *Partial · P1*<br>
  Bot toolset switches and advanced fields exist. Connect existing backend, model and key choices, separate search and extraction, confirm disabling all, and verify one-time setup.
- **S48 · Configure command servers and advanced MCP authentication**<br>
  *Partial · P1*<br>
  Web and catalog services, keys and tested tools exist. Missing a complete command, arguments, directory, environment and custom-header editor.
- **S49 · Enforce permissions on individual MCP tools**<br>
  *Missing · P0*<br>
  Server switches cannot express per-tool Always Allow, Auto-review, Needs Approval and Blocked. Only offer enforceable values and review the full draft before save.
- **S52 · Install from Git and remove plugins**<br>
  *Partial · P1*<br>
  Plugin commands and settings exist. Add Git source review, instructions, scoped install and uninstall with explicit target and result.

### Apps

- **S50 · Manage connected Nous accounts and tool access**<br>
  *Partial · P0*<br>
  Connect, reconnect and tool inspection exist. Missing multiple named connections, disconnect, organization policy, app-wide access and grouped or per-tool grants.
- **S51 · Connect Composio separately and grant bot access**<br>
  *Missing · P1*<br>
  No separate Composio session, key, toolkit authorization, identity control and single-Bot or all-Bot access selection.

### Messaging

- **M86 · Set up and test a channel**<br>
  *Partial · P1*<br>
  Channel catalog, redacted setup, toggles and restart feedback exist. Complete verified platform tests, plugin setup and failed-restart repair.
- **W43 · Guide Telegram setup with a link or QR code**<br>
  *Missing · P1*<br>
  No dedicated Telegram link or QR pairing, waiting, expiry and retry, and confirmation of the connected Bot.
- **W44 · Route webhook payloads and assign skills**<br>
  *Partial · P0*<br>
  Local subscriptions accept events, a prompt and a supplied secret. Add delivery and chat targeting, skills, payload-only mode and single display of a generated secret.

### Passwords

- **S41 · Manage website-scoped vault records**<br>
  *Partial · P0*<br>
  Vault item metadata and search are read-only. Missing scoped login, payment card and address creation and deletion with origin checks.
- **S42 · Control password sources and 1Password access**<br>
  *Partial · P0*<br>
  Source state is visible. Missing source control, 1Password authorization, vault selection and removal, lock and unlock, and reviewed login request resolution.

### Shopping

- **W56 · Compare products and request purchase or alerts**<br>
  *Missing · P1*<br>
  No shopping comparison rail, expanded product results, detail photos, buy request, price drop and stock alerts.
- **W57 · Review and respond to a pending order**<br>
  *Missing · P0*<br>
  Missing reviewed pending order with item and amount, one-time pay or cancel, safe authorization handoff and stale or already-settled state.
- **S43 · Set up Stripe Link and Shop Pay**<br>
  *Missing · P0*<br>
  No Stripe Link setup, card management or disconnect, Shop Pay preference and supported reauthorization.

### Travel

- **W58 · Compare flights and request booking or fare alerts**<br>
  *Missing · P1*<br>
  No flight comparison, itinerary details, baggage and change terms, fare watch, booking request or confirmed switch of selection.
- **W59 · Compare hotels and request booking or rate alerts**<br>
  *Missing · P1*<br>
  No hotel comparison, photos and map, nightly versus total price, rate watch and reviewed booking or change.

### Support

- **M89 · Community help in More**<br>
  *Missing · P2*<br>
  No dismissible community invitation with an always-available help link in More.
- **S44 · Inspect app diagnostics and control log sharing**<br>
  *Partial · P1*<br>
  Local logs, filtering, copy and setup diagnostics exist. Complete sanitized support export, startup and stability reports, detailed logs, upload choices and mark-a-slow-moment action.
- **S45 · Read release notes, privacy and licenses**<br>
  *Partial · P2*<br>
  Version information and shortcuts exist. Add What’s New, support, privacy, individual license texts and eligible rating destinations.

## Other clients and accounts

### Apple integrations

- **M27 · Receive a system share**<br>
  *Missing · P1*<br>
  Mac paste and drag-in exist. No registered cross-app share extension with Bot choice, progress, cancellation, error recovery and delivery confirmation.
- **M28 · Shortcuts, Siri and app intents**<br>
  *Missing · P1*<br>
  No system intent registration for asking, opening, Talk, memos, task operations or running a job with a return to the correct conversation.
- **M30 · Apple Reminders and task intents**<br>
  *Missing · P1*<br>
  Tasks exist without a Mac Apple Reminders importer or the system task intents and their account-specific return routes.
- **M31 · Device Access permissions and history**<br>
  *Missing · P0*<br>
  Microphone and computer-screen controls are separate. Missing a per-device grant panel with scopes, OS state, account binding, lock enforcement, request history and revoke.
- **M32 · Contacts, location, calendar and reminders**<br>
  *Missing · P0*<br>
  No consented Mac contact lookup, precision-limited location, scoped reminder access or separate calendar read and add operations.
- **M33 · Photos and reviewed drafts**<br>
  *Missing · P0*<br>
  Local file selection does not provide photo search and separate send consent, or a native draft review that leaves the final send to the user.

### OpenClaw accounts

- **M73 · Discover, pair and reconnect OpenClaw**<br>
  *Missing · P1*<br>
  No OpenClaw protocol discovery, setup link, QR pairing, device identity or reconnect path in the primary client.
- **M74 · Continue OpenClaw chats and side chats**<br>
  *Missing · P1*<br>
  No OpenClaw history, run restoration, attachment handling, native commands, streaming or side chat in the primary client.
- **M75 · OpenClaw models, search, voice and approvals**<br>
  *Missing · P0*<br>
  No OpenClaw provider, model, web search, voice, execution approval or pending Questions flow in this client.
- **M76 · OpenClaw profile, secrets and gateway administration**<br>
  *Missing · P1*<br>
  Missing OpenClaw profile, secrets, gateway settings, devices, nodes, status, labs, logs, versions, updates and theme sync.
- **M77 · OpenClaw skills, plugins, MCP and channels**<br>
  *Missing · P1*<br>
  Missing OpenClaw skills, libraries, Workshop, plugins, MCP and channel controls.
- **M78 · OpenClaw memory and knowledge**<br>
  *Missing · P1*<br>
  Missing OpenClaw Dreaming, Memory and Wiki, memory import and agent scope.
- **M79 · OpenClaw work and insights**<br>
  *Missing · P1*<br>
  Missing OpenClaw Workboard, attention filters, dashboards, activity, Ask, approvals and meeting records.
- **M80 · OpenClaw systems and live workspace**<br>
  *Missing · P1*<br>
  Missing OpenClaw Agent Files, Live Workspace, Systems, worktrees and Portals with gateway-specific navigation.

## Four workflows that need proof

These four do not count toward 205. Verify them against a running profile before assigning implementation work.

- **M72 · Accessible and adaptive equivalents**<br>
  *Verify · P1*<br>
  Keyboard, contrast, reduced-motion and small-window coverage exists for selected flows. Check screen-reader announcements, modal focus, adaptive type and all new card states on each device.
- **S30 · Edit chat behavior and image input**<br>
  *Verify · P1*<br>
  Profile fields round-tripped through the local adapter. Verify actual personality, time zone, reasoning visibility, clarification timeout and image input on the next run.
- **S32 · Control workspace discovery, shell and files**<br>
  *Verify · P1*<br>
  Folder, discovery, exclusion, passthrough, execution and read limits saved in a temporary profile. Verify the active working directory, sandbox and discovery results after restart.
- **S35 · Configure approval, privacy and checkpoint policies**<br>
  *Verify · P0*<br>
  Approval, privacy and checkpoint values persist in an isolated profile. Verify actual enforcement, redaction, managed locks and no stale writes before allowing sensitive actions.

## Other platforms

These 13 requirements belong to iPhone, iPad or Windows. They also sit outside the Mac gap total. Check each shipping app and document the platform equivalent.

- **M22 · Phone tabs and iPad split view**<br>
  *Other platform · P1*<br>
  The phone dock replaces visible counts with a dot. Preserve the old fourth pin, alert distinctions, current VoiceOver descriptions, swipe behavior and iPad split-view restoration.
- **M40 · Lock Screen and Dynamic Island**<br>
  *Other platform · P1*<br>
  Live Activities and locked-phone Talk require eligible builds. Verify grouping, progress, mute, end, cancellation and cleanup on device.
- **C02 · Open chat history from the iPhone’s right edge**<br>
  *Other platform · P1*<br>
  The native edge drawer remains relevant. Exercise cancellation, fast release, right-to-left layout, scroll conflict and returning with the original draft.
- **C58 · Choose the iPhone edge-swipe destination**<br>
  *Other platform · P1*<br>
  Verify the selected edge action for chats, threads, side question from draft, browser and disabled mode beside the changed dock.
- **C43 · Pick from Photos and capture with the iPhone camera**<br>
  *Other platform · P1*<br>
  Exercise camera, photo and video picker, permissions, editing, cancellation, return to the right draft and large-media handling on a physical phone.
- **S14 · Choose mobile gestures, side button bot and camera defaults**<br>
  *Other platform · P2*<br>
  Test edge and tab destinations, quick thinking gesture, Action Button Bot, Shortcuts and camera flash memory against the replacement phone tabs.
- **M29 · Home Screen shortcuts and widgets**<br>
  *Other platform · P1*<br>
  Verify a signed widget and app group, task and tile previews, sizes, refresh, Home Screen shortcuts and deep-link restoration with the changed tab shell.
- **M34 · Phone-only device services**<br>
  *Other platform · P0*<br>
  Check supported phone alarms, timers, unlocked read-only Health summaries, motion, steps, music status and playback. Validate real permissions and unavailable states.
- **M81 · Windows distribution, activation and updates**<br>
  *Other platform · P1*<br>
  The current desktop packager targets Mac. No corresponding V2 Windows distribution, registration, update, install or recovery evidence in this checkout.
- **M82 · Windows taskbar and workspace integration**<br>
  *Other platform · P1*<br>
  Retain Windows Jump List, activation, drag-out, chat tabs and detached viewer coverage if Windows remains a release target.
- **M83 · Windows notification actions**<br>
  *Other platform · P0*<br>
  Retain Windows toast activation, safe approval eligibility and one-time response handling for a Windows release.
- **M84 · Briefs and Presence Mode**<br>
  *Other platform · P1*<br>
  Verify scheduled Briefs, badge, Presence Mode and collapsed system turns separately for Windows.
- **M85 · Windows feature entry points**<br>
  *Other platform · P1*<br>
  Check Windows Coding Pipeline, repository, calls, plugin destinations and Connect Apps for a Windows release.

## Additional interactions

These details refine existing workflows. Fifteen are missing, 22 are partial and three need confirmation. D31 refers to the pinned build. A newer plan meter passed focused tests in a later development snapshot as recorded in F37. [Open the source references](hq-v2-details.csv).

### Composer

- **D01 · Suggested first messages**<br>
  *Missing · P1 · C34*<br>
  Offer editable starters for engineering, research, notes, a current project and the default case. Generate them from the Bot introduction and project only. The empty Mac chat offers files and history.
- **D02 · Never overwrite a draft with a starter**<br>
  *Verify · P1 · C34*<br>
  Try whitespace, attachments and a pending reply. A suggested first prompt should only enter an untouched composer and must never send itself.
- **D03 · Inline command list and Return**<br>
  *Partial · P1 · C35*<br>
  The Mac opens a separate review panel on submit. Also filter a live command list at the caret. Return on a partial name picks the first match. A solitary slash or an argument must not execute the first item.
- **D04 · Supported command arguments**<br>
  *Missing · P1 · C35*<br>
  Complete arguments using the gateway replacement offset. Keep the earlier text intact, including emoji. The Mac directs some arguments to another client.
- **D05 · Insert a skill in mid-sentence**<br>
  *Missing · P1 · C35*<br>
  Offer skills only for a slash word after whitespace in prose. Replace that word, preserve the suffix and leave path fragments and links alone.
- **D06 · Bot, file and folder mentions**<br>
  *Partial · P1 · C36*<br>
  Bot mentions exist. Offer `@file:` and `@folder:` from the active chat folder with path completion, omit other profiles and show dotfiles only after an explicit dot.
- **D07 · References for a link or working changes**<br>
  *Missing · P1 · C36*<br>
  Insert `@url:`, @diff or @staged through the same drawer. Confirm the selected file or change set is the one sent, with no raw data in the bubble.
- **D08 · Folder and suggestion recovery**<br>
  *Missing · P1 · C36*<br>
  Discard cached paths on workspace changes. Exercise a slow list, empty list, stale result, missing folder and a retry. Preserve the caret and never apply a stale completion.
- **D09 · Command availability and aliases**<br>
  *Partial · P1 · C35*<br>
  Retest commands, aliases, disabled items, empty results, hidden and retired entries and the current account’s permissions. Commands that cannot run should explain why without reaching the Bot as ordinary text.
- **D10 · Skill and plugin responses**<br>
  *Partial · P1 · C35*<br>
  Check returned aliases, plugin output, prefill, send, skills and errors. Keep draft insertion distinct from sending. Preserve the displayed request while hiding any expanded prompt.

### Commands

- **D11 · New, stop and title commands**<br>
  *Partial · P1 · C35*<br>
  Test /new with /clear and /reset aliases, /stop and /title. The dedicated UI provides related actions. Check busy turns, failure, restricted Bot Chat titles and session ownership.
- **D12 · Help, models and reasoning commands**<br>
  *Partial · P1 · C35*<br>
  Test /help, /commands, /model and /reasoning including scope, display and effort. Existing reports, headers and links to panels cover parts of the flow.
- **D13 · Approval mode command**<br>
  *Partial · P0 · C35*<br>
  Use a fake gateway to exercise the high-risk approval-mode change and cancellation. Preserve the visible scope and required confirmation. Never submit the literal command to a Bot by mistake.
- **D14 · Authority commands**<br>
  *Partial · P0 · C35*<br>
  On a compatible gateway check /branch, /fork, /resume, /tools, /reload, /fast, /insights, /toolsets, /cron, /kanban and /curator. Preserve the restricted verbs and server refusal messages. A page link alone cannot confirm this.
- **D15 · Unsupported desktop-only actions**<br>
  *Verify · P1 · C35*<br>
  Do not count a catalog entry alone as a port requirement. Check legacy support separately for /profile, /skin, /wake, /handoff, /browser, /journey, /pet and /hatch. Confirm restricted commands fail clearly.
- **D16 · Save command and privacy**<br>
  *Partial · P0 · C16*<br>
  Retest /save with Markdown, HTML, JSON, a filename, redaction and a cancelled save. Verify metadata and hidden content in the actual saved file.
- **D17 · Queue review and aliases**<br>
  *Partial · P1 · C37*<br>
  Resolve /queue and /q, distinguish a prompt from queue maintenance arguments, preserve order and reject unsupported variants. The Mac also has a separate queue editor.
- **D18 · Side question in a running turn**<br>
  *Missing · P1 · C49*<br>
  Ask with /btw or /side during a long turn. Associate the answer only with the initiating session, keep main output running and show a useful failure if submission is declined.
- **D19 · Background session command**<br>
  *Missing · P1 · C54*<br>
  Run /bg or /background on a fictional gateway. Check completion, lost work, a late event after switching chats and one restored result. Never replace the main answer.
- **D20 · Compress without losing work**<br>
  *Partial · P0 · C49*<br>
  Check /compress and /compact against the separate Mac context controls. Cover an active turn, preview, two simultaneous attempts, stale revision, timeout, delayed success and reopened history.
- **D21 · In-chat status and results**<br>
  *Partial · P1 · M63*<br>
  Run /status and a supported read-only report. Keep the result in the correct transcript with its command, display the error clearly and copy only the intended output.

### Conversation

- **D22 · Model-only Auto instructions**<br>
  *Missing · P1 · S11*<br>
  HQ defines the Auto label once per eligible conversation and then sends the short label. The Mac sets api_text for expanded commands. Check a normal prompt, re-entry and new chat. Hide the guidance everywhere.
- **D23 · Count only accepted Auto messages**<br>
  *Missing · P0 · S11*<br>
  Require an accepted start before remembering guidance for that account, profile and session. Exclude explicit Queue, Steer, redirects, voice records, card answers and incompatible servers. Test a refused first turn and retry.
- **D24 · Busy input races**<br>
  *Partial · P0 · C37*<br>
  Keep the chosen policy when a turn completes while a follow-up is pending. Verify one user bubble, one receipt and no duplicate send after a redirect.
- **D25 · Find missed replies after leaving**<br>
  *Partial · P0 · M11*<br>
  Leave during a turn and return after an off-screen answer. Reconcile known identifiers and timestamps. Show the new reply exactly once, preserving the prior reading position.
- **D26 · One view of a resumed turn**<br>
  *Partial · P0 · M11*<br>
  Resolve a running turn under a changed session identifier, a slow retry and a finished turn. A stuck request must not block other conversations.
- **D27 · Approval and clarification ownership**<br>
  *Partial · P0 · M11*<br>
  Use two fictional clients. Have one claim or answer an item while the other is offline. Suppress stale actions on resume, keep the right session and avoid duplicate outcomes.
- **D28 · Multi-Bot project drawers**<br>
  *Partial · P1 · C08*<br>
  Show a project for every Bot that owns it, starts its chats or has visible work there. Check the pooled list, distinct Bot count, title and default Bot when starting another chat.
- **D29 · Late side results after navigation**<br>
  *Missing · P1 · C54*<br>
  Reopen a closed chat after a side result. Match identifiers, scope any retained results to the same account, handle late arrivals and discard them when that account is removed.
- **D30 · Project-level notification mute**<br>
  *Partial · P1 · W36*<br>
  Test mute, unmute, moving a chat and leaving a topic quiet without muting unrelated projects. Check both the visible indicator and notification behavior.

### Desktop

- **D31 · Remaining plan limits in the sidebar**<br>
  *Missing · P1 · M20*<br>
  Show bars when expanded and compact plan rings when collapsed. Verify the same numbers as Usage, manual refresh, window reset and no background polling loop. See F37 for later work on this control.
- **D32 · System double-click action**<br>
  *Verify · P1 · M20*<br>
  Check unobstructed top chrome for the configured fill, zoom, minimize or no action. Double-clicking text, buttons or nested panes must not affect window size.
- **D33 · Selection follows keyboard focus**<br>
  *Partial · P1 · M20*<br>
  Compare each source list including More, Bots, Jobs and Kanban. Distinguish focused selection, inactive selection and pointer-down feedback with keyboard and mouse in both appearances.
- **D34 · Hold Command for destination numbers**<br>
  *Missing · P1 · M18*<br>
  When eligible show the current numbered destinations only while Command is held. Hide them on release, another key, a modal or an editing field. Honor the actual pinned order.
- **D35 · Files in their own windows**<br>
  *Partial · P1 · M17*<br>
  Open a file independently, switch chats, close the original pane and revisit the file window. Verify title, access, errors and closure on account removal.
- **D36 · Search a spreadsheet grid**<br>
  *Missing · P1 · W33*<br>
  Open a multi-sheet sample with long values and blank cells. Verify search and navigation in the sheet, headings, readable layout and safe fallback.
- **D37 · Adjustable pane widths**<br>
  *Partial · P1 · M16*<br>
  Drag both dividers to the narrowest widths, rotate focus through them and restore the window. Keep the conversation, browser, selection and pane order.
- **D38 · Dock menu for an active call**<br>
  *Missing · P1 · M19*<br>
  With a simulated Talk session active, inspect the Dock menu. Mute, resume and end only that session. On termination restore the ordinary actions.
- **D39 · Update with active work**<br>
  *Missing · P0 · W39*<br>
  Test the gateway update path separately from the app updater. Check active work, cancel, reconnect, partial success, receipt, old gateway and failure recovery.
- **D40 · Maintenance run receipts**<br>
  *Partial · P1 · W39*<br>
  Offer supported diagnostic checks, backup and security review for the intended gateway. Confirm scope and show the asynchronous outcome. Use synthetic responses, including unavailable and refused states.
