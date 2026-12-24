package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*

internal class PrefsQaFlags(
    val unread: MutableMap<String, Boolean>,
    val pinned: MutableMap<String, Boolean>,
    val active: MutableMap<String, Long>,
    val edits: List<JSONObject>,
)

private fun HqModel.side(owner: String) = threads.single { it.profile == owner && it.sid == "side" }

internal fun PrefsQaUi.offlineSessionFlags() {
    offlineLaunch()
    tab("sessions")
    await(hasText("Plans ivy")).assertExists()
    tap(hasContentDescription("Filter and Sort"))
    tap("Mark all as read", scroll = true)
    until("both explicit offline read markers") { model { prefs.child(OFFLINE_FLAGS).length() == 2 } }
    // The session action sheet isn't part of the staged source. Exercise the same
    // pin handler in the open Sessions page without opening either matching ID.
    model {
        pinChat(side("ivy"), true)
        assertTrue(isPinned(side("ivy")))
        assertFalse(isPinned(side("default")))
    }
    persisted { it.child(OFFLINE_FLAGS).length() == 3 }
    assertTrue(flags.edits.isEmpty())
    offlineLaunch()
    model {
        assertFalse(side("default").unread || side("ivy").unread)
        assertTrue(isPinned(side("ivy")))
        assertFalse(isPinned(side("default")))
    }
    // The other client received a new reply on Maple. Its read marker is now stale.
    flags.active["default"] = 1_800_000_240L
    reconnect()
    until("only Ivy acknowledged both changes") {
        flags.edits.size == 2 && model {
            prefs.child(OFFLINE_FLAGS).length() == 0 && side("default").unread &&
                !side("ivy").unread && side("ivy").pinned
        }
    }
    assertTrue(flags.edits.all { it.text("profile") == "ivy" && it.optInt("expected_revision") == 17 })
    assertEquals(2, flags.edits.map { it.getString("request_id") }.distinct().size)
    assertTrue(flags.edits.single { it.has("pinned") }.getBoolean("pinned"))
    assertFalse(flags.edits.single { it.has("unread") }.getBoolean("unread"))
    assertEquals(true, flags.unread["default"])
    assertEquals(false, flags.unread["ivy"])
    assertEquals(true, flags.pinned["ivy"])
    ui.onNodeWithTag("tab-dot-sessions", useUnmergedTree = true).assertExists()
    ui.onNodeWithTag("tab-sessions").assert(SemanticsMatcher.expectValue(
        androidx.compose.ui.semantics.SemanticsProperties.StateDescription, "1 new"))

    // A later peer change must replace a consumed local marker, even after relaunch.
    flags.unread["ivy"] = true
    flags.pinned["ivy"] = false
    persisted { saved ->
        val ivy = threadKey("ivy", "side")
        saved.child(OFFLINE_FLAGS).length() == 0 && !saved.child("chatPins").has(ivy) &&
            !saved.child("read").has(ivy) && !saved.child("read").has(threadKey("default", "side"))
    }
    restart()
    model {
        assertTrue(side("ivy").unread && side("default").unread)
        assertFalse(isPinned(side("ivy")) || isPinned(side("default")))
        assertEquals(0, prefs.child(OFFLINE_FLAGS).length())
    }
    assertEquals(2, flags.edits.size)
    assertTrue(wire.writes().isEmpty())
}

internal fun PrefsQaUi.botOrderAndHiddenFiles() {
    val obsolete = "default\u001f/Studio/Old.pdf"
    val restored = "ivy\u001f/Studio/Sketch.pdf"
    val local = "default\u001f/Studio/Proof.pdf"
    val peer = "ivy\u001f/Studio/Proof.pdf"
    val legacy = "local-only-old-reference"
    val roster = obj("pinOrder" to JSONArray(listOf("default")),
        "rowOrder" to JSONArray(listOf("default", "ivy")), "newerLayout" to "stacked")
    wire.peer("bots", roster)
    wire.peer("hidden", JSONArray(listOf(obsolete, restored)))
    model { setScoped("library", "hidden", JSONArray(listOf(legacy))) }
    syncPage()
    enable(SharedDoc.BOTS, cancelFirst = true)
    enable(SharedDoc.HIDDEN)
    assertTrue(wire.writes().isEmpty())
    model {
        assertEquals(listOf("default"), prefs.namesOf("botPins"))
        assertEquals(listOf(legacy, obsolete, restored), prefs.child("library").namesOf("hidden"))
    }

    // Both clients unhide a different file and hide the same path under different Bots.
    // The peer also unpins Maple while Android adds Ivy and reverses the manual order.
    wire.race("bots", roster.copyObject().put("pinOrder", JSONArray()))
    wire.race("hidden", JSONArray(listOf(restored, peer)))
    model {
        saveBotOrder(listOf("default", "ivy"), listOf("ivy", "default"))
        setScoped("library", "hidden", JSONArray(listOf(legacy, obsolete, local)))
    }
    until("rebased order and hidden paths") { wire.writes().size == 4 && model { sync?.busy == false } }
    val expected = listOf("bots", "hidden").flatMap {
        listOf(PrefsQaAttempt(it, 7, false), PrefsQaAttempt(it, 8, true))
    }
    assertEquals(expected, wire.writes())
    val finalRoster = wire.data("bots")
    assertEquals(listOf("ivy"), finalRoster.namesOf("pinOrder"))
    assertEquals(listOf("ivy", "default"), finalRoster.namesOf("rowOrder"))
    assertEquals("stacked", finalRoster.text("newerLayout"))
    assertTrue(prefsQaEqual(wire.envelope("hidden").get("data"), JSONArray(listOf(peer, local))))
    syncNow()
    assertEquals(expected, wire.writes())
    model {
        assertEquals(listOf("ivy"), prefs.namesOf("botPins"))
        assertEquals(listOf("ivy", "default"), prefs.namesOf("rowOrder"))
        assertEquals(listOf(legacy, peer, local), prefs.child("library").namesOf("hidden"))
        assertEquals(initialPins, savedPins)
    }
    openMaple()
    tap(hasContentDescription("Back"))
    await(hasTestTag("bot.face.ivy")).assertExists()
}
