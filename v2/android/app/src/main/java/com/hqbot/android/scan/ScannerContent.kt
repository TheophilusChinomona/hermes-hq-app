package com.hqbot.android.scan

import android.view.TextureView
import android.view.View
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.*
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.CoroutineScope

private fun Modifier.scannerTag(id: String) = testTag("setup-scanner.$id")

@Composable
private fun Modifier.control(id: String, shape: Shape = RoundedCornerShape(12.dp)): Modifier {
    var focused by remember(id) { mutableStateOf(false) }
    val ring = if (focused) Modifier.border(2.dp, MaterialTheme.colorScheme.onSurface, shape) else Modifier
    return scannerTag(id).onFocusChanged { focused = it.hasFocus }.then(ring).padding(3.dp)
}

@Composable
internal fun ScannerContent(flow: ScanFlow, ui: ScanUi, scope: CoroutineScope) {
    val initialFocus = remember { FocusRequester() }
    val colors = MaterialTheme.colorScheme
    Surface(
        color = colors.surface,
        modifier = Modifier.fillMaxSize().scannerTag("dialog").semantics { paneTitle = "Scan QR code" }
            .onPreviewKeyEvent {
                if (it.key == Key.Escape && it.type == KeyEventType.KeyDown) {
                    flow.close()
                    true
                } else false
            }
    ) {
        Column(
            Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing).padding(horizontal = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Row(
                Modifier.widthIn(max = 920.dp).fillMaxWidth().padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    "Scan QR code", style = MaterialTheme.typography.titleLarge,
                    modifier = Modifier.weight(1f).semantics { heading() }
                )
                IconButton(
                    onClick = flow::close,
                    modifier = Modifier.focusRequester(initialFocus).control("close", CircleShape).size(48.dp)
                ) { Icon(Icons.Outlined.Close, "Close scanner") }
            }
            BoxWithConstraints(Modifier.widthIn(max = 920.dp).fillMaxWidth().weight(1f).padding(vertical = 8.dp)) {
                val split = ui.camera && maxWidth >= 500.dp && (maxWidth > maxHeight || maxWidth >= 800.dp)
                val scale = LocalDensity.current.fontScale.coerceIn(1f, 2f)
                val side = when {
                    !ui.camera -> 0.dp
                    split -> minOf(maxWidth * .47f, maxHeight.coerceAtLeast(160.dp), 416.dp)
                    else -> minOf(maxWidth, (maxHeight - 132.dp - 108.dp * scale).coerceIn(160.dp, 428.dp))
                }
                val scroll = key(ui.epoch) { rememberScrollState() }
                Box(Modifier.fillMaxSize().verticalScroll(scroll), contentAlignment = Alignment.Center) {
                    // Keep the same TextureView when resizing between one and two columns.
                    Box(Modifier.widthIn(max = if (split) 920.dp else 440.dp).fillMaxWidth()) {
                        if (ui.camera) key(ui.epoch) {
                            Viewfinder(
                                flow, ui, scope,
                                Modifier.align(if (split) Alignment.CenterStart else Alignment.TopCenter).size(side)
                            )
                        }
                        Column(
                            Modifier.align(if (split) Alignment.CenterEnd else Alignment.TopCenter)
                                .fillMaxWidth().padding(
                                    start = if (split) side + 24.dp else 0.dp,
                                    top = if (ui.camera && !split) side + 12.dp else 0.dp
                                ),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            ScannerStatus(flow, ui)
                            ScannerActions(flow, ui)
                        }
                    }
                }
            }
        }
    }
    LaunchedEffect(initialFocus) { initialFocus.requestFocus() }
}

