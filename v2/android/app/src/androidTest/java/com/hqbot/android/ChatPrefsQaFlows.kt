package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import androidx.test.espresso.assertion.ViewAssertions
import androidx.test.espresso.matcher.ViewMatchers
import org.junit.Assert.*

/** Always resolve the current model. A reload disposes both the old model and its composition. */
internal class ChatPrefsQaFlows(
    val ui: ComposeTestRule,
    val wire: ChatPrefsQaGateway,
    val disk: LocalStore,
    private val model: () -> HqModel,
    private val findWorkspace: (String, String) -> Unit,
    private val reopen: () -> Unit,
    private val blockGateway: (Boolean) -> Unit,
) {
    val accountId = state { checkNotNull(account).key }
    val original = threadKey("default", "room")
    private val testPins = listOf("bots", "sessions", "quick-actions", "jobs")
    val dialog = hasAnyAncestor(isDialog())
    val transcript = hasAnyAncestor(hasTestTag("transcript"))

    fun exercise(workflow: ChatPrefsQaFlows.() -> Unit) {
        // A non-default order catches resets which would be invisible with the factory tabs.
        state { setVisiblePins(testPins) }
        chat()
        workflow()
        wire.settled()
        state {
            assertEquals(accountId, account?.key)
            assertEquals(testPins, savedPins)
            assertTrue(isPinned(threads.single { it.profile == "default" && it.sid == "side" }))
            if (wire.ivyAvailable) assertFalse(isPinned(threads.single { it.profile == "ivy" && it.sid == "side" }))
            assertEquals(drafts.values.filter { it.uncertain }.map { it.input }.toSet(), unconfirmed.keys.toSet())
            assertTrue(sending.isEmpty() && transfers.isEmpty())
            assertNull(activeMemo)
            assertNull(pendingPicker)
            assertFalse(prefs.namesOf("synced").contains("settings"))
        }
    }

    fun <T> state(read: HqModel.() -> T): T = ui.runOnIdle { model().read() }

    fun until(description: String, ready: () -> Boolean) {
        try {
            ui.waitUntil(15_000) {
                wire.checkRequests()
                ready()
            }
        } catch (e: ComposeTimeoutException) {
            val where = state { listOf(link, nav.page, selected?.profile, chat?.runtime, notice) }
            throw AssertionError("Waiting for $description at $where", e)
        }
    }

    fun waitState(description: String, ready: HqModel.() -> Boolean) = until(description) { state(ready) }

    // Verify the spelling and representation consumed by the Apple clients without enabling sync.
    fun projected(key: String, value: String) {
        assertEquals(value, state { SharedDoc.SETTINGS.project(prefs).opt(key) })
    }

    fun exists(match: SemanticsMatcher) = ui.onAllNodes(match).fetchSemanticsNodes().isNotEmpty()
    fun node(match: SemanticsMatcher): SemanticsNodeInteraction {
        until(match.description) { exists(match) }
        return ui.onNode(match)
    }

    fun tag(name: String) = node(hasTestTag(name))
    fun absent(match: SemanticsMatcher) = ui.onAllNodes(match).assertCountEquals(0)
    fun tap(match: SemanticsMatcher) {
        node(match and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick)
    }
    fun tapTag(name: String) = tap(hasTestTag(name))
    fun tapText(label: String) = tap(hasText(label) and !hasSetTextAction())
    fun icon(label: String) = tap(hasContentDescription(label))
    fun dismissKeyboard() {
        Espresso.closeSoftKeyboard()
        ui.waitForIdle()
    }

    fun type(match: SemanticsMatcher, value: String) {
        node(match and hasSetTextAction() and isEnabled()).performTextReplacement(value)
        dismissKeyboard()
    }

    fun write(words: String): Draft {
        type(hasTestTag("composer"), words)
        return state { draft() }.also { assertEquals(words, it.text) }
    }

    fun chat(profile: String = "default", sid: String = "room", draft: Draft? = null, offline: Boolean = false) {
        val name = if (profile == "default") "Maple" else "Ivy"
        waitState("$name chat $sid") {
            nav.page == "conversation" && selected?.profile == profile && selected?.sid == sid &&
                chat?.thread?.key == selected?.key && selected?.key?.let { loading[it] } != true &&
                if (offline) link == LinkState.OFFLINE && chat?.runtime == ""
                else online && api?.profile == profile && (sid.isEmpty() || chat?.runtime?.isNotEmpty() == true)
        }
        val field = node(hasTestTag("composer") and hasContentDescription("Message $name") and isEnabled())
        field.assertIsDisplayed()
        if (draft != null) {
            assertEquals(draft, state { this.draft() })
            if (draft.text.isNotEmpty()) field.assertTextContains(draft.text)
        }
        state {
            assertEquals(accountId, account?.key)
            assertEquals(testPins, savedPins)
            if (!offline) assertEquals(accountId, api?.accountId)
        }
    }

    fun tab(id: String) {
        dismissKeyboard()
        tapTag("tab-$id")
        waitState("$id tab") { nav.tab == id }
    }

    fun root(id: String) {
        if (state { nav.tab != id }) tab(id)
        if (state { nav.page != id }) tab(id)
        waitState("$id root") { nav.page == id }
    }

    fun backToChat(draft: Draft, offline: Boolean = false) {
        tab("bots")
        chat(draft = draft, offline = offline)
    }

    fun settings() {
        root("more")
        icon("Settings")
        val row = hasTestTag("settings.row.chat")
        tag("settings.directory").performScrollToNode(row)
        tap(row and hasText("Chat"))
        tag("setting-markdown")
        assertEquals("chat", state { nav.page })
        absent(hasContentDescription("Pin Chat"))
    }

    fun search(label: String, words: String, key: String) {
        findWorkspace(label, words)
        dismissKeyboard()
        tag("setting-$key").assertIsDisplayed()
        assertEquals("chat", state { nav.page })
    }

    fun setting(key: String, label: String) {
        val row = hasAnyAncestor(hasTestTag("setting-$key")) and hasText(label) and hasClickAction()
        node(row).performScrollTo()
        tap(row)
    }

    fun toggle(key: String, label: String, on: Boolean) {
        val control = hasAnyAncestor(hasTestTag("setting-$key")) and
            SemanticsMatcher.keyIsDefined(SemanticsProperties.ToggleableState)
        val before = node(control).performScrollTo()
        if (on) before.assertIsOff() else before.assertIsOn()
        setting(key, label)
        node(control and (if (on) isOn() else isOff()))
        assertEquals(on, state { prefs.opt(key) })
        if (key == "keepSteps") projected("hq.chat.toolCallsAfterReply", if (on) "keep" else "hide")
    }

    fun segment(key: String, label: String) {
        val option = hasText(label) and hasAnyAncestor(hasTestTag("setting-$key"))
        node(option).performScrollTo()
        tap(option)
        node(option and isSelected())
        when (key) {
            BUSY_SETTING -> projected("hqn.sendWhileBusy", label.lowercase())
            COMPOSER_LAYOUT -> projected("hqn.composerStyle", label.lowercase())
        }
    }

    fun choose(key: String, label: String, choice: String) {
        setting(key, label)
        tap(dialog and hasText(choice))
        until("closed $label picker") { !exists(isDialog()) }
        node(hasAnyAncestor(hasTestTag("setting-$key")) and hasText(label) and hasText(choice))
        if (key == FILE_CHANGES) projected("hq.chat.fileChanges", choice.lowercase())
    }

    fun reload(offline: Boolean = false) {
        dismissKeyboard()
        wire.settled()
        blockGateway(offline)
        reopen()
        waitState(if (offline) "offline cache" else "authenticated reload") {
            if (offline) link == LinkState.OFFLINE else online && !refreshing
        }
        assertEquals(accountId, state { account?.key })
        assertEquals(testPins, state { savedPins })
    }

    fun reopenMaple(draft: Draft) {
        reload()
        assertEquals("bots", state { nav.page })
        tap(hasText("Maple"))
        chat(draft = draft)
    }

    fun reconnect(draft: Draft) {
        // Keep automatic reconnects offline until this tap is actually dispatched.
        val retry = node(hasText("Retry") and hasClickAction() and isEnabled())
        retry.performSemanticsAction(SemanticsActions.OnClick) { action ->
            blockGateway(false)
            assertTrue(action())
        }
        chat(draft = draft)
        assertEquals("rt", state { chat?.runtime })
    }

    fun markdown(answer: String) {
        waitState("settled assistant reply") {
            chat?.rows?.any { it.role == "assistant" && !it.partial && it.text == answer } == true
        }
        node(hasTestTag("bubble-assistant") and transcript)
        Espresso.onView(ViewMatchers.withText(answer))
            .check(ViewAssertions.matches(ViewMatchers.isDisplayed()))
    }
}
