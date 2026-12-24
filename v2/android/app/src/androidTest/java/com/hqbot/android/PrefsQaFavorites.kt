package com.hqbot.android

import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import org.json.JSONArray
import org.junit.Assert.*

private fun shortcut(key: String, title: String, text: String) = obj(
    "id" to key, "name" to title, "kind" to "send", "bot" to "default", "message" to text,
    "symbol" to "paperplane.fill", "color" to "indigo", "wide" to true, "short" to false, "size" to "wide",
)

internal fun PrefsQaUi.favoriteRebase() {
    val removed = shortcut("qa-old", "Old schedule", "Keep the old schedule")
    val shared = shortcut("qa-map", "Studio map", "Draw a studio map")
    val local = shortcut("qa-new", "Count frames", "Count both frame sizes")
    val remote = shortcut("qa-lamp", "Lamp sketch", "Sketch the floor lamp")
    val home = obj("id" to "main", "name" to "Home", "symbol" to "house.fill")
    val page = obj("id" to "prints", "name" to "Prints", "symbol" to "star.fill")
    wire.peer("favorites", obj("tiles" to JSONArray().put(removed).put(shared), "pages" to JSONArray().put(home)))
    model {
        setVisiblePins(listOf("bots", "sessions"))
        setScoped("saved", "local-card", PREFS_QA_PRIVATE)
    }
    syncPage()
    enable(SharedDoc.FAVORITES, cancelFirst = true)
    assertTrue(wire.writes().isEmpty())
    wire.race("favorites", obj("tiles" to JSONArray().put(shared).put(remote), "pages" to JSONArray().put(home).put(page)))
    model {
        val board = prefs.getJSONObject("quickBoard").copyObject()
        assertEquals(listOf("qa-old", "qa-map"), board.rows("tiles").map { it.text("id") })
        board.getJSONArray("tiles").put(local)
        saveFavorites(board)
    }
    until("concurrent Favorite and page edits") {
        wire.writes().size == 2 && model { sync?.busy == false && sync?.status == "Up to date" }
    }
    val expected = listOf("qa-map", "qa-lamp", "qa-new")
    val data = wire.data("favorites")
    assertEquals(expected, data.rows("tiles").map { it.text("id") })
    assertEquals(listOf("main", "prints"), data.rows("pages").map { it.text("id") })
    assertEquals(setOf("tiles", "pages"), data.keys().asSequence().toSet())
    assertEquals("Sketch the floor lamp", data.rows("tiles")[1].text("message"))
    assertEquals(expected, model { prefs.child("quickBoard").rows("tiles").map { it.text("id") } })
    assertTrue(model { prefs.child("saved").text("local-card") == PREFS_QA_PRIVATE })
    syncNow()
    assertEquals(listOf(PrefsQaAttempt("favorites", 7, false), PrefsQaAttempt("favorites", 8, true)), wire.writes())

    more()
    val entry = hasTestTag("more-row-quick-actions")
    await(hasTestTag("more.directory")).performScrollToNode(entry)
    tap(entry)
    await(hasTestTag("quick-actions.grid")).assertExists()
    tap(hasContentDescription("Pin Favorites"))
    openMaple()
    tab("quick-actions")
    val tile = hasTestTag("quick.tile.qa-lamp")
    await(hasTestTag("quick-actions.grid")).performScrollToNode(tile)
    await(tile).assertExists()
    tap("Lamp sketch")
    await(hasText("Review action")).assertExists()
    await(hasText("Sketch the floor lamp")).assertExists()
    assertEquals(PREFS_QA_DRAFT, model { draft().text })
    Espresso.pressBack()
    until("dismissed the review") { !visible(hasText("Review action")) }
    openMaple()
    search("Favorites", "quick actions")
    await(hasTestTag("quick-actions.grid")).performScrollToNode(hasTestTag("quick.tile.qa-new"))
    await(hasTestTag("quick.tile.qa-new")).assertExists()
    assertEquals(listOf("bots", "sessions", "quick-actions"), model { savedPins })
    assertEquals("quick-actions", model { nav.page })
}

internal fun PrefsQaUi.separateAccounts() {
    val pins = listOf("bots", "sessions", "tasks")
    model {
        setVisiblePins(pins)
        setScoped("saved", "card", "North shelf")
    }
    appearance("Dark")
    syncPage()
    enable(SharedDoc.SETTINGS)
    val snapshot = wire.envelope("settings")
    val before = wire.writes()
    assertEquals(listOf(PrefsQaAttempt("settings", 0, true)), wire.writes())
    persisted { it.child("syncBase").has("settings") }
    // This second authenticated loopback has the same account label, Bot and chat ID.
    // Profile discovery also reads profiles.list. Without opt-in, settings must never be
    // merged into local preferences or written back to the peer.
    wire.disable("settings")
    val other = secondAccount()
    assertNotEquals(account.key, other.key)
    assertEquals(account.accountLabel, other.accountLabel)
    model {
        assertEquals(room, selected?.key)
        assertTrue(draft().empty)
        assertTrue(prefs.namesOf("synced").isEmpty())
        assertFalse(prefs.has("syncBase") || prefs.has("theme") || prefs.has("saved"))
        assertEquals(initialPins, savedPins)
    }
    val south = "Keep the second gallery draft"
    setDraft(south)
    appearance("Light")
    tap("Reduce motion", scroll = true)
    model { setScoped("saved", "card", "South shelf") }
    persisted { it.text("theme") == "light" && it.child("saved").text("card") == "South shelf" }
    syncPage()
    await(hasText("Select a category to sync.")).assertExists()
    assertEquals(before, wire.writes())
    model {
        assertTrue(sync?.status.isNullOrEmpty() && sync?.busy != true)
        assertFalse(prefs.has("syncBase"))
    }
    assertTrue(prefsQaEqual(wire.envelope("settings"), snapshot))

    fun switchTo(target: Account) {
        settings("gateway")
        tap(hasText(target.accountLabel + " · " + target.displayAddress), scroll = true)
        until("saved gateway reopened") { model { account?.key == target.key && online && !switching } }
    }
    wire.permit("settings")
    switchTo(account)
    openMaple()
    until("first gateway sync restored") { model { sync?.status == "Up to date" } }
    model {
        assertEquals("dark", prefs.text("theme"))
        assertFalse(prefs.optBoolean("reduceMotion"))
        assertEquals("North shelf", prefs.child("saved").text("card"))
        assertEquals(listOf("settings"), prefs.namesOf("synced"))
        assertEquals(pins, savedPins)
    }
    val previousWrites = wire.writes()
    wire.disable("settings")
    switchTo(other)
    openMaple(south)
    model {
        assertTrue(prefs.getBoolean("reduceMotion"))
        assertEquals("light", prefs.text("theme"))
        assertEquals("South shelf", prefs.child("saved").text("card"))
        assertFalse(prefs.has("syncBase"))
        assertEquals(initialPins, savedPins)
    }
    assertEquals(previousWrites, wire.writes())
    assertTrue(model { sync?.status.isNullOrEmpty() && sync?.busy != true })
    assertTrue(prefsQaEqual(wire.envelope("settings"), snapshot))
    wire.permit("settings")
    switchTo(account)
    until("primary stable after second return") { model { sync?.status == "Up to date" } }
    assertEquals(1, wire.writes().size)
    assertTrue(prefsQaEqual(wire.envelope("settings"), snapshot))
}
