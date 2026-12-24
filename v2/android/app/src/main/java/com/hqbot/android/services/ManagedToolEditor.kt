package com.hqbot.android.services

import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject

internal enum class ManagedPreset(val title: String) {
    ReadOnly("Read Only"), NonDestructive("Turn Off Destructive"), Allow("Everything On"), Block("Everything Off");

    fun allows(facet: String): Boolean = when (this) {
        ReadOnly -> facet == "read"
        NonDestructive -> facet == "read" || facet == "write"
        Allow -> true
        Block -> false
    }
}

internal fun ManagedRules.preset(choice: ManagedPreset): Set<String> {
    insist(enabled && !stale && !locked && revision.isNotEmpty(), CHANGED)
    val next = disabled.toMutableSet()
    for (tool in tools.filter { it.editable }) {
        if (choice.allows(tool.facet)) next.remove(tool.slug) else next.add(tool.slug)
    }
    return next
}

internal fun ManagedRules.toolChanges(slug: String, off: Set<String>): JSONObject {
    insist(!locked && enabled && !stale && revision.isNotEmpty() && disabled != off, CHANGED)
    val delta = (disabled - off) + (off - disabled)
    insist(delta.all { id -> tools.singleOrNull { it.slug == id }?.editable == true }, CHANGED)
    val ordered = tools.map { it.slug }.filter { it in off }
    val body = obj("type" to "tools", "connector" to slug, "disabled_tools" to ordered + (off - ordered.toSet()).sorted())
    return obj("change" to body, "expected_revision" to revision)
}

internal fun ManagedRules.verifies(original: ManagedRules, off: Set<String>, result: JSONObject): Boolean {
    if (stale || locked || !enabled || disabled != off || revision.isEmpty() ||
        revision == original.revision || revision != result.id("revision")) return false
    return original.tools.filter { it.editable }.all { expected ->
        val tool = tools.singleOrNull { it.slug == expected.slug } ?: return@all false
        tool.editable && expected.facet == tool.facet && tool.enabled == (tool.slug !in off)
    }
}

@Composable
internal fun ManagedToolEditor(ui: ServiceUi, app: ManagedApp, policy: ManagedRules) {
    var off by remember(policy) { mutableStateOf(policy.disabled) }
    var checkAgain by remember { mutableStateOf(false) }
    val edits = policy.tools.filter { it.editable && (it.slug in off) != (it.slug in policy.disabled) }
    val ready = !ui.busy && !checkAgain
    ProtectEdits(ui, edits.isNotEmpty() && !checkAgain) { off = policy.disabled }

    fun review() {
        if (edits.isEmpty() || !ready) return
        val reviewed = off
        val changes = edits.joinToString("\n") { tool ->
            val action = if (tool.slug in reviewed) "Block" else "Allow"
            action + " · " + tool.name + " (" + human(tool.facet) + ")"
        }
        ui.confirm("Save tool access?", app.name + " · @" + ui.bot +
            "\nThis changes your Nous account across Bots.\n\n" + changes, "Save access",
            edits.any { it.slug !in reviewed }) {
            checkAgain = true
            val latest = ui.gateway.managedApps().singleOrNull { it.slug == app.slug }
            insist(app.editable && app == latest && ui.gateway.rules(app.slug) == policy && off == reviewed, CHANGED)
            val result = ui.gateway.rpc("connectors.policy.set", policy.toolChanges(app.slug, reviewed))
            insist(ui.gateway.rules(app.slug).verifies(policy, reviewed, result), UNCONFIRMED)
            ui.done("Verified Nous access.", back = true)
        }
    }

    ServiceList(ui, search = "Search tools", refresh = false, controls = {
        if (checkAgain && !ui.busy) Hint("Return to the app and check the latest permissions before editing again.", true)
        else if (edits.isNotEmpty()) Row {
            TextButton(enabled = ready, onClick = { off = policy.disabled }) { Text("Reset changes") }
            Button(enabled = ready, onClick = ::review) {
                Text(if (edits.size == 1) "Review 1 change" else "Review " + edits.size + " changes")
            }
        }
    }) {
        if (ui.page.query.isBlank()) section("Quick Choices · " + app.name) {
            ManagedPreset.entries.forEach { choice ->
                ServiceRow(choice.title, enabled = ready) { off = policy.preset(choice) }
            }
            Hint("Presets keep locked and deprecated tools unchanged. Read Only and Turn Off Destructive also block tools with an unknown effect.")
        }
        val visible = policy.tools.filter { matches(ui.page.query, it.name, it.facet, it.slug, it.detail) }
        entries("Available tools", visible) { tool ->
            val note = when {
                tool.locked -> "Controlled by policy"
                tool.deprecated -> "Deprecated"
                tool.facet == "unclassified" -> "Unknown effect"
                else -> human(tool.facet)
            }
            SwitchRow(tool.name, if (tool.editable) tool.slug !in off else tool.enabled, note, ready && tool.editable) {
                off = if (it) off - tool.slug else off + tool.slug
            }
        }
        if (visible.isEmpty()) item { Hint("No tools match this search.") }
    }
}
