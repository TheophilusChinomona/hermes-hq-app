package com.hqbot.android.services

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*

@Composable
private fun PlanSlot(value: ModelSlot, catalog: List<ModelProvider>, effort: Boolean = false, change: (ModelSlot) -> Unit) {
    val choices = catalog.filter { it.ready && it.editable && (!effort || !it.slug.equals("moa", true)) }
    val provider = choices.singleOrNull { it.slug == value.provider }
    val models = provider?.models.orEmpty().map { it.id }
    MenuRow("Provider", value.provider, choices.map { it.slug }, { id ->
        choices.singleOrNull { it.slug == id }?.name ?: id.ifEmpty { "Choose a provider" }
    }) { id ->
        if (id != value.provider) change(value.copy(provider = id, model = "", effort = ""))
    }
    if (provider != null && models.isEmpty()) {
        Field("Model ID", value.model, limit = 512) { change(value.copy(model = it)) }
    } else MenuRow("Model", value.model, models, { it.ifEmpty { "Choose a model" } }) { change(value.copy(model = it)) }
    if (effort) MenuRow("Reasoning effort", value.effort, mixEfforts, { human(it).ifEmpty { "Provider default" } }) {
        change(value.copy(effort = it))
    }
}

@Composable
internal fun FallbackModels(ui: ServiceUi) {
    val data = readService(ui) { backups(request(CONFIG)) }
    val catalog = readService(ui) { modelCatalog() }
    val saved = data.value
    var changed by remember { mutableStateOf<List<Backup>?>(null) }
    var addition by remember { mutableStateOf(ModelSlot()) }
    val rows = changed ?: saved?.rows.orEmpty()
    val dirty = saved != null && (rows != saved.rows || addition != ModelSlot())
    ProtectEdits(ui, dirty) { changed = null; addition = ModelSlot() }
    ServiceList(ui) {
        feedback(data)
        if (saved != null) {
            item { Hint("Hermes tries these models in order if @${ui.bot}’s default model fails. Each provider can receive conversation data and bill for requests.") }
            if (saved.legacy) item { Hint("An older fallback is included at the end. Saving combines both formats into one ordered list.") }
            if (!saved.editable) item { Hint("A managed entry or embedded credential needs the gateway editor. Your list is read-only here.") }
            val canEdit = saved.editable && !data.loading && data.error.isEmpty()
            entries("Fallback order", rows.withIndex().toList()) { (index, row) ->
                ServiceRow("${index + 1}. ${row.slot.model}", details(row.slot.provider, row.url))
                if (canEdit) {
                    if (index > 0) ServiceRow("Move up", icon = Icons.Outlined.KeyboardArrowUp) {
                        changed = rows.toMutableList().apply { add(index - 1, removeAt(index)) }
                    }
                    if (index < rows.lastIndex) ServiceRow("Move down", icon = Icons.Outlined.KeyboardArrowDown) {
                        changed = rows.toMutableList().apply { add(index + 1, removeAt(index)) }
                    }
                    ServiceRow("Remove from list", icon = Icons.Outlined.RemoveCircleOutline, danger = true) {
                        changed = rows.filterIndexed { i, _ -> i != index }
                    }
                }
            }
            if (rows.isEmpty()) item { Hint("No fallback models. A failed request will stop after the main provider’s retries.") }
            feedback(catalog, "Checking model choices…")
            if (canEdit) {
                section("Add a fallback") {
                    PlanSlot(addition, catalog.value.orEmpty()) { addition = it }
                    val duplicate = rows.any { it.slot.provider == addition.provider && it.slot.model == addition.model && it.url.isEmpty() }
                    if (duplicate) Hint("This model is already in the list.")
                    Action("Add to list", addition.valid && !duplicate) {
                        changed = rows + Backup(addition)
                        addition = ModelSlot()
                    }
                }
                if (rows != saved.rows || saved.legacy) section("Review") {
                    if (addition != ModelSlot()) Hint("Add the selected model to the list or clear the selection before saving.")
                    if (addition != ModelSlot()) ServiceRow("Clear selection") { addition = ModelSlot() }
                    Action("Review fallback order", addition == ModelSlot()) {
                        val order = rows.mapIndexed { i, it -> "${i + 1}. ${it.slot.label}" }.joinToString("\n").ifEmpty { "Remove all fallbacks." }
                        val legacy = if (saved.legacy) " This replaces the separate older fallback setting." else ""
                        ui.confirm("Save fallback models?", "Use this order for @${ui.bot}. A fallback provider can receive conversation data and charge for requests.$legacy\n\n$order", "Save order") {
                            ui.gateway.saveBackups(saved, rows)
                            changed = null
                            ui.done("Fallback order saved.")
                        }
                    }
                    ServiceRow("Reset list", icon = Icons.Outlined.Restore) { changed = null; addition = ModelSlot() }
                }
            }
        }
    }
}

private val frequencies = linkedMapOf("user_turn" to "Each user turn", "per_iteration" to "Every iteration",
    "every_n:2" to "Every 2 iterations", "every_n:3" to "Every 3 iterations", "every_n:5" to "Every 5 iterations")
