package com.hqbot.android

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp
import kotlin.math.floor

/** A quick slide selects a tab. Holding first moves a pin, except that More is always a destination. */
internal sealed interface DockRelease {
    data object Cancel : DockRelease
    data object Options : DockRelease
    data class Open(val index: Int) : DockRelease
    data class Move(val index: Int) : DockRelease
}

internal fun dockRelease(origin: Int, target: Int, count: Int, held: Boolean, moved: Boolean, selected: Boolean,
                         atRoot: Boolean): DockRelease = when {
    target !in 0 until count || origin !in 0 until count -> DockRelease.Cancel
    held && !moved && selected && atRoot && count > 2 && origin < count - 1 -> DockRelease.Options
    held && !selected && count > 2 && origin < count - 1 && target < count - 1 -> when {
        origin != target -> DockRelease.Move(target)
        !moved -> DockRelease.Options
        else -> DockRelease.Cancel
    }
    (moved || held && selected) && target == origin -> DockRelease.Cancel
    else -> DockRelease.Open(target)
}

@Composable
internal fun Modifier.dockTouch(
    pins: List<String>, index: Int, rail: Boolean, selected: Boolean, atRoot: Boolean, preview: (String?) -> Unit, finish: (DockRelease) -> Unit,
): Modifier {
    val show by rememberUpdatedState(preview)
    val end by rememberUpdatedState(finish)
    return pointerInput(pins, index, rail, selected, atRoot) {
        val slop = viewConfiguration.touchSlop
        val hold = viewConfiguration.longPressTimeoutMillis
        val margin = 12.dp.toPx()
        awaitEachGesture {
            val first = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            var moved = false
            var held = false
            var interrupted = false
            val width = size.width
            val height = size.height
            if (width < 1 || height < 1) return@awaitEachGesture
            try {
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    val finger = event.changes.firstOrNull { it.id == first.id } ?: break
                    if (event.changes.size > 1 || finger.isConsumed) interrupted = true
                    val position = finger.position
                    val time = finger.uptimeMillis - first.uptimeMillis
                    if (!moved && (position - first.position).getDistance() >= slop) {
                        held = time >= hold
                        moved = true
                        // A tablet rail can also scroll. Leave a short vertical swipe to the scroll container.
                        if (rail && !held) break
                    }
                    val x = if (rail) position.y else position.x
                    val y = if (rail) position.x else position.y
                    val step = if (rail) height + 12.dp.toPx() else width.toFloat()
                    val cross = if (rail) width else height
                    val target = if (interrupted || y < -margin || y > cross + margin) -1
                        else index + floor((x + if (rail) 6.dp.toPx() else 0f) / step).toInt()
                    if (moved || interrupted || !finger.pressed && time >= hold && pins.size > 2 && index != pins.lastIndex) {
                        finger.consume()
                        if (!finger.pressed) {
                            end(dockRelease(index, target, pins.size, if (moved) held else true, moved, selected, atRoot))
                            break
                        }
                        show(pins.getOrNull(target))
                    }
                    if (!finger.pressed) break
                }
            } finally { show(null) }
        }
    }
}
