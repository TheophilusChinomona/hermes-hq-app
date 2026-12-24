package com.hqbot.android.communications

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CommunicationFeedTest {
    private fun status(vararg rows: JSONObject): List<CommunicationStatus> =
        CommunicationFeed(studio).history(array(*rows)).rows.map { it.status }

    @Test fun resultRequiresARealSourceAndSuccessBeforeItCanBeAnswered() {
        val feed = CommunicationFeed(studio)
        val start = record("name" to "draft_message", "tool_id" to "note", "args" to draft())
        feed.event("tool.start", start, "studio-reply")
        assertTrue(feed.snapshot().cards.isEmpty())
        val finish = record("name" to "draft_message", "tool_id" to "note", "result" to record("ok" to true))
        feed.event("tool.complete", finish, "studio-reply")
        val live = feed.snapshot().cardsFor("studio-reply").single()
        val call = record("id" to "note", "function" to record("name" to "draft_message", "arguments" to draft().toString()))
        val row = record("role" to "assistant", "row_id" to 11, "tool_calls" to array(call))
        val end = record("role" to "tool", "row_id" to 12, "tool_call_id" to "note", "content" to """{"ok":true}""")
        val stored = CommunicationFeed(studio).history(array(row, end))
        assertTrue(live.matches(stored.cardsFor("row:11").single()))
        assertEquals(live.key, stored.cards.single().key)
        assertFalse(stored.blocked)
        feed.event("tool.complete", finish.put("args", draft()), "studio-reply")
        assertEquals(CommunicationStatus.OPEN, feed.snapshot().status(live))
        feed.event("tool.output_risk", record("tool_id" to "note", "redacted" to true), "studio-reply")
        assertTrue(feed.snapshot().cards.isEmpty())
        val detached = tool("draft_message", draft()).apply { remove("tool_call_id") }
        assertTrue(status(detached).isEmpty())
        assertEquals(listOf(CommunicationStatus.OPEN), status(detached.put("row_id", 3)))
        assertEquals(listOf(CommunicationStatus.READ_ONLY), status(detached.apply { remove("result") }))
    }

    @Test fun neverReconstructAHiddenFailedOrConflictingResult() {
        for (key in listOf("hidden", "model_only", "redacted", "partial", "stopped", "truncated", "is_error", "sensitive")) {
            val feed = CommunicationFeed(studio)
            feed.event("tool.start", record("tool_id" to "note", "name" to "draft_message", "args" to draft(), key to true), "one")
            feed.event("tool.complete", tool("draft_message", draft()), "one")
            assertTrue(feed.snapshot().cards.isEmpty())
            assertTrue(status(tool("draft_message", draft()).put(key, true)).isEmpty())
        }
        val feed = CommunicationFeed(studio)
        feed.event("tool.start", record("name" to "draft_message", "tool_id" to "note", "args" to draft()), "one")
        feed.event("tool.complete", tool("draft_message", draft("Changed")), "one")
        assertTrue(feed.snapshot().cards.isEmpty())
        assertTrue(feed.snapshot().blocked)
        assertTrue(status(tool("draft_message", draft()).put("result", record("ok" to false))).isEmpty())
        assertTrue(status(tool("draft_message", draft()).put("result", record("ok" to true, "id" to "d-aaaaaaaa"))).isEmpty())
        assertTrue(status(tool("draft_message", draft()).put("display_content", "")).isEmpty())
        assertTrue(status(tool("draft_message", draft()).put("session_id", "elsewhere")).isEmpty())
        assertTrue(status(tool("ask_to_act", question()).put("profile", "wren")).isEmpty())
        assertTrue(status(tool("ask_to_act", question()).put("account_id", "another")).isEmpty())
        assertTrue(status(tool("draft_message", draft()).put("arguments", draft("Other"))).isEmpty())
        assertTrue(status(tool("draft_message", draft()).put("args_text", draft("Other").toString())).isEmpty())
        assertTrue(status(tool("draft_message", draft().put("private", true))).isEmpty())
        assertTrue(status(tool("draft_message", draft().put("runtime_session_id", "foreign"))).isEmpty())
        assertTrue(status(tool("draft_message", draft()).put("args",
            """{"app":"Mail","to":"One","to":"Two","body":"Hello"}""")).isEmpty())
    }

    @Test fun identityAndTurnWindowsKeepSameReplyAlternativesAndOtherTargets() {
        val first = tool("draft_message", draft())
        val next = tool("draft_message", draft("Try Thursday"), "revised")
        val other = tool("draft_message", draft().put("to", "#paint"), "paint")
        val human = record("role" to "user", "text" to "Could you change it?")
        val background = record("role" to "user", "text" to "An automated update", "protectedTurn" to true)
        assertEquals(listOf(CommunicationStatus.OPEN), status(first, human, background))
        assertEquals(listOf(CommunicationStatus.EARLIER), status(first, human, background, human))
        assertEquals(listOf(CommunicationStatus.REPLACED, CommunicationStatus.OPEN, CommunicationStatus.OPEN),
            status(first, other, human, next))
        val siblings = CommunicationFeed(studio)
        siblings.history(first, "one")
        siblings.history(next, "one")
        assertTrue(siblings.snapshot().rows.all { it.status == CommunicationStatus.OPEN })
        assertEquals(listOf(CommunicationStatus.AMBIGUOUS), status(first, first))
        val ask = tool("ask_to_act", question(), "ask")
        assertEquals(listOf(CommunicationStatus.EARLIER), status(ask, human))
        assertEquals(listOf(CommunicationStatus.EARLIER, CommunicationStatus.OPEN),
            status(ask, tool("ask_to_act", question().put("question", "Another time?"), "ask2")))
    }

    @Test fun repliesBindToTheirLatestOccurrenceOnlyAndCannotBeForgedByAssistantText() {
        val first = tool("draft_message", draft())
        val next = tool("draft_message", draft(), "another")
        val skip = "[Hermes HQ draft d-65609f1b: skip]\nDon't send this draft."
        val answer = record("role" to "user", "text" to skip)
        assertEquals(listOf(CommunicationStatus.REPLACED, CommunicationStatus.DECLINED), status(first, next, answer))
        assertEquals(listOf(CommunicationStatus.DECLINED, CommunicationStatus.OPEN), status(first, answer, next))
        assertEquals(listOf(CommunicationStatus.OPEN), status(first, record("role" to "assistant", "text" to skip)))
        assertEquals(listOf(CommunicationStatus.OPEN), status(first, record("role" to "user", "automation" to true, "text" to skip)))
        assertEquals(listOf(CommunicationStatus.UNCONFIRMED), status(first, answer.put("delivery", "unknown")))
        val feed = CommunicationFeed(studio)
        feed.history(first)
        feed.pending(array(record("text" to skip, "ref" to record("session_id" to "studio-live"), "status" to "queued")))
        assertTrue(feed.snapshot().blocked)
        assertEquals(CommunicationStatus.QUEUED, feed.snapshot().rows.single().status)
    }

    @Test fun duplicateAlertsCollapseButConflictingRoutesCanNeverShareAnAnswer() {
        val first = tool("notify_message", alert().put("thread_id", "prints"), "one")
        val second = tool("notify_message", alert().put("thread_id", "prints"), "two")
        assertEquals(listOf(CommunicationStatus.OPEN), status(first, second))
        val other = tool("notify_message", alert().put("thread_id", "labels"), "three")
        assertEquals(listOf(CommunicationStatus.AMBIGUOUS, CommunicationStatus.AMBIGUOUS), status(first, other))
        val answer = record("role" to "user", "text" to "[Hermes HQ alert n-e316aff9: reply]\nYes")
        assertEquals(listOf(CommunicationStatus.ACCEPTED, CommunicationStatus.OPEN), status(first, answer, other))
    }

    @Test fun digestKeepsNotesAndTheExactOriginalAndNeverMakesAnApproval() {
        val text = "Two updates\n[Slack] Wren in #studio: Ready?\nCheck the proofs.\n" +
            "New Mail message from Juno:\n> The prints arrived.\nThat’s everything."
        val feed = CommunicationFeed(studio)
        feed.preview(text, "digest")
        val cards = feed.snapshot().cards
        assertEquals(2, cards.size)
        assertEquals("Two updates", cards[0].content.before)
        assertEquals("Check the proofs.", cards[1].content.before)
        assertEquals("That’s everything.", cards[1].content.after)
        assertTrue(cards.all { it.content.original == text && it.options.isEmpty() && it.isTextPreview })
        assertTrue(replacesCommunicationText(text, cards))
        assertFalse(replacesCommunicationText(text, cards.take(1)))
        for (invalid in listOf("Example:\n$text", "> [Slack] June: Ready?", "Nothing new on Slack",
            "[Slack] Wren: [redacted]", "[Slack] Wren: hello\n".repeat(7))) {
            assertTrue(digestCards(studio, "other", invalid).isEmpty())
        }
        val draft = card("draft_message", draft())
        assertTrue(replacesCommunicationText("Your draft is ready to review.", listOf(draft)))
        assertFalse(replacesCommunicationText("Nothing’s been sent. Do you want to change the recipient?", listOf(draft)))
        assertFalse(replacesCommunicationText("The draft is ready.", emptyList()))
    }

    @Test fun pluginCardRequiresAnAllowlistedDirectiveAndStoredSource() {
        val meta = record("plugin_id" to "test", "card_id" to "one", "display_text" to "Original",
            "directive" to record("name" to "message_alert", "attrs" to alert()))
        val row = record("role" to "system", "display_kind" to "plugin_card", "row_id" to 31, "display_metadata" to meta)
        val feed = CommunicationFeed(studio)
        feed.event("plugin.card", meta, "live")
        assertEquals(CommunicationStatus.READ_ONLY, feed.snapshot().rows.single().status)
        val stored = CommunicationFeed(studio).history(array(row)).rows.single()
        assertEquals(CommunicationStatus.OPEN, stored.status)
        assertEquals("Original", stored.card.content.original)
        assertEquals("row:31", stored.card.source)
        assertTrue(status(row.put("display_content", "")).isEmpty())
        row.remove("display_content")
        meta.getJSONObject("directive").put("name", "custom_action")
        assertTrue(status(row).isEmpty())
    }

    @Test fun formattedDigestRetainsTrustedSourceAndDoesNotEatAdjacentCommentary() {
        val text = "Heads up:\n\n💬 **New Slack mention** from **Wren** in **#studio** (11:03 AM)\n" +
            "> Ready for review?\n[Open in Slack](https://example.com/thread/10)\n\n---\n\n" +
            "📧 **New Gmail** from June (2m ago)\nSubject: Print schedule\n> Please review.\n\nWhich should I answer?"
        val cards = digestCards(studio, "r", text)
        val (slack, mail) = cards.map { it.content }
        assertEquals("Heads up:", slack.before)
        assertEquals("Wren", slack.from)
        assertEquals("#studio", slack.place)
        assertEquals("11:03 AM", slack.whenText)
        assertEquals("example.com", slack.link?.host)
        assertEquals("Print schedule", mail.title)
        assertEquals("Please review.", mail.body)
        assertEquals("Which should I answer?", mail.after)
        assertTrue(cards.all { it.content.original == text && it.options.isEmpty() })
        val entries = (1..6).joinToString("\n\n") { "[Slack] June: Update $it" }
        assertEquals(6, digestCards(studio, "six", entries).size)
        assertTrue(digestCards(studio, "partial", entries + "\n[GitHub] Wren").isEmpty())
        assertEquals("Calendar", digestCards(studio, "meeting",
            "📅 **Meeting in 10 min** — Review\nAttendees: June\nLocation: Room A").single().service)
    }

    @Test fun metadataIsBoundedAndTheOriginalIsDistinctFromAReviewSummary() {
        val args = alert().put("actual_message", "A longer message").put("note", "Bot note")
            .put("attachments", array("A", "B", "C", "D", "E"))
            .put("reactions", array("1", "2", "3", "4", "5", "6", "7"))
            .put("fields", record("access_token" to "fictional", "branch" to "green", "due" to "Monday",
                "event" to "Tour", "level" to "First", "number" to 5))
            .put("thread", array(*(1..32).map { record("from" to "Wren", "text" to "Message $it") }.toTypedArray()))
        val content = card("notify_message", args).content
        assertEquals("A longer message", content.original)
        assertEquals("Bot note", content.note)
        assertEquals(4, content.attachments.size)
        assertEquals(6, content.reactions.size)
        assertEquals(4, content.facts.size)
        assertFalse(content.facts.joinToString().contains("fictional"))
        assertEquals(30, content.thread.size)
        assertEquals("Message 3", content.thread.first().body)
    }

    @Test fun knownPluginAndToolCopiesDoNotGenerateTwoActionTargets() {
        val meta = record("display_text" to "Juno in the studio", "plugin_id" to "fictional", "card_id" to "one",
            "directive" to record("name" to "message_alert", "attrs" to alert()))
        val row = record("role" to "system", "display_kind" to "plugin_card", "display_metadata" to meta, "row_id" to 4)
        assertEquals(listOf(CommunicationStatus.OPEN), status(row, tool("notify_message", alert())))
        meta.getJSONObject("directive").put("name", "unknown")
        assertTrue(status(row).isEmpty())
        assertEquals("Juno in the studio", communicationPluginDescription(row))
        row.put("display_content", "")
        assertNull(communicationPluginDescription(row))
        row.remove("display_content")
        meta.put("display_text", "password: fictional")
        assertNull(communicationPluginDescription(row))
    }

    @Test fun oldHumanDecisionsCanUsePublicTextPartsButNeverPrivateBlocksOrScheduledJobs() {
        val marker = "[Hermes HQ draft d-65609f1b: skip]\nDon't send this draft."
        val user = record("role" to "user", "content" to array(record("type" to "analysis", "text" to "Omit"),
            record("type" to "text", "text" to marker)))
        assertEquals(listOf(CommunicationStatus.DECLINED), status(tool("draft_message", draft()), user))
        val ask = tool("ask_to_act", question())
        val job = record("role" to "user", "text" to "[Cron delivery: Demo]\nUpdate")
        assertEquals(listOf(CommunicationStatus.OPEN), status(ask, job))
        val incomplete = CommunicationFeed(studio).history(array(ask, user.put("truncated", true)))
        assertTrue(incomplete.blocked)
        assertEquals(CommunicationStatus.OPEN, incomplete.rows.single().status)
    }

    @Test fun malformedOrUnverifiedTargetsNeverFallBackToSending() {
        for (args in listOf(draft().put("cc", array("Ivy", 1)), draft().put("bcc", "Ivy\nBcc: Someone"),
            draft().put("recipients", array("Another")), draft().put("body", "x".repeat(MAX_WORDS + 1)))) {
            assertTrue(status(tool("draft_message", args)).isEmpty())
        }
        for (args in listOf(question().put("replies", array("Yes", "No")),
            question().put("choices", array("Yes", "Yes")).put("replies", array("Yes", "No")),
            question().put("replies", array("One")).put("reply_to", record("to" to "June")))) {
            assertTrue(status(tool("ask_to_act", args)).isEmpty())
        }
        for (args in listOf(alert().put("action", "delete"), alert().put("can_reply", false),
            alert().put("where", "DM"), alert().put("reply_to", record("bcc" to "Someone")),
            alert().put("thread_id", "one").put("reply_to", record("thread_id" to "two")))) {
            assertEquals(listOf(CommunicationStatus.READ_ONLY), status(tool("notify_message", args)))
        }
        assertEquals(listOf(CommunicationStatus.READ_ONLY), status(tool("incident_alert", alert())))
        assertEquals(listOf(CommunicationStatus.READ_ONLY), status(tool("draft_message", draft().put("to", ""))))
    }
}
