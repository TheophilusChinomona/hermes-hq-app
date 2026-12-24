package com.hqbot.android.viewer

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class WatchInputTest {
    private val control = ControlGate(Control.Held, 4L)
    private val stamp = InputTarget(4L, "map", 100, 200)

    private fun state(field: String? = "text", box: JSONObject? = null): WatchState {
        val row = JSONObject().put("id", "map").put("title", "Fixture")
        val held = JSONObject().put("state", "person").put("mine", true).put("epoch", 4)
        return watchState(JSONObject().put("tabs", JSONArray().put(row)).put("tab", "map")
            .put("control", held).put("field", field?.let { JSONObject().put("focus", it) }).put("dialog", box))
    }

    private fun box(kind: String) = JSONObject().put("id", 15).put("kind", kind).put("site", "loft.example.test")

    @Test fun typedTextRequiresACurrentControlEpochTabAndOrdinaryField() {
        val entry = WatchEntry.Insert("New proof 🌷")
        val row = state("search")
        val packet = requireNotNull(control.browserEntry(row, stamp, entry))
        assertEquals(setOf("type", "text", "epoch"), packet.keys().asSequence().toSet())
        assertEquals("text", packet.get("type"))
        assertEquals(entry.value, packet.get("text"))
        assertEquals(4L, packet.getLong("epoch"))
        assertNull(control.browserEntry(row, stamp.copy(tab = "other"), entry))
        assertNull(control.browserEntry(row, stamp.copy(epoch = 5L), entry))
        assertNull(control.browserEntry(row.copy(mine = false), stamp, entry))
        assertNull(control.browserEntry(row.copy(tabs = emptyList()), stamp, entry))
        for (phase in Control.entries - Control.Held)
            assertNull(ControlGate(phase, 4L).browserEntry(row, stamp, entry))
    }

    @Test fun ordinaryKeysAreAllowlistedAndSelectionRequiresAFocusedField() {
        for (key in WatchKey.entries)
            assertEquals(key.name, control.browserEntry(state(), stamp, WatchEntry.Key(key))?.get("key"))
        assertEquals("select_all", control.browserEntry(state(), stamp, WatchEntry.SelectAll)?.get("type"))
        assertNull(control.browserEntry(state(null), stamp, WatchEntry.SelectAll))
        assertNull(control.browserEntry(state(null), stamp, WatchEntry.Insert("No field")))
    }

    @Test fun protectedAndUnknownFieldsStopEvenAnExistingGrant() {
        for (kind in listOf("password", "email", "username", "code", "new-kind")) {
            val status = state(kind)
            assertTrue(status.inputBlocked)
            assertNull(control.browserEntry(status, stamp, WatchEntry.Insert("No")))
            assertNull(control.browserEntry(status, stamp, WatchEntry.Key(WatchKey.Home)))
            assertTrue(runCatching { control.observe(status) }.isFailure)
        }
    }

    @Test fun oversizedMalformedAndControlTextIsNeverSent() {
        for (bad in listOf("", "x".repeat(4097), "文".repeat(3000), "text\u0000", "\uD830")) {
            assertNull(control.browserEntry(state(), stamp, WatchEntry.Insert(bad)))
        }
        assertTrue(watchTextAllowed("🌷".repeat(2048)))
    }

    @Test fun aPageQuestionBlocksPointerAndKeysUntilAnswered() {
        val row = state(null, box("prompt").put("defaultText", "Draft"))
        val question = requireNotNull(row.dialog)
        assertEquals("Draft", question.initial)
        assertEquals(Control.Held, control.observe(row).phase)
        assertNull(control.browserInput(row, stamp.tab, ManualAction.Click, Fraction(.2f, .2f)))
        assertNull(control.browserEntry(row, stamp, WatchEntry.Key(WatchKey.End)))
        val reply = WatchEntry.Answer(question, true, "Willow")
        val packet = requireNotNull(control.browserEntry(row, stamp, reply))
        assertEquals("answer", packet.get("type"))
        assertEquals(15L, packet.getLong("id"))
        assertTrue(packet.getBoolean("accept"))
        assertEquals("Willow", packet.get("text"))
        assertNull(control.browserEntry(state(), stamp, reply))
        assertNull(control.browserEntry(row.copy(dialog = question.copy(id = 16)), stamp, reply))
        assertNull(control.browserEntry(row, stamp, reply.copy(accept = false)))
        assertNull(control.browserEntry(row, stamp, reply.copy(text = null)))
        assertNull(control.browserEntry(row, stamp, reply.copy(text = "\u0001")))
        assertFalse(control.browserEntry(row, stamp, WatchEntry.Answer(question, false))!!.getBoolean("accept"))
    }

    @Test fun closedOrInvalidAccountChoosersNeverRenumberOptions() {
        val choices = JSONArray().put(JSONObject().put("name", "Maple")).put(JSONObject().put("name", "Ivy"))
        val row = state(null, box("accounts").put("accounts", choices))
        val question = requireNotNull(row.dialog)
        assertEquals(listOf("Maple", "Ivy"), question.accounts)
        val reply = WatchEntry.Answer(question, true, account = 1)
        assertEquals(1, control.browserEntry(row, stamp, reply)?.get("account"))
        assertNull(control.browserEntry(row, stamp, reply.copy(account = 2)))
        assertNull(control.browserEntry(row, stamp, reply.copy(account = null)))
        assertNull(control.browserEntry(row, stamp, reply.copy(accept = false)))
        for (malformed in listOf(JSONArray().put(false), choices.put(JSONObject()), JSONArray()))
            assertTrue(state(null, box("accounts").put("accounts", malformed)).inputBlocked)
    }

    @Test fun unsupportedDialogsAndMixedPayloadsKeepTheInputGateClosed() {
        assertTrue(state(null, box("unknown")).inputBlocked)
        assertTrue(state(null, box("prompt").put("id", -1)).inputBlocked)
        assertTrue(state("code", box("confirm")).inputBlocked)
        for (kind in listOf("alert", "confirm", "leave", "signin", "signin_error")) {
            val data = state(null, box(kind))
            val answer = WatchEntry.Answer(requireNotNull(data.dialog), true)
            assertNotNull(control.browserEntry(data, stamp, answer))
            assertNull(control.browserEntry(data, stamp, answer.copy(account = 0)))
            assertNull(control.browserEntry(data, stamp, answer.copy(text = "wrong")))
        }
    }
}
