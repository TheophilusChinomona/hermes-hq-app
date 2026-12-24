package com.hqbot.android.memorecorder

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

private fun DrawScope.bar(x: Float, width: Float, fraction: Float, color: Color) {
    val height = width + (size.height - width) * fraction
    val left = if (layoutDirection == LayoutDirection.Rtl) size.width - x - width else x
    drawRoundRect(
        color, Offset(left, (size.height - height) / 2), Size(width, height),
        cornerRadius = CornerRadius(width / 2)
    )
}

@Composable
internal fun MemoLiveWave(state: MemoUi) {
    val base = MaterialTheme.colorScheme.outlineVariant
    val red = MaterialTheme.colorScheme.error
    val pink = lerp(red, Color(0xFFFF387A), 0.7f)
    val ember = lerp(red, Color(0xFFFF8F3D), 0.75f)
    // A 100 ms metered readout. No tween, pulsing light or continuously running animation.
    Canvas(Modifier.fillMaxWidth().height(34.dp)
        .testTag(if (state.capturing) "memo.live" else "memo.inactive")) {
        val width = 3.dp.toPx()
        val pitch = 5.dp.toPx()
        val count = ((size.width + pitch - width) / pitch).toInt()
        for (i in 0 until count) {
            val index = state.levels.lastIndex - i
            val level = state.levels.getOrNull(index)
            val t = 1f - i.toFloat() / count
            val color = when {
                level == null -> base
                t < 0.45f -> red.copy(alpha = 0.2f + t / 0.45f * 0.8f)
                t < 0.75f -> lerp(red, pink, (t - 0.45f) / 0.30f)
                else -> lerp(pink, ember, (t - 0.75f) / 0.25f)
            }
            bar(size.width - width - i * pitch, width, memoLiveHeight(level ?: 0f), color)
        }
    }
}

@Composable
internal fun MemoReview(session: MemoSession, state: MemoUi) {
    val id = state.epoch
    var dragging by remember(id) { mutableStateOf<Float?>(null) }
    val fraction = dragging ?: (state.position.toFloat() / state.frames.coerceAtLeast(1))
    val elapsed = memoClock((fraction * state.frames).roundToInt())
    val total = memoClock(state.frames, total = true)
    val accent = MaterialTheme.colorScheme.primary
    val rest = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.55f)
    Column(
        Modifier.fillMaxWidth().testTag("memo.review"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            val count = ((maxWidth.value - 16 + 2) / 4).toInt().coerceIn(1, 40)
            val heights = remember(state.levels, count) { memoBars(state.levels, count) }
            Canvas(Modifier.fillMaxWidth().padding(horizontal = 8.dp).height(32.dp).testTag("memo.waveform")) {
                val pitch = size.width / count
                val width = minOf(4.dp.toPx(), pitch * 0.5f)
                val played = (fraction * count).roundToInt()
                heights.forEachIndexed { index, height ->
                    bar((index + 0.5f) * pitch - width / 2, width, height,
                        if (index < played) accent else rest)
                }
            }
            Slider(
                value = fraction,
                onValueChange = { dragging = it },
                onValueChangeFinished = {
                    dragging?.let { session.seek(id, it) }
                    dragging = null
                },
                enabled = state.canReview,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("memo.review.seek")
                    .semantics {
                        contentDescription = "Seek in voice memo"
                        stateDescription = "$elapsed of $total"
                    },
                colors = SliderDefaults.colors(
                    activeTrackColor = Color.Transparent, inactiveTrackColor = Color.Transparent,
                    disabledActiveTrackColor = Color.Transparent, disabledInactiveTrackColor = Color.Transparent
                )
            )
        }
        if (state.discard == null) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterHorizontally)
            ) {
                FilledIconButton(
                    onClick = { session.togglePlayback(id) }, enabled = state.canReview,
                    modifier = Modifier.size(52.dp).memoKeyboardFocus(state.canReview).testTag("memo.review.play")
                ) {
                    Icon(
                        if (state.playing) Icons.Outlined.Pause else Icons.Outlined.PlayArrow,
                        if (state.playing) "Pause voice memo" else "Play voice memo",
                        Modifier.size(28.dp)
                    )
                }
                OutlinedButton(
                    onClick = { session.cycleSpeed(id) }, enabled = state.canReview,
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                    modifier = Modifier.heightIn(min = 48.dp).testTag("memo.speed")
                ) {
                    Text(state.speed.label, Modifier.clearAndSetSemantics {
                        contentDescription = "Playback speed ${state.speed.label}"
                    })
                }
            }
        }
    }
}
