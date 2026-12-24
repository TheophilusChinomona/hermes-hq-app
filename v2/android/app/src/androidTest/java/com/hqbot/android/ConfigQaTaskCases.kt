package com.hqbot.android

import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import org.junit.Assert.*

private fun ConfigQaUi.sharedList(readBefore: Int) {
    until { wire.taskReads() > readBefore }
    await(hasTestTag("tasks.view") and hasText("Today"))
    val row = hasTestTag("task-row-mount")
    await(hasTestTag("tasks.list")).performScrollToNode(row)
    await(hasAnyAncestor(row) and hasText("Mount the paper swatches") and hasText("Print room")).assertIsDisplayed()
    await(hasAnyAncestor(row) and hasContentDescription("Complete Mount the paper swatches")).assertIsEnabled()
    retained()
}

private fun ConfigQaUi.pinSharedList() {
    more()
    val row = hasTestTag("more-row-tasks")
    await(hasTestTag("more.directory")).performScrollToNode(row)
    val before = wire.taskReads()
    tap(row)
    sharedList(before)
    pinTasks()
}

private fun ConfigQaUi.checkPinnedList() {
    val before = wire.taskReads()
    tab("tasks")
    sharedList(before)
}

private fun ConfigQaUi.taskVisibility(visible: Boolean, local: Boolean = true) {
    until { wire.settled() && present(hasTestTag("tab-tasks")) == visible }
    ui.runOnIdle {
        assertEquals(visible, model.pages.any { it.id == "tasks" })
        assertEquals(visible, "tasks" in model.pins)
        assertTrue("tasks" in model.savedPins)
        assertEquals(local, model.prefs.optBoolean("showTasks", true))
    }
    retained()
}

private fun ConfigQaUi.sharedReview(action: String) {
    await(hasText("Tasks for all Bots") and hasClickAction() and isEnabled()).performScrollTo().activate()
    await(dialog and hasText(action) and hasClickAction())
    wire.verify()
}

internal fun ConfigQaUi.sharedTasks() {
    pinSharedList()
    settings("workspace", "Workspace & Tasks")
    sharedReview("Turn off Tasks")
    confirm("Cancel")
    taskVisibility(true)
    sharedReview("Turn off Tasks")
    wire.expectTasks(false)
    confirm("Turn off Tasks")
    taskVisibility(false)
    restart()
    chat()
    taskVisibility(false)

    // Search for a work-only alias while off. Settings must remain searchable.
    more()
    val field = hasTestTag("search-Search pages and settings")
    if (!present(field)) tap(hasContentDescription("Search pages and settings"))
    replace(await(field), "todos reminders")
    await(hasText("No matches"))
    ui.onNode(hasText("Tasks") and hasClickAction() and !hasSetTextAction()).assertDoesNotExist()
    find("Tasks for all Bots", "gateway task tools")
    Espresso.closeSoftKeyboard()
    sharedReview("Turn on Tasks")
    wire.expectTasks(true)
    confirm("Turn on Tasks")
    taskVisibility(true)
    checkPinnedList()
    find("Tasks", "todos reminders")
    Espresso.closeSoftKeyboard()
    await(hasTestTag("tasks.list")).performScrollToNode(hasTestTag("task-row-mount"))
    await(hasText("Mount the paper swatches") and hasAnyAncestor(hasTestTag("task-row-mount")))
}

internal fun ConfigQaUi.rejectedTasks() {
    pinSharedList()
    find("Tasks for all Bots", "gateway task tools")
    Espresso.closeSoftKeyboard()
    sharedReview("Turn off Tasks")
    wire.expectTasks(false, refused = true)
    confirm("Turn off Tasks")
    taskVisibility(true)
    // A 503 leaves delivery uncertain. First re-read the switch without
    // resending the PUT. Only a second tap should open a fresh review.
    val retry = hasText("Tasks for all Bots") and hasText("Couldn’t verify the setting. Tap to check again.")
    await(retry and hasClickAction()).performScrollTo().activate()
    until { ui.runOnIdle { !model.taskSwitch.failed && model.taskSwitch.state?.enabled == true } }
    wire.verify()
    sharedReview("Turn off Tasks")
    confirm("Cancel")
    checkPinnedList()
    settings("workspace", "Workspace & Tasks")
    sharedReview("Turn off Tasks")
    confirm("Cancel")
    val local = hasText("Show Tasks") and hasClickAction()
    await(local).performScrollTo().activate()
    taskVisibility(false, local = false)
    await(local).performScrollTo().activate()
    taskVisibility(true)
    checkPinnedList()
}
