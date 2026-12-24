package com.hqbot.android

import androidx.compose.ui.test.*
import com.hqbot.android.realtime.RealtimeIssue
import org.junit.Assert.*

/** Runs in VoiceQaRoute.SAMPLE. The harness also asserts zero network requests,
 * gateway submissions, prompt replies, credentials and configuration writes. */
internal fun VoiceQaWorkflows.realtimeDelegation() {
    demo()
    calls()
    tap("GPT-Live")
    val enabled = hasTestTag("realtime.delegation")
    click(enabled and isOff())
    await(enabled and isOn())
    tag("realtime.start")
    val phrase = "Can you ask the Bot to draft a garden sign?"
    val field = hasTestTag("realtime.request.words")
    fun request(steps: Int) {
        repeat(steps) { tag("realtime.next") }
        await(field and hasText(phrase))
        await(hasText("Microphone off"))
        unchanged()
    }
    request(2)
    ui.captureSample(activity, "live-review") { assertEquals(Engine.DEMO, read { engine }) }
    tag("realtime.decline")
    await(hasText("Request declined. Nothing was sent."))
    assertEquals(original.messages, read { chat?.rows?.map { it.role to it.text } })
    request(3)
    replace(field, "/approval")
    await(hasTestTag("realtime.send")).assertIsNotEnabled()
    val reviewed = "Label the basil and thyme."
    replace(field, reviewed)
    click(hasTestTag("realtime.send") and hasText("Send to sample chat"))
    val reply = hasText("This is a sample reply from Otto.", substring = true)
    await(hasText("Bot reply"))
    await(reply)
    await(hasText("Reviewed request"))
    await(hasText(reviewed))
    ui.captureSample(activity, "live-answer") { assertEquals(Engine.DEMO, read { engine }) }
    unchanged()
    val delivered = read { requireNotNull(chat).rows }
    assertEquals(original.messages.size + 2, delivered.size)
    assertEquals(original.messages, delivered.dropLast(2).map { it.role to it.text })
    assertEquals(listOf("user", "assistant"), delivered.takeLast(2).map { it.role })
    assertEquals(reviewed, delivered[delivered.lastIndex - 1].text)
    assertTrue(delivered[delivered.lastIndex - 1].protectedTurn)
    assertFalse(delivered.last().partial)
    assertTrue(read { unconfirmed.isEmpty() && sending.isEmpty() && realtimeTurn == null })
    tag("realtime.disconnect")
    await(hasText("Sample disconnected."))
    click(hasTestTag("realtime.reconnect") and hasText("Reconnect sample"))
    await(hasText("Previous words stay here. Nothing was resent."))
    await(reply)
    ui.onAllNodes(hasTestTag("realtime.request")).assertCountEquals(0)
    assertEquals(delivered, read { chat?.rows })
    tag("realtime.end")
    await(hasText("Sample ended"))
    ui.onAllNodesWithText("Review phrase").assertCountEquals(6)
    tag("realtime.done")
    icon("Close voice call")
    await(hasTestTag("composer") and hasText(original.draft.text))
    unchanged()
    read {
        assertEquals(original.owner, phones.owner())
        assertEquals(original.key, selected?.key)
        assertEquals(delivered, chat?.rows)
        assertEquals(original.savedPins, savedPins.toList())
        assertEquals(original.visiblePins, pins.toList())
        assertEquals(original.pinnedBots, prefs.namesOf("botPins"))
        assertEquals(original.pinnedChats, threads.filter { it.pinned }.map { it.key }.toSet())
    }
}

/** HqModel journals on its storage dispatcher. In this one Main callback the
 * call ends before the continuation can return and post to DemoGateway. */
internal fun VoiceQaWorkflows.realtimeCancellation() {
    demo()
    calls()
    read {
        val current = requireNotNull(chat)
        val host = requireNotNull(realtimeChat(requireNotNull(api), original.key))
        assertNull(host.issue())
        host.submit("A cancelled sample request.") { true }
        assertTrue(sending[original.key] == true)
        assertNotNull(realtimeTurn)
        host.detach()
        assertEquals(RealtimeIssue.Away, host.issue())
        assertNull(realtimeTurn)
        assertEquals(current, chat)
    }
    ui.waitUntil(15_000) { read { sending.isEmpty() && unconfirmed.isEmpty() } }
    read {
        val current = requireNotNull(chat)
        assertFalse(current.running)
        assertEquals(original.messages, current.rows.map { it.role to it.text })
        val stale = requireNotNull(realtimeChat(requireNotNull(api), original.key))
        assertNull(stale.issue())
        chats[original.key] = current.copy(generation = current.generation + 1)
        try {
            assertEquals(RealtimeIssue.Changed, stale.issue())
            assertTrue(runCatching { stale.submit("A stale sample request.") { true } }.isFailure)
            assertNull(realtimeTurn)
            assertTrue(sending.isEmpty() && unconfirmed.isEmpty())
        } finally {
            stale.detach()
            chats[original.key] = current
        }
    }
    icon("Close voice call")
    restored()
}
