package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import org.json.JSONArray
import org.junit.Assert.*
import java.util.UUID

/** All actions enter through Home. The model is read only to check scope, drafts and persisted navigation. */
internal class DashboardDeviceFlows(
    val ui: ComposeTestRule, val activity: androidx.activity.ComponentActivity,
    val wire: LoopbackDashboardTiles, val model: () -> HqModel,
    private val restart: () -> Unit, private val findWorkspace: (String, String) -> Unit
) {
    private val account = ui.runOnIdle { checkNotNull(model().api).accountId }
    private val original = ui.runOnIdle { checkNotNull(model().selected) }
    private val pins = ui.runOnIdle { model().savedPins.toList() }
    private val directoryRow = hasTestTag("more-row-pinned")
    val boardList = hasScrollToIndexAction() and hasAnyAncestor(hasTestTag("tiles.board"))
    val dialog = hasAnyAncestor(isDialog())
    val popup = hasAnyAncestor(isPopup())
    val draft = if (wire.scenario == DashboardQaCase.SEND) "" else "Keep the unsent paper order."
    var expectedDraft = draft

    fun exercise(picker: DashboardPngPicker?) {
        if (draft.isNotEmpty()) ui.onNodeWithTag("composer").performTextReplacement(draft)
        Espresso.closeSoftKeyboard()
        chat()
        when (wire.scenario) {
            DashboardQaCase.ORGANIZE -> organize()
            DashboardQaCase.MAKE -> generateAndRevise()
            DashboardQaCase.RECOVER -> recover()
            DashboardQaCase.COMMENT, DashboardQaCase.QUESTION, DashboardQaCase.STALE_PAGE -> pageComment()
            DashboardQaCase.LIVE -> reviewControl()
            DashboardQaCase.SEND -> sendControl()
            DashboardQaCase.OWNER -> ownerRemoved()
            DashboardQaCase.SCHEDULE -> schedule()
            DashboardQaCase.RESTORE -> restore(requireNotNull(picker))
            DashboardQaCase.PAGES -> pagesAndIdeas()
        }
        if (ui.runOnIdle { model().nav.page != "conversation" }) tapTag("tab-bots")
        chat()
        ui.runOnIdle {
            assertEquals(pins, model().savedPins.toList())
            assertTrue(model().sending.isEmpty())
        }
        wire.finish()
    }

    fun scope() = ui.runOnIdle {
        val m = model()
        assertEquals(account, m.api?.accountId)
        assertEquals(false, m.api?.demo)
        assertEquals("default", m.api?.profile)
        assertEquals(original.key, m.selected?.key)
        assertEquals("room", m.selected?.sid)
        assertEquals("default", m.selected?.profile)
        assertEquals(expectedDraft, m.draft().text)
        assertTrue(m.sending.isEmpty())
    }

    fun chat() {
        val editor = hasTestTag("composer") and isEnabled()
        await(if (expectedDraft.isEmpty()) editor else editor and hasText(expectedDraft))
        if (wire.expectedChat == null) await(hasText("Saved studio note"))
        scope()
    }

    private fun present(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    fun await(matcher: SemanticsMatcher, list: SemanticsMatcher? = null): SemanticsNodeInteraction {
        try {
            ui.waitUntil(15_000) {
                wire.gate.checkRequests()
                if (present(matcher)) true
                else if (list == null || !present(list)) false
                else try {
                    ui.onNode(list).performScrollToNode(matcher)
                    present(matcher)
                } catch (_: AssertionError) {
                    false // A loading row may be the only composed item until the signed-in read returns.
                }
            }
        } catch (timeout: ComposeTimeoutException) {
            wire.gate.verify()
            throw AssertionError("Missing dashboard control ${matcher.description}", timeout)
        }
        return ui.onNode(matcher)
    }

    fun gone(matcher: SemanticsMatcher) {
        ui.waitUntil(15_000) { wire.gate.checkRequests(); !present(matcher) }
    }

    fun tap(matcher: SemanticsMatcher, list: SemanticsMatcher? = null) {
        await(matcher and isEnabled() and hasClickAction(), list).performSemanticsAction(SemanticsActions.OnClick)
    }

    fun tapTag(tag: String, list: SemanticsMatcher? = null) = tap(hasTestTag(tag), list)
    fun icon(label: String) = tap(hasContentDescription(label))
    fun text(label: String) = tap(hasText(label))
    fun menu(label: String) = tap(popup and hasText(label))
    fun input(matcher: SemanticsMatcher, value: String) {
        await(matcher and hasSetTextAction()).performTextReplacement(value)
        Espresso.closeSoftKeyboard()
    }

    fun directory() {
        tapTag("tab-more")
        if (ui.runOnIdle { model().nav.page != "more" }) tapTag("tab-more")
        await(hasTestTag("more.directory")).performScrollToNode(directoryRow)
    }

    fun more() {
        directory()
        tap(directoryRow)
        board()
    }

    fun board() {
        await(hasTestTag("tiles.board"))
        await(hasTestTag("tile.new") and isEnabled())
        scope()
    }

    fun search() {
        findWorkspace("Tiles", "dashboards")
        Espresso.closeSoftKeyboard()
        board()
    }

    fun relaunch() {
        tapTag("tab-bots")
        chat()
        restart()
        chat()
    }

    fun pageMenu(label: String) {
        icon("Page options")
        menu(label)
    }

    fun actions(name: String, label: String) {
        tap(hasContentDescription("Actions for $name"), boardList)
        menu(label)
    }

    fun card(name: String) = hasContentDescription(name) and hasClickAction()
    fun page(id: String) = hasTestTag("dashboard.page.$id")

    fun notice(message: String) {
        await(hasText(message))
        wire.gate.verify()
        icon("Dismiss message")
    }

    fun expectAdd(path: String, session: String, title: String, uncertain: Boolean = false) {
        wire.expectEdit(loseAcknowledgement = uncertain) { data, actual ->
            val newPin = actual.getJSONArray("pins").getJSONObject(0)
            val stamp = newPin.getDouble("pinnedAt")
            require(stamp.isFinite() && stamp > 0 && stamp < 10_000_000_000.0)
            val addition = obj("id" to "default\u001f$path", "value" to path, "label" to path.substringAfterLast('/'),
                "profile" to "default", "sessionId" to session, "sessionTitle" to title,
                "kind" to "file", "pinnedAt" to stamp, "size" to "small")
            val items = JSONArray().put(addition)
            data.rows("pins").forEach { items.put(it) }
            data.put("pins", items)
        }
    }

    private fun pinToTabs(pin: Boolean) {
        directory()
        ui.onNode(directoryRow).performTouchInput { longClick() }
        text(if (pin) "Pin to tab bar" else "Unpin from tab bar")
        if (pin) await(hasTestTag("tab-pinned")) else gone(hasTestTag("tab-pinned"))
        ui.runOnIdle { assertEquals(pin, "pinned" in model().savedPins) }
    }

    private fun editPlacement(name: String, resize: Boolean) {
        actions(name, "Edit tile")
        if (resize) {
            text("Size")
            menu("Medium · 2 × 1 wide")
        }
        text("Page")
        menu("Prints")
    }

    private fun organize() {
        val pin = "chat.pin.Proof.html"
        tapTag(pin)
        await(hasText("Pin to Tiles?"))
        await(dialog and hasText(QA_CHAT_FILE))
        tap(dialog and hasText("Cancel"))
        gone(hasTestTag("chat.pin.confirm"))
        assertEquals(0, wire.writes())
        tapTag(pin)
        await(hasText("Pin to Tiles?"))
        expectAdd(QA_CHAT_FILE, "room", original.title)
        tapTag("chat.pin.confirm")
        await(hasText("Pinned to Main in Tiles."))
        wire.gate.verify()
        more()
        await(card("Proof") and hasText("Show preview"), boardList)
        pageMenu("New page")
        input(hasText("Page name"), "Prints")
        wire.expectEdit { data, proposed ->
            val id = proposed.rows("pages").last().getString("id")
            require(UUID.fromString(id).toString() == id)
            data.getJSONArray("pages").put(obj("id" to id, "name" to "Prints"))
        }
        tapTag("tile.new.make")
        notice("Page added")
        val prints = wire.data().rows("pages").last().getString("id")
        await(page(prints) and isSelected())
        tap(page("main"))
        editPlacement("Ivy proof", resize = false)
        wire.expectEdit { data, _ -> data.rows("pins").single { it.text("profile") == "ivy" }.put("page", prints) }
        tapTag("tile.new.make")
        notice("Tile updated")
        tap(page("main"))
        editPlacement("Proof", resize = true)

        // A concurrent change must preserve the remote field and discard the stale write.
        wire.competingEdit()
        tapTag("tile.new.make")
        await(hasText("Tiles changed on another device. Refresh Tiles before trying again."))
        assertEquals(3, wire.writes())
        val priorReads = wire.reads()
        text("Refresh")
        await(dialog and hasText("Discard changes?"))
        tap(dialog and hasText("Discard changes"))
        ui.waitUntil(15_000) { wire.gate.checkRequests(); wire.reads() > priorReads }
        board()
        editPlacement("Proof", resize = true)
        wire.expectEdit { data, _ ->
            val old = data.rows("pins")
            data.put("pins", JSONArray().put(old[1]).put(old[0].put("page", prints).put("size", "medium")))
        }
        tapTag("tile.new.make")
        notice("Tile updated")
        tap(hasContentDescription("Actions for Proof"), boardList)
        wire.expectEdit { data, _ -> data.put("pins", JSONArray(data.rows("pins").reversed())) }
        menu("Move earlier")
        notice("Tile moved")
        tapTag("tab-bots")
        chat()
        pinToTabs(true)
        tapTag("tab-pinned")
        board()
        relaunch()
        val before = wire.reads()
        tapTag("tab-pinned")
        board()
        assertTrue(wire.reads() > before)
        await(page(prints) and isSelected())
        await(card("Proof") and hasText("Show preview"), boardList)
        val saved = wire.data().rows("pins")
        assertEquals(listOf("default", "ivy"), saved.map { it.text("profile") })
        assertEquals(listOf("medium", "small"), saved.map { it.text("size") })
        assertTrue(saved.all { it.text("page") == prints })
        actions("Proof", "Tile details")
        await(hasText("Maple · Medium"))
        await(hasText(QA_CHAT_FILE))
        await(hasText("${original.title} · room"), hasScrollToIndexAction())
        icon("Go back")
        tapTag("tab-bots")
        chat()
        pinToTabs(false)
        tapTag("tab-bots")
        chat()
        search()
        await(page(prints) and isSelected())
        await(card("Proof"), boardList)
        tapTag("tab-bots")
        tapTag(pin)
        await(hasText("Unpin from Tiles?"))
        await(dialog and hasText("“Prints”", substring = true))
        tap(dialog and hasText("Cancel"))
        gone(hasTestTag("chat.pin.confirm"))
    }

    private fun pagesAndIdeas() {
        more()
        pageMenu("Edit page")
        input(hasText("Page name"), "Main")
        ui.onNodeWithTag("tile.new.make").assertIsNotEnabled()
        icon("Go back")
        tap(page("ink"))
        pageMenu("Edit page")
        tap(hasText("Chart"), hasScrollToIndexAction())
        wire.expectEdit { data, _ -> data.rows("pages").single { it.text("id") == "ink" }.put("symbol", "chart.bar.fill") }
        tapTag("tile.new.make")
        notice("Page updated")
        icon("Page options")
        wire.expectEdit { data, _ ->
            val pages = data.rows("pages")
            data.put("pages", JSONArray().put(pages[0]).put(pages[2]).put(pages[1]))
        }
        menu("Move page earlier")
        notice("Page moved")
        relaunch()
        search()
        val chips = ui.onAllNodes(page("main") or page("paper") or page("ink")).fetchSemanticsNodes()
        assertEquals(listOf("main", "ink", "paper"), chips.map { it.config[SemanticsProperties.TestTag].substringAfterLast('.') })
        await(page("ink") and isSelected())
        pageMenu("Edit page")
        await(hasText("Chart") and hasContentDescription("Selected"), hasScrollToIndexAction())
        icon("Go back")
        tap(page("main"))
        icon("Page options")
        await(popup and hasText("Edit page"))
        ui.onNode(popup and (hasText("Move page earlier") or hasText("Move page later") or hasText("Remove page")))
            .assertDoesNotExist()
        Espresso.pressBack()
        tapTag("tile.new")
        val form = hasTestTag("tile.new.form")
        fun maker(name: String) {
            val label = hasText(name, substring = true) or hasContentDescription(name, substring = true)
            tap(hasAnyAncestor(form) and label, form)
        }
        val revenue = hasText("Revenue", substring = true) and hasClickAction()
        val code = hasText("GitHub", substring = true) and hasText("Fit") and hasClickAction()
        await(revenue, form)
        maker("Ivy")
        await(code, form)
        maker("Maple")
        gone(code)
        await(revenue, form)
        maker("Ivy")
        val suggested = await(code, form).fetchSemanticsNode().config[SemanticsProperties.Text]
            .single { "GitHub" in it.text }.text
        tap(code, form)
        await(hasTestTag("tile.new.what") and hasText(suggested))
        Espresso.closeSoftKeyboard()
        input(hasTestTag("tile.new.what"), "$suggested this week")
        await(hasTestTag("tile.new.what") and hasText("$suggested this week"))
        text("Cancel")
        board()
    }
}
