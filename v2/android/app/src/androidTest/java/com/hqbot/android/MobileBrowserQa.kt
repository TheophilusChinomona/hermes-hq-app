package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import org.junit.Assert.*

/** Drive Home in GatewayDeviceTest's private workspace. Never put a URL in a connected browser. */
internal class MobileBrowserQa(
    val ui: ComposeTestRule,
    val model: () -> HqModel,
    val search: (String, String) -> Unit,
    private val restartModel: () -> Unit,
    private val disk: LocalStore,
) {
    data class Chat(
        val account: Account,
        val profile: String,
        val owner: String,
        val draft: Draft,
        val pins: List<String>,
        val transcript: List<Pair<String, String>>,
    )

    private val address = hasTestTag("browser.url")
    private val composer = hasTestTag("composer") and isEnabled()
    private val dialog = hasAnyAncestor(isDialog())

    fun await(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        try {
            ui.waitUntil(15_000) { ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty() }
        } catch (timeout: ComposeTimeoutException) {
            throw AssertionError("Browser step failed at " + matcher.description, timeout)
        }
        return ui.onNode(matcher)
    }

    fun tap(matcher: SemanticsMatcher, scroll: Boolean = false) {
        val node = await(matcher and hasClickAction() and isEnabled())
        if (scroll) node.performScrollTo()
        node.assertIsDisplayed().performSemanticsAction(SemanticsActions.OnClick)
    }

    fun answer(label: String) = tap(dialog and hasText(label))

    fun dock(id: String) {
        Espresso.closeSoftKeyboard()
        tap(hasTestTag("tab-$id"))
    }

    private fun enterSample() {
        tap(hasText("Try a sample workspace"), scroll = true)
        await(hasText("Otto"))
        ui.runOnIdle {
            assertEquals(Engine.DEMO, model().engine)
            assertTrue(model().accounts.isEmpty())
        }
    }

    fun sample(): Chat {
        enterSample()
        return compose("Otto", "default", "Keep  the studio plan.\nCompare the finishes.")
    }

    fun compose(name: String, profile: String, text: String): Chat {
        tap(hasText(name))
        await(composer).performTextReplacement(text)
        Espresso.closeSoftKeyboard()
        await(composer and hasText(text)).assertExists()
        return ui.runOnIdle {
            val m = model()
            assertEquals(profile, m.selected?.profile)
            assertEquals(profile, m.api?.profile)
            assertTrue(m.api?.demo == true)
            assertEquals(text, m.draft().text)
            val rows = checkNotNull(m.chat).rows.map { it.key to it.text }
            assertTrue(rows.isNotEmpty())
            Chat(checkNotNull(m.account), profile, checkNotNull(m.selected).key, m.draft(), m.savedPins.toList(), rows)
        }
    }

    fun checkChat(chat: Chat, expected: Draft = chat.draft) {
        ui.runOnIdle {
            val m = model()
            assertEquals(chat.account, m.account)
            assertEquals(chat.profile, m.api?.profile)
            assertTrue(m.currentGateway(checkNotNull(m.api)))
            assertEquals(chat.owner, m.selected?.key)
            assertEquals(chat.owner, m.chat?.thread?.key)
            assertEquals(chat.pins, m.savedPins.toList())
            assertEquals(expected, m.draft())
            assertEquals(chat.transcript, m.chat?.rows?.map { it.key to it.text })
            assertTrue(m.sending[chat.owner] != true && m.unconfirmed.isEmpty())
        }
    }

    fun atComposer(chat: Chat, expected: Draft = chat.draft) {
        await(composer and hasText(expected.text)).assertIsDisplayed()
        checkChat(chat, expected)
    }

    fun chatBrowser() {
        tap(hasContentDescription("Chat Actions"))
        tap(hasAnyAncestor(isPopup()) and hasText("Browser"), scroll = true)
        await(address).assertIsDisplayed()
    }

    fun moreBrowser() {
        dock("more")
        val item = hasTestTag("more-row-browser")
        await(hasTestTag("more.directory")).performScrollToNode(item)
        tap(item)
        await(address).assertIsDisplayed()
    }

    fun pinBrowser(chat: Chat): Chat {
        tap(hasContentDescription("Pin Browser"))
        await(hasTestTag("tab-browser")).assertIsDisplayed()
        return chat.copy(pins = chat.pins + "browser").also { checkChat(it) }
    }

    fun tabs(chat: Chat): BrowserTabs = ui.runOnIdle {
        assertEquals(chat.owner, model().selected?.key)
        checkNotNull(model().browserTabs[chat.owner])
    }

    fun showTabs(count: Int) {
        tap(hasTestTag("browser.tabs") and hasText("Tabs ($count)"), scroll = true)
        await(dialog and hasTestTag("browser.remember")).assertExists()
    }

    fun changeRemember(enabled: Boolean) {
        val toggle = dialog and hasTestTag("browser.remember")
        await(toggle).apply { if (enabled) assertIsOff() else assertIsOn() }
        tap(toggle, scroll = true)
        await(toggle).apply { if (enabled) assertIsOn() else assertIsOff() }
    }

    fun newTab(count: Int, enableRemember: Boolean = false) {
        showTabs(count)
        if (enableRemember) changeRemember(true)
        // Blank tabs share the button's label. Only the tab rows live in the scrollable list.
        val inList = hasAnyAncestor(SemanticsMatcher.keyIsDefined(SemanticsActions.ScrollBy))
        tap(dialog and hasText("New tab") and !inList)
        await(hasTestTag("browser.tabs") and hasText("Tabs (" + (count + 1) + ")")).assertExists()
        await(hasText("Studio notes")).assertExists()
    }

    fun selectTab(count: Int, title: String, url: String) {
        showTabs(count)
        tap(dialog and hasText(title) and hasText(url), scroll = true)
        loaded(url)
    }

    fun visit(title: String, url: String) {
        ui.runOnIdle { check(model().engine == Engine.DEMO) }
        tap(hasText(title), scroll = true)
        loaded(url)
    }

    fun typeAddress(url: String) {
        ui.runOnIdle { check(model().engine == Engine.DEMO) }
        await(address).performTextReplacement(url)
        await(address and hasText(url)).performImeAction()
        Espresso.closeSoftKeyboard()
        loaded(url)
    }

    fun loaded(url: String) {
        await(address and hasText(url)).assertIsDisplayed()
        await(hasTestTag("browser.ask") and isEnabled()).assertExists()
    }

    fun pinPage() {
        tap(hasContentDescription("Pin page"), scroll = true)
        await(hasContentDescription("Unpin page") and isEnabled()).assertExists()
    }

    // Restart the workspace through Home while the model still owns this sample's identity.
    // The harness has a private LocalStore, so activation reloads the app's saved records.
    fun reopenAtPin(chat: Chat) {
        ui.runOnIdle { model().switch(null) }
        enterSample()
        tap(hasText("Otto"))
        atComposer(chat)
        ui.runOnIdle { assertTrue(model().browserTabs.isEmpty()) }
        dock("browser")
        await(address).assertIsDisplayed()
        checkChat(chat)
    }

    // A brand new model has its own demo ID. Verify the old fixture's records with the production
    // decoder after the real model restart. Never adopt them into that new demo.
    fun restoreAfterRestart(chat: Chat): BrowserTabs {
        val previous = ui.runOnIdle { model() }
        check(chat.account.engine == Engine.DEMO)
        restartModel()
        await(hasText("Try a sample workspace")).assertExists()
        ui.runOnIdle {
            assertNotSame(previous, model())
            assertTrue(model().accounts.isEmpty())
        }
        val prefs = checkNotNull(disk.read(chat.account.key + "/prefs"))
        assertEquals(chat.pins, prefs.namesOf("pins"))
        val draft = checkNotNull(disk.read(chat.account.key + "/draft/" + chat.owner))
        assertEquals(chat.draft, Draft.parse(draft))
        return BrowserTabs.restore(prefs.getJSONObject("browserWorkspaces").getJSONObject(chat.owner))
    }

    fun savedWorkspace(chat: Chat) = checkNotNull(disk.read(chat.account.key + "/prefs"))
        .getJSONObject("browserWorkspaces").getJSONObject(chat.owner)
}
