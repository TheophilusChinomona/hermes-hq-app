package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import java.util.Base64

private const val FIRST = "a0000000-0000-4000-8000-000000000001"
private const val SECOND = "a0000000-0000-4000-8000-000000000002"
private const val THIRD = "a0000000-0000-4000-8000-000000000003"
private const val FOURTH = "a0000000-0000-4000-8000-000000000004"

private fun field(value: Any, at: Long = 1_761_000_000_000L) = obj("at" to at, "v" to value)
private fun look(mode: String) = obj(
    "hqn.appearance" to field(obj("s" to mode)),
    "hqn.theme.highContrast" to field(obj("b" to true)),
    "hqn.workingRing" to field(obj("b" to true)),
)

private fun prompt(id: String, title: String, words: String, updated: Long = 780_000_000L) =
    obj("id" to id, "text" to words, "title" to title, "updated" to updated)

private fun library(vararg rows: JSONObject, at: Long = 1_761_000_000_000L): JSONObject {
    fun blob(data: JSONArray) = obj("d" to Base64.getEncoder().encodeToString(data.toString().toByteArray()))
    val corrections = JSONArray().put(obj("heard" to "framed", "meant" to "frame"))
    return obj(PREFS_QA_PROMPTS to field(blob(JSONArray(rows.toList())), at),
        "hq.voice.wordFixes" to field(blob(corrections)))
}

private fun JSONObject.prompts(): JSONArray {
    val encoded = getJSONObject(PREFS_QA_PROMPTS).getJSONObject("v").getString("d")
    return JSONArray(Base64.getDecoder().decode(encoded).toString(Charsets.UTF_8))
}

private fun PrefsQaUi.showLibraryItem(title: String, text: String) {
    openMaple()
    tap(hasContentDescription("Add to message"))
    tap("Prompt library")
    val item = hasText(title, substring = true) or hasText(text, substring = true)
    until("synced prompt in the composer library") { visible(item) }
    tap(hasContentDescription("Back") and hasAnyAncestor(hasAnyDescendant(hasText("Prompt library"))))
    until("library closed without inserting") { !visible(item) }
}

internal fun PrefsQaUi.offlineLookAndPrompt() {
    val first = prompt(FIRST, "Lighting", "List the lamp colors")
    val second = prompt(SECOND, "Framing", "Compare the two wood samples")
    wire.peer("settings", look("light"))
    wire.peer("library", library(first))
    model { set("scale", 1.12) }
    syncPage(searchFirst = true)
    enable(SharedDoc.SETTINGS)
    enable(SharedDoc.LIBRARY, cancelFirst = true)
    persisted { it.child("syncBase").has("library") && it.text("theme") == "light" }
    assertTrue(wire.writes().isEmpty())

    offlineLaunch()
    appearance("Dark")
    tap("Reduce motion", scroll = true)
    persisted { it.text("theme") == "dark" && it.optBoolean("reduceMotion") }
    val tablet = library(second, first, at = 1_761_000_000_010L)
    wire.peer("library", tablet)
    // A second cold launch must recover the pending look, not a newly generated default.
    offlineLaunch()
    syncPage()
    await(hasText("Waiting for a connection.")).assertExists()
    assertTrue(wire.writes().isEmpty())
    assertEquals("dark", model { prefs.text("theme") })
    reconnect()
    until("theme uploaded and tablet prompt downloaded") {
        model { sync?.status == "Up to date" && prefs.rows("snippets").size == 2 }
    }
    val settings = wire.data("settings")
    assertEquals("dark", settings.child("hqn.appearance").child("v").text("s"))
    assertTrue(prefsQaEqual(settings.get("hqn.workingRing"), look("light").get("hqn.workingRing")))
    assertFalse(settings.has("scale") || settings.has("pins") || settings.has("reduceMotion"))
    assertTrue(prefsQaEqual(wire.data("library"), tablet))
    model {
        assertEquals(listOf(SECOND, FIRST), prefs.rows("snippets").map { it.text("id") })
        assertEquals("dark", prefs.text("theme"))
        assertTrue(prefs.getBoolean("reduceMotion") && prefs.getBoolean("contrast"))
        assertEquals(1.12, prefs.getDouble("scale"), 0.001)
        assertEquals(initialPins, savedPins)
    }
    syncNow()
    assertEquals(listOf(PrefsQaAttempt("settings", 7, true)), wire.writes())
    showLibraryItem("Framing", "Compare the two wood samples")
}

