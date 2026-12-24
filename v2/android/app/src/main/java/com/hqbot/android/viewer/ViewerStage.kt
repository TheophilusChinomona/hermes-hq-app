package com.hqbot.android.viewer

import android.graphics.Paint
import android.graphics.RectF
import android.view.KeyEvent as AndroidKey
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToInt

internal class StageLens {
    var size by mutableStateOf(IntSize.Zero)
    var transform by mutableStateOf(ViewTransform())
    var cursor by mutableStateOf(Fraction(.5f, .5f))
    val percent get() = (transform.zoom * 100).roundToInt()

    fun place(image: IntSize) = ViewPlacement(size.width, size.height, image.width, image.height, transform)
    fun visible(image: IntSize): Boolean {
        val view = place(image)
        val x = view.left + view.width * cursor.x
        val y = view.top + view.height * cursor.y
        return x in 0f..size.width.toFloat() && y in 0f..size.height.toFloat()
    }

    fun fit() { transform = ViewTransform() }

    fun zoom(image: IntSize, delta: Float) {
        transform = place(image).change(factor = (transform.zoom + delta) / transform.zoom)
    }

    fun move(image: IntSize, dx: Int, dy: Int, pointer: Boolean): Boolean {
        val view = place(image)
        if (pointer) {
            cursor = Fraction(
                (cursor.x + dx * .025f / view.zoom).coerceIn(0f, 1f),
                (cursor.y + dy * .025f / view.zoom).coerceIn(0f, 1f),
            )
            transform = view.keepVisible(cursor)
            return true
        }
        if (view.zoom <= 1f) return false
        transform = view.change(dx = -dx * size.width / 8f, dy = -dy * size.height / 8f)
        return true
    }
}

