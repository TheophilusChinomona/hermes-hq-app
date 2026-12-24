package com.hqbot.android

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import com.hqbot.android.calls.CallOwner
import org.json.JSONObject
import org.junit.Assert.*

internal data class VoiceQaChat(
    val owner: CallOwner,
    val key: String,
    val draft: Draft,
    val messages: List<Pair<String, String>>,
    val savedPins: List<String>,
    val visiblePins: List<String>,
    val pinnedBots: List<String>,
    val pinnedChats: Set<String>,
)

/** Always resolve the current model again after a fixture restart. */
internal class VoiceQaWorkflows(
    val ui: ComposeTestRule,
    val activity: ComponentActivity,
    val wire: VoiceQaGateway,
    private val current: () -> HqModel,
    private val store: LocalStore,
    val search: (String, String) -> Unit,
    private val reload: (JSONObject?) -> Unit,
) {
    val dialog = hasAnyAncestor(isDialog())
    lateinit var original: VoiceQaChat
        private set

    fun <T> read(block: HqModel.() -> T): T = ui.runOnIdle { current().block() }

    fun await(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        try {
            ui.waitUntil(15_000) { ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty() }
        } catch (e: ComposeTimeoutException) {
            throw AssertionError("Waiting for " + matcher.description, e)
        }
        return ui.onNode(matcher)
    }

    fun click(matcher: SemanticsMatcher) {
        await(matcher and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick)
    }

    fun tap(text: String) = click(hasText(text))
    fun tag(name: String) = click(hasTestTag(name))
    fun icon(name: String) = click(hasContentDescription(name))

    fun replace(matcher: SemanticsMatcher, words: String) {
        await(matcher and hasSetTextAction() and isEnabled()).performTextReplacement(words)
        await(matcher and hasText(words))
        Espresso.closeSoftKeyboard()
    }

    fun focused() = ui.waitUntil(10_000) { ui.runOnIdle { activity.hasWindowFocus() } }

    fun inDialog(label: String) {
        click(dialog and hasText(label))
        focused()
    }

    fun toggle(label: String, on: Boolean) {
        click(hasText(label) and if (on) isOff() else isOn())
        await(hasText(label) and if (on) isOn() else isOff())
    }

    fun demo() {
        assertEquals(VoiceQaRoute.SAMPLE, wire.route)
        read {
            assertEquals(Engine.DEMO, engine)
            assertTrue(accounts.isEmpty())
            assertEquals(true, api?.demo)
            assertTrue(requireNotNull(phones.owner()).demo)
        }
    }

    fun start() {
        val sample = wire.route == VoiceQaRoute.SAMPLE
        if (sample) {
            tap("Try a sample workspace")
            tap("Otto")
            ready("Otto")
            demo()
            // A reset to the built-in tab order must be observable on the return trip.
            read {
                setVisiblePins(listOf("bots", "jobs", "sessions"))
                set("botPins", org.json.JSONArray(listOf("wren")))
            }
        }
        original = prepare(if (sample) "Otto" else "Maple", "default", if (sample) "weekly" else "room",
            "Keep  the studio sketch.")
        if (sample) {
            assertEquals(listOf("bots", "jobs", "sessions", "more"), original.visiblePins)
            assertEquals(listOf("wren"), original.pinnedBots)
            assertTrue(original.key in original.pinnedChats)
        }
    }

    fun prepare(name: String, profile: String, sid: String, words: String): VoiceQaChat {
        ready(name)
        replace(hasTestTag("composer"), words)
        val chat = snapshot()
        assertEquals(profile, chat.owner.profile)
        assertEquals(sid, chat.owner.session)
        assertEquals(wire.route == VoiceQaRoute.SAMPLE, chat.owner.demo)
        assertEquals(words, chat.draft.text)
        assertTrue(chat.messages.isNotEmpty())
        assertTrue("bots" in chat.visiblePins)
        return chat
    }

    private fun ready(name: String) {
        await(hasTestTag("chat.title") and hasText(name))
        await(hasTestTag("composer") and isEnabled())
        ui.waitUntil(15_000) {
            read {
                val ref = selected
                ref != null && nav.page == "conversation" && loading[ref.key] != true &&
                    chat?.thread?.key == ref.key && api?.profile == ref.profile && api?.accountId == account?.key &&
                    pendingPicker == null && activeMemo == null && ref.key !in transfers
            }
        }
        focused()
    }

    private fun snapshot() = read {
        val owner = requireNotNull(phones.owner())
        assertEquals(owner.account, account?.key)
        assertEquals(owner.profile, bot?.key)
        assertEquals(owner.profile, api?.profile)
        assertEquals(owner.session, chat?.thread?.sid)
        assertTrue(unconfirmed.isEmpty())
        assertTrue(sending.isEmpty())
        assertFalse(dictating)
        VoiceQaChat(owner, requireNotNull(selected).key, draft(), requireNotNull(chat).rows.map { it.role to it.text },
            savedPins.toList(), pins.toList(), prefs.namesOf("botPins").toList(),
            threads.filter { it.pinned }.map { it.key }.toSet())
    }

    fun restored(draft: Draft = original.draft) {
        ready(if (original.owner.demo) "Otto" else "Maple")
        await(hasTestTag("composer") and hasText(draft.text))
        assertEquals(original.copy(draft = draft), snapshot())
    }

    // Wait for the scoped, encrypted draft write before tearing down the model.
    // A gateway result received while away becomes visible on session.resume only.
    fun restart(arrival: JSONObject? = null) {
        check(!original.owner.demo)
        val path = original.owner.account + "/draft/" + original.key
        val before = read {
            foreground(false)
            draft()
        }
        ui.waitUntil(15_000) { store.read(path)?.let { Draft.parse(it) } == before }
        reload(arrival)
        if (arrival != null) {
            val added = arrival.getString("role") to arrival.getString("content")
            original = original.copy(messages = original.messages + added)
        }
    }

    fun unchanged() = assertEquals(original.draft, read { draft() })

    fun calls() {
        icon("Voice call")
        await(hasTestTag("calls.page"))
        await(hasText(if (original.owner.demo) "Otto · Demo" else "Maple"))
        assertEquals(original.owner, read { phones.owner() })
    }

    fun closeHistory() {
        icon("Back to voice call")
        icon("Close voice call")
        restored()
    }

    // A history row can be composed lazily after an asynchronous page load, especially
    // with a compact viewport or large type. Bound the wait and require the actual row.
    fun history(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        val page = hasAnyAncestor(hasTestTag("calls.page"))
        val list = page and hasScrollToIndexAction()
        await(list)
        try {
            ui.waitUntil(15_000) {
                try {
                    ui.onNode(list).performScrollToNode(matcher)
                    ui.onAllNodes(page and matcher).fetchSemanticsNodes().isNotEmpty()
                } catch (_: AssertionError) {
                    false
                }
            }
        } catch (e: ComposeTimeoutException) {
            throw AssertionError("Waiting for history row " + matcher.description, e)
        }
        return ui.onNode(page and matcher)
    }

    fun historyClick(matcher: SemanticsMatcher) {
        history(matcher and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick)
    }
}
