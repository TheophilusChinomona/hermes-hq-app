package com.hqbot.android.modelpolicies

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp

@Composable
internal fun WindowEditor(value: WindowPolicy, set: (WindowPolicy) -> Unit) {
    val parsed = parseWindow(value.input)
    val label = if (value.main.empty) "Default model" else value.main.title
    Group(label) {
        Column(Modifier.selectableGroup()) {
            RadioRow("Automatic", value.own?.let { "${tokens(it)} tokens reported by the model" }
                ?: "Use the model’s own size", parsed == 0L) { set(value.copy(input = "Automatic")) }
            value.sizes.forEach { size ->
                RadioRow("${tokens(size)} tokens", "", parsed == size) { set(value.copy(input = size.toString())) }
            }
        }
        Field("Custom token limit", if (value.input == "Automatic") "" else value.input,
            limit = 40, error = if (parsed == null) "Enter 64K to 100M tokens, or choose Automatic." else null) {
            set(value.copy(input = it))
        }
        Hint("For example, 300K or 1.5M. A smaller window can reduce costs by summarizing older messages sooner.")
    }
    value.caution?.let { Notice(it) }
    Hint("New chats using this Bot’s default model use this window. Other models keep their own size.")
    Hint(value.compression)
}

@Composable
internal fun FallbackEditor(edit: FallbackPolicy, catalog: Catalog, set: (FallbackPolicy) -> Unit) {
    Hint("Hermes tries these models in order if the main model fails. Each provider needs its own working sign-in.")
    val legacy = edit.legacy
    if (legacy != null) {
        Group("Older fallback") {
            SettingRow(legacy.pick.title)
            if (!edit.reconcile) {
                var error by remember { mutableStateOf("") }
                Hint("Choose whether to keep this older entry in the list. Nothing changes until you save.")
                Action("Keep in list") {
                    try { set(edit.includeLegacy()) } catch (e: PolicyProblem) { error = e.reason }
                }
                Action("Retire older entry", danger = true) { set(edit.copy(reconcile = true)) }
                Notice(error, true)
            } else Hint("The separate older setting will be removed when you save.")
        }
    }
    Group("Try next") { ChainEditor(edit.entries, catalog) { set(edit.copy(entries = it.orEmpty())) } }
}

@Composable
internal fun Effort(pick: Pick, effort: String, catalog: Catalog, set: (String) -> Unit) {
    val options = catalog.efforts(pick)
    if (options.size > 1 || effort.isNotEmpty()) {
        Option("Reasoning effort", effort, options, change = set)
    }
}

@Composable
internal fun HelperEditor(old: HelperPolicy, edit: HelperPolicy, catalog: Catalog, set: (HelperPolicy) -> Unit) {
    val changed = old.tasks.indices.firstOrNull { old.tasks[it] != edit.tasks[it] }
    var selected by remember { mutableStateOf<Int?>(changed) }
    val current = changed ?: selected
    if (!edit.main.empty) Hint("Main model · ${catalog.display(edit.main)}")
    Hint("Choose a helper to edit. Each save applies to that task alone.")
    if (edit.tasks.isEmpty()) {
        Hint("This Bot has no helper tasks.")
        return
    }
    Group("Tasks") {
        edit.tasks.forEachIndexed { index, task ->
            if (index != 0) HorizontalDivider()
            val detail = if (task.locked) "Protected settings" else task.summary
            if (current == index) {
                SettingRow(task.title, detail)
                Hint(task.hint)
                if (task.locked) Hint("Use the full Hermes editor for this helper.")
                else {
                    fun update(next: Helper) = set(edit.copy(tasks = edit.tasks.replacing(index, next)))
                    old.tasks[index].effective?.takeIf { !it.empty }?.let {
                        Hint("Currently resolves to ${catalog.display(it)}")
                    }
                    if (task.endpoint.isNotBlank()) Hint("Changing providers removes this task’s saved endpoint.")
                    RadioRow("Use main model", "Follow changes to the main model.", task.pick == Pick("main", "")) {
                        update(task.select(Pick("main", "")))
                    }
                    RadioRow("Automatic", if (task.inherit.isEmpty()) "Let Hermes choose for this task."
                        else "Follow ${pretty(task.inherit)}.", task.follows && task.pick.provider != "main") {
                        update(task.select(Pick("auto", "")))
                    }
                    PickRow("Specific model", if (task.follows) Pick.Empty else task.pick, catalog) { update(task.select(it)) }
                    if (!task.follows) Effort(task.pick, task.effort, catalog) { update(task.copy(effort = it)) }
                    if (changed != null) Hint("Save or discard this assignment before changing another task.")
                }
                if (changed == null) Action("Close task") { selected = null }
            } else if (changed == null) SettingRow(task.title, detail) { selected = index }
            else SettingRow(task.title, detail)
        }
    }
}

