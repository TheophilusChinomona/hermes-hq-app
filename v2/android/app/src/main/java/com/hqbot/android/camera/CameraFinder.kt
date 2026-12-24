package com.hqbot.android.camera

import android.view.KeyEvent as AndroidKey
import android.view.TextureView
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import java.util.Locale
import kotlin.math.abs
import kotlinx.coroutines.delay

private val FinderInk = Color.White
private val FinderBackdrop = Color.Black.copy(alpha = .72f)
private val FinderHighlight = Color(0xffffdb65)

@Composable
internal fun CameraFinder(
    flow: CameraFlow, capture: CameraCapture, state: CameraUi, height: Dp, landscape: Boolean
) = key(state.epoch) {
    val epoch = state.epoch
    val live = state.phase == Phase.Live
    BoxWithConstraints(
        Modifier.fillMaxWidth().height(height).clip(RoundedCornerShape(24.dp)).background(Color.Black)
    ) {
        if (state.usesCamera) {
            if (flow.demo) {
                val scene = remember(state, landscape) { DemoCamera(state, landscape) }
                Canvas(Modifier.matchParentSize().cameraTag("demo")) {
                    drawIntoCanvas { scene.draw(it.nativeCanvas, size.width, size.height) }
                }
            } else {
                AndroidView(
                    factory = { context ->
                        TextureView(context).also { capture.connect(it, flow, epoch) }
                    },
                    modifier = Modifier.matchParentSize()
                )
            }
        }
        if (live) {
            FocusLayer(flow, capture, state, Modifier.matchParentSize())
            if (state.lens?.zoom?.adjustable == true) {
                ZoomStrip(state, Modifier.align(Alignment.BottomCenter).padding(8.dp)) {
                    capture.zoom(flow, epoch, it)
                }
            }
        } else {
            val message = when (state.phase) {
                Phase.Capturing -> "Taking photo…"
                Phase.Developing -> "Preparing photo…"
                else -> "Opening camera…"
            }
            Text(
                message, color = FinderInk, style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.align(Alignment.Center).background(FinderBackdrop, RoundedCornerShape(16.dp))
                    .padding(horizontal = 14.dp, vertical = 8.dp).cameraTag("status")
                    .semantics { liveRegion = LiveRegionMode.Polite }
            )
        }
        val compact = maxWidth < 250.dp || LocalDensity.current.fontScale > 1.4f
        Row(
            Modifier.align(Alignment.TopCenter).fillMaxWidth().padding(8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            IconButton(
                onClick = flow::close, modifier = Modifier.cameraTag("close"),
                colors = IconButtonDefaults.iconButtonColors(containerColor = FinderBackdrop, contentColor = FinderInk)
            ) { Icon(Icons.Outlined.Close, "Close camera") }
            Spacer(Modifier.weight(1f))
            if (live && (state.lens?.flashes?.size ?: 0) > 1) {
                FlashButton(state.activeFlash, compact) { capture.flash(flow, epoch) }
            }
            if (live) {
                IconToggleButton(
                    checked = state.grid, onCheckedChange = { flow.toggleGrid(epoch) },
                    modifier = Modifier.cameraTag("grid"),
                    colors = IconButtonDefaults.iconToggleButtonColors(
                        containerColor = FinderBackdrop, contentColor = FinderInk,
                        checkedContainerColor = FinderBackdrop, checkedContentColor = FinderHighlight
                    )
                ) {
                    Icon(if (state.grid) Icons.Outlined.GridOn else Icons.Outlined.GridOff, "Grid overlay")
                }
            }
        }
    }
    Row(
        Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
            if (flow.demo) {
                Text(
                    "Demo", style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onSecondaryContainer,
                    modifier = Modifier.background(MaterialTheme.colorScheme.secondaryContainer, CircleShape)
                        .padding(horizontal = 12.dp, vertical = 6.dp)
                        .semantics { contentDescription = "Offline demo camera" }
                )
            } else if (live) {
                FilledTonalIconButton(
                    onClick = { flow.systemCamera(epoch) }, modifier = Modifier.size(48.dp).cameraTag("full")
                ) { Icon(Icons.Outlined.Fullscreen, "Open system camera") }
            }
        }
        val ink = MaterialTheme.colorScheme.onSurface.copy(alpha = if (live) 1f else .38f)
        IconButton(
            enabled = live, onClick = { capture.shoot(flow, epoch, landscape) },
            modifier = Modifier.size(68.dp).cameraTag("shutter").border(3.dp, ink, CircleShape)
                .semantics { contentDescription = "Take photo" }
        ) { Box(Modifier.size(54.dp).background(ink, CircleShape)) }
        Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
            if (live && state.lens?.canSwitch == true) {
                FilledTonalIconButton(
                    onClick = { flow.switchLens(epoch) },
                    modifier = Modifier.size(48.dp).cameraTag("flip")
                        .semantics { stateDescription = if (state.front) "Front camera" else "Back camera" }
                ) { Icon(Icons.Outlined.FlipCameraAndroid, "Switch camera") }
            }
        }
    }
}

