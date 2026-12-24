package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*

/** Native-shaped records, independent of the Android editor's defaults and migration code. */
internal fun quickQaTile(id: String, kind: String, name: String, vararg data: Pair<String, Any?>) =
    obj("id" to id, "kind" to kind, "name" to name, "wide" to true,
        "symbol" to "star.fill", "color" to "indigo", *data)

private fun QuickQaFlows.folded() {
    reveal(tile("section"))
    await(inside("section", SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Collapsed")))
    // Check the entire lazy list. An off-screen card alone isn't evidence of collapse.
    val found = try {
        ui.onNode(grid).performScrollToNode(tile("desk"))
        true
    } catch (error: AssertionError) {
        if ("No node found that matches" !in error.message.orEmpty()) throw error
        false
    }
    assertFalse("Desk still appears under a collapsed section", found)
    reveal(tile("favorite-sessions"))
}

internal fun QuickQaFlows.legacyLayout() {
    seed(
        quickQaTile("section", "section", "My tools"),
        quickQaTile("desk", "bot-card", "Desk", "bot" to "default"),
        quickQaTile("other", "open-chat", "Press room", "bot" to "ivy", "pageId" to "proofs"),
        quickQaTile("pulse", "gateway-status", "Signal"),
        quickQaTile("next", "section", "Destinations"),
        quickQaTile("old-jobs", "page", "My jobs", "page" to "jobs"),
        quickQaTile("retired", "page", "Old Favorites", "page" to "favorites"),
        extra = obj("pages" to JSONArray().put(obj("id" to "main", "name" to "Home"))
            .put(obj("id" to "proofs", "name" to "Proofs")),
            "hqn.favorites" to JSONArray(listOf("jobs", "sessions", "favorites", "sessions")))
    )
    more()
    pin()
    reveal(tile("favorite-sessions"))
    optionsFor("desk", "Desk")
    menu("Resize")
    menu("Large")
    assertEquals("large", record("desk").text("size"))
    assertFalse(board().has("hqn.favorites"))
    option("Edit Favorites")
    reveal(hasContentDescription("Move Signal up"))
    icon("Move Signal up")
    // Reordering replaces just this page's slots, leaving the interleaved page in place.
    val order = listOf("section", "pulse", "other", "desk", "next", "old-jobs", "favorite-sessions")
    assertEquals(order, board().rows("tiles").map { it.text("id") })
    button("Done")
    open("section", "My tools")
    folded()
    relaunch()
    fromPin()
    folded()
    assertEquals(order, board().rows("tiles").map { it.text("id") })
    assertTrue(record("section").getBoolean("collapsed"))
    assertEquals("large", record("desk").text("size"))
    option("Search Favorites")
    enter(hasText("Search all Favorites"), "Desk")
    await(inside("desk", hasText("Desk") and hasText("Home")))
    enter(hasText("Search all Favorites"), "Press room")
    await(inside("other", hasText("Press room") and hasText("Proofs")))
    icon("Close search")
    await(hasText("Home") and isSelected())
    open("section", "My tools")
    reveal(tile("desk"))
    assertFalse(record("section").optBoolean("collapsed"))
    returnToMaple()
    search()
    reveal(tile("old-jobs"))
    assertEquals("sessions", record("favorite-sessions").text("page"))
    returnToMaple()
    wire.verify()
}

internal fun QuickQaFlows.personalPage() {
    fromComposer(personal = true)
    val personal = "personal-default"
    val starting = board().rows("tiles").filter { it.text("pageId") == personal }
    assertEquals(personal, board().text("currentPage"))
    assertEquals(listOf("bot-card", "inline-ask", "new-chat", "prompt", "tasks", "job-card"),
        starting.map { it.text("kind") })
    assertTrue(starting.all { it.text("bot") == "default" })
    val brief = starting.single { it.text("kind") == "prompt" }.text("id")

    tag("quick-actions.add")
    enter(hasText("Find an action or card"), "Quick Ask")
    tag("quick.add.quick-ask")
    formTap(hasText("Bot") and hasText("@default"))
    menu("@ivy")
    enter(hasTestTag("quick.setup.name"), "Paper colors")
    formTap(hasText("Use only on this gateway") and isOff())
    button("Add")
    favorites()
    val saved = board().rows("tiles").single { it.text("name") == "Paper colors" }
    assertEquals("ivy", saved.text("bot"))
    assertEquals(account, saved.text("gatewayId"))
    assertEquals(personal, saved.text("pageId"))
    val id = saved.getString("id")
    edit(id, "Paper colors")
    enter(hasTestTag("quick.setup.name"), "Unsaved label")
    icon("Close Edit action")
    confirm("Cancel")
    await(hasTestTag("quick.setup.name") and hasText("Unsaved label"))
    icon("Close Edit action")
    confirm("Discard")
    assertTrue(sameJson(saved, record(id)))

    optionsFor(brief, "Daily brief")
    menu("Remove")
    await(dialog and hasText("Remove Daily brief?"))
    confirm("Cancel")
    reveal(tile(brief))
    optionsFor(brief, "Daily brief")
    menu("Remove")
    confirm("Remove")
    val edited = board()
    assertTrue(edited.rows("tiles").none { it.text("id") == brief })
    relaunch()
    fromComposer(personal = true)
    assertTrue("Opening Personal page recreated a deleted shortcut", sameJson(edited, board()))
    open(id, "Paper colors")
    await(hasText("Ask ivy"))
    await(hasText("@ivy"))
    icon("Close Ask ivy")
    returnToMaple()
    wire.verify()
}

internal fun QuickQaFlows.repairAfterConflict() {
    val foreign = quickQaTile("away", "open-chat", "Other studio title", "bot" to "ivy",
        "gatewayId" to "another-fixture")
    seed(quickQaTile("repair", "open-chat", "Drawing desk", "bot" to "absent"), foreign)
    more()
    await(inside("repair", hasText("This Bot is unavailable. Choose another in Edit.")))
    reveal(tile("away"))
    await(inside("away", hasText("Another gateway")))
    ui.onNodeWithText("Other studio title", useUnmergedTree = true).assertDoesNotExist()
    option("This gateway only")
    await(hasText("Nothing on Home"))
    button("Show all gateways")
    open("repair", "Drawing desk")
    menu("Edit")
    enter(hasTestTag("quick.setup.name"), "My local label")
    // Deliver another client's newer record while the editor is dirty.
    val newer = board()
    newer.getJSONArray("tiles").getJSONObject(0).put("name", "New drawing desk")
    read { saveFavorites(newer) }
    await(hasText("This action changed or was removed. Reopen the latest copy."))
    await(hasText("Save") and hasClickAction()).assertIsNotEnabled()
    icon("Close Edit action")
    confirm("Discard")
    edit("repair", "New drawing desk")
    formTap(hasText("Bot") and hasText("Unavailable"))
    menu("@ivy")
    button("Save")
    favorites()
    assertEquals("ivy", record("repair").text("bot"))
    assertEquals("New drawing desk", record("repair").text("name"))
    assertTrue(sameJson(foreign, record("away")))
    relaunch()
    search()
    open("repair", "New drawing desk")
    ivyChat()
    await(hasText("Saved paper note"))
    returnToMaple()
    wire.verify()
}
