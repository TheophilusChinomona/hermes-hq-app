package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import org.junit.Assert.*

internal const val MODEL_QA_STALE =
    "These settings changed elsewhere. Your draft is still here. Reload to start from the current settings."

// Use the owning Models page if the installed directory offers a pin. The child policy editor
// has no separate tab. When all four slots are occupied, put the last tab back in its old slot.
private fun ModelQaWorkflows.visitModelsPin(): () -> Unit {
    val models = state { pages.single { it.id == "models" } }
    val visible = state { pins.dropLast(1) }
    if (!models.pinnable) {
        absent(hasContentDescription("Pin " + models.label))
        return {}
    }
    val add = "models" !in visible
    val displaced = if (add && visible.size == 4) state { pages.single { it.id == visible.last() } } else null
    if (add) {
        icon("Pin " + models.label)
        if (displaced != null) {
            icon("Unpin " + displaced.label)
            tap(hasContentDescription("Pin " + models.label))
        }
    }
    botsTab()
    chat()
    tag("tab-models")
    see("Default model · Maple")
    await(hasText("Set default") and isEnabled())
    assertEquals("models", state { nav.tab })
    return {
        if (add) {
            await(hasTestTag("tab-models")).performSemanticsAction(SemanticsActions.OnLongClick)
            tap(popup and hasText("Unpin from tab bar"))
            if (displaced != null) {
                tag("tab-more")
                if (state { nav.page != "more" }) tag("tab-more")
                icon("Settings")
                val editor = hasTestTag("settings.row.edit-tabs")
                await(hasTestTag("settings.directory")).performScrollToNode(editor)
                tap(editor)
                tap(hasContentDescription("Pin " + displaced.label))
                botsTab()
            }
        }
        assertEquals(visible, state { pins.dropLast(1) })
    }
}

// S18. Use the ordinary settings route and re-enter from Ivy's conversation via the search synonym.
internal fun ModelQaWorkflows.contextLimits() {
    settingsModels()
    val restorePin = visitModelsPin()
    tap("Model settings")
    open("Context window")
    row("Automatic", "128K tokens reported by the model").assertIsSelected()
    see("Hermes summarizes older messages at 70% of the window.")
    field("Custom token limit", "63K")
    tap("Review changes")
    absent(hasText("Save changes"))
    assertTrue(present(hasText("Enter 64K to 100M tokens, or choose Automatic.")))
    field("Custom token limit", "0.2M")
    val warning = "This exceeds the model’s reported window. Long chats may fail before Hermes can summarize them."
    see(warning)
    review("Context window · Automatic → 200K")
    see(warning)
    confirm("Save changes", "config", "info", "limit", "config", "info")
    await(hasText("Custom token limit") and hasText("200000") and hasSetTextAction())
    tap("Automatic")
    review("Context window · 200000 → Automatic")
    confirm("Save changes", "config", "info", "automatic", "config", "info")
    row("Automatic", "128K tokens reported by the model").assertIsSelected()
    leavePolicies()
    chat()
    restorePin()
    switchTo("ivy")
    enter(hasTestTag("composer"), "A separate sample note.")
    direct("Context window", "context length")
    see("Bot · Ivy")
    row("Automatic", "400K tokens reported by the model").assertIsSelected()
    see("spindle · loom")
    leavePolicies()
    chat("ivy", "A separate sample note.")
    switchTo("default")
}

// S18. Reject an owner mismatch, then retain a dirty editor and its original baseline across Back.
internal fun ModelQaWorkflows.contextConflict() {
    wire.wrongOwner(true)
    direct("Context window", "token limit")
    see("The active Bot or account changed. Reopen model settings for that Bot.")
    absent(hasText("Custom token limit"))
    wire.wrongOwner(false)
    tap("Try again")
    field("Custom token limit", "90K")
    review("Context window · Automatic → 90K")
    tap("Back to editing")
    up()
    contains("Unsaved changes · Automatic size")
    icon("Back")
    see("All pending edits in model settings will be lost.")
    inDialog("Keep editing")
    open("Context window")
    await(hasText("Custom token limit") and hasText("90K"))
    review("Context window · Automatic → 90K")
    wire.changeWindow()
    confirm("Save changes", "config", "info", result = MODEL_QA_STALE)
    absent(hasText("Saved and verified."))
    tap("Back to editing")
    icon("Reload Context window")
    inDialog("Keep editing")
    await(hasText("Custom token limit") and hasText("90K"))
    icon("Reload Context window")
    inDialog("Discard and reload")
    await(hasText("Custom token limit") and hasText("96000"))
    absent(hasText("Review changes"))

    // A positive write receipt with an unchanged readback must leave the edit recoverable.
    field("Custom token limit", "200K")
    review("Context window · 96000 → 200K")
    confirm("Save changes", "config", "info", "unapplied limit", "config", "info",
        result = "The gateway did not confirm the saved values. Reload to check what changed before trying again.")
    absent(hasText("Saved and verified."))
    tap("Back to editing")
    await(hasText("Custom token limit") and hasText("200K"))
    tap("Discard edits to context window")
    inDialog("Discard changes")
    await(hasText("Custom token limit") and hasText("96000"))
    absent(hasText("Review changes"))
    leavePolicies()
}