internal fun PrefsQaUi.appearanceTombstone() {
    wire.peer("settings", look("light"))
    syncPage()
    enable(SharedDoc.SETTINGS, cancelFirst = true)
    val changes = (1L..4L).map { turn ->
        val stamp = 1_761_000_000_000L + turn
        look("light")
            .put("hqn.theme.highContrast", field(JSONObject.NULL, stamp))
            .put("hqn.theme.plainReplies", field(obj("b" to true), stamp))
            .put("hqn.workingRing", field(obj("b" to (turn % 2L != 0L)), stamp))
    }
    wire.race("settings", *changes.toTypedArray())
    appearance("Dark")
    syncPage()
    await(hasText("The shared copy changed while saving", substring = true)).assertExists()
    val rejected = (7L..10L).map { PrefsQaAttempt("settings", it, false) }
    assertEquals(rejected, wire.writes())
    assertTrue(prefsQaEqual(wire.data("settings"), changes.last()))
    model {
        assertEquals("dark", prefs.text("theme"))
        assertEquals("light", prefs.child("syncBase").child("settings").text("hqn.appearance"))
        assertTrue(prefs.getBoolean("contrast"))
    }
    syncNow()
    val written = wire.data("settings")
    assertEquals("dark", written.child("hqn.appearance").child("v").text("s"))
    for (key in listOf("hqn.theme.highContrast", "hqn.theme.plainReplies", "hqn.workingRing")) {
        assertTrue("Peer field changed", prefsQaEqual(written.get(key), changes.last().get(key)))
    }
    model {
        assertFalse(prefs.has("contrast"))
        assertTrue(prefs.getBoolean("plainReplies"))
    }
    syncNow()
    assertEquals(rejected + PrefsQaAttempt("settings", 11, true), wire.writes())
    tap("Appearance and chat", scroll = true)
    wire.disable("settings")
    await(hasText("Select a category to sync.")).assertExists()
    appearance("Light")
    persisted { it.text("theme") == "light" && it.namesOf("synced").isEmpty() }
    val writes = wire.writes()
    val base = model { prefs.child("syncBase").copyObject() }
    restart()
    // Cold start reads profiles for Bot metadata independently of preference sync.
    assertEquals(writes, wire.writes())
    assertTrue(model { sync?.status.isNullOrEmpty() && sync?.busy != true &&
        prefs.namesOf("synced").isEmpty() && prefsQaEqual(base, prefs.child("syncBase")) })
    assertEquals("light", model { prefs.text("theme") })
    assertTrue(prefsQaEqual(written, wire.data("settings")))
}

internal fun PrefsQaUi.promptRecovery() {
    val old = prompt(FIRST, "Walking diagram", "Sketch the route")
    val gone = prompt(SECOND, "Steps", "Count the steps")
    val local = prompt(THIRD, "Labels", "Number the labels")
    val remote = prompt(FOURTH, "Lamp list", "Arrange the lamps by size")
    val amended = prompt(FIRST, "Walking diagram", "Draw both routes", 780_000_001L)
    val original = library(old, gone)
    wire.peer("library", original)
    syncPage()
    enable(SharedDoc.LIBRARY)
    wire.peer("library", original.copyObject().put(PREFS_QA_PROMPTS, field(obj("d" to "%not-a-library%"))))
    syncNow("can’t sync these preferences safely")
    assertTrue(wire.writes().isEmpty())
    model {
        assertTrue(prefsQaEqual(prefs.get("snippets"), original.prompts()))
        assertTrue(prefsQaEqual(prefs.child("syncBase").child("library").get(PREFS_QA_PROMPTS), original.prompts()))
    }
    wire.peer("library", library(amended, gone, at = 1_761_000_000_010L))
    wire.race("library", library(amended, remote, at = 1_761_000_000_020L))
    model {
        // This is the integrated Favorites editor callback. The local star is not portable.
        val snippets = JSONArray().put(old).put(gone).put(local.copyObject().put("favorite", true))
        saveFavorites(prefs.child("quickBoard").copyObject().put(com.hqbot.android.quick.LIBRARY, snippets))
    }
    until("prompt conflict and retry") {
        wire.writes().size == 2 && model { sync?.status == "Up to date" && sync?.busy == false }
    }
    val merged = wire.data("library")
    val rows = JSONArray().put(amended).put(remote).put(local)
    assertTrue(prefsQaEqual(merged.prompts(), rows))
    assertTrue(prefsQaEqual(merged.get("hq.voice.wordFixes"), original.get("hq.voice.wordFixes")))
    assertTrue(prefsQaEqual(model { prefs.get("snippets") }, rows))
    syncNow()
    assertEquals(listOf(PrefsQaAttempt("library", 9, false), PrefsQaAttempt("library", 10, true)), wire.writes())
    showLibraryItem("Walking diagram", "Draw both routes")
}
