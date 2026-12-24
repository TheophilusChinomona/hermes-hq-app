package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*

/** Exercise Home through the same semantics on a phone or a tablet. Reacquire the model after restart. */
internal class QuickQaFlows(
    val ui: ComposeTestRule,
    val wire: QuickQaGateway,
    private val model: () -> HqModel,
    private val disk: LocalStore,
    private val restart: () -> Unit,
    private val findWorkspace: (String, String) -> Unit,
) {
    val grid = hasTestTag("quick-actions.grid")
    val dialog = hasAnyAncestor(isDialog())
    val popup = hasAnyAncestor(isPopup())
    val account = read { checkNotNull(api).accountId }
    private val maple = read { checkNotNull(selected).key }
    private var pins = read { savedPins.toList() }
    private lateinit var draft: Draft

    fun <T> read(block: HqModel.() -> T): T = ui.runOnIdle { model().block() }

    fun until(condition: () -> Boolean) {
        ui.waitUntil(15_000) {
            wire.checkRequests()
            condition()
        }
    }

    fun present(target: SemanticsMatcher) = ui.onAllNodes(target).fetchSemanticsNodes().isNotEmpty()

    fun await(target: SemanticsMatcher): SemanticsNodeInteraction {
        try {
            until { present(target) }
        } catch (timeout: ComposeTimeoutException) {
            val route = read { nav.page }
            throw AssertionError("Missing ${target.description} on $route", timeout)
        }
        return ui.onNode(target).assertExists()
    }

    fun tap(target: SemanticsMatcher) {
        await(target and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick)
    }

    fun button(label: String) = tap(hasText(label))
    fun icon(label: String) = tap(hasContentDescription(label))
    fun tag(id: String) = tap(hasTestTag(id))
    fun menu(label: String) = tap(popup and hasText(label))
    fun option(label: String) {
        tag("quick-actions.more")
        menu(label)
    }

    fun confirm(label: String) {
        tap(dialog and hasText(label))
        until { !present(isDialog()) }
    }

    fun enter(target: SemanticsMatcher, text: String) {
        await(target and hasSetTextAction() and isEnabled()).performTextReplacement(text)
        Espresso.closeSoftKeyboard()
        await(target and hasSetTextAction() and hasText(text))
    }

    fun formTap(target: SemanticsMatcher) {
        await(target and hasClickAction() and isEnabled()).performScrollTo().performClick()
    }

    fun tile(id: String) = hasTestTag("quick.tile.$id")
    fun inside(id: String, target: SemanticsMatcher) = hasAnyAncestor(tile(id)) and target

    fun reveal(target: SemanticsMatcher) {
        await(grid).performScrollToNode(target)
        await(target and hasAnyAncestor(grid))
    }

    fun open(id: String, title: String) {
        reveal(tile(id))
        tap(inside(id, hasText(title)))
    }

    fun optionsFor(id: String, title: String) {
        reveal(tile(id))
        tap(inside(id, hasContentDescription("Options for $title")))
    }

    fun edit(id: String, title: String) {
        optionsFor(id, title)
        menu("Edit")
        await(hasTestTag("quick.setup.name") and hasText(title))
    }

    fun more() {
        tag("tab-more")
        val row = hasTestTag("more-row-quick-actions")
        await(hasTestTag("more.directory")).performScrollToNode(row)
        tap(row)
        favorites()
        assertEquals("more", read { nav.tab })
    }

    fun search() {
        findWorkspace("Favorites", "quick actions")
        Espresso.closeSoftKeyboard()
        favorites()
        assertEquals("more", read { nav.tab })
    }

    fun fromComposer(personal: Boolean = false) {
        icon("Add to message")
        menu(if (personal) "Personal page" else "Favorites")
        favorites()
    }

    fun favorites() {
        await(grid)
        assertEquals("quick-actions", read { nav.page })
        preserved()
    }

    fun pin() {
        assertFalse("quick-actions" in pins)
        icon("Pin Favorites")
        pins = pins + "quick-actions"
        await(hasTestTag("tab-quick-actions"))
        preserved()
    }

    fun fromPin() {
        tag("tab-quick-actions")
        favorites()
        assertEquals("quick-actions", read { nav.tab })
    }

    fun back() {
        Espresso.closeSoftKeyboard()
        Espresso.pressBack()
    }

    fun returnToMaple() {
        if (read { nav.tab } == "bots") back() else tag("tab-bots")
        mapleChat()
    }

    fun mapleChat() {
        await(hasTestTag("composer") and hasContentDescription("Message Maple") and hasText(draft.text) and isEnabled())
        await(hasContentDescription("Remove reply"))
        assertEquals("conversation", read { nav.page })
        preserved()
    }

    fun appended(words: String) {
        draft = draft.copy(text = draft.text + "\n\n" + words)
        mapleChat()
    }

    fun preserved() = read {
        assertEquals(this@QuickQaFlows.account, account?.key)
        assertEquals(this@QuickQaFlows.account, api?.accountId)
        assertEquals("default", api?.profile)
        assertEquals(maple, selected?.key)
        assertEquals("room", selected?.sid)
        assertEquals("default", selected?.profile)
        assertEquals(this@QuickQaFlows.pins, savedPins.toList())
        assertTrue(isPinned(threads.single { it.sid == "side" && it.profile == "ivy" }))
        assertFalse(isPinned(threads.single { it.sid == "side" && it.profile == "default" }))
        assertEquals(this@QuickQaFlows.draft, drafts[maple])
    }

    fun ivyChat() {
        await(hasTestTag("composer") and hasContentDescription("Message Ivy") and isEnabled())
        read {
            assertEquals("conversation", nav.page)
            assertEquals("ivy", api?.profile)
            assertEquals("ivy", selected?.profile)
            assertEquals("room", selected?.sid)
            assertEquals("ivy-runtime", chat?.runtime)
            assertEquals(this@QuickQaFlows.draft, drafts[maple])
            assertEquals(this@QuickQaFlows.account, api?.accountId)
            assertEquals(this@QuickQaFlows.pins, savedPins.toList())
        }
    }

    // Only the starting data and simulated edits from another client use the host persistence API.
    fun seed(vararg tiles: JSONObject, extra: JSONObject = obj()) {
        val board = extra.copyObject().put("seeded", true).put("tiles", JSONArray(tiles.toList()))
        read { saveFavorites(board) }
    }

    fun board() = read { prefs.child("quickBoard").copyObject() }
    fun record(id: String) = board().rows("tiles").single { it.text("id") == id }

    fun relaunch() {
        preserved()
        val snapshot = read { prefs.copyObject() }
        val keys = listOf("quickBoard", "pins", "snippets", "saved")
        until {
            val saved = disk.read("$account/prefs")
            saved != null && keys.all { sameJson(snapshot.opt(it), saved.opt(it)) } &&
                disk.read("$account/draft/$maple")?.let(Draft::parse) == draft
        }
        restart()
        mapleChat()
        read { keys.forEach { assertTrue("Failed to restore $it", sameJson(snapshot.opt(it), prefs.opt(it))) } }
    }

    fun exercise(case: QuickQaFlows.() -> Unit) {
        await(hasTestTag("bubble-user")).performSemanticsAction(SemanticsActions.OnLongClick)
        button("Reply")
        await(hasContentDescription("Remove reply"))
        enter(hasTestTag("composer"), "Keep  this draft.\nCheck the paper margin.")
        draft = read { draft() }
        assertEquals("Saved studio note", draft.quote)
        mapleChat()
        case()
        mapleChat()
        read {
            assertTrue(online && sending.isEmpty() && answering.isEmpty())
            assertEquals(listOf("Saved studio note"), chat!!.rows.map { it.text })
        }
        wire.finish(read { unconfirmed.keys.map { "hq-" + it } })
    }
}
