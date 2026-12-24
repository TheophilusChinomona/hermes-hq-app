package com.hqbot.android

import androidx.compose.ui.test.*
import org.junit.Assert.*

internal fun ModelQaWorkflows.saveDefault(id: String, provider: String, cancelFirst: Boolean = false) {
    fun prompt() {
        tap("Set default")
        await(dialog and hasText("Change Bot default?"))
        await(dialog and hasText("Use $id for Maple across devices on this gateway."))
        wire.verify()
    }
    prompt()
    if (cancelFirst) {
        inDialog("Cancel")
        until("cancelled default review") { !present(isDialog()) }
        see("Current · cedar")
        assertEquals("cedar", state { bot?.model })
        assertTrue(state { prefs.namesOf("modelRecent").isEmpty() })
        prompt()
    }
    wire.expect("$id default", "roster")
    inDialog("Set default")
    until("refreshed Maple default") {
        state { bot?.model == id && bot?.provider == provider && !refreshing && nav.page != "models" }
    }
    wire.verify()
    checkOverride(null)
    assertEquals("$provider/$id", state { prefs.namesOf("modelRecent").first() })
}

// S16. Both primary chats have the same stored ID. A new chat has no runtime until Send.
internal fun ModelQaWorkflows.defaultAndOverrides() {
    tag("chat.title")
    tap("Brain")
    row("Default model", "Cedar")
    assertEquals("cedar", state { bot?.model })
    tap("Default model")
    see("Applies to Maple only. A chat can still switch to its own model.")
    choose("fern", "cove")
    tap("Set default")
    await(dialog and hasText("Use fern for Maple across devices on this gateway."))
    wire.expect("fern review")
    inDialog("Set default")
    see("The gateway requires additional review. The Bot default was not changed.")
    wire.verify()
    see("Current · cedar")
    checkOverride(null)
    assertTrue(state { prefs.namesOf("modelRecent").isEmpty() })
    choose("weave", "loom")
    saveDefault("weave", "loom", cancelFirst = true)
    botsTab()
    chat()

    openPicker("weave")
    choose("grove", "cove")
    tap("High")
    see("Current · weave")
    checkOverride(null)
    tap("Apply")
    chat()
    val override = ModelChoice("grove", "cove", "high")
    checkOverride(override)

    icon("Chat Actions")
    tap(popup and hasText("New Chat"))
    until("empty new Maple chat") {
        state { selected?.fresh == true && selected?.profile == "default" && draft().empty &&
            chat?.runtime == "" && selected?.let { loading[it.key] != true } == true }
    }
    openPicker("weave")
    searchModels("weave")
    await(modelRow("weave", "loom") and hasContentDescription("Selected"))
    checkOverride(override)
    dismissPicker()

    switchTo("ivy")
    val ivyDraft = "Leave the thread count here."
    enter(hasTestTag("composer"), ivyDraft)
    chat("ivy", ivyDraft)
    openPicker("spindle", "Ivy")
    searchModels("cedar")
    see("No models found")
    checkOverride(override)
    dismissPicker()
    switchTo("default")
    chat()
    openPicker("grove")
    await(hasText("High") and isSelected())
    tap("Use Bot default")
    chat()
    checkOverride(null)
    openPicker("weave")
    dismissPicker()
    assertEquals(ivyDraft, state { drafts[threadKey("ivy", "room")]?.text })
}