@Composable
private fun SlotEditor(title: String, slot: Slot, catalog: Catalog, set: (Slot) -> Unit) {
    PickRow(title, slot.pick, catalog, allowMoa = false,
        fixedProvider = slot.pick.provider.takeIf { slot.extras.text("base_url").isNotEmpty() }) {
        set(if (slot.pick == it) slot else slot.copy(pick = it, effort = ""))
    }
    if (!slot.pick.empty) Effort(slot.pick, slot.effort, catalog) { set(slot.copy(effort = it)) }
}

@Composable
internal fun MixtureEditor(edit: MixturePolicy, catalog: Catalog, position: EditorPosition, set: (MixturePolicy) -> Unit) {
    val index = edit.presets.indexOfFirst { it.name == (position.selected ?: edit.primary) }.coerceAtLeast(0)
    val item = edit.presets[index]
    val names = edit.presets.map { it.name }
    var creating by remember { mutableStateOf<Boolean?>(null) }
    fun update(value: Mixture) = set(edit.copy(presets = edit.presets.replacing(index, value)))
    Hint("The aggregator answers and uses tools. Reference models advise it. A chat uses a preset only when you choose it as the model.")
    Group("Presets") {
        Option("Edit preset", item.name, names, display = { it }) { position.selected = it }
        Option("Default preset", edit.primary, names, display = { it }) {
            set(edit.copy(primary = it, active = it))
        }
        Option("Active preset", edit.active, listOf("") + names, "None", display = { it }) {
            set(edit.copy(active = it))
        }
        Action("Copy ${item.name}") { creating = true }
        Action("New preset") { creating = false }
    }
    creating?.let { copy ->
        AskText(if (copy) "Copy ${item.name}" else "New preset", "Preset name", "Add preset",
            hint = "Names use lowercase letters and underscores between words, up to 40 characters.",
            dismiss = { creating = null }) { input ->
            val next = edit.add(input, if (copy) item else null)
            position.selected = next.presets.last().name
            set(next)
        }
    }
    key(item.name) {
        Group(item.name) {
            ToggleRow("Show in model menus", item.enabled) { update(item.copy(enabled = it)) }
            if (catalog.menus.providerHidden("moa") || catalog.menus.modelHidden("moa", item.name)) {
                Hint("This selection is hidden in Provider and model menus. Show it there to use it in the picker.")
            }
            SlotEditor("Aggregator", item.aggregator, catalog) { update(item.copy(aggregator = it)) }
        }
        Group("Reference models") {
            item.references.forEachIndexed { i, slot ->
                if (i > 0) HorizontalDivider()
                fun replace(next: Slot) = update(item.copy(references = item.references.replacing(i, next)))
                ToggleRow("Use reference ${i + 1}", slot.enabled) { replace(slot.copy(enabled = it)) }
                SlotEditor("Reference ${i + 1}", slot, catalog, ::replace)
                OrderedActions("reference ${i + 1}", i, item.references.size, item.references.size > 1,
                    move = { update(item.copy(references = item.references.move(i, it))) },
                    remove = { update(item.copy(references = item.references.without(i))) })
            }
            Action("Add reference model") { update(item.copy(references = item.references + Slot())) }
        }
        Group("Reference behavior") {
            val cadence = mapOf("user_turn" to "Once per message", "per_iteration" to "Every iteration",
                "every_n" to "Every few iterations")
            Option("Ask references", item.fanout.substringBefore(':'), cadence.keys.toList(),
                display = { cadence[it] ?: "Other frequency" }) {
                update(item.copy(fanout = if (it == "every_n") "every_n:2" else it))
            }
            if (item.fanout.startsWith("every_n:")) {
                Field("Iterations between requests", item.fanout.substringAfter(':'), 9, KeyboardType.Number) {
                    update(item.copy(fanout = "every_n:$it"))
                }
            }
            ToggleRow("Report failed references", item.reportFailures) { update(item.copy(reportFailures = it)) }
            Field("Reference timeout in seconds", item.timeout, 12, KeyboardType.Decimal) { update(item.copy(timeout = it)) }
            Field("Reference temperature", item.referenceTemp, 12, KeyboardType.Decimal) { update(item.copy(referenceTemp = it)) }
            Field("Aggregator temperature", item.aggregatorTemp, 12, KeyboardType.Decimal) { update(item.copy(aggregatorTemp = it)) }
            Hint("Leave an optional number blank to use the provider default.")
        }
        Action("Delete preset ${item.name}", enabled = edit.presets.size > 1, danger = true) {
            val next = edit.remove(item.name)
            position.selected = next.primary
            set(next)
        }
    }
}
