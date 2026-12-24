package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import org.junit.Assert.*

internal fun ConfigQaUi.chatBehavior() {
    agent()
    section("Chat")
    val changes = listOf(
        ConfigQaEdit("display.personality", "Personality", "helpful", "concise", menu = true),
        ConfigQaEdit("timezone", "Time zone", "UTC", "Etc/GMT+2"),
        ConfigQaEdit("display.show_reasoning", "Show reasoning", false, true),
        ConfigQaEdit("agent.clarify_timeout", "Question timeout", 90, 0),
        ConfigQaEdit("agent.image_input_mode", "Image attachments", "auto", "native", menu = true),
    )
    stage(*changes.toTypedArray())
    review(changes)
    confirm("Cancel")
    section("Changed")
    values(*changes.toTypedArray())
    review(changes)
    submit(changes)
    agent(search = true)
    section("Chat")
    values(*changes.toTypedArray())
    chat()
    sendSwatchAndReviewQuestion()
}

internal fun ConfigQaUi.changeBot() {
    agent(search = true)
    choose("ivy")
    search("agent.clarify_timeout")
    val timeout = ConfigQaEdit("agent.clarify_timeout", "Question timeout", 45, 60)
    field(timeout.label, "45")
    change(timeout.label, "81")
    choose("default", cancelDiscard = true)
    field(timeout.label, "81")
    item(hasText("Undo change") and hasClickAction()).activate()
    field(timeout.label, "45")
    item(hasText("Use default") and hasText("60") and hasClickAction()).activate()
    values(timeout)
    review(listOf(timeout))
    submit(listOf(timeout))
    choose("default")
    section("Chat")
    field(timeout.label, "90")
    item(hasText("Personality") and hasText("helpful"))
    choose("ivy")
    section("Chat")
    values(timeout)
    item(hasText("Personality") and hasText("teacher"))
}

internal fun ConfigQaUi.memoryBudgets() {
    agent()
    section("Memory")
    item(hasText("Memory provider") and hasText("studio-managed") and !hasClickAction() and !hasSetTextAction())
    item(hasText("Managed on the gateway."))
    change("Protected recent messages", "3.5")
    item(hasText("Enter a whole number", substring = true))
    reviewButton(1).assertIsNotEnabled()
    change("Protected recent messages", "4")
    change("Compression threshold", "1.1")
    item(hasText("Maximum 1.0", substring = true))
    reviewButton(1).assertIsNotEnabled()
    change("Compression threshold", "0.8")
    val changes = listOf(
        ConfigQaEdit("memory.memory_enabled", "Save memories", false, true),
        ConfigQaEdit("memory.user_profile_enabled", "Save profile", true, false),
        ConfigQaEdit("memory.memory_char_limit", "Memory budget", 3200, 2600),
        ConfigQaEdit("memory.user_char_limit", "Profile budget", 1400, 1700),
        ConfigQaEdit("context.engine", "Context engine", "default", "compressor", menu = true),
        ConfigQaEdit("compression.enabled", "Compress long conversations", false, true),
        ConfigQaEdit("compression.threshold", "Compression threshold", 0.8, 0.35),
        ConfigQaEdit("compression.target_ratio", "Compression target", 0.5, 0.2),
        ConfigQaEdit("compression.protect_last_n", "Protected recent messages", 4, 7),
        ConfigQaEdit("compression.codex_gpt55_autoraise", "Raise threshold automatically", true, false),
        ConfigQaEdit("auxiliary.compression.timeout", "Compression timeout", 60, 83),
    )
    stage(*changes.toTypedArray())
    review(changes)
    // An unrelated edit in the same branch must neither be overwritten nor block this review.
    wire.changeElsewhere("default", obj("memory" to obj("provider" to "second-studio")))
    submit(changes)
    agent(search = true)
    section("Memory")
    values(*changes.toTypedArray())
    item(hasText("Memory provider") and hasText("second-studio") and !hasSetTextAction())
    reviewContext()
}

