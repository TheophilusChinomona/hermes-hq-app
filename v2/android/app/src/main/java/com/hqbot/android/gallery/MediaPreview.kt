package com.hqbot.android.gallery

import android.graphics.SurfaceTexture
import android.view.TextureView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.GraphicEq
import androidx.compose.material.icons.rounded.Forward10
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Replay10
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.TextButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive

@Composable
internal fun MediaPreview(info: AttachmentInfo, data: ByteArray) {
    var retry by remember { mutableIntStateOf(0) }
    val playhead = rememberSaveable { mutableIntStateOf(0) }
    val result = rememberPreview(data, retry) { readMediaDetails(data) }
    val details = result.value
    val error: @Composable () -> Unit = {
        PreviewMessage(
            "This recording couldn’t be played. It may be damaged or use an unsupported format.",
            info.kind, "Try again",
        ) { retry++ }
    }
    if (details == null) {
        if (result.finished) error() else PreviewLoading("Checking recording")
        return
    }

    val app = LocalContext.current.applicationContext
    val owner = LocalLifecycleOwner.current
    val player = remember(data, details, owner) { GalleryPlayer(app, data, details, playhead) }
    val windowFocused = LocalWindowInfo.current.isWindowFocused
    DisposableEffect(player) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_STOP -> player.pause()
                Lifecycle.Event.ON_DESTROY -> player.release()
                else -> Unit
            }
        }
        owner.lifecycle.addObserver(observer)
        player.prepare()
        onDispose {
            owner.lifecycle.removeObserver(observer)
            player.release()
        }
    }
    LaunchedEffect(player, windowFocused) {
        if (!windowFocused) player.pause()
    }
    LaunchedEffect(player, player.canPlay, windowFocused) {
        if (windowFocused && !player.canPlay && !player.failed) {
            delay(15_000)
            if (!player.canPlay) player.fail()
        }
    }
    LaunchedEffect(player, player.playing) {
        while (isActive && player.playing) {
            delay(250)
            if (player.playing) player.tick()
        }
    }
    if (player.failed) {
        error()
        return
    }

    BoxWithConstraints(
        Modifier.fillMaxSize().testTag("viewer.media").onKeyEvent {
            if (it.type != KeyEventType.KeyDown || !player.canPlay) false else when (it.key) {
                Key.Spacebar, Key.MediaPlayPause -> { player.toggle(); true }
                Key.MediaRewind -> { player.seek(player.position - 10_000); true }
                Key.MediaFastForward -> { player.seek(player.position + 10_000); true }
                else -> false
            }
        },
    ) {
        val short = maxWidth >= 540.dp && maxHeight < 400.dp
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(
                Modifier.fillMaxWidth().weight(1f)
                    .background(if (details.video != null) Color.Black else MaterialTheme.colorScheme.surfaceContainer),
                contentAlignment = Alignment.Center,
            ) {
                if (details.video != null) {
                    VideoSurface(player, details, details.video)
                } else {
                    AudioCover(info, player)
                }
            }
            if (player.focusDenied) {
                Text(
                    "Audio is busy. Try playing again in a moment.",
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite }.padding(8.dp),
                    color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall,
                )
            }
            if (player.canPlay) {
                if (short) {
                    Row(
                        Modifier.widthIn(max = 760.dp).fillMaxWidth().padding(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        PlaybackButtons(player)
                        PlaybackTimeline(player, Modifier.weight(1f))
                    }
                } else {
                    Column(
                        Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(bottom = 12.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        PlaybackTimeline(player, Modifier.fillMaxWidth())
                        PlaybackButtons(player)
                    }
                }
            } else {
                Box(Modifier.fillMaxWidth().height(84.dp)) { PreviewLoading("Preparing playback") }
            }
        }
    }
}

internal val audioRates = listOf(.75f, 1f, 1.25f, 1.5f, 1.75f, 2f)
private fun speedLabel(rate: Float) = rate.toString().removeSuffix(".0") + "×"

