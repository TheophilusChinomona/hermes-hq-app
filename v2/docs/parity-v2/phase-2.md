# HQ 2 cross-device checks, Phase 2

These changes apply to the Electron desktop client and the iPhone and iPad sources assembled by [workspace.py](../../scripts/workspace.py). Use the pinned base and the full patch sequence. The earlier [Phase 1 checks](phase-1.md) still apply. A passing simulator run checks the app against fixtures. Production account and signed-device checks are separate.

## What changed

- **Navigation and appearance.** Mac search now includes individual settings, skins and menu commands. It remembers the search when you return. Usage opens from More. The Star Map supports keyboard navigation and zoom. The Spawn Tree shows live activity. Main Bot, wallpapers, Soft Cards, face motion and gateway theme following have separate controls.
- **Conversations.** Session links verify the destination before switching. Group chats support recorded memos and mentions. Mac Find includes notes, result cards, folded updates and voice transcripts. Interrupted sends use message IDs and receipts when available. Mobile export adds Markdown, HTML and JSON with optional redaction.
- **Work.** The clients share more task, goal and project metadata. Mac adds board and list views, reviewed moves, task ideas, goal pages, job inbox access and quick actions. Mobile adds dependency selection, effort review, project running state and HTML Tile field binding. Mac Terminal supports moving tabs and reviewing clipboard writes.
- **Gateways and device controls.** Mac adds gateway-specific Shortcuts, a recent-chat Share picker, connect-link review and more OpenClaw management tools. Mobile adds a read-only sign-in mode, concurrent gateway registrations, legacy text import, Vault editing and Shopping controls. The apps retain local drafts, attachment limits, mute choices and permission decisions.
- **Media and integrations.** Mac adds recording recovery, reviewed call actions, screenshot markup, hosted desktop sessions and checks for other browser viewers. Connector and plugin setup includes account checks, update review and clearer recovery options. GBrain questions open as drafts.

## Getting there

Start from chat with menus closed, or from another tab on iPhone and iPad with More at its root. Each step counts once. On compact desktop layouts at or below 800 px, add one click to Settings routes to reveal the list. Opening a visible pin or selecting a matching search result takes one action. Availability depends on the gateway and account. Keep unavailable pins for the next compatible connection.

| Destination | Desktop | iPhone and iPad |
| --- | --- | --- |
| Usage, Tasks, Kanban, Jobs, Tiles, Terminal | More → destination (2) | More → destination (2) |
| Star Map, Spawn Tree, Skills & Plugins | More → destination (2) | More → destination (2) |
| Configure sidebar or tabs | More → Edit pins (2) | More → Settings → Edit Tabs (3) |
| Change counts | More → Edit pins → Always Show Counts (3), then Done | More → Settings → Edit Tabs → Always Show Counts (4) |
| Appearance, Notifications, Check-ins | Settings → destination (2) | More → Settings → destination (3) |
| Change the main Bot | Bot context menu → Set as Main Bot (2) | Hold Bot → Set as Main Bot (2) |
| Connect Apps | More → Connect Apps → provider (3) | More → Connect Apps → provider (3) |
| Payment accounts | Settings → Vault & keys → Shopping & payments (3) | More → Settings → Shopping & Payments (3) |
| Legacy archive | Settings → Backup & recovery → Import from HQ (3) | More → Settings → Backup & Reset → Import HQ 1.x Folder (4) |
| Job inbox | More → Jobs → Inbox (3) | More → Jobs → Inbox (3) |
| Project list | More → Sessions → Projects (3) | More → Sessions → Projects (3) |
| Move a shell | More → Terminal → Shell settings → Move left or right (4) | Existing terminal tab actions |
| OpenClaw session import | More → Import Sessions (2) | More → Settings → session import (3) |

