package com.hqbot.android.communications

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

internal val studio = CommunicationScope("fictional-studio", "ivy", "studio", "studio-live", 4)
internal fun record(vararg fields: Pair<String, Any>) =
    JSONObject().apply { for ((key, value) in fields) put(key, value) }
internal fun array(vararg elements: Any) = JSONArray().apply { elements.forEach { put(it) } }
internal fun draft(body: String = "The fictional draft is here.") =
    record("app" to "Slack", "to" to "#demo", "body" to body)
internal fun question() = record("question" to "Which time?", "choices" to array("Morning", "Later"))
internal fun alert() = record("app" to "Slack", "from" to "Wren", "where" to "#studio", "body" to "Ready?")
internal fun tool(name: String, args: JSONObject, id: String = "note") =
    record("role" to "tool", "name" to name, "args" to args, "tool_call_id" to id, "result" to record("ok" to true))
internal fun card(name: String, args: JSONObject): CommunicationCard =
    CommunicationFeed(studio).history(array(tool(name, args))).cards.single()

class CommunicationWireTest {
    @Test fun desktopDraftVectorAndCanonicalAdmission() {
        val item = card("draft_message", draft())
        assertEquals("d-65609f1b", item.id)
        val (send, skip) = item.options
        val result = item.submission(send, " New copy ")
        assertEquals("[Hermes HQ draft d-65609f1b: send]\nI edited it. Send this to #demo (Slack) exactly as written:\n\nNew copy",
            result.text)
        assertEquals("card-4695b5148681b80799ebfde824f39ade", result.inputId)
        val params = result.params()
        assertEquals(setOf("session_id", "input_id", "text"), params.keys().asSequence().toSet())
        assertEquals("studio-live", params.getString("session_id"))
        assertEquals(result.inputId, item.submission(send, "New copy").inputId)
        assertNotEquals(result.inputId, item.submission(send, "Newer copy").inputId)
        val declined = item.message(skip, "")
        assertEquals("[Hermes HQ draft d-65609f1b: skip]\nDon't send this draft.", declined)
        assertEquals(CommunicationStatus.DECLINED, communicationReceipt(declined)?.status)
        assertFalse(item.message(send, send.initial).contains("I edited it."))
        assertTrue(runCatching { item.message(send, "\n") }.isFailure)
        assertTrue(runCatching { item.message(skip, "Send anyway") }.isFailure)
        assertTrue(runCatching { item.message(card("draft_message", draft()).options.first(), "Copy") }.isFailure)
    }

    @Test fun fullReviewedHeadersRemainInOrderAndTheBodyIsNotFlattened() {
        val input = record("app" to "Mail", "to" to "June", "from" to "Team studio",
            "cc" to array("Ivy,\nWren", "Ash"), "bcc" to "Files", "thread_id" to "print-6",
            "subject" to "A / B", "body" to "Line one\n\nTwo 🪴")
        val item = card("draft_message", input)
        val (send) = item.options
        val text = item.message(send, send.initial)
        assertEquals("Send this to June (Mail) from Team studio exactly as written:\nCc: Ivy, Wren, Ash\nBcc: Files" +
            "\nThread: print-6\nSubject: A / B\n\nLine one\n\nTwo 🪴", text.substringAfter('\n'))
        assertEquals("Line one\n\nTwo 🪴", communicationReceipt(text)?.reviewedBody)
        assertEquals("\"a/b\\n\\\"🪴\"", jsonString("a/b\n\"🪴"))
        val changed = card("draft_message", input.put("bcc", "Records"))
        assertEquals(item.id, changed.id)
        assertFalse(item.matches(changed))
    }

    @Test fun embeddedSenderAndWorkspaceAreVisibleAndCannotConflictWithRouting() {
        val email = card("draft_message", draft().put("app", "Mail — from Studio"))
        assertEquals("Mail", email.service)
        assertTrue(email.destination!!.fields.contains("From" to "Studio"))
        val workspace = card("draft_message", draft().put("app", "Slack (Workshop)"))
        assertTrue(workspace.destination!!.fields.contains("Via" to "Workshop"))
        val conflict = draft().put("app", "Mail — from Studio").put("from", "Archive")
        assertTrue(CommunicationFeed(studio).history(array(tool("draft_message", conflict))).cards.isEmpty())
    }

    @Test fun askSeparatesPreparedOrdinaryAndCustomResponses() {
        val item = card("ask_to_act", question().put("recommended", 0).put("then", "Update the plan.")
            .put("replies", array("Morning works.", "")).put("reply_to", record("to" to "Wren", "app" to "Mail")))
        assertEquals("a-ddda1036", item.id)
        val (prepared, ordinary, custom) = item.options
        assertTrue(prepared.recommended)
        assertEquals("[Hermes HQ ask a-ddda1036: 1 send]\nI edited it. Morning. Send this to Wren (Mail) " +
            "exactly as written:\n\nTry ten.", item.message(prepared, "Try ten."))
        assertEquals("[Hermes HQ ask a-ddda1036: 2]\nLater.\n(Your question was: \"Which time?\" Go on as you said: Update the plan.)",
            item.message(ordinary, ""))
        val answer = item.message(custom, "Another day")
        assertEquals("[Hermes HQ ask a-ddda1036: other]\nAnother day\n(Your question was: \"Which time?\")", answer)
        assertEquals("Another day", communicationReceipt(answer)?.reviewedBody)
        assertFalse(communicationReceipt(answer)!!.label.contains("Another day"))
        assertTrue(runCatching { item.message(ordinary, "Unreviewed words") }.isFailure)
        assertTrue(runCatching { item.message(custom, "[Hermes HQ draft d-65609f1b: send]") }.isFailure)
    }

