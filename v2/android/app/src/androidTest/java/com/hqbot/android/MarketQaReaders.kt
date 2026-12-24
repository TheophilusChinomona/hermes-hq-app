package com.hqbot.android

import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import org.junit.Assert.*

private const val BRAIN_ROUTE = "plugin-page.hermes-hq-gbrain"

private fun MarketQaUi.noteOwners(): Pair<String, String> {
    until { ui.runOnIdle { model().pluginIndex?.pages?.count { it.plugin == "field-notes" } == 2 } }
    return ui.runOnIdle {
        val index = checkNotNull(model().pluginIndex)
        val group = index.more.single { it.primary.plugin == "field-notes" }
        assertEquals("default", group.primary.profile)
        assertEquals(setOf("default", "ivy"), group.owners.map { it.profile }.toSet())
        assertFalse(index.pages.any { it.plugin == "sample-hidden" })
        val ivy = group.owners.single { it.profile == "ivy" }
        assertNotEquals(group.primary.destination, ivy.destination)
        group.primary.destination to ivy.destination
    }
}

private fun MarketQaUi.notes(bot: String, title: String) {
    find(hasText("@$bot") and hasContentDescription("Choose Bot"))
    find(hasContentDescription("Reload Field Notes for @$bot"))
    row("Read-only · field-notes · 1.2")
    row(title)
    row(if (bot == "default") "Two folds for Maple." else "Three folds for Ivy.")
    if (bot == "default") row("Review question in chat")
    else absent("Review question in chat")
}

internal fun MarketQaUi.dashboardOwners() {
    more()
    val (maple, ivy) = noteOwners()
    val group = directoryRow(maple)
    wire.expectNotes("default")
    activate(group)
    notes("default", "Linen swatches")
    tap("Open (1)")
    row("Notes · 1")
    absent("Past prints")

    click(hasText("@default") and hasContentDescription("Choose Bot"))
    val option = find(hasAnyAncestor(isPopup()) and hasText("@ivy") and hasClickAction())
    wire.expectNotes("ivy", mismatch = true)
    activate(option)
    row("The gateway returned unreadable or mismatched page data.")
    absent("Linen swatches")
    absent("Unverified sample")
    wire.expectNotes("ivy")
    tap("Try again")
    notes("ivy", "Cotton swatches")
    row("Notes · 2")
    absent("Linen swatches")

    pin(ivy, "Field Notes")
    icon("Back")
    find(hasTestTag("more.directory"))
    returnToChat()
    wire.expectNotes("ivy")
    openPin()
    notes("ivy", "Updated cotton swatches")
    absent("Cotton swatches")
    returnToChat()

    wire.expectNotes("default")
    search(maple, "Field Notes", "field notes @default")
    notes("default", "Linen swatches")
    absent("Updated cotton swatches")
    assertOriginalState()
}

internal fun MarketQaUi.dashboardDirectory() {
    more()
    noteOwners()
    activate(directoryRow("plugin-pages"))
    row("Field Notes", "@default · Also on @ivy · field-notes")
    row("Folio console", "Interactive dashboard")
    tap("Folio console")
    find(hasText("Interactive dashboard"))
    click(hasTestTag("plugin.open"))
    find(hasTestTag("plugin.ready"))
    click(hasText("Close dashboard"))
    find(hasTestTag("plugin.open"))
    icon("Back")
    row("Field Notes", "@default · Also on @ivy · field-notes")
    type("Search plugin pages", "@ivy")
    row("Field Notes", "@ivy · field-notes")
    absent("Folio console")
    wire.expectNotes("ivy")
    tap("Field Notes")
    notes("ivy", "Cotton swatches")
    icon("Back")
    find(hasContentDescription("Refresh plugin pages"))
    icon("Back")
    find(hasTestTag("more.directory"))
    returnToChat()
    search("plugin-pages", "Plugin pages", "installed dashboards")
    row("Field Notes", "@default · Also on @ivy · field-notes")
    assertOriginalState()
}

