package com.hqbot.android.gallery

import android.view.accessibility.AccessibilityManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Redo
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.outlined.BorderColor
import androidx.compose.material.icons.outlined.CropSquare
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.NorthEast
import androidx.compose.material.icons.outlined.NoteAdd
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

private val historySaver = Saver<MarkHistory, ByteArray>(
    save = { it.save() },
    restore = { MarkHistory.restore(it) },
)

@Composable
internal fun PhotoPreview(
    info: AttachmentInfo,
    identity: String,
    data: ByteArray,
    header: @Composable (String?) -> Unit,
    onDraft: (suspend (String, String, ByteArray) -> Boolean)?,
    onClose: () -> Unit,
    onPage: ((Int) -> Unit)?,
) {
    var retry by remember { mutableIntStateOf(0) }
    val preview = rememberPreview(data, retry) { decodePhoto(data) }
    val photo = preview.value
    val zoom = rememberGalleryZoom()
    val accessibility = LocalContext.current.getSystemService(AccessibilityManager::class.java)
    var hidden by remember { mutableStateOf(false) }
    var editing by rememberSaveable { mutableStateOf(false) }
    var history by rememberSaveable(stateSaver = historySaver) { mutableStateOf(MarkHistory()) }
    var tool by rememberSaveable { mutableStateOf(InkTool.Pen) }
    var color by rememberSaveable { mutableStateOf(InkColor.Red) }
    var discard by rememberSaveable { mutableStateOf(false) }
    var review by rememberSaveable { mutableStateOf(false) }
    var noteTarget by rememberSaveable { mutableStateOf<Int?>(null) }
    var pinX by rememberSaveable { mutableFloatStateOf(.5f) }
    var pinY by rememberSaveable { mutableFloatStateOf(.5f) }
    var warning by remember { mutableStateOf<String?>(null) }

    fun exitEditor() {
        history = MarkHistory()
        warning = null
        discard = false
        review = false
        noteTarget = null
        editing = false
    }

    fun back() {
        when {
            noteTarget != null -> noteTarget = null
            review -> review = false
            discard -> discard = false
            hidden -> hidden = false
            !editing -> onClose()
            !history.sheet.empty -> discard = true
            else -> exitEditor()
        }
    }
    BackHandler(enabled = editing || hidden) { back() }
    LaunchedEffect(warning) {
        if (warning != null) {
            delay(4_500)
            warning = null
        }
    }
    val editor = if (editing) StageEditor(
        history.sheet, tool, color,
        commit = { history = history.edit(it) },
        pin = { index, point ->
            pinX = point.x
            pinY = point.y
            noteTarget = index
        },
        limit = { warning = it },
    ) else null

    Column(
        Modifier.fillMaxSize()
            .onPreviewKeyEvent { event ->
                if (!editing || event.type != KeyEventType.KeyDown || !(event.isCtrlPressed || event.isMetaPressed)) {
                    false
                } else when (event.key) {
                    Key.Z -> {
                        history = if (event.isShiftPressed) history.redo() else history.undo()
                        true
                    }
                    Key.Y -> { history = history.redo(); true }
                    else -> false
                }
            }
            .onKeyEvent {
                if (it.key == Key.Escape && it.type == KeyEventType.KeyDown) {
                    back()
                    true
                } else false
            },
    ) {
        if (editing) {
            MarkupHeader(
                history, photo != null, ::back, { history = history.undo() }, { history = history.redo() },
                { history = history.edit(history.sheet.copy(marks = emptyList())) }, { review = true },
            )
        } else if (!hidden) {
            header(photo?.let { "${it.original.width} × ${it.original.height}" })
        }
        warning?.let {
            Text(
                it, Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite },
                color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall,
            )
        }
        Box(
            Modifier.fillMaxWidth().weight(1f)
                .background(if (hidden) Color.Black else MaterialTheme.colorScheme.surfaceContainer),
        ) {
            when {
                !preview.finished -> PreviewLoading("Loading photo")
                photo == null -> PreviewMessage(
                    "This picture couldn’t be decoded. It may be damaged or too large.",
                    FileKind.Photo, "Try again",
                ) { retry++ }
                else -> PhotoStage(
                    photo.bitmap, if (editing) "Draw on ${info.name}" else "Photo, ${info.name}",
                    zoom, Modifier.fillMaxSize(), editor,
                    onTap = { if (hidden || accessibility?.isTouchExplorationEnabled != true) hidden = !hidden },
                    onSwipeAway = onClose,
                    onPage = if (editing) null else onPage,
                )
            }
        }
        if (photo != null && !hidden) {
            if (editing) {
                MarkupTools(
                    tool, color, history.sheet.note.isNotEmpty(), zoom,
                    { tool = it }, { color = it }, { noteTarget = -1 },
                )
            } else {
                ToolStrip {
                    ZoomControls(zoom)
                    Spacer(Modifier.width(12.dp))
                    if (onDraft != null) FilledTonalButton(onClick = { editing = true }, modifier = Modifier.testTag("viewer.markup")) {
                        Icon(Icons.Outlined.Edit, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Mark up", maxLines = 1)
                    }
                }
            }
        }
    }

    if (discard) AlertDialog(
        onDismissRequest = { discard = false },
        title = { Text("Discard your markup?") },
        text = { Text("The original picture will stay unchanged.") },
        confirmButton = {
            TextButton(onClick = ::exitEditor, modifier = Modifier.testTag("markup.discard")) {
                Text("Discard markup", color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = { TextButton(onClick = { discard = false }) { Text("Keep editing") } },
    )
    noteTarget?.let { target ->
        val words = if (target < 0) history.sheet.note else history.sheet.pins.getOrNull(target - 1)?.note.orEmpty()
        NoteEditor(target, words, { noteTarget = null }) { text ->
            val next = when {
                target < 0 -> history.sheet.copy(note = text.orEmpty())
                target > 0 -> history.sheet.replacePin(target, text)
                else -> history.sheet.withMark(
                    InkMark(InkTool.Pin, color, listOf(InkPoint(pinX, pinY)), text.orEmpty()),
                )
            }
            if (next == null) warning = "Erase a mark before adding another pin."
            else history = history.edit(next)
            noteTarget = null
        }
    }
    if (review && photo != null && onDraft != null) {
        ReviewMarkup(
            photo.bitmap, history.sheet, info.markedName, identity,
            { review = false }, onDraft, {
                // A successful handoff ends the edit even when the caller keeps
                // the navigation entry alive for another copy of this picture.
                exitEditor()
                onClose()
            },
        )
    }
}

@Composable
private fun MarkupHeader(
    history: MarkHistory,
    ready: Boolean,
    back: () -> Unit,
    undo: () -> Unit,
    redo: () -> Unit,
    clear: () -> Unit,
    review: () -> Unit,
) {
    BoxWithConstraints(Modifier.fillMaxWidth().testTag("markup.editor")) {
        val scale = LocalDensity.current.fontScale
        val compact = maxWidth < 312.dp || maxWidth < 360.dp && scale > 1.25f
        val hasTitle = maxWidth >= 420.dp * scale.coerceAtLeast(1f)
        val canReview = ready && !history.sheet.empty
        val scroll = if (maxWidth < 248.dp) Modifier.horizontalScroll(rememberScrollState()) else Modifier
        Row(
            Modifier.fillMaxWidth().then(scroll).padding(horizontal = 4.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ViewerAction(Icons.AutoMirrored.Outlined.ArrowBack, "Cancel markup", "markup.cancel", onClick = back)
            if (hasTitle) {
                Text("Mark up", Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.typography.titleMedium)
            } else Spacer(Modifier.weight(1f))
            ViewerAction(Icons.AutoMirrored.Outlined.Undo, "Undo mark", "markup.undo", history.before.isNotEmpty(), undo)
            ViewerAction(Icons.AutoMirrored.Outlined.Redo, "Redo mark", "markup.redo", history.after.isNotEmpty(), redo)
            ViewerAction(Icons.Outlined.DeleteOutline, "Clear marks", "markup.clear", history.sheet.marks.isNotEmpty(), clear)
            if (compact) {
                FilledIconButton(onClick = review, enabled = canReview, modifier = Modifier.testTag("markup.submit")) {
                    Icon(Icons.Rounded.Check, "Review copy")
                }
            } else {
                Button(onClick = review, enabled = canReview, modifier = Modifier.testTag("markup.submit")) {
                    Text("Review", maxLines = 1)
                }
            }
        }
    }
}

@Composable
private fun MarkupTools(
    tool: InkTool,
    color: InkColor,
    hasNote: Boolean,
    zoom: GalleryZoom,
    selectTool: (InkTool) -> Unit,
    selectColor: (InkColor) -> Unit,
    editNote: () -> Unit,
) {
    val tools: @Composable () -> Unit = {
        InkTool.entries.forEach { item ->
            val chosen = tool == item
            val tint = if (chosen) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface
            IconButton(
                onClick = { selectTool(item) },
                modifier = Modifier.size(48.dp).testTag("markup.tool.${item.name.lowercase()}")
                    .semantics { selected = chosen; contentDescription = item.label },
            ) {
                val icon = when (item) {
                    InkTool.Pen -> Icons.Outlined.Edit
                    InkTool.Highlighter -> Icons.Outlined.BorderColor
                    InkTool.Arrow -> Icons.Outlined.NorthEast
                    InkTool.Box -> Icons.Outlined.CropSquare
                    InkTool.Pin -> Icons.Outlined.PushPin
                    InkTool.Eraser -> null
                }
                Box(
                    Modifier.size(40.dp).background(
                        if (chosen) MaterialTheme.colorScheme.primaryContainer else Color.Transparent,
                        MaterialTheme.shapes.medium,
                    ),
                    contentAlignment = Alignment.Center,
                ) {
                    if (icon == null) EraserIcon(tint) else Icon(icon, null, tint = tint)
                }
            }
        }
    }
    val palette: @Composable () -> Unit = {
        InkColor.entries.forEach { item ->
            val chosen = item == color
            val pigment = Color(item.rgb)
            IconButton(
                onClick = { selectColor(item) },
                modifier = Modifier.size(48.dp).testTag("markup.color.${item.name.lowercase()}")
                    .semantics { selected = chosen; contentDescription = "${item.name} ink" },
            ) {
                Box(
                    Modifier.size(36.dp).border(
                        2.dp, if (chosen) MaterialTheme.colorScheme.onSurface else Color.Transparent, CircleShape,
                    ).padding(4.dp).background(pigment, CircleShape)
                        .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = .48f), CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    if (chosen) Icon(
                        Icons.Rounded.Check, null, Modifier.size(18.dp),
                        tint = if (pigment.luminance() > .18f) Color.Black else Color.White,
                    )
                }
            }
        }
    }
    val actions: @Composable () -> Unit = {
        ZoomControls(zoom)
        TextButton(onClick = editNote, modifier = Modifier.testTag("markup.note")) {
            Icon(Icons.Outlined.NoteAdd, null, Modifier.size(20.dp))
            Spacer(Modifier.width(6.dp))
            Text(if (hasNote) "Edit note" else "Add note", maxLines = 1)
        }
    }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val width = maxWidth
        val room = maxHeight
        Column(verticalArrangement = Arrangement.Center) {
            when {
                width >= 900.dp || room < 200.dp -> ToolStrip { tools(); palette(); actions() }
                width >= 590.dp -> {
                    ToolStrip { tools(); palette() }
                    ToolStrip { actions() }
                }
                room < 300.dp -> {
                    ToolStrip { tools() }
                    ToolStrip { palette(); actions() }
                }
                else -> {
                    ToolStrip { tools() }
                    ToolStrip { palette() }
                    ToolStrip { actions() }
                }
            }
        }
    }
}

@Composable
private fun EraserIcon(tint: Color) {
    Canvas(Modifier.size(24.dp)) {
        val unit = size.minDimension / 24f
        val outline = Path().apply {
            moveTo(3 * unit, 15 * unit)
            lineTo(14 * unit, 4 * unit)
            lineTo(21 * unit, 11 * unit)
            lineTo(12 * unit, 20 * unit)
            lineTo(8 * unit, 20 * unit)
            close()
            moveTo(8 * unit, 10 * unit)
            lineTo(15 * unit, 17 * unit)
        }
        drawPath(outline, tint, style = Stroke(2f * unit, join = StrokeJoin.Round))
        drawLine(tint, Offset(11 * unit, 20 * unit), Offset(21 * unit, 20 * unit), 2 * unit, StrokeCap.Round)
    }
}
