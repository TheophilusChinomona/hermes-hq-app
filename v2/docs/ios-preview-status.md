# HQ iOS workspace preview

This is a simulator milestone for the [rebuild checklist](ios-rebuild.csv). The [original audit](ios-port-audit.md) describes the previous build. The full port remains open.

[Open the local review](../release/HQ-iOS-review.html) to see the previous and current iPhone screens with fictional data, followed by dark mode, iPhone SE and iPad captures. The review contains no sign-in screens.

## What changed and how to check it

| Route from a conversation | Interaction in the preview | Evidence |
| --- | --- | --- |
| More → Tasks · 2 taps | Start on Today, capture a task, switch to Upcoming or Inbox, swipe for Goals, lists, All Tasks and Logbook. Saving a helper assignment leaves the question for review. | iPhone 16 saved “Check the new floor plan” and the Today count rose from 6 to 7. Upcoming showed the week. The SE and iPad opened Today. Helper handoff still needs a connected Bot test. |
| More → Kanban · 2 taps on iPhone | Swipe through lanes, switch boards, filter by assignee or choose the compact list. New cards default to Blocked. The gateway creates them in Triage before the status update. Ready requires a deliberate choice. | iPhone 16 saved “Review the studio samples” and the Blocked count rose from 2 to 3. The test selected Unassigned and switched to list mode. The iPad opened Kanban from its tab with Tasks still visible alongside it. Real worker dispatch and failed status changes remain unverified. |
| More · 1 tap | The list puts work first, with a pin beside available destinations. Saved grid preferences and search remain available. Pinned work takes 1 tap. | The phone placement checks passed for order, legacy preferences, account separation, OpenClaw and iPad. The new pin button still needs a full upgrade and interaction pass. |
| Chat → actions · 1 tap | Share, Find and Info lead the menu. New Chat precedes conversation actions. Files, Changes, branching and export share a Workspace submenu. | The phone chat menus were captured. The menu model passed 32 capability and state combinations. |
| Chat → Inspector → Library · 2 taps | Local bookmarks refer to loaded messages in the selected conversation. The private browser can append a URL to an unsent draft. | The Inspector and empty Library opened. Bookmark restoration, browser handoff and long-history behavior still need interaction tests. |
| Jobs · 1 tap | Filter by issues, active, paused and completed schedules. | Light and dark captures. The small screen can omit the Jobs title when the toolbar fills. |
| More → Settings → configuration · 3 taps | Scroll the group shortcuts to narrow the directory. Direct search and platform availability still apply. | Light and dark captures of Settings. Editing, conflicts and configuration round trips need separate tests. |

The shared theme, Tiles controls, Goals links, conversation thread boundary and full-text recovery also changed. The isolated Swift storage test restored a long message after a disk round trip, preserved whitespace and emoji, and enforced account and chat separation.

**[Tiles](tiles.md)** opens from **More → Tiles** or a pinned tab. On the fictional account, tap **Show preview** on a single card. Choose **Edit** to arrange cards and **Done** to finish. Choose **Add Tile**, pick a Bot and tap an idea to fill the prompt. Switch to **Files** and back to verify the draft stays in place. Choose **Live data → Token usage** to check live data. Open a report to add a comment and review the draft in chat. Preview approval stays on this device.

## What remains

The [253 applicable workflows](ios-rebuild.md) still require individual review. Priority follow-ups include draft and attachment continuity during the entire pin-and-return flow, live Kanban synchronization, card dependencies and evidence, voice and group flows, Projects and Files, provider settings and OpenClaw. The iPad currently retains the prior detail when switching to Kanban. Review that behavior alongside resizing, rotation and keyboard navigation. Verify upgrades and device integrations on physical hardware before release.

## Reproduction

- Run `npm run test:ios-tiles` to check the shared report format, password protection, tab placements and the Tiles workflows on iPhone and iPad.

- Build with `npm run build:ios`. The [workspace script](../scripts/workspace.py) applies [the patch](../native/mobile-workspace.patch) to a disposable Swift archive. The simulator identity is `com.hqbot.mobile.preview`. Keep one build at a time on a given Xcode derived data directory.
- Run `npm run test:ios-tabs`, `bash scripts/check-mobile-workspace.sh` and `npm run test:ios-native`. This milestone used targeted simulator runs of the workspace flows, including iPhone SE with Reduce Motion and an 11-inch iPad. The entire native regression suite remains pending.
- Generate the local review with `python3 scripts/ios-review.py PREVIOUS_RUN CURRENT_RUN [ADDITIONAL_RUN ...]` using the fictional test directories with exported XCTest attachments. Each run supplies a screenshots manifest. Later runs replace captures with the same names. The review omits any pair without both captures.
