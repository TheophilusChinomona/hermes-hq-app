package com.hqbot.android

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.key.*
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.roundToInt

/** Retain the raw photo only for this edit. Neither selecting nor framing a picture saves it. */
@Composable
internal fun rememberPortraitPicker(
    m: HqModel, current: () -> Boolean, busy: (Boolean) -> Unit, apply: (String) -> Unit,
): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var editor by remember { mutableStateOf<FramedPortrait?>(null) }
    var saving by remember { mutableStateOf(false) }
    val valid by rememberUpdatedState(current)
    val change by rememberUpdatedState(apply)
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null && valid()) scope.launch {
            busy(true)
            try {
                val file = readPicks(context, listOf(uri)).single()
                val image = withContext(Dispatchers.Default) { portraitForEditing(file.data) }
                if (valid()) editor = image
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { if (valid()) m.warn(e) }
            finally { busy(false) }
        }
    }
    editor?.let { image ->
        if (!valid()) SideEffect { editor = null }
        else PortraitFramer(image, saving, cancel = { if (!saving) editor = null }) { position ->
            if (!saving && valid() && m.inForeground) {
                saving = true
                scope.launch {
                    try {
                        val data = withContext(Dispatchers.Default) { image.encode(position) }
                        if (valid() && m.inForeground && image === editor) {
                            change(data)
                            editor = null
                        }
                    } catch (e: CancellationException) { throw e }
                    catch (e: Exception) { if (valid()) m.warn(e) }
                    finally { saving = false }
                }
            }
        }
    }
    return {
        if (valid() && !saving && editor == null) {
            try { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
            catch (_: Exception) { m.notice = "Couldn’t open the photo picker." }
        }
    }
}

private fun FramePlacement.spoken(): String {
    val horizontal = (x * 100).roundToInt()
    val vertical = (y * 100).roundToInt()
    val moves = listOfNotNull(
        if (horizontal == 0) null else "${abs(horizontal)} percent " + if (horizontal < 0) "left" else "right",
        if (vertical == 0) null else "${abs(vertical)} percent " + if (vertical < 0) "up" else "down",
    )
    return "${(zoom * 100).roundToInt()} percent, " +
        if (moves.isEmpty()) "centered" else "moved " + moves.joinToString(" and ")
}

@Composable private fun PortraitFramer(
    image: FramedPortrait, saving: Boolean, cancel: () -> Unit, choose: (FramePlacement) -> Unit,
) {
    val photo = image.photo
    var position by remember(image) { mutableStateOf(FramePlacement()) }
    fun move(x: Float, y: Float) { position = position.move(photo, x, y) }
    fun reset() { position = FramePlacement() }
    Dialog(cancel, properties = DialogProperties(
        dismissOnClickOutside = false, usePlatformDefaultWidth = false, securePolicy = SecureFlagPolicy.SecureOn,
    )) {
        CompositionLocalProvider(LocalContentColor provides Color.White) {
            Column(Modifier.fillMaxSize().background(Color.Black).safeDrawingPadding().padding(8.dp),
                horizontalAlignment = Alignment.CenterHorizontally) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    TextButton(cancel, enabled = !saving) { Text("Cancel", color = Color.White) }
                    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                        Text("Move and Scale", style = MaterialTheme.typography.titleMedium,
                            maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    Button({ choose(position) }, enabled = !saving) { Text("Choose") }
                }
                if (saving) LinearProgressIndicator(Modifier.fillMaxWidth())
                Canvas(Modifier.weight(1f).fillMaxWidth().testTag("portrait.frame")
                    .semantics {
                        contentDescription = "Photo"
                        stateDescription = position.spoken()
                        if (!saving) customActions = listOf(
                            CustomAccessibilityAction("Move Left") { move(-.05f, 0f); true },
                            CustomAccessibilityAction("Move Right") { move(.05f, 0f); true },
                            CustomAccessibilityAction("Move Up") { move(0f, -.05f); true },
                            CustomAccessibilityAction("Move Down") { move(0f, .05f); true },
                            CustomAccessibilityAction("Reset") { reset(); true },
                        )
                    }
                    .onKeyEvent {
                        if (saving || it.type != KeyEventType.KeyDown) false else {
                            when (it.key) {
                                Key.DirectionLeft -> move(-.05f, 0f)
                                Key.DirectionRight -> move(.05f, 0f)
                                Key.DirectionUp -> move(0f, -.05f)
                                Key.DirectionDown -> move(0f, .05f)
                                Key.Home -> reset()
                                else -> return@onKeyEvent false
                            }
                            true
                        }
                    }.focusable(!saving)
                    .pointerInput(saving) { if (!saving) detectTapGestures(onDoubleTap = { reset() }) }
                    .pointerInput(saving) {
                        if (!saving) detectTransformGestures { focus, pan, scale, _ ->
                            val side = minOf(size.width, size.height) * .9f
                            if (side > 0) {
                                position = position.resize(photo, position.zoom * scale,
                                    (focus.x - size.width / 2f) / side, (focus.y - size.height / 2f) / side)
                                    .move(photo, pan.x / side, pan.y / side)
                            }
                        }
                    }) {
                    val side = size.minDimension * .9f
                    val left = (size.width - side) / 2
                    val top = (size.height - side) / 2
                    drawIntoCanvas { target ->
                        val native = target.nativeCanvas
                        val saved = native.save()
                        native.clipRect(0f, 0f, size.width, size.height)
                        native.translate(left, top)
                        image.draw(native, position, side)
                        native.restoreToCount(saved)
                    }
                    val shade = Color.Black.copy(alpha = .63f)
                    drawRect(shade, size = Size(size.width, top))
                    drawRect(shade, Offset(0f, top + side), Size(size.width, top))
                    drawRect(shade, Offset(0f, top), Size(left, side))
                    drawRect(shade, Offset(left + side, top), Size(left, side))
                    drawRect(Color.White, Offset(left, top), Size(side, side), style = Stroke(1.dp.toPx()))
                }
                Row(Modifier.widthIn(max = 600.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    TextButton({ position = position.resize(photo, photo.fit) }, enabled = !saving) { Text("Fit", color = Color.White) }
                    Slider(position.zoom, { position = position.resize(photo, it) },
                        Modifier.weight(1f).semantics { contentDescription = "Zoom" },
                        enabled = !saving, valueRange = photo.fit..photo.maxZoom,
                        colors = SliderDefaults.colors(thumbColor = Color.White, activeTrackColor = Color.White,
                            inactiveTrackColor = Color.DarkGray))
                    TextButton(::reset, enabled = !saving) { Text("Reset", color = Color.White) }
                }
            }
        }
    }
}