internal fun ConfigQaUi.compressionConflict() {
    agent()
    choose("ivy")
    section("Memory")
    val threshold = ConfigQaEdit("compression.threshold", "Compression threshold", 0.8, 0.4)
    val target = ConfigQaEdit("compression.target_ratio", "Compression target", 0.5, 0.25)
    val first = listOf(threshold, target)
    stage(threshold, target)
    review(first)
    wire.changeElsewhere("ivy", obj("compression" to obj("threshold" to 0.65)))
    submit(first, ConfigQaResult.CONFLICT)
    section("Changed")
    values(threshold, target)
    tap(hasContentDescription("Refresh page"))
    await(dialog and hasText("Discard changes to @ivy?"))
    confirm("Cancel")
    values(threshold, target)
    // The page preserves its section filter across refresh.
    section("Memory")
    refresh(discard = true)
    val revised = threshold.copy(before = 0.65)
    stage(revised, target)
    val second = listOf(revised, target)
    review(second)
    submit(second)
    section("Memory")
    values(revised, target)
    choose("default")
    section("Memory")
    field("Compression threshold", "0.8")
    field("Compression target", "0.5")
}

internal fun ConfigQaUi.workspaceDiscovery() {
    agent()
    section("Workspace")
    val roots = listOf("/studio/print room", "/studio/archive")
    val changes = listOf(
        ConfigQaEdit("terminal.cwd", "Default project folder", "/studio", "/studio/bench"),
        ConfigQaEdit("desktop.repo_scan_enabled", "Discover repositories", false, true),
        ConfigQaEdit("desktop.repo_scan_roots", "Discovery roots", listOf("/studio"), roots),
        ConfigQaEdit("desktop.repo_scan_exclude_paths", "Excluded folders", emptyList<String>(), listOf(roots.last())),
        ConfigQaEdit("code_execution.mode", "Code execution mode", "project", "strict", menu = true),
        ConfigQaEdit("terminal.persistent_shell", "Persistent shell", true, false),
        ConfigQaEdit("terminal.env_passthrough", "Variables passed to commands", listOf("EXHIBIT_COLOR"),
            listOf("EXHIBIT_COLOR", "PAPER_SIZE")),
        ConfigQaEdit("file_read_max_chars", "File read limit", 50000, 8192),
    )
    stage(*changes.toTypedArray())
    search("repo_scan_roots")
    field("Discovery roots", roots.joinToString("\n"))
    review(changes, risk = true)
    confirm("Cancel")
    search("")
    section("Changed")
    review(changes, risk = true)
    submit(changes)
    refresh()
    section("Workspace")
    values(*changes.toTypedArray())
    ui.runOnIdle { assertFalse(model.prefs.child(FOLDER_DEFAULTS).has("default")) }
    reviewProjects()
    reviewBotFolder()
}

internal fun ConfigQaUi.safety() {
    unverifiedApproval()
    choose("default")
    section("Safety")
    val changes = listOf(
        ConfigQaEdit("approvals.mode", "Approval mode", "smart", "manual", menu = true),
        ConfigQaEdit("approvals.timeout", "Approval timeout", 180, 60),
        ConfigQaEdit("approvals.mcp_reload_confirm", "Confirm connector reloads", false, true),
        ConfigQaEdit("command_allowlist", "Allowed commands", listOf("sample rule"), emptyList<String>()),
        ConfigQaEdit("security.redact_secrets", "Redact secrets", false, true),
        ConfigQaEdit("security.allow_private_urls", "Allow private URLs", true, false),
        ConfigQaEdit("checkpoints.enabled", "Save checkpoints", false, true),
    )
    stage(*changes.toTypedArray())
    review(changes, risk = true)
    submit(changes)
    refresh()
    section("Safety")
    values(*changes.toTypedArray())
    chat()
    // A fictional request is only inspected. No action or command is supplied or approved.
    event("approval.request", obj("prompt_id" to "sample-display", "kind" to "approval",
        "label" to "Review the sample display", "execution_generation" to 2,
        "choices" to JSONArray(listOf("once", "deny"))), "rt")
    await(hasText("Review request"))
    ui.onNodeWithText("Allow once").assertDoesNotExist()
    tap(hasText("Review request"))
    await(dialog and hasText("Review the sample display"))
    await(dialog and hasText("Allow once") and hasClickAction())
    await(dialog and hasText("Deny") and hasClickAction())
    confirm("Cancel")
    await(hasText("Review request"))
    ui.runOnIdle {
        assertNull(model.activeQuestion)
        assertEquals("sample-display", model.chat?.questions?.single()?.id)
    }
    event("approval.resolved", obj("prompt_id" to "sample-display"), "rt")
    until { ui.runOnIdle { model.chat?.questions?.isEmpty() == true } }
    retained()
}

