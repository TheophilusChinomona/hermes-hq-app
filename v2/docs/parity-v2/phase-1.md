# HQ 2 cross-device parity, Phase 1

This is a verification guide for the HQ 2 source tree. The iPhone and iPad changes are applied by [workspace assembly](../../scripts/workspace.py). Test with fictional accounts and disposable gateways. Keep drafts, credentials and approval decisions on the originating device.

## Where to check

| Starting point | Mac | iPhone and iPad |
| --- | --- | --- |
| Chat | Select a visible Bot in one click. Use More → Gateways → All Gateways Together in three clicks to show other gateways in the same sidebar. | Open a visible Bot in one tap. The mobile gateway picker retains its existing controls. |
| Tasks, Jobs and Tiles | More → destination in two clicks, one from a visible pin | More → destination in two taps, one from a visible pin |
| Composio | More → Connect Apps → Composio in three selections, or select its direct result | More → Connect Apps → Composio in three selections, or select its direct result |
| App configuration | Settings → page in two clicks. At compact widths use Settings → Settings navigation → page in three. | More → Settings → page in three taps |
| Chat actions | Use the existing inline card, composer, attachment controls or linked Bot dialog. | Use the current conversation, inline cards and existing attachment menu. |

The combined sidebar uses the existing Bot rows and gateway menu. A closed gateway stays closed until selected unless background access was enabled. Expanding a gateway shows Bots. Open the owning window for its complete conversation list. Changing windows must preserve each draft.

## What changes across devices

- A focused Mac reports the visible Hermes conversation every 20 seconds. The report expires after 45 seconds and is withdrawn when the window loses focus. OpenClaw, cached views and read-only connections are excluded. A separate revision check protects newer unread messages.
- The grouped sidebar follows available Hermes and OpenClaw gateways. A known sleeping Cloud host stays asleep during background refresh. Older Hermes installations get an update warning during sign-in. Review the target gateway before choosing Update.
- Linked chats keep queue edits, clarifications and protected prompts with their source Bot. An unbound OpenClaw approval must be resolved through a client with authority to decide it. Private and multi-part questions use Questions. Only a stored question’s dismissal identifier is shared.
- Mobile picture reset clears the matching Mac shape override along with the shared head when both revisions are available. A concurrent Mac edit stops the reset. Unrelated desktop preferences are retained.
- The Mac can record a memo when its preferred recorder is unavailable and transcribe M4A audio. The mobile memo speed control includes 0.75×. Live Talk stays active across navigation and minimization. Use the call controls to mute or end it.

## Cross-device checks

1. **Read state and alerts.** Open the same stored conversation on both devices. Put the Mac in front, then minimize it and send a different reply. Check that only the visible conversation is quiet while being viewed. Change the session revision on the phone while the Mac has an older view. A stale read must leave the new message unread. Mute a project and verify a reply is quiet while a pending approval still appears. Try a known sleeping Cloud gateway in the directory and confirm it stays asleep.
2. **OpenClaw.** Pair using a reviewed fingerprint and verify that a certificate change stops the connection. Change the session on one device before submitting a stale edit on the other. Verify the conflict is visible. Test a basic question inline and a private question through Questions. Queue and steer plain text during a reply. Confirm that an approval without a binding is read-only on Mac, iPhone and iPad and that Mac management requires opt-in.
3. **Chats and integrations.** With session sync enabled, dismiss a stored question, reload history on the other device, then ask the same question again in a different tool call. Only the original call should be dismissed. Video thumbnails require a deliberate action. In a linked chat, test queue edits, a clarification, cancellation of a protected prompt and return to a draft. Rich cards are read-only there. Side Chat depends on the source gateway. AppKit controls password suggestions. A verified origin is required for the 1Password move flow. Re-enter older unscoped Composio keys on the intended mobile account.
4. **Work.** Create a timed repeat across a daylight saving change. Complete it on the other device and reload the list. Edit independent fields offline, then make two conflicting edits and check that the conflict needs review. The Mac outbox covers remote task creation and individual edits after an initial successful read. Deletes, batches, attachments, goals and list changes still require connectivity. Reconcile an uncertain creation before attempting another one. Internal runner jobs stay hidden. A synced Tile request opens the original conversation on mobile. Adopting the file remains manual.
5. **Media and control.** Play an M4A memo, change playback speed on mobile and change chats during a live call. Check the active microphone, mute and end controls. Review any gateway transcription fallback and outbound phone context before sharing. Check Screen setup, view-only mode, clipboard review, force hand-back and screenshot fallback. Reconnect Terminal with a rejected resume and ensure stale input is never replayed. Test special keys in the existing mobile OpenClaw Desktop viewer. Browser actions require individual consent.

