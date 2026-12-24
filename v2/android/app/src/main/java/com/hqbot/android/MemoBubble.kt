package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextIndent
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hqbot.android.gallery.playbackTime

/** HQ 2's settled message is full-size plain text with an inline microphone.
 * Keep the extra playback controls out of the transcript until Play is chosen. */
@Composable
internal fun MemoWords(memo: MemoPresentation, color: Color) {
    val size = with(LocalDensity.current) { 17.sp.toDp() }
    Box(Modifier.testTag("memo.words")) {
        Icon(Icons.Rounded.Mic, null, Modifier.padding(top = size * .17f).size(size), tint = color)
        Text(memo.primary, modifier = Modifier.semantics {
            if (memo.searchText.isNotEmpty()) contentDescription = "You sent a voice memo. " + memo.primary
        }, color = color, style = MaterialTheme.typography.bodyLarge.copy(fontSize = 17.sp,
            lineHeight = 23.sp, letterSpacing = 0.sp, textIndent = TextIndent(firstLine = 21.sp)))
    }
}

@Composable
internal fun MemoReplay(clip: MemoClip, playback: MemoPlayback, locked: Boolean = false) {
    val draft = clip.local != null
    val active = playback.clip == clip
    val prefix = if (draft) "memo.chip" else "memo"
    DisposableEffect(clip, playback) {
        onDispose { if (playback.clip == clip) playback.stop() }
    }
    if (!active && !draft) return
    val output = playback.player.takeIf { active }
    val failed = active && (playback.failed || output?.failed == true)
    val loading = active && !failed && output?.ready != true
    val playing = output?.playing == true
    val color = LocalContentColor.current
    val action = when {
        failed -> "Retry voice memo"
        loading -> "Cancel loading voice memo"
        playing -> "Pause Voice Memo"
        else -> "Play Voice Memo"
    }
    val rate = if (output?.fixedSpeed == true) output.rate.toString().removeSuffix(".0") + "×"
        else playback.speed.label
    Column(if (draft) Modifier.widthIn(max = 220.dp) else Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { playback.toggle(clip) }, enabled = !locked,
                modifier = Modifier.testTag(prefix + ".play")) {
                Icon(when {
                    failed -> Icons.Rounded.Refresh
                    loading -> Icons.Rounded.Close
                    playing -> Icons.Rounded.PauseCircleFilled
                    else -> Icons.Rounded.PlayCircleFilled
                }, action, Modifier.size(32.dp))
            }
            if (loading) CircularProgressIndicator(Modifier.size(17.dp), color, strokeWidth = 2.dp)
            else if (output?.ready == true) Text(playbackTime(output.position), style = MaterialTheme.typography.labelMedium,
                modifier = Modifier.weight(1f, fill = false))
            TextButton(onClick = playback::cycleSpeed, enabled = !locked && output?.fixedSpeed != true,
                colors = ButtonDefaults.textButtonColors(contentColor = color),
                modifier = Modifier.testTag(prefix + ".speed").heightIn(min = 48.dp)) {
                Text(rate, Modifier.clearAndSetSemantics { contentDescription = "Playback speed " + rate })
            }
            if (!draft) IconButton(playback::stop, Modifier.testTag("memo.close")) {
                Icon(Icons.Rounded.Close, "Close voice memo player")
            }
        }
        if (failed || output?.focusDenied == true) Text(
            if (failed) "Couldn’t load audio. Tap retry to try again." else "Audio is in use. Tap play to resume.",
            Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = MaterialTheme.typography.bodySmall
        )
        if (output?.ready == true) {
            val progress = output.position.toFloat() / output.duration.coerceAtLeast(1)
            Slider(progress, playback::seek, enabled = !locked, colors = SliderDefaults.colors(
                thumbColor = color, activeTrackColor = color, inactiveTrackColor = color.copy(alpha = .25f)),
                modifier = Modifier.fillMaxWidth().testTag(prefix + ".seek").semantics {
                    contentDescription = "Voice memo position"
                    stateDescription = playbackTime(output.position) + " of " + playbackTime(output.duration)
                })
        }
    }
}
