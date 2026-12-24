package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import org.junit.Assert.*

internal enum class InsightsQaPage(val route: String, val title: String, val search: String) {
    RUNS("spawn-tree", "Spawn Tree", "subagents"),
    HEALTH("command-center", "Status & Maintenance", "diagnostics"),
    TOTALS("usage", "Usage", "tokens activity"),
    LEARNING("star-map", "Star Map", "learning"),
    IMPORT("import-sessions", "Import Sessions", "foreign")
}

internal class InsightsQaFlows(
    val ui: ComposeTestRule,
    val wire: InsightsQaGateway,
    val model: () -> HqModel,
    private val findWorkspace: (String, String) -> Unit,
) {
    private val account = ui.runOnIdle { checkNotNull(model().api).accountId }
    private val pins = ui.runOnIdle { model().savedPins.toList() }
    private val mapleDraft = "Keep the studio itinerary here."
    private val draft = if (wire.owner == "ivy") "Keep this folded paper plan here." else mapleDraft
    private var added: InsightsQaPage? = null
    val dialog = hasAnyAncestor(isDialog())
    private val list = hasScrollToIndexAction() and SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)

    fun eventually(condition: () -> Boolean) {
        ui.waitUntil(15_000) {
            wire.checkRequests()
            condition()
        }
    }

    private fun present(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    fun await(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        try {
            eventually { present(matcher) }
        } catch (e: ComposeTimeoutException) {
            wire.settled()
            throw AssertionError("Missing " + matcher.description + " in " + wire.scenario, e)
        }
        return ui.onNode(matcher)
    }

    fun shown(text: String) = await(hasText(text)).assertIsDisplayed()
    fun absent(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).assertCountEquals(0)
    fun action(label: String) = hasText(label) and hasClickAction() and isEnabled() and !hasSetTextAction()
    fun click(matcher: SemanticsMatcher) {
        await(matcher and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick)
    }
    fun tap(label: String) = click(action(label))
    fun icon(label: String) = click(hasContentDescription(label))

    fun item(matcher: SemanticsMatcher, container: SemanticsMatcher = list): SemanticsNodeInteraction {
        val target = matcher and hasAnyAncestor(container)
        // A remote refresh can briefly replace the list or leave only its header mounted.
        eventually {
            if (present(target)) true
            else if (!present(container)) false
            else try {
                ui.onNode(container).performScrollToNode(matcher)
                present(target)
            } catch (_: AssertionError) {
                false
            }
        }
        return ui.onNode(target).performScrollTo().assertIsDisplayed()
    }
    fun row(text: String) = item(hasText(text))
    fun choose(label: String) {
        item(action(label)).performSemanticsAction(SemanticsActions.OnClick)
    }

    fun enter(text: String, field: SemanticsMatcher = hasSetTextAction()) {
        await(field and hasSetTextAction() and isEnabled()).performTextReplacement(text)
        Espresso.closeSoftKeyboard()
        ui.waitForIdle()
    }

    private fun tab(id: String) = click(hasTestTag("tab-" + id))
    private fun currentPins() = pins + listOfNotNull(added?.route)

    private fun checkChat(profile: String, sid: String, words: String) {
        ui.runOnIdle {
            val m = model()
            assertEquals(account, m.account?.key)
            assertEquals(account, m.api?.accountId)
            assertEquals(profile, m.api?.profile)
            assertEquals(profile, m.bot?.key)
            assertEquals(profile, m.selected?.profile)
            assertEquals(sid, m.selected?.sid)
            assertEquals(words, m.draft().text)
            assertEquals(currentPins(), m.savedPins)
            assertEquals(currentPins() + "more", m.pins)
            assertEquals(mapleDraft, m.drafts[threadKey("default", "room")]?.text)
            assertTrue(m.online && m.api?.demo == false)
        }
    }

    fun inWorkspace() = checkChat(wire.owner, wire.home, draft)

    fun importedChat(sid: String) {
        checkChat(wire.owner, sid, "")
        ui.runOnIdle {
            assertEquals("conversation", model().nav.page)
            assertEquals(draft, model().drafts[threadKey(wire.owner, wire.home)]?.text)
        }
    }

    private fun arrived(page: InsightsQaPage) {
        eventually { ui.runOnIdle { model().nav.page == page.route } }
        await(hasText(page.title) and !hasSetTextAction()).assertExists()
        inWorkspace()
    }

    fun more(page: InsightsQaPage) {
        tab("more")
        await(hasTestTag("more.directory"))
        if (page == InsightsQaPage.IMPORT) {
            icon("Settings")
            item(hasTestTag("settings.row.import-sessions"), hasTestTag("settings.directory")).performClick()
        } else {
            item(hasTestTag("more-row-" + page.route), hasTestTag("more.directory")).performClick()
        }
        arrived(page)
    }

    fun search(page: InsightsQaPage) {
        findWorkspace(page.title, page.search)
        Espresso.closeSoftKeyboard()
        arrived(page)
    }

    fun returnToChat() {
        tab("bots")
        await(hasTestTag("composer") and hasText(draft) and isEnabled()).assertIsDisplayed()
        await(hasText(wire.note) and hasAnyAncestor(hasTestTag("transcript"))).assertExists()
        inWorkspace()
        wire.settled()
    }

    fun pin(page: InsightsQaPage) {
        check(added == null && page.route !in pins && pins.size < 4)
        icon("Pin " + page.title)
        added = page
        await(hasTestTag("tab-" + page.route))
        returnToChat()
    }

    fun openPin() {
        val page = checkNotNull(added)
        tab(page.route)
        arrived(page)
        await(hasTestTag("tab-" + page.route) and isSelected()).assertIsDisplayed()
    }

    fun exercise() {
        val composer = hasTestTag("composer")
        enter(mapleDraft, composer)
        if (wire.owner == "ivy") {
            tab("bots")
            tap("Ivy")
            await(hasText(wire.note) and hasAnyAncestor(hasTestTag("transcript")))
            enter(draft, composer)
        }
        inWorkspace()
        when (wire.scenario) {
            InsightsQaCase.RUNS, InsightsQaCase.RUN_RETRY -> spawnTree()
            InsightsQaCase.LIVE -> liveHelpers()
            InsightsQaCase.RESTART, InsightsQaCase.RESTART_RECOVERY, InsightsQaCase.UPDATE -> statusAndMaintenance()
            InsightsQaCase.USAGE, InsightsQaCase.PARTIAL -> usage()
            InsightsQaCase.STARS, InsightsQaCase.STAR_RETRY -> starMap()
            InsightsQaCase.CLAUDE, InsightsQaCase.CODEX, InsightsQaCase.IMPORT_RECOVERY -> sessions()
        }
        returnToChat()
        added?.let { page ->
            ui.onNodeWithTag("tab-" + page.route).performSemanticsAction(SemanticsActions.OnLongClick)
            tap("Unpin from tab bar")
            added = null
            eventually { !present(hasTestTag("tab-" + page.route)) }
            inWorkspace()
        }
        if (wire.owner == "ivy") {
            tab("bots")
            tap("Maple")
            await(composer and hasText(mapleDraft) and isEnabled()).assertIsDisplayed()
            await(hasText("Saved studio note") and hasAnyAncestor(hasTestTag("transcript")))
            checkChat("default", "room", mapleDraft)
            ui.runOnIdle { assertEquals(draft, model().drafts[threadKey("ivy", wire.home)]?.text) }
        }
        wire.settled()
    }
}
