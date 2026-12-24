package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import org.junit.Assert.*

/** Use the same Home and account store after every reconstruction. Never retain the old model. */
internal class DeliverQaUi(
    val ui: ComposeTestRule,
    val wire: DeliverQaGateway,
    val disk: LocalStore,
    private val current: () -> HqModel,
    private val reopenAccount: () -> Unit,
    val findWorkspace: (String, String) -> Unit,
) {
    val owner = read { checkNotNull(account).key }
    val maple = threadKey("default", "room")
    val ivy = threadKey("ivy", "room")
    val composer = hasTestTag("composer") and isEnabled()
    val inDialog = hasAnyAncestor(isDialog())
    val inChat = hasAnyAncestor(hasTestTag("transcript"))
    private val tabs = listOf("bots", "sessions", "files", "jobs")

    fun exercise(workflow: DeliverQaUi.() -> Unit) {
        read {
            setVisiblePins(tabs)
            set(BUSY_SETTING, ReplyMode.QUEUE.wire)
            set("reduceMotion", true)
        }
        chat()
        workflow()
        settled()
        chat()
        read {
            assertTrue(sending.isEmpty() && reviewing.isEmpty() && answering.isEmpty() && !changing)
            assertTrue(unconfirmed.isEmpty() && drafts.values.none { it.uncertain })
            assertTrue(chats.values.all { it.queue.isEmpty() && !it.held && it.questions.isEmpty() })
            assertNull(activeQuestion)
            assertNull(pendingPicker)
        }
    }

    fun <T> read(block: HqModel.() -> T): T = ui.runOnIdle { current().block() }

    fun until(label: String, ready: () -> Boolean) {
        try {
            ui.waitUntil(15_000) { wire.checkRequests(); ready() }
        } catch (e: ComposeTimeoutException) {
            wire.checkRequests()
            val where = read { listOf(link, nav.page, selected?.profile, selected?.sid, chat?.generation) }
            throw AssertionError("Waiting for $label at $where with outstanding calls ${wire.outstanding()}", e)
        }
    }

    fun state(label: String, ready: HqModel.() -> Boolean) = until(label) { read(ready) }

    fun settled() {
        until("reviewed gateway exchanges") { wire.settled() }
        state("completed actions") {
            sending.isEmpty() && reviewing.isEmpty() && answering.isEmpty() && loading.isEmpty() && !changing
        }
    }

    fun node(match: SemanticsMatcher): SemanticsNodeInteraction {
        until(match.description) { ui.onAllNodes(match).fetchSemanticsNodes().size == 1 }
        return ui.onNode(match)
    }

    fun gone(match: SemanticsMatcher) {
        until("dismissal of " + match.description) { ui.onAllNodes(match).fetchSemanticsNodes().isEmpty() }
    }

    fun tap(match: SemanticsMatcher) {
        node(match and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick)
    }

    fun tap(label: String) = tap(hasText(label) and !hasSetTextAction())
    fun button(label: String) = tap(inDialog and hasText(label))
    fun review(title: String) = hasAnyAncestor(isDialog() and hasAnyDescendant(hasText(title)))

    fun replace(match: SemanticsMatcher, words: String) {
        node(match and hasSetTextAction() and isEnabled()).performTextReplacement(words)
        Espresso.closeSoftKeyboard()
    }

    fun write(words: String): Draft {
        replace(composer, words)
        return read { draft() }.also { assertEquals(words, it.text) }
    }

    fun tab(id: String) {
        Espresso.closeSoftKeyboard()
        tap(hasTestTag("tab-$id"))
        state("$id tab") { nav.tab == id }
    }

    fun bot(profile: String) {
        if (read { nav.tab != "bots" }) tab("bots")
        if (read { nav.page != "bots" }) tab("bots")
        state("Bot list") { nav.page == "bots" }
        tap(if (profile == "ivy") "Ivy" else "Maple")
        chat(profile)
    }

    fun chat(profile: String = "default", draft: Draft? = null) {
        val key = threadKey(profile, "room")
        state("live conversation for $profile") {
            online && !refreshing && nav.page == "conversation" && selected?.key == key &&
                chat?.thread?.key == key && chat?.runtime == "rt" && api?.profile == profile &&
                loading[key] != true && sending[key] != true && !changing && (draft == null || this.draft() == draft)
        }
        val name = if (profile == "ivy") "Ivy" else "Maple"
        val field = node(composer and hasContentDescription("Message $name"))
        if (draft != null) {
            assertEquals(draft, read { this.draft() })
            if (draft.text.isNotEmpty()) field.assertTextContains(draft.text)
        }
        read {
            assertEquals(owner, account?.key)
            assertEquals(owner, api?.accountId)
            assertTrue((api as HermesGateway).authority && currentGateway(checkNotNull(api)))
            assertEquals(wire.subscription(profile), chat!!.subscription)
            assertEquals(name, bot?.name)
            assertEquals(tabs, savedPins)
            assertEquals(tabs + "more", pins)
            assertTrue(isPinned(threads.single { it.profile == "default" && it.sid == "side" }))
            assertFalse(isPinned(threads.single { it.profile == "ivy" && it.sid == "side" }))
        }
    }

    fun offline() {
        state("disconnected conversation") {
            link == LinkState.OFFLINE && !refreshing && sending.isEmpty() && loading.isEmpty() &&
                chat?.runtime == "" && chat?.questions?.isEmpty() == true && activeQuestion == null
        }
        node(hasText("Retry") and hasClickAction())
    }

    fun reconnect() {
        // Hold every automatic ticket request until the Retry control is activated.
        node(hasText("Retry") and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick) {
            wire.reconnect()
            assertTrue(it())
        }
        chat()
    }

    fun saved() {
        val edits = read { drafts.toMap() }
        fun identity(item: PendingSend) = item.id to Triple(item.thread.key, item.admission, item.draft)
        val pending = read { unconfirmed.values.associate(::identity) }
        until("durable drafts and submission IDs") {
            disk.read("$owner/prefs")?.namesOf("pins") == tabs &&
                disk.read("$owner/history/$maple") != null &&
                PendingSend.list(disk.read("$owner/unconfirmed")).associate(::identity) == pending &&
                edits.all { (key, draft) ->
                    val stored = disk.read("$owner/draft/$key")?.let(Draft::parse)
                    if (draft.empty) stored == null else stored == draft
                }
        }
    }

    fun reopen(blocked: Boolean = false) {
        settled()
        saved()
        val prior = read { chat?.subscription }
        Espresso.closeSoftKeyboard()
        reopenAccount()
        state("restored account") {
            !refreshing && nav.page == "bots" && bots.any { it.key == "default" } &&
                (if (blocked) link == LinkState.OFFLINE else online)
        }
        assertEquals(owner, read { account?.key })
        tap("Maple")
        if (blocked) offline() else {
            chat()
            assertNotEquals(prior, read { chat?.subscription })
        }
    }

    /** Include the stores read on reopen and the durable alert routes, even when Android
     * does not grant permission to display a system notification. */
    fun privateOnly(vararg markers: String) {
        saved()
        val keys = listOf("prefs", "roster", "alerts", "unconfirmed", "history/$maple", "draft/$maple",
            "history/$ivy", "draft/$ivy")
        for (key in keys) {
            val record = disk.read("$owner/$key")?.toString() ?: continue
            assertFalse("Private request data in $key", markers.any { it in record })
        }
        read {
            assertTrue(chats.values.flatMap { it.rows }.none { row -> markers.any { it in row.text } })
            assertTrue(drafts.values.none { draft -> markers.any { it in draft.text } })
        }
    }
}
