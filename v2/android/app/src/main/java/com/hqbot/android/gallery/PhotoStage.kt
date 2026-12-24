package com.hqbot.android.gallery

import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ZoomIn
import androidx.compose.material.icons.outlined.ZoomOut
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.roundToInt

internal class GalleryZoom(initial: PhotoPose = PhotoPose()) {
    var pose by mutableStateOf(initial)
    var extent by mutableStateOf(IntSize.Zero)
    val fitted get() = pose.zoom <= 1.001f
    val percent get() = "${(pose.zoom * 100).roundToInt()}%"

    fun frame(bitmap: Bitmap) = PhotoFrame(
        extent.width.coerceAtLeast(1).toFloat(), extent.height.coerceAtLeast(1).toFloat(),
        bitmap.width, bitmap.height, pose,
    )

    fun step(delta: Float) {
        val zoom = (pose.zoom + delta).coerceIn(1f, MAX_ZOOM)
        pose = if (zoom == 1f) PhotoPose() else pose.copy(zoom = zoom)
    }

    fun reset() {
        pose = PhotoPose()
    }
}

@Composable
internal fun rememberGalleryZoom(): GalleryZoom = rememberSaveable(
    saver = listSaver<GalleryZoom, Float>(
        save = { listOf(it.pose.zoom, it.pose.x, it.pose.y) },
        restore = { GalleryZoom(PhotoPose(it[0], it[1], it[2])) },
    ),
) { GalleryZoom() }

@Composable
internal fun ZoomControls(zoom: GalleryZoom) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        ViewerAction(Icons.Outlined.ZoomOut, "Zoom out", "viewer.zoom.out", !zoom.fitted) { zoom.step(-.5f) }
        TextButton(
            onClick = zoom::reset,
            modifier = Modifier.widthIn(min = 56.dp).testTag("viewer.zoom.fit").semantics {
                contentDescription = "Fit to window"
                stateDescription = zoom.percent
            },
        ) { Text(if (zoom.fitted) "Fit" else zoom.percent, maxLines = 1) }
        ViewerAction(Icons.Outlined.ZoomIn, "Zoom in", "viewer.zoom.in", zoom.pose.zoom < MAX_ZOOM) {
            zoom.step(.5f)
        }
    }
}

internal class StageEditor(
    val sheet: MarkSheet,
    val tool: InkTool,
    val color: InkColor,
    val commit: (MarkSheet) -> Unit,
    val pin: (number: Int, point: InkPoint) -> Unit,
    val limit: (String) -> Unit,
)

// A gesture is provisional until the final up. A second pointer switches to pan/zoom
// and drops the entire unfinished mark or erasure, including any hit on the first down.
private class MarkInput(private val editor: StageEditor?) {
    private var stroke: NewStroke? = null
    private var previous: InkPoint? = null
    var live by mutableStateOf<InkMark?>(null)
        private set
    var erased by mutableStateOf<MarkSheet?>(null)
        private set
    val active get() = previous != null

    fun begin(point: InkPoint, frame: PhotoFrame, radius: Float) {
        val edit = editor ?: return
        cancel()
        previous = point
        when (edit.tool) {
            InkTool.Eraser -> erased = edit.sheet.erased(point, frame, radius)
            InkTool.Pin -> Unit
            else -> {
                stroke = NewStroke(edit.tool, edit.color, point, MAX_POINTS - edit.sheet.pointCount)
                live = stroke?.preview()
            }
        }
    }

    fun move(point: InkPoint, frame: PhotoFrame, radius: Float) {
        if (!active || point == previous) return
        previous = point
        erased = erased?.erased(point, frame, radius)
        stroke?.let {
            it.extend(point)
            live = it.preview()
        }
    }

    fun finish(point: InkPoint, frame: PhotoFrame, radius: Float) {
        val edit = editor ?: return
        if (!active) return
        move(point, frame, radius)
        val mark = stroke?.finish(frame, radius / 2f)
        val cleared = erased
        cancel()
        if (cleared != null) {
            edit.commit(cleared)
        } else if (edit.tool == InkTool.Pin) {
            val hit = edit.sheet.pins.indexOfLast { it.touches(point, frame, radius) }
            when {
                hit >= 0 -> edit.pin(hit + 1, edit.sheet.pins[hit].points.first())
                edit.sheet.pins.size >= MAX_PINS -> edit.limit("You can add up to $MAX_PINS pins. Edit or erase a pin to continue.")
                else -> edit.pin(0, point)
            }
        } else if (mark != null) {
            val next = edit.sheet.withMark(mark)
            if (next != null) edit.commit(next)
            else edit.limit("This picture has reached its markup limit. Erase a mark to continue.")
        }
    }

