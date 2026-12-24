package com.hqbot.android

import androidx.compose.ui.test.*
import org.junit.Assert.*

private fun ModelQaWorkflows.reviewTileModels() {
    see("2 active · 0 paused")
    absent(hasText("Also Maple · default"))
    row("Model for this job", "spindle · Loom")
    pick("Default model", "grove", "Cove")
    pick("Fallback model", "weave", "Loom")
    review("Default · grove · cove\nFallback · weave · loom", "Apply to 2 jobs")
    see("Maple print · default · proof\nGateway default\nBot default → grove · cove\nFallback · weave · loom")
    see("Ivy print · ivy · proof\nTile override\nspindle · loom → spindle · loom\nFallback · weave · loom")
}

private fun ModelQaWorkflows.updateTiles(operation: String, button: String) {
    val steps = buildList {
        if (operation == "models") addAll(listOf("options", "ivy options"))
        // Revalidate the two documents, then check each same-ID job before and after its one edit.
        addAll(listOf("profiles", "jobs/default", "jobs/ivy", "profiles"))
        for (owner in listOf("default", "ivy")) {
            addAll(listOf("profiles", "jobs/$owner", "$operation/$owner", "jobs/$owner"))
        }
        if (operation == "models") addAll(listOf("jobs/default", "jobs/ivy", "profiles", "tile choices", "profiles"))
        addAll(listOf("profiles", "jobs/default", "jobs/ivy"))
    }
    confirm(button, *steps.toTypedArray(), result = "Saved and verified. 2 jobs updated.")
}

// S22. Pin revisions guard the whole batch, including the first scheduler mutation.
internal fun ModelQaWorkflows.tileJobs() {
    wire.linkJobs()
    direct("Tile models", "dashboard schedule")
    tap(hasText("Model for this job") and hasText("spindle · Loom"))
    await(policyChoice("spindle", "Loom") and isSelected())
    enter(dialog and hasText("Search names and IDs"), "cedar")
    val empty = hasText("No matching models. Change the filter or enter the IDs.")
    await(dialog and hasScrollToIndexAction()).performScrollToNode(empty)
    await(dialog and empty)
    tap(dialog and hasContentDescription("Back"))
    until("Ivy picker dismissed") { !present(isDialog()) }
    absent(hasText("Review changes"))
    reviewTileModels()
    wire.revisePins()
    confirm("Apply to 2 jobs", "options", "ivy options", "profiles", "jobs/default", "jobs/ivy",
        result = MODEL_QA_STALE)
    tap("Back to editing")
    icon("Reload Tile models")
    inDialog("Discard and reload")
    reviewTileModels()
    updateTiles("models", "Apply to 2 jobs")
    see("Current model · grove · cove")
    see("Current model · spindle · loom")
    ui.onAllNodesWithText("Current fallbacks · weave · loom").assertCountEquals(2)
    tap("Pause all Tile updates (2)")
    tap("Cancel schedule change")
    see("2 active · 0 paused")
    tap("Pause all Tile updates (2)")
    review("Pause 2 scheduled jobs. Work already running can finish.", "Pause updates")
    updateTiles("pause", "Pause updates")
    see("0 active · 2 paused")
    tap("Resume all Tile updates (2)")
    review("Resume 2 scheduled jobs. Future updates may incur model costs.", "Resume updates")
    updateTiles("resume", "Resume updates")
    see("2 active · 0 paused")
    row("Model for this job", "spindle · Loom")
    row("Fallback model", "weave · Loom")
    leavePolicies()
}

// S23. Make a saved backend disappear. Recovery must not change the Bot's model routes.
internal fun ModelQaWorkflows.backendRecovery() {
    direct("Subagent backend")
    tap("Model routes")
    review("Backend · Default → Model routes")
    confirm("Save changes", "routing", "route backend", "routing")
    wire.disableBackend()
    icon("Reload Subagent backend")
    see("The selected backend is unavailable. Choose Default to restore delegated work.")
    row("Model routes", "Unavailable · The sample router is offline.").assertIsNotEnabled()
    tap("Default")
    review("Backend · Model routes → Default")
    confirm("Save changes", "routing", "default backend", "routing")
    see("Current backend · Default")
    up()
    open("Subagent defaults")
    row("Subagent model", "Follow parent").assertHasClickAction()
    field("Concurrent subagents", "0")
    tap("Review changes")
    assertTrue(present(hasText("Concurrent subagents needs a whole number of at least 1.")))
    absent(hasText("Save changes"))
    field("Concurrent subagents", "3")
    field("Maximum depth", "4")
    tap("Inherit MCP tools")
    review("Concurrent subagents · 3")
    see("Maximum depth · 4")
    see("Inherit MCP tools · Off")
    confirm("Save changes", "config", "children", "config")
    await(hasText("Inherit MCP tools") and isOff())
    await(hasText("Maximum depth") and hasText("4") and hasSetTextAction())
    leavePolicies()
}

private fun ModelQaWorkflows.addRoute(route: String, description: String, id: String) {
    tap("Add model route")
    name("Route name", route, "Add")
    field("When to use this route", description)
    pick("Route model", id, "Cove")
}

// S24. Exercise both editors. A preset name or success receipt alone cannot establish restoration.
internal fun ModelQaWorkflows.savedRoutes() {
    direct("Model routes", "subagent model by task")
    addRoute("ink", "Draft exhibit cards.", "grove")
    option("Reasoning effort", "High")
    option("Speed", "Fast")
    tap("Inherit fallbacks")
    pick("Add fallback model", "weave", "Loom")
    addRoute("paper", "Check printed labels.", "fern")
    absent(hasText("Reasoning effort"))
    tap("Speed")
    await(dialog and hasText("Normal"))
    absent(dialog and hasText("Fast"))
    inDialog("Cancel")
    option("Default route", "ink")
    review("Default route · ink")
    see("1. ink · grove · cove\nDraft exhibit cards.\nhigh\nfast\n1. weave · loom")
    see("2. paper · fern · cove\nCheck printed labels.\nInherit fallbacks")
    confirm("Save changes", "options", "routing", "two routes", "routing")
    up()
    open("Routing presets")
    tap("Save as a new preset")
    name("Preset name", "PrintDesk", "Continue")
    review("Save PrintDesk with the current model routes.\nink · paper", "Save preset")
    confirm("Save preset", "routing", "presets", "store preset", "routing", "presets")
    see("PrintDesk · Active")
    up()
    open("Model routes")
    tap("paper")
    icon("Remove route paper")
    review("Remove route · paper")
    confirm("Save changes", "routing", "one route", "routing")
    up()
    open("Routing presets")
    tap("Apply PrintDesk")
    review("Apply PrintDesk and replace this Bot’s current model routes. The plugin does not preview the saved models.",
        "Apply preset")
    confirm("Apply preset", "routing", "presets", "apply preset", "routing", "presets")
    see("Apply PrintDesk").assertIsNotEnabled()
    up()
    open("Model routes")
    row("ink", "Default · grove · Cove").assertIsSelected()
    row("paper", "fern · Cove")
    row("Speed", "Fast")
    row("Reasoning effort", "High")
    row("Fallback 1", "weave · Loom")
    up()
    open("Subagent backend")
    see("Current backend · Default")
    leavePolicies()
}
