# Calmer chat and rich cards

[Audit overview](../hq-v2-parity.md) · [All 205 Mac gaps](gaps.md) · [Source locations](hq-v2-chat.csv) · [72 replay results](hq-v2-observations.csv)

Mac source at 15a7b38. These are acceptance checks within the workflow inventory. The card section covers rendering, state, recovery, actions and placement. A single user-facing card can require several checks.

- [Calmer chat](#calmer-chat) covers 76 checks. Forty are missing, 27 partial, five present in source and four unverified.
- [Conversation cards](#conversation-cards) covers 88 checks for cards in replies, decisions and restored history.
- [Quick Actions cards](#quick-actions-cards) covers 18 more checks on dashboards and launchers. Across the two card sections, 85 checks are missing and 21 are partial.

Each entry links by ID to a parent workflow, such as C49. A B number points to a recorded observation with fictional data. Entries without replay numbers come from the source review. A replay covers the named example only.

## What the replay showed

1. **A user’s literal message can vanish.** Send a bare `NO_REPLY` as a user, then reload. A real user message should remain. A whole assistant silence signal should end the turn quietly. Quoted examples and code should survive.
2. **Hidden text can reappear elsewhere.** Stream a reasoning tag across chunks, finish it with a public answer, then reopen the chat. Search, copy, export, read-aloud input and the Bot preview must agree with visible text. Literal code must remain intact.
3. **A work summary needs a way back to the evidence.** Compare successful and failed housekeeping, short running narration, a long answer, an attachment and a pending approval. Quiet successful progress, preserve the final result and keep errors and decisions reachable.
4. **A tool result can arrive without a usable card.** The native helpers accepted the eight fictional payloads in B55–B62. Mac missed the expected presentation or available action for each. Validate both a new result and a restored one, including offline, already answered, expired and retried states.
5. **The gateway can change the outcome.** B35 lost a failure flag during the tested history projection. B47 depended on the delivery filter used for Bot Chat. Ordinary chat still printed the silence marker in B46. Test the end-to-end path as well as the renderer.

## What appeared on Mac

**Eight card results in one tool group.** This is the pinned Mac app with the eight steps expanded after the B55–B62 replay. The product, flight, stay, task suggestion, alert, order, draft and question arrived as tool results. The expected review and response controls were missing in the conversation.

![Fictional Mac chat with eight expanded tool names and structured argument previews, followed by a short text reply](evidence/card-results.png)

**Seven tagged blocks in ordinary prose.** B24 tests the first seven lines. Each should show only its visible answer. B25 and B26 are controls. The inline and fenced code examples below should stay literal. All labels are invented for the fixture.

![Fictional reasoning tags shown in seven Mac reply bubbles, followed by two deliberate code examples](evidence/chat-reasoning.png)

## Calmer chat

### Silence

- **Q01 · Respect the speaker**<br>
  *Partial · P0 · C49 · Replay B07 B08 B09*<br>
  Only classify a whole assistant reply as a silence signal. Keep user-entered `NO_REPLY`, `HEARTBEAT_OK`, `[SILENT]` and broken brackets as literal messages. The Mac history filter currently applies to both speakers.
- **Q02 · Ordinary prose and malformed tags**<br>
  *Partial · P1 · C49 · Replay B06 B08*<br>
  Leave quotes, examples, sentence fragments, a missing bracket and natural paragraphs alone. Test both directions of an unmatched bracket and text around a marker.
- **Q03 · Spacing, punctuation and emphasis**<br>
  *Partial · P1 · C49 · Replay B01 B02 B03*<br>
  Recognize terminal silent markers despite allowed punctuation, emphasis, case and collapsed spaces. Mac drops bare forms but shows `*NO_REPLY*` and NO REPLY. as replies.
- **Q04 · Localized silence**<br>
  *Missing · P1 · C49 · Replay B04*<br>
  Recognize native whole-message 静默 and 沉默 forms including bracketed equivalents. Do not suppress a normal sentence in the same language.
- **Q05 · No-response stand-ins**<br>
  *Missing · P1 · C49 · Replay B05*<br>
  Honor the native short one-line bracket or parenthesis rules for a notification-only stand-in, including emphasis. Preserve multiline, nested, unrelated and longer than 200-character text.
- **Q06 · Finish silently on every path**<br>
  *Partial · P0 · C49 · Replay B01 B46 B47*<br>
  A live silent result must end the busy state, finish its work and leave no marker or empty reply. Reopen, replay, page and sync from a second device with the same visible result. Test both an ordinary chat and the main Bot Chat. The gateway removed the live marker only on the main Bot Chat path in this probe.

### Context

- **Q07 · Explicit hidden and internal rows**<br>
  *In source · P0 · C49 · Replay B20*<br>
  Keep hidden records out of visible content, search and all text handoffs. Confirm a neighboring visible row and a real tool result still survive.
- **Q08 · Gateway origin preamble**<br>
  *Missing · P0 · C49 · Replay B11*<br>
  Remove the exact generated origin envelope, including its JSON and routing instruction. Keep an ordinary user explanation of that format and retain the actual message.
- **Q09 · Injected memory**<br>
  *Missing · P0 · C49 · Replay B10*<br>
  Strip a trailing memory-context block from the display copy, preserving the request. Check stacked suffixes, CRLF and a literal example inside a longer user message.
- **Q10 · HQ notes, check-ins and desktop hints**<br>
  *Missing · P0 · C49 · Replay Source review*<br>
  Remove appended HQ-only notes, Proactivity framing and the Bot Screen desktop instruction. Stop at the true boundary. Never remove original user content through a broad substring match.
- **Q11 · Surface and skill changes**<br>
  *Missing · P1 · C49 · Replay Source review*<br>
  Strip appended interface-switch and changed-skills scaffolding. Keep the visible typed request before it, including line breaks.
- **Q12 · Typed request and multimodal context**<br>
  *Partial · P0 · C41 · Replay Source review*<br>
  Compare typed_ask with the actual parts before suppressing injected text. Preserve images, captions, legitimate merged messages and files. A mismatched stamp must not truncate a turn.
- **Q13 · Legacy file expansion**<br>
  *Partial · P0 · C41 · Replay B22*<br>
  Keep the referenced file and typed text, drop the expanded attachment payload. Mac only trims a generated footer after a recognized earlier reference. Test refs before and after the delimiter, plus a literal delimiter.
- **Q14 · Inline data URIs and image descriptions**<br>
  *Missing · P0 · C41 · Replay Source review*<br>
  Recognize a machine-generated photo description, separate it from the caption and suppress base64 data. Verify image-only messages, mixed content and text arrays.
- **Q15 · MEDIA and attachment forms**<br>
  *Partial · P1 · C41 · Replay Source review*<br>
  Handle supported image placeholders, screenshots, Markdown images, quoted local paths, generated media and missing files. Do not turn arbitrary user prose into an attachment or silently lose a caption.
- **Q16 · Skill invocation projection**<br>
  *Partial · P0 · C49 · Replay B21*<br>
  Keep the gateway’s short slash command and arguments. Test older wrapped skill prompts, missing projections and legitimate quoted skill text. Never display the underlying instruction body.
- **Q17 · Out-of-band steering**<br>
  *Missing · P0 · C37 · Replay B15*<br>
  Recover the content of a typed steer row and remove its matched envelope. A stored steer without display_text can disappear in the main Mac window. Keep its timing and author.
- **Q18 · Automatic task snapshots**<br>
  *Missing · P1 · C55 · Replay B13 B14*<br>
  Remove the preserved-task-list header and runtime checklist after compression, including cached pages. Keep a human question quoting that same header. Preserve row positions for paging.
- **Q19 · Background heartbeat**<br>
  *Missing · P1 · C54 · Replay B12*<br>
  Hide only generated process heartbeat lines. Keep the actual completion, failure detail and human messages about the process.
- **Q20 · Compaction and restated requests**<br>
  *Partial · P1 · C49 · Replay Source review*<br>
  Mac shows a basic summary. Put an automatically restated request under an expandable continuation note. Avoid a second user bubble or repeated voice memo. Preserve any real request before the restatement.

### Reasoning

- **Q21 · Seven kinds of reasoning blocks**<br>
  *Missing · P0 · C49 · Replay B24 B65 B71*<br>
  Strip prose blocks named think, thinking, reasoning, thought, reasoning_scratchpad, scratchpad and analysis. Hide blank remainders. Keep displayable answer text before and after a block. Use synthetic strings only. This check does not establish that a live provider sent hidden reasoning.
- **Q22 · Code is literal**<br>
  *In source · P0 · C49 · Replay B25 B26 B31*<br>
  Keep tag-shaped text inside inline and fenced code, including unmatched tags. Recheck the display, Find and Markdown export after implementing prose filtering.
- **Q23 · Streaming and unclosed tags**<br>
  *Missing · P0 · C49 · Replay B63 B64 B70*<br>
  Suppress an unfinished opening at the start of a streaming line. When settled, hide an unclosed preamble at the beginning, while preserving later literal text. Split both tags across deltas.
- **Q24 · Structured thoughts and opaque fields**<br>
  *Missing · P0 · C52 · Replay Source review*<br>
  Allow only supported readable thoughts in the separate optional thinking view. Exclude signatures, encrypted data, IDs and projections. Do not put raw internal structures into the answer.
- **Q25 · Provider commentary versus answer**<br>
  *Missing · P1 · C49 · Replay Source review*<br>
  Separate commentary from the final response, ignore analysis channels and de-duplicate a reply repeated in provider output, stored text and streaming parts.

### Text handoff

- **Q26 · Find and selected ranges**<br>
  *Partial · P0 · C32 · Replay B27 B66 B67 B68*<br>
  Find matches visible words only. A synthetic reasoning token was searchable on Mac. Recheck ranges across Markdown spans, hidden blocks, code and folded Updates members. Repeat in global search. Match public prose only and remove hidden text from result excerpts.
- **Q27 · Copy, quote, select and forward**<br>
  *Partial · P0 · C15 · Replay B28*<br>
  Use cleaned readable text for whole-message copy, selection, reply quotes and forwarding. The clipboard stub received the hidden block. Verify these actions independently of visual rendering.
- **Q28 · Read aloud and accessibility**<br>
  *Partial · P0 · M43 · Replay B29*<br>
  The speech stub received the reasoning token. Use cleaned words for Read Aloud, Talk and accessibility labels. Preserve supported code and media descriptions according to each mode.
- **Q29 · Export and sharing**<br>
  *Partial · P0 · C16 · Replay B30 B31*<br>
  The fictional Markdown export included reasoning text. Redact injected context, reasoning and card protocol text on every page. Preserve legitimate code, consent choices and attachment descriptions.
- **Q30 · Bookmarks, snippets and notifications**<br>
  *Verify · P0 · C15 · Replay Source review*<br>
  Check Library snapshots, unloaded history, snippets, push previews and alert bodies. Use readable card labels and visible words even when a row is saved or forwarded before settling.
- **Q31 · Duplicate reply after reconnect**<br>
  *Verify · P0 · C49 · Replay B69*<br>
  Compare durable row IDs with live replies after returning from a notification, an away turn, or a second client. Reconcile replay before settling. Never remove two intentionally identical messages. B69 covers offset replay only.
- **Q32 · Whole-reply reveal**<br>
  *Missing · P2 · C49 · Replay Source review*<br>
  Smooth an eligible one-piece reply briefly without changing stored text, scrolling, search or selection. Bypass pacing when reduced motion is requested and avoid replaying a completed reveal.

### Progress

- **Q33 · Live narration**<br>
  *Partial · P1 · C60 · Replay B43*<br>
  Leave interim words visible as the Bot works. Do not fold a live, streaming, externally active or errored reply, or a message attributed to another sender. The interim text test passed.
- **Q34 · Settle into the work line**<br>
  *Missing · P1 · C60 · Replay B33 B44 B48 B49*<br>
  For One Line and At the Bottom with visible steps, move a short note under the work summary only after a meaningful step and later words. The Mac leaves separate bubbles in fresh and saved histories.
- **Q35 · Keep the last answer**<br>
  *In source · P1 · C60 · Replay B32 B45*<br>
  Always retain the last substantive words. If tools follow a short final note without another answer, that note must stay visible. Test several paragraphs and no final message.
- **Q36 · Length and media boundaries**<br>
  *Verify · P1 · C60 · Replay Source review*<br>
  Exercise 600 and 601 trimmed characters. Keep longer prose, MEDIA references, Markdown images and attachment-only replies. Ignore whitespace and hidden reasoning when deciding whether later words exist.
- **Q37 · Do not fold across decisions**<br>
  *Verify · P0 · C60 · Replay Source review*<br>
  Reset candidate notes at Bot DMs, generated images, drafts, clarification, ask, check-in, shopping, travel and alert cards. Preserve user decisions and following explanations.
- **Q38 · Respect other layouts**<br>
  *In source · P1 · S08 · Replay B50 B51 B52*<br>
  Keep the same interim narrative visible after settlement in Rows, Bubbles and In Header. Re-test when a user changes layout on an existing conversation.
- **Q39 · Completed summary visibility**<br>
  *In source · P1 · S08 · Replay B53 B54*<br>
  A hidden successful run can be revealed individually and a failed run remains inspectable. Distinguish Hide completed from disabling all tool display. Keep independent controls for cards.
- **Q40 · Quiet housekeeping**<br>
  *Missing · P1 · C60 · Replay B34*<br>
  Omit successful react_to_message, todo and todo_list from visible steps, step counts and the active label. They must not by themselves make surrounding text eligible for folding.
- **Q41 · Keep failed housekeeping**<br>
  *Partial · P0 · C60 · Replay B35*<br>
  Failed quiet tools must remain inspectable. A direct is_error fixture works. Verify the deployed history projection actually preserves failure evidence on reopening. The renderer recognized the supplied failure flag. The tested gateway history projection dropped it.
- **Q42 · Reopen exact work and notes**<br>
  *Partial · P1 · C60 · Replay Source review*<br>
  Show elapsed time, total and breakdown, readable notes, optional thought, helper status and detail for the right run, even after restart, replay, page boundaries and queued messages.
- **Q43 · Natural step descriptions**<br>
  *Partial · P1 · C60 · Replay Source review*<br>
  Use the correct live and past verbs, target names, unique edit counts, skill activity and grouped categories. Avoid repeated raw wire names, cryptic arguments and guessing an unknown duration.
- **Q44 · Who is working and why**<br>
  *Partial · P1 · C52 · Replay Source review*<br>
  Identify the Bot or helper, provider waits, continuing work, slow or stalled state, current meaningful step and total time. Verify external turns on a second device.
- **Q45 · Delay short waiting notices**<br>
  *Missing · P2 · C52 · Replay Source review*<br>
  Wait one second before showing transient connecting, reconnecting or waking text. Clear immediately on success and update in place when already visible.
- **Q46 · Run duration and seen position**<br>
  *Partial · P1 · C60 · Replay Source review*<br>
  Persist a measured duration and newest seen message by account and chat. Keep them across relaunch and avoid applying them to another chat with equal message IDs.

### Updates

- **Q47 · Collapse small rows chronologically**<br>
  *Missing · P1 · C61 · Replay Source review*<br>
  Combine eligible notices, completed one-line work and background results. Exclude live runs and helper requests that need an answer. Keep a chronological disclosure and meaningful summary.
- **Q48 · Bot-to-Bot traffic**<br>
  *Missing · P1 · C61 · Replay Source review*<br>
  Fold outgoing Bot messages, incoming responses and intervening chatter only inside the right exchange. Keep names, direction, faces, status, attachments and a way to open the full text.
- **Q49 · Direct answers and turn boundaries**<br>
  *Missing · P0 · C61 · Replay Source review*<br>
  Keep a reply addressed to the user visible. Stop folding at a person’s turn, a visible or hidden running clarification, a prompt, voice record or unrelated scheduled trigger. Check group chats separately.
- **Q50 · Interim reply between background completions**<br>
  *Missing · P1 · C61 · Replay Source review*<br>
  Hide eligible chatter only when later work and another answer exist. Never hide the only useful reply, a direct response, or an unresolved send.
- **Q51 · Only supersede the same recurring job**<br>
  *Missing · P1 · C61 · Replay Source review*<br>
  Use the normalized exact job title and later answered delivery. Look back up to eight messages and ahead up to 160. Keep distinct titles, user replies, prompts and the newest report intact.
- **Q52 · File-only work**<br>
  *Missing · P1 · C61 · Replay Source review*<br>
  Fold the changes card only for an otherwise quiet reply. Keep it with a substantive answer and make the file list and diff reachable inside the group.
- **Q53 · Unresolved work and send failures**<br>
  *Missing · P0 · C61 · Replay Source review*<br>
  Never bury a failed user send, a failed step requiring attention or work still waiting for a person. Maintain recovery actions when a neighboring run is collapsed.
- **Q54 · Date, scope and paging boundaries**<br>
  *Missing · P1 · C61 · Replay Source review*<br>
  Stop at a day break. Widen a partial transcript range when older pages or cached groups arrive. Preserve anchors, counts, order and expansion without splitting or duplicating a run.
- **Q55 · Detailed view and Find**<br>
  *Missing · P1 · C61 · Replay Source review*<br>
  Show the actual contributing Bots, timings, nested steps, counts, captions and original text. Search or a targeted link must open the group at the matched member, including an earlier page.
- **Q56 · Compact spacing and visual rhythm**<br>
  *Missing · P2 · C61 · Replay Source review*<br>
  Use compact gaps between quiet folded rows and a distinct gap back to conversation. Keep source and reply context beside the right message. Check day and time headings and accessible spoken time.
- **Q57 · Bubble run boundaries**<br>
  *Partial · P2 · C31 · Replay Source review*<br>
  Use sender identity, role, five-minute boundary and reactions when joining runs. The Mac uses role, author and a strict time gap. Exercise identical display names, exactly five minutes and a reacted row.

### Deliveries

- **Q58 · Unwrap scheduled delivery formats**<br>
  *Partial · P1 · W06 · Replay B23*<br>
  Recognize the bracketed delivery, Cronjob Response and named output forms. Remove ID, rule and management footer. Show only the job, sender and useful body.
- **Q59 · Promote questions only when appropriate**<br>
  *Missing · P1 · W06 · Replay Source review*<br>
  Surface a question job with a real question or at least two numbered questions. Ignore question marks in URLs. A report without a question belongs in a compact expandable update.
- **Q60 · Avoid repeated scheduled questions**<br>
  *Missing · P1 · W06 · Replay Source review*<br>
  When the next applicable settled answer already asks the questions, show them once. Do not suppress the only copy, including when the follow-up is silent, pending or interrupted.
- **Q61 · Avoid duplicate alert conversion**<br>
  *Missing · P1 · W06 · Replay Source review*<br>
  Keep a scheduled source report expandable without generating a second alert beside the assistant’s richer follow-up. A silent check must not create an alert.
- **Q62 · Silent scheduled work**<br>
  *Missing · P1 · W06 · Replay Source review*<br>
  Suppress a silent job in cached and fresh history and clear out-of-date working state. A regular report about the same job must remain available.
- **Q63 · Recover mistyped background events**<br>
  *Missing · P1 · C54 · Replay Source review*<br>
  Recognize a job, Bot DM, scheduled wake or other delivery carried as internal_notification or async_delegation_complete. Attribute the correct sender and preserve the report.
- **Q64 · Process completion**<br>
  *Missing · P1 · C54 · Replay Source review*<br>
  Render a short human headline and expandable result, command or exit detail. Hold partial machine wrappers until classified and retain a visible failure.
- **Q65 · Async helpers and remaining replies**<br>
  *Missing · P1 · C54 · Replay Source review*<br>
  Surface a useful result, child count and report instead of a generic notice or a duplicate of the helper activity. Keep pending helper input actionable.
- **Q66 · Wakeups and resumed turns**<br>
  *Missing · P1 · C54 · Replay Source review*<br>
  Give scheduled_wake and loop_wakeup a useful title and detail. Keep automatic continuation records out of the bubble list. Never put the wake instruction into a user bubble.
- **Q67 · Roster and message previews**<br>
  *Partial · P1 · C54 · Replay B72*<br>
  Align Bot, session, drawer and search previews with the cleaned transcript, including truncated cron headers, silent work, card answers, last meaningful line and genuinely waiting prompts.

### Status

- **Q68 · Model and personality notices**<br>
  *Missing · P1 · C52 · Replay B16*<br>
  Render a short model or personality change with a useful name. The current reader can omit system changes and the Mac can drop unlabelled rows. Retain model context without showing system instructions.
- **Q69 · Model fallback and recovery**<br>
  *Missing · P0 · C52 · Replay Source review*<br>
  Show original and actual model, provider, fallback cause and available detail or remedy. Verify live, saved and restored turns reflect the route actually used.
- **Q70 · Failed turn with reason**<br>
  *Partial · P0 · C38 · Replay B17*<br>
  A live error is possible but a stored failed_turn without display_text vanished. Render one intelligible failure and its safe reason, with no duplicate if the same error is nearby.
- **Q71 · Content withheld**<br>
  *Partial · P0 · C38 · Replay B18*<br>
  Never reveal the rejected payload or silently drop the turn. Keep a safe notice and correct retry boundaries even if no display_text is provided.
- **Q72 · Failure-specific recovery**<br>
  *Partial · P0 · C38 · Replay Source review*<br>
  Distinguish usage, credits, offline, ownership, start failure, busy, interrupted stream and unavailable context. Offer applicable repair, copy detail, dismiss and retry without reposting a protected turn.
- **Q73 · Delivery uncertainty and stopped runs**<br>
  *Partial · P0 · C38 · Replay Source review*<br>
  Separate a slow send, checking delivery, unconfirmed send, confirmed failure and intentional stop. Recheck before retry. Preserve the original prompt, attachment identity and no-double-send guarantee.
- **Q74 · Source and reply context**<br>
  *Missing · P1 · C49 · Replay Source review*<br>
  Show a compact source, sender and linked reply context with its selected excerpt. Retain remote message IDs and do not repeat the whole original or expose a private transport envelope.
- **Q75 · Command and side-result cards**<br>
  *Partial · P1 · C49 · Replay Source review*<br>
  Show a labelled slash result with the intended plain or Markdown rendering, and distinct asynchronous side-question or background results. Keep output inspectable and separate from the main reply.
- **Q76 · Discord and legacy warning suffixes**<br>
  *Missing · P1 · C49 · Replay Source review*<br>
  Strip only the recognized triggering-message hint and generated context warnings. The current gateway performs some of this. Guard old or alternate payloads without removing real user instructions.

## Conversation cards

### Approvals

- **R01 · Tool approval review**<br>
  *Partial · P0 · C39 · Replay Source review*<br>
  Compare the full requesting Bot, action, command, target and consequences. Bind a tap to what was reviewed and to the current request. Keep a long command reviewable before allowing it.
- **R02 · Expiry, display delay and duplicate prevention**<br>
  *Partial · P0 · C39 · Replay Source review*<br>
  Review on first display and after a changed request. Test early accidental taps, countdown, offline state, reconnection, hold or minimize, a second device and late callbacks.
- **R03 · A durable outcome under the turn**<br>
  *Missing · P0 · C39 · Replay Source review*<br>
  Place approved once, this session, always, denied, expired, answered elsewhere or closed under the correct originating request. Never convert a timeout or disconnect into approval.
- **R04 · Protected input and verification**<br>
  *Partial · P0 · M65 · Replay Source review*<br>
  Preserve the protected secret or sudo path. Verify provider-specific form, one-time code, supported vault chooser, refusal and cancellation. No value may appear in history, clipboard logs or export.

### Questions

- **R05 · Choice staging and recommendations**<br>
  *Partial · P0 · C40 · Replay Source review*<br>
  Offer single and multi-select, recommended choice, free text and Other. Keep independent drafts per question and preserve already accepted locks after replay.
- **R06 · Context once, then the question**<br>
  *Missing · P1 · C40 · Replay Source review*<br>
  Show a meaningful preface once. Hide the duplicate running clarify step when the expanded dock already asks the question. Restore the compact note when minimized.
- **R07 · Settled answers in the transcript**<br>
  *Missing · P1 · C40 · Replay Source review*<br>
  Reconstruct the complete Q and A, skipped fields, multiple selections and answered status on reopening. Distinguish settled or expired prompts from a live form.
- **R08 · Answer later and reconcile receipts**<br>
  *Missing · P0 · C40 · Replay Source review*<br>
  Match a later answer to the right unanswered group. Preserve locked siblings and distinguish a queued reply from an accepted one. Keep a visible failed send or reaction.
- **R09 · Minimize and find pending requests**<br>
  *Partial · P1 · C40 · Replay Source review*<br>
  Return to a pending question or approval from another chat or a compact indicator. Verify the active prompt, remaining count, restored draft and keyboard focus.

### Drafts

- **R10 · Structured outbound draft**<br>
  *Missing · P0 · M66 · Replay B36*<br>
  Render draft_message with destination app, body, sender, via, To, Cc, Bcc and subject. Mac shows generic tool detail. Do not enable sending for a failed, partial or malformed draft.
- **R11 · Recipient and original conversation**<br>
  *Missing · P0 · M66 · Replay Source review*<br>
  Show the sending identity and all recipients without ambiguity. Expand the whole message or bounded source thread, retaining speaker and date. Keep similar addresses distinguishable.
- **R12 · Review, edit, send or skip**<br>
  *Missing · P0 · M66 · Replay B61*<br>
  Preserve untouched and edited versions, explicit Send or Don’t Send, a readable acknowledgement and a retry after refusal. Only one action may target the selected destination.
- **R13 · Supersede only the same target**<br>
  *Missing · P0 · M66 · Replay Source review*<br>
  A later assistant reply may replace an unanswered draft for the same destination. Different recipients, siblings in one reply and already answered drafts retain their own state.
- **R14 · Quiet after two human turns**<br>
  *Missing · P1 · M66 · Replay Source review*<br>
  A pending draft stays open through one human side question. Fold after two later normal human turns, excluding system work and synthetic card answers. Keep an explicit way to inspect it.
- **R15 · Suppress a redundant ready line**<br>
  *Missing · P1 · M66 · Replay B37*<br>
  Suppress only the short recognized single-line draft-ready wording when the card is actually drawn. Keep extra advice, links, code, multiline prose and any fallback if the card is unavailable.

### Ask to act

- **R16 · Structured action choice**<br>
  *Missing · P0 · M67 · Replay B39*<br>
  Render ask_to_act with the question, what follows, source, quote, a supported link and up to four attachments. A generic pending clarification is a different workflow.
- **R17 · Choices and other answer**<br>
  *Missing · P0 · M67 · Replay B62*<br>
  Handle up to three choices, Yes and No defaults, recommendation by name or index and Something Else. Never treat a recommendation as consent.
- **R18 · Prepared replies need review**<br>
  *Missing · P0 · M67 · Replay Source review*<br>
  Bind an optional reply and recipient to each choice. Show the draft and allow editing before sending. A choice without a prepared reply should answer without inventing a message.
- **R19 · Staleness differs from drafts**<br>
  *Missing · P1 · M67 · Replay Source review*<br>
  An unanswered ask folds after a later normal human turn or an ask in a later reply. Preserve siblings, accepted answers, queued state and independent replies to older questions.
- **R20 · Avoid duplicate ask and receipt**<br>
  *Missing · P1 · M67 · Replay Source review*<br>
  Remove templated introductory wording only when redundant. Retain the actual next action and a readable selection, manual answer or edited response after a later reply.

### Alerts

- **R21 · Eleven supported tool names**<br>
  *Missing · P0 · M68 · Replay B40 B59*<br>
  Recognize notify_message, slack_notification, notification_card, alert_card, notify_alert, show_notification, email_notification, calendar_alert, event_notification, github_notification and incident_alert. Validate complete input before offering an action.
- **R22 · Plugin delivery**<br>
  *Partial · P1 · M68 · Replay B19*<br>
  Route a valid plugin_card alert into the same renderer. The Mac can show display_text as a plain note. For unknown directives keep a safe description without arbitrary UI or executable content.
- **R23 · Detect an alert in settled prose**<br>
  *Missing · P1 · M68 · Replay Source review*<br>
  Use the native high-confidence single-message parser only when the content is ready. Preserve ordinary prose, examples, quotations and nearby commentary. Offer Show Original.
- **R24 · Multi-alert digest**<br>
  *Missing · P1 · M68 · Replay Source review*<br>
  Recognize bounded batches of up to six cards and keep surrounding notes and original order. Handle partial, oversized or ambiguous digests conservatively.
- **R25 · Service, source and severity**<br>
  *Missing · P1 · M68 · Replay Source review*<br>
  Distinguish messaging, email, calendar, code review, issues and incidents. Use intentional service identity, sender, channel, timestamp, urgency, trusted source link and fallback icon.
- **R26 · Metadata and conversation detail**<br>
  *Missing · P1 · M68 · Replay Source review*<br>
  Preserve a separate Bot note and source body. Support four attachments, six reactions, four metadata entries and up to 30 thread messages. Verify overflow and appropriate accessible summaries.
- **R27 · Reply, respond, investigate or follow up**<br>
  *Missing · P0 · M68 · Replay Source review*<br>
  Use the appropriate action for the record, including an explicit custom label or read-only alert. Verify the target app and thread before posting. Never default a read-only incident to a message send.
- **R28 · One alert and one delivery decision**<br>
  *Missing · P0 · M68 · Replay Source review*<br>
  Deduplicate equivalent tool, plugin, natural and repeated deliveries. Bind replies to the correct occurrence. Distinguish pending, queued, accepted and refused states through history reload.
- **R29 · Preserve original text for inspection**<br>
  *Missing · P1 · M68 · Replay Source review*<br>
  Suppress only recognized stock text. Allow expansion back to the source and keep unrelated prose before and after the converted alert. Preserve authorship and ordering.

### Check-ins

- **R30 · Admitted suggestion deck**<br>
  *Missing · P1 · M88 · Replay B58*<br>
  Render only one to four admitted proactive_task_deck items. Show the newest deck, suppress rejected rows, retain the proposed work, source and plan, and avoid recreating older suggestions.
- **R31 · Start, hide and undo**<br>
  *Missing · P0 · M88 · Replay Source review*<br>
  Send only on a deliberate Start. Reconcile hide, supported undo, unhide, pending, withdrawn, expired and completed states on this and other devices. Avoid duplicate starts.
- **R32 · Quiet scheduled check-in title**<br>
  *Missing · P1 · M88 · Replay Source review*<br>
  Give check-ins a human label. Keep the unmodified job identity for scheduling and update matching. Do not create a verbose second report behind a deck.

### Task cards

- **R33 · Added to Tasks**<br>
  *Missing · P1 · C55 · Replay B41*<br>
  For tasks_add render the returned task or tasks, assignee, due date and steps as a receipt under the answer. No ID means no success card. A real history reader may need to supply the result or a durable reference.
- **R34 · Updates to earlier receipts**<br>
  *Missing · P1 · C55 · Replay Source review*<br>
  Merge tasks_update into the corresponding added task when appropriate. Keep the right step and owner, reconcile changes on other devices and avoid making a duplicate task.
- **R35 · Review a proposed list**<br>
  *Missing · P1 · C55 · Replay B42*<br>
  Use the accepted tasks_offer payload to show list, rationale, tasks, dates, moves, review and revision. Preserve the offer ID through reopen. Verify acceptance creates only the intended items.
- **R36 · Review a goal proposal**<br>
  *Missing · P1 · C55 · Replay Source review*<br>
  For a waiting goals_offer, load the named offer and its kind, show its details, approve or revise, and return to the correct goal chat. A failed or unreadable offer stays non-actionable.
- **R37 · Offer to close a task**<br>
  *Missing · P0 · C56 · Replay Source review*<br>
  Require matched task identity, a real done offer and the right ownership. A normal update, refusal or Bot finishing its own assignment must not imply consent to close a person’s task.
- **R38 · Closure receipt and undo**<br>
  *Missing · P0 · C56 · Replay Source review*<br>
  Present Mark Done or Keep Open, and an honest confirmed receipt and Undo when warranted. Retire superseded offers. Reject stale double taps and preserve an undo failure.

### Activity cards

- **R39 · Delegation overview**<br>
  *Partial · P1 · C53 · Replay Source review*<br>
  The Mac has live Helpers. Restore the in-reply goal and result cards, dispatched versus running versus completed states, provider, duration, failure and progress for each real child.
- **R40 · Per-child routing and fallback**<br>
  *Partial · P1 · C53 · Replay Source review*<br>
  Merge live, cached and returned children without duplicating them. Distinguish requested and actual backend, fallback, refusal, timing and partial failure. Keep child targeting intact when steering.
- **R41 · Reports, steps and follow-up**<br>
  *Partial · P1 · C54 · Replay Source review*<br>
  Preserve the settled report, inspect a child or command without losing scroll position, open a follow-up and return to the same run. Verify the reach of the work summary when steps are hidden.
- **R42 · Long tool output and payload references**<br>
  *Partial · P1 · C51 · Replay Source review*<br>
  Support stored content refs, inline diffs, lazy full output, size, error and expired states. The Mac shortens result text to 24,000 characters. Verify a separate full copy and a copy of the run.
- **R43 · Many steps and progressive disclosure**<br>
  *Partial · P1 · C51 · Replay Source review*<br>
  Support a bounded tool bubble, concise targets and status, then an expanded list with inputs and outputs. Preserve matching tool-call identity through orphan, out-of-order and late results.
- **R44 · Independent card visibility**<br>
  *Partial · P1 · S08 · Replay Source review*<br>
  Tool progress off, Hide after reply and In Header have different rules. Keep important errors, file edits, questions and actionable rich results available independently of decorative steps.

### Changes

- **R45 · Per-reply changed files**<br>
  *Missing · P1 · C46 · Replay Source review*<br>
  Aggregate edit_file, patch and write_file by path, with addition and deletion counts, deduplication and an expandable per-file diff. A current repository diff alone cannot reconstruct a prior turn.
- **R46 · Inline patch preview**<br>
  *Missing · P1 · C46 · Replay Source review*<br>
  Show a small diff under eligible successful edit steps in Rows and Bubbles. Keep the file path, context and full comparison reachable. Avoid repeated snippets in compact layouts.
- **R47 · Fold, expand or hide file summary**<br>
  *Missing · P1 · S09 · Replay Source review*<br>
  Respect the independent file card preference, run-specific expansion, multi-file changes, unavailable paths, renames and ambiguous filenames. Check edits whose steps have been hidden.

### Media and pages

- **R48 · Generated image result**<br>
  *Missing · P1 · C44 · Replay Source review*<br>
  Render image_generate progress and a returned host image with real dimensions or aspect. Do not claim success for a failure, and avoid an extra copy when the final answer repeats the same image.
- **R49 · Attachment bundles and playback**<br>
  *Partial · P1 · C44 · Replay Source review*<br>
  Show grouped photos, thumbnails, audio and video with an intact caption. Verify paging, zoom, save and unavailable or expired remote files on a reopened turn.
- **R50 · Generated HTML page**<br>
  *Missing · P1 · C45 · Replay Source review*<br>
  Recognize an isolated preview directive or HTML media result. Render its snapshot and name, then open the live page in its scoped viewer. Retain the interactions when the page opens.
- **R51 · Comment on a page element**<br>
  *Missing · P1 · C45 · Replay Source review*<br>
  Select an element, retain its context, compose feedback, inspect linked revisions and return to the original draft. Protect page identity on navigation and version change.
- **R52 · Pin a deliverable in place**<br>
  *Partial · P1 · C62 · Replay Source review*<br>
  Add a generated page or supported artifact to the intended Tile page from the conversation. Verify the pinned reference, later revision and duplicate handling.
- **R53 · Inline video**<br>
  *Partial · P1 · M70 · Replay Source review*<br>
  Use a poster, duration, play, pause, scrub, mute and expand with one playback owner. Preserve position across full-screen presentation and stop playback on account changes.
- **R54 · Website preview**<br>
  *Partial · P1 · C48 · Replay Source review*<br>
  A standalone supported web address gets a stable-size preview with title, host, favicon and open action. Test unavailable data and private addresses. Leave ordinary links inline.
- **R55 · Mermaid diagram**<br>
  *Missing · P1 · C47 · Replay Source review*<br>
  Render the vector diagram with type label, expand and copy image, preserving source fallback for unsupported or invalid syntax.
- **R56 · Equations**<br>
  *Missing · P1 · C47 · Replay Source review*<br>
  Recognize and typeset supported inline and block math. Preserve literal dollars, escaped delimiters, prose and code. Test partial streams, accessibility text and large layouts.
- **R57 · Interactive tables**<br>
  *Partial · P1 · M69 · Replay Source review*<br>
  Expand a reply table with anchored headers, sort, tracked row and copy actions. Compare keyboard and narrow layouts to a wide table. The Mac file viewer and scrolling Markdown cover a subset.
- **R58 · Project pull request card**<br>
  *Missing · P1 · W37 · Replay Source review*<br>
  Open from the coding session badge or Session Info, show branch, status, checks, comments and a file diff. Verify permission-sensitive follow-ups and merge checks against the selected repository.

### Voice and browser

- **R59 · Voice memo**<br>
  *Missing · P1 · M42 · Replay Source review*<br>
  Render a replayable recording and transcript with waveform and speed. Preserve a pending or failed voice memo and any additional text and attachments.
- **R60 · Voice Chat summary**<br>
  *Missing · P1 · M45 · Replay Source review*<br>
  Fold spoken exchanges into a duration-labelled Voice Chat record. Keep actual deliverables, prompts, failed actions, reactions, file and card output visible outside the summary.
- **R61 · Call approval and supervision**<br>
  *Missing · P0 · M48 · Replay Source review*<br>
  Preserve the reviewed recipient and purpose, live call state, instructions and questions. Test cancellation, handoff back to the chat and exactly one initiation.
- **R62 · Call result**<br>
  *Missing · P1 · M49 · Replay Source review*<br>
  Rehydrate a result once with the right destination, outcome and transcript. Restore pending delivery to its originating conversation and show an honest failed outcome.
- **R63 · Live browser chip**<br>
  *Missing · P1 · M55 · Replay Source review*<br>
  Distinguish Bot browsing, needs human input and user control over the composer. Open Watch Browser for this session and return control when done.
- **R64 · Screen setup and handoff**<br>
  *Missing · P1 · M58 · Replay Source review*<br>
  Show actionable readiness and setup for a missing computer screen, then viewer, ownership, retry and latest step screenshot with an unavailable state.
- **R65 · Queue card**<br>
  *Partial · P0 · C37 · Replay Source review*<br>
  Keep accepted messages ahead of the local outbox. Distinguish held from pending, edit or steer only when allowed, and keep accepted items visible even when they have no controls.
- **R66 · OpenClaw live checklist**<br>
  *Missing · P1 · M74 · Replay Source review*<br>
  Only show a live OpenClaw checklist over the composer. Preserve waiting plans, saved notes and previous results inside Chat Info.

### Shopping

- **R67 · Product comparison**<br>
  *Missing · P1 · W56 · Replay B55*<br>
  Recognize show_products, retain complete arguments, cap the comparison at 12 products and skip invalid rows. Compare prices, stock, offers, options, specs, reasons and cautions in a rail and full list.
- **R68 · Item viewer and options**<br>
  *Missing · P1 · W56 · Replay Source review*<br>
  Open a specific product, swipe photos, change available options and follow its store link. Preserve its title, store, chosen variant and currency in the next action.
- **R69 · Buy request and duplicate prevention**<br>
  *Missing · P0 · W56 · Replay Source review*<br>
  Request checkout for the selected variant. Count a queued request immediately, prevent a second checkout while an order is waiting, then permit a new request after a failed or expired one.
- **R70 · Stock and price notifications**<br>
  *Missing · P1 · W56 · Replay Source review*<br>
  Request a stock watch or a price drop watch, remember which one was requested and avoid offering a price watch on an unpriced product. Preserve the six-hour check request.
- **R71 · Review the exact order**<br>
  *Missing · P0 · W57 · Replay B60*<br>
  Render order_card with store, item quantities, charges, total and currency. Reopen a line item against the right catalog selection or its supplied details. Do not change the total during review.
- **R72 · Pay or cancel once**<br>
  *Missing · P0 · W57 · Replay Source review*<br>
  Require a deliberate decision on the displayed amount. Reflect local, queued and remote answers on the matching order. A cancellation, replacement or expired quote cannot authorize payment.
- **R73 · External approval handoff**<br>
  *Missing · P0 · W57 · Replay Source review*<br>
  Recognize only supported service URLs. A handoff must say approval was requested and must never initiate a second payment or claim the service charged the account. Test entirely with fakes.
- **R74 · Order lifecycle and repeat totals**<br>
  *Missing · P0 · W57 · Replay Source review*<br>
  Expire unanswered orders after 24 hours. After cancel or payment, a new order with the same items and total still starts waiting. Match by occurrence and preserve the right status after reload.

### Travel

- **R75 · Flight options**<br>
  *Missing · P1 · W58 · Replay B56*<br>
  Render show_flights with trip context, common route, times and next-day arrival, carrier, price and journey details. Keep per-row routes when the routes differ. Check a partial itinerary.
- **R76 · Flight details and fare watch**<br>
  *Missing · P1 · W58 · Replay Source review*<br>
  Open the selected fare and inspect stops, baggage and change terms. Request price monitoring with date and traveler context. Preserve the requested action across reload.
- **R77 · Stay options**<br>
  *Missing · P1 · W59 · Replay B57*<br>
  Render show_hotels with trip location and dates. Distinguish hotel class from guest rating and nightly from total cost. Open photos, map, amenities, cancellation and refund terms.
- **R78 · Stay details and rate watch**<br>
  *Missing · P1 · W59 · Replay Source review*<br>
  Carry the selected property, dates and guests into a rate watch or booking request. Keep free cancellation wording tied to the actual offer.
- **R79 · Switch without booking twice**<br>
  *Missing · P0 · W58 · Replay Source review*<br>
  For both flights and hotels, switching selections must explicitly drop the earlier pick from that search. After two changes, the newest request wins even while queued. A repeated search starts fresh.
- **R80 · Follow-up lifetime**<br>
  *Missing · P1 · W59 · Replay Source review*<br>
  Scope picked actions to the specific result card. Hide older follow-up chips after the next user message. Keep the booking protocol hidden behind short, readable action text.

### Card state

- **R81 · Keep eight answer formats local**<br>
  *Missing · P0 · C49 · Replay B38*<br>
  Handle draft, ask, late clarification, order, product, travel, check-in and alert answers only in their source chat. Exclude them from thread carryover and human-turn counts. Show readable labels in copy and Find.
- **R82 · A refused answer is safe to retry**<br>
  *Missing · P0 · C38 · Replay Source review*<br>
  Report the refusal and leave the card available. Never fill the composer with an executable action marker that could repeat the original tap.
- **R83 · Waiting card attention**<br>
  *Missing · P0 · C03 · Replay Source review*<br>
  An unanswered draft, ask or order in the newest reply can require attention after the run has ended. Reflect the correct reason in Bots and Sessions, then clear it after an answer, ordinary turn or order expiry.
- **R84 · Collapse only matching receipts**<br>
  *Missing · P1 · C49 · Replay B38*<br>
  Fold an adjacent draft, ask, late clarification or order answer into its own receipt. Keep an unmatched answer, a reaction, a failed send or a separated answer accessible.
- **R85 · Recover complete structured inputs**<br>
  *Missing · P0 · C51 · Replay Source review*<br>
  Do not truncate a recognized card to the generic tool preview. Test long valid payloads up to the tool limit, oversized data and a malformed sibling. Preserve a safe fallback and prevent accidental actions.
- **R86 · History, paging and orphaned results**<br>
  *Partial · P0 · C51 · Replay B35 B41*<br>
  Reconcile calls with results by identity across pages, event streams, restarts and multiple devices. Where a gateway omits a result, retain failure or uncertainty and avoid inventing a successful outcome.
- **R87 · Capability discovery**<br>
  *Missing · P1 · M66 · Replay Source review*<br>
  Distinguish a supporting add-on from missing or incomplete tool advertising. Keep cards from older history readable after a capability change and recheck eligibility before submitting.
- **R88 · Place and reconcile card families**<br>
  *Partial · P0 · C39 · Replay Source review*<br>
  Check a single turn with several card types, a server question and tool activity. Respect relative order, preserve controls during streaming, settle each independently and show no duplicate control after sync.

## Quick Actions cards

### Quick Actions

- **R89 · Section and miniature launcher**<br>
  *Missing · P1 · M23 · Replay Source review*<br>
  Organize favorite actions with section headings and a compact launcher strip. Keep titles, icons, order and offline targets through an app restart.
- **R90 · Live Dashboard tile inside a page**<br>
  *Partial · P1 · M23 · Replay Source review*<br>
  Show an existing pinned artifact at multiple sizes inside a personal action page, keep its preview and unavailable state current, and resolve pins only within the owning account.
- **R91 · Tasks card**<br>
  *Missing · P1 · M25 · Replay Source review*<br>
  Show a live task list with optional notes and size limits. Add or open tasks and mark done without leaving the page. Reconcile errors.
- **R92 · Goal card**<br>
  *Missing · P1 · M25 · Replay Source review*<br>
  Show goal pace, progress, stalls, team and next action, including a waiting plan. Complete the appropriate next task in place.
- **R93 · Needs You or Active Now**<br>
  *Missing · P1 · M25 · Replay Source review*<br>
  Show prioritized attention or active work. Open the source, complete a task or retry the matching job. Keep counts and empty states current.
- **R94 · Bot card**<br>
  *Missing · P1 · M25 · Replay Source review*<br>
  Display a Bot’s avatar and live state. Route Memo, Talk and New Chat directly to that profile. Confirm actions still target it after switching accounts.
- **R95 · Group Chat card**<br>
  *Missing · P1 · M25 · Replay Source review*<br>
  Show the room title, participant count and latest update. Open that group or show an unavailable target if it no longer exists.
- **R96 · Pinned session card**<br>
  *Missing · P1 · M25 · Replay Source review*<br>
  Show the pinned conversation title, Bot, branch and preview. Reopen that precise session even if another chat is more recent.
- **R97 · Single job and upcoming jobs**<br>
  *Missing · P1 · M25 · Replay Source review*<br>
  Show a selected scheduled job or the next jobs with current run state and Run Now. Ensure one tap cannot run a different job.
- **R98 · Kanban board or column**<br>
  *Missing · P1 · M25 · Replay Source review*<br>
  Track a chosen board or column with status counts and task previews. Preserve the selected board across refresh and reconnection.
- **R99 · Gateway health**<br>
  *Missing · P1 · M25 · Replay Source review*<br>
  Show current server availability, down count, active sessions and helpers with an honest offline state. Verify recovery.
- **R100 · Usage overview**<br>
  *Missing · P1 · M25 · Replay Source review*<br>
  Show the chosen period, daily trend, tokens, estimated cost and chat count. Handle incomplete usage and a fresh account.
- **R101 · Approvals and Questions**<br>
  *Missing · P0 · M25 · Replay Source review*<br>
  Show waiting count and the next request. Offer allow once or deny on the matching approval digest. Open the right Bot for an answer. Reject a stale tap.
- **R102 · Running Bots and helpers**<br>
  *Missing · P1 · M25 · Replay Source review*<br>
  Show the current runs and distinguish helpers. Route a selected item to its owner and clear it when work stops.
- **R103 · Inline question**<br>
  *Missing · P2 · M26 · Replay Source review*<br>
  Ask a selected Bot from a tile. Keep the prompt, waiting state, error or reply together. Clear just this tile or continue in its chat.
- **R104 · Browser and screen glance**<br>
  *Missing · P1 · M25 · Replay Source review*<br>
  Identify active browser or screen work, show the owning Bot and open the right view. Stop offering Watch after the session closes.
- **R105 · Proactivity card**<br>
  *Missing · P1 · M25 · Replay Source review*<br>
  Handle off, checking, ready, waiting, usage, findings, open loops and suggested tasks. Test Check In, Start, dismissal, Undo and opening the linked chat.
- **R106 · Quick Ask sheet and presets**<br>
  *Missing · P2 · M26 · Replay Source review*<br>
  Open the compact question sheet with an intended profile and starter preset. Check typing, dictation where supported, submission, cancellation and returning to Favorites.
