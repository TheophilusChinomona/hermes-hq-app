@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.hqbot.android.dictation

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.view.ViewTreeObserver
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi

/** Mount inside the owning chat/draft key. Returning false from onInsert permanently rejects this take. */
@Composable
fun DictationSheet(
    api: HqApi?,
    demo: Boolean,
    initial: String,
    onPreference: (String) -> Unit,
    onInsert: (String) -> Boolean,
    onClose: () -> Unit
) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val simulation = demo || api?.demo == true
    key(lifecycle, context, simulation) {
        val scope = rememberCoroutineScope()
        val client by rememberUpdatedState(api)
        val save by rememberUpdatedState(onPreference)
        val insert by rememberUpdatedState(onInsert)
        val close by rememberUpdatedState(onClose)
        val host = remember {
            DictationHost(context.applicationContext, scope, simulation, initial, { client },
                { save(it) }, { insert(it) }, { close() })
        }
        var asking by remember { mutableStateOf(false) }
        val grant = if (simulation) null else rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            asking = false
            host.permissionResult(granted)
        }
        SideEffect { host.connectionChanged() }
        DisposableEffect(host) { onDispose { host.dispose() } }
        val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { target ->
            if (target == SheetValue.Hidden && host.state.active) host.discard(host.state.id)
            true
        })
        com.hqbot.android.WorkspaceSheet(onDismissRequest = host::close, sheetState = sheet) {
            // The activity's underlying view normally loses focus when a modal sheet opens.
            val view = LocalView.current
            DisposableEffect(host, lifecycle, view) {
                host.foreground = {
                    lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) && view.hasWindowFocus()
                }
                val observer = LifecycleEventObserver { _, event ->
                    when (event) {
                        Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_STOP, Lifecycle.Event.ON_DESTROY ->
                            host.interrupt(DictationNote.Background)
                        Lifecycle.Event.ON_RESUME -> host.refresh()
                        else -> Unit
                    }
                }
                val focus = ViewTreeObserver.OnWindowFocusChangeListener { focused ->
                    if (focused) host.refresh() else host.interrupt(DictationNote.Background)
                }
                val tree = view.viewTreeObserver
                tree.addOnWindowFocusChangeListener(focus)
                lifecycle.addObserver(observer)
                host.refresh()
                val unwatch = if (simulation) null else context.watchDictationInputs {
                    if (host.foreground()) host.refresh()
                }
                onDispose {
                    unwatch?.invoke()
                    lifecycle.removeObserver(observer)
                    if (tree.isAlive) tree.removeOnWindowFocusChangeListener(focus)
                    host.foreground = { false }
                    host.interrupt(DictationNote.Background)
                }
            }
            val state = host.state
            val scroll = key(state.phase) { rememberScrollState() }
            Column(
                Modifier.fillMaxWidth().imePadding().testTag("dictation.sheet")
                    .onPreviewKeyEvent {
                        if (it.key == Key.Escape && it.type == KeyEventType.KeyDown) {
                            host.close()
                            true
                        } else false
                    }
                    .verticalScroll(scroll).padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(when {
                            state.phase == DictationPhase.Review -> "Review dictation"
                            state.capturing && state.input == DictationInput.Test -> "Microphone test"
                            else -> "Dictation"
                        }, style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { heading() })
                        DictationHint(if (simulation) "Demo · No microphone or network" else "Only Insert changes your draft.")
                    }
                    IconButton(onClick = host::close, modifier = Modifier.testTag("dictation.close")) {
                        Icon(Icons.Outlined.Close, if (state.active) "Cancel dictation" else "Close dictation")
                    }
                }
                state.note?.let { DictationNotice(it) }
                when (state.phase) {
                    DictationPhase.Ready -> DictationOptions(host, asking, requestPermission = {
                        if (!asking && grant != null && host.foreground()) {
                            asking = true
                            try {
                                grant.launch(Manifest.permission.RECORD_AUDIO)
                            } catch (_: Exception) {
                                asking = false
                                host.permissionResult(false)
                            }
                        }
                    }, openSettings = { permissions ->
                        if (!simulation) {
                            val intent = if (permissions) Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.fromParts("package", context.packageName, null))
                            else Intent(Settings.ACTION_VOICE_INPUT_SETTINGS)
                            runCatching { context.startActivity(intent) }.onFailure { host.settingsFailed() }
                        }
                    })
                    DictationPhase.Partial -> {
                        DictationHint("These are unfinished words. Review them or discard this take.")
                        SelectionContainer { Text(state.preview) }
                        DictationAction("Review partial words", Icons.Outlined.Edit, "recover") { host.usePartial(state.id) }
                        TextButton(onClick = { host.discard(state.id) }) { Text("Discard partial words") }
                    }
                    DictationPhase.Review -> {
                        OutlinedTextField(
                            value = state.words.orEmpty(), onValueChange = { host.edit(state.id, it) },
                            modifier = Modifier.fillMaxWidth().testTag("dictation.words"),
                            minLines = 3, maxLines = 8, label = { Text("Words to insert") }
                        )
                        DictationAction("Insert", Icons.Outlined.Add, "insert", state.canInsert) { host.insert(state.id) }
                        TextButton(onClick = { host.more(state.id) }, modifier = Modifier.testTag("dictation.more")) {
                            Icon(Icons.Outlined.Mic, null)
                            Spacer(Modifier.width(8.dp))
                            Text("Dictate more")
                        }
                    }
                    DictationPhase.Stale -> {
                        SelectionContainer { Text(state.words.orEmpty()) }
                        DictationAction("Close", Icons.Outlined.Close, "done") { host.close() }
                    }
                    DictationPhase.Closed, DictationPhase.Inserting -> Unit
                    else -> DictationProgress(host, state, api?.profile)
                }
            }
        }
    }
}

@Composable
internal fun DictationAction(
    label: String, icon: ImageVector, tag: String, enabled: Boolean = true, action: () -> Unit
) {
    Button(onClick = action, enabled = enabled,
        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("dictation.$tag")) {
        Icon(icon, null, Modifier.size(21.dp))
        Spacer(Modifier.width(8.dp))
        Text(label)
    }
}

@Composable
internal fun DictationHint(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
}

@Composable
private fun DictationNotice(note: DictationNote) {
    val ok = note == DictationNote.Sound
    val palette = MaterialTheme.colorScheme
    Surface(
        color = if (ok) palette.secondaryContainer else palette.errorContainer,
        contentColor = if (ok) palette.onSecondaryContainer else palette.onErrorContainer,
        shape = MaterialTheme.shapes.medium,
        modifier = Modifier.fillMaxWidth().testTag("dictation.notice").semantics(mergeDescendants = true) {
            liveRegion = LiveRegionMode.Polite
        }
    ) {
        Row(Modifier.padding(14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(if (ok) Icons.Outlined.CheckCircle else Icons.Outlined.Info, null)
            Column(Modifier.weight(1f)) {
                Text(note.title, style = MaterialTheme.typography.titleSmall)
                Text(note.detail, style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}