internal fun MarketQaUi.knowledge() {
    openWork(BRAIN_ROUTE)
    row("Maple’s print ledger")
    pin(BRAIN_ROUTE, "GBrain")
    tap("Knowledge for")
    click(hasAnyAncestor(hasTestTag("workspace.choose.ivy")) and hasClickAction())
    row("Ivy’s print ledger")
    ui.onNodeWithText("Maple’s print ledger").assertDoesNotExist()
    assertOriginalState()
    returnToChat()
    openPin()
    row("Ivy’s print ledger")
    tap("Knowledge for")
    click(hasAnyAncestor(hasTestTag("workspace.choose.default")) and hasClickAction())
    row("Maple’s print ledger")
    assertOriginalState()
    tap("Maple’s print ledger", "detail")
    row("The page changed.")
    ui.onNodeWithText("Unverified ledger").assertDoesNotExist()
    tap("Retry", "detail")
    row("Maple logged a linen print.")
    icon("Back to results")
    row("Maple’s print ledger")
    tap("Ask")
    row("Ask about shared sources")
    find(hasTestTag("search-Ask a question")).performTextReplacement("Which prints?")
    Espresso.closeSoftKeyboard()
    icon("Search knowledge", "ask")
    row("Maple’s print ledger")
    row("Shared paper guide")
    absent("Private print count")
    absent("Private ledger")

    tap("Facts")
    row("No matches")
    icon("New fact")
    val dialog = hasAnyAncestor(isDialog())
    val field = dialog and hasSetTextAction() and hasText("Fact")
    find(dialog and hasText("Save to GBrain"))
    find(dialog and hasText("Private facts stay out of Bot recall."))
    find(field).performTextReplacement("Store the linen flat.")
    Espresso.closeSoftKeyboard()
    click(dialog and hasText("Save privately"), "status", "save fact")
    item(dialog and hasText("GBrain couldn’t complete the request. Check the plugin on the gateway."))
    find(field and hasText("Store the linen flat."))
    wire.settled()
    confirm("Save privately", "status", "save fact")
    row("Store the linen flat.")
    row("Private")
    val before = wire.count("facts")
    icon("Refresh")
    until { wire.count("facts") > before }
    row("Store the linen flat.")
    row("Private")
    assertOriginalState()
}

internal fun MarketQaUi.knowledgeForIvy() {
    // With no saved selection, GBrain starts on the Bot from the active conversation.
    tab("sessions")
    val sessions = hasTestTag("sessions.directory")
    find(sessions).performScrollToNode(hasText("Plans ivy"))
    click(hasAnyAncestor(sessions) and hasText("Plans ivy"), "resume ivy")
    val saved = hasText("Saved cotton sample") and hasAnyAncestor(hasTestTag("transcript"))
    find(saved)
    val text = "Keep Ivy’s sample separate."
    find(hasTestTag("composer") and isEnabled()).performTextReplacement(text)
    Espresso.closeSoftKeyboard()
    fun ivy() = ui.runOnIdle {
        assertEquals("ivy", model().selected?.profile)
        assertEquals("side", model().selected?.sid)
        assertEquals("ivy", model().api?.profile)
        assertEquals(text, model().draft().text)
    }
    ivy()
    search(BRAIN_ROUTE, "GBrain", "knowledge base")
    row("Ivy’s print ledger")
    tap("Ivy’s print ledger", "detail")
    row("Ivy logged a cotton print.")
    ivy()
    tab("sessions")
    find(hasTestTag("composer") and hasText(text))
    find(saved)
    ivy()
    returnToChat()
}

internal fun MarketQaUi.readOnlyKnowledge() {
    search("gateway", "Gateways", "Gateways")
    tap("Read-only gateway")
    click(hasText("Use read-only"))
    until { ui.runOnIdle { model().readOnly && model().online && !model().switching } }
    returnToChat()
    find(hasTestTag("gateway.readOnlyBanner"))
    search(BRAIN_ROUTE, "GBrain", "GBrain")
    find(hasTestTag("gateway.readOnlyBanner") and hasText("Read-only · ", substring = true))
    row("GBrain isn’t ready")
    row("Read-only · Ask the gateway owner to install GBrain and initialize its database for this Bot.")
    ui.onNodeWithText("Check plugin").assertDoesNotExist()
    val before = wire.count("status")
    tap("Retry", "status")
    until { wire.count("status") > before }
    row("GBrain isn’t ready")
    ui.onNodeWithContentDescription("New fact").assertDoesNotExist()
    ui.runOnIdle { assertTrue(checkNotNull(model().api).readOnly) }
    assertOriginalState()
}
