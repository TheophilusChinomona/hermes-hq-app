package com.hqbot.android

import com.hqbot.android.weblinks.WebLinkBlock
import com.hqbot.android.weblinks.WebLinkDemoData
import com.hqbot.android.weblinks.WebLinkSource
import com.hqbot.android.weblinks.WebLinks
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Test

class SampleTurnTest {
    private fun runTurn(command: String) = runBlocking {
        val fixture = SampleWorkspace()
        val key = threadKey("default", "weekly")
        val source = fixture.chats.getValue(key)
        val done = CompletableDeferred<Unit>()
        val api = DemoGateway("default", fixture, this) { if (it.name == "message.complete") done.complete(Unit) }
        api.post(source, Draft("/" + command), emptyList(), source.model)
        withTimeout(5000) { done.await() }
        fixture.chats.getValue(key)
    }

    @Test fun composerForwardsTheSameExamplesThatTheDemoRenders() {
        for (name in listOf("/links", "/changes", "/edits", "/flights", "/report")) {
            assertTrue(name, sampleReplyCommand(requireNotNull(commandName(name))))
            if (name != "/edits") assertNotNull(ComposerCatalog.read(Engine.DEMO).find(name))
            assertNull(ComposerCatalog.read(Engine.HERMES).find(name))
        }
        assertFalse(sampleReplyCommand("/helpers"))
    }

    @Test fun rooftopGuideIsAnAddressCardInsideTheReply() {
        val chat = runTurn("links")
        assertFalse(chat.running)
        val message = chat.rows.last()
        assertEquals("assistant", message.role)
        assertEquals(WebLinkDemoData.message, message.text)
        val blocks = WebLinks.blocks(message.text, WebLinkSource.CompletedReply)
        val addresses = blocks.filterIsInstance<WebLinkBlock.Card>().map { it.link.url }
        assertEquals(listOf(WebLinkDemoData.guide, WebLinkDemoData.unavailable), addresses)
    }

    @Test fun confirmedFileEditsAppearAtTheSettledAnswer() {
        val chat = runTurn("changes")
        val patches = replyChanges(chat.rows, chat.running).getValue(chat.rows.last().key)
        assertEquals(2, collectChanges(patches).files.size)
    }

    @Test fun flightOptionsInSessionsHasAnActualComparison() {
        val chat = SampleWorkspace().chats.getValue(threadKey("herald", "flights"))
        val offer = chat.rows.last().comparisons.single()
        assertEquals("sample-flights", offer.callId)
    }
}
