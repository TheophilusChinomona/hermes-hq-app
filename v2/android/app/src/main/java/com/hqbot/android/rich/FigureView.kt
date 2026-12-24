package com.hqbot.android.rich

import android.view.KeyEvent as AKey
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

internal class ReplyFigure(
    val title: String, val source: String, val description: String, val scene: VectorScene, val formula: Boolean,
)

@Composable
private fun FigureThumbnail(figure: ReplyFigure, palette: ScenePalette, expand: () -> Unit) {
    val painter = remember(palette) { VectorPainter(palette) }
    val scene = figure.scene
    val formula = figure.formula
    val description = figure.description
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val space = maxWidth.value.coerceAtLeast(1f)
        val cap = if (formula) 210f else 300f
        val scale = minOf((space - 12f).coerceAtLeast(1f) / scene.width, (cap - 12f) / scene.height,
            LocalDensity.current.fontScale.coerceIn(1f, 2f))
        val drawHeight = (scene.height * scale + 12f).coerceIn(if (formula) 48f else 80f, cap)
        Canvas(Modifier.fillMaxWidth().height(drawHeight.dp).clipToBounds()
            .clickable(role = Role.Button, onClickLabel = if (formula) "Expand formula" else "Expand diagram", onClick = expand)
            .semantics { contentDescription = description }
            .testTag(if (formula) "rich.equation" else "rich.diagram")) {
            val factor = scale * density
            drawIntoCanvas { canvas ->
                painter.draw(canvas.nativeCanvas, scene, (size.width - scene.width * factor) / 2,
                    (size.height - scene.height * factor) / 2, factor)
            }
        }
    }
}

@Composable
internal fun DiagramCard(piece: ReplyPiece.Diagram, onDraft: (String) -> Unit) {
    val chart = piece.chart
    val colors = scenePalette()
    var source by remember(chart) { mutableStateOf(false) }
    var expanded by remember(chart) { mutableStateOf(false) }
    var ready by remember(chart) { mutableStateOf(false) }
    var figure by remember(chart) { mutableStateOf<ReplyFigure?>(null) }
    LaunchedEffect(chart) {
        figure = withContext(Dispatchers.Default) {
            ChartLayout(AndroidWidths()).scene(chart)?.let {
                ReplyFigure(chart.kind, piece.definition, chart.description(), it, false)
            }
        }
        ready = true
    }
    val drawing = figure
    if (ready && drawing == null) {
        SourceCard(piece.source, "Mermaid source")
        return
    }
    val transfers = rememberRichTransfers()
    RichCard {
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(chart.kind, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
            RichIcon(if (source) Icons.Outlined.AccountTree else Icons.Outlined.Code,
                if (source) "Show diagram" else "Show source") { source = !source; transfers.clear() }
            if (source) {
                RichIcon(Icons.Outlined.ContentCopy, "Copy diagram source", !transfers.busy) {
                    transfers.copy(piece.definition, "Mermaid")
                }
            } else {
                RichIcon(Icons.Outlined.Image, "Copy diagram image", drawing != null && !transfers.busy) {
                    if (drawing != null) transfers.copyImage(drawing.scene, colors)
                }
            }
            RichIcon(Icons.Outlined.OpenInFull, "Expand diagram", drawing != null) { expanded = true }
        }
        HorizontalDivider()
        when {
            source -> Text(piece.definition, Modifier.fillMaxWidth().clickable(onClickLabel = "View full source") { expanded = true }
                .padding(12.dp), maxLines = 10, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall,
                fontFamily = FontFamily.Monospace)
            drawing != null -> FigureThumbnail(drawing, colors) { expanded = true }
            else -> Box(Modifier.fillMaxWidth().height(94.dp), contentAlignment = Alignment.Center) {
                Text("Drawing diagram…", style = MaterialTheme.typography.bodySmall)
            }
        }
        Notice(transfers.notice)
    }
    if (expanded && drawing != null) FigureViewer(drawing, source, { expanded = false }, onDraft)
}

@Composable
internal fun DisplayEquation(piece: ReplyPiece.Equation, color: Color, onDraft: (String) -> Unit) {
    val tex = piece.formula.tex
    val figure = remember(tex) {
        Typesetter.set(tex, true, AndroidWidths())?.let { ReplyFigure("Formula", tex, "Formula. $tex", it, true) }
    }
    var expanded by remember(tex) { mutableStateOf(false) }
    if (figure == null) {
        SourceCard(piece.source, "Formula source")
        return
    }
    FigureThumbnail(figure, scenePalette(color)) { expanded = true }
    if (expanded) FigureViewer(figure, false, { expanded = false }, onDraft)
}

