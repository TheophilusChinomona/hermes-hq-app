package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import org.junit.Assert.*

internal enum class IdentityQaEntry { SETTINGS, SEARCH, PIN }

/** These flows run inside the actual Home composition. Only the pre-existing pin layout
 * and restart preference are seeded locally. All reviewed actions go through Compose. */
internal class IdentityQaFlows(
    val ui: ComposeTestRule,
    val wire: IdentityQaGateway,
    private val current: () -> HqModel,
    val disk: LocalStore,
    private val restartModel: () -> Unit,
    val reopenAccount: () -> Unit,
    private val findWorkspace: (String, String) -> Unit,
) {
    val accountKey = state { checkNotNull(api).accountId }
    val note = "Keep both  gallery labels.\nLeave the blue edge."
    private val maple = threadKey("default", "room")
    private lateinit var baselinePins: List<String>
    private lateinit var composerInput: String
    val dialog = hasAnyAncestor(isDialog())

    fun exercise(legacyPin: Boolean, flow: IdentityQaFlows.() -> Unit) {
        if (legacyPin) state { setVisiblePins(listOf("bots", "sessions", "jobs", "profiles")) }
        baselinePins = state { savedPins.toList() }
        replace(await(hasTestTag("composer") and isEnabled()), note)
        until("Maple's local chat draft") { disk.read("$accountKey/draft/$maple")?.opt("text") == note }
        composerInput = state { draft().input }
        chat()
        flow()
        chat()
        wire.settled()
    }

    fun <T> state(block: HqModel.() -> T): T = ui.runOnIdle { current().block() }

    fun until(reason: String, condition: () -> Boolean) {
        try {
            ui.waitUntil(15_000) {
                wire.checkRequests()
                condition()
            }
        } catch (failure: ComposeTimeoutException) {
            wire.checkRequests()
            val where = state { "${nav.page}, Bot ${bot?.key}, runtime ${chat?.runtime}, " +
                "connected $online, rows ${chat?.rows?.size}, loading ${loading.values.count { it }}" }
            throw AssertionError("Identity QA expected $reason on $where", failure)
        }
    }

    fun present(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    fun await(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        until(matcher.description) { present(matcher) }
        return ui.onNode(matcher)
    }

    fun item(list: SemanticsMatcher, matcher: SemanticsMatcher): SemanticsNodeInteraction {
        val inList = matcher and hasAnyAncestor(list)
        until(matcher.description) {
            if (present(inList)) true
            else if (!present(list)) false
            else try {
                ui.onNode(list).performScrollToNode(matcher)
                present(inList)
            } catch (failure: AssertionError) {
                // A lazy service list can initially hold only the progress item.
                if ("No node found that matches" !in failure.message.orEmpty()) throw failure
                false
            }
        }
        return ui.onNode(inList)
    }

    fun see(label: String) = await(hasText(label)).assertExists()
    fun transcript(text: String) =
        await(hasAnyAncestor(hasTestTag("transcript")) and hasText(text)).assertExists()
    fun fact(name: String, value: String) = await(hasText(name) and hasText(value)).assertExists()
    fun button(label: String) = hasText(label) and hasClickAction() and !hasSetTextAction()
    fun field(label: String) = hasText(label) and hasSetTextAction()
    fun disabled(label: String) = await(button(label)).assertIsNotEnabled()

    // Use only for non-lazy forms or the currently composed item.
    fun absent(label: String) {
        ui.onAllNodes(hasText(label) or hasContentDescription(label), useUnmergedTree = true).assertCountEquals(0)
    }

    fun activate(node: SemanticsNodeInteraction) {
        node.assertIsEnabled().performSemanticsAction(SemanticsActions.OnClick)
    }

    fun tap(matcher: SemanticsMatcher) = activate(await(matcher and hasClickAction() and isEnabled()))
    fun tap(label: String) = tap(button(label))
    fun icon(label: String) = tap(hasContentDescription(label))
    fun tab(id: String) = tap(hasTestTag("tab-$id"))

    fun form(label: String, before: () -> Unit = {}) {
        val node = await(button(label) and isEnabled()).performScrollTo()
        before()
        activate(node)
    }

    fun confirm(label: String, before: () -> Unit = {}) {
        val action = await(dialog and button(label) and isEnabled())
        before()
        activate(action)
        until("review dismissed") { !present(isDialog()) }
    }

    fun replace(node: SemanticsNodeInteraction, words: String) {
        node.assertIsEnabled().performTextReplacement(words)
        Espresso.closeSoftKeyboard()
    }

    fun fill(label: String, words: String) = replace(await(field(label) and isEnabled()).performScrollTo(), words)

    fun search(label: String, query: String) {
        findWorkspace(label, query)
        Espresso.closeSoftKeyboard()
    }

    fun settings(id: String) {
        tab("more")
        if (state { nav.page != "more" }) tab("more")
        icon("Settings")
        activate(item(hasTestTag("settings.directory"), hasTestTag("settings.row.$id")))
        page(id)
    }

    fun page(id: String) = until("page $id") { state { nav.page == id } }

    fun checkOwner() = state {
        assertEquals(accountKey, api?.accountId)
        assertEquals("default", api?.profile)
        assertEquals("default", bot?.key)
        assertEquals(maple, selected?.key)
        assertEquals(maple, chat?.thread?.key)
        assertEquals(baselinePins, savedPins.toList())
        assertEquals(note, draft().text)
        assertEquals(composerInput, draft().input)
    }

    fun chat() {
        page("conversation")
        await(hasTestTag("composer") and hasText(note) and isEnabled()).assertExists()
        await(hasTestTag("chat.title") and hasText("Maple")).assertExists()
        transcript("Saved studio note")
        until("live Maple history") { state { online && chat?.runtime == "rt" && loading[maple] != true } }
        checkOwner()
    }

    fun returnFromTab() {
        checkOwner()
        tab("bots")
        chat()
    }

    fun restart() {
        wire.settled()
        restartModel()
        chat()
    }

    fun manage(entry: IdentityQaEntry = IdentityQaEntry.SEARCH, ready: Boolean = true) {
        when (entry) {
            IdentityQaEntry.SETTINGS -> settings("profiles")
            IdentityQaEntry.PIN -> { tab("profiles"); page("profiles") }
            IdentityQaEntry.SEARCH -> Unit
        }
        wire.directory()
        if (entry == IdentityQaEntry.SEARCH) search("Manage profiles", "manage profiles")
        else tap("Manage profiles")
        page("profile-manager")
        if (ready) see("New Bot from template") else see("Couldn’t read Bot profiles. Refresh to try again.")
        wire.settled()
        checkOwner()
    }

    fun refreshDirectory(expected: String) {
        val action = await(hasContentDescription("Refresh Bot profiles") and isEnabled())
        wire.directory()
        activate(action)
        item(hasScrollToIndexAction(), hasText(expected)).assertExists()
        await(hasContentDescription("Refresh Bot profiles") and isEnabled()).assertExists()
        wire.settled()
    }

    fun profile(id: String, title: String, query: String = "@$id") {
        val directory = hasScrollToIndexAction()
        replace(item(directory, field("Find a Bot")), query)
        val identity = hasText(title) and hasText("@$id", substring = true)
        val row = hasClickAction() and (identity or hasAnyDescendant(identity))
        activate(item(directory, row and isEnabled()))
        see("Profile details")
        await(identity).assertExists()
        checkOwner()
    }

    fun toDirectory() {
        icon("Back")
        await(hasContentDescription("Refresh Bot profiles") and isEnabled()).assertExists()
    }

    fun leaveDirectory() {
        item(hasScrollToIndexAction(), field("Find a Bot")).assertExists()
        if (present(hasContentDescription("Clear search"))) icon("Clear search")
        icon("Back")
        page("profiles")
        returnFromTab()
    }

    fun reloadProfile(id: String, title: String, query: String = "@$id") {
        toDirectory()
        leaveDirectory()
        manage()
        profile(id, title, query)
    }

    fun typed(owner: String, action: String) {
        fact("Type this name and handle to confirm", owner)
        disabled(action)
        fill("Bot name and handle", owner.substringBefore(" @"))
        disabled(action)
        fill("Bot name and handle", owner)
        await(button(action) and isEnabled()).assertExists()
    }
}
