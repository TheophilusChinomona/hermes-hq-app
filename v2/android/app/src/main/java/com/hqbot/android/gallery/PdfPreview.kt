package com.hqbot.android.gallery

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ChevronLeft
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

private data class RenderedPage(val index: Int, val bitmap: Bitmap?)

@Composable
internal fun PdfPreview(data: ByteArray) {
    val context = LocalContext.current
    val zoom = rememberGalleryZoom()
    var index by rememberSaveable { mutableIntStateOf(0) }
    var jump by rememberSaveable { mutableStateOf(false) }
    var count by remember { mutableIntStateOf(0) }
    var page by remember { mutableStateOf<RenderedPage?>(null) }
    var failed by remember { mutableStateOf(false) }
    var retry by remember { mutableIntStateOf(0) }

    // One coroutine owns the descriptor, renderer and its single open page. The latest
    // requested index wins even if the user pages again before native rendering returns.
    LaunchedEffect(data, retry) {
        failed = false
        page = null
        val opened = previewOrNull {
            withContext(Dispatchers.IO) {
                withPdf(context.cacheDir, data) { pdf ->
                    val pages = pdf.pageCount
                    withContext(Dispatchers.Main.immediate) {
                        count = pages
                        index = index.coerceIn(0, pages - 1)
                    }
                    snapshotFlow { index }.collect { target ->
                        val bitmap = previewOrNull {
                            previewSlots.withPermit {
                                currentCoroutineContext().ensureActive()
                                renderPage(pdf, target)
                            }
                        }
                        withContext(Dispatchers.Main.immediate) {
                            // Keep even a superseded render until the next one arrives. A quick
                            // forward/back can coalesce to the same snapshotFlow value.
                            page = RenderedPage(target, bitmap)
                        }
                    }
                }
            }
        }
        if (opened == null) failed = true
    }

    fun select(next: Int) {
        if (next in 0 until count && next != index) {
            index = next
            zoom.reset()
        }
    }

    if (failed) {
        PreviewMessage(
            "This PDF may be locked, damaged or too large to preview. You can still save a copy.",
            FileKind.Pdf, "Try again",
        ) { retry++ }
        return
    }

    Column(
        Modifier.fillMaxSize().testTag("viewer.pdf").onPreviewKeyEvent {
            if (it.type != KeyEventType.KeyDown) false else when (it.key) {
                Key.PageUp -> { select(index - 1); true }
                Key.PageDown -> { select(index + 1); true }
                else -> false
            }
        },
    ) {
        Box(
            Modifier.fillMaxWidth().weight(1f).background(MaterialTheme.colorScheme.surfaceContainer)
                .padding(8.dp),
        ) {
            val shown = page?.takeIf { it.index == index }
            val bitmap = shown?.bitmap
            when {
                shown == null -> PreviewLoading("Loading PDF page")
                bitmap == null -> PreviewMessage("This page couldn’t be displayed.", FileKind.Pdf, "Try again") { retry++ }
                else -> PhotoStage(
                    bitmap, "PDF page ${index + 1} of $count", zoom, Modifier.fillMaxSize(),
                    onPage = { select(index + it) },
                )
            }
        }
        if (count > 0) {
            val pager: @Composable () -> Unit = {
                ViewerAction(Icons.Outlined.ChevronLeft, "Previous page", "viewer.pdf.previous", index > 0) {
                    select(index - 1)
                }
                TextButton(
                    onClick = { jump = true },
                    modifier = Modifier.testTag("viewer.pdf.page").semantics {
                        contentDescription = "Go to page, page ${index + 1} of $count"
                        liveRegion = LiveRegionMode.Polite
                    },
                ) { Text("${index + 1} of $count", maxLines = 1) }
                ViewerAction(Icons.Outlined.ChevronRight, "Next page", "viewer.pdf.next", index + 1 < count) {
                    select(index + 1)
                }
            }
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                if (maxWidth < 400.dp) {
                    Column {
                        ToolStrip { pager() }
                        ToolStrip { ZoomControls(zoom) }
                    }
                } else {
                    ToolStrip {
                        pager()
                        ZoomControls(zoom)
                    }
                }
            }
            if (jump) GoToPage(count, { jump = false }) {
                select(it - 1)
                jump = false
            }
        }
    }
}

@Composable
private fun GoToPage(count: Int, cancel: () -> Unit, select: (Int) -> Unit) {
    var input by rememberSaveable { mutableStateOf("") }
    val value = input.toIntOrNull() ?: 0
    val valid = value in 1..count
    val focus = remember { FocusRequester() }
    AlertDialog(
        onDismissRequest = cancel,
        title = { Text("Go to page") },
        text = {
            OutlinedTextField(
                input,
                onValueChange = { input = it.filter { c -> c in '0'..'9' }.take(4) },
                modifier = Modifier.focusRequester(focus).testTag("viewer.pdf.input"),
                singleLine = true,
                isError = input.isNotEmpty() && !valid,
                label = { Text("Page number, 1–$count") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = { if (valid) select(value) }),
            )
            LaunchedEffect(Unit) { focus.requestFocus() }
        },
        confirmButton = { TextButton(onClick = { select(value) }, enabled = valid) { Text("Go") } },
        dismissButton = { TextButton(onClick = cancel) { Text("Cancel") } },
    )
}
