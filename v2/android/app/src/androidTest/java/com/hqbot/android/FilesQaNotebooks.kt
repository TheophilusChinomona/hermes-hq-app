package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import com.hqbot.android.FilesQaDocuments.BOOK
import com.hqbot.android.FilesQaDocuments.CUT
import com.hqbot.android.FilesQaDocuments.DAMAGED
import com.hqbot.android.FilesQaDocuments.HOME
import com.hqbot.android.FilesQaDocuments.START

internal fun FilesQaWorkflows.notes() {
    reads.folder(HOME)
    page("Files", "documents")
    reads.folder("$HOME/Guides")
    tap(hasText("Guides"), entries)
    icon("Search Files")
    search("start")
    reads.notebook(START)
    tap(hasText("Start.md"), entries)
    val paragraphs = hasScrollToIndexAction() and hasAnyAncestor(hasTestTag("notebooks.note"))
    show(hasText("Outside the folder"), paragraphs).assertHasNoClickAction()
    reads.folder(HOME)
    reads.folder("$HOME/Plans")
    tap(hasText("Unavailable shortcut"), paragraphs)
    show("This note isn’t available in the original working folder.")
    reads.done()
    icon("Dismiss message")

    reads.folder(HOME)
    reads.folder("$HOME/Plans")
    reads.file(CUT, "stat")
    reads.file(START, "stat")
    reads.notebook(CUT)
    tap(hasText("Mounting instructions") and hasText("Plans/Cut list.md#brass-rings"), paragraphs)
    // No test-side scrolling here. The fragment must land past 36 unrelated paragraphs.
    show("Brass rings").assertIsDisplayed()
    show("Use four clips per frame.")
    val excerpt = "Cut list.md\n\nBrass rings\nUse four clips per frame."
    fun review() {
        tap(hasText("Review excerpt") or hasContentDescription("Review excerpt"))
        show(dialog and hasText(excerpt))
        originalIntact()
    }
    review()
    dialogButton("Cancel")
    review()
    reads.file(CUT, "stat", edited = true)
    dialogButton("Add to draft")
    show("This file changed. Reopen it from Files.")
    originalIntact()

    reads.notebook(START)
    back()
    show(hasText("Mounting instructions"), paragraphs)
    systemBack()
    show(hasTestTag("library.search") and hasText("start"))
    show(hasText("Start.md"), entries)
    systemBack()
    gone(hasTestTag("library.search"))
    systemBack()
    show(hasText(HOME) and hasText("Chat folder"), entries)
}

internal fun FilesQaWorkflows.sheets() {
    reads.folder(HOME)
    more("files")
    reads.notebook(DAMAGED)
    tap(hasText("Partial.xlsx"), entries)
    show("No workbook preview")
    show(hasContentDescription("Save a copy")).assertIsEnabled()
    ui.onNodeWithTag("notebooks.workbook").assertDoesNotExist()
    back()

    reads.notebook(BOOK)
    tap(hasText("Orders.xlsx"), entries)
    show(hasTestTag("notebooks.workbook"))
    show("East wall")
    icon("Sheet, Packing")
    option("Supplies")
    show(hasContentDescription("Sheet, Supplies"))
    show("3 rows · 2 columns · Saved values")
    val first = SemanticsMatcher("first displayed body row") {
        SemanticsProperties.CollectionItemInfo in it.config &&
            it.config[SemanticsProperties.CollectionItemInfo].rowIndex == 1
    }
    val cached = hasContentDescription("B3, Units, 3")
    val large = hasContentDescription("B2, Units, 12")
    show(large and first)
    tap("Units")
    show(cached and first)
    ui.onNode(hasText("9+9", substring = true)).assertDoesNotExist()
    copy("Item\tUnits\nSmall clips\t3\nPaper\t7\nLarge clips\t12") {
        icon("Table actions")
        option("Copy table")
    }
    tap("Units")
    show(large and first)
    icon("Clear sort")
    gone(hasContentDescription("Clear sort"))
    icon("Filter rows")
    enter(hasText("Filter rows") and hasSetTextAction(), "small CLIPS")
    show("1 of 3 rows · 2 columns · Saved values")
    show(cached and first)
    ui.onNode(large).assertDoesNotExist()
    copy("Item\tUnits\nSmall clips\t3") {
        icon("Table actions")
        option("Copy filtered rows")
    }
    copy("3") {
        tap(cached)
        dialogButton("Copy cell")
    }
    val excerpt = "Orders.xlsx · Supplies · B3 · Units\n\n3"
    fun review() {
        tap(cached)
        show(dialog and hasText("Cell B3"))
        show(dialog and hasText("Copy cell")).assertIsEnabled()
        tap(dialog and hasText("Review excerpt"))
        show(dialog and hasText(excerpt))
        originalIntact()
    }
    review()
    dialogButton("Cancel")
    review()
    reads.file(BOOK, "stat")
    dialogButton("Add to draft")
    reviewedAppend(excerpt)
}
