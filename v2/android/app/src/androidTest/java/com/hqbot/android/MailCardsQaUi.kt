package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import com.hqbot.android.MailCardsQaData.DRAFT
import com.hqbot.android.MailCardsQaData.GENERATION
import com.hqbot.android.MailCardsQaData.RUNTIME
import com.hqbot.android.MailCardsQaResult.*
import org.junit.Assert.*

/** All edits, navigation and confirmations go through Home. Resolve the current model after every restart. */
internal class MailCardsQaUi(
    private val ui: ComposeTestRule, val wire: MailCardsQaGateway, private val disk: LocalStore,
    private val current: () -> HqModel, private val restart: () -> Unit, val findWorkspace: (String, String) -> Unit,
) {
    private val owner = read { checkNotNull(account).key }
    private val originalPins = read { savedPins.toList() }
    private val visiblePins = read { pins.toList() }
    private val originalStack = read { nav.stack.toList() }
    private val composer = hasTestTag("composer") and isEnabled()
    private val dialog = hasAnyAncestor(isDialog())
    private val reviewTag = hasTestTag("communications.review")
    private val transcript = hasTestTag("transcript")
    private lateinit var heldDraft: Draft

    fun exercise(flow: MailCardsQaUi.() -> Unit) {
        home()
        replace(composer, DRAFT)
        heldDraft = read { draft() }
        assertEquals(DRAFT, heldDraft.text)
        until("the unrelated composer draft on disk") { savedComposer() == heldDraft }
        flow()
        home()
        assertEquals(heldDraft, savedComposer())
        absent(reviewTag)
        read {
            assertEquals(originalStack, nav.stack)
            assertEquals("bots", nav.tab)
            assertEquals(originalPins, savedPins)
            assertEquals(visiblePins, pins)
            assertTrue(isPinned(threads.single { it.profile == "default" && it.sid == "side" }))
            assertTrue(unconfirmed.isEmpty() && sending.isEmpty() && transfers.isEmpty())
            assertTrue(chat!!.queue.isEmpty() && chat!!.questions.isEmpty() && !chat!!.running)
            assertEquals("Saved studio note", chat!!.rows.first().text)
            assertTrue(chat!!.rows.none { "[Hermes HQ " in it.text || it.role == "tool" })
        }
        until("authenticated card support") { wire.supportReads > 0 }
        wire.verify()
    }

    private fun savedComposer() = disk.read("$owner/draft/" + threadKey("default", "room"))?.let(Draft::parse)

    fun <T> read(block: HqModel.() -> T): T = ui.runOnIdle { current().block() }

    private fun until(description: String, condition: () -> Boolean) {
        try {
            ui.waitUntil(15_000) { wire.checkRequests(); condition() }
        } catch (e: ComposeTimeoutException) {
            wire.checkRequests()
            val where = read { listOf(nav.tab, nav.page, selected?.profile, selected?.sid, chat?.running, chat?.sequence) }
            throw AssertionError("Waiting for $description at $where, checks=${wire.checks}, attempts=${wire.attempts.size}", e)
        }
    }

    fun state(description: String, ready: HqModel.() -> Boolean) = until(description) { read(ready) }

    private fun present(match: SemanticsMatcher) = ui.onAllNodes(match).fetchSemanticsNodes().isNotEmpty()

    fun seen(match: SemanticsMatcher): SemanticsNodeInteraction {
        until(match.description) { present(match) }
        return ui.onNode(match)
    }

    fun absent(match: SemanticsMatcher) = ui.onAllNodes(match).assertCountEquals(0)

    fun tap(match: SemanticsMatcher) {
        seen(match and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick)
    }

    fun replace(match: SemanticsMatcher, words: String) {
        seen(match and hasSetTextAction() and isEnabled()).performTextReplacement(words)
        Espresso.closeSoftKeyboard()
        ui.waitForIdle()
    }

    fun home(after: String? = null) {
        state("Maple’s authenticated room") {
            online && focused && nav.page == "conversation" && selected?.key == threadKey("default", "room") &&
                chat?.thread?.key == selected?.key && chat?.runtime == RUNTIME && chat?.generation == GENERATION &&
                chat?.subscription == wire.subscription && chat?.subscription != after &&
                loading[threadKey("default", "room")] != true && !changing
        }
        read {
            assertEquals(Engine.HERMES, engine)
            assertEquals(owner, account?.key)
            assertEquals(owner, api?.accountId)
            assertEquals("default", api?.profile)
            assertEquals("Maple", bot?.name)
            assertTrue((api as HermesGateway).authority)
            if (::heldDraft.isInitialized) assertEquals(heldDraft, draft())
        }
        val field = seen(composer and hasContentDescription("Message Maple"))
        if (::heldDraft.isInitialized) field.assertTextContains(DRAFT)
    }

    fun reopen(cold: Boolean = false) {
        Espresso.closeSoftKeyboard()
        wire.settled()
        val before = wire.subscription
        if (cold) restart() else {
            tap(hasTestTag("tab-bots"))
            state("Bots directory") { nav.page == "bots" }
            tap(hasText("Maple"))
        }
        home(before)
    }

    fun loaded(vararg rows: MailCardsQaRow) {
        val keys = rows.map { it.key }
        state("ordered card sources " + rows.map { it.kind }) {
            chat?.sequence == wire.sequence && chat?.decisions?.transcript?.cards?.map { it.key } == keys
        }
    }

    /** Materialize the owning lazy item before positive AND negative checks. Sibling calls share
     * one item, so a plain text or button match anywhere in the transcript is insufficient. */
    fun within(row: MailCardsQaRow): SemanticsMatcher {
        val card = hasTestTag(row.tag) and hasAnyAncestor(transcript)
        if (!present(card)) {
            state("owning reply for " + row.source) {
                chat?.decisions?.transcript?.cards?.any { it.key == row.key } == true
            }
            val position = read {
                val snapshot = checkNotNull(chat)
                val reply = snapshot.decisions!!.transcript.cards.single { it.key == row.key }.replyId
                snapshot.rows.asReversed().indexOfFirst { it.key == reply }.also { check(it >= 0) }
            }
            // Conversation has a phone-results slot at the foot of the reverse list. The newest
            // item is at the foot even while the live progress indicator is being removed.
            seen(transcript).performScrollToIndex(if (position == 0) 0 else position + 1)
        }
        seen(card).assertExists()
        return hasAnyAncestor(hasTestTag(row.tag))
    }

    fun text(row: MailCardsQaRow, value: String) {
        seen(within(row) and hasText(value) and !hasSetTextAction()).performScrollTo().assertIsDisplayed()
    }

    fun status(row: MailCardsQaRow, value: String) {
        seen(within(row) and hasTestTag("communications.status") and hasText(value)).assertExists()
    }

    fun inert(row: MailCardsQaRow) {
        // Choice buttons carry selected semantics even when unselected. Disclosures remain usable.
        absent(within(row) and (SemanticsMatcher.keyIsDefined(SemanticsProperties.Selected) or
            hasSetTextAction() or hasTestTag("communications.openReview") or hasText("Dismiss") or
            hasText("Discard older draft")))
    }

    fun click(row: MailCardsQaRow, match: SemanticsMatcher) {
        seen(within(row) and match and hasClickAction() and isEnabled()).performScrollTo()
            .performSemanticsAction(SemanticsActions.OnClick)
    }

    fun click(row: MailCardsQaRow, label: String) = click(row, hasText(label))

    fun option(row: MailCardsQaRow, verb: String) = within(row) and hasTestTag("communications.choice.$verb")

    fun choose(row: MailCardsQaRow, verb: String) {
        click(row, hasTestTag("communications.choice.$verb"))
        if (verb != "skip") {
            seen(option(row, verb) and isSelected())
            Espresso.closeSoftKeyboard()
        }
    }

    fun entry(row: MailCardsQaRow) = within(row) and hasTestTag("communications.entry") and hasSetTextAction()

    fun storedEdit(words: String?) {
        until("the encrypted card edit record") {
            val record = disk.read("$owner/card-edits")
            if (words == null) record == null else {
                record?.rows("edits")?.singleOrNull()?.opt("words") == words &&
                    !record.toString().contains("example.com")
            }
        }
    }

    fun edit(row: MailCardsQaRow, words: String) {
        replace(entry(row), words)
        seen(entry(row) and hasText(words)).assertIsEnabled()
    }

    fun review(row: MailCardsQaRow, label: String = "Review") {
        click(row, hasTestTag("communications.openReview") and hasText(label))
        seen(reviewTag)
        wire.settled()
    }

    fun reviewing(vararg lines: String) {
        seen(reviewTag).assertExists()
        for (line in lines) seen(dialog and hasText(line)).assertExists()
        wire.settled()
    }

    fun back() {
        tap(dialog and hasText("Back"))
        reviewClosed()
    }

    fun reviewClosed() {
        until("review closed") { !present(reviewTag) }
        wire.settled()
    }

    fun confirm(row: MailCardsQaRow, label: String, answer: MailCardsQaAnswer?,
                result: MailCardsQaResult = COMPLETED, twice: Boolean = false) {
        val before = wire.subscription
        val checks = wire.checks
        val attempts = wire.attempts.size
        val button = dialog and hasTestTag("communications.confirm") and hasText(label) and isEnabled()
        seen(button).performSemanticsAction(SemanticsActions.OnClick) { activate ->
            // Open the one-use expectation only inside the actual dialog action. Two activations
            // before recomposition exercise the consumed review, even on a fast emulator.
            wire.expect(answer, result)
            assertTrue(activate())
            if (twice) activate()
        }
        until("fresh history and exact admission") {
            wire.checks == checks + 1 && wire.attempts.size == attempts + (if (answer == null) 0 else 1)
        }
        reviewClosed()
        if (answer != null && result != REJECTED) home(before)
        val address = digest("$owner\ndefault\nroom\nfalse\n" + row.key)
        val path = "$owner/decisions/$address"
        if (answer == null || result == REJECTED) {
            until("no reservation after an unissued or refused decision") { disk.read(path) == null }
        } else {
            val record = checkNotNull(disk.read(path))
            assertTrue(sameJson(record, obj("attempt" to digest(answer.inputId))))
        }
    }

    fun attempts(vararg expected: MailCardsQaAnswer) {
        wire.settled()
        assertEquals(expected.toList(), wire.attempts.toList())
    }

    fun receipt(row: MailCardsQaRow, label: String, words: String? = null) {
        status(row, label)
        inert(row)
        click(row, "Show details")
        if (words != null) text(row, words)
        inert(row)
        click(row, "Show less")
    }
}
