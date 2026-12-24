package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import org.junit.Assert.*

internal fun QuickQaFlows.inlineAnswer() {
    val words = "Which paper should we order?"
    val answer = "Order the satin paper."
    val thread = threadKey("ivy", "room")
    val pages = JSONArray().put(obj("id" to "main", "name" to "Home"))
        .put(obj("id" to "press", "name" to "Press"))
    // Put the question well below the first viewport, even with a wide tablet grid.
    val cards = List(12) { index ->
        quickQaTile("guide$index", "open-chat", "Guide $index", "size" to "banner",
            "bot" to "default", "pageId" to "press")
    } + listOf(
        quickQaTile("ivy-ask", "inline-ask", "Paper question", "bot" to "ivy",
            "pageId" to "press", "size" to "banner", "gatewayId" to account),
        quickQaTile("other-ask", "inline-ask", "Another question", "bot" to "ivy", "pageId" to "press"))
    seed(*cards.toTypedArray(), extra = obj("pages" to pages, "currentPage" to "press"))
    fromComposer()
    val page = hasText("Press") and isSelected()
    await(page)
    reveal(tile("ivy-ask"))
    enter(hasTestTag("quick.ask.ivy-ask"), words)
    tap(inside("ivy-ask", hasTestTag("quick.ask.review")))
    await(hasText("Review action"))
    await(hasText("@ivy"))
    await(hasText(words))
    await(hasTestTag("quick.ask.send") and isEnabled()).performScrollTo()
    preserved()
    wire.verify()
    wire.expect(QuickQaWrite.SEND, words)
    tag("quick.ask.send")
    until { read { sending.isEmpty() && chats[thread]?.running == true } }
    // No scroll or search after review. The original card and page must still be in view.
    await(page)
    await(inside("ivy-ask", hasText("Waiting for ivy"))).assertIsDisplayed()
    await(inside("ivy-ask", hasText(words)))
    ui.onNodeWithText("This is an earlier reply.").assertDoesNotExist()
    read {
        val origin = favoriteQuestions.values.single()
        assertTrue(origin.direct)
        assertEquals("ivy-ask", origin.tile)
        assertEquals("ivy", origin.profile)
        assertEquals(thread, origin.thread)
        assertEquals("hq-" + origin.input, wire.submission)
        assertEquals(words, chats.getValue(thread).rows.last().text)
        assertTrue(unconfirmed.isEmpty())
    }
    preserved()
    wire.verify(QuickQaWrite.SEND)
    wire.reply(answer)
    await(inside("ivy-ask", hasText(answer))).assertIsDisplayed()
    await(page)
    val key = read {
        val reply = chats.getValue(thread).rows.last()
        assertEquals("assistant", reply.role)
        assertEquals(answer, reply.text)
        "$thread/${reply.key}"
    }
    tap(inside("ivy-ask", hasContentDescription("Save answer")))
    await(inside("ivy-ask", hasContentDescription("Remove saved answer")))
    assertEquals(answer, read { prefs.child("saved").getString(key) })
    assertFalse(board().toString().let { words in it || answer in it })
    reveal(tile("other-ask"))
    await(inside("other-ask", hasTestTag("quick.ask.other-ask")))
    ui.onNode(inside("other-ask", hasText(answer))).assertDoesNotExist()
    ui.onNode(inside("other-ask", hasText("Open chat"))).assertDoesNotExist()
    reveal(tile("ivy-ask"))
    wire.openingAnswer()
    tap(inside("ivy-ask", hasText("Open chat")))
    ivyChat()
    until { read { loading.isEmpty() && chat?.rows?.lastOrNull()?.text == answer } }
    read {
        val pair = chat!!.rows.takeLast(2)
        assertEquals(listOf(words, answer), pair.map { it.text })
        assertEquals(wire.submission, pair.first().inputId)
        assertTrue(draft().empty)
    }
    back()
    favorites()
    returnToMaple()
    relaunch()
    assertTrue(read { favoriteQuestions.isEmpty() })
    fromComposer()
    open("ivy-ask", "Paper question")
    await(hasText("Ask ivy"))
    ui.onNodeWithText(answer).assertDoesNotExist()
    formTap(hasText("Show a saved answer"))
    tap(hasText(answer))
    await(hasText("Saved answer"))
    await(hasText(answer))
    icon("Close Ask ivy")
    returnToMaple()
    wire.verify(QuickQaWrite.SEND)
}

internal fun QuickQaFlows.unconfirmedAsk() {
    val words = "When will the first proof arrive?"
    seed(quickQaTile("delivery", "quick-ask", "Delivery question", "bot" to "default"))
    search()
    open("delivery", "Delivery question")
    val input = hasTestTag("quick.ask.delivery")
    await(hasText("Ask default"))
    enter(input, words)
    formTap(hasTestTag("quick.ask.review"))
    await(hasText("@default"))
    await(hasTestTag("quick.ask.send") and isEnabled())
    icon("Close Review action")
    await(input and hasText(words))
    preserved()
    wire.verify()

    formTap(hasTestTag("quick.ask.review"))
    await(hasText(words))
    await(hasTestTag("quick.ask.send") and isEnabled()).performScrollTo()
    wire.expect(QuickQaWrite.LOST_SEND, words)
    tag("quick.ask.send")
    await(hasText("Couldn’t show the answer"))
    await(hasText("Delivery unconfirmed. Check the Bot Chat before sending again."))
    wire.verify(QuickQaWrite.LOST_SEND)
    fun checkPending() {
        preserved()
        read {
            val pending = unconfirmed.values.single()
            assertEquals(wire.submission, "hq-" + pending.id)
            assertEquals(selected!!.key, pending.thread.key)
            assertEquals(words, pending.draft.text)
            assertTrue(pending.draft.quote.isEmpty())
            assertNotEquals(draft().input, pending.id)
            assertTrue(sending.isEmpty())
        }
    }
    checkPending()
    assertFalse(board().toString().contains(words))
    icon("Close Ask default")
    returnToMaple()
    relaunch()
    checkPending()
    assertTrue(read { favoriteQuestions.isEmpty() })
    fromComposer()
    open("delivery", "Delivery question")
    await(input and hasSetTextAction())
    ui.onNodeWithText(words).assertDoesNotExist()
    enter(input, words)
    formTap(hasTestTag("quick.ask.review"))
    await(hasTestTag("quick.review.open") and isEnabled() and hasText("Open draft"))
    ui.onNodeWithTag("quick.ask.send").assertDoesNotExist()
    checkPending()
    icon("Close Review action")
    icon("Close Ask default")
    returnToMaple()
    wire.verify(QuickQaWrite.LOST_SEND)
}
