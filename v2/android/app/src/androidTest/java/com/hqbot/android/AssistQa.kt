package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import org.json.JSONObject
import org.junit.Assert.*

/** Drive Home through the same signed-in workspace as the other chat instrumentation. */
internal class AssistQa(val app: ChatPrefsQaFlows, val gate: AssistQaGateway) {
    val mainDraft = app.write("Leave space for the colophon.")
    val dialog = app.dialog
    private val list = dialog and hasScrollToIndexAction()

    fun exercise(flow: AssistQa.() -> Unit) {
        home()
        flow()
        gate.settled()
        app.absent(isDialog())
        home()
        app.state {
            assertEquals("bots", nav.tab)
            assertTrue(unconfirmed.isEmpty() && sending.isEmpty() && !changing)
            assertFalse(prefs.namesOf("synced").contains("settings"))
        }
    }

    fun home() {
        app.chat(draft = mainDraft)
        app.state {
            assertEquals("rt", chat?.runtime)
            assertEquals(2L, chat?.generation)
            assertEquals("sub", chat?.subscription)
            assertEquals(app.original, selected?.key)
            assertEquals(app.accountId, api?.accountId)
        }
    }

    fun reopen() {
        gate.settled()
        val before = app.wire.resumes.size
        val local = app.state { prefs.optJSONObject("dismissedActivity") }
        val pins = app.state { savedPins.toList() }
        app.until("saved pins, draft and local dismissals") {
            val prefs = app.disk.read(app.accountId + "/prefs")
            val saved = app.disk.read(app.accountId + "/draft/" + app.original)
            saved != null && Draft.parse(saved) == mainDraft && prefs != null && prefs.namesOf("pins") == pins &&
                sameJson(local, prefs.optJSONObject("dismissedActivity"))
        }
        app.reopenMaple(mainDraft)
        home()
        assertEquals(listOf("default/room"), app.wire.resumes.drop(before))
    }

    fun action(label: String) {
        app.icon("Chat Actions")
        app.tap(hasAnyAncestor(isPopup()) and hasText(label))
    }

    fun inspect(label: String) {
        action("Inspector")
        app.waitState("conversation inspector") { nav.page == "inspector" }
        val target = hasText(label) and hasClickAction() and !dialog
        app.node(target).performScrollTo().assertIsDisplayed()
        app.tap(target)
    }

    fun backToChat() {
        Espresso.pressBack()
        home()
    }

    fun closePanel() {
        icon("Close activity")
        app.until("activity dismissed") { !app.exists(isDialog()) }
    }

    fun icon(label: String) = app.tap(dialog and hasContentDescription(label))
    fun header(label: String) = app.node(dialog and hasText(label) and !hasClickAction()).assertIsDisplayed()

    // Only the active panel owns this list. Small screens may not compose the requested row
    // until a scroll, and live replies can insert a row while the list is being searched.
    fun item(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        val scoped = dialog and matcher
        val panel = app.node(list)
        app.until(matcher.description) {
            gate.checkRequests()
            if (!app.exists(scoped)) {
                try {
                    panel.performScrollToNode(matcher)
                } catch (_: AssertionError) {
                    return@until false
                }
            }
            app.exists(scoped)
        }
        return app.ui.onNode(scoped).performScrollTo().assertIsDisplayed()
    }

    fun item(label: String) = item(hasText(label))

    fun press(label: String, before: () -> Unit = {}) {
        item(hasText(label) and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick) {
            before()
            assertTrue(it())
        }
    }

    fun event(type: String, vararg fields: Pair<String, Any?>) = app.wire.event(type, *fields)

    fun sendFrame(type: String, data: JSONObject) {
        val fields = data.keys().asSequence().map { it to data.get(it) }.toList()
        event(type, *fields.toTypedArray())
    }

    fun savedRow(id: Int, role: String, words: String, vararg extra: Pair<String, Any?>) {
        app.wire.history += obj("row_id" to id, "role" to role, "content" to words, *extra)
    }
}
