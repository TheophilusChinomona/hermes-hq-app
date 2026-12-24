package com.hqbot.android.devpreview

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asExecutor
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/**
 * Present within Browser, keyed by the owning account, connection and chat.
 * current must be a cheap thread-safe check against that original owner.
 * No address, document or history is saved to a Bundle or to the chat draft.
 */
@Composable
fun DevelopmentPreview(
    demo: Boolean,
    available: Boolean,
    open: (port: Int) -> PreviewSource,
    current: () -> Boolean,
    onClose: () -> Unit,
) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    key(demo, lifecycle) {
        val owner = remember { PreviewOwner(demo, available, open, current, Dispatchers.IO.asExecutor()) }
        val liveAvailable by rememberUpdatedState(available)
        val reportedCurrent by rememberUpdatedState(current)
        val closeDetail by rememberUpdatedState(onClose)
        var dismissed by remember { mutableStateOf(false) }
        var draft by remember { mutableStateOf("") }
        var visit by remember { mutableStateOf<PreviewVisit?>(null) }
        val focus = LocalFocusManager.current
        val field = remember { FocusRequester() }
        var focusAddress by remember { mutableStateOf(false) }

        fun leave() {
            if (dismissed) return
            dismissed = true
            owner.close()
            visit = null
            draft = ""
            closeDetail()
        }

        fun checkOwner(): Boolean {
            if (dismissed) return false
            if (!owner.valid(liveAvailable, reportedCurrent)) {
                leave()
                return false
            }
            return true
        }

        fun edit(focusField: Boolean = false) {
            if (!checkOwner()) return
            owner.reset()
            visit = null
            focusAddress = focusField
        }

        fun start(address: PreviewAddress) {
            if (visit != null || !checkOwner() ||
                !lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) return
            if (address.port != null && address.label != PreviewAddress.parse(draft)?.label) return
            val next = owner.begin(address, liveAvailable) ?: return
            focus.clearFocus()
            visit = next
        }

        fun navigate(to: PreviewHistory?) {
            if (to != null && checkOwner()) visit = visit?.request(to)
        }

        fun back() {
            val shown = visit
            when {
                shown == null -> leave()
                shown.loading -> edit()
                shown.failure != null && shown.document != null -> visit = shown.dismissFailure()
                shown.history.canGoBack -> navigate(shown.history.back())
                else -> edit()
            }
        }

        DisposableEffect(owner, lifecycle) {
            val observer = LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_PAUSE || event == Lifecycle.Event.ON_STOP ||
                    event == Lifecycle.Event.ON_DESTROY) leave()
            }
            lifecycle.addObserver(observer)
            onDispose {
                lifecycle.removeObserver(observer)
                dismissed = true
                owner.close()
            }
        }
        SideEffect { checkOwner() }
        // The parent may invalidate the connection without changing Compose state.
        LaunchedEffect(owner) {
            while (checkOwner()) delay(350)
        }

        val shown = visit
        val pending = shown?.takeIf { it.loading }?.target
        LaunchedEffect(shown?.binding, pending) {
            if (shown == null || pending == null || !checkOwner()) return@LaunchedEffect
            val result = withContext(Dispatchers.IO) { shown.binding.load(pending.address) }
            val active = visit
            if (active != null && active.binding === shown.binding && active.target === pending &&
                active.loading && checkOwner()) visit = active.complete(result)
        }

        BackHandler(enabled = !dismissed) { back() }
        // Also exclude the field's internal editing state and AndroidView's hierarchy.
        if (!dismissed) CompositionLocalProvider(LocalSaveableStateRegistry provides null) {
            Surface(
                modifier = Modifier.fillMaxSize().imePadding().onPreviewKeyEvent { event ->
                    if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                    when {
                        event.key == Key.Escape -> back()
                        event.isCtrlPressed && event.key == Key.L -> edit(focusField = true)
                        event.isCtrlPressed && event.key == Key.R && shown != null -> navigate(shown.history)
                        event.isAltPressed && event.key == Key.DirectionLeft -> navigate(shown?.history?.back())
                        event.isAltPressed && event.key == Key.DirectionRight -> navigate(shown?.history?.forward())
                        else -> return@onPreviewKeyEvent false
                    }
                    true
                },
            ) {
                Column(Modifier.fillMaxSize()) {
                    if (shown == null) {
                        AddressForm(
                            demo = demo, available = available, draft = draft, field = field,
                            onChange = { draft = it }, onOpen = ::start, onClose = ::leave,
                        )
                        LaunchedEffect(focusAddress) {
                            if (focusAddress && available && !demo) field.requestFocus()
                            focusAddress = false
                        }
                    } else {
                        PreviewBar(
                            visit = shown, onNavigate = ::navigate, onEdit = { edit(focusField = true) },
                            onStop = { edit() }, onClose = ::leave,
                        )
                        PreviewContent(
                            visit = shown,
                            onRetry = { navigate(shown.target) },
                            onDismiss = {
                                if (shown.document == null) edit() else visit = shown.dismissFailure()
                            },
                            onVisit = { from, address ->
                                if (checkOwner()) visit = visit?.follow(from, address)
                            },
                            onUnavailable = { from ->
                                if (checkOwner()) visit = visit?.rendererFailed(from)
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun AddressForm(
    demo: Boolean,
    available: Boolean,
    draft: String,
    field: FocusRequester,
    onChange: (String) -> Unit,
    onOpen: (PreviewAddress) -> Unit,
    onClose: () -> Unit,
) {
    var invalid by remember { mutableStateOf(false) }
    val ready = available && !demo
    fun submit() {
        if (!ready) return
        val address = PreviewAddress.parse(draft)
        if (address == null) {
            invalid = true
            field.requestFocus()
        } else onOpen(address)
    }

    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "Developer preview", Modifier.weight(1f).semantics { heading() },
            style = MaterialTheme.typography.titleMedium,
        )
        PreviewButton(Icons.Filled.Close, "Close developer preview", onClick = onClose)
    }
    HorizontalDivider()
    Box(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            Modifier.widthIn(max = 520.dp).fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                when {
                    demo -> "Try the offline sample to explore a small app without a connection."
                    !available -> "Connect to a supported account to preview your app. The sample works offline."
                    else -> "Enter your app’s localhost address and port. Use a page without sign-in details."
                },
                style = MaterialTheme.typography.bodyMedium,
            )
            if (ready) {
                OutlinedTextField(
                    value = draft, singleLine = true, isError = invalid,
                    onValueChange = { value ->
                        invalid = value.length > PreviewAddress.MAX_LENGTH
                        // Never submit the truncated prefix of a pasted address.
                        onChange(if (invalid) "" else value)
                    },
                    label = { Text("Localhost URL") },
                    placeholder = { Text("http://localhost:5173") },
                    modifier = Modifier.fillMaxWidth().focusRequester(field),
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Uri, autoCorrectEnabled = false, imeAction = ImeAction.Go,
                    ),
                    keyboardActions = KeyboardActions(onGo = { submit() }),
                )
                if (invalid) {
                    Text(
                        "Use http://localhost with a port from 1024 to 65535 and a simple path or query.",
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                        color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall,
                    )
                }
                Button(
                    onClick = ::submit, enabled = draft.isNotBlank(),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                ) { Text("Open") }
            }
            Text(
                "Static preview only. Scripts, forms and external links are off.",
                color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
            )
            HorizontalDivider(Modifier.padding(vertical = 4.dp))
            Text("Fieldbook", style = MaterialTheme.typography.titleMedium)
            Text(
                "Filter a collection of short walks, open a trail and expand its packing list.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            val sample = { onOpen(PreviewAddress.sample) }
            val size = Modifier.fillMaxWidth().heightIn(min = 48.dp)
            if (ready) {
                OutlinedButton(onClick = sample, modifier = size) { Text("Open offline sample") }
            } else {
                Button(onClick = sample, modifier = size) { Text("Open offline sample") }
            }
        }
    }
}

@Composable
private fun PreviewButton(
    icon: ImageVector,
    label: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    IconButton(onClick = onClick, enabled = enabled, modifier = Modifier.size(48.dp)) {
        Icon(icon, contentDescription = label)
    }
}

@Composable
private fun PreviewBar(
    visit: PreviewVisit,
    onNavigate: (PreviewHistory?) -> Unit,
    onEdit: () -> Unit,
    onStop: () -> Unit,
    onClose: () -> Unit,
) {
    val history = visit.history
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PreviewButton(Icons.AutoMirrored.Filled.ArrowBack, "Back", !visit.loading && history.canGoBack) {
            onNavigate(history.back())
        }
        PreviewButton(Icons.AutoMirrored.Filled.ArrowForward, "Forward", !visit.loading && history.canGoForward) {
            onNavigate(history.forward())
        }
        if (visit.loading) {
            PreviewButton(Icons.Filled.Stop, "Stop loading", onClick = onStop)
        } else {
            PreviewButton(Icons.Filled.Refresh, "Reload") { onNavigate(history) }
        }
        Surface(
            onClick = onEdit, modifier = Modifier.weight(1f).heightIn(min = 48.dp),
            color = MaterialTheme.colorScheme.surfaceContainer, shape = MaterialTheme.shapes.small,
        ) {
            Row(
                Modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    visit.target.address.label, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.bodySmall,
                )
                Icon(Icons.Filled.Edit, "Change address", Modifier.size(18.dp))
            }
        }
        PreviewButton(Icons.Filled.Close, "Close developer preview", onClick = onClose)
    }
    HorizontalDivider()
}

