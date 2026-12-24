package com.hqbot.android.cloud

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Cloud
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Mount inside Gateways (also reachable from welcome, a saved gateway or search).
 * Use a stable vault and owner while this page is visible. Opening the page performs
 * no network work. onOpen suspends for the separate dashboard sign-in. onBrowser
 * launches the unchanged CloudLink.url externally and returns whether it opened.
 *
 * authPending denotes an independent sign-in held by the parent. A parent can cancel
 * it through onCancelAuth. The portal flow owns and cancels its own pending callback.
 * isCurrent must be false once the originating account/profile has been left.
 */
@Composable
fun CloudPage(
    owner: CloudOwner,
    onClose: () -> Unit,
    onOpen: (suspend (CloudGateway) -> Boolean)? = null,
    vault: CloudVault? = null,
    onBrowser: ((CloudLink) -> Boolean)? = null,
    authPending: Boolean = false,
    onCancelAuth: (() -> Unit)? = null,
    machineSource: CloudMachineSource? = null,
    bindCallback: suspend () -> CloudCallback = ::bindCloudCallback,
    isCurrent: () -> Boolean = { true },
    modifier: Modifier = Modifier,
) {
    var exploring by remember(owner) { mutableStateOf(false) }
    val context = if (exploring) CloudOwner("fictional", demo = true) else owner
    val latestOwner by rememberUpdatedState(context)
    val latestOpen by rememberUpdatedState(onOpen)
    val latestBrowser by rememberUpdatedState(onBrowser)
    val latestClose by rememberUpdatedState(onClose)
    val latestBind by rememberUpdatedState(bindCallback)
    val latestCurrent by rememberUpdatedState(isCurrent)
    val pending by rememberUpdatedState(authPending)
    key(context, vault, machineSource) {
        val scope = rememberCoroutineScope()
        val live = remember { AtomicBoolean(true) }
        val flow = remember {
            val active = { live.get() && latestOwner == context && (context.demo || latestCurrent()) }
            val browser: (CloudLink) -> Boolean = { link ->
                !context.demo && active() && !pending && latestBrowser?.invoke(link) == true
            }
            val source = when {
                context.demo -> SampleCloud()
                vault != null -> CloudPortal(context, vault, active, { latestBind() }, browser)
                else -> null
            }
            CloudFlow(
                owner = context, scope = scope,
                desk = source?.let { CloudDesk(context, it, active, SystemClock::elapsedRealtime) },
                machines = machineSource.takeUnless { context.demo },
                launch = browser,
                open = { gateway ->
                    !context.demo && active() && !pending && latestOpen?.invoke(gateway) == true
                },
                close = { if (exploring) exploring = false else latestClose() },
                validOwner = active,
            )
        }
        DisposableEffect(flow) {
            onDispose {
                live.set(false)
                flow.dispose()
            }
        }
        LaunchedEffect(flow) { flow.restore() }
        val externalPending = authPending && !context.demo
        val cancel = if (externalPending) onCancelAuth else null
        val back: () -> Unit = {
            if (externalPending && flow.busy == null && cancel != null) cancel() else {
                if (flow.busy == Activity.Dashboard && externalPending) cancel?.invoke()
                flow.back()
            }
        }
        BackHandler(onBack = back)
        CloudBody(
            flow, modifier, canBrowse = !context.demo && onBrowser != null,
            canConnect = context.demo || onOpen != null, pending = externalPending, cancel = cancel, back = back,
            explore = { exploring = true },
        )
    }
}

