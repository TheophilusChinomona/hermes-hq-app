package com.hqbot.android.quota

import android.text.format.DateFormat
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import com.hqbot.android.HqApi
import com.hqbot.android.controlPlate
import kotlin.math.roundToInt

/** A single 48dp high target. Pass the available 1–3 slots after reserving the title and actions. */
@Composable
internal fun QuotaButton(
    api: HqApi?,
    openClaw: Boolean,
    provider: String,
    sessionId: String,
    slots: Int,
    current: () -> Boolean,
) {
    QuotaButton(rememberQuotaState(api, openClaw, provider, sessionId, current), slots)
}

private data class PanelChoice(val id: String?)

@Composable
internal fun QuotaButton(state: QuotaState, slots: Int, contrast: Boolean = false) {
    ObserveQuotaHeader(state)
    key(state) {
        val online = state.online
        val blocks = if (online) state.frame.blocks else emptyList()
        val capacity = slots.coerceIn(1, 3)
        val trigger = remember { FocusRequester() }
        var bottom by remember { mutableIntStateOf(0) }
        var choice by remember { mutableStateOf<PanelChoice?>(null) }
        var restoreFocus by remember { mutableStateOf(false) }
        fun open(id: String?) {
            if (choice != null) return
            state.reconcile(opening = true)
            val selected = if (state.online) id ?: state.frame.blocks.singleOrNull()?.id else null
            choice = PanelChoice(selected)
        }
        fun close() {
            choice = null
            restoreFocus = true
        }
        LaunchedEffect(restoreFocus) {
            if (restoreFocus) {
                trigger.requestFocus()
                restoreFocus = false
            }
        }
        BoxWithConstraints(Modifier.widthIn(max = (48 + (capacity - 1) * 24).dp)) {
            val fit = (1 + ((maxWidth - 48.dp) / 24.dp).toInt()).coerceIn(1, capacity)
            val marks = toolbarMarks(blocks, fit)
            val width = 48 + 24 * (marks.size - 1).coerceAtLeast(0)
            val use24Hour = DateFormat.is24HourFormat(LocalContext.current)
            val spoken = when {
                state.offline -> "Offline"
                !online -> "Usage unavailable"
                marks.isNotEmpty() -> marks.joinToString(". ") {
                    it.block?.summary(state.now, use24Hour) ?: "${it.overflow} more accounts"
                }
                state.updating -> "Refreshing usage"
                else -> state.issue ?: "No usage reported"
            }
            Box(
                modifier = Modifier
                    .size(width.dp, 48.dp)
                    .onGloballyPositioned { bottom = it.boundsInWindow().bottom.roundToInt() }
                    .testTag("more.usage.stack")
                    .controlPlate(contrast)
                    .focusRequester(trigger)
                    .semantics(mergeDescendants = true) {
                        contentDescription = "Usage limits"
                        stateDescription = spoken
                        if (blocks.size > 1) {
                            customActions = marks.map { mark ->
                                CustomAccessibilityAction(mark.block?.name ?: "All accounts") {
                                    open(mark.block?.id)
                                    true
                                }
                            }
                        }
                    }
                    .clickable(role = Role.Button, onClickLabel = "Show usage remaining for all providers") { open(null) },
                contentAlignment = Alignment.Center,
            ) {
                if (marks.isEmpty()) UsageGlyph() else QuotaRings(marks)
            }
            choice?.let { selection ->
                UsageOverlay(bottom, ::close) {
                    QuotaPanel(state, selection.id, ::close)
                }
            }
        }
    }
}

/** A neutral instrument face until the gateway supplies a measured allowance. */
@Composable
private fun UsageGlyph() {
    val color = MaterialTheme.colorScheme.onSurface
    Canvas(Modifier.size(23.dp)) {
        val unit = size.minDimension / 24f
        drawCircle(color, 9.5f * unit, style = Stroke(1.7f * unit))
        for (tick in -4..4) {
            rotate(tick * 30f) { drawCircle(color, .85f * unit, center - Offset(0f, 6.4f * unit)) }
        }
        drawCircle(color, 1.75f * unit)
        drawLine(color, center, center + Offset(3.3f, -3.3f) * unit, 1.65f * unit, StrokeCap.Round)
    }
}

private class BelowHeader(private val margin: Int, private val gap: Int) : PopupPositionProvider {
    override fun calculatePosition(
        anchorBounds: IntRect,
        windowSize: IntSize,
        layoutDirection: LayoutDirection,
        popupContentSize: IntSize,
    ): IntOffset {
        val ideal = anchorBounds.left + (anchorBounds.width - popupContentSize.width) / 2
        val right = (windowSize.width - popupContentSize.width - margin).coerceAtLeast(margin)
        val bottom = (windowSize.height - popupContentSize.height - margin).coerceAtLeast(margin)
        return IntOffset(ideal.coerceIn(margin, right), (anchorBounds.bottom + gap).coerceAtMost(bottom))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun UsageOverlay(bottom: Int, close: () -> Unit, content: @Composable () -> Unit) {
    val config = LocalConfiguration.current
    val density = LocalDensity.current
    val inset = WindowInsets.safeDrawing.getBottom(density)
    val room = config.screenHeightDp.dp - with(density) { (bottom + inset).toDp() } - 20.dp
    val anchored = config.screenWidthDp <= config.screenHeightDp && density.fontScale <= 1.35f &&
        room >= 260.dp && config.screenWidthDp >= 300
    if (anchored) {
        val position = remember(density) {
            with(density) { BelowHeader(10.dp.roundToPx(), 7.dp.roundToPx()) }
        }
        Popup(
            popupPositionProvider = position,
            onDismissRequest = close,
            properties = PopupProperties(focusable = true, dismissOnBackPress = true, dismissOnClickOutside = true),
        ) {
            Surface(
                modifier = Modifier.width(minOf(390.dp, config.screenWidthDp.dp - 20.dp)).heightIn(max = room),
                shape = RoundedCornerShape(22.dp),
                color = MaterialTheme.colorScheme.surfaceContainerHigh,
                contentColor = MaterialTheme.colorScheme.onSurface,
                shadowElevation = 12.dp,
                content = content,
            )
        }
    } else {
        ModalBottomSheet(
            onDismissRequest = close,
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
            contentColor = MaterialTheme.colorScheme.onSurface,
            dragHandle = null,
            scrimColor = com.hqbot.android.sheetScrim(),
        ) {
            com.hqbot.android.SheetBackdrop()
            content()
        }
    }
}