@Composable
private fun PreviewContent(
    visit: PreviewVisit,
    onRetry: () -> Unit,
    onDismiss: () -> Unit,
    onVisit: (PreviewDocument, PreviewAddress) -> Unit,
    onUnavailable: (PreviewDocument) -> Unit,
) {
    val document = visit.document
    if (visit.failure != null) {
        Column(
            Modifier.fillMaxWidth().heightIn(max = 200.dp).verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 8.dp),
        ) {
            Text(
                when (visit.failure) {
                    PreviewFailure.Renderer -> "The page viewer is unavailable. Check Android System WebView and try again."
                    else -> "Couldn’t open this page. Check the development server and the page address."
                },
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium,
            )
            Row {
                TextButton(onClick = onRetry, modifier = Modifier.weight(1f)) { Text("Try again") }
                TextButton(onClick = onDismiss, modifier = Modifier.weight(1f)) {
                    Text(if (document == null) "Change address" else "Dismiss")
                }
            }
        }
    } else if (visit.loading || document?.limited == true || document?.hasContent == false) {
        Text(
            when {
                visit.loading -> "Opening page…"
                document?.hasContent == false -> "No static text or images found. This page may need JavaScript."
                else -> "Static preview · Some content is hidden"
            },
            Modifier.padding(horizontal = 16.dp, vertical = 6.dp).semantics { liveRegion = LiveRegionMode.Polite },
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    if (document != null) {
        PreviewSurface(
            document = document,
            onVisit = { onVisit(document, it) },
            onUnavailable = { onUnavailable(document) },
        )
    }
}