    fun cancel() {
        previous = null
        stroke = null
        erased = null
        live = null
    }
}

@Composable
internal fun PhotoStage(
    bitmap: Bitmap,
    label: String,
    zoom: GalleryZoom,
    modifier: Modifier = Modifier,
    editor: StageEditor? = null,
    onTap: (() -> Unit)? = null,
    onSwipeAway: (() -> Unit)? = null,
    onPage: ((Int) -> Unit)? = null,
) {
    val tap by rememberUpdatedState(onTap)
    val dismiss by rememberUpdatedState(onSwipeAway)
    val turnPage by rememberUpdatedState(onPage)
    val input = remember(bitmap, editor?.sheet, editor?.tool, editor?.color) { MarkInput(editor) }
    val frame = zoom.frame(bitmap)
    val marks = (input.erased ?: editor?.sheet)?.marks.orEmpty()
    val layer = remember(bitmap, marks) { InkLayer(marks, bitmap.width, bitmap.height) }
    val active = input.live
    val overlay = remember(bitmap, active) { active?.let { InkLayer(listOf(it), bitmap.width, bitmap.height) } }
    val requester = remember { FocusRequester() }
    val mode = LocalInputModeManager.current
    var focused by remember { mutableStateOf(false) }
    var cursor by remember(bitmap, editor != null) { mutableStateOf<InkPoint?>(null) }
    val keyboardFocus = mode.inputMode == InputMode.Keyboard && focused
    val focusColor = MaterialTheme.colorScheme.primary
    val hit = with(LocalDensity.current) { 12.dp.toPx() }

    fun activate(point: InkPoint) {
        if (input.active) input.finish(point, frame, hit)
        else {
            input.begin(point, frame, hit)
            if (editor?.tool == InkTool.Pin || editor?.tool == InkTool.Eraser) input.finish(point, frame, hit)
        }
    }

    fun moveCursor(dx: Float, dy: Float) {
        val point = (cursor ?: InkPoint(frame.focus.x, frame.focus.y)).moved(dx, dy)
        cursor = point
        if (input.active) input.move(point, frame, hit)
        val x = frame.left + frame.width * point.x
        val y = frame.top + frame.height * point.y
        val panX = x.coerceIn(0f, zoom.extent.width.toFloat()) - x
        val panY = y.coerceIn(0f, zoom.extent.height.toFloat()) - y
        if (panX != 0f || panY != 0f) zoom.pose = frame.transform(1f, panX = panX, panY = panY)
    }

    LaunchedEffect(editor != null) {
        if (editor != null || mode.inputMode == InputMode.Keyboard) requester.requestFocus()
    }
    Box(
        modifier.clipToBounds().onSizeChanged { zoom.extent = it }
            .testTag(if (editor != null) "markup.canvas" else "viewer.canvas")
            .semantics {
                contentDescription = label
                role = Role.Image
                stateDescription = listOfNotNull(
                    zoom.percent, editor?.let { "${it.tool.label}, ${it.color.name}, ${it.sheet.marks.size} marks" },
                    cursor?.let { "${(it.x * 100).roundToInt()}% across, ${(it.y * 100).roundToInt()}% down" },
                ).joinToString(", ")
                customActions = buildList {
                    if (zoom.pose.zoom < MAX_ZOOM) add(CustomAccessibilityAction("Zoom in") { zoom.step(.5f); true })
                    if (!zoom.fitted) add(CustomAccessibilityAction("Fit to window") { zoom.reset(); true })
                    if (editor != null) {
                        val action = when (editor.tool) {
                            InkTool.Eraser -> "Erase at cursor"
                            InkTool.Pin -> "Pin at cursor"
                            else -> if (input.active) "Finish mark" else "Start mark"
                        }
                        add(CustomAccessibilityAction(action) {
                            activate(cursor ?: InkPoint(frame.focus.x, frame.focus.y))
                            true
                        })
                        add(CustomAccessibilityAction("Move cursor left") { moveCursor(-.05f, 0f); true })
                        add(CustomAccessibilityAction("Move cursor right") { moveCursor(.05f, 0f); true })
                        add(CustomAccessibilityAction("Move cursor up") { moveCursor(0f, -.05f); true })
                        add(CustomAccessibilityAction("Move cursor down") { moveCursor(0f, .05f); true })
                        editor.sheet.pins.forEachIndexed { i, mark ->
                            add(CustomAccessibilityAction("Edit pin ${i + 1} ${mark.note}".trim()) {
                                editor.pin(i + 1, mark.points.first())
                                true
                            })
                        }
                    }
                }
            }
            .focusRequester(requester)
            .onFocusChanged {
                focused = it.isFocused
                if (!focused) {
                    cursor = null
                    input.cancel()
                }
            }
            .onKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onKeyEvent false
                val step = (if (event.isShiftPressed) .1f else .02f) / frame.zoom
                when (event.key) {
                    Key.Plus, Key.Equals -> zoom.step(.5f)
                    Key.Minus -> zoom.step(-.5f)
                    Key.Zero -> zoom.reset()
                    Key.Escape -> if (input.active) input.cancel() else return@onKeyEvent false
                    Key.Spacebar, Key.Enter -> if (editor != null) {
                        activate(cursor ?: InkPoint(frame.focus.x, frame.focus.y))
                    } else if (zoom.fitted) zoom.step(1.5f) else zoom.reset()
                    Key.DirectionLeft, Key.DirectionRight, Key.DirectionUp, Key.DirectionDown -> {
                        val dx = when (event.key) {
                            Key.DirectionLeft -> -1f
                            Key.DirectionRight -> 1f
                            else -> 0f
                        }
                        val dy = when (event.key) {
                            Key.DirectionUp -> -1f
                            Key.DirectionDown -> 1f
                            else -> 0f
                        }
                        when {
                            editor != null -> moveCursor(dx * step, dy * step)
                            !zoom.fitted -> zoom.pose = frame.transform(1f, panX = -dx * hit * 5, panY = -dy * hit * 5)
                            dx != 0f && turnPage != null -> turnPage?.invoke(dx.toInt())
                            else -> return@onKeyEvent false
                        }
                    }
                    else -> return@onKeyEvent false
                }
                true
            }
            .focusable()
            .pointerInput(bitmap, editor != null, zoom) {
                if (editor == null) {
                    detectTapGestures(
                        onTap = { tap?.invoke() },
                        onDoubleTap = { at ->
                            if (zoom.fitted) zoom.pose = zoom.frame(bitmap).transform(2.5f, at.x, at.y)
                            else zoom.reset()
                        },
                    )
                }
            }
            .pointerInput(bitmap, input, zoom) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    val first = zoom.frame(bitmap)
                    val drawing = editor != null && first.contains(down.position.x, down.position.y)
                    var dragging = false
                    var multiple = false
                    cursor = null
                    if (drawing) {
                        down.consume()
                        input.begin(first.point(down.position.x, down.position.y), first, hit)
                    }
                    try {
                        while (true) {
                            val event = awaitPointerEvent()
                            val change = event.changes.firstOrNull { it.id == down.id } ?: event.changes.first()
                            if (editor != null && event.changes.any { it.isConsumed }) break
                            if (event.changes.size > 1) {
                                multiple = true
                                input.cancel()
                            }
                            val distance = change.position - down.position
                            dragging = dragging || multiple || distance.getDistance() > viewConfiguration.touchSlop
                            val ended = event.changes.none { it.pressed }
                            if (!multiple && drawing) {
                                val point = first.point(change.position.x, change.position.y)
                                if (ended) input.finish(point, first, hit) else input.move(point, first, hit)
                            } else if (!ended && dragging && (multiple || editor == null)) {
                                val center = event.calculateCentroid(useCurrent = false)
                                val pan = event.calculatePan()
                                if (center != Offset.Unspecified) {
                                    zoom.pose = zoom.frame(bitmap).transform(
                                        event.calculateZoom(), center.x, center.y, pan.x, pan.y,
                                    )
                                }
                            }
                            if (dragging || drawing) event.changes.forEach { it.consume() }
                            if (ended) {
                                if (editor == null && !multiple && dragging && first.zoom <= 1.001f &&
                                    change.uptimeMillis - down.uptimeMillis < 650
                                ) {
                                    val x = abs(distance.x)
                                    val y = abs(distance.y)
                                    if (x > 64.dp.toPx() && x > y * 1.6f) turnPage?.invoke(if (distance.x < 0) 1 else -1)
                                    if (y > 96.dp.toPx() && y > x * 1.6f) dismiss?.invoke()
                                }
                                break
                            }
                        }
                    } finally {
                        input.cancel()
                    }
                }
            }
            .then(if (keyboardFocus) Modifier.border(2.dp, focusColor) else Modifier),
    ) {
        Canvas(Modifier.fillMaxSize()) {
            drawContext.canvas.nativeCanvas.drawPhoto(bitmap, frame, layer, overlay)
            if (editor != null && (keyboardFocus || cursor != null)) {
                val position = cursor ?: InkPoint(frame.focus.x, frame.focus.y)
                val at = Offset(frame.left + position.x * frame.width, frame.top + position.y * frame.height)
                drawCircle(Color.Black, 8.dp.toPx(), at)
                drawCircle(Color.White, 7.dp.toPx(), at)
                drawCircle(Color(editor.color.rgb), 5.dp.toPx(), at)
            }
        }
    }
}