@Composable
private fun FlashButton(flash: Flash, compact: Boolean, cycle: () -> Unit) {
    val symbol = when (flash) {
        Flash.Auto -> Icons.Outlined.FlashAuto
        Flash.On -> Icons.Outlined.FlashOn
        Flash.Off -> Icons.Outlined.FlashOff
    }
    val tint = if (flash == Flash.On) FinderHighlight else FinderInk
    Row(
        Modifier.heightIn(min = 48.dp).widthIn(min = 48.dp).clip(CircleShape)
            .background(FinderBackdrop).clickable(role = Role.Button, onClickLabel = "Change flash", onClick = cycle)
            .cameraTag("flash").semantics {
                contentDescription = "Flash"
                stateDescription = flash.title
            }.padding(horizontal = if (compact) 0.dp else 12.dp),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(symbol, null, tint = tint, modifier = Modifier.size(22.dp))
        if (!compact) {
            Spacer(Modifier.width(4.dp))
            Text(flash.title, color = tint, style = MaterialTheme.typography.labelLarge)
        }
    }
}

@Composable
private fun FocusLayer(flow: CameraFlow, capture: CameraCapture, state: CameraUi, modifier: Modifier) {
    val lens = state.lens ?: return
    val epoch = state.epoch
    val meter = lens.focus || lens.exposure
    val centerAction = if (lens.focus) "Focus in center" else "Set exposure in center"
    var spot by remember(state.zoom) { mutableStateOf<Point?>(null) }
    var keyboardFocus by remember { mutableStateOf(false) }

    fun focus(point: Point): Boolean {
        if (!capture.focus(flow, epoch, point)) return false
        spot = point
        return true
    }

    LaunchedEffect(spot) {
        if (spot != null) {
            delay(1_200)
            spot = null
        }
    }
    val side = if (state.front) "Front" else "Back"
    val name = when {
        !flow.demo -> "$side camera viewfinder"
        state.front -> "Demo front camera, a robot by the sea"
        else -> "Demo back camera, a sailboat and lighthouse"
    }
    Canvas(
        modifier.cameraTag("viewfinder")
            .semantics {
                contentDescription = name
                if (meter) onClick(label = centerAction) { focus(Point.Center) }
            }
            .onFocusChanged { keyboardFocus = it.isFocused }
            .onKeyEvent { event ->
                val key = event.nativeKeyEvent
                if (key.action != AndroidKey.ACTION_UP) false else when (key.keyCode) {
                    AndroidKey.KEYCODE_ENTER, AndroidKey.KEYCODE_NUMPAD_ENTER,
                    AndroidKey.KEYCODE_DPAD_CENTER, AndroidKey.KEYCODE_SPACE -> meter && focus(Point.Center)
                    else -> false
                }
            }
            .focusable(enabled = meter)
            .pointerInput(epoch, meter, state.zoom) {
                if (meter) detectTapGestures { position ->
                    if (size.width > 0 && size.height > 0) {
                        focus(Point(position.x / size.width, position.y / size.height).bounded())
                    }
                }
            }
            .pointerInput(epoch, lens.zoom) {
                if (lens.zoom.adjustable) detectTransformGestures { _, _, scale, _ ->
                    if (scale != 1f) capture.zoom(flow, epoch, flow.state.zoom * scale)
                }
            }
    ) {
        if (state.grid) {
            for (i in 1..2) {
                val x = size.width * i / 3
                val y = size.height * i / 3
                drawLine(FinderInk.copy(alpha = .55f), Offset(x, 0f), Offset(x, size.height), 1.dp.toPx())
                drawLine(FinderInk.copy(alpha = .55f), Offset(0f, y), Offset(size.width, y), 1.dp.toPx())
            }
        }
        if (keyboardFocus) {
            drawRoundRect(FinderHighlight, cornerRadius = CornerRadius(24.dp.toPx()), style = Stroke(6.dp.toPx()))
        }
        spot?.let {
            val edge = 54.dp.toPx().coerceAtMost(size.minDimension)
            val x = (it.x * size.width - edge / 2).coerceIn(0f, size.width - edge)
            val y = (it.y * size.height - edge / 2).coerceIn(0f, size.height - edge)
            drawRoundRect(
                FinderHighlight, Offset(x, y), Size(edge, edge), CornerRadius(8.dp.toPx()),
                style = Stroke(2.dp.toPx())
            )
        }
    }
}

