@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.hqbot.android.camera

import android.Manifest
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.view.View
import android.view.ViewTreeObserver
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.key.*
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.flow.first

/**
 * Mount under a key for this opening and its account, chat and draft. isCurrent
 * must check that original owner against live state. Callbacks run on the main thread.
 * Only Use photo calls onAttach. Accepting transfers an unmodified JPEG and closes
 * the sheet. On rejection the same photo is available for another attempt.
 * onSystemCamera replaces the sheet and owns its own permission and result checks.
 */
@Composable
fun CameraSheet(
    demo: Boolean,
    initialFlash: String,
    onFlash: (String) -> Unit,
    isCurrent: () -> Boolean,
    onAttach: (ByteArray) -> Boolean,
    onClose: () -> Unit,
    onSystemCamera: () -> Unit
) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    key(context, lifecycle, demo) {
        val firstOwner = remember { isCurrent }
        val current by rememberUpdatedState(isCurrent)
        val flash by rememberUpdatedState(onFlash)
        val attach by rememberUpdatedState(onAttach)
        val close by rememberUpdatedState(onClose)
        val system by rememberUpdatedState(onSystemCamera)
        val window = remember { CameraWindow(lifecycle) }
        val scope = rememberCoroutineScope()
        val capture = remember { CameraCapture(scope) }
        val flow = remember {
            CameraFlow(
                demo, initialFlash,
                isCurrent = { firstOwner() && current() },
                foreground = window::active,
                hasPermission = {
                    context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                },
                release = capture::release,
                onFlash = { flash(it) },
                onAttach = { attach(it) },
                onClose = { close() },
                onSystemCamera = { system() }
            )
        }
        DisposableEffect(flow) { onDispose { flow.dispose() } }
        SideEffect { flow.ownerValid() }
        LaunchedEffect(flow) {
            snapshotFlow { firstOwner() && current() }.first { !it }
            flow.dispose()
        }

        val state by flow.ui.collectAsState()
        if (state.phase != Phase.Closed) {
            var request by remember { mutableStateOf<Long?>(null) }
            val launcher = if (demo) null else rememberLauncherForActivityResult(
                ActivityResultContracts.RequestPermission()
            ) { granted ->
                val token = request
                request = null
                if (token != null) flow.permissionReturned(token, granted)
            }

            ModalBottomSheet(
                onDismissRequest = flow::close,
                sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
                sheetMaxWidth = 560.dp,
                scrimColor = com.hqbot.android.sheetScrim(),
                dragHandle = null,
                properties = ModalBottomSheetProperties(
                    securePolicy = if (demo) SecureFlagPolicy.Inherit else SecureFlagPolicy.SecureOn
                )
            ) {
                com.hqbot.android.SheetBackdrop()
                // A modal sheet has a different window from the chat underneath it.
                ObserveCameraWindow(window, lifecycle, flow)
                CameraContent(flow, capture, state) {
                    if (launcher != null) {
                        flow.requestPermission(state.epoch) { token ->
                            request = token
                            launcher.launch(Manifest.permission.CAMERA)
                        }
                    }
                }
            }
        }
    }
}

private class CameraWindow(private val lifecycle: Lifecycle) {
    var root: View? = null

    fun active(): Boolean {
        val view = root ?: return false
        return lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) &&
            view.isAttachedToWindow && view.windowVisibility == View.VISIBLE && view.hasWindowFocus()
    }
}

@Composable
private fun ObserveCameraWindow(window: CameraWindow, lifecycle: Lifecycle, flow: CameraFlow) {
    val view = LocalView.current
    DisposableEffect(flow, view, lifecycle) {
        window.root = view
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> flow.foregroundChanged()
                Lifecycle.Event.ON_PAUSE -> flow.lostFocus()
                Lifecycle.Event.ON_STOP, Lifecycle.Event.ON_DESTROY -> flow.lostFocus(stopped = true)
                else -> Unit
            }
        }
        val focus = ViewTreeObserver.OnWindowFocusChangeListener { focused ->
            if (focused) flow.foregroundChanged() else flow.lostFocus()
        }
        // A modal window can take focus before its content is attached and visible.
        // Only finish the initial open here. An interrupted camera requires Resume.
        val ready = ViewTreeObserver.OnPreDrawListener {
            if (flow.state.phase == Phase.Waiting && window.active()) flow.foregroundChanged()
            true
        }
        val tree = view.viewTreeObserver
        tree.addOnWindowFocusChangeListener(focus)
        tree.addOnPreDrawListener(ready)
        lifecycle.addObserver(observer)
        flow.foregroundChanged()
        onDispose {
            lifecycle.removeObserver(observer)
            val attachedTree = if (tree.isAlive) tree else view.viewTreeObserver
            if (attachedTree.isAlive) {
                attachedTree.removeOnWindowFocusChangeListener(focus)
                attachedTree.removeOnPreDrawListener(ready)
            }
            window.root = null
            flow.lostFocus(stopped = true)
        }
    }
}

internal fun Modifier.cameraTag(id: String) = testTag("inline-camera." + id)

