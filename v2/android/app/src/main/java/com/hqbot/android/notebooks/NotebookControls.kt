package com.hqbot.android.notebooks

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/** Transient and scoped to this input. No file contents, approvals or excerpts in saved state. */
internal class ViewerActions(private val context: Context, val announce: (String) -> Unit) {
    var review by mutableStateOf<ExcerptReview?>(null)
        private set

    fun propose(value: String?) {
        cancel()
        review = ExcerptReview.create(value)
        if (review == null) announce("Choose a nonempty excerpt.")
    }

    fun cancel() { review?.dismiss(); review = null }

    fun confirm(expected: ExcerptReview, onDraft: (String) -> Unit) {
        if (review !== expected) return
        review = null
        expected.confirm(onDraft)
    }

    fun copy(value: String?) {
        if (value == null || value.length > COPY_LIMIT) {
            announce("Too much to copy. Filter the rows or choose a smaller selection.")
            return
        }
        try {
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val clip = ClipData.newPlainText("HQ", value)
            clip.description.extras = PersistableBundle().apply {
                putBoolean("android.content.extra.IS_SENSITIVE", true)
            }
            clipboard.setPrimaryClip(clip)
            announce(if (value.isEmpty()) "Copied an empty cell." else "Copied.")
        } catch (_: Exception) {
            announce("Couldn’t copy this selection.")
        }
    }
}

@Composable
internal fun NotebookFrame(onDraft: (String) -> Unit, content: @Composable (ViewerActions) -> Unit) {
    val snackbars = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val actions = remember(context) {
        ViewerActions(context) { message ->
            scope.launch {
                snackbars.currentSnackbarData?.dismiss()
                snackbars.showSnackbar(message)
            }
        }
    }
    BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
        // The Library provides a bounded panel. Also support a host using a single lazy item.
        val height = if (constraints.hasBoundedHeight) Modifier.fillMaxHeight() else Modifier.height(480.dp)
        Box(Modifier.widthIn(max = 920.dp).fillMaxWidth().then(height)) {
            content(actions)
            SnackbarHost(snackbars, Modifier.align(Alignment.BottomCenter))
        }
    }
    actions.review?.let { candidate ->
        val chunks = remember(candidate) { previewChunks(candidate.text) }
        AlertDialog(
            onDismissRequest = actions::cancel,
            modifier = Modifier.escapeTo(actions::cancel),
            title = { Text("Review excerpt") },
            text = {
                LazyColumn(Modifier.heightIn(max = 384.dp)) {
                    item {
                        Text("Only the text below will be added to your draft. Nothing will be sent.",
                            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        HorizontalDivider(Modifier.padding(vertical = 12.dp))
                    }
                    items(chunks.size) { i ->
                        Text(chunks[i].removeSuffix("\n").removeSuffix("\r"), style = MaterialTheme.typography.bodyLarge)
                    }
                }
            },
            confirmButton = {
                Button(onClick = { actions.confirm(candidate, onDraft) }) { Text("Add to draft") }
            },
            dismissButton = { TextButton(onClick = actions::cancel) { Text("Cancel") } }
        )
    }
}

internal fun Modifier.escapeTo(close: () -> Unit) = onPreviewKeyEvent { event ->
    if (event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
        close()
        true
    } else false
}

internal fun Modifier.findKeys(active: Boolean, open: () -> Unit, close: () -> Unit) =
    onPreviewKeyEvent { event ->
        when {
            event.type != KeyEventType.KeyDown -> false
            (event.isCtrlPressed || event.isMetaPressed) && event.key == Key.F -> { open(); true }
            active && event.key == Key.Escape -> { close(); true }
            else -> false
        }
    }

@Composable
internal fun NotebookButton(icon: ImageVector, label: String, enabled: Boolean = true, action: () -> Unit) {
    IconButton(onClick = action, enabled = enabled, modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)) {
        Icon(icon, contentDescription = label, modifier = Modifier.size(22.dp))
    }
}

@Composable
internal fun NotebookStatus(message: String, modifier: Modifier = Modifier) {
    Text(message, modifier.semantics { liveRegion = LiveRegionMode.Polite }.padding(horizontal = 8.dp, vertical = 4.dp),
        color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
}

@Composable
internal fun PreviewMessage(title: String, detail: String? = null) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, Modifier.semantics { heading(); liveRegion = LiveRegionMode.Polite },
            style = MaterialTheme.typography.titleMedium)
        if (detail != null) Text(detail, color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
internal fun FindField(
    label: String, value: String, focus: FocusRequester, change: (String) -> Unit,
    close: () -> Unit, modifier: Modifier = Modifier, submit: (() -> Unit)? = null
) {
    val manager = LocalFocusManager.current
    OutlinedTextField(
        value = value, onValueChange = { change(it.prefixAt(128)) },
        modifier = modifier.focusRequester(focus),
        label = { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        leadingIcon = { Icon(Icons.Outlined.Search, null) },
        trailingIcon = { NotebookButton(Icons.Outlined.Close, "Close search", action = close) },
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { if (submit != null) submit() else manager.clearFocus() }),
        singleLine = true
    )
}

@Composable
internal fun highlighted(text: String, query: String): androidx.compose.ui.text.AnnotatedString {
    val colors = MaterialTheme.colorScheme
    return buildAnnotatedString {
        append(text)
        val index = if (query.isBlank()) -1 else text.indexOf(query, ignoreCase = true)
        if (index >= 0) {
            addStyle(SpanStyle(color = colors.onTertiaryContainer, background = colors.tertiaryContainer,
                fontWeight = FontWeight.Bold), index, index + query.length)
        }
    }
}
