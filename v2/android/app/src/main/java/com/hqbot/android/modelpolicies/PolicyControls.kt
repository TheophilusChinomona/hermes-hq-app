package com.hqbot.android.modelpolicies

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

internal fun Modifier.escape(back: () -> Unit) = onPreviewKeyEvent {
    if (it.key == Key.Escape) {
        if (it.type == KeyEventType.KeyUp) back()
        true
    } else false
}

@Composable
internal fun Heading(text: String) {
    Text(text, Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 2.dp).semantics { heading() },
        style = MaterialTheme.typography.titleMedium)
}

@Composable
internal fun Hint(text: String) {
    if (text.isNotBlank()) Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodyMedium)
}

@Composable
internal fun Notice(text: String, error: Boolean = false) {
    if (text.isBlank()) return
    val colors = MaterialTheme.colorScheme
    Surface(color = if (error) colors.errorContainer else colors.secondaryContainer,
        contentColor = if (error) colors.onErrorContainer else colors.onSecondaryContainer,
        shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
        Text(text, Modifier.padding(14.dp).semantics { liveRegion = LiveRegionMode.Polite },
            style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
internal fun Group(title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    if (title != null) Heading(title)
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow, contentColor = MaterialTheme.colorScheme.onSurface) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp),
            content = content)
    }
}

@Composable
internal fun SymbolButton(icon: ImageVector, title: String, enabled: Boolean = true, action: () -> Unit) {
    IconButton(onClick = action, enabled = enabled, modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)) {
        Icon(icon, contentDescription = title)
    }
}

@Composable
internal fun SettingRow(
    title: String, detail: String = "", enabled: Boolean = true, onClick: (() -> Unit)? = null,
) {
    val action = if (onClick != null) Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        else Modifier.semantics(mergeDescendants = true) {}
    Row(Modifier.fillMaxWidth().then(action).heightIn(min = 52.dp).padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            Hint(detail)
        }
        if (onClick != null) Icon(Icons.AutoMirrored.Filled.ArrowForward, null, Modifier.padding(start = 10.dp).size(19.dp),
            tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
internal fun ToggleRow(title: String, value: Boolean, hint: String = "", change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().toggleable(value = value, role = Role.Switch, onValueChange = change)
        .heightIn(min = 52.dp).padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 8.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            Hint(hint)
        }
        Switch(checked = value, onCheckedChange = null)
    }
}

@Composable
internal fun RadioRow(title: String, detail: String, selected: Boolean, enabled: Boolean = true, select: () -> Unit) {
    Row(Modifier.fillMaxWidth().selectable(selected, enabled = enabled, role = Role.RadioButton, onClick = select)
        .heightIn(min = 52.dp).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        RadioButton(selected, onClick = null, enabled = enabled)
        Column(Modifier.weight(1f).padding(start = 12.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            Hint(detail)
        }
    }
}

@Composable
internal fun Action(text: String, enabled: Boolean = true, danger: Boolean = false, action: () -> Unit) {
    TextButton(onClick = action, enabled = enabled, modifier = Modifier.heightIn(min = 48.dp),
        colors = ButtonDefaults.textButtonColors(
            contentColor = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
        )) { Text(text) }
}

@Composable
internal fun Field(
    title: String, text: String, limit: Int = 256, type: KeyboardType = KeyboardType.Text,
    error: String? = null, modifier: Modifier = Modifier, change: (String) -> Unit,
) {
    OutlinedTextField(
        value = text, onValueChange = { if (it.length <= limit) change(it) },
        singleLine = true, label = { Text(title) }, isError = error != null,
        modifier = modifier.fillMaxWidth().heightIn(min = 56.dp),
        shape = RoundedCornerShape(10.dp),
        keyboardOptions = KeyboardOptions(keyboardType = type, autoCorrectEnabled = false),
        supportingText = if (error == null) null else ({ Text(error) }),
    )
}

@Composable
internal fun Option(
    title: String, selected: String, values: List<String>, blank: String = "Inherit",
    display: (String) -> String = { pretty(it) }, change: (String) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    fun name(v: String) = if (v.isEmpty()) blank else display(v)
    SettingRow(title, name(selected)) { open = true }
    if (open) AlertDialog(
        onDismissRequest = { open = false },
        title = { Text(title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()).selectableGroup()) {
                values.distinct().forEach { value ->
                    RadioRow(name(value), "", selected == value) { open = false; change(value) }
                }
            }
        },
        confirmButton = { Action("Cancel") { open = false } },
    )
}