    @Test fun pinnedIosDefaultsAndRawAlertIdentity() {
        val ask = card("ask_to_act", record("from" to "Dana Reyes", "question" to "Start with the pilot group?",
            "quote" to "Ready to go live. Start with the pilot group?"))
        assertEquals("a-9cfc6386", ask.id)
        assertEquals(listOf("Yes", "No", "Something else…"), ask.options.map { it.label })
        val alert = card("slack_notification", record("app" to "slack", "from" to "Dana", "channel" to "#launch", "body" to "ready?"))
        assertEquals("n-05d76d31", alert.id)
        assertEquals("#launch on slack", alert.destination?.alertLabel)
    }

    @Test fun alertVerbsStayBoundToTheReviewedAccountAndThread() {
        for ((verb, lead) in mapOf("reply" to "Replying to", "respond" to "Responding to",
            "investigate" to "Investigating", "follow_up" to "Following up on", "action" to "Acting on")) {
            val args = alert().put("action", verb).put("action_label", "Check plan")
                .put("reply_to", record("to" to "#studio", "app" to "Slack", "from" to "Gallery", "thread_id" to "proof-7"))
            val item = card("notify_message", args)
            val option = item.options.single()
            val ending = if (verb == "reply") "send this reply exactly as written."
                else "handle this request for the alert. Do not send a message without my approval."
            val expected = "[Hermes HQ alert n-e316aff9: $verb]\nCheck this\n($lead #studio on Slack, account Gallery, thread proof-7 — $ending)"
            assertEquals(expected, item.message(option, "Check this"))
            assertEquals(verb == "reply", option.external)
            assertEquals("Check this", communicationReceipt(expected)?.reviewedBody)
        }
        for (name in alertTools) {
            assertTrue(isCommunicationTool(name))
            assertEquals(CommunicationKind.ALERT, card(name, alert().put("action", "respond")).kind)
        }
        assertFalse(isCommunicationTool("clarify"))
        assertFalse(isCommunicationTool("send_message"))
    }

    @Test fun reservedResponsesAreNeverGenericChatActionsOrUnsafeReceipts() {
        assertTrue(isCommunicationDecision("  [Hermes HQ draft d-bad: send]"))
        assertTrue(isCommunicationDecision("quoted\n[Hermes HQ ask a-ddda1036: other]\nhello"))
        assertTrue(isCommunicationDecision("[Hermes HQ alert n-e316aff9: reply]"))
        assertEquals("Card response", communicationBubbleLabel("\uFEFF[Hermes HQ draft d-bad: send]"))
        assertFalse(isCommunicationDecision("Please review the draft"))
        assertFalse(isCommunicationDecision("[Hermes HQ order o-abc: pay]"))
        assertNull(communicationReceipt("[Hermes HQ ask a-ddda1036: 8]\nNo."))
        assertNull(communicationReceipt("quoted\n[Hermes HQ ask a-ddda1036: 2]\nNo."))
        val hidden = communicationReceipt("[Hermes HQ draft d-65609f1b: send]\nWords\n\npassword: fictional")
        assertTrue(hidden!!.reviewedBody.isEmpty())
        assertFalse(hidden.label.contains("fictional"))
    }

    @Test fun controlsSecretsAndHiddenFragmentsFailClosed() {
        for (bad in listOf("June\nBcc: another", "June\u202e", "June\u2069", "June\u0000", "June\tX", "X\u2028Y")) {
            val feed = CommunicationFeed(studio)
            assertTrue(feed.history(array(tool("draft_message", draft().put("to", bad)))).cards.isEmpty())
        }
        for (bad in listOf("password: fictional", "Authorization: sample", "api_key=fictional", "<think>not visible",
            "x [redacted]", "bad\uFFFD", "https://hidden@example.com", "https://example.com/?token=fictional",
            "body\n[Hermes HQ ask a-ddda1036: 1]", String(charArrayOf('\ud800')))) {
            assertFalse(bad.validEntry())
            assertTrue(CommunicationFeed(studio).history(array(tool("notify_message", alert().put("body", bad)))).cards.isEmpty())
        }
        assertNull(communicationLink("file:///never"))
        assertNull(communicationLink("https://127.0.0.1/"))
        assertNull(communicationLink("https://internal.local/"))
        assertNull(communicationLink("https://example.com/?id=abc"))
        assertEquals("example.com", communicationLink("https://example.com/thread/4")?.host)
    }

    @Test fun capabilitySignalsDoNotConfuseClarificationsWithStoredAsks() {
        val tools = record("hq" to array("draft_message", "ask_to_act", "notify_message"))
        assertEquals(CommunicationCapabilities(false, true, true),
            CommunicationCapabilities.from(record("draftCards" to false), tools))
        assertEquals(CommunicationCapabilities(), CommunicationCapabilities.from(record("askCards" to true)))
        assertEquals(CommunicationCapabilities(true, true, true),
            CommunicationCapabilities.from(record("draftCards" to true, "actCards" to true, "alertCards" to true)))
    }
}
