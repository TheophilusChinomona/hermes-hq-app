package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import androidx.test.espresso.action.ViewActions
import androidx.test.espresso.assertion.ViewAssertions.matches
import androidx.test.espresso.matcher.ViewMatchers.isDisplayed
import androidx.test.espresso.matcher.ViewMatchers.withSubstring
import com.hqbot.android.SessionsQaData.HOME_DRAFT
import com.hqbot.android.SessionsQaData.TITLE
import org.junit.Assert.*

/** All navigation, reviews, editing and sends go through Home. Resolve the current ViewModel
 * on every observation, including after a cold reconstruction of the encrypted workspace. */
internal class SessionsQaUi(
    val ui: ComposeTestRule,
    val wire: SessionsQaGateway,
    val current: () -> HqModel,
    val disk: LocalStore,
    private val restart: () -> Unit,
    val findWorkspace: (String, String) -> Unit,
    val rtl: Boolean,
) {
    val account = read { checkNotNull(api).accountId }
    private val pins = listOf("bots", "sessions", "files", "jobs")
    val composer = hasTestTag("composer") and isEnabled()
    val inDialog = hasAnyAncestor(isDialog())
    val inDrawer = hasAnyAncestor(hasTestTag("chat-drawer"))

    fun exercise() {
        read {
            assertEquals(Engine.HERMES, engine)
            assertTrue((api as HermesGateway).authority)
            setVisiblePins(this@SessionsQaUi.pins)
            if (wire.scenario == SessionsQaCase.BROWSE) set("reduceMotion", true)
        }
        chat("room")
        type(HOME_DRAFT)
        saved("default", "room", HOME_DRAFT)
        when (wire.scenario) {
            SessionsQaCase.BROWSE -> browse(rtl)
            SessionsQaCase.TRIAGE -> triage()
            SessionsQaCase.FLAGS -> flags()
            SessionsQaCase.RENAME -> rename()
            SessionsQaCase.ARCHIVE -> archive()
            SessionsQaCase.DELETE -> deleteBatch()
            SessionsQaCase.BRANCH -> branch()
            SessionsQaCase.THREAD -> thread()
            SessionsQaCase.EDIT -> editTurn()
            SessionsQaCase.REGENERATE -> regenerate()
            SessionsQaCase.REWIND -> rewind()
            SessionsQaCase.EXCERPT -> excerpt()
            SessionsQaCase.EXPORT -> export()
            SessionsQaCase.FIND -> find()
        }
        chat("room", draft = HOME_DRAFT)
        read {
            assertEquals(this@SessionsQaUi.account, account?.key)
            assertEquals(this@SessionsQaUi.account, api?.accountId)
            assertEquals(this@SessionsQaUi.pins, savedPins)
            assertEquals(this@SessionsQaUi.pins + "more", pins)
            assertEquals("bots", nav.tab)
            assertEquals("Maple", bot?.name)
            assertEquals(listOf("Saved studio note"), chat!!.rows.map { it.text })
            assertTrue(isPinned(threads.single { it.profile == "default" && it.sid == "atlas" }))
            assertTrue(unconfirmed.isEmpty() && sending.isEmpty() && !changing)
            assertNull(sessionUndo)
            assertNull(exportRequest)
            assertNull(exportFile)
        }
        val deliveries = when (wire.scenario) {
            SessionsQaCase.EDIT, SessionsQaCase.REGENERATE, SessionsQaCase.EXCERPT -> 1
            SessionsQaCase.THREAD -> 2
            else -> 0
        }
        assertEquals(deliveries, wire.prompts.size)
        wire.verify()
    }

    fun <T> read(block: HqModel.() -> T): T = ui.runOnIdle { current().block() }

    fun until(description: String, ready: () -> Boolean) {
        try {
            ui.waitUntil(15_000) { wire.checkRequests(); ready() }
        } catch (e: ComposeTimeoutException) {
            wire.checkRequests()
            val where = read { listOf(link, nav.page, selected?.profile, selected?.sid, chat?.revision, changing) }
            throw AssertionError("Waiting for $description in $where. Last steps " + wire.calls.takeLast(10), e)
        }
    }

    fun state(description: String, ready: HqModel.() -> Boolean) = until(description) { read(ready) }

    fun seen(matcher: SemanticsMatcher, unmerged: Boolean = false): SemanticsNodeInteraction {
        until(matcher.description) { ui.onAllNodes(matcher, unmerged).fetchSemanticsNodes().isNotEmpty() }
        return ui.onNode(matcher, unmerged)
    }

    fun gone(matcher: SemanticsMatcher) {
        until("dismissal of " + matcher.description) { ui.onAllNodes(matcher).fetchSemanticsNodes().isEmpty() }
    }

    fun tap(matcher: SemanticsMatcher) {
        seen(matcher and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick)
    }

    fun tap(text: String) = tap(hasText(text))

    fun dialog(text: String) = tap(inDialog and hasText(text))

    fun action(text: String) {
        tap(hasContentDescription("Chat Actions"))
        tap(hasAnyAncestor(isPopup()) and hasText(text))
    }

    fun tab(id: String) {
        Espresso.closeSoftKeyboard()
        tap(hasTestTag("tab-$id"))
    }

    fun replace(field: SemanticsMatcher, value: String) {
        seen(field and hasSetTextAction()).performTextReplacement(value)
        Espresso.closeSoftKeyboard()
    }

    fun type(words: String) {
        replace(composer, words)
        seen(composer and hasText(words)).assertExists()
        assertEquals(words, read { draft().text })
    }

    fun saved(profile: String, sid: String, words: String, quote: String = "") {
        val path = account + "/draft/" + threadKey(profile, sid)
        until("persisted draft for $profile/$sid") {
            val record = disk.read(path)
            record != null && record.optString("text") == words && record.optString("quote") == quote &&
                !record.optBoolean("uncertain")
        }
    }

    fun chat(sid: String, profile: String = "default", draft: String? = null) {
        val key = threadKey(profile, sid)
        val runtime = if (sid == "binding-thread") sid else "active-$profile-$sid"
        state("live $profile/$sid") {
            online && nav.page == "conversation" && selected?.key == key && chat?.thread?.key == key &&
                api?.profile == profile && chat?.runtime == runtime && loading[key] != true &&
                sending[key] != true && !changing
        }
        seen(composer and hasContentDescription("Message " + if (profile == "ivy") "Ivy" else "Maple")).assertExists()
        if (draft != null) {
            assertEquals(draft, read { this.draft().text })
            if (draft.isNotBlank()) seen(composer and hasText(draft)).assertExists()
        }
    }

    fun rows(vararg expected: String) {
        assertEquals(expected.toList(), read { checkNotNull(chat).rows.map { it.text } })
    }

    fun relaunch() {
        wire.verify()
        // Wait for the coalesced writer instead of letting cold startup race the last edit.
        val live = read { drafts.filterValues { it.text.isNotEmpty() } }
        until("drafts on disk before relaunch") {
            live.all { (key, value) ->
                val record = disk.read("$account/draft/$key")
                record != null && record.optString("text") == value.text &&
                    record.optString("quote") == value.quote && !record.optBoolean("uncertain")
            }
        }
        val before = wire.calls.size
        restart()
        chat("room", draft = HOME_DRAFT)
        val cold = wire.calls.drop(before)
        assertTrue("sidebar" in cold && "resume default/room" in cold)
        assertEquals(pins, read { savedPins })
    }

    fun drawer() {
        tap(hasTestTag("chat-edge"))
        seen(hasTestTag("drawer.list"))
    }

    fun scope(profile: String) {
        tap(hasTestTag("drawer.scope"))
        tap(hasTestTag("drawer.scope.$profile"))
        val label = when (profile) { "all" -> "All Bots"; "ivy" -> "Ivy"; else -> "Maple" }
        seen(hasTestTag("drawer.scope") and hasText(label))
    }

    fun drawerItem(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        seen(hasTestTag("drawer.list")).performScrollToNode(matcher)
        return seen(inDrawer and matcher)
    }

    fun pick(sid: String, profile: String = "default", all: Boolean = false) {
        val tag = if (all) threadKey(profile, sid) else sid
        val row = hasTestTag("drawer-chat-$tag")
        drawerItem(row).performClick()
        gone(hasTestTag("chat-drawer"))
        chat(sid, profile)
    }

    fun folio() {
        drawer()
        pick("folio")
        seen(hasTestTag("chat.title") and hasText(TITLE))
    }

    fun home() {
        drawer()
        if (read { selected?.profile } != "default") scope("default")
        drawerItem(hasText("Bot Chat") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        gone(hasTestTag("chat-drawer"))
        chat("room", draft = HOME_DRAFT)
    }

    fun sessionRow(title: String): SemanticsNodeInteraction {
        val directory = hasTestTag("sessions.directory")
        val row = hasText(title) and hasClickAction()
        seen(directory).performScrollToNode(row)
        return seen(row and hasAnyAncestor(directory))
    }

    fun rowAction(title: String, action: String) {
        sessionRow(title).performSemanticsAction(SemanticsActions.OnLongClick)
        seen(hasText(action) and hasClickAction() and isEnabled()).performScrollTo()
            .performSemanticsAction(SemanticsActions.OnClick)
        state("session menu closed") { !chatMenuVisible && !changing }
    }

    fun messageAction(label: String) {
        seen(hasText(label) and hasClickAction() and isEnabled()).performScrollTo()
            .performSemanticsAction(SemanticsActions.OnClick)
    }

    fun userMenu(words: String) {
        val user = hasTestTag("bubble-user") and hasText(words)
        seen(hasTestTag("transcript")).performScrollToNode(user)
        seen(user).performSemanticsAction(SemanticsActions.OnLongClick)
    }

    fun replyMenu(words: String) {
        // Each case opens this menu on a single saved Markdown reply. Markwon may reflow a soft newline.
        seen(hasTestTag("transcript")).performScrollToNode(hasTestTag("bubble-assistant"))
        Espresso.onView(withSubstring(words.substringBefore('\n')))
            .check(matches(isDisplayed())).perform(ViewActions.longClick())
    }
}
