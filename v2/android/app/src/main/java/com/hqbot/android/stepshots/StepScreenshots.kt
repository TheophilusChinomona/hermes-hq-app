package com.hqbot.android.stepshots

import android.graphics.Bitmap
import android.view.ViewTreeObserver
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

private class Visit(val owner: StepOwner, val initial: StepImage?) {
    var selected by mutableStateOf<StepImage?>(null)
    var result by mutableStateOf<StepRead<Bitmap>?>(null)
    var closed by mutableStateOf(false)
    var group: List<StepImage>? = null
    var returnKey: Long? = null
    var job: Job? = null
    var revision = 0

    fun leavePicture() {
        revision++
        job?.cancel()
        job = null
        result = null
        selected = null
        group = null
    }
}

private fun StepImage.whenTaken(): String? = capturedAtMillis?.let {
    DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.MEDIUM).format(Date(it))
}

/**
 * A full-screen dialog. From Computer pass null for [initial]. From a tool result pass the exact
 * instance also present in [steps]. Opening the dialog never reads a file. The parent should remove
 * it in [onClose] and invalidate [current] whenever this device loses authorization or leaves the chat.
 */
@Composable
fun StepScreenshots(
    api: HqApi,
    sessionId: String,
    runtimeId: String,
    steps: List<StepImage>,
    initial: StepImage?,
    current: () -> Boolean,
    onClose: () -> Unit,
) {
    val visit = remember { Visit(StepOwner(api, sessionId, runtimeId), initial) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val scope = rememberCoroutineScope()
    val latestClose by rememberUpdatedState(onClose)
    val authorized by rememberUpdatedState(current)
    fun close() {
        if (visit.closed) return
        visit.closed = true
        visit.leavePicture()
        latestClose()
    }
    DisposableEffect(visit) {
        onDispose {
            visit.closed = true
            visit.leavePicture()
        }
    }
    if (visit.closed) return
    if (initial !== visit.initial || !visit.owner.matches(api, sessionId, runtimeId) || !current()) {
        LaunchedEffect(Unit) { close() }
        return
    }

    val fallback = remember { StepImage.examples(visit.owner) }
    val supplied = steps.ifEmpty { fallback }
    // Freeze navigation while reading, but honor removals immediately. Newly arriving results
    // join the list on Back and can never shift a pending Older or Newer action to another call.
    val group = if (visit.selected == null) null else visit.group
    val items = visibleSteps(api, sessionId, runtimeId, group?.filter { it in supplied } ?: supplied, initial)
    val latestItems by rememberUpdatedState(items)
    val list = remember { LazyListState() }
    fun back() {
        if (initial == null && visit.selected != null) visit.leavePicture() else close()
    }

    Dialog(
        onDismissRequest = ::back,
        properties = DialogProperties(
            usePlatformDefaultWidth = false, decorFitsSystemWindows = false, dismissOnClickOutside = false,
            securePolicy = if (visit.owner.demo) SecureFlagPolicy.Inherit else SecureFlagPolicy.SecureOn,
        ),
    ) {
        CloseOnBackground(lifecycle, ::close)
        val view = LocalView.current
        fun canView(image: StepImage): Boolean = !visit.closed && view.isAttachedToWindow &&
            view.hasWindowFocus() && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) &&
            visit.owner.matches(api, sessionId, runtimeId) && authorized() &&
            image.available && latestItems.any { it === image }

        fun open(image: StepImage) {
            if (!canView(image)) {
                close()
                return
            }
            if (visit.selected == null) visit.returnKey = image.listKey
            visit.leavePicture()
            visit.group = items
            visit.selected = image
            if (image.expired) {
                visit.result = StepRead.Expired
                return
            }
            val revision = visit.revision
            visit.job = scope.launch {
                val read = image.read(api, sessionId, runtimeId,
                    current = { visit.revision == revision && visit.selected === image && canView(image) },
                    decode = ::decodeScreenshot, demoPicture = ::examplePicture)
                if (visit.revision != revision || visit.closed) return@launch
                if (canView(image)) visit.result = read else close()
            }
        }

        val selected = visit.selected
        val index = items.indexOfFirst { it === selected }
        val subject = selected ?: initial
        val proof = if (subject == null) null else key(subject) { subject.changes.collectAsState().value }
        val revoked = subject != null && proof == null
        val missing = revoked || selected != null && index < 0 || initial != null && items.isEmpty()
        if (missing) {
            // Never substitute the newest item for a removed or superseded tool call.
            LaunchedEffect(selected) {
                visit.job?.cancel()
                visit.result = StepRead.Stale
            }
        }
        val title = when {
            missing -> "Screenshot"
            selected != null -> selected.caption
            initial != null -> "Screenshot"
            else -> "Latest screenshots"
        }
        val subtitle = when {
            missing -> null
            selected == null -> if (visit.owner.demo) "Studio demo · Offline" else "This chat"
            else -> listOfNotNull(
                if (items.size > 1) (items.size - index).toString() + " of " + items.size else null,
                selected.whenTaken(),
            ).joinToString(" · ")
        }
        Surface(
            Modifier.fillMaxSize().testTag("stepshots.dialog").semantics { paneTitle = title }
                .onPreviewKeyEvent {
                    if (it.key == Key.Escape && it.type == KeyEventType.KeyDown) {
                        if (it.nativeKeyEvent.repeatCount == 0) back()
                        true
                    } else false
                },
        ) {
            Column(Modifier.fillMaxSize().safeDrawingPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
                Header(title, subtitle, if (selected != null && initial == null) ::back else null, ::close)
                HorizontalDivider()
                when {
                    missing -> Problem(StepRead.Stale) {}
                    selected != null -> {
                        val read = if (proof === StepSource.Expired) StepRead.Expired else visit.result
                        val picture = if (read is StepRead.Shown) read.picture else null
                        val label = when (proof) {
                            StepSource.Example.Guide -> "Juniper Ridge field guide with a mountain landscape and a 6.2 km walk"
                            StepSource.Example.Checklist -> "Packing list with three of five items ready. Rain jacket and binoculars remain."
                            else -> "Tool screenshot. " + selected.caption
                        }
                        StepPicture(picture, label,
                            older = items.getOrNull(index + 1)?.let { { open(it) } },
                            newer = items.getOrNull(index - 1)?.let { { open(it) } },
                        ) { Problem(read) { open(selected) } }
                    }
                    proof === StepSource.Expired -> Problem(StepRead.Expired) {}
                    initial != null -> Notice(initial.caption, initial.whenTaken(), "open", "View screenshot") { open(initial) }
                    items.isEmpty() -> Notice("No screenshots in this chat",
                        "Screenshots from completed computer or browser steps will appear here.", "empty")
                    else -> Gallery(items, list, visit.returnKey, ::open)
                }
            }
        }
    }
}