Desktop settings, billing, voice setup, gateway selection and usage history open within the active account. Older saved shortcuts resolve to the corresponding local controls. Other optional Workspace tools may still need a separate account. The menu and saved pins retain independent names and availability. The scrolling Mac sidebar and mobile tab bar keep their own capacity and defaults. Each saved gateway has its own Mac window storage. Editing a pin in one gateway leaves the others unchanged. On both platforms the main Bot can differ from the new-chat default.

## Verification scenarios

Use fictional accounts with at least two Bots. Start with different unsent drafts on both devices. Check appearance, keyboard and touch at compact and wide widths. Verify that dismissing a sheet, going back, or following a search result keeps the originating Bot, gateway and unsent text.

1. **Sidebar and search.** Open Usage through More, pin it, reopen from the pin and search, then choose 365 days. Check the provider rings in More when hidden on Bots and Sessions. Undo a pin edit and switch gateways. Search for a skin, an accented field and quiet hours. Return to results and confirm that the query and selection stay within the window. Check Star Map by keyboard and confirm the Spawn Tree follows a new task.
2. **Appearance and sync.** Pick a main Bot, then change the Command-N target independently. Set a local background, turn on Soft Cards and reset chat appearance. Check a temporary missing photo and reduced motion. When OpenClaw advertises themes, enable following and switch themes on the gateway. Saving the Mac theme back requires a separate action. Check that a renamed, unambiguous default profile can sync. Attachment limits stay on each device. Native Date records are preserved during unrelated edits.
3. **Chats and delivery.** Open a stored session reference, then a stale one. Confirm that a failed lookup never creates a chat. Find a card and a voice transcript. Try group mentions, quoting, memo review and retry. Disconnect during a send and check history before retrying. Compare redacted Markdown, HTML and JSON exports. Verify Recent and Project previews without changing the level of detail for other groupings.
4. **Work.** Create a goal from an idea, review a board move, dictate a comment and check the author on mobile. Set creation dependencies and confirm effort. Verify project running state, job inbox counts and HTML Tile fields. Open Coding History with a root commit, failed checks and truncated output. Move and reconnect a shell. Reject the copy request, then accept another one. A shell must never read the clipboard. A local Save a copy operation streams up to 512 MiB. Remote transfers, sharing, diffs and inline previews retain separate limits.
5. **Notifications and accounts.** Enable reply banners and turn previews off. Complete a reply in a second chat, dismiss it and verify the original draft. Internal messages between Bots should stay quiet. Check the Outside Chats setting, muted projects, multi-gateway notification registration, removal and read-only enforcement. The Mac push counters describe clicked alerts since launch. They cannot measure delivery of unopened alerts. Check the HQ add-on review and the unsent setup request for a missing installation. Import a fictional HQT3–7 archive and undo the import.
6. **Integrations.** Confirm model context clearing, plugin update review, redacted connector configuration, account switching, Composio Forget versus Unlink, optional messaging plugins and webhook setup. Open GBrain and verify that asking a Bot creates a draft. Edit a Vault entry and change its revision on a second device before confirming. The stale save must fail. Verify Shop Pay removal review and Stripe Link phrase copy without placing an order.
7. **Media and device features.** Test interrupted dictation, unsent recording recovery, per-call delegation, voice engine choice, browser contention, screenshot review and hosted desktop return. Open a connect link, review the address and decline sign-in. Review a Share destination, switch accounts before sending and reject a stale destination. Check explicit gateway selection in Shortcuts and permission prompts for Music and Mail.

## Boundaries to verify on devices

