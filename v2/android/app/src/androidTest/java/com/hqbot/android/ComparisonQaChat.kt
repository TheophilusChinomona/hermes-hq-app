package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import com.hqbot.android.ComparisonQaData.DRAFT
import com.hqbot.android.ComparisonQaData.PRIVATE
import org.json.JSONObject
import org.junit.Assert.*

/** All edits, reviews and navigation use Home's controls. Model and vault access is read-only. */
internal class ComparisonQaChat(
    val ui: ComposeTestRule,
    val wire: LoopbackComparisons,
    private val current: () -> HqModel,
    private val disk: LocalStore,
    private val restart: () -> Unit,
) {
    private data class Owner(
        val account: String, val profile: String, val key: String, val runtime: String,
        val savedPins: List<String>, val visiblePins: List<String>, val pinnedChats: Set<String>,
    )
    private lateinit var owner: Owner
    private lateinit var expected: Draft
    val detail = hasAnyAncestor(isDialog())
    val review = hasAnyAncestor(hasTestTag("comparison.review"))

    fun until(condition: () -> Boolean) {
        ui.waitUntil(15_000) {
            wire.checkRequests()
            condition()
        }
    }

    fun <T> read(block: HqModel.() -> T): T = ui.runOnIdle { current().block() }

    private fun present(matcher: SemanticsMatcher, raw: Boolean = false) =
        ui.onAllNodes(matcher, useUnmergedTree = raw).fetchSemanticsNodes().isNotEmpty()

    fun node(matcher: SemanticsMatcher, raw: Boolean = false): SemanticsNodeInteraction {
        try {
            until { present(matcher, raw) }
        } catch (e: ComposeTimeoutException) {
            throw AssertionError("Missing comparison control in " + wire.scenario + ": " + matcher.description, e)
        }
        return ui.onNode(matcher, useUnmergedTree = raw).assertExists()
    }

    fun tag(id: String) = node(hasTestTag(id))
    fun absent(id: String) = ui.onAllNodesWithTag(id, useUnmergedTree = true).assertCountEquals(0)
    fun shown(text: String) = node(detail and hasText(text)).performScrollTo().assertIsDisplayed()
    fun click(matcher: SemanticsMatcher) = node(matcher and hasClickAction() and isEnabled())
        .performSemanticsAction(SemanticsActions.OnClick)

    // Use the card actually attached to the conversation, including on short reverse-layout lists.
    fun inline(id: String): SemanticsNodeInteraction {
        val target = hasTestTag(id) and hasAnyAncestor(hasTestTag("transcript"))
        if (!present(target)) tag("transcript").performScrollToNode(hasTestTag(id))
        return node(target).performScrollTo().assertIsDisplayed()
    }

    fun open(id: String) {
        inline(id).assertIsEnabled().performSemanticsAction(SemanticsActions.OnClick)
    }

    fun action(id: String) {
        node(detail and hasTestTag(id) and isEnabled()).performScrollTo().assertIsDisplayed()
            .performSemanticsAction(SemanticsActions.OnClick)
    }

    fun closeDetails() {
        click(hasTestTag("comparison.close"))
        until { !present(isDialog()) }
        checkChat()
    }

    fun type(text: String) {
        node(hasTestTag("composer") and isEnabled()).performTextReplacement(text)
        Espresso.closeSoftKeyboard()
        node(hasTestTag("composer") and hasText(text))
    }

    private fun snapshot(): Owner = read {
        val api = checkNotNull(this.api)
        val selected = checkNotNull(this.selected)
        val chat = checkNotNull(this.chat)
        assertTrue(online && nav.page == "conversation" && api.accountId.isNotBlank())
        assertEquals(account?.key, api.accountId)
        assertEquals(selected.profile, api.profile)
        assertEquals(selected.key, chat.thread.key)
        assertTrue(chat.runtime.isNotBlank())
        assertEquals(wire.scenario.sample, api.demo)
        if (!api.demo) {
            assertEquals(Engine.HERMES, engine)
            assertEquals("room", selected.sid)
            assertEquals(if (api.profile == "default") "rt" else "rt-ivy", chat.runtime)
            assertTrue(isPinned(threads.single { it.sid == "proofs" && it.profile == "default" }))
        }
        Owner(api.accountId, api.profile, selected.key, chat.runtime, savedPins.toList(), pins.toList(),
            threads.filter { isPinned(it) }.map { it.key }.toSet())
    }

    fun begin() {
        val note = if (wire.scenario == ComparisonQaCase.SEND) ComparisonQaData.QUESTION else DRAFT
        type(note)
        owner = snapshot()
        expected = read { draft() }
        assertEquals("default", owner.profile)
        assertEquals(note, expected.text)
        assertTrue(owner.savedPins.isNotEmpty())
        checkChat()
    }

    fun checkChat() {
        wire.checkRequests()
        Espresso.closeSoftKeyboard()
        val botName = when {
            wire.scenario.sample -> "Otto"
            owner.profile == "ivy" -> "Ivy"
            else -> "Maple"
        }
        node(hasTestTag("composer") and isEnabled() and hasText(expected.text) and
            hasContentDescription("Message $botName")).assertIsDisplayed()
        tag("tab-bots").assertIsSelected()
        tag("tab-sessions")
        tag("tab-jobs")
        assertEquals(owner, snapshot())
        read {
            assertEquals(expected, draft())
            assertTrue(sending.isEmpty() && unconfirmed.isEmpty() && answering.isEmpty())
            assertFalse(chat!!.rows.any { PRIVATE in it.text || "https://example.com/" in it.text })
        }
        noRawData()
    }

    fun noRawData(reviewingListing: Boolean = false) {
        for (word in listOf(PRIVATE, "https://example.com/", "approve_url", "ship_to", "pay_with")) {
            val match = hasText(word, substring = true) or hasContentDescription(word, substring = true)
            val prohibited = if (reviewingListing && word == "https://example.com/") {
                match and !hasTestTag("comparison.exactMessage")
            } else match
            ui.onAllNodes(prohibited, useUnmergedTree = true).assertCountEquals(0)
        }
    }

    fun history(rows: List<JSONObject>, vararg calls: String) {
        val before = wire.reads()
        wire.publish(rows)
        awaitRead("default", before)
        assertCalls(*calls)
    }

    fun assertCalls(vararg ids: String) {
        read {
            val rows = checkNotNull(chat).rows
            assertEquals(ids.toList(), rows.flatMap { it.comparisons }.map { it.callId })
            assertFalse(rows.any { it.comparisons.isNotEmpty() && (it.partial || it.failed) })
            assertFalse(rows.any { PRIVATE in it.text || "https://example.com/" in it.text })
        }
        noRawData()
    }

    private fun awaitRead(profile: String, before: Int) {
        until {
            wire.reads(profile) > before && read {
                selected?.profile == profile && api?.profile == profile && !chat?.runtime.isNullOrEmpty() &&
                    selected?.let { loading[it.key] != true } == true
            }
        }
        node(hasTestTag("composer") and isEnabled())
    }

    fun reopen(bot: String, profile: String) {
        val before = wire.reads(profile)
        click(hasTestTag("tab-bots"))
        until { read { nav.page == "bots" } }
        click(hasText(bot))
        awaitRead(profile, before)
    }

    fun checkSecondBot() {
        checkChat()
        val original = owner
        val first = expected
        reopen("Ivy", "ivy")
        assertTrue(read { draft().empty })
        ui.onNode(hasTestTag("composer") and hasText(first.text)).assertDoesNotExist()
        type("Ivy keeps a separate note.")
        owner = snapshot()
        assertEquals(original.account, owner.account)
        assertNotEquals(original.key, owner.key)
        assertEquals("ivy", owner.profile)
        expected = read { draft() }
        assertCalls("checkout-20")
        inline("orders.status").assertTextEquals("Pending review")
        reviewOrder("order", "Review approval steps", ComparisonQaWords.approval)
        accept(ComparisonQaWords.approval, twice = true)
        checkChat()
        val second = expected
        val ivy = owner
        read { assertEquals(first, drafts[original.key]) }
        awaitDraftOnDisk()
        reopen("Maple", "default")
        owner = original
        expected = first
        read { assertEquals(second, drafts[ivy.key]) }
        restartAndRead("checkout-20")
        reopen("Ivy", "ivy")
        owner = ivy
        expected = second
        checkChat()
        assertCalls("checkout-20")
        reopen("Maple", "default")
        owner = original
        expected = first
        checkChat()
    }

    private fun awaitDraftOnDisk() {
        val key = owner.account + "/draft/" + owner.key
        until { disk.read(key)?.let(Draft::parse) == expected }
    }

    fun restartAndRead(vararg calls: String) {
        checkChat()
        val before = wire.reads()
        awaitDraftOnDisk()
        restart()
        awaitRead("default", before)
        checkChat()
        assertCalls(*calls)
    }

    fun reviewOrder(action: String, heading: String, words: String) {
        open("orders.$action")
        inspect(heading, words)
    }

    fun inspect(heading: String, words: String, switch: Boolean = false) {
        node(review and hasText(heading))
        node(review and hasText(words)).performScrollTo().assertIsDisplayed()
        node(review and hasText("Only the draft changes. You decide whether to send it."))
        val label = if (switch) "Draft switch request" else "Add to draft"
        node(hasTestTag("comparison.addDraft") and hasText(label) and isEnabled()).assertIsDisplayed()
        assertEquals(expected, read { draft() })
        noRawData()
    }

    fun dismiss() {
        click(review and hasText("Cancel"))
        until { !present(hasTestTag("comparison.review")) }
        assertEquals(expected, read { draft() })
    }

    fun accept(words: String, twice: Boolean = false) {
        val prior = expected
        val button = node(hasTestTag("comparison.addDraft") and isEnabled()).assertIsDisplayed()
        if (twice) {
            // Two activations on the same rendered control, before the next composition.
            button.performSemanticsAction(SemanticsActions.OnClick) { activate ->
                activate()
                activate()
            }
        } else button.performClick()
        expected = prior.copy(text = prior.text + "\n\n" + words)
        until { !present(hasTestTag("comparison.review")) && read { draft() == expected } }
        assertEquals(owner, snapshot())
        assertTrue(read { sending.isEmpty() && unconfirmed.isEmpty() })
    }

    fun sendOnlyReviewedQuestion() {
        checkChat()
        val question = expected
        wire.expectQuestion(question)
        click(hasTestTag("send") and hasContentDescription("Send message"))
        until { read {
            sending.isEmpty() && draft().empty && chat?.rows?.singleOrNull { it.rowId == 80L }?.text == question.text
        } }
        wire.replyToQuestion()
        until { read { chat?.running == false && chat?.rows?.lastOrNull()?.text == ComparisonQaData.CHAT_REPLY } }
        // The outgoing bubble is Compose text. The assistant's Markdown is a native TextView.
        node(hasAnyAncestor(hasTestTag("transcript")) and hasText(question.text)).assertIsDisplayed()
        ui.assertVisibleReply(ComparisonQaData.CHAT_REPLY)
        type("A new unsent note after the question.")
        expected = read { draft() }
        restartAndRead("catalog-10")
        read {
            val rows = checkNotNull(chat).rows
            assertEquals(1, rows.count { it.role == "user" && it.text == question.text })
            assertEquals(ComparisonQaData.CHAT_REPLY, rows.last().text)
            assertFalse(rows.any { it.text == expected.text })
        }
        node(hasAnyAncestor(hasTestTag("transcript")) and hasText(question.text)).performScrollTo().assertIsDisplayed()
        inline("shopping.item.0").assertTextContains("Birch lamp")
    }
}