@Composable
private fun Viewfinder(flow: ScanFlow, ui: ScanUi, scope: CoroutineScope, modifier: Modifier) {
    val context = LocalContext.current
    val epoch = ui.epoch
    val view = remember(context, epoch) {
        TextureView(context).apply {
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            isFocusable = false
        }
    }
    Box(
        modifier.clip(RoundedCornerShape(20.dp)).background(Color.Black).scannerTag("preview")
            .semantics { contentDescription = "Rear camera preview" }
    ) {
        AndroidView(factory = { view }, modifier = Modifier.matchParentSize())
        Canvas(Modifier.matchParentSize().pointerInput(epoch, ui.canFocus) {
            if (ui.canFocus) detectTapGestures { tap ->
                if (size.width > 0 && size.height > 0) {
                    flow.focus(epoch, ScanPoint(tap.x / size.width, tap.y / size.height))
                }
            }
        }) {
            val half = size.minDimension * .385f
            val arm = half * .23f
            // Two strokes keep the static guide visible on dark or light codes.
            for (dx in listOf(-1f, 1f)) for (dy in listOf(-1f, 1f)) {
                val corner = center + Offset(dx * half, dy * half)
                for (ink in listOf(Color.Black.copy(alpha = .6f), Color.White)) {
                    val width = if (ink == Color.White) 3.dp.toPx() else 5.dp.toPx()
                    drawLine(ink, corner, corner - Offset(arm * dx, 0f), width, StrokeCap.Round)
                    drawLine(ink, corner, corner - Offset(0f, arm * dy), width, StrokeCap.Round)
                }
            }
            ui.focus?.let {
                val at = Offset(it.x * size.width, it.y * size.height)
                drawCircle(Color.Black.copy(alpha = .7f), 20.dp.toPx(), at, style = Stroke(4.dp.toPx()))
                drawCircle(Color.White, 20.dp.toPx(), at, style = Stroke(2.dp.toPx()))
            }
        }
    }
    DisposableEffect(view, flow) {
        val camera = ScanCamera(view, scope, flow, epoch)
        flow.attach(epoch, camera)
        onDispose { flow.detach(camera) }
    }
}

@Composable
private fun ScannerStatus(flow: ScanFlow, ui: ScanUi) {
    val colors = MaterialTheme.colorScheme
    val error = when (ui.phase) {
        ScanPhase.Denied, ScanPhase.CameraError, ScanPhase.PhotoError, ScanPhase.Invalid,
        ScanPhase.Multiple, ScanPhase.Missing -> true
        else -> false
    }
    val message = when (ui.phase) {
        ScanPhase.Waiting -> "Preparing scanner…"
        ScanPhase.Permission -> "Allow camera access to scan a setup or pairing code. You can also choose a photo."
        ScanPhase.Asking -> "Waiting for camera permission…"
        ScanPhase.Denied -> "Camera access is off. Try again or allow camera access for HQ in Android Settings."
        ScanPhase.Opening -> "Opening the rear camera…"
        ScanPhase.Live -> "Center one setup or pairing code in the frame."
        ScanPhase.Paused -> "Scanning paused. Resume when you’re ready."
        ScanPhase.CameraError -> "The rear camera is unavailable. Try again or choose a photo."
        ScanPhase.Picking -> "Choose one image with a QR code."
        ScanPhase.Reading -> "Reading the photo on this device…"
        ScanPhase.Missing -> "No QR code found. Choose a clear photo of the whole code."
        ScanPhase.Multiple -> "More than one QR code found. Show just one code."
        ScanPhase.Invalid -> if (flow.demo) "HQ couldn’t use the sample. Try again or type instead."
            else "HQ didn’t recognize this code. Use a setup or pairing code."
        ScanPhase.PhotoError -> "HQ couldn’t read that image. Try a smaller photo or a screenshot."
        ScanPhase.Sample -> "Try a fictional setup code. Your camera and photos stay off in this demo."
        ScanPhase.Checking -> "Checking the code…"
        ScanPhase.Closed -> return
    }
    if (!ui.camera) {
        Box(
            Modifier.padding(bottom = 10.dp).size(76.dp).background(
                if (error) colors.errorContainer else colors.secondaryContainer, RoundedCornerShape(20.dp)
            ),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                if (error) Icons.Outlined.ErrorOutline else Icons.Outlined.QrCodeScanner,
                contentDescription = null, modifier = Modifier.size(38.dp),
                tint = if (error) colors.onErrorContainer else colors.onSecondaryContainer
            )
        }
    }
    Text(
        message, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge,
        color = if (error) colors.error else colors.onSurface,
        modifier = Modifier.scannerTag("status").semantics {
            liveRegion = if (error) LiveRegionMode.Assertive else LiveRegionMode.Polite
        }
    )
    if (!error && (ui.camera || ui.phase == ScanPhase.Permission || ui.phase == ScanPhase.Sample)) {
        Text(
            "You’ll review the details before connecting.", textAlign = TextAlign.Center,
            style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant
        )
    }
}

