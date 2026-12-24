package com.hqbot.android.memorecorder

import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy

/** One protected recording surface for both a Bot chat and an app-run room.
 * Back goes through the recorder's discard flow. The owner consumes the WAV
 * before returning, so even an accepted handoff leaves no extra PCM copy. */
@Composable
internal fun MemoDialog(
    demo: Boolean,
    current: () -> Boolean,
    onAccept: suspend (ByteArray, String) -> Boolean,
    onClose: () -> Unit,
    hold: MemoHold? = null,
) {
    val accept: suspend (ByteArray, String) -> Boolean = { bytes, mime ->
        try { onAccept(bytes, mime) } finally { bytes.fill(0) }
    }
    if (hold != null) {
        // A dialog would take focus and cancel the composer's active pointer.
        // Cover the entire workspace in the same window until review finishes.
        val window = LocalActivity.current?.window
        if (window == null) {
            LaunchedEffect(hold) { onClose() }
            return
        }
        val focus = LocalFocusManager.current
        DisposableEffect(window, hold) {
            val flag = WindowManager.LayoutParams.FLAG_SECURE
            val protect = !demo && window.attributes.flags and flag == 0
            if (protect) window.addFlags(flag)
            focus.clearFocus(force = true)
            onDispose { if (protect) window.clearFlags(flag) }
        }
        Surface(Modifier.fillMaxSize().testTag("memo.heldOverlay")) {
            MemoRecorder(demo, current, accept, onClose, hold)
        }
        return
    }
    Dialog(onDismissRequest = {}, properties = DialogProperties(
        dismissOnClickOutside = false, dismissOnBackPress = false, usePlatformDefaultWidth = false,
        securePolicy = if (demo) SecureFlagPolicy.Inherit else SecureFlagPolicy.SecureOn,
    )) {
        Surface(Modifier.fillMaxSize()) {
            androidx.compose.foundation.layout.Box(Modifier.fillMaxSize().safeDrawingPadding()) {
                MemoRecorder(demo, current, accept, onClose)
            }
        }
    }
}