- A local gateway lock affects that sign-in on that device. An owner must still configure server permissions. Multiple usernames at one gateway address share one mobile push registration slot. Test actual push delivery with provisioned app identities and the intended relay.
- Mobile legacy import is text-only and preserves current settings and drafts. Mac Share still completes in Electron. Re-select a gateway for older Shortcuts. Reviewed Mac email attachments have a 96 KB inline limit.
- Private sign-in and plugin installation depend on gateway capability. Use HTTPS for non-loopback endpoints. Migrating an older address requires re-entering credentials. OpenClaw management requires authorization. Session reactions and model setup require advertised methods.
- Hiding a window stops memo and dictation capture. Reopen an interrupted memo from the same chat to review its audio, transcript and playback speed. Up to four unsent takes stay in memory and are lost when the window closes. App-driven groups support their own commands and do not upload folders. Linked OpenClaw memos remain audio-only. Browser activity checks cannot acquire an atomic lock across devices. Job undo checks current state before acting.
- Find in chat covers loaded content. Selecting a match can reveal a folded voice transcript. Matching text alone does not confirm delivery of a new send. Check the original chat before choosing Send anyway. Advanced export needs gateway support. Stale addresses, sender changes, clipboard and external handoffs require review. Keep sign-in, account migration, payments, real calls, microphone access, signed extension delivery and paired-device acceptance separate from automated fixture checks.

## Verification record · December 21, 2026

The worker built the pinned iOS source with the combined patches and compared the clean assembly to the tested files. All 5,947 files matched, including 2,753 Swift sources. On iOS 26.5, iPhone 16 and iPad mini A17 Pro each passed 408 tests with zero failures or skips. Xcode ran 33 of the 35 requested suites. The pinned project includes SettingsOrganizationTests, MoreSearchTests and OpenClawSearchTests. It lacks SidebarGroupingTests and MoreSearchSettingsTests. ProofWork emitted nonfatal SwiftUI environment warnings.

After moving the mobile-only Usage test out of the shared patch, both the Mac Workspace and mobile source assemblies passed. All 5,942 files outside the generated Xcode project matched the earlier mobile build. The Tiles interoperability and tab-order checks passed. The iPhone walkthrough used light mode and the iPad walkthrough used dark mode and Reduce Motion. Both completed More → Tiles in two taps. The iPad fixture first needed one Back tap to return to the root. Xcode logged 11 diagnostics reporting exit code 0 with no further output. The build, both UI tests and the overall Tiles command succeeded.

The first integrated Mac run passed the build, eight review-rule tests and 1,566 unit tests, with 18 unit skips. Of 945 Electron cases, 851 passed, 74 skipped and 20 failed. Six failures needed the Tasks add-on in an isolated Hermes installation. The others included a missing Wiki route, duplicate GBrain search results, an active microphone after hiding the memo window, and tests that assumed earlier behavior. The ad hoc package verified ten Mac App Intents and the Shortcuts provider.

All 20 initially failing scenarios passed in follow-up runs. Two Find tests now cover visible notes and folded transcripts, and delivery tests distinguish an exact ID from matching text. The full Electron suite was not repeated after the fixes. The following groups overlap and should not be added together.

| Follow-up | Result |
| --- | --- |
| Desktop build, packaging and units | TypeScript, Electron and ad hoc packaging passed. All 8 review-rule and 1,566 executed unit tests passed. 18 unit tests skipped. |
| Tasks in an isolated Hermes installation | 11 unit tests and 46 Electron tests passed. This covered the six setup failures and 40 of the original 74 Electron skips. The remaining 34 require additional Hermes components. |
| Mac design | 115 rule tests and 267 Electron cases passed. 12 skipped. |
| Focused Mac checks | 47 passed, including the hidden-window microphone, ambiguous delivery, Wiki, GBrain and chat search cases. |
| Remote gateways | All three passed, including separate drafts and gateway-specific file handling. |
| Source comparison | SHA-256 comparison matched all 326 changed inputs outside this guide between the primary checkout and final worker snapshot. |

The PR draft checker still flags three unconfirmed manual review items. The automated checks cover many routes, layouts and keyboard actions. Verify the remaining ordinary and pinned routes, visual states, touch targets and VoiceOver on all supported devices before release. Real push delivery, signed Share handoff, live gateway interoperability, Apple permissions and actual call flows have not been validated on paired devices.
