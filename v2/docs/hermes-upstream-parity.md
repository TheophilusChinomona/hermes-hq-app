# Hermes compatibility in HQ 2

HQ 2 tracks the published Hermes Agent release in [the source acknowledgements](../THIRD_PARTY.md).
The daily check reads that version and commit. Updating the HQ client does not upgrade a gateway or install a new app.

## Review on 25 December 2026

The previous vendored client was [v1.1.0](https://github.com/NousResearch/hermes-agent/releases/tag/v1.1.0).
This review covers [the changes through v1.1.1](https://github.com/NousResearch/hermes-agent/compare/v1.1.0...v1.1.1)
and [the release notes](https://github.com/NousResearch/hermes-agent/releases/tag/v1.1.1).
The comparisons found no added or removed RPC methods or events. New fields are optional, and one field, the `started_at` of a queued helper, can now be null. The route list adds `GET /api/tools/browser/real-profile`.

| Area | HQ behavior |
| --- | --- |
| Sign-in | The login ID moved from the response body to a header. HQ never read it, so sign-in is unchanged. |
| Helpers | A queued helper has no start time. The Mac shows no running time for it. |
| Message start | The event can carry the text of a message sent from another device. HQ ignores the new fields. |
| Usage | Hermes explains prompt-cache misses. HQ does not show this. |

Left for later: finished results for each helper after a reload (`outcomes`), live text from another device through `message.start`, prompt-cache misses, and the browser and profile choice for real-profile browsing. On iPhone and iPad a queued helper counts time from when it was first seen.

### Verification for this interval

A throwaway v1.1.1 install answered `scripts/isolated.ts`. `--registry`, `--release`, `--sync`, `--scheduler`, `--decisions`, `--imports`, `--backup`, `--workflows`, `--mcp`, `--providers`, `--plugins`, `--remote` and `--commands` passed. `--memo`, `--history` and the default window run stopped at the same steps on v1.1.0 and v1.1.1, so this release did not cause them. They are not fixed here.

The push add-on's tests had the same results on v1.0.8 and v1.1.1, 1,630 passed and 11 failed on both. One test stub was given the new optional `effect` argument first, and `test_dashboard_tile.py` was left out because it stalled in the test setup. Native tests were not run for this interval.

## Review on 23 December 2026

The previous vendored client was [v1.0.8](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.8).
This review covers [the changes through v1.1.0](https://github.com/NousResearch/hermes-agent/compare/v1.0.8...v1.1.0)
and [the release notes](https://github.com/NousResearch/hermes-agent/releases/tag/v1.1.0).
The OpenRPC and WebSocket comparisons found three additional methods, `approval.save_rule`, `provider.auth.status` and `provider.auth.refresh`, and one new event, `provider.auth.changed`.
No RPC methods or events disappeared. The route list adds `POST /api/skills/hub/review`, `POST /api/skills/hub/confirm` and `POST /auth/native/logout`. In this tag the two skill routes answer only when a server extension supplies them.

| Area | HQ behavior |
| --- | --- |
| SSH sign-in | Hermes no longer puts its session token in a page. HQ tries the page first for older gateways, then reads the host record and its owner-only token file over the same SSH connection. It checks the port, the token fingerprint and the file mode, and reads the file again after Hermes restarts. |
| Marketplace | The catalogs moved. HQ asks the new addresses first, falls back to the earlier one, and follows a redirect only between those hosts. |
| Connected apps | Turning an app off applies to one Bot, as Hermes stores it. HQ confirms the change against that Bot's own row. |
| Skills | HQ shows a skill's instructions, files and scan before installation. A revoked skill has no switch, shows the notice from Hermes, and can be uninstalled if it came from the hub. |
| Plugins | HQ shows why Hermes refused a change. It offers to override only a plugin that runs a Bot elsewhere, or an update whose scan asks for caution, and never on the first request. |
| Server cards | The card names what approving does and shows the full command or address, the folder, the previous command and variable names. |
| Connected app calls | A call that Hermes marks as sent without an answer says **Outcome unknown** instead of **Failed**. |
| Updates | HQ explains an update that Hermes stopped because it could not read or check saved chats. |
| Approvals | A card that covers several scheduled jobs lets a person untick jobs, and HQ names every allowed job in the answer. Cards say what an action does, where it runs and why Hermes asks. HQ can only deny a card it cannot read completely. **Tool rules** sets Allow, Ask or Deny for each Bot. Hermes has no route that deletes a rule. |
| Scheduled jobs | Runs show whether the result was delivered. A job can be saved paused. HQ shows a job's random delay but does not offer to change it, because the v1.1.0 job routes refuse `jitter_seconds`; only a Bot or the Hermes command line can set it. A job saved without a card can be undone. |
| Sending | Files travel with chat commands when the gateway supports it. Replies use `reply_to`, with the text quote for older gateways. On Mac, a selected excerpt with line breaks or indentation keeps the text quote, because Hermes puts `reply_to` on one line. **Don't send** withdraws a message by its input ID. HQ never resends a message or correction whose result is unknown. |
| Goals | A goal can be edited, copied, continued and dismissed in the chat. An edit names the goal it replaces. |
| Models | Provider sign-in health, sign-in and several accounts for each provider, plan usage in the picker, persistent reasoning, routes with instructions, and copying helper choices to other Bots. |
| Media | Audio and video files go to the model natively. Generated video plays in the chat. Tool setup covers video and computer use. |
| Voice | Gemini Live is a fourth live engine. Settings choose what pays for GPT-Live and Grok calls. A dictation limit of 0 means no limit. A result cut off before it was heard is said again, except in GPT-Live. On Mac, iPhone and iPad, a live call asks aloud for a plain command, folder access, network access or one new job, in the words of Hermes. A clear yes allows it once, any refusal denies it, and anything else leaves it open. An answer counts only when it begins after the voice's captions show the whole question and the voice is quiet. HQ waits for the person to finish, so "yes" followed by a condition approves nothing. With Gemini the microphone must have been quiet for 1.5 seconds too. A sound over the voice, and words that no start came with in a call that reports starts, approve nothing. In a call that never reports one, a yes counts only when its words come 1.5 seconds after the voice, and once 3 seconds bring no more. A clear answer that could not count is met with "The approval is still open. Say yes or no.", at most three times, and then the card is left to touch. A question that was cut off is asked once more, then left to touch. Every other card stays in the chat, and the voice says so once: anything that sends, drafts or deletes, a change to a saved job, several or unreadable jobs, an unknown kind, computer use, a run place with a warning, more than 160 characters, passwords, sign-in, connections, OpenClaw, limited chats and linked groups. A yes for a card that is gone does nothing, and a yes or no to a card that waits in the chat is not sent to the Bot. |
| Gateways | Each saved gateway shows its Hermes version. Bots can be copied to a hosted agent beside its own, with Undo. One project can be shared between Bots. |
| Use of this Mac | A Bot on another machine can run commands on this Mac after the person allows it. The first request puts a card in that Bot's chat. The switch is in the Bot's **Tool rules**, and turning it on asks again in a window the page cannot answer. A gateway on this Mac never has it. A Bot that is gone from its gateway's full list loses its answer. HQ keeps the answers and grants in its main process. Off, a read-only window, removing the gateway or Bot, and quitting end access and stop running commands. A chat started on a phone can use the Mac from its next turn once that Mac has opened the chat and stays connected. |

Dashboard writes that use a session cookie must now come from the dashboard's own origin. HQ sends no `Origin`, which Hermes accepts.

These apply to Mac, iPhone and iPad, except **Use of this Mac**, because Hermes can only use a Mac, Windows or Linux computer. **Machines Bots can use** appears where the gateway serves its list of SSH machines. The Mac app changes a machine only when the gateway still has the one shown. No app tests a machine on a read-only gateway, because Hermes starts its own server on that machine and leaves the connection open. A Terminal tab can also open on another saved gateway, with that gateway's own permission and lock.

New controls sit on the pages that already held their subject. No top-level page was added.

### Left for later

- Choosing the voice engine automatically is not offered. The owner decided against it.
- A Bot shown inside another gateway's window cannot use this Mac from there.
- GPT-Live does not report whether a result was heard, so HQ cannot repeat one.
- `/goal gate` is not offered in the chat.

- `POST /auth/native/logout` can revoke a sign-in on the gateway. HQ still removes only its local copy.
- Installing a skill whose scan asks for confirmation still depends on the gateway. `skills.manage` has no override, so HQ shows its refusal.

### Follow-up on 24 December 2026

In a Bot's chat, keep the job picker and send the selected job numbers. A group cannot send job numbers through `groups.approve`. Treat jobs on either the group row or the approval card as requiring the Bot's chat. If the list changes while someone is responding, invalidate the earlier review.

On desktop, a transcript can contain a correction before the Bot has acted on it. Keep that correction unconfirmed when its interrupted receipt reports `needs_confirmation` or `unknown`, even if the same transcript row confirms another message. Continue accepting older receipts without this field.

The follow-up passed 141 focused desktop tests, 36 browser cases and 290 native tests on each of iPhone 16 and iPad mini. The fixtures cover a draft left in a group, a job list changing during a tap and multiple messages sharing a transcript row.

### Verification for this interval

The release checker's six offline tests passed, including a shallow checkout and tags without shared history. The comparison above ran on a shallow v1.1.0 checkout, so it has no client commit list.
Unit tests covered each row with fictional data.

A throwaway v1.1.0 install, built from the release source with its own home folder, answered `scripts/isolated.ts`. `--release` is new and covers this interval: versions, Tool rules and approval settings, paused and removed jobs, live voice choices, speech services, tool setup, withdrawn skills, a shared project, goal edits, a chat limited to approved actions, and copying a Bot with undo. The default window run, `--sync`, `--scheduler`, `--decisions`, `--imports`, `--backup`, `--workflows`, `--mcp`, `--memo`, `--history`, `--commands`, `--registry`, `--providers`, `--plugins` and `--remote` passed too. `--history` and `--commands` used a copy of the HQ Tasks add-on.

The merged code was tested on 24 December 2026. The full native test target ran on iPhone and iPad, 10,339 tests on each. Eighteen tests fail on iPhone and 17 on iPad, and all of them also fail on the app without this work. They include message delivery after a lost connection, where a message Hermes stored can show again as "Delivery unconfirmed", two usage limit tests, and style checks on earlier code. The 35 `Hermes110` suites pass on both. On Mac, the full browser suite ran in groups. Tests that failed while several groups shared the computer passed when run again alone, except `display-control.spec.ts:3` and `qa19-tiles.spec.ts:239`, which also fail without this work.

`--release` also checks **Use of this Mac** with real turns: the first card, Don't Allow, an allowed command without the app's secrets, Off, a read-only window, and turns sent by a second client that offers no computer. The card and switch pass their browser tests in `tests/user-device.spec.ts`.

Not checked against a real service: a live call on any engine, including an approval answered aloud, a Bot copy to an agent hosted by Nous, the **Machines Bots can use** route on any device, and a Mac Terminal tab on another gateway. The Mac page and tabs pass their unit tests and their two window tests. A spoken approval passes in a simulated GPT-Live call on Mac (`tests/live-voice.spec.ts`).

## Review on 20 December 2026

The previous vendored client was [v1.0.3](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.3).
This review covers [the changes through v1.0.8](https://github.com/NousResearch/hermes-agent/compare/v1.0.3...v1.0.8)
and [the release notes](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.8).
The OpenRPC and WebSocket comparisons found seven distinct additional methods and two new events.
No RPC methods or events disappeared. The web router diff also identified 15 new route decorators.
The pool claim handler moved out of the web routers. A removed decorator alone does not establish endpoint removal.

| Area | HQ behavior |
| --- | --- |
| Gateway | The generated TypeScript contract matches the release. HQ retains dashboard authentication, profile selection, bounded replay, cancellation and metadata-only resume for paged history. The clients set the graphical reply format only after the gateway advertises it and preserve explicit voice formats. |
| Recovery | The chat queue separates unknown executions from editable messages. **Check again** asks Hermes to check a detached worker. A separate review and confirmation are required to resolve an interrupted turn. Recovery never resends the original message. Restored questions keep the server deadline. |
| Chat | Stop warns if a hold will not survive a restart. Unsaved replies remain visible with a local warning. Goal actions and slash commands preserve the generated continuation and its validation token through the queue. |
| GPT-Live | A funding change is disclosed using a local message. Hang-up releases the session with the original gateway and profile, including when a response arrives late. Legacy calls without a release ID need no release request. Calls returning `protocol: "frameless_bidi"` translate data-channel transcripts, client delegations, context appends (500-byte UTF-8 chunks), greetings and mute/unmute on desktop, iPhone, iPad and the Mac companion while keeping the standard Live API and Grok paths unchanged. |
| Vault | Mac binds the reviewed item revision to an edit. A stale edit requires a fresh review. The mobile API accepts the same revision for edits. Its existing add and remove actions are unchanged. |
| Catalog and limits | Both clients already handle catalog invalidation and distinguish the last known provider allowance from a current reading. |

The new recovery actions live in the current chat on Mac, iPhone and iPad. Checking takes one action.
Resolving a released turn takes two, **Review** then **End reply**. Pins, search and navigation are unchanged.

### Separate feature decisions

- Keep prompt history and drafts local. HQ does not call `prompt.history.list` or `prompt.history.add`. HQ keeps no list of past messages.
- HQ shows Hermes' `prompt.suggestion` in the empty message box only when **Suggest next message** is on (`hqn.suggestNextMessage`, off by default, synced; owner, 2026-12-26). It never completes a draft from past messages (owner, 2026-12-25). Don’t add that again without asking the owner.
- Hermes decides when to make a suggestion and which models get one. Its client rule, `vendor/hermes/prompt-suggestion.ts`, is an exact copy of `apps/shared/src/prompt-suggestion.ts`. Copy it again at each Hermes update, then match any change in `HermesKit/Chat/PromptSuggestion.swift` (in `native/phone-prompt-suggestions.patch`). Keep HQ’s own code to showing it.
- Each Bot’s `display.prompt_suggestions` setting (on by default in Hermes) controls the extra model request. The HQ switch only shows or hides the result. Hermes counts a suggestion as unused even when HQ hides it. After 20 unused in a row it makes one only every 10th eligible reply, until one is used or the agent reloads.
- Evaluate `groups.list_all` and `projects.set_agents` when expanding cross-profile room discovery and project membership. Use the current profile for existing views.
- Existing attachment flows still work. The additional `media.attach`, `media.attach_bytes` and web upload APIs can be evaluated separately for richer media.
- Multiple OAuth accounts, paused cron drafts, report export and profile transfer have new REST interfaces. This review does not add those management screens.

## Repeat the review

From the private repository root, run the following commands. The first uses the published GitHub release and verifies the pinned tag, including annotated tags. It exits 0 for a match, 2 for a newer release and 1 when verification fails. The second command tests that behavior offline.

```sh
python3 -B v2/scripts/hermes-upstream-audit.py --check-latest
python3 -B v2/tests/hermes-upstream-audit.py
```

Use an upstream checkout with both tags for a comparison. A shallow checkout works but leaves out the client commit list. Omit `--from` to start at the vendored version.

```sh
python3 -B v2/scripts/hermes-upstream-audit.py --repo /path/to/hermes-agent --from v1.1.0 --to v1.1.1
```

Read the schema and event changes alongside the upstream implementation. The route list compares literal decorators and `add_api_route` calls, and the commit list is path-filtered. Check moved handlers, dynamic registration and server-side defaults manually.
Review desktop callers in `electron/` and `src/`, the pinned native source in [workspace.py](../scripts/workspace.py) and the [mobile overlays](../native/).
Keep the generated contract byte-identical. Reconcile local client adaptations explicitly and regenerate the reviewed vault templates if their classifier changes.
Run the desktop and native checks with fictional accounts and disposable homes. Advance the version and revision together after review.

### Verification for the 20 December review

A disposable Hermes v1.0.8 installation exercised commands, history, attachments, project changes, authenticated reconnect, search, jobs, a security audit and backup and restore. The local model and speech providers used synthetic data. The Tasks fixture used the public add-on at `a30edf271dc6455ac60fe9c0a7754b00537887bf`.
For the remote maintenance tests the disposable launcher used the installed dependency environment’s Python, so child processes could import the same packages after switching homes. No paid calls were placed.

| Check | Result |
| --- | --- |
| Release checker | The live tag and commit matched. Four offline tests passed. |
| Desktop build and unit tests | Build passed. 1,384 tests passed and 18 were skipped. |
| Targeted desktop checks | All 35 conversation, command and question tests passed, including detached worker recovery. |
| Design | All 276 browser cases in `npm run check:design` passed. |
| Broader desktop run | The initial `npm run check` snapshot had 827 browser passes, 74 skips and six setup failures without the Tasks add-on. All 14 cases in the three affected files passed with the pinned add-on, including those six. The targeted run covers the later changes to goal resumes and queue recovery. |
| Native simulators | 143 tests passed on each of iPhone 16 and iPad mini (A17 Pro) with iOS 26.5. This covered the queue, requests, Hermes 1.0.8 changes, and GPT-Live wire, loop and controller suites. |
