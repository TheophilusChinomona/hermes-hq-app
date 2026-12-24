package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import org.junit.Assert.*

/** All navigation, reviews, edits and recovery go through Home. The model is observed only. */
internal class MarketQaUi(
    val ui: ComposeTestRule,
    val wire: MarketQaGateway,
    val model: () -> HqModel,
    private val findWorkspace: (String, String) -> Unit
) {
    private val account = ui.runOnIdle { checkNotNull(model().api).accountId }
    private val pins = ui.runOnIdle { model().savedPins.toList() }
    private val draft = "Keep the sample print notes here."
    private lateinit var initialDraft: Draft
    private var addedPin: String? = null
    private var service: String? = null
    private val dialog = hasAnyAncestor(isDialog())
    private val popup = hasAnyAncestor(isPopup()) and hasClickAction()
    private val list get() = scoped(hasScrollToIndexAction())

    private fun scoped(matcher: SemanticsMatcher): SemanticsMatcher {
        val route = service ?: return matcher
        return hasAnyAncestor(hasTestTag("service-$route")) and matcher
    }

    fun exercise(workflow: MarketQaUi.() -> Unit) {
        ui.runOnIdle {
            assertFalse(checkNotNull(model().api).demo)
            assertEquals(setOf("default", "ivy"), model().bots.map { it.key }.toSet())
        }
        ui.onNodeWithTag("composer").performTextReplacement(draft)
        Espresso.closeSoftKeyboard()
        initialDraft = ui.runOnIdle { model().draft() }
        assertEquals(draft, initialDraft.text)
        originalChat()
        workflow()
        returnToChat()
        addedPin?.let { route ->
            find(hasTestTag("tab-$route")).performSemanticsAction(SemanticsActions.OnLongClick)
            click(hasText("Unpin from tab bar") and hasClickAction())
            addedPin = null
            until { !present(hasTestTag("tab-$route")) }
        }
        originalChat()
        wire.verify()
    }

    fun until(condition: () -> Boolean) {
        ui.waitUntil(15_000) {
            wire.checkRequests()
            condition()
        }
    }

    private fun present(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    fun find(matcher: SemanticsMatcher, scroll: Boolean = false): SemanticsNodeInteraction {
        val target = if (scroll) scoped(matcher) else matcher
        try {
            until {
                if (present(target)) true
                else if (!scroll || !present(list)) false
                else try {
                    ui.onNode(list).performScrollToNode(matcher)
                    present(target)
                } catch (_: AssertionError) {
                    false // The gateway may still be replacing a loading item.
                }
            }
        } catch (_: ComposeTimeoutException) {
            wire.settled()
            throw AssertionError("Missing ${wire.scenario} control ${matcher.description}")
        }
        val node = ui.onNode(target)
        val scrollable = SemanticsMatcher.keyIsDefined(SemanticsActions.ScrollBy)
        if (present(target and hasAnyAncestor(scrollable))) node.performScrollTo()
        return node.assertIsDisplayed()
    }

    fun item(matcher: SemanticsMatcher) = find(matcher, scroll = true)

    fun row(vararg labels: String) = item(labels.map { hasText(it) }.reduce { a, b -> a and b })

    /** Exhaust the real lazy list. A row just outside the viewport has not disappeared. */
    fun absent(label: String) {
        val matcher = hasText(label)
        val container = ui.onNode(list).assertExists()
        try {
            container.performScrollToNode(matcher)
            fail("Unexpected row $label")
        } catch (error: AssertionError) {
            if ("No node found that matches" !in error.message.orEmpty()) throw error
        }
        ui.onNode(scoped(matcher)).assertDoesNotExist()
        wire.checkRequests()
    }

    fun activate(node: SemanticsNodeInteraction, vararg expected: String) {
        if (expected.isNotEmpty()) wire.expect(*expected)
        node.assertIsEnabled().performSemanticsAction(SemanticsActions.OnClick)
    }

    fun click(matcher: SemanticsMatcher, vararg expected: String) =
        activate(find(matcher and hasClickAction() and isEnabled()), *expected)

    fun tap(label: String, vararg expected: String) =
        activate(item(hasText(label) and hasClickAction() and !hasSetTextAction() and isEnabled()), *expected)

    fun icon(label: String, vararg expected: String) = click(hasContentDescription(label), *expected)

    fun back() = icon("Back to previous list")

    fun type(label: String, text: String) {
        item(hasText(label) and hasSetTextAction()).performTextReplacement(text)
        Espresso.closeSoftKeyboard()
    }

    fun switch(label: String, on: Boolean) =
        item(hasContentDescription(label) and (if (on) isOn() else isOff()) and isEnabled())

    fun review(title: String, detail: String? = null) {
        find(dialog and hasText(title))
        if (detail != null) find(dialog and hasText(detail))
        wire.settled()
    }

    fun confirm(label: String, vararg expected: String) {
        click(dialog and hasText(label), *expected)
        until { !present(isDialog()) }
    }

    fun notice(message: String) {
        find(scoped(hasText(message)))
        wire.settled()
        icon("Dismiss message")
    }

    fun refresh(event: String) {
        val before = wire.count(event)
        icon("Refresh page")
        until { wire.count(event) > before }
    }

    fun selectBot(profile: String) {
        click(hasContentDescription("Choose Bot") and hasText("@${wire.bot}"))
        val option = find(popup and hasText("@$profile"))
        wire.choose(profile)
        activate(option)
        find(hasContentDescription("Choose Bot") and hasText("@$profile"))
    }

    fun menuOption(label: String) = click(popup and hasText(label))

    private fun route(id: String) {
        service = id.takeIf { it in setOf("messaging", "capabilities", "marketplace") }
        until { ui.runOnIdle { model().nav.page == id } }
        if (service != null) find(hasTestTag("service-$id"))
    }

    fun tab(id: String) {
        Espresso.closeSoftKeyboard()
        click(hasTestTag("tab-$id"))
        find(hasTestTag("tab-$id")).assertIsSelected()
    }

    fun more() {
        service = null
        tab("more")
        if (ui.runOnIdle { model().nav.page != "more" }) tab("more")
        find(hasTestTag("more.directory"))
        val field = hasTestTag("search-Search pages and settings")
        if (present(field)) {
            ui.onNode(field).performTextClearance()
            Espresso.closeSoftKeyboard()
        }
    }

    fun directoryRow(id: String): SemanticsNodeInteraction {
        val target = hasTestTag("more-row-$id")
        ui.onNodeWithTag("more.directory").performScrollToNode(target)
        return find(target)
    }

    fun openWork(id: String) {
        more()
        activate(directoryRow(id))
        route(id)
    }

    fun openSetting(id: String, label: String) {
        more()
        icon("Settings")
        val settings = hasTestTag("settings.directory")
        find(settings).performScrollToNode(hasText(label))
        click(hasAnyAncestor(settings) and hasText(label))
        route(id)
    }

    fun search(id: String, label: String, query: String) {
        findWorkspace(label, query)
        Espresso.closeSoftKeyboard()
        route(id)
    }

    fun pin(id: String, title: String) {
        check(addedPin == null && id !in pins)
        ui.runOnIdle { assertEquals(id, model().nav.page) }
        icon("Pin $title")
        find(hasTestTag("tab-$id") and hasContentDescription(title))
        addedPin = id
        assertOriginalState()
    }

    fun openPin() {
        val id = checkNotNull(addedPin)
        tab(id)
        route(id)
    }

    fun returnToChat() {
        service = null
        if (ui.runOnIdle { model().nav.tab != "bots" }) tab("bots")
        originalChat()
    }

    fun assertOriginalState() {
        ui.runOnIdle {
            val current = model()
            assertEquals(account, current.api?.accountId)
            assertEquals("default", current.api?.profile)
            assertEquals("default", current.selected?.profile)
            assertEquals("room", current.selected?.sid)
            assertEquals(initialDraft, current.draft())
            assertEquals(pins + listOfNotNull(addedPin), current.savedPins.toList())
            assertTrue(current.sending.isEmpty())
        }
    }

    private fun originalChat() {
        find(hasTestTag("composer") and hasText(draft))
        find(hasText("Saved studio note") and hasAnyAncestor(hasTestTag("transcript")))
        assertOriginalState()
    }
}
