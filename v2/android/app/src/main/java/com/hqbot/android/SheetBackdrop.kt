@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.hqbot.android

import android.os.Build
import android.view.WindowManager
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogWindowProvider

internal const val REDUCE_TRANSPARENCY = "reduceTransparency"

internal data class SheetLook(val solid: Boolean = false, val contrast: Boolean = false) {
    val opacity get() = when {
        solid -> .94f
        contrast -> .50f
        else -> .32f
    }
}

internal val LocalSheetLook = staticCompositionLocalOf { SheetLook() }

@Composable
internal fun sheetScrim(): Color {
    val look = LocalSheetLook.current
    val color = if (look.solid) MaterialTheme.colorScheme.surfaceContainerHighest else Color.Black
    return color.copy(alpha = look.opacity)
}

/** Use the sheet's own window. This covers the app bar and dock without sampling the
 * underlying conversation, adding an accessibility node, or changing input or secure flags.
 * Android retains the Compose scrim on devices where window blurring is unavailable. */
@Composable
internal fun SheetBackdrop() {
    if (Build.VERSION.SDK_INT < 31 || LocalSheetLook.current.solid) return
    val view = LocalView.current
    val window = generateSequence(view.parent) { it.parent }
        .filterIsInstance<DialogWindowProvider>().firstOrNull()?.window ?: return
    val radius = with(LocalDensity.current) { 16.dp.roundToPx().coerceIn(1, 64) }
    DisposableEffect(window, radius) {
        val flag = WindowManager.LayoutParams.FLAG_BLUR_BEHIND
        val before = window.attributes
        val originalRadius = before.blurBehindRadius
        val originalFlag = before.flags and flag
        window.attributes = before.apply {
            flags = flags or flag
            blurBehindRadius = radius
        }
        onDispose {
            if (window.decorView.isAttachedToWindow) {
                window.attributes = window.attributes.apply {
                    flags = (flags and flag.inv()) or originalFlag
                    blurBehindRadius = originalRadius
                }
            }
        }
    }
}

@Composable
internal fun WorkspaceSheet(
    onDismissRequest: () -> Unit,
    sheetState: SheetState = rememberModalBottomSheetState(),
    content: @Composable ColumnScope.() -> Unit,
) {
    ModalBottomSheet(onDismissRequest, sheetState = sheetState, scrimColor = sheetScrim()) {
        SheetBackdrop()
        content()
    }
}