// S17. Exercise the real local store. A favorite is not an Apply, even from a filtered list.
internal fun ModelQaWorkflows.favoritesAndSlowCatalog() {
    openPicker("cedar")
    for (name in listOf("grove", "weave")) {
        searchModels(name)
        icon("Favorite $name")
        see("Current · cedar")
        checkOverride(null)
    }
    assertEquals(listOf("cove/grove", "loom/weave"), state { prefs.namesOf("modelStars") })
    searchModels("ve")
    tap("Favorites")
    icon("Provider filter")
    tap(popup and hasText("loom"))
    await(search and hasText("ve"))
    await(modelRow("weave", "loom"))
    absent(modelRow("grove", "cove"))
    searchModels("grove")
    see("No models found")
    searchModels("ve")
    tap(modelRow("weave", "loom"))
    tap("Low")
    tap("Apply")
    chat()
    checkOverride(ModelChoice("weave", "loom", "low"))
    openPicker("weave")
    await(hasText("Low") and isSelected())
    choose("grove", "cove")
    tap("High")
    tap("Apply")
    chat()
    val chosen = ModelChoice("grove", "cove", "high")
    checkOverride(chosen)
    openPicker("grove")
    tap("Favorites")
    choose("weave", "loom")
    tap("Low")
    tap("Apply")
    chat()
    checkOverride(ModelChoice("weave", "loom", "low"))
    openPicker("weave")
    tap("Recent")
    choose("grove", "cove")
    tap("High")
    tap("Apply")
    chat()
    checkOverride(chosen)
    relaunch()

    val gate = wire.delayCatalog()
    try {
        openPicker("grove", ready = false)
        until("held catalog") { gate.arrived.count == 0L }
        see("Apply").assertIsNotEnabled()
        see("Prices").assertIsNotEnabled()
        checkOverride(chosen)
    } finally {
        gate.release.countDown()
    }
    await(hasText("Apply") and isEnabled())
    await(hasText("High") and isSelected())
    tap("Recent")
    assertEquals(listOf("cove/grove", "loom/weave"), state { prefs.namesOf("modelRecent") })
    searchModels("weave")
    await(modelRow("weave", "loom"))
    tap("Favorites")
    icon("Favorite weave")
    see("No models found")
    searchModels("grove")
    icon("Favorite grove")
    see("No models found")
    assertTrue(state { prefs.namesOf("modelStars").isEmpty() })
    tap("Recent")
    await(modelRow("grove", "cove"))
    dismissPicker()
    checkOverride(chosen)
    relaunch()
    openPicker("grove")
    tap("Favorites")
    see("No models found")
    dismissPicker()
    checkOverride(chosen)
}

private fun ModelQaWorkflows.editMenu() {
    tap("Provider label")
    name("Display name", "Paper Studio", "Use name")
    tap("Rename grove")
    name("Display name", "Paper sketch", "Use name")
    tap("Show shale")
    tap("Show cedar")
    review("cove::grove · Original name → Paper sketch", "Save menus")
    see("cove · Original name → Paper Studio")
    see("Hide · cove::shale")
    see("Hide · cove::cedar")
}

// S25. A conflict at the actual compare-and-set takes a fresh draft and a fresh review.
internal fun ModelQaWorkflows.revisionedMenu() {
    direct("Provider and model menus", "curate")
    editMenu()
    confirm("Save menus", "profiles", "profiles", "menu conflict", result = MODEL_QA_STALE)
    tap("Back to editing")
    row("Provider label", "Paper Studio")
    icon("Reload Provider and model menus")
    inDialog("Discard and reload")
    row("Provider label", "Cove")
    editMenu()
    confirm("Save menus", "profiles", "profiles", "menus", "profiles", "profiles")
    await(hasText("Show cedar") and isOff())
    leavePolicies()
    relaunch()
    openPicker("cedar")
    searchModels("cedar")
    await(modelRow("cedar", "Paper Studio") and hasContentDescription("Selected"))
    searchModels("shale")
    see("No models found")
    searchModels("Silk")
    await(modelRow("Silk", "loom · weave"))
    choose("Paper sketch", "Paper Studio · grove")
    checkOverride(null)
    dismissPicker()
    chat()
    settingsModels()
    choose("Paper sketch", "Paper Studio · grove")
    saveDefault("grove", "cove")
    botsTab()
    chat()
    openPicker("Paper sketch")
    searchModels("cedar")
    see("No models found")
    dismissPicker()
}

// S25. An absent revisions object is different from a supported, empty revision map.
internal fun ModelQaWorkflows.unversionedMenus() {
    wire.omitRevisions()
    direct("Provider and model menus", "visibility curate")
    see("This gateway does not provide preference revisions. These settings are read-only.")
    row("Visible provider", "Cove")
    absent(hasText("Provider label") or hasText("Show provider") or hasText("Rename grove"))
    option("Provider to customize", "Loom · loom")
    row("Cloth", "linen · Shown")
    absent(hasText("Review changes") or hasText("Add model ID"))
    leavePolicies()
    openPicker("cedar")
    searchModels("Cloth")
    await(modelRow("Cloth", "loom · linen"))
    dismissPicker()
    checkOverride(null)
}