## Gateway and release requirements

See [gateway compatibility and fixture commands](mac-known-gaps.md#gateway-compatibility). The task API and recurrence overlays must ship together. A Mac install does not change an existing gateway. Closed-app delivery needs a provisioned Mac build, a supported topic and a compatible private relay or direct APNs. Mac push defaults to sealed generic alerts for replies, approvals and input. Task reminders remain local and outside events are excluded.

Run `npm run check`, `npm run check:design` and `npm run test:ios-tiles` from HQ 2. Use `npm run test:ios-regressions --` with the relevant suites for the patched mobile clients. Simulator and mock delivery checks cannot establish production notification delivery, real microphone and screen permissions, system password suggestions or live two-device convergence.

## Verification record · December 20, 2026

These results come from isolated builds on the worker Mac. The six mobile patch files and the assembly script matched the primary checkout by SHA-256. Test accounts and message content were fictional.

| Check | Result |
| --- | --- |
| Mobile regression suites, iOS 26.5 | 368 tests across 29 suites passed on iPhone 16 and another 368 passed on iPad mini A17 Pro. Coverage includes navigation, settings search, read state, OpenClaw, questions, picture reset, Tasks, voice memos and Terminal. |
| Mobile Tiles walkthrough | Passed on iPhone in light appearance and iPad in dark appearance with reduced motion. |
| Mac assembly and packaging | TypeScript, Electron build and ad hoc packaging passed. Verified 10 App Intents, the shortcut provider and the bundled Screen setup archive. |
| Mac unit checks | 1,475 passed and 18 skipped, plus eight PR rule tests passed. All 11 cases in a separate Tasks run passed with the add-on installed. |
| Gateway fixtures | All three add-on patches passed a combined application check at `26db15d`. The patched calendar API and SQLite store preserved the calendar and revision across edits and completions. The push fixture used a mock delivery service. |
| Design checks | 265 passed, 12 skipped and one linked approval check failed on the first run. The focused rerun verified that the unbound card shows no decision controls and clears on remote resolution. |
| Electron suite | Of 938 cases, 853 passed, 74 skipped and 11 failed initially. All 11 passed together on a targeted rerun. The complete suite was not repeated after fixes. |

The rerun included six cases that needed a disposable Hermes installation, the linked approval flow, the vault prompt, two loopback voice calls and the scale test. The voice tests permit the empty startup update check and require voice requests to wait for Start. The 540-session scroll test exceeded the 50 ms limit on the first run at 91.7 ms. Follow-up runs measured 19.2 ms and 17.1 ms with the same limit.

With the Tasks add-on installed, 40 of the original 74 skips passed in follow-up runs, including eight of the design skips. The Goals milestone test now checks the displayed “Weekly” label and passed through rescheduling and reopening. The 34 remaining Electron skips cover Agent (12), Kanban and Board (12), Favorites registry (2), and one each for Jobs, Shortcuts, window routing, model library, pairing, profile controls, Tiles and utility windows. These counts overlap the design suite.

Before release, repeat the live checks above with a signed build and a paired gateway. The review checklist still needs a hands-on pass for VoiceOver, touch targets, display settings, and navigation to and from every affected entry point.
