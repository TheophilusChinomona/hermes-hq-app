package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PageCollaborationTest {
    private val address = "https://studio.example.test/gallery?entry=private#section"
    private val tab = BrowserTab(address = address, title = "Private title")
    private val scope = PageBinding("gateway", "ivy", "chat", "session", 4, tab.id, "load", address)
    private val content = obj("protected" to false, "url" to address, "text" to "Oak 🌳 timber",
        "controls" to JSONArray().put(obj("label" to "Materials", "role" to "link", "value" to "do not share")))
    private val reading = PageReading.read(tab, content)!!
    private var clock = 101_000L
    private val collab = PageCollaboration { clock }
    private val replies = mutableListOf<JSONObject?>()
    private fun message(action: String = "read", id: String = "q", params: JSONObject = obj()) =
        GatewayEvent(if (action == "read") "preview.read" else "preview.act", scope.runtime,
            params.put("action", action).put("session_id", scope.runtime), rpcId = id)
    private fun offer(frame: GatewayEvent, request: PageBinding = scope) = with(request) {
        collab.offer(account, profile, conversation, runtime, generation, frame) { replies.add(it) }
    }

    @Test fun publicAddressExcludesQueryAndTitleEchoesAndReadsUnicodeWindows() {
        val value = reading.answer(4, 1)
        assertEquals("🌳", value.text("text"))
        assertEquals(5, value.getInt("end"))
        assertEquals(12, value.getInt("total_chars"))
        assertEquals("https://studio.example.test/gallery", value.getString("url"))
        assertFalse(value.toString().contains("private", ignoreCase = true))
        assertEquals("", reading.answer(Int.MAX_VALUE, 1).getString("text"))
        assertFalse(reading.elements(4).toString().contains("do not share"))
    }

    @Test fun noAccessToOtherPagesChatsOrUnreviewedCommands() {
        assertFalse(offer(message()))
        collab.share(scope, reading)
        for (other in listOf(scope.copy(account = "other"), scope.copy(profile = "other"),
            scope.copy(conversation = "other"), scope.copy(runtime = "other"), scope.copy(generation = 9))) {
            assertFalse(offer(message(), other))
        }
        for (action in listOf("vault", "type", "navigate", "click", "pin", "script")) assertFalse(offer(message(action)))
        assertFalse(offer(message("elements", params = obj("selector" to "a"))))
        assertFalse(offer(message().copy(replayed = true)))
        assertTrue(replies.isEmpty())
        assertNull(collab.pending)
    }

    @Test fun exactReviewAnswersOnceAndReplayCannotReopen() {
        collab.share(scope, reading)
        assertTrue(offer(message()))
        val request = collab.pending!!
        assertTrue(offer(message()))
        assertTrue(replies.isEmpty())
        assertTrue(collab.finish(request, scope, reading, true))
        assertFalse(collab.finish(request, scope, reading, true))
        assertTrue(offer(message()))
        assertNull(collab.pending)
        val reply = JSONObject(replies.single()!!.getString("value"))
        assertEquals("Oak 🌳 timber", reply.getString("text"))
    }

    @Test fun reloadSwitchAndExpiryEachInvalidatePreviousReview() {
        collab.share(scope, reading)
        assertTrue(offer(message(id = "one")))
        assertFalse(collab.finish(collab.pending!!, scope.copy(document = "reload"), reading, true))
        assertTrue(offer(message(id = "two")))
        assertFalse(collab.finish(collab.pending!!, scope, reading.copy(text = "changed"), true))
        assertTrue(offer(message(id = "three")))
        val third = collab.pending!!
        clock = third.expires
        assertFalse(collab.finish(third, scope, reading, true))
        assertTrue(offer(message(id = "four")))
        collab.stop(scope)
        assertNull(collab.pending)
        assertEquals(4, replies.size)
        assertTrue(replies.all { it == null })
    }

    @Test fun highlightRequiresAnAlreadySharedLabelAndADistinctReview() {
        collab.share(scope, reading)
        val request = message("pin", "highlight", obj("ref" to reading.controls.single().ref))
        assertFalse(offer(request))
        assertTrue(offer(message("elements")))
        assertTrue(collab.finish(collab.pending!!, scope, reading, true))
        assertTrue(offer(request))
        assertEquals("Materials", collab.pending!!.control?.label)
        collab.withdraw("gateway", "ivy", "session", "highlight")
        assertNull(collab.pending)
        assertEquals(1, replies.size)
    }

    @Test fun protectedOrChangedPageAndFormValuesAreNotShareable() {
        assertNull(PageReading.read(tab, content.copyObject().put("url", "https://other.example.test")))
        assertNull(PageReading.read(tab, content.copyObject().put("protected", true)))
        val input = obj("label" to "Password", "role" to "input", "value" to "fiction")
        assertTrue(PageReading.read(tab, content.put("controls", JSONArray().put(input)))!!.controls.isEmpty())
    }
}