@Composable
internal fun MixtureModels(ui: ServiceUi) {
    val data = readService(ui) { mixtures() }
    val catalog = readService(ui) { modelCatalog() }
    val saved = data.value
    var draft by remember { mutableStateOf<Mixtures?>(null) }
    var selected by remember { mutableStateOf("") }
    var newName by remember { mutableStateOf("") }
    val next = draft ?: saved
    val dirty = saved != null && (next != saved || newName.isNotEmpty())
    ProtectEdits(ui, dirty) { draft = null; selected = ""; newName = "" }
    ServiceList(ui) {
        feedback(data)
        feedback(catalog, "Checking available models…")
        if (saved != null && next != null) {
            val name = selected.takeIf { it in next.presets } ?: next.default
            val preset = next.presets.getValue(name)
            val allow = next.editable && data.error.isEmpty() && !data.loading
            fun update(p: MixPreset) { draft = next.updated(p) }
            section("Mixture of Agents") {
                Hint("Reference models answer first. The combining model uses their responses to produce a single answer. Each model can see the prompt and incur charges.")
                MenuRow("Preset", name, next.presets.keys.sorted(), { human(it) }) { selected = it }
                if (allow) {
                    SwitchRow("Available in model menus", preset.enabled, "Applies to the default Bot’s presets.") { update(preset.copy(enabled = it)) }
                    if (name == next.default) Hint("Default preset")
                    else ServiceRow("Make default preset", icon = Icons.Outlined.CheckCircleOutline) {
                        draft = next.copy(default = name, active = name)
                    }
                } else Hint("Review this mixture on the gateway. A preset may use advanced connection settings.")
            }
            if (allow) {
                val available = catalog.value.orEmpty()
                section("Combining model") {
                    PlanSlot(preset.aggregator, available, true) { update(preset.copy(aggregator = it)) }
                }
                entries("Reference models", preset.references.withIndex().toList()) { (index, slot) ->
                    fun replace(value: ModelSlot) {
                        update(preset.copy(references = preset.references.toMutableList().apply { this[index] = value }))
                    }
                    SwitchRow("Reference ${index + 1}", slot.enabled) { replace(slot.copy(enabled = it)) }
                    PlanSlot(slot, available, true) { replace(it) }
                    if (index > 0) ServiceRow("Move up", icon = Icons.Outlined.KeyboardArrowUp) {
                        update(preset.copy(references = preset.references.toMutableList().apply { add(index - 1, removeAt(index)) }))
                    }
                    if (preset.references.size > 1) ServiceRow("Remove reference", danger = true) {
                        update(preset.copy(references = preset.references.filterIndexed { i, _ -> i != index }))
                    }
                }
                item { Action("Add reference model") { update(preset.copy(references = preset.references + ModelSlot())) } }
                section("Behavior") {
                    val options = (frequencies.keys + preset.fanout).distinct()
                    MenuRow("Ask references", preset.fanout, options, { frequencies[it] ?: it }) { update(preset.copy(fanout = it)) }
                    SwitchRow("Report missing responses", preset.degraded != "silent",
                        "Show a warning if a reference model can’t answer.") { update(preset.copy(degraded = if (it) "loud" else "silent")) }
                    Field("Reference timeout in seconds", preset.timeout, number = true, hint = "Leave blank for the gateway default.") {
                        update(preset.copy(timeout = it))
                    }
                    Field("Reference temperature", preset.referenceTemp, number = true) { update(preset.copy(referenceTemp = it)) }
                    Field("Combining temperature", preset.aggregatorTemp, number = true) { update(preset.copy(aggregatorTemp = it)) }
                }
                section("Presets") {
                    val id = presetName(newName)
                    Field("New preset name", newName, limit = 80, hint = id) { newName = it }
                    Action("Copy this preset", enabled = validPart(id) && id.any { it.isLetterOrDigit() } &&
                        next.presets.keys.none { it.equals(id, true) }) {
                        update(preset.copy(name = id, enabled = true))
                        selected = id
                        newName = ""
                    }
                    if (next.presets.size > 1) ServiceRow("Remove ${human(name)} from presets", danger = true) {
                        draft = next.remove(name)
                        selected = ""
                    }
                }
                if (dirty) section("Review") {
                    val issue = next.presets.values.firstNotNullOfOrNull { p -> p.issue()?.let { "${human(p.name)} · $it" } }
                    if (issue != null) Hint(issue, true)
                    if (newName.isNotEmpty()) Hint("Copy the new preset or clear its name before saving.")
                    Action("Review preset changes", issue == null && newName.isEmpty()) {
                        val summary = next.presets.values.joinToString("\n\n") { p ->
                            "${human(p.name)} · ${if (p.enabled) "Enabled" else "Off"}\n" +
                                "${p.references.filter { it.enabled }.joinToString { it.label }} → ${p.aggregator.label}"
                        }
                        val removed = saved.presets.keys - next.presets.keys
                        ui.confirm("Save presets for @default?", "These models may receive conversation data and incur charges.\n\nDefault · ${human(next.default)}\n\n$summary" +
                            if (removed.isNotEmpty()) "\n\nRemove · ${removed.joinToString()}" else "", "Save presets", removed.isNotEmpty()) {
                            ui.gateway.saveMixtures(saved, next)
                            draft = null
                            ui.done("Mixture presets saved.")
                        }
                    }
                }
            } else {
                section("Combining model") { ServiceRow(preset.aggregator.label) }
                entries("Reference models", preset.references) { ServiceRow(it.label, status = if (it.enabled) "Enabled" else "Off") }
            }
        }
    }
}