@Composable
private fun CloudBody(
    flow: CloudFlow,
    modifier: Modifier,
    canBrowse: Boolean,
    canConnect: Boolean,
    pending: Boolean,
    cancel: (() -> Unit)?,
    back: () -> Unit,
    explore: () -> Unit,
) {
    val busy = flow.busy
    val sample = flow.sample
    val bridge = flow.bridge
    val editor = flow.editor
    val review = flow.review
    val view = flow.view
    val selected = view?.selected
    val title = when {
        flow.signingOut -> "Sign out"
        sample != null -> if (sample.desktop) "Hermes Desktop" else "Sample gateway"
        bridge != null -> "Gateway machines"
        review != null -> "Review change"
        editor != null -> editor.change.title
        selected != null -> selected.name
        else -> "Hermes Cloud"
    }
    val screen: Any = when {
        busy != null -> busy
        pending -> "pending"
        sample != null -> sample
        flow.signingOut -> "sign-out"
        bridge != null -> "machines"
        review != null -> review
        editor != null -> editor
        selected != null -> "agent-" + selected.id
        view != null -> "directory"
        else -> "welcome"
    }
    val showRefresh = !pending && busy == null && !flow.signingOut && sample == null &&
        editor == null && review == null && (view != null || bridge != null)
    val refresh: () -> Unit = {
        if (bridge != null) flow.showMachines(bridge.scope.account != null && bridge.signedIn) else flow.load()
    }
    val focus = remember { FocusRequester() }
    val colors = MaterialTheme.colorScheme
    val backLabel = when {
        busy == Activity.Submit -> "Stop waiting"
        busy == Activity.Login -> "Cancel sign-in"
        busy != null -> "Cancel"
        pending && cancel != null -> "Cancel sign-in"
        review != null || editor != null || sample != null || selected != null || bridge != null || flow.signingOut -> "Back"
        else -> "Close Hermes Cloud"
    }
    Surface(modifier.fillMaxSize().testTag("cloud.page").onPreviewKeyEvent { event ->
        when {
            event.key == Key.Escape -> {
                if (event.type == KeyEventType.KeyUp) back()
                true
            }
            showRefresh && event.isCtrlPressed && event.key == Key.R -> {
                if (event.type == KeyEventType.KeyUp) refresh()
                true
            }
            else -> false
        }
    }, color = colors.surface, contentColor = colors.onSurface) {
        Column(Modifier.fillMaxSize().imePadding().semantics { paneTitle = title }, horizontalAlignment = Alignment.CenterHorizontally) {
            Row(
                Modifier.widthIn(max = 680.dp).fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                IconButton(onClick = back, modifier = Modifier.focusRequester(focus).size(48.dp).testTag("cloud.back")) {
                    Icon(Icons.AutoMirrored.Outlined.ArrowBack, backLabel)
                }
                Column(Modifier.weight(1f).padding(vertical = 6.dp)) {
                    Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge,
                        maxLines = 2, overflow = TextOverflow.Ellipsis)
                    if (flow.owner.demo) Text("Offline sample · No charges", style = MaterialTheme.typography.labelMedium,
                        color = colors.primary)
                }
                if (showRefresh) IconButton(onClick = refresh, modifier = Modifier.size(48.dp).testTag("cloud.refresh")) {
                    Icon(Icons.Outlined.Refresh, if (bridge == null) "Refresh Hermes Cloud" else "Refresh gateway machines")
                }
            }
            key(screen) {
                val scroll = rememberScrollState()
                LaunchedEffect(screen) { focus.requestFocus() }
                LaunchedEffect(flow.issue) { if (flow.issue != null) scroll.scrollTo(0) }
                Column(
                    Modifier.widthIn(max = 680.dp).fillMaxWidth().weight(1f)
                        .verticalScroll(scroll).padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 32.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    flow.issue?.let { CloudNote(it.words, error = true) }
                    flow.message?.let { CloudNote(it, announce = true) }
                    when {
                        busy != null -> {
                            Box(Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
                                CloudGroup {
                                    CloudRow(if (flow.owner.demo) "Updating the sample…" else busy.text, icon = Icons.Outlined.Cloud)
                                }
                            }
                            CloudAction(backLabel, onClick = back)
                        }
                        pending -> {
                            CloudNote("A sign-in is already open. Finish in your browser or cancel before continuing.", announce = true)
                            if (cancel != null) CloudAction("Cancel sign-in", onClick = cancel)
                        }
                        flow.signingOut -> SignOutPage(flow)
                        sample != null -> SampleWorkspace(sample, back)
                        bridge != null -> MachineList(flow, bridge)
                        review != null -> ReviewPage(flow, review, canBrowse)
                        editor != null -> EditorPage(flow, editor, canBrowse)
                        view == null -> CloudWelcome(flow, canBrowse, explore)
                        selected == null -> AgentList(flow, view, canBrowse, explore)
                        else -> AgentDetails(flow, view, selected, canBrowse, canConnect)
                    }
                }
            }
        }
    }
}
