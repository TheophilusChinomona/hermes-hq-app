package com.hqbot.android

import androidx.compose.ui.test.*
import org.junit.Assert.*

internal fun IdentityQaFlows.compareAgainstIvy() {
    wire.inspect { comparison = IdentityQaComparison.WRONG_BOT }
    search("Compare Bots", "compare profiles")
    page("compare-bots")
    see("Compare with Maple · @default")
    val searchField = hasTestTag("search-Find another Bot")
    for (excluded in listOf("@default", "@herald")) {
        replace(await(searchField), excluded)
        see("No matches")
    }
    replace(await(searchField), "@ivy")
    tap(hasTestTag("compare.choose.ivy"))
    see("This Bot changed. Choose it again.")
    ui.onNodeWithTag("compare.profiles").assertDoesNotExist()
    assertEquals(1, wire.described("ivy"))
    assertEquals(0, wire.projectsRead("ivy"))
    checkOwner()

    // A wrong owner on projects.list degrades only the folder cell. The remaining
    // columns still have to be attributed correctly on both compact and wide screens.
    wire.inspect { comparison = IdentityQaComparison.WRONG_FOLDERS }
    tap("Retry")
    val table = hasTestTag("compare.profiles")
    val list = hasAnyAncestor(table) and hasScrollToIndexAction()
    fun cell(name: String, id: String, value: String) {
        val scoped = hasContentDescription("@$id, $value") or hasText("$name · @$id")
        item(list, hasText(value) and scoped).assertExists()
    }
    fun pair(maple: String, ivy: String) {
        cell("Maple", "default", maple)
        cell("Ivy", "ivy", ivy)
    }
    await(table).assertExists()
    pair("Collects studio plans.", "Catalogues the prints.")
    pair("maple-mini", "ink-pro")
    pair("leaves", "paper")
    pair("Planning", "Inking\nPrinting")
    pair("Calendar", "Images")
    pair("None", "Ink archive")
    pair("/Studio/Plans", "Unavailable")
    assertEquals(1, wire.projectsRead("ivy"))
    val mapleReads = wire.described("default")
    val ivyReads = wire.described("ivy")
    val mapleFolders = wire.projectsRead("default")
    wire.inspect { comparison = IdentityQaComparison.CURRENT }
    activate(item(list, button("Refresh comparison")))
    until("fresh descriptions and scoped project lists from both sockets") {
        wire.described("default") == mapleReads + 1 && wire.described("ivy") == ivyReads + 1 &&
            wire.projectsRead("default") == mapleFolders + 1 && wire.projectsRead("ivy") == 2
    }
    pair("/Studio/Plans", "/Studio/Ink\n/Studio/Prints")
    tap("Choose another Bot")
    await(searchField and hasText("@ivy")).assertExists()
    icon("Back")
    page("profiles")
    returnFromTab()
    assertEquals(0, wire.resumed("ivy"))
    wire.assertWrites()
}