@Composable
internal fun FigureViewer(figure: ReplyFigure, showSource: Boolean, close: () -> Unit, onDraft: (String) -> Unit) {
    var source by remember(figure) { mutableStateOf(showSource) }
    var question by remember(figure) { mutableStateOf(false) }
    val colors = scenePalette()
    val back: () -> Unit = { if (source) source = false else close() }
    RichDialog(figure.title, back) {
        val transfers = rememberRichTransfers()
        var lens by remember(figure) { mutableStateOf(Lens()) }
        var size by remember { mutableStateOf(IntSize.Zero) }
        val density = LocalDensity.current
        val viewport = remember(size, density, figure) {
            SceneViewport(size.width.toFloat(), size.height.toFloat(), figure.scene,
                density.density * density.fontScale.coerceAtLeast(1f))
        }
        val percent = "${(viewport.clamp(lens).zoom * 100).roundToInt()}%"
        RichTopBar(if (source) "Source" else figure.title, back) {
            RichIcon(if (source) Icons.Outlined.Visibility else Icons.Outlined.Code,
                if (source) "Show preview" else "Show source") { source = !source; transfers.clear() }
            RichIcon(Icons.Outlined.ContentCopy, if (figure.formula) "Copy TeX" else "Copy diagram source", !transfers.busy) {
                transfers.copy(figure.source, figure.title)
            }
            if (!figure.formula) RichIcon(Icons.Outlined.Image, "Copy diagram image", !transfers.busy) {
                transfers.copyImage(figure.scene, colors)
            }
        }
        HorizontalDivider()
        if (source) DefinitionText(figure.source, Modifier.weight(1f)) else {
            VectorStage(figure, colors, viewport, lens, { lens = it }, percent,
                Modifier.fillMaxWidth().weight(1f).onSizeChanged { size = it })
        }
        HorizontalDivider()
        Notice(transfers.notice)
        ActionStrip {
            if (!source) {
                RichIcon(Icons.Outlined.Remove, "Zoom out", lens.zoom > .501f) { lens = viewport.step(lens, false) }
                TextButton(onClick = { lens = Lens() }, modifier = Modifier.semantics { contentDescription = "Reset zoom, $percent" }) {
                    Text(percent)
                }
                RichIcon(Icons.Outlined.Add, "Zoom in", lens.zoom < viewport.maxZoom) { lens = viewport.step(lens, true) }
            }
            if (!figure.formula && !source) {
                TextButton(onClick = { transfers.savePng(figure.scene, colors) }, enabled = !transfers.busy) { Text("Save PNG") }
            } else {
                TextButton(onClick = {
                    transfers.saveText(figure.source, if (figure.formula) "formula.tex" else "diagram.mmd", "text/plain")
                }, enabled = !transfers.busy) { Text("Save source") }
            }
            if (figure.source.length <= 12_000) TextButton(onClick = { question = true }, enabled = !transfers.busy) {
                Text("Ask about this")
            }
        }
    }
    if (question) QuestionReview(figure.source, { question = false }) {
        question = false
        close()
        onDraft(it)
    }
}

@Composable
private fun VectorStage(
    figure: ReplyFigure, palette: ScenePalette, viewport: SceneViewport, lens: Lens, change: (Lens) -> Unit,
    percent: String, modifier: Modifier,
) {
    val painter = remember(palette) { VectorPainter(palette) }
    val focus = remember { FocusRequester() }
    val current by rememberUpdatedState(lens)
    val update by rememberUpdatedState(change)
    var focused by remember { mutableStateOf(false) }
    fun pan(x: Float, y: Float): Boolean {
        val moved = viewport.change(current, panX = viewport.width * x / 4, panY = viewport.height * y / 4)
        if (moved == current) return false
        update(moved)
        return true
    }
    LaunchedEffect(figure) { focus.requestFocus() }
    Canvas(modifier.clipToBounds().background(palette.paper)
        .then(if (focused) Modifier.border(2.dp, palette.accent) else Modifier)
        .testTag("rich.viewer")
        .focusRequester(focus).onFocusChanged { focused = it.isFocused }
        .onKeyEvent { event ->
            val key = event.nativeKeyEvent
            if (key.action != AKey.ACTION_DOWN) false else when (key.keyCode) {
                AKey.KEYCODE_PLUS, AKey.KEYCODE_EQUALS, AKey.KEYCODE_NUMPAD_ADD -> { update(viewport.step(current, true)); true }
                AKey.KEYCODE_MINUS, AKey.KEYCODE_NUMPAD_SUBTRACT -> { update(viewport.step(current, false)); true }
                AKey.KEYCODE_0, AKey.KEYCODE_NUMPAD_0, AKey.KEYCODE_MOVE_HOME -> { update(Lens()); true }
                AKey.KEYCODE_DPAD_LEFT -> pan(1f, 0f)
                AKey.KEYCODE_DPAD_RIGHT -> pan(-1f, 0f)
                AKey.KEYCODE_DPAD_UP -> pan(0f, 1f)
                AKey.KEYCODE_DPAD_DOWN -> pan(0f, -1f)
                AKey.KEYCODE_ENTER, AKey.KEYCODE_DPAD_CENTER -> {
                    update(viewport.toggle(current, viewport.width / 2, viewport.height / 2)); true
                }
                else -> false
            }
        }.focusable()
        .pointerInput(viewport) {
            detectTapGestures(onDoubleTap = { at -> update(viewport.toggle(current, at.x, at.y)) })
        }
        .pointerInput(viewport) {
            detectTransformGestures { centroid, pan, zoom, _ ->
                update(viewport.change(current, zoom, centroid.x, centroid.y, pan.x, pan.y))
            }
        }
        .semantics {
            role = Role.Image
            contentDescription = figure.description
            stateDescription = "Zoom $percent"
            customActions = listOf(
                CustomAccessibilityAction("Zoom in") { update(viewport.step(current, true)); true },
                CustomAccessibilityAction("Zoom out") { update(viewport.step(current, false)); true },
                CustomAccessibilityAction("Reset zoom") { update(Lens()); true },
                CustomAccessibilityAction("Pan left") { pan(1f, 0f) }, CustomAccessibilityAction("Pan right") { pan(-1f, 0f) },
                CustomAccessibilityAction("Pan up") { pan(0f, 1f) }, CustomAccessibilityAction("Pan down") { pan(0f, -1f) },
            )
        }) {
        val bounds = viewport.bounds(lens)
        drawIntoCanvas { painter.draw(it.nativeCanvas, figure.scene, bounds.left, bounds.top, bounds.width / figure.scene.width) }
    }
}