@Composable
private fun CameraContent(flow: CameraFlow, capture: CameraCapture, state: CameraUi, ask: () -> Unit) {
    val config = LocalConfiguration.current
    val landscape = config.orientation == Configuration.ORIENTATION_LANDSCAPE
    val viewHeight = (config.screenHeightDp * .4f).coerceIn(174f, 350f).dp
    val scroll = key(state.epoch, state.phase == Phase.Review) { rememberScrollState() }
    Column(
        Modifier.fillMaxWidth().cameraTag("sheet").semantics { paneTitle = "Camera" }
            .onPreviewKeyEvent {
                if (it.key == Key.Escape && it.type == KeyEventType.KeyDown) {
                    flow.close()
                    true
                } else false
            }
            .verticalScroll(scroll).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        when (state.phase) {
            Phase.Opening, Phase.Live, Phase.Capturing, Phase.Developing ->
                CameraFinder(flow, capture, state, viewHeight, landscape)
            Phase.Review -> {
                CameraTitle(if (flow.demo) "Review demo photo" else "Review photo", flow::close)
                Box(
                    Modifier.fillMaxWidth().height(viewHeight).clip(RoundedCornerShape(20.dp))
                        .background(Color.Black).cameraTag("review"),
                    contentAlignment = Alignment.Center
                ) {
                    capture.reviewBitmap?.let { bitmap ->
                        Image(
                            bitmap.asImageBitmap(), "Captured photo", Modifier.fillMaxSize(),
                            contentScale = ContentScale.Fit
                        )
                    }
                }
                if (state.rejected) {
                    Text(
                        "Couldn’t add the photo to this draft. Try again or retake it.",
                        color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.padding(horizontal = 8.dp).cameraTag("rejected")
                            .semantics { liveRegion = LiveRegionMode.Assertive }
                    )
                }
                ReviewButtons(flow, state.epoch, capture.reviewBitmap != null)
            }
            Phase.Closed -> Unit
            else -> CameraNotice(flow, state, ask)
        }
    }
}

@Composable
private fun CameraTitle(title: String, close: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(start = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = MaterialTheme.typography.titleLarge,
            modifier = Modifier.weight(1f).semantics { heading() })
        IconButton(onClick = close, modifier = Modifier.cameraTag("close")) {
            Icon(Icons.Outlined.Close, "Close camera")
        }
    }
}

@Composable
private fun ReviewButtons(flow: CameraFlow, epoch: Long, ready: Boolean) {
    val retake: @Composable (Modifier) -> Unit = { modifier ->
        OutlinedButton(
            onClick = { flow.retry(epoch) },
            modifier = modifier.heightIn(min = 48.dp).cameraTag("retake")
        ) { Text("Retake") }
    }
    val use: @Composable (Modifier) -> Unit = { modifier ->
        Button(
            onClick = { flow.usePhoto(epoch) }, enabled = ready,
            modifier = modifier.heightIn(min = 48.dp).cameraTag("use")
        ) { Text("Use photo") }
    }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        if (maxWidth < 280.dp || LocalDensity.current.fontScale > 1.35f) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                use(Modifier.fillMaxWidth())
                retake(Modifier.fillMaxWidth())
            }
        } else {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                retake(Modifier.weight(1f))
                use(Modifier.weight(1.15f))
            }
        }
    }
}

@Composable
private fun CameraNotice(flow: CameraFlow, state: CameraUi, ask: () -> Unit) {
    val phase = state.phase
    val title = when (phase) {
        Phase.Paused -> "Camera paused"
        Phase.Failed -> "Camera unavailable"
        Phase.Permission, Phase.Denied, Phase.Asking -> "Camera access"
        else -> if (flow.demo) "Demo camera" else "Camera"
    }
    CameraTitle(title, flow::close)
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp).padding(bottom = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        val message = when (phase) {
            Phase.Permission -> "Allow camera access to take a photo for this chat. You can review it first."
            Phase.Asking -> "Waiting for camera permission…"
            Phase.Denied -> "Camera access is off. Try again, or allow Camera for this app in Android Settings."
            Phase.Paused -> "The camera stopped when you left. Any unconfirmed photo was discarded."
            Phase.Failed -> if (flow.demo) "Couldn’t prepare the demo photo. Try again."
                else "Couldn’t open the preview or take a photo. Try again or use the system camera."
            else -> "Getting ready…"
        }
        Text(
            message, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.cameraTag("status").semantics { liveRegion = LiveRegionMode.Polite }
        )
        when (phase) {
            Phase.Permission, Phase.Denied -> Button(
                onClick = ask, modifier = Modifier.heightIn(min = 48.dp).cameraTag("permission")
            ) { Text(if (phase == Phase.Permission) "Allow camera" else "Try again") }
            Phase.Paused, Phase.Failed -> {
                Button(
                    onClick = { flow.retry(state.epoch) },
                    modifier = Modifier.heightIn(min = 48.dp).cameraTag(if (phase == Phase.Paused) "resume" else "retry")
                ) { Text(if (phase == Phase.Paused) "Resume camera" else "Try again") }
                if (phase == Phase.Failed && !flow.demo) {
                    TextButton(
                        onClick = { flow.systemCamera(state.epoch) },
                        modifier = Modifier.heightIn(min = 48.dp).cameraTag("full")
                    ) { Text("Open system camera") }
                }
            }
            else -> Unit
        }
    }
}
