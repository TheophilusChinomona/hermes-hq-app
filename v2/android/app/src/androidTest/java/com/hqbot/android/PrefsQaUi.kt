package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import org.json.JSONObject
import org.junit.Assert.*

/** The model reference changes on a cold launch. Keep only immutable identifiers across launches. */
internal class PrefsQaUi(
    val ui: ComposeTestRule,
    val wire: PrefsQaLoopback,
    private val current: () -> HqModel,
    private val disk: LocalStore,
    val search: (String, String) -> Unit,
    val restart: () -> Unit,
    private val reopen: () -> Unit,
    private val offline: (Boolean) -> Unit,
    val secondAccount: () -> Account,
    val flags: PrefsQaFlags,
    private val documents: PrefsQaDocuments?,
) {
    val account: Account = model { checkNotNull(this.account) }
    val room = threadKey("default", "room")
    val initialPins = model { savedPins.toList() }
    val files get() = checkNotNull(documents)

    fun <T> model(block: HqModel.() -> T): T = ui.runOnIdle { current().block() }

    fun until(label: String, condition: () -> Boolean) {
        try {
            ui.waitUntil(20_000L) { wire.checkRequests(); condition() }
        } catch (timeout: ComposeTimeoutException) {
            // No full semantics dump, URI, transport error or document data.
            throw AssertionError("Preferences fixture timed out at $label on " + model { nav.page }, timeout)
        }
    }

    fun visible(matcher: SemanticsMatcher) =
        ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    fun await(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        until(matcher.description) { visible(matcher) }
        return ui.onNode(matcher)
    }

    fun tap(matcher: SemanticsMatcher, scroll: Boolean = false) {
        val button = await(matcher and hasClickAction() and isEnabled())
        if (scroll) button.performScrollTo()
        button.performSemanticsAction(SemanticsActions.OnClick)
    }

    fun tap(label: String, scroll: Boolean = false) = tap(hasText(label), scroll)

    fun dialog(label: String) {
        tap(hasAnyAncestor(isDialog()) and hasText(label))
        until("dialog dismissed") { !visible(isDialog()) }
    }

    fun tab(id: String) {
        Espresso.closeSoftKeyboard()
        tap(hasTestTag("tab-$id"))
    }

    fun more() {
        if (model { nav.page != "more" }) tab("more")
        if (model { nav.page != "more" }) tab("more")
        await(hasTestTag("more.directory")).assertExists()
    }

    fun settings(id: String) {
        more()
        tap(hasContentDescription("Settings"))
        val row = hasTestTag("settings.row.$id")
        await(hasTestTag("settings.directory")).performScrollToNode(row)
        tap(row)
        until("Settings page $id") { model { nav.page == id } }
    }

    fun appearance(mode: String) {
        settings("appearance")
        tap(mode, scroll = true)
        await(hasText(mode) and isSelected()).assertExists()
        assertEquals(mode.lowercase(), model { prefs.text("theme") })
    }

    fun syncPage(searchFirst: Boolean = false) {
        if (searchFirst) search("Sync", "synchronize") else settings("sync")
        await(hasTestTag("sync-settings")).assertExists()
        assertEquals("sync", model { nav.page })
    }

    fun enable(doc: SharedDoc, cancelFirst: Boolean = false) {
        val prior = wire.reads
        val count = model { prefs.namesOf("synced").size }
        if (cancelFirst) {
            tap(doc.label, scroll = true)
            dialog("Cancel")
            assertFalse(model { doc.enabled(prefs) || prefs.child("syncBase").has(doc.field) })
            assertEquals(prior, wire.reads)
        }
        tap(doc.label, scroll = true)
        await(hasAnyAncestor(isDialog()) and hasText("On first sync", substring = true)).assertExists()
        wire.permit(doc.field)
        dialog("Enable sync")
        until("accepted " + doc.field) {
            wire.reads >= prior + count + 1 && model {
                sync?.busy == false && sync?.status == "Up to date" &&
                    doc.enabled(prefs) && prefs.child("syncBase").has(doc.field)
            }
        }
        await(hasText("Up to date")).assertExists()
    }

    fun syncNow(message: String = "Up to date") {
        val before = wire.reads
        tap("Sync now", scroll = true)
        until("fresh sync result") {
            wire.reads > before && model { sync?.busy == false && sync?.status?.contains(message) == true }
        }
        await(hasText(message, substring = true)).assertExists()
    }

    fun setDraft(text: String) {
        await(hasTestTag("composer") and isEnabled()).performTextReplacement(text)
        Espresso.closeSoftKeyboard()
        val (owner, chat) = model { account!!.key to selected!!.key }
        until("fixture draft persisted") { disk.read("$owner/draft/$chat")?.text("text") == text }
    }

    fun persisted(check: (JSONObject) -> Boolean) {
        val key = model { account!!.key }
        until("account preferences persisted") { disk.read("$key/prefs")?.let(check) == true }
    }

    fun offlineLaunch() {
        offline(true)
        reopen()
        until("offline roster") { model {
            link == LinkState.OFFLINE && bots.size == 2 && threads.count { it.sid == "side" } == 2
        } }
    }

    fun reconnect() {
        // Keep the gateway unavailable until the banner action itself, so an
        // automatic retry cannot remove the button between lookup and click.
        await(hasText("Retry") and hasClickAction() and isEnabled())
            .performSemanticsAction(SemanticsActions.OnClick) { click ->
                offline(false)
                click()
            }
        until("reconnected") { model { online && !refreshing } }
    }

    fun openMaple(text: String = PREFS_QA_DRAFT) {
        if (model { nav.tab != "bots" }) tab("bots")
        if (model { nav.page == "bots" }) tap("Maple")
        await(hasTestTag("composer") and hasText(text)).assertExists()
        await(hasText("Saved studio note")).assertExists()
        model {
            assertEquals(room, selected?.key)
            assertEquals("default", api?.profile)
            assertEquals(text, draft().text)
            assertEquals(listOf("Saved studio note"), chat!!.rows.filter { it.role == "user" }.map { it.text })
        }
    }

    fun exercise(case: PrefsQaCase) {
        setDraft(PREFS_QA_DRAFT)
        when (case) {
            PrefsQaCase.FLAGS -> offlineSessionFlags()
            PrefsQaCase.ORDER -> botOrderAndHiddenFiles()
            PrefsQaCase.OFFLINE -> offlineLookAndPrompt()
            PrefsQaCase.RACE -> appearanceTombstone()
            PrefsQaCase.PROMPTS -> promptRecovery()
            PrefsQaCase.FAVORITES -> favoriteRebase()
            PrefsQaCase.ACCOUNTS -> separateAccounts()
            PrefsQaCase.DEVICE -> deviceRoundTrip()
            PrefsQaCase.COPY -> profileRoundTrip()
            PrefsQaCase.CANCEL -> cancelToolImport()
            PrefsQaCase.STALE -> staleReset()
            PrefsQaCase.RECEIPT -> uncertainReset()
        }
        openMaple()
        model {
            assertEquals(this@PrefsQaUi.account.key, account?.key)
            assertEquals(account?.key, api?.accountId)
            assertEquals(setOf("default", "ivy"), bots.map { it.key }.toSet())
            assertTrue(unconfirmed.isEmpty() && sending.values.none { it } && answering.values.none { it })
            if (case !in setOf(PrefsQaCase.FAVORITES, PrefsQaCase.ACCOUNTS, PrefsQaCase.DEVICE)) {
                assertEquals(initialPins, savedPins)
            }
        }
        assertNotNull("The saved gateway disappeared", disk.read(account.key + "/login"))
        assertEquals(PREFS_QA_DRAFT, disk.read(account.key + "/draft/" + room)?.text("text"))
        documents?.settled()
        wire.settled()
    }
}
