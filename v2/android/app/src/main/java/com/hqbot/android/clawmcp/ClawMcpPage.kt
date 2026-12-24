package com.hqbot.android.clawmcp

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.hqbot.android.HqApi
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

private class McpConnection(private val api: HqApi) {
    override fun equals(other: Any?) = other is McpConnection && api === other.api
    override fun hashCode() = System.identityHashCode(api)
}

/** The host supplies the existing openclaw:mcp route, account, capabilities and final write. */
@Composable
internal fun ClawMcpPage(
    api: HqApi,
    can: (String) -> Boolean,
    current: () -> Boolean,
    submit: suspend (ReviewedMcp) -> JSONObject,
    onClose: () -> Unit,
) {
    val active = current()
    val connection = McpConnection(api)
    val methods = mcpReadScopes.keys + mcpWriteScopes.keys
    val grants = if (active && !api.demo) methods.filterTo(mutableSetOf(), can) else emptySet()
    val owner = McpOwner(api.accountId, api.profile, api.profiles.toList(), api.readOnly, api.demo, grants)
    val latestConnection by rememberUpdatedState(connection)
    val latestOwner by rememberUpdatedState(owner)
    val latestCan by rememberUpdatedState(can)
    val latestCurrent by rememberUpdatedState(current)
    val latestSubmit by rememberUpdatedState(submit)

    if (!active || !owner.available) {
        BackHandler(onBack = onClose)
        Column(
            Modifier.fillMaxSize().onPreviewKeyEvent {
                if (it.type == KeyEventType.KeyDown && it.key == Key.Escape) { onClose(); true } else false
            }.verticalScroll(rememberScrollState()).padding(mcpInsets),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            McpHeading("MCP Servers unavailable")
            McpNote("Check the current gateway, profile and permissions.", announce = true)
            TextButton(onClick = onClose) { Text("Close") }
        }
        return
    }

    key(connection, owner) {
        val link = remember {
            // A replacement connection can have identical account and profile names. Check both
            // the original generation and the latest host callbacks even inside consume().
            val valid = {
                latestConnection == connection && latestOwner == owner && current() && latestCurrent() &&
                    owner.matches(api.accountId, api.profile, api.profiles, api.readOnly, api.demo, latestCan)
            }
            McpLink(
                owner, valid,
                read = { method, params ->
                    check(valid() && !owner.demo && owner.reads(method) && latestCan(method.method))
                    api.rpc(method.method, params)
                },
                submit = { request ->
                    check(valid() && !owner.demo && owner.writable && request.method in mcpWriteScopes &&
                        latestCan(request.method))
                    latestSubmit(request)
                },
            )
        }
        McpWorkspace(link, onClose)
    }
}

private enum class McpFind { Servers, Apps, Entries }