@Composable
private fun ScannerActions(flow: ScanFlow, ui: ScanUi) {
    val epoch = ui.epoch
    if (ui.canFocus || ui.hasTorch) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            if (ui.canFocus) {
                FilledTonalIconButton(
                    onClick = { flow.focus(epoch, ScanPoint.Center) },
                    modifier = Modifier.control("focus", CircleShape).size(48.dp)
                ) { Icon(Icons.Outlined.CenterFocusStrong, "Focus camera at center") }
            }
            if (ui.hasTorch) {
                FilledTonalIconToggleButton(
                    checked = ui.torch, onCheckedChange = { flow.light(epoch, it) },
                    modifier = Modifier.control("torch", CircleShape).size(48.dp)
                        .semantics { stateDescription = if (ui.torch) "On" else "Off" }
                ) {
                    Icon(if (ui.torch) Icons.Outlined.FlashlightOn else Icons.Outlined.FlashlightOff, "Flashlight")
                }
            }
        }
    } else Spacer(Modifier.height(4.dp))
    if (flow.demo && (ui.phase == ScanPhase.Sample || ui.phase == ScanPhase.Invalid)) {
        val retry = ui.phase == ScanPhase.Invalid
        Action(
            if (retry) "retry" else "sample", if (retry) "Try sample again" else "Use sample code",
            Icons.Outlined.QrCodeScanner, primary = true
        ) { flow.sample(epoch) }
    } else if (!flow.demo && ui.canChoose) {
        if (!ui.camera && !ui.photoFailure) {
            val (id, text) = when (ui.phase) {
                ScanPhase.Permission -> "permission" to "Allow camera"
                ScanPhase.Paused -> "resume" to "Resume camera"
                ScanPhase.Denied, ScanPhase.CameraError -> "retry" to "Try camera again"
                else -> "retry" to "Scan again"
            }
            Action(id, text, Icons.Outlined.PhotoCamera, primary = true) { flow.useCamera(epoch) }
        }
        Action(
            "photo", if (ui.photoFailure) "Choose another photo" else "Choose photo",
            Icons.Outlined.PhotoLibrary, primary = ui.photoFailure
        ) { flow.choosePhoto(epoch) }
        if (ui.photoFailure) {
            Action("retry", "Use camera", Icons.Outlined.PhotoCamera, primary = false) { flow.useCamera(epoch) }
        }
    }
    TextButton(
        onClick = flow::close,
        modifier = Modifier.control("manual").heightIn(min = 48.dp).fillMaxWidth()
    ) {
        Icon(Icons.Outlined.Keyboard, null)
        Spacer(Modifier.width(10.dp))
        Text("Type instead", textAlign = TextAlign.Center)
    }
}

@Composable
private fun Action(id: String, label: String, icon: ImageVector, primary: Boolean, click: () -> Unit) {
    val modifier = Modifier.control(id).fillMaxWidth().heightIn(min = 48.dp)
    val shape = RoundedCornerShape(10.dp)
    val content: @Composable RowScope.() -> Unit = {
        Icon(icon, null, Modifier.size(22.dp))
        Spacer(Modifier.width(10.dp))
        Text(label, textAlign = TextAlign.Center)
    }
    if (primary) Button(onClick = click, modifier = modifier, shape = shape, content = content)
    else OutlinedButton(onClick = click, modifier = modifier, shape = shape, content = content)
}