@Composable
internal fun AskText(
    title: String, field: String, submit: String, initial: String = "", limit: Int = 100, hint: String = "",
    dismiss: () -> Unit, onSubmit: (String) -> Unit,
) {
    var input by remember { mutableStateOf(initial) }
    var error by remember { mutableStateOf<String?>(null) }
    val focus = remember { FocusRequester() }
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text(title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Field(field, input, limit, error = error, modifier = Modifier.focusRequester(focus)) {
                    input = it
                    error = null
                }
                Hint(hint)
                LaunchedEffect(Unit) { focus.requestFocus() }
            }
        },
        dismissButton = { Action("Cancel", action = dismiss) },
        confirmButton = { Action(submit) {
            try { onSubmit(input.trim()); dismiss() } catch (e: PolicyProblem) { error = e.reason }
        } },
    )
}

@Composable
internal fun OrderedActions(
    label: String, index: Int, size: Int, canRemove: Boolean = true, move: (Int) -> Unit, remove: () -> Unit,
) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
        Text("${index + 1} of $size", Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
        SymbolButton(Icons.Default.KeyboardArrowUp, "Move $label up", index > 0) { move(index - 1) }
        SymbolButton(Icons.Default.KeyboardArrowDown, "Move $label down", index + 1 < size) { move(index + 1) }
        SymbolButton(Icons.Default.Delete, "Remove $label", canRemove, remove)
    }
}

@Composable
internal fun PickRow(
    title: String, value: Pick, catalog: Catalog, clear: String? = null,
    allowMoa: Boolean = true, fixedProvider: String? = null, change: (Pick) -> Unit,
) {
    var show by remember { mutableStateOf(false) }
    SettingRow(title, if (value.empty) clear ?: "Choose a model" else catalog.display(value)) { show = true }
    if (show) ModelPicker(title, value, catalog, clear, allowMoa, fixedProvider,
        dismiss = { show = false }, choose = { show = false; change(it) })
}

@Composable
private fun ModelPicker(
    title: String, value: Pick, catalog: Catalog, clear: String?, allowMoa: Boolean, fixed: String?,
    dismiss: () -> Unit, choose: (Pick) -> Unit,
) {
    var query by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf(fixed.orEmpty()) }
    var manual by remember { mutableStateOf(false) }
    val choices = remember(catalog, value, allowMoa, fixed) {
        catalog.choices(value, allowMoa).filter { fixed == null || it.provider == fixed }
    }
    val filtered = remember(query, choices, filter) {
        choices.filter { p -> (filter.isEmpty() || filter == p.provider) &&
            ("${p.title} ${catalog.display(p)}").contains(query.trim(), ignoreCase = true) }
    }
    fun back() { if (manual) manual = false else dismiss() }
    Dialog(onDismissRequest = ::back, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize().escape(::back)) {
            Box(Modifier.safeDrawingPadding().imePadding(), contentAlignment = Alignment.TopCenter) {
                Column(Modifier.widthIn(max = 680.dp).fillMaxSize().padding(horizontal = 16.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        SymbolButton(Icons.AutoMirrored.Filled.ArrowBack, "Back", action = ::back)
                        Text(if (manual) "Enter model IDs" else title, Modifier.weight(1f).semantics { heading() },
                            style = MaterialTheme.typography.titleLarge)
                    }
                    if (manual) {
                        ManualPick(value, fixed, allowMoa, catalog, choose)
                    } else {
                        val focus = remember { FocusRequester() }
                        Field("Search names and IDs", query, 200, modifier = Modifier.focusRequester(focus)) { query = it }
                        LazyColumn(Modifier.weight(1f).selectableGroup(), contentPadding = PaddingValues(bottom = 20.dp)) {
                            if (fixed == null && choices.distinctBy { it.provider }.size > 1) item {
                                Option("Provider", filter, listOf("") + choices.map { it.provider }.distinct(), "All providers",
                                    display = { id -> catalog.menus.providerName(id) ?: catalog.providers.find { it.id == id }?.name ?: id }) {
                                    filter = it
                                }
                            }
                            if (value.model.isNotEmpty()) item { SettingRow("Current model", value.title) }
                            if (clear != null && fixed == null) item {
                                RadioRow(clear, "", value.empty) { choose(Pick.Empty) }
                            }
                            item { Action("Enter model IDs") { manual = true } }
                            if (filtered.isEmpty()) item { Hint("No matching models. Change the filter or enter the IDs.") }
                            items(filtered, key = { modelKey(it.provider, it.model) }) { pick ->
                                val shown = catalog.display(pick)
                                val unavailable = catalog.unavailable(pick)
                                val detail = listOfNotNull(pick.title.takeIf { it != shown },
                                    "Unavailable".takeIf { unavailable }).joinToString(" · ")
                                RadioRow(shown, detail, value == pick, enabled = !unavailable) { choose(pick) }
                            }
                        }
                        LaunchedEffect(Unit) { focus.requestFocus() }
                    }
                }
            }
        }
    }
}

