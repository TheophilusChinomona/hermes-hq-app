package com.hqbot.android.projectlook

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Block
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

/** Save submits the staged value. The owner dismisses the dialog after a successful write. */
@Composable
fun ProjectAppearancePicker(
    name: String,
    initial: ProjectAppearance,
    onClose: () -> Unit,
    onSave: (ProjectAppearance) -> Unit,
) {
    ProjectAppearancePicker(name, name, initial, false, onClose, onSave)
}

/** For existing projects, use the real Sessions key for the automatic tint and guard asynchronous saves. */
@Composable
fun ProjectAppearancePicker(
    name: String,
    key: String,
    initial: ProjectAppearance,
    saving: Boolean,
    onClose: () -> Unit,
    onSave: (ProjectAppearance) -> Unit,
) {
    val start = remember(initial) { initial.normalized() }
    val saver = remember(start) { draftSaver(start) }
    var draft by rememberSaveable(key, start, stateSaver = saver) { mutableStateOf(AppearanceDraft(start)) }
    var discard by rememberSaveable(key, start) { mutableStateOf(false) }
    val changed = draft.look != start
    val displayName = name.trim().ifBlank { "New project" }
    fun dismiss() {
        if (!saving) {
            if (changed) discard = true else onClose()
        }
    }

    Dialog(onDismissRequest = ::dismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        BoxWithConstraints(
            modifier = Modifier.widthIn(max = 584.dp).fillMaxWidth().imePadding()
                .padding(horizontal = 12.dp, vertical = 8.dp)
                .onPreviewKeyEvent { event ->
                    if (event.key == Key.Escape && event.type == KeyEventType.KeyDown) {
                        dismiss()
                        true
                    } else false
                },
        ) {
            val compact = maxHeight < 420.dp || LocalDensity.current.fontScale > 1.45f
            Surface(
                modifier = Modifier.fillMaxWidth().heightIn(max = minOf(maxHeight, 780.dp))
                    .testTag("project.look.picker").semantics { paneTitle = "Icon and color" },
                shape = RoundedCornerShape(24.dp),
                color = MaterialTheme.colorScheme.surface,
            ) {
                Column {
                    PickerHeader(
                        compact = compact, saving = saving, changed = changed, onClose = ::dismiss,
                        onSave = { onSave(draft.look) },
                    )
                    if (!compact) AppearancePreview(displayName, key, draft.look)
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    Column(
                        Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())
                            .padding(horizontal = 16.dp, vertical = 8.dp),
                    ) {
                        if (compact) AppearancePreview(displayName, key, draft.look)
                        ColorChoices(draft.look.color, !saving) { draft = draft.chooseColor(it) }
                        StyleChoices(displayName, key, draft, !saving) { draft = it }
                        when (draft.section) {
                            ProjectIconStyle.Emoji -> EmojiChoices(draft, !saving) { draft = it }
                            else -> SymbolChoices(displayName, key, draft, !saving) { draft = it }
                        }
                        if (!draft.look.empty) {
                            TextButton(
                                onClick = { draft = draft.reset() }, enabled = !saving,
                                modifier = Modifier.padding(top = 8.dp).fillMaxWidth().heightIn(min = 48.dp)
                                    .testTag("project.look.reset"),
                            ) { Text("Reset to Default Folder") }
                        }
                    }
                }
            }
        }
    }
    if (discard) {
        AlertDialog(
            onDismissRequest = { discard = false },
            title = { Text("Discard icon changes?") },
            confirmButton = {
                TextButton(onClick = { discard = false; onClose() }) {
                    Text("Discard", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = { TextButton(onClick = { discard = false }) { Text("Keep editing") } },
        )
    }
}

// Restore only the local edits. The caller still owns the full project record and its revision.
private fun draftSaver(initial: ProjectAppearance) = listSaver<AppearanceDraft, String>(
    save = {
        listOf(
            it.look.emoji.orEmpty(), it.look.symbol.orEmpty(), it.look.color?.toString().orEmpty(),
            it.look.style.orEmpty(), it.section.name,
        )
    },
    restore = {
        AppearanceDraft(
            look = initial.copy(
                emoji = it[0].ifEmpty { null }, symbol = it[1].ifEmpty { null },
                color = it[2].toIntOrNull(), style = it[3].ifEmpty { null },
            ),
            section = ProjectIconStyle.valueOf(it[4]),
        )
    },
)

@Composable
private fun PickerHeader(
    compact: Boolean,
    saving: Boolean,
    changed: Boolean,
    onClose: () -> Unit,
    onSave: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().padding(start = 4.dp, end = 12.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onClose, enabled = !saving, modifier = Modifier.size(48.dp)) {
            Icon(Icons.Filled.Close, contentDescription = "Close icon and color")
        }
        Text(
            "Icon and color", Modifier.weight(1f).padding(end = 6.dp).semantics { heading() },
            style = if (compact) MaterialTheme.typography.titleMedium else MaterialTheme.typography.titleLarge,
            maxLines = if (compact) 1 else 2, overflow = TextOverflow.Ellipsis,
        )
        Button(
            onClick = onSave, enabled = changed && !saving,
            modifier = Modifier.heightIn(min = 48.dp).testTag("project.look.save"),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
        ) {
            if (saving) {
                CircularProgressIndicator(
                    Modifier.size(20.dp).semantics { contentDescription = "Saving icon" }, strokeWidth = 2.dp,
                )
            } else Text("Save")
        }
    }
}

@Composable
private fun AppearancePreview(name: String, key: String, look: ProjectAppearance) {
    val summary = look.accessibleLook
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)
            .testTag("project.look.preview").clearAndSetSemantics {
                contentDescription = "Preview, $name, $summary"
            },
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ProjectEmblem(name, key, look, Modifier.size(52.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                summary, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun PickerHeading(label: String) {
    Text(
        label, modifier = Modifier.padding(start = 4.dp, top = 12.dp, bottom = 6.dp).semantics { heading() },
        style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
private fun StyleChoices(
    name: String, key: String, draft: AppearanceDraft, enabled: Boolean, update: (AppearanceDraft) -> Unit,
) {
    PickerHeading("Icon")
    val minimum = with(LocalDensity.current) { maxOf(62.dp, 43.sp.toDp() + 16.dp) }
    ChoiceGrid(ProjectIconStyle.entries, minimum, gap = 6.dp, modifier = Modifier.testTag("project.look.style")) { style ->
        val selected = style == draft.section
        val next = draft.chooseStyle(style)
        val sample = if (style == ProjectIconStyle.Emoji) ProjectAppearance(emoji = "⭐")
            else ProjectAppearance(symbol = projectSymbols.getValue(style).first().id, color = draft.look.color)
        Choice(
            selected, enabled, "project.look.style.${style.wire}", onPick = { update(next) },
        ) {
            Column(
                Modifier.padding(horizontal = 3.dp, vertical = 8.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                ProjectEmblem(name, key, sample, Modifier.size(28.dp))
                Text(
                    style.label, style = MaterialTheme.typography.labelMedium,
                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                )
            }
        }
    }
}

@Composable
private fun ColorChoices(current: Int?, enabled: Boolean, onPick: (Int?) -> Unit) {
    PickerHeading("Color")
    val choices: List<Int?> = listOf<Int?>(null) + projectColorNames.indices
    ChoiceGrid(choices, minimum = 48.dp, gap = 0.dp) { index ->
        val selected = current == index
        val label = index?.let { projectColorNames[it] } ?: "None"
        Choice(
            selected, enabled, "sessions.projectSettings.color.${index ?: "none"}",
            label = label, swatch = true, onPick = { onPick(index) },
        ) {
            val scheme = MaterialTheme.colorScheme
            val ring = if (selected) Modifier.border(2.dp, scheme.primary, CircleShape) else Modifier
            Box(Modifier.size(38.dp).then(ring), contentAlignment = Alignment.Center) {
                if (index == null) {
                    Icon(Icons.Filled.Block, null, Modifier.size(28.dp), tint = scheme.onSurfaceVariant)
                } else {
                    val color = projectSwatches[index]
                    Box(
                        Modifier.size(28.dp).background(color, CircleShape)
                            .border(1.dp, scheme.onSurface.copy(alpha = .12f), CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (selected) Icon(Icons.Filled.Check, null, Modifier.size(18.dp), tint = color.contrastInk())
                    }
                }
            }
        }
    }
}

@Composable
private fun EmojiChoices(draft: AppearanceDraft, enabled: Boolean, update: (AppearanceDraft) -> Unit) {
    val focus = LocalFocusManager.current
    val emoji = draft.look.emoji.orEmpty()
    PickerHeading("Emoji")
    OutlinedTextField(
        value = emoji, onValueChange = { update(draft.editEmoji(it)) }, enabled = enabled,
        modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp).testTag("sessions.projectSettings.emoji"),
        label = { Text("Custom emoji") }, singleLine = true,
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
        trailingIcon = {
            if (emoji.isNotEmpty()) {
                IconButton(
                    onClick = { update(draft.editEmoji("")) }, enabled = enabled,
                    modifier = Modifier.size(48.dp).testTag("sessions.projectSettings.emojiClear"),
                ) { Icon(Icons.Filled.Close, "Clear icon") }
            }
        },
    )
    ChoiceGrid(projectEmojis.indices.toList(), minimum = 48.dp, gap = 6.dp) { index ->
        val item = projectEmojis[index]
        val selected = emoji == item
        Choice(
            selected, enabled, "project.look.emoji.$index", label = item, role = Role.Button,
            onPick = {
                focus.clearFocus()
                update(draft.chooseEmoji(item))
            },
        ) {
            Text(
                item, Modifier.clearAndSetSemantics { }, maxLines = 1,
                fontSize = with(LocalDensity.current) { 24.dp.toSp() },
            )
        }
    }
}

@Composable
private fun SymbolChoices(
    name: String, key: String, draft: AppearanceDraft, enabled: Boolean, update: (AppearanceDraft) -> Unit,
) {
    HorizontalDivider(Modifier.padding(vertical = 10.dp))
    ChoiceGrid(projectSymbols.getValue(draft.section), minimum = 48.dp, gap = 6.dp) { glyph ->
        val id = glyph.id
        val example = draft.look.copy(emoji = null, symbol = id, style = null)
        Choice(
            selected = draft.look.symbol == id, enabled = enabled,
            tag = "project.look.symbol.$id", label = glyph.label, role = Role.Button,
            onPick = { update(draft.chooseSymbol(glyph)) },
        ) { ProjectEmblem(name, key, example, Modifier.size(28.dp)) }
    }
}

/** Preserve aligned columns on the last row and let large type or a narrow dialog use fewer columns. */
@Composable
private fun <T> ChoiceGrid(
    items: List<T>, minimum: Dp, gap: Dp, modifier: Modifier = Modifier, cell: @Composable (T) -> Unit,
) {
    BoxWithConstraints(modifier.fillMaxWidth().selectableGroup()) {
        val capacity = ((maxWidth + gap) / (minimum + gap)).toInt().coerceIn(1, items.size)
        val rows = (items.size + capacity - 1) / capacity
        val columns = (items.size + rows - 1) / rows
        Column(verticalArrangement = Arrangement.spacedBy(gap)) {
            items.chunked(columns).forEach { row ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                    row.forEach { value -> Box(Modifier.weight(1f)) { cell(value) } }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun Choice(
    selected: Boolean,
    enabled: Boolean,
    tag: String,
    label: String? = null,
    swatch: Boolean = false,
    role: Role = Role.RadioButton,
    onPick: () -> Unit,
    content: @Composable () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(12.dp)
    var focused by remember { mutableStateOf(false) }
    val stroke = when {
        focused -> Modifier.border(2.dp, scheme.onSurface, shape)
        selected && !swatch -> Modifier.border(2.dp, scheme.primary, shape)
        else -> Modifier
    }
    val surface = when {
        swatch -> scheme.surface
        selected -> scheme.secondaryContainer
        else -> scheme.surfaceContainerLow
    }
    Box(
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(shape).background(surface)
            .then(stroke).onFocusChanged { focused = it.isFocused }
            .selectable(selected, enabled = enabled, role = role, onClick = onPick)
            .testTag(tag).semantics { if (label != null) contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        CompositionLocalProvider(
            LocalContentColor provides if (selected && !swatch) scheme.onSecondaryContainer else scheme.onSurface,
        ) { content() }
    }
}