@Composable
internal fun ViewerStage(
    modifier: Modifier,
    session: ViewerSession,
    state: ViewerState,
    lens: StageLens,
) {
    val density = LocalDensity.current.density
    val target = session.target
    val size = lens.size
    LaunchedEffect(session, size, density, lens.transform.zoom) {
        if (target.browser && size.width > 0 && size.height > 0) {
            session.resize(ViewSize.forStage(size.width, size.height, density, lens.transform.zoom))
        }
    }
    Box(
        modifier.onSizeChanged { lens.size = it }.clipToBounds()
            .background(MaterialTheme.colorScheme.surfaceContainerHighest).testTag("viewer.stage"),
        contentAlignment = Alignment.Center,
    ) {
        if (!state.hasPicture) {
            Box(Modifier.padding(12.dp)) {
                StatusText(
                    when {
                        state.switching -> "Switching tabs…"
                        target.browser -> "Connecting to the browser…"
                        else -> "Waiting for the screen…"
                    }
                )
            }
            return@Box
        }
        val image = IntSize(state.width, state.height)
        val picture = state.picture
        val demo = state.studio
        val stamp = state.inputTarget
        val holding = stamp != null
        val focus = remember { FocusRequester() }
        var focused by remember { mutableStateOf(false) }
        val view = LocalView.current
        val paint = remember { Paint(Paint.FILTER_BITMAP_FLAG) }
        val announced = remember(picture) { AtomicBoolean(false) }
        val name = if (target.browser) "${target.name}’s browser" else "${target.name}’s computer screen"

        fun move(dx: Int, dy: Int) = lens.move(image, dx, dy, holding)
        fun activate() {
            if (stamp != null) {
                if (lens.visible(image)) session.command(ManualAction.Click, lens.cursor, stamp)
            } else if (lens.transform.zoom > 1f) lens.fit() else lens.zoom(image, 1f)
        }

        val focusBorder = if (focused) Modifier.border(2.dp, MaterialTheme.colorScheme.primary) else Modifier
        Canvas(
            Modifier.fillMaxSize().then(focusBorder).testTag("viewer.picture")
                .semantics {
                    role = Role.Image
                    contentDescription = if (demo == null) name else "$name · ${demo.summary}"
                    stateDescription = "${lens.percent}%" + if (holding) {
                        ", pointer ${(lens.cursor.x * 100).roundToInt()}% across, ${(lens.cursor.y * 100).roundToInt()}% down"
                    } else ""
                    val action = if (holding) "Move pointer" else "Pan"
                    customActions = listOf(
                        CustomAccessibilityAction("$action left") { move(-1, 0) },
                        CustomAccessibilityAction("$action right") { move(1, 0) },
                        CustomAccessibilityAction("$action up") { move(0, -1) },
                        CustomAccessibilityAction("$action down") { move(0, 1) },
                    )
                    onClick(if (holding) "Click at pointer" else "Toggle zoom") {
                        activate()
                        true
                    }
                }
                .onFocusChanged { focused = it.isFocused }
                .focusRequester(focus)
                .onKeyEvent { event ->
                    if (event.type != KeyEventType.KeyDown) return@onKeyEvent false
                    val key = event.nativeKeyEvent
                    if (key.isAltPressed || key.isCtrlPressed || key.isMetaPressed) return@onKeyEvent false
                    when (key.keyCode) {
                        AndroidKey.KEYCODE_DPAD_LEFT -> move(-1, 0)
                        AndroidKey.KEYCODE_DPAD_RIGHT -> move(1, 0)
                        AndroidKey.KEYCODE_DPAD_UP -> move(0, -1)
                        AndroidKey.KEYCODE_DPAD_DOWN -> move(0, 1)
                        AndroidKey.KEYCODE_DPAD_CENTER, AndroidKey.KEYCODE_ENTER -> {
                            if (key.repeatCount == 0) activate()
                            true
                        }
                        AndroidKey.KEYCODE_PLUS, AndroidKey.KEYCODE_EQUALS, AndroidKey.KEYCODE_NUMPAD_ADD -> {
                            lens.zoom(image, .5f)
                            true
                        }
                        AndroidKey.KEYCODE_MINUS, AndroidKey.KEYCODE_NUMPAD_SUBTRACT -> {
                            lens.zoom(image, -.5f)
                            true
                        }
                        AndroidKey.KEYCODE_0 -> {
                            lens.fit()
                            true
                        }
                        else -> false
                    }
                }
                .focusable()
                .pointerInput(lens, image, stamp) {
                    detectTransformGestures { center, pan, zoom, _ ->
                        lens.transform = lens.place(image).change(zoom, pan.x, pan.y, center.x, center.y)
                    }
                }
                .pointerInput(lens, image, stamp) {
                    detectTapGestures(
                        onTap = { at ->
                            focus.requestFocus()
                            // Touch positions a local pointer. A separate native action commits the click.
                            if (holding) lens.place(image).hit(at.x, at.y)?.let { lens.cursor = it }
                        },
                        onDoubleTap = if (holding) null else { at ->
                            if (lens.transform.zoom > 1f) lens.fit()
                            else lens.transform = lens.place(image).change(2f, anchorX = at.x, anchorY = at.y)
                        },
                    )
                },
        ) {
            val placement = lens.place(image)
            val l = placement.left
            val t = placement.top
            val w = placement.width
            val h = placement.height
            drawIntoCanvas {
                val canvas = it.nativeCanvas
                if (picture != null) {
                    canvas.drawBitmap(picture.bitmap, null, RectF(l, t, l + w, t + h), paint)
                    if (announced.compareAndSet(false, true)) {
                        val serial = picture.serial
                        view.post { session.painted(serial) }
                    }
                } else if (demo != null) {
                    val save = canvas.save()
                    canvas.translate(l, t)
                    canvas.scale(w / STUDIO_WIDTH, h / STUDIO_HEIGHT)
                    canvas.clipRect(0, 0, STUDIO_WIDTH, STUDIO_HEIGHT)
                    canvas.drawStudio(demo)
                    canvas.restoreToCount(save)
                }
            }
            if (holding) {
                val at = Offset(l + lens.cursor.x * w, t + lens.cursor.y * h)
                drawCircle(Color.Black, 11.dp.toPx(), at, style = Stroke(4.dp.toPx()))
                drawCircle(Color.White, 11.dp.toPx(), at, style = Stroke(2.dp.toPx()))
                drawCircle(Color.Black, 3.dp.toPx(), at)
                drawCircle(Color.White, 1.5.dp.toPx(), at)
            }
        }
    }
}