@Composable
private fun AudioCover(info: AttachmentInfo, player: GalleryPlayer) {
    Column(
        Modifier.widthIn(max = 480.dp).verticalScroll(rememberScrollState()).padding(20.dp)
            .testTag("viewer.audio"),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.size(100.dp).background(MaterialTheme.colorScheme.primaryContainer, MaterialTheme.shapes.extraLarge),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                Icons.Outlined.GraphicEq, null, Modifier.size(56.dp),
                tint = MaterialTheme.colorScheme.onPrimaryContainer,
            )
        }
        Spacer(Modifier.height(20.dp))
        Text(
            info.name, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center,
            maxLines = 3, overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.height(4.dp))
        Text(info.summary, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        var choosing by remember(player) { mutableStateOf(false) }
        if (player.fixedSpeed) Text("This format supports normal speed only.", style = MaterialTheme.typography.bodySmall)
        else Box {
            TextButton({ choosing = true }, modifier = Modifier.testTag("viewer.media.speed"), enabled = player.canPlay) {
                Text("Playback speed · " + speedLabel(player.rate))
            }
            DropdownMenu(expanded = choosing, onDismissRequest = { choosing = false }) {
                audioRates.forEach { rate ->
                    DropdownMenuItem(text = { Text(speedLabel(rate)) }, onClick = {
                        choosing = false
                        player.selectRate(rate)
                    })
                }
            }
        }
    }
}

@Composable
private fun VideoSurface(player: GalleryPlayer, details: MediaDetails, video: PixelSize) {
    val action = if (player.playing) "Pause video" else "Play video"
    Box(
        Modifier.aspectRatio(video.width.toFloat() / video.height).testTag("viewer.video")
            .semantics { contentDescription = action }
            .clickable(enabled = player.canPlay, role = Role.Button, onClick = player::toggle),
        contentAlignment = Alignment.Center,
    ) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { context ->
                TextureView(context).apply {
                    surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                        override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
                            player.attachTexture(surface)
                        }
                        override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) = Unit
                        override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit
                        override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
                            player.detachTexture(surface)
                            return true
                        }
                    }
                }
            },
        )
        if (!player.frameVisible && details.poster != null) {
            Image(details.poster.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
        }
        if (!player.playing && player.canPlay) {
            Icon(
                Icons.Rounded.PlayArrow, null,
                Modifier.size(60.dp).background(Color.Black.copy(alpha = .64f), CircleShape).padding(12.dp),
                tint = Color.White,
            )
        }
    }
}

@Composable
private fun PlaybackTimeline(player: GalleryPlayer, modifier: Modifier) {
    var scrubbing by remember(player) { mutableStateOf<Int?>(null) }
    val elapsed = scrubbing ?: player.position
    val current = playbackTime(elapsed)
    val total = playbackTime(player.duration)
    val slider: @Composable (Modifier) -> Unit = { track ->
        Slider(
            value = elapsed.toFloat(),
            onValueChange = { scrubbing = it.roundToInt() },
            onValueChangeFinished = {
                scrubbing?.let { player.seek(it) }
                scrubbing = null
            },
            valueRange = 0f..player.duration.toFloat(),
            modifier = track.testTag("viewer.media.seek").semantics {
                contentDescription = "Playback position"
                stateDescription = "$current of $total"
            },
        )
    }
    BoxWithConstraints(modifier.padding(horizontal = 16.dp)) {
        val fontScale = LocalDensity.current.fontScale.coerceAtLeast(1f)
        if (maxWidth < 96.dp + 128.dp * fontScale) {
            Column(Modifier.fillMaxWidth()) {
                slider(Modifier.fillMaxWidth())
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(current, style = MaterialTheme.typography.labelMedium, maxLines = 1)
                    Text(total, style = MaterialTheme.typography.labelMedium, maxLines = 1)
                }
            }
        } else {
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(current, style = MaterialTheme.typography.labelMedium, maxLines = 1)
                slider(Modifier.weight(1f))
                Text(total, style = MaterialTheme.typography.labelMedium, maxLines = 1)
            }
        }
    }
}

@Composable
private fun PlaybackButtons(player: GalleryPlayer) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        ViewerAction(Icons.Rounded.Replay10, "Back 10 seconds", "viewer.media.back", player.position > 0) {
            player.seek(player.position - 10_000)
        }
        FilledIconButton(
            onClick = player::toggle, modifier = Modifier.size(56.dp).testTag("viewer.media.play"),
        ) {
            Icon(
                if (player.playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                if (player.playing) "Pause" else "Play",
                Modifier.size(32.dp),
            )
        }
        ViewerAction(Icons.Rounded.Forward10, "Forward 10 seconds", "viewer.media.forward", player.position < player.duration) {
            player.seek(player.position + 10_000)
        }
    }
}
