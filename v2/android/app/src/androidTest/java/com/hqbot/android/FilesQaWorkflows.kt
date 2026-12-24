package com.hqbot.android

import android.content.ClipboardManager
import android.os.Build
import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*

/** Navigate the signed-in app. The model is observed for ownership and draft integrity only. */
internal class FilesQaWorkflows(
    val ui: ComposeTestRule,
    private val activity: ComponentActivity,
    val wire: FilesQaGateway,
    val model: () -> HqModel,
    private val searchPage: (String, String) -> Unit,
    val restart: () -> Unit
) {
    private val words = "Keep  my gallery draft.\nLeave the margin wide."
    private val account = ui.runOnIdle { checkNotNull(model().api).accountId }
    private val original = ui.runOnIdle { checkNotNull(model().selected).key }
    private val saved = ui.runOnIdle { model().savedPins.toList() }
    private val initial by lazy { ui.runOnIdle { model().draft() } }
    private var approved: String? = null
    private var temporaryTab: String? = null
    private val clipboardEnabled = InstrumentationRegistry.getArguments().getString("fixtureClipboard") == "true"
    val reads get() = wire.reads
    val dialog = hasAnyAncestor(isDialog())
    val popup = hasAnyAncestor(isPopup())
    val entries = hasTestTag("workspace.entries")
    val shelf = hasAnyAncestor(hasTestTag("artifacts.list")) and hasScrollToIndexAction()
    val composer = hasTestTag("composer")

    fun exercise() {
        enter(composer, words)
        assertEquals(words, initial.text)
        originalIntact()
        when (wire.scenario) {
            FilesQaCase.ARCHIVE -> archive()
            FilesQaCase.RESCAN -> rescan()
            FilesQaCase.FOLDERS -> folders()
            FilesQaCase.OWNERSHIP -> folderOwnership()
            FilesQaCase.DIFFS -> diffs()
            FilesQaCase.MOVED -> movedChange()
            FilesQaCase.PINNED_CHANGES -> pinnedChanges()
            FilesQaCase.NOTES -> notes()
            FilesQaCase.SHEETS -> sheets()
            FilesQaCase.HIDE -> hide()
            FilesQaCase.UNPIN -> unpin()
            FilesQaCase.REVIEW -> reviewIvy()
            FilesQaCase.ASK -> ask(false)
            FilesQaCase.LIMITED -> ask(true)
        }
        closeKeyboard()
        if (ui.runOnIdle { model().nav.page != "conversation" }) tap(hasTestTag("tab-bots"))
        show(composer and hasText(words, substring = true))
        show(hasText("Saved studio note"))
        temporaryTab?.let { key ->
            val tab = hasTestTag("tab-$key")
            show(tab).performTouchInput { longClick() }
            tap("Unpin from tab bar")
            gone(tab)
        }
        val reviewed = approved
        if (reviewed == null) originalIntact()
        ui.runOnIdle {
            val m = model()
            assertEquals(account, m.api?.accountId)
            assertEquals("default", m.api?.profile)
            assertEquals(original, m.selected?.key)
            assertEquals("default", m.selected?.profile)
            assertEquals("room", m.selected?.sid)
            assertEquals(saved, m.savedPins.toList())
            assertEquals(initial.files, m.draft().files)
            assertEquals(initial.links, m.draft().links)
            if (reviewed != null) assertEquals(reviewed, m.draft().text)
            assertTrue(m.sending.isEmpty() && m.unconfirmed.isEmpty())
            assertEquals(listOf("Saved studio note"), m.chat?.rows?.map { it.text })
        }
        wire.verify()
    }

    fun originalIntact(inIvy: Boolean = false) {
        val draft = initial
        ui.runOnIdle {
            val m = model()
            assertEquals(account, m.api?.accountId)
            if (!inIvy) {
                assertEquals("default", m.api?.profile)
                assertEquals(original, m.selected?.key)
            }
            assertEquals(words, m.drafts[original]?.text)
            assertEquals(draft, m.drafts[original])
            assertTrue(m.sending.isEmpty() && m.unconfirmed.isEmpty())
        }
        wire.checkRequests()
    }

    fun reviewedAppend(text: String) {
        show(composer and hasText(text, substring = true))
        val result = ui.runOnIdle {
            assertEquals(original, model().selected?.key)
            model().draft().text
        }
        assertTrue(result.startsWith(words))
        assertEquals(text, result.removePrefix(words).trimStart('\n'))
        approved = result
    }

    private fun present(target: SemanticsMatcher) = ui.onAllNodes(target).fetchSemanticsNodes().isNotEmpty()

    fun show(target: SemanticsMatcher, list: SemanticsMatcher? = null): SemanticsNodeInteraction {
        val scoped = if (list == null) target else target and hasAnyAncestor(list)
        try {
            ui.waitUntil(15_000) {
                wire.checkRequests()
                if (present(scoped)) true
                else if (list == null || !present(list)) false
                else try {
                    ui.onNode(list).performScrollToNode(target)
                    present(scoped)
                } catch (error: AssertionError) {
                    if ("No node found that matches" !in error.message.orEmpty()) throw error
                    false // The network result can replace a temporary loading row.
                }
            }
        } catch (error: ComposeTimeoutException) {
            wire.checkRequests()
            throw AssertionError("Missing ${wire.scenario} control ${target.description}", error)
        }
        return ui.onNode(scoped).assertExists()
    }

    fun show(text: String) = show(hasText(text))
    fun gone(target: SemanticsMatcher) {
        ui.waitUntil(10_000) { wire.checkRequests(); !present(target) }
    }
    fun tap(target: SemanticsMatcher, list: SemanticsMatcher? = null) {
        show(target and hasClickAction() and isEnabled(), list).performSemanticsAction(SemanticsActions.OnClick)
    }
    fun tap(text: String) = tap(hasText(text))
    fun icon(label: String) = tap(hasContentDescription(label))
    fun option(label: String) = tap(popup and hasText(label))
    fun dialogButton(label: String) {
        tap(dialog and hasText(label))
        gone(isDialog())
    }
    fun back() = icon("Go back")
    fun systemBack() {
        closeKeyboard()
        ui.runOnIdle { activity.onBackPressedDispatcher.onBackPressed() }
    }
    fun closeKeyboard() = Espresso.closeSoftKeyboard()
    fun enter(field: SemanticsMatcher, text: String) {
        show(field and hasSetTextAction()).performTextReplacement(text)
        closeKeyboard()
        show(hasSetTextAction() and hasText(text))
    }
    fun search(query: String) = enter(hasTestTag("library.search"), query)
    fun page(label: String, query: String = label) {
        searchPage(label, query)
        closeKeyboard()
    }

    fun more(key: String, pin: Boolean = false) {
        tap(hasTestTag("tab-more"))
        if (ui.runOnIdle { model().nav.page != "more" }) tap(hasTestTag("tab-more"))
        val row = hasTestTag("more-row-$key")
        val directory = hasTestTag("more.directory")
        show(directory).performScrollToNode(row)
        if (!pin) {
            tap(row)
            return
        }
        if (key !in saved) {
            show(row).performTouchInput { longClick() }
            tap("Pin to tab bar")
            temporaryTab = key
        }
        tap(hasTestTag("tab-bots"))
        show(composer and hasText(words))
        tap(hasTestTag("tab-$key"))
    }

    // Follow GatewayDeviceTest's disposable-clipboard convention. With the flag off
    // inspect the available UI, without reading or overwriting the device clipboard.
    fun copy(expected: String, action: () -> Unit) {
        if (!clipboardEnabled) return
        val clipboard = activity.getSystemService(ClipboardManager::class.java)
        action()
        ui.waitForIdle()
        try {
            ui.waitUntil(5_000) {
                ui.runOnIdle {
                    val clip = clipboard.primaryClip
                    clip != null && clip.description.label == "HQ" && clip.itemCount == 1 &&
                        clip.getItemAt(0).text?.toString() == expected
                }
            }
        } finally {
            if (Build.VERSION.SDK_INT >= 28) ui.runOnIdle { clipboard.clearPrimaryClip() }
        }
    }
}
