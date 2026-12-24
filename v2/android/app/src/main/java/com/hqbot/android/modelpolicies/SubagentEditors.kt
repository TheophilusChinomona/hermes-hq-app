package com.hqbot.android.modelpolicies

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType

@Composable
internal fun BackendEditor(old: BackendPolicy, value: BackendPolicy, set: (BackendPolicy) -> Unit) {
    Hint("Current backend · ${old.title(old.configured)}")
    if (old.blocked.isNotBlank()) Notice(old.blocked, true)
    else if (!old.available(old.configured)) Notice("The selected backend is unavailable. Choose Default to restore delegated work.", true)
    Group("Use for delegated tasks") {
        Column(Modifier.fillMaxWidth().selectableGroup()) {
            old.options.forEach { backend ->
                val detail = if (backend.available) backend.detail else
                    listOf("Unavailable", backend.detail).filter(String::isNotBlank).distinct().joinToString(" · ")
                RadioRow(backend.title, detail, value.configured == backend.name, backend.available) {
                    set(value.copy(configured = backend.name))
                }
            }
        }
    }
    Hint("Default uses this Bot’s subagent settings. Editing routes or presets separately leaves the backend selected here.")
}

@Composable
internal fun SubagentEditor(edit: SubagentPolicy, catalog: Catalog, set: (SubagentPolicy) -> Unit) {
    Group("Built-in backend") {
        if (edit.backend != "default") {
            SettingRow("Subagent model", if (edit.pick.empty) "Follow parent" else catalog.display(edit.pick))
            Hint("${pretty(edit.backend)} currently chooses the model. Select Default under Subagent backend to edit it.")
        } else {
            PickRow("Subagent model", edit.pick, catalog, "Follow parent",
                fixedProvider = edit.pick.provider.takeIf { edit.fixedProvider }) { pick ->
                if (pick != edit.pick) set(edit.copy(pick = pick, effort = "",
                    protocol = if (pick.provider == edit.pick.provider) edit.protocol else ""))
            }
            if (edit.fixedProvider) Hint("The saved connection keeps this provider fixed.")
        }
        Effort(edit.pick, edit.effort, catalog) { set(edit.copy(effort = it)) }
        Option("API mode", edit.protocol, protocols, "Automatic") { set(edit.copy(protocol = it)) }
    }
    Group("Subagent fallbacks") {
        if (edit.protectedChain) Hint("This list includes protected or unsupported entries. Other limits are still editable.")
        else ChainEditor(edit.fallbacks, catalog, true) { set(edit.copy(fallbacks = it)) }
    }
    Group("Limits") {
        Limit.entries.forEach { key ->
            val input = edit.limits.getValue(key)
            val error = try { key.number(input); null } catch (e: PolicyProblem) { e.reason }
            Field(key.title, input, 16, KeyboardType.Number, error) {
                set(edit.copy(limits = edit.limits + (key to it)))
            }
            if (key == Limit.ITERATIONS) Hint("Leave blank to inherit the iteration limit.")
        }
    }
    Group("Tools and reporting") {
        ToggleRow("Inherit MCP tools", edit.inheritTools, "Share the parent’s MCP toolsets with its subagents.") {
            set(edit.copy(inheritTools = it))
        }
        ToggleRow("Report each completion", edit.separate) { set(edit.copy(separate = it)) }
    }
}

@Composable
internal fun ModelRoutesEditor(edit: ModelRoutes, catalog: Catalog, position: EditorPosition, set: (ModelRoutes) -> Unit) {
    val rows = edit.routes
    val index = position.index.coerceIn(0, (rows.size - 1).coerceAtLeast(0))
    var naming by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    Hint("The Bot uses each description to choose a model. Select Model routes in Subagent backend to use this list.")
    Group("Available routes") {
        if (rows.isEmpty()) Hint("Add a route for a task such as research or drafting.")
        rows.forEachIndexed { i, row ->
            val primary = if (row.name == edit.primary) "Default · " else ""
            RadioRow(row.name, primary + if (row.pick.empty) "Choose a model" else catalog.display(row.pick), i == index) {
                position.index = i
            }
        }
        Action("Add model route") { adding = true }
        if (rows.isNotEmpty()) Option("Default route", edit.primary, listOf("") + rows.map { it.name },
            "None", display = { it }) { set(edit.copy(primary = it)) }
    }
    if (adding || naming) {
        AskText(if (adding) "Add route" else "Rename route", "Route name", if (adding) "Add" else "Rename",
            initial = if (adding) "" else rows[index].name,
            hint = "Use a unique name without spaces.", dismiss = { adding = false; naming = false }) { name ->
            ensure(validId(name) && rows.indices.none { (adding || it != index) && rows[it].name.equals(name, true) },
                "Use a unique route name without spaces or private values.")
            if (adding) {
                position.index = rows.size
                set(edit.copy(routes = rows + Route(name)))
            } else set(edit.update(index, rows[index].copy(name = name)))
        }
    }
    val route = rows.getOrNull(index) ?: return
    fun update(next: Route) = set(edit.update(index, next))
    key(route.name) {
        Group(route.name) {
            Action("Rename route") { naming = true }
            Field("When to use this route", route.description, 2048) { update(route.copy(description = it)) }
            PickRow("Route model", route.pick, catalog,
                fixedProvider = route.pick.provider.takeIf { route.endpoint.isNotEmpty() }) { pick ->
                if (pick != route.pick) update(route.copy(pick = pick, effort = "", speed = "", daybreak = false,
                    protocol = if (pick.provider == route.pick.provider) route.protocol else ""))
            }
            if (route.endpoint.isNotEmpty()) Hint("The saved endpoint stays with this provider.")
            Effort(route.pick, route.effort, catalog) { update(route.copy(effort = it)) }
            val caps = catalog.capabilities(route.pick)
            val offered = speeds.filter { (it != "fast" || caps?.fast != false) && (it != "ultrafast" || caps?.ultra != false) }
            Option("Speed", route.speed, offered, "Subagent default") { update(route.copy(speed = it)) }
            Option("API mode", route.protocol, protocols, "Automatic") { update(route.copy(protocol = it)) }
            if (route.daybreak || (edit.daybreak && route.pick.provider.lowercase() in setOf("openai-codex", "codex") &&
                    caps?.daybreak != false)) {
                ToggleRow("Daybreak", route.daybreak) { update(route.copy(daybreak = it)) }
            }
            OrderedActions("route ${route.name}", index, rows.size, move = { to ->
                position.index = to
                set(edit.copy(routes = rows.move(index, to)))
            }, remove = {
                position.index = (index - 1).coerceAtLeast(0)
                set(edit.remove(index))
            })
        }
        Group("Fallbacks for ${route.name}") {
            ChainEditor(route.chain, catalog, true) { update(route.copy(chain = it)) }
        }
    }
}

