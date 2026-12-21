# Hermes compatibility in HQ 2

HQ 2 tracks the published Hermes Agent release in [the source acknowledgements](../THIRD_PARTY.md).
The daily check reads that version and commit. Updating the HQ client does not upgrade a gateway or install a new app.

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

- Keep prompt history and drafts local. The new `prompt.history.list`, `prompt.history.add` and `prompt.suggestion` interfaces do not opt anyone into shared input history.
- Evaluate `groups.list_all` and `projects.set_agents` when expanding cross-profile room discovery and project membership. Use the current profile for existing views.
- Existing attachment flows still work. The additional `media.attach`, `media.attach_bytes` and web upload APIs can be evaluated separately for richer media.
- Multiple OAuth accounts, paused cron drafts, report export and profile transfer have new REST interfaces. This review does not add those management screens.

## Repeat the review

From the private repository root, run the following commands. The first uses the published GitHub release and verifies the pinned tag, including annotated tags. It exits 0 for a match, 2 for a newer release and 1 when verification fails. The second command tests that behavior offline.

```sh
python3 -B v2/scripts/hermes-upstream-audit.py --check-latest
python3 -B v2/tests/hermes-upstream-audit.py
```

Use a full upstream checkout with both tags for a comparison. Omit `--from` to start at the vendored version.

```sh
python3 -B v2/scripts/hermes-upstream-audit.py --repo /path/to/hermes-agent --from v1.0.3 --to v1.0.8
```

Read the schema and event changes alongside the upstream implementation. The route list compares literal single-line decorators and the commit list is path-filtered. Check moved handlers, dynamic registration and server-side defaults manually.
Review desktop callers in `electron/` and `src/`, the pinned native source in [workspace.py](../scripts/workspace.py) and the [mobile overlays](../native/).
Keep the generated contract byte-identical. Reconcile local client adaptations explicitly and regenerate the reviewed vault templates if their classifier changes.
Run the desktop and native checks with fictional accounts and disposable homes. Advance the version and revision together after review.

### Verification for this interval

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