private fun zoomLabel(value: Float) = String.format(Locale.ROOT, "%.1f", value).removeSuffix(".0") + "×"

@Composable
private fun ZoomStrip(state: CameraUi, modifier: Modifier, change: (Float) -> Unit) {
    val range = state.lens?.zoom ?: return
    val zoom = state.zoom
    val wide = !state.front && range.min < 1f
    val two = !state.front && range.max >= 2f
    val preset = (wide && abs(zoom - range.min) < .01f) || (two && abs(zoom - 2f) < .01f)
    Row(
        modifier.clip(RoundedCornerShape(28.dp)).background(FinderBackdrop)
            .horizontalScroll(rememberScrollState()).cameraTag("zoom")
            .semantics { stateDescription = "Zoom " + zoomLabel(zoom) },
        verticalAlignment = Alignment.CenterVertically
    ) {
        val colors = IconButtonDefaults.iconButtonColors(
            contentColor = FinderInk, disabledContentColor = FinderInk.copy(alpha = .45f)
        )
        IconButton(
            enabled = zoom > range.min, onClick = { change(zoom - .5f) },
            colors = colors, modifier = Modifier.cameraTag("zoom-out")
        ) { Icon(Icons.Outlined.Remove, "Zoom out") }
        if (wide) ZoomChoice("wide", range.min, zoom, abs(zoom - range.min) < .01f, change)
        ZoomChoice("1", 1f, zoom, !preset, change)
        if (two) ZoomChoice("2", 2f, zoom, abs(zoom - 2f) < .01f, change)
        IconButton(
            enabled = zoom < range.max, onClick = { change(zoom + .5f) },
            colors = colors, modifier = Modifier.cameraTag("zoom-in")
        ) { Icon(Icons.Outlined.Add, "Zoom in") }
    }
}

@Composable
private fun ZoomChoice(id: String, target: Float, zoom: Float, active: Boolean, change: (Float) -> Unit) {
    val label = zoomLabel(if (active) zoom else target)
    Box(
        Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).clip(CircleShape)
            .background(if (active) FinderInk.copy(alpha = .16f) else Color.Transparent)
            .clickable(role = Role.Button, onClickLabel = "Zoom to " + zoomLabel(target)) { change(target) }
            .cameraTag("zoom-" + id)
            .semantics {
                selected = active
                contentDescription = if (active) "Zoom $label" else "Zoom to $label"
            }.padding(horizontal = 6.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(label, color = if (active) FinderHighlight else FinderInk, style = MaterialTheme.typography.labelLarge)
    }
}