@Composable
private fun McpWorkspace(link: McpLink, onClose: () -> Unit) {
    val session = remember(link) { ReviewedMcp.Session(link) }
    val view = session.state.collectAsStateWithLifecycle().value
    val owner = session.owner
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val directoryList = remember { LazyListState() }
    val appsList = remember { LazyListState() }
    val target = view.target
    val browser = view.browser
    val group = browser?.group
    val review = view.review
    var query by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf(McpFilter.All) }
    var appQuery by remember(target) { mutableStateOf("") }
    var entryQuery by remember(group) {
        val filterText = appQuery.trim()
        mutableStateOf(if (group != null && !group.name.contains(filterText, ignoreCase = true) &&
            group.entries.any { it.matches(filterText) }) filterText else "")
    }
    var resourceQuery by remember(group) { mutableStateOf("") }
    var returning by remember { mutableStateOf<McpTarget?>(null) }
    var returnGroup by remember { mutableStateOf<McpGroup?>(null) }
    var find by remember { mutableStateOf<McpFind?>(null) }

    DisposableEffect(session) { onDispose { session.close() } }
    LifecycleResumeEffect(session) {
        session.resume()
        scope.launch {
            if (!session.state.value.stale) session.refresh()
        }
        onPauseOrDispose {
            session.pause()
            scope.coroutineContext.cancelChildren()
        }
    }
    LaunchedEffect(review) {
        if (review != null) {
            delay(ReviewedMcp.Session.REVIEW_MS)
            session.expire(review)
        }
    }
    LaunchedEffect(view.notice, view.work) {
        if (target == null && (view.notice != null || view.work != null)) directoryList.scrollToItem(0)
    }

    val back: () -> Unit = {
        focus.clearFocus()
        find = null
        val before = session.state.value
        if (!session.back()) {
            onClose()
        } else {
            if (before.busy) scope.coroutineContext.cancelChildren()
            if (before.review == null && session.state.value.target == null) returning = before.target
            if (before.browser?.group != null) returnGroup = before.browser.group
        }
    }
    val refresh: () -> Unit = {
        focus.clearFocus()
        find = null
        scope.launch { session.refresh() }
    }
    val select: (McpTarget) -> Unit = { next ->
        focus.clearFocus()
        find = null
        if (next != target || group != null) scope.launch { session.select(view, next) }
    }
    val begin: (McpEdit) -> Unit = { edit ->
        focus.clearFocus()
        find = null
        session.review(view, edit)
    }
    val found: () -> Unit = { find = null }
    BackHandler(onBack = back)
    BoxWithConstraints(
        Modifier.fillMaxSize().imePadding().testTag("openclaw:mcp").onPreviewKeyEvent { event ->
            val modifier = event.isCtrlPressed || event.isMetaPressed
            when {
                event.type != KeyEventType.KeyDown -> false
                event.key == Key.Escape -> {
                    when {
                        review != null || view.busy -> back()
                        group != null && resourceQuery.isNotEmpty() -> resourceQuery = ""
                        group != null && entryQuery.isNotEmpty() -> entryQuery = ""
                        group == null && target == McpTarget.Apps && appQuery.isNotEmpty() -> appQuery = ""
                        target == null && query.isNotEmpty() -> query = ""
                        target == null && filter != McpFilter.All -> filter = McpFilter.All
                        else -> back()
                    }
                    true
                }
                review != null || view.busy -> false
                modifier && event.key == Key.R -> { refresh(); true }
                modifier && event.key == Key.F -> {
                    find = when {
                        group != null && group.entries.isNotEmpty() -> McpFind.Entries
                        group == null && browser?.catalog != null -> McpFind.Apps
                        target is McpTarget.Server && view.config?.servers?.isNotEmpty() == true -> {
                            session.back()
                            McpFind.Servers
                        }
                        target == null && view.config?.servers?.isNotEmpty() == true -> McpFind.Servers
                        else -> null
                    }
                    find != null
                }
                else -> false
            }
        },
        contentAlignment = Alignment.TopCenter,
    ) {
        val split = target != null && review == null && maxWidth >= 840.dp && LocalDensity.current.fontScale <= 1.35f
        val directory: @Composable () -> Unit = {
            McpDirectory(view, owner, directoryList, query, { query = it }, filter, { filter = it },
                find == McpFind.Servers, found, returning, { returning = null }, refresh, select)
        }
        val detail: @Composable () -> Unit = {
            when {
                review != null -> McpReviewPage(owner, review, view.acknowledged,
                    { session.acknowledge(review, it) }, back, { scope.launch { session.confirm(review) } })
                target is McpTarget.Server -> view.config?.server(target.name)?.let {
                    McpServerDetail(owner, view, it, back, refresh, begin)
                }
                browser != null && group != null -> McpAppDetails(
                    owner, view, browser, group, entryQuery, { entryQuery = it }, find == McpFind.Entries, found,
                    resourceQuery, { resourceQuery = it }, back,
                    settings = { scope.launch { session.appSettings(view) } },
                    search = { text -> scope.launch { session.findResources(view, text) } },
                )
                target == McpTarget.Apps -> McpApps(
                    owner, view, appsList, appQuery, { appQuery = it }, find == McpFind.Apps, found,
                    returnGroup, { returnGroup = null }, back, refresh, begin,
                    choose = { chat ->
                        appQuery = ""
                        scope.launch { session.browse(view, chat) }
                    },
                    open = { item -> focus.clearFocus(); session.group(view, item) },
                )
            }
        }
        if (split) {
            val width = (maxWidth * .38f).coerceAtMost(380.dp)
            Row(Modifier.widthIn(max = 1240.dp).fillMaxSize()) {
                Box(Modifier.width(width).fillMaxHeight()) { directory() }
                VerticalDivider()
                Box(Modifier.weight(1f).fillMaxHeight()) { detail() }
            }
        } else {
            Box(Modifier.widthIn(max = 760.dp).fillMaxSize()) {
                if (target == null) directory() else detail()
            }
        }
    }
}