// S19. Check disabled choices, a post-review withdrawal, legacy reconciliation and opaque fields.
internal fun ModelQaWorkflows.fallbackChain() {
    direct("Fallback models", "failover")
    see("Older fallback")
    tap("Keep in list")
    tap("Add fallback model")
    val blocked = policyChoice("shale", "Cove")
    await(blocked and hasText("Unavailable", substring = true)).assertIsNotEnabled()
    await(dialog and hasScrollToIndexAction()).performScrollToNode(hasText("Enter model IDs"))
    tap(dialog and hasText("Enter model IDs"))
    field("Provider ID", "cove")
    field("Model ID", "shale")
    inDialog("Use these IDs")
    see("The catalog marks this model unavailable.")
    field("Model ID", "grove")
    inDialog("Use these IDs")
    row("Fallback 3", "grove · Cove")
    pick("Add fallback model", "weave", "Loom")
    icon("Move fallback 4 up")
    icon("Move fallback 3 up")
    val order = "New order\n1. fern · cove\n2. weave · loom\n3. linen · loom\n4. grove · cove"
    review(order)
    see("Remove the older fallback setting for linen · loom.")
    wire.withdrawGrove(true)
    confirm("Save changes", "options",
        result = "A selected model is unavailable for default. Reload to choose another model.")
    tap("Back to editing")
    row("Fallback 4", "grove · Cove")
    wire.withdrawGrove(false)
    review(order)
    confirm("Save changes", "options", "config", "combine", "config")
    up()
    open("Fallback models")
    row("Fallback 1", "fern · Cove")
    row("Fallback 2", "weave · Loom")
    row("Fallback 3", "Cloth · Loom")
    row("Fallback 4", "grove · Cove")
    absent(hasText("Older fallback"))
    icon("Remove fallback 3")
    review("New order\n1. fern · cove\n2. weave · loom\n3. grove · cove")
    confirm("Save changes", "config", "shorten", "config")
    row("Fallback 3", "grove · Cove")
    absent(hasText("Fallback 4"))
    leavePolicies()
}

internal fun ModelQaWorkflows.visionInheritance() {
    direct("Helper models", "auxiliary vision")
    tap("Vision")
    see("Currently resolves to cedar · Cove")
    pick("Specific model", "weave", "Loom")
    await(hasText("Summaries") and hasText("fern · cove")).assertHasNoClickAction()
    fun costReview() {
        review("Vision · Main model → weave · loom")
        see("Other helpers and the main model stay unchanged.")
        confirm("Save changes", "options", "helpers", "quote", result = "Weave costs more for exhibit photos.")
        await(hasText("Accept cost and save") and isEnabled())
    }
    costReview()
    tap("Back to editing")
    absent(hasText("Accept cost and save"))
    costReview()
    confirm("Accept cost and save", "options", "helpers", "accept", "helpers")
    row("Vision", "weave · loom")
    tap("Vision")
    see("Currently resolves to weave · Loom")
    tap("Use main model")
    review("Vision · weave · loom → Main model")
    confirm("Save changes", "helpers", "inherit", "helpers")
    row("Vision", "Main model")
    up()
    icon("Back")
    see("Default model · Maple")
    choose("grove", "cove")
    saveDefault("grove", "cove")
    botsTab()
    chat()
    direct("Helper models", "auxiliary vision")
    tap("Vision")
    see("Currently resolves to grove · Cove")
    row("Summaries", "fern · cove")
    leavePolicies()
}

internal fun ModelQaWorkflows.mixturePresets() {
    direct("Mixture of Agents", "blend aggregator")
    tap("Copy studio")
    name("Preset name", "Paper pair", "Add preset")
    row("Edit preset", "paper_pair")
    pick("Aggregator", "weave", "Loom")
    pick("Reference 1", "grove", "Cove")
    option("Default preset", "paper_pair")
    review("Default · paper_pair\nActive · paper_pair")
    contains("paper_pair · Shown\nAggregator · weave · loom\nReference 1 · grove · cove")
    val saved = "Saved and verified. Refresh model lists to see enabled presets."
    confirm("Save changes", "options", "mixture", "copy", "mixture", result = saved)
    up()
    icon("Back")
    searchModels("paper_pair")
    await(modelRow("paper_pair", "moa"))
    tap("Model settings")
    open("Mixture of Agents")
    option("Edit preset", "studio")
    tap("Delete preset studio")
    review("Delete preset · studio")
    confirm("Save changes", "mixture", "retire", "mixture", result = saved)
    see("Delete preset paper_pair").assertIsNotEnabled()
    leavePolicies()
    openPicker("cedar")
    searchModels("studio")
    see("No models found")
    choose("paper_pair", "moa")
    checkOverride(null)
    tap("Apply")
    chat()
    checkOverride(ModelChoice("paper_pair", "moa"))
}
