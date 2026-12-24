package com.hqbot.android.clawdevices

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.hqbot.android.HqApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

private class Connection(private val api: HqApi) {
    override fun equals(other: Any?) = other is Connection && api === other.api
    override fun hashCode() = System.identityHashCode(api)
}

/** The host owns the app bar and root Back for More → Settings → Devices & Nodes. */
@Composable
internal fun ClawDevicesPage(
    api: HqApi,
    thisDevice: String,
    can: (String) -> Boolean,
    current: () -> Boolean,
    submit: suspend (ReviewedDevice) -> JSONObject,
    onClose: () -> Unit,
) {
    val connection = Connection(api)
    val active = current()
    if (active && api.demo) {
        key(connection, api.accountId, api.profile) { ClawDevicesDemo(onClose) }
        return
    }
    val grants = if (active) (deviceReadScopes.keys + deviceWriteScopes.keys).filterTo(mutableSetOf(), can) else emptySet()
    val owner = DeviceOwner(api.accountId, api.profile, thisDevice, api.profiles.toSet(), api.readOnly, grants)
    if (!active || !owner.available) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Device directory unavailable", style = MaterialTheme.typography.titleMedium)
            Text("Check the active gateway, profile and device permissions.")
            TextButton(onClick = onClose) { Text("Close") }
        }
        return
    }
    val latestConnection by rememberUpdatedState(connection)
    val latestOwner by rememberUpdatedState(owner)
    val latestCan by rememberUpdatedState(can)
    val latestCurrent by rememberUpdatedState(current)
    val latestSubmit by rememberUpdatedState(submit)
    key(connection, owner) {
        val link = remember {
            val valid = {
                latestConnection == connection && latestOwner == owner && latestCurrent() && !api.demo &&
                    api.accountId == owner.account && api.profile == owner.profile && api.profiles.toSet() == owner.profiles &&
                    api.readOnly == owner.readOnly && owner.grants.all { latestCan(it) }
            }
            DeviceLink(
                owner, valid,
                read = { read, params ->
                    check(valid() && read.method in owner.grants)
                    api.rpc(read.method, params)
                },
                submit = { reviewed ->
                    check(valid() && !api.readOnly && reviewed.method in owner.grants)
                    latestSubmit(reviewed)
                },
            )
        }
        DevicePage(link, onClose, resetDemo = null)
    }
}

@Composable
internal fun ClawDevicesDemo(onClose: () -> Unit = {}) {
    var sample by remember { mutableStateOf(DeviceDemo()) }
    key(sample) { DevicePage(sample.link, onClose, resetDemo = { sample = DeviceDemo() }) }
}

@Composable
private fun DevicePage(link: DeviceLink, onClose: () -> Unit, resetDemo: (() -> Unit)?) {
    val session = remember(link) { ReviewedDevice.Session(link) }
    val view by session.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val searchFocus = remember { FocusRequester() }
    val list = remember { LazyListState() }
    val detailScroll = remember(view.detail) { ScrollState(0) }
    var query by remember { mutableStateOf("") }
    var expanded by remember { mutableStateOf(emptySet<String>()) }
    var searchFocused by remember { mutableStateOf(false) }
    var lastDetail by remember { mutableStateOf<DeviceDetail?>(null) }

    DisposableEffect(session) { onDispose { session.close() } }
    LifecycleResumeEffect(session) {
        session.resume()
        val refresh = scope.launch { session.refresh() }
        onPauseOrDispose {
            session.pause()
            refresh.cancel()
        }
    }
    val review = view.review
    LaunchedEffect(review) {
        if (review != null) {
            delay(ReviewedDevice.Session.REVIEW_MS)
            session.expire(review)
        }
    }
    LaunchedEffect(view.detail, view.notice) {
        if (view.detail == null && view.notice != null) list.scrollToItem(0)
    }

    val refresh: () -> Unit = {
        focus.clearFocus()
        scope.launch { session.refresh() }
    }
    val search: (String) -> Unit = {
        query = it.take(128)
        scope.launch { list.scrollToItem(0) }
    }
    val back: () -> Unit = {
        val wasFocused = searchFocused
        focus.clearFocus()
        if (!session.back()) {
            if (query.isNotEmpty()) search("") else if (!wasFocused) onClose()
        }
    }
    // At the directory root the host dispatcher returns to Settings. Search and every
    // drilldown, including a pending confirmation, consume just one nested Back each.
    BackHandler(enabled = view.detail != null || review != null || query.isNotEmpty() || searchFocused, onBack = back)
    Box(
        Modifier.fillMaxSize().imePadding().testTag("openclaw:devices").onPreviewKeyEvent { event ->
            when {
                event.type != KeyEventType.KeyDown -> false
                event.key == Key.Escape -> { back(); true }
                review != null || view.busy -> false
                (event.isCtrlPressed || event.isMetaPressed) && event.key == Key.R -> { refresh(); true }
                (event.isCtrlPressed || event.isMetaPressed) && event.key == Key.F &&
                    view.detail == null && view.inventory != null -> {
                    scope.launch {
                        list.scrollToItem(0)
                        withFrameNanos { }
                        val currentView = session.state.value
                        if (currentView.detail == null && currentView.inventory != null &&
                            list.layoutInfo.visibleItemsInfo.any { it.key == "summary" }) searchFocus.requestFocus()
                    }
                    true
                }
                else -> false
            }
        },
        contentAlignment = Alignment.TopCenter,
    ) {
        Box(Modifier.widthIn(max = 820.dp).fillMaxSize()) {
            when {
                review != null -> DeviceReviewPage(
                    owner = session.owner, review = review, acknowledged = view.acknowledged,
                    acknowledge = { session.acknowledge(review, it) },
                    cancel = session::dismiss,
                    confirm = { scope.launch { session.confirm(review) } },
                )
                view.detail != null -> key(view.detail) {
                    DeviceDetailPage(
                        view, session.owner, detailScroll, back, refresh,
                        inspect = { scope.launch { session.inspectNode() } },
                        review = session::review,
                    )
                }
                else -> DeviceDirectory(
                    view, session.owner, list, query, expanded, searchFocus,
                    onSearchFocus = { searchFocused = it },
                    search = search,
                    refresh = refresh,
                    resetDemo = resetDemo,
                    toggle = { key -> expanded = if (key in expanded) expanded - key else expanded + key },
                    returning = lastDetail,
                    returned = { lastDetail = null },
                    open = { detail ->
                        focus.clearFocus()
                        searchFocused = false
                        lastDetail = detail
                        session.open(detail)
                    },
                )
            }
        }
    }
}
