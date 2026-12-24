package com.hqbot.android.scan

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.view.View
import android.view.ViewTreeObserver
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive

/**
 * Mount once per setup form and account. current must still identify that
 * opening when called later. onCode runs synchronously on main for review.
 * Close and Type instead both return to the host's existing form.
 */
@Composable
internal fun SetupScanner(
    demo: Boolean,
    current: () -> Boolean,
    onCode: (String) -> Boolean,
    onClose: () -> Unit
) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    key(context, lifecycle, demo) {
        val original = remember { current }
        val latest by rememberUpdatedState(current)
        val stage by rememberUpdatedState(onCode)
        val close by rememberUpdatedState(onClose)
        val window = remember { ScannerWindow(lifecycle) }
        val scope = rememberCoroutineScope()
        val flow = remember {
            ScanFlow(
                demo,
                current = { original() && latest() },
                foreground = window::active,
                permission = {
                    context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                },
                onCode = { stage(it) },
                onClose = { close() }
            )
        }
        DisposableEffect(flow) { onDispose { flow.dispose() } }
        SideEffect { flow.owned() }
        val ui by flow.ui.collectAsState()
        if (ui.phase != ScanPhase.Closed) {
            Dialog(
                onDismissRequest = flow::close,
                properties = DialogProperties(
                    usePlatformDefaultWidth = false,
                    securePolicy = SecureFlagPolicy.SecureOn,
                    dismissOnClickOutside = false,
                    decorFitsSystemWindows = false
                )
            ) {
                WatchScannerWindow(window, flow)
                if (!demo) SystemRequest(flow, ui, scope)
                ScannerContent(flow, ui, scope)
            }
        }
    }
}

private class ScannerWindow(val lifecycle: Lifecycle) {
    var root: View? = null

    fun active(): Boolean {
        val view = root ?: return false
        return lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) && view.isAttachedToWindow &&
            view.isShown && view.windowVisibility == View.VISIBLE && view.hasWindowFocus()
    }
}

@Composable
private fun WatchScannerWindow(window: ScannerWindow, flow: ScanFlow) {
    // The underlying Activity loses window focus when a Compose Dialog opens.
    val view = LocalView.current
    DisposableEffect(view, flow) {
        window.root = view
        val focus = ViewTreeObserver.OnWindowFocusChangeListener { focused ->
            if (focused) flow.reconcile() else flow.pause()
        }
        val lifecycle = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> flow.reconcile()
                Lifecycle.Event.ON_PAUSE -> flow.pause()
                Lifecycle.Event.ON_STOP -> flow.pause(stopped = true)
                Lifecycle.Event.ON_DESTROY -> flow.dispose()
                else -> Unit
            }
        }
        val tree = view.viewTreeObserver
        tree.addOnWindowFocusChangeListener(focus)
        window.lifecycle.addObserver(lifecycle)
        flow.reconcile()
        onDispose {
            window.lifecycle.removeObserver(lifecycle)
            val currentTree = if (tree.isAlive) tree else view.viewTreeObserver
            if (currentTree.isAlive) currentTree.removeOnWindowFocusChangeListener(focus)
            window.root = null
            flow.pause(stopped = true)
        }
    }
    LaunchedEffect(flow, view) {
        // Ordinary host predicates and permission changes need not recompose,
        // even while camera setup, frame delivery or a provider is stalled.
        while (isActive && flow.owned()) {
            flow.reconcile()
            delay(250L)
        }
    }
}

@Composable
private fun SystemRequest(flow: ScanFlow, ui: ScanUi, scope: CoroutineScope) {
    val context = LocalContext.current
    val epoch = ui.epoch
    // Give every launch its own result registration. A retired prompt can
    // never complete a later retry, even if it returns after another blur.
    key(epoch) {
        when (ui.phase) {
            ScanPhase.Asking -> {
                val request = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
                    flow.permissionReturned(epoch, it)
                }
                LaunchedEffect(epoch) {
                    flow.launch(epoch) { request.launch(Manifest.permission.CAMERA) }
                }
            }
            ScanPhase.Picking -> {
                val picker = remember { ActivityResultContracts.PickVisualMedia() }
                val request = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
                    if (result.resultCode != Activity.RESULT_OK) {
                        flow.picked(epoch, null)
                    } else try {
                        val intent = result.data
                        val uri = picker.parseResult(result.resultCode, intent)
                        val clip = intent?.clipData
                        if (uri == null || (clip != null && (clip.itemCount != 1 || clip.getItemAt(0).uri != uri))) {
                            flow.requestFailed(epoch)
                        } else {
                            flow.picked(epoch) { readEpoch ->
                                ScanPhoto(context.applicationContext.contentResolver, uri, scope, flow, readEpoch)
                            }
                        }
                    } catch (_: RuntimeException) {
                        flow.requestFailed(epoch)
                    }
                }
                LaunchedEffect(epoch) {
                    flow.launch(epoch) {
                        val input = PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                        request.launch(picker.createIntent(context, input).apply {
                            putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false)
                        })
                    }
                }
            }
            else -> Unit
        }
    }
}