@Composable
internal fun TeamEditor(edit: ProfileRoutes, set: (ProfileRoutes) -> Unit) {
    Hint("Allow the profile routing backend to delegate work to these Bots. Each Bot keeps its own settings.")
    val names = edit.routes.map { it.name }
    val available = edit.options.filter { it !in names }
    Group("Allowed Bots") {
        if (edit.routes.isEmpty()) Hint("No Bots are listed.")
        edit.routes.forEachIndexed { index, row ->
            if (index > 0) HorizontalDivider()
            key(row.name) {
                SettingRow(row.name, if (row.name in edit.options) "" else "Unavailable · Remove this Bot before saving.")
                Field("When to use ${row.name}", row.description, 2048) {
                    set(edit.copy(routes = edit.routes.replacing(index, row.copy(description = it))))
                }
                OrderedActions("Bot ${row.name}", index, names.size, move = { to ->
                    set(edit.copy(routes = edit.routes.move(index, to)))
                }, remove = {
                    set(edit.copy(routes = edit.routes.without(index),
                        primary = edit.primary.takeUnless { it == row.name }.orEmpty()))
                })
            }
        }
        if (available.isNotEmpty()) Option("Allow a Bot", "", available, "Choose a Bot", display = { it }) {
            set(edit.copy(routes = edit.routes + TeamRoute(it)))
        }
        if (names.isNotEmpty()) Option("Default Bot", edit.primary, listOf("") + names, "None", display = { it }) {
            set(edit.copy(primary = it))
        }
    }
}

@Composable
internal fun PresetEditor(edit: SavedRoutes, set: (SavedRoutes) -> Unit) {
    var naming by remember { mutableStateOf(false) }
    var rename by remember { mutableStateOf<String?>(null) }
    fun stage(action: PresetAction, name: String, replacement: String = "", overwrite: Boolean = false) {
        set(edit.copy(action = action, name = name, replacement = replacement, overwrite = overwrite))
    }
    Hint("Presets are saved by Advanced Delegation. They use the routes already saved on this Bot.")
    Group("Current model routes") {
        if (edit.routes.isEmpty()) Hint("Add and save model routes first.") else TextRoutes(edit.routes)
        Action("Save as a new preset", enabled = edit.routes.isNotEmpty()) { naming = true }
    }
    if (naming || rename != null) {
        AskText(if (naming) "Save preset" else "Rename ${rename.orEmpty()}", "Preset name", "Continue",
            limit = 64, hint = "Start with a letter or number. Periods, hyphens and underscores are also allowed.",
            dismiss = { naming = false; rename = null }) { next ->
            ensure(validPresetName(next) && next !in edit.names, "Choose a new preset name using the allowed characters.")
            val old = rename
            if (old != null) stage(PresetAction.RENAME, old, next) else stage(PresetAction.SAVE, next)
        }
    }
    if (edit.action != null) Notice("Pending · ${pretty(edit.action.id)} ${edit.name}" +
        if (edit.replacement.isEmpty()) "" else " → ${edit.replacement}")
    if (edit.names.isEmpty()) Hint("There are no saved presets yet.")
    edit.names.forEach { name ->
        Group(if (edit.active == name) "$name · Active" else name) {
            Action("Apply $name", enabled = edit.active != name) { stage(PresetAction.USE, name) }
            Action("Rename $name") { rename = name }
            Action("Replace $name with current routes", enabled = edit.routes.isNotEmpty() && edit.active != name) {
                stage(PresetAction.SAVE, name, overwrite = true)
            }
            Action("Delete $name", danger = true) { stage(PresetAction.DELETE, name) }
        }
    }
}

@Composable
private fun TextRoutes(names: List<String>) {
    for (name in names) SettingRow(name)
}
