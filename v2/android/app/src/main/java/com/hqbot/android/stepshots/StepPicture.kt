package com.hqbot.android.stepshots

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.ZoomIn
import androidx.compose.material.icons.outlined.ZoomOut
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

private class Viewport(width: Int, height: Int) {
    var frame = StepFrame(0, 0, width, height)
    var pose by mutableStateOf(StepZoom())
    val fitted get() = pose.scale == 1f
    val percent get() = (pose.scale * 100).roundToInt().toString() + "%"

    fun fit() { pose = StepZoom() }
    fun zoom(delta: Float) { pose = frame.move(pose, pose.scale + delta) }
    fun pan(dx: Int, dy: Int) {
        pose = frame.move(pose, dx = dx * frame.width * .18f, dy = dy * frame.height * .18f)
    }

    fun actions() = buildList {
        if (pose.scale < MAX_ZOOM) add(CustomAccessibilityAction("Zoom in") { zoom(.5f); true })
        if (!fitted) {
            add(CustomAccessibilityAction("Zoom out") { zoom(-.5f); true })
            add(CustomAccessibilityAction("Fit screenshot") { fit(); true })
            add(CustomAccessibilityAction("Pan left") { pan(1, 0); true })
            add(CustomAccessibilityAction("Pan right") { pan(-1, 0); true })
            add(CustomAccessibilityAction("Pan up") { pan(0, 1); true })
            add(CustomAccessibilityAction("Pan down") { pan(0, -1); true })
        }
    }
}

@Composable
internal fun StepPicture(
    picture: Bitmap?,
    label: String,
    older: (() -> Unit)?,
    newer: (() -> Unit)?,
    status: @Composable () -> Unit,
) {
    val viewport = remember(picture) { Viewport(picture?.width ?: 1, picture?.height ?: 1) }
    val paging = older != null || newer != null
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier.fillMaxWidth().weight(1f).background(MaterialTheme.colorScheme.surfaceContainerLow),
            contentAlignment = Alignment.Center,
        ) {
            if (picture == null) status() else key(picture) {
                PictureSurface(picture, label, viewport, older, newer)
            }
        }
        if (picture != null || paging) Row(
            Modifier.horizontalScroll(rememberScrollState()).padding(vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (paging) IconButton(onClick = { older?.invoke() }, enabled = older != null,
                modifier = Modifier.size(48.dp).testTag("stepshots.older")) {
                Icon(Icons.AutoMirrored.Outlined.KeyboardArrowLeft, "Older screenshot")
            }
            if (picture != null) {
                IconButton(onClick = { viewport.zoom(-.5f) }, enabled = !viewport.fitted,
                    modifier = Modifier.size(48.dp).testTag("stepshots.zoomOut")) {
                    Icon(Icons.Outlined.ZoomOut, "Zoom out")
                }
                TextButton(onClick = viewport::fit, enabled = !viewport.fitted,
                    modifier = Modifier.widthIn(min = 72.dp).testTag("stepshots.fit").semantics {
                        contentDescription = "Fit screenshot"
                        stateDescription = viewport.percent
                    }) {
                    Text(if (viewport.fitted) "Fit" else viewport.percent, maxLines = 1)
                }
                IconButton(onClick = { viewport.zoom(.5f) }, enabled = viewport.pose.scale < MAX_ZOOM,
                    modifier = Modifier.size(48.dp).testTag("stepshots.zoomIn")) {
                    Icon(Icons.Outlined.ZoomIn, "Zoom in")
                }
            }
            if (paging) IconButton(onClick = { newer?.invoke() }, enabled = newer != null,
                modifier = Modifier.size(48.dp).testTag("stepshots.newer")) {
                Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, "Newer screenshot")
            }
        }
    }
}

@Composable
private fun PictureSurface(
    bitmap: Bitmap,
    label: String,
    viewport: Viewport,
    older: (() -> Unit)?,
    newer: (() -> Unit)?,
) {
    val image = remember(bitmap) { bitmap.asImageBitmap() }
    val requester = remember { FocusRequester() }
    val input = LocalInputModeManager.current
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    var focused by remember { mutableStateOf(false) }
    LaunchedEffect(bitmap) {
        if (input.inputMode == InputMode.Keyboard) requester.requestFocus()
    }
    val focus = if (focused) Modifier.border(2.dp, MaterialTheme.colorScheme.primary) else Modifier
    Box(
        Modifier.fillMaxSize().clipToBounds().then(focus).testTag("stepshots.image")
            .onSizeChanged {
                if (viewport.frame.width != it.width || viewport.frame.height != it.height) {
                    viewport.frame = StepFrame(it.width, it.height, bitmap.width, bitmap.height)
                    viewport.fit()
                }
            }
            .semantics {
                role = Role.Image
                contentDescription = label
                stateDescription = viewport.percent
                customActions = viewport.actions()
            }
            .focusRequester(requester).onFocusChanged { focused = it.isFocused }
            .onKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onKeyEvent false
                when (event.key) {
                    Key.Plus, Key.Equals -> viewport.zoom(.5f)
                    Key.Minus -> viewport.zoom(-.5f)
                    Key.Zero -> viewport.fit()
                    Key.Enter, Key.Spacebar -> if (event.nativeKeyEvent.repeatCount == 0) {
                        if (viewport.fitted) viewport.zoom(1.5f) else viewport.fit()
                    }
                    Key.DirectionLeft, Key.DirectionRight -> {
                        val left = event.key == Key.DirectionLeft
                        if (!viewport.fitted) viewport.pan(if (left) 1 else -1, 0)
                        else {
                            val page = if (left != rtl) older else newer
                            if (page == null) return@onKeyEvent false
                            if (event.nativeKeyEvent.repeatCount == 0) page()
                        }
                    }
                    Key.DirectionUp, Key.DirectionDown -> {
                        if (viewport.fitted) return@onKeyEvent false
                        viewport.pan(0, if (event.key == Key.DirectionUp) 1 else -1)
                    }
                    else -> return@onKeyEvent false
                }
                true
            }.focusable()
            .pointerInput(viewport) {
                detectTapGestures(onDoubleTap = { point ->
                    if (viewport.fitted) {
                        viewport.pose = viewport.frame.move(viewport.pose, 2.5f, point.x, point.y)
                    } else viewport.fit()
                })
            }
            .pointerInput(viewport) {
                detectTransformGestures { at, pan, zoom, _ ->
                    val pose = viewport.pose
                    viewport.pose = viewport.frame.move(pose, pose.scale * zoom, at.x, at.y, pan.x, pan.y)
                }
            },
    ) {
        Image(
            bitmap = image, contentDescription = null, contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize().graphicsLayer {
                val pose = viewport.pose
                scaleX = pose.scale
                scaleY = pose.scale
                translationX = pose.x
                translationY = pose.y
            },
        )
    }
}