@Composable
private fun ManualPick(value: Pick, fixed: String?, allowMoa: Boolean, catalog: Catalog, choose: (Pick) -> Unit) {
    var provider by remember { mutableStateOf(fixed ?: value.provider) }
    var model by remember { mutableStateOf(value.model) }
    var error by remember { mutableStateOf<String?>(null) }
    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Hint("Enter only the original IDs. No availability check or model request will run.")
        if (fixed == null) Field("Provider ID", provider) { provider = it; error = null }
        else SettingRow("Provider", fixed.ifEmpty { "Custom endpoint" })
        Field("Model ID", model, 512) { model = it; error = null }
        error?.let { Notice(it, true) }
        OutlinedButton(onClick = {
            try {
                val picked = Pick(provider.trim(), model.trim())
                picked.check(allowModelOnly = fixed == "")
                ensure(allowMoa || !picked.provider.equals("moa", true), "Choose a different provider.")
                ensure(!catalog.unavailable(picked), "The catalog marks this model unavailable.")
                choose(picked)
            } catch (e: PolicyProblem) { error = e.reason }
        }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Use these IDs") }
    }
}

@Composable
internal fun ChainEditor(
    entries: List<Backup>?, catalog: Catalog, inherited: Boolean = false,
    change: (List<Backup>?) -> Unit,
) {
    val rows = entries.orEmpty()
    if (inherited) {
        var separate by remember { mutableStateOf(rows) }
        ToggleRow("Inherit fallbacks", entries == null, "Turn off to use a separate list, including no fallbacks.") { follow ->
            if (follow) separate = rows
            change(if (follow) null else separate)
        }
    }
    if (entries == null) return
    if (entries.isEmpty()) Hint("No fallback models. A failure will stop here.")
    rows.forEachIndexed { i, entry ->
        HorizontalDivider()
        PickRow("Fallback ${i + 1}", entry.pick, catalog,
            fixedProvider = entry.pick.provider.takeIf { entry.endpoint.isNotBlank() }) {
            change(rows.replacing(i, entry.copy(pick = it)))
        }
        if (entry.endpoint.isNotEmpty()) Hint("This entry uses its saved endpoint.")
        OrderedActions("fallback ${i + 1}", i, rows.size,
            move = { change(rows.move(i, it)) }, remove = { change(rows.without(i)) })
    }
    var adding by remember { mutableStateOf(false) }
    Action("Add fallback model") { adding = true }
    if (adding) ModelPicker("Add fallback", Pick.Empty, catalog, null, true, null, dismiss = { adding = false }) {
        adding = false
        change(rows + Backup(it))
    }
}