@Composable
private fun CloseOnBackground(lifecycle: Lifecycle, close: () -> Unit) {
    val view = LocalView.current
    val latestClose by rememberUpdatedState(close)
    DisposableEffect(view, lifecycle) {
        var focused = view.hasWindowFocus()
        val listener = ViewTreeObserver.OnWindowFocusChangeListener { hasFocus ->
            if (!hasFocus && focused) latestClose()
            focused = hasFocus
        }
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE || event == Lifecycle.Event.ON_STOP ||
                event == Lifecycle.Event.ON_DESTROY) latestClose()
        }
        val tree = view.viewTreeObserver
        tree.addOnWindowFocusChangeListener(listener)
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            (if (tree.isAlive) tree else view.viewTreeObserver).removeOnWindowFocusChangeListener(listener)
        }
    }
}

@Composable
private fun Header(title: String, subtitle: String?, back: (() -> Unit)?, close: () -> Unit) {
    val closeFocus = remember { FocusRequester() }
    val input = LocalInputModeManager.current
    LaunchedEffect(Unit) {
        if (input.inputMode == InputMode.Keyboard) closeFocus.requestFocus()
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically) {
        if (back != null) IconButton(back, Modifier.size(48.dp).testTag("stepshots.back")) {
            Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back to screenshots")
        }
        Column(Modifier.weight(1f).padding(horizontal = 8.dp)) {
            Text(title, Modifier.semantics { heading() }, maxLines = 1, overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.titleMedium)
            if (!subtitle.isNullOrBlank()) Text(subtitle, maxLines = 1, overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        IconButton(close, Modifier.size(48.dp).focusRequester(closeFocus).testTag("stepshots.close")) {
            Icon(Icons.Outlined.Close, "Close screenshots")
        }
    }
}

@Composable
private fun Gallery(items: List<StepImage>, list: LazyListState, returnKey: Long?, open: (StepImage) -> Unit) {
    val input = LocalInputModeManager.current
    val focus = remember { FocusRequester() }
    var restore by remember { mutableStateOf(returnKey != null && input.inputMode == InputMode.Keyboard) }
    LazyColumn(Modifier.widthIn(max = 720.dp).fillMaxSize().testTag("stepshots.list"), state = list) {
        itemsIndexed(items, key = { _, image -> image.listKey }) { index, image ->
            val target = image.listKey == returnKey
            if (target && restore) {
                LaunchedEffect(image) {
                    focus.requestFocus()
                    restore = false
                }
            }
            val position = (items.size - index).toString() + " of " + items.size
            val subtitle = listOfNotNull(if (image.expired) "Expired" else null, position, image.whenTaken())
                .joinToString(" · ")
            ListItem(
                headlineContent = { Text(image.caption) },
                supportingContent = { Text(subtitle) },
                leadingContent = {
                    Icon(if (image.expired) Icons.Outlined.History else Icons.Outlined.Visibility, null,
                        tint = MaterialTheme.colorScheme.primary)
                },
                trailingContent = { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null) },
                modifier = Modifier.testTag("stepshots.item.$index")
                    .then(if (target) Modifier.focusRequester(focus) else Modifier).clickable(
                        role = Role.Button,
                        onClickLabel = if (image.expired) "Show expiry details" else "View screenshot",
                    ) { open(image) },
            )
            if (index < items.lastIndex) HorizontalDivider(Modifier.padding(start = 56.dp))
        }
    }
}

@Composable
private fun Problem(result: StepRead<Bitmap>?, retry: () -> Unit) {
    when (result) {
        StepRead.Expired -> Notice("This screenshot expired",
            "The gateway keeps only its 20 most recent screenshots.", "expired")
        StepRead.Stale -> Notice("Screenshot unavailable",
            "This step changed. Return to the chat and open the step again.", "stale")
        StepRead.Failed -> Notice("Couldn’t load the screenshot",
            "Check your connection and try again.", "failed", "Try again", retry)
        StepRead.Unreadable -> Notice("Couldn’t display the screenshot",
            "The image is too large or isn’t a supported picture.", "unreadable")
        null -> Notice("Loading screenshot…", null, "loading")
        is StepRead.Shown -> Unit
    }
}

@Composable
private fun Notice(
    title: String, detail: String?, tag: String, action: String? = null, click: (() -> Unit)? = null,
) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 480.dp).verticalScroll(rememberScrollState()).padding(24.dp)
                .testTag("stepshots.$tag").semantics { liveRegion = LiveRegionMode.Polite },
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
            if (detail != null) Text(detail, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (action != null && click != null) Button(click, Modifier.testTag("stepshots.$tag.action")) { Text(action) }
        }
    }
}
