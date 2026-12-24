package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import org.junit.Assert.*

/** Drive Home and its actual dialogs. Keep a value snapshot, never a reference to the old
 * ViewModel across GatewayDeviceTest.restart(). All drafts are typed in the composer. */
internal class CheckinsQaUi(
    val ui: ComposeTestRule,
    val wire: CheckinsQaGateway,
    private val model: () -> HqModel,
    private val disk: LocalStore,
    private val restart: () -> Unit,
    private val find: (String, String) -> Unit,
) {
    private val expectedAccount = ui.runOnIdle { checkNotNull(model().api).accountId }
    private val draftByKey = mutableMapOf<String, Draft>()
    private val originalPins = ui.runOnIdle { model().savedPins.toList() }
    private var expectedPins = originalPins
    val panel = hasAnyAncestor(hasTestTag("checkins"))
    val dialog = hasAnyAncestor(isDialog())
    val deck = hasAnyAncestor(hasTestTag("suggestions.deck"))
    val original = "Hold  the blue margin.\nLeave this unsent."

    fun exercise(flow: CheckinsQaUi.() -> Unit) {
        chat()
        typeDraft(original)
        flow()
        chat()
        wire.verify()
    }

    fun until(description: String, condition: () -> Boolean) {
        try {
            ui.waitUntil(15_000) {
                wire.checkRequests()
                condition()
            }
        } catch (e: ComposeTimeoutException) {
            wire.verify()
            throw AssertionError("Check-ins on ${ui.runOnIdle { model().nav.page }}: $description", e)
        }
    }

    fun present(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    fun await(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        until(matcher.description) { present(matcher) }
        return ui.onNode(matcher).assertExists()
    }

    fun gone(matcher: SemanticsMatcher) {
        until("Remove ${matcher.description}") { !present(matcher) }
    }

    fun tap(matcher: SemanticsMatcher) {
        await(matcher and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick)
    }

    fun tab(name: String) = tap(hasTestTag("tab-$name"))

    fun listItem(list: SemanticsMatcher, target: SemanticsMatcher): SemanticsNodeInteraction {
        val item = hasAnyAncestor(list) and target
        until(target.description) {
            if (present(item)) true
            else if (!present(list)) false
            else try {
                ui.onNode(list).performScrollToNode(target)
                present(item)
            } catch (_: AssertionError) {
                false // The remote list may still contain only the loading row.
            }
        }
        return ui.onNode(item).assertExists()
    }

    fun chooseFrom(list: SemanticsMatcher, target: SemanticsMatcher) {
        listItem(list, target and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick)
    }

    fun more() {
        Espresso.closeSoftKeyboard()
        tab("more")
        if (ui.runOnIdle { model().nav.page != "more" }) tab("more")
        await(hasTestTag("more.directory"))
    }

    fun settings(route: String = "proactivity-beta") {
        more()
        tap(hasContentDescription("Settings"))
        chooseFrom(hasTestTag("settings.directory"), hasTestTag("settings.row.$route"))
    }

    fun search() {
        find("Proactivity", "nudges")
        Espresso.closeSoftKeyboard()
        await(panel and hasText("Maple"))
    }

    fun row(label: String) {
        val match = panel and hasText(label) and hasClickAction() and isEnabled()
        await(match).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
    }

    fun section(label: String) {
        val match = panel and hasText(label) and hasClickAction()
        tap(match)
        await(match and isSelected())
    }

    fun review(title: String, vararg details: String) {
        await(dialog and hasText(title))
        for (detail in details) await(dialog and hasText(detail, substring = true))
        wire.verify()
    }

    fun confirm(label: String) {
        tap(dialog and hasText(label))
        gone(isDialog())
        until("Complete the reviewed $label requests") { wire.settled() }
        wire.verify()
    }

    fun recordPin(destination: String) {
        expectedPins = expectedPins + destination
        await(hasTestTag("tab-$destination"))
        ui.runOnIdle { assertEquals(expectedPins, model().savedPins) }
    }

    fun <T> current(block: HqModel.() -> T): T = ui.runOnIdle { model().block() }

    fun typeDraft(text: String) {
        val field = hasTestTag("composer")
        await(field and isEnabled()).performTextReplacement(text)
        Espresso.closeSoftKeyboard()
        await(field and hasText(text))
        current {
            assertEquals(text, draft().text)
            draftByKey[checkNotNull(selected).key] = draft()
        }
    }

    fun expectQuestion(question: String) {
        val key = current { checkNotNull(selected).key }
        val before = draftByKey.getValue(key)
        draftByKey[key] = before.copy(text = before.text + "\n\n" + question)
    }

    fun chat(profile: String = "default") {
        val stored = wire.read(profile) { this.stored }
        val runtime = wire.read(profile) { this.runtime }
        until("Open the original $profile thread") {
            current {
                online && nav.page == "conversation" && selected?.profile == profile && selected?.sid == stored &&
                    chat?.runtime == runtime && api?.profile == profile && selected?.key?.let { loading[it] } != true
            }
        }
        val key = current { checkNotNull(selected).key }
        val expected = draftByKey[key]
        val composer = hasTestTag("composer") and isEnabled()
        if (expected == null) await(composer) else await(composer and hasText(expected.text))
        current {
            assertEquals(expectedAccount, api?.accountId)
            assertEquals(expectedPins, savedPins)
            assertTrue(threads.single { it.sid == "bookmark" && it.profile == "default" }.pinned)
            assertTrue(sending.isEmpty() && unconfirmed.isEmpty())
            if (expected == null) assertTrue(draft().empty) else assertEquals(expected, draft())
            for ((owner, value) in draftByKey) if (owner in drafts) assertEquals(value, drafts[owner])
            assertTrue(checkNotNull(chat).rows.any { it.role == "user" && it.text ==
                if (profile == "default") "Saved studio note" else "Saved garden note" })
        }
    }

    fun switchBot(profile: String) {
        tab("bots")
        val name = wire.read(profile) { this.name }
        tap(hasText(name))
        chat(profile)
    }

    fun reopen() {
        wire.verify()
        if (expectedPins != originalPins) until("Persist the new dashboard pin") {
            disk.read("$expectedAccount/prefs")?.namesOf("pins") == expectedPins
        }
        for ((key, value) in draftByKey) {
            until("Persist the unsent draft before restarting") {
                disk.read("$expectedAccount/draft/$key")?.let { Draft.parse(it) } == value
            }
        }
        wire.restarting()
        restart()
        chat()
    }

    fun assertReceiptCache() {
        val key = current { checkNotNull(selected).key }
        until("Cache the title-only user receipt") {
            val history = disk.read("$expectedAccount/history/$key") ?: return@until false
            val receipt = history.rows("messages").singleOrNull { it.optInt("row_id") == 8 } ?: return@until false
            assertEquals("user", receipt.text("role"))
            assertEquals(CheckinsQaTask.PROOF.title, receipt.text("content"))
            for (marker in listOf("[Hermes HQ proactive", "[Plan:", CheckinsQaTask.PROOF.plan, "action_prompt")) {
                assertFalse("Raw task data leaked to the chat cache", history.toString().contains(marker))
            }
            true
        }
    }

    fun deliver(vararg tasks: CheckinsQaTask, profile: String = "default") {
        val reads = wire.read(profile) { stateReads }
        wire.change(profile) {
            cards = tasks.toList()
            reload()
        }
        ready(profile, reads)
    }

    fun ready(profile: String = "default", after: Int = 0) {
        until("Read $profile card states and finish reconciliation") {
            wire.read(profile) { stateReads > after && announcements == 1 } &&
                current {
                    suggestionSession?.state?.value?.let {
                        it.connected && it.canChange && !it.busy && it.deck?.scope?.profile == profile
                    } == true
                }
        }
        await(hasTestTag("suggestions.refresh") and isEnabled())
        ui.onAllNodesWithTag("suggestions.deck").assertCountEquals(1)
        wire.verify()
    }

    fun card(action: String) = tap(hasTestTag("suggestions.$action"))

    fun selectedCard(task: CheckinsQaTask) {
        await(hasTestTag("suggestions.review") and hasContentDescription("Review ${task.title}") and isEnabled())
        await(deck and hasText(task.title))
        await(deck and hasText(task.pitch))
    }

    fun reviewCard(task: CheckinsQaTask, note: String) {
        selectedCard(task)
        card("review")
        review("Review task")
        // The optional draft question also contains the title.
        for (line in listOf(task.title, task.pitch, task.source, task.plan, note)) {
            await(dialog and hasText(line))
        }
    }

    fun syncCards(profile: String = "default") {
        val reads = wire.read(profile) { stateReads }
        card("refresh")
        ready(profile, reads)
    }
}
