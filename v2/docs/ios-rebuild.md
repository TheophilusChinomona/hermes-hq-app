# HQ for iPhone and iPad · Product rebuild brief

**Build a new HQ interface throughout the app.** The main HQ 2 Mac window sets the reference for appearance, terminology, navigation and what each action does. Start fresh on every app-owned screen, including the parts touched in iOS 1706. Retain proven native services, user data and platform integrations. A familiar screen behind a new tab still needs a redesign.

[Prioritized checklist](ios-rebuild.csv) · [Mac entry points](ios-mac-routes.csv) · [Evidence from the previous build](ios-port-audit.md)

## What the first usable build should feel like

Open a populated account. The Bot list, pinned faces, unread indicators and search feel like [Mac Chat](hq-bot.png). Open a Bot and see its face, name, model, conversation and composer. Leave half a message, open More, pin Tasks and enter Today. Add a task without leaving the list. Open Kanban, compare adjacent lanes, filter by assignee and save a blocked card. Return to the same conversation with the draft, attachments, reply target and reading position intact.

That sequence is the first milestone. It tests the new interface across screens. A demo of the dock or a restyled home page cannot pass it.

## One design across the entire product

- **Visual foundation.** Adapt the [Mac design guide](../DESIGN.md) into native type, color, spacing, shape and motion rules. Use quiet surfaces, compact headers, readable grouped rows, clear selection and Bot accents. Respect safe areas, touch targets, Dynamic Type, VoiceOver and reduced motion. Use the same hierarchy in dark and light appearances.
- **Shared controls.** Build the tab bar, toolbar, search, pins, filters, list rows, board cards, forms, editors, context menus, bottom sheets, confirmations, feedback and previews once. Replace old controls wherever they appear, including long-press, swipe, keyboard and selection menus.
- **iPhone.** Preserve saved tabs and direct search. Aim for one tap to pinned work, two via More and three via More → Settings for configuration. Keep details inside their parents. Use a sheet for the Inspector, a full page for a thread and a scrollable board for Kanban.
- **iPad.** Use the available width for a collapsible sidebar, conversation and Inspector, lanes and task details. Compact widths should return to the phone hierarchy without resetting selection. Test split view, rotation, pointer and hardware keyboard.
- **State and trust.** Keep local preferences separate from shared Hermes settings. Show the target account, Bot and board. Distinguish save, ask, queue, approve and take control. A view change must never authorize work. Protect unsaved edits, redacted fields and interrupted sends.

## Build order

| Wave | Deliverable | What demonstrates progress |
| --- | --- | --- |
| 1 | New foundation, launch, migration, menus, Bots, Sessions, chat, Tasks, Goals and Kanban | Complete the first milestone. Verify interrupted sends retain their full text and explicit threads use the selected message as their boundary. |
| 2 | Groups, Bot Info, media, Jobs, results, Projects, Files, Tiles, Quick Actions, browser, computer, terminal, voice, notifications and Apple integrations | Follow a job result into its chat, inspect an artifact, ask about it and return. Repeat from a notification and share extension. |
| 3 | Settings, providers, memory, channels, permissions, tools, apps, plugins, billing, vault, services, support and OpenClaw | Find the right control from search, review an edit, handle a conflicting update and verify the result on the selected account only. |
| 4 | Platform review and release rehearsal across every wave | Upgrade populated devices, exercise background and offline flows, restore prior state and verify intentional platform differences. |

Start phone and tablet testing in wave 1. Address data loss or unintentional dispatch as soon as found, regardless of wave.

## When a screen counts as finished

1. Compare matching fictional data on the Mac, small iPhone, home-indicator iPhone and iPad. Inspect the main screen, menus, editors and return path. Cover empty, loading, offline, read-only, unavailable, failure, retry and conflict states where applicable.
2. Test the primary action, cancellation and recovery from the default route, a pin when supported and direct search. Verify scope and sync on a second client. Record deliberate differences.
3. Check an upgrade from existing HQ with two gateways, overlapping Bot names, saved layouts, groups, hidden chats, drafts, uploads, prompts and pending requests. Verify rollback without deleting prior stores.
4. Require device evidence for push, Live Activities, Keychain, calls, share delivery, widgets, Siri and permissions. Review third-party plugin pages against the actual enabled catalog. Keep system-owned pickers and permission prompts native.

## How to read the coverage files

The checklist assigns each of the [258 earlier HQ workflows](hq-parity.csv) to one area. Five Windows-only items are recorded as out of scope. The remaining 253 include platform adaptations and conditional services. Each area has a proposed home and an acceptance scenario. Keep the individual requirements under their original IDs. Use [saved route IDs](hq-routes.csv) for migration and the [100-key settings inventory](hq-settings.csv) as a starting point, then recheck the installed schema.

The Mac map adds 150 entry points and views from the 2.0.3 reference, including 39 separate Workspace launchers. Multiple entries can reach the same screen. Thirteen provisional rows cover the working tree’s newer Settings, Bot Info and composer changes. Reconcile those before implementation. The map tracks destinations and selected embedded controls, not every possible state or dynamically installed plugin.

This is a scope and verification plan. No area has passed redesign sign-off yet.