private fun ConfigQaUi.unverifiedApproval() {
    agent(search = true)
    choose("ivy")
    section("Safety")
    val edit = ConfigQaEdit("approvals.mode", "Approval mode", "smart", "manual", menu = true)
    val changes = listOf(edit)
    stage(edit)
    review(changes, risk = true)
    submit(changes, ConfigQaResult.NOT_APPLIED)
    ui.onNodeWithText("Hermes settings saved.").assertDoesNotExist()
    values(edit)
    refresh(discard = true)
    item(hasText("Approval mode") and hasText("smart") and hasClickAction())
    section("Changed")
    item(hasText("No pending changes."))
    wire.verify()
}

internal fun ConfigQaUi.agentLimits() {
    agent()
    choose("ivy")
    // Both records exist in the reply. Neither may appear in the editor or review.
    for (key in listOf("terminal.singularity_image", "terminal.modal_image")) {
        search(key)
        item(hasText("No settings match your search."))
    }
    search("")
    val tier = ConfigQaEdit("agent.service_tier", "Service tier", "fast", "normal", menu = true)
    section("Model")
    stage(tier)
    section("Limits")
    val limits = listOf(
        ConfigQaEdit("agent.max_turns", "Turn limit", 60, 17),
        ConfigQaEdit("agent.api_max_retries", "Retry limit", 3, 0),
        // The stored value is Boolean. The gateway's string editor can write the "auto" mode.
        ConfigQaEdit("agent.tool_use_enforcement", "Require tools", "false", "auto"),
        ConfigQaEdit("tool_output.max_bytes", "Output bytes", 131072, 32768),
        ConfigQaEdit("tool_output.max_lines", "Output lines", 2000, 450),
        ConfigQaEdit("tool_output.max_line_length", "Line length", 8000, 1200),
        ConfigQaEdit("checkpoints.max_snapshots", "Snapshot limit", 25, 9),
    )
    val terminal = listOf(
        ConfigQaEdit("terminal.backend", "Terminal backend", "local", "docker", menu = true),
        ConfigQaEdit("terminal.timeout", "Terminal timeout", 120, 75),
        ConfigQaEdit("terminal.docker_image", "Docker image", "studio-base:1", "studio-isolated:2"),
    )
    stage(*limits.toTypedArray())
    section("Terminal")
    stage(*terminal.toTypedArray())
    section("Changed")
    val all = listOf(tier) + limits + terminal
    review(all, risk = true)
    for (marker in listOf("withheld-sample", "unlisted-sample", "EXHIBIT_COLOR")) {
        ui.onNode(hasText(marker, substring = true), useUnmergedTree = true).assertDoesNotExist()
    }
    submit(all)
    refresh()
    section("Terminal")
    values(*terminal.toTypedArray())
    section("Limits")
    values(*limits.toTypedArray())
    section("Model")
    values(tier)
    choose("default")
    section("Terminal")
    item(hasText("Terminal backend") and hasText("local") and hasClickAction())
    field("Terminal timeout", "120")
}

internal fun ConfigQaUi.offlineLimits() {
    agent()
    section("Limits")
    field("Turn limit", "60")
    refresh(offline = true)
    item(hasText("Couldn’t load this from Hermes. Check your connection and try again. Showing the previous list."))
    item(hasText("Turn limit") and hasText("60") and !hasSetTextAction())
    retry()
    val edit = ConfigQaEdit("agent.max_turns", "Turn limit", 60, 21)
    val changes = listOf(edit)
    stage(edit)
    review(changes)
    submit(changes, ConfigQaResult.REFUSED)
    values(edit)
    ui.onNodeWithText("Hermes settings saved.").assertDoesNotExist()
    review(changes)
    submit(changes)
    section("Limits")
    values(edit)
    coldOffline()
    section("Limits")
    values(edit)
    section("Changed")
    item(hasText("No pending changes."))
}
