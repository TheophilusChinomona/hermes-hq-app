package com.hqbot.android.sessioninfo

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.Clipboard
import androidx.compose.ui.platform.ClipboardManager
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString

/**
 * Keep native selection handles, toolbar and keyboard shortcuts. Route their plain text
 * through the same checks as the buttons, including Compose's older text selection API.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Suppress("DEPRECATION")
@Composable
internal fun SelectionCopy(onSelect: (String) -> Unit, content: @Composable () -> Unit) {
    val select by rememberUpdatedState(onSelect)
    val platform = LocalClipboard.current
    val clipboard = remember(platform) {
        object : Clipboard by platform {
            override suspend fun getClipEntry(): ClipEntry? = null

            override suspend fun setClipEntry(clipEntry: ClipEntry?) {
                val data = clipEntry?.clipData ?: return
                if (data.itemCount == 1) data.getItemAt(0).text?.let { select(it.toString()) }
            }
        }
    }
    val legacy = remember {
        object : ClipboardManager {
            override fun getText(): AnnotatedString? = null

            override fun setText(annotatedString: AnnotatedString) {
                select(annotatedString.text)
            }
        }
    }
    CompositionLocalProvider(
        LocalClipboard provides clipboard,
        LocalClipboardManager provides legacy,
        content = content,
    )
}
