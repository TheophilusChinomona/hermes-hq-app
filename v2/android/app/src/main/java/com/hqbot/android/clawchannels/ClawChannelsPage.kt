package com.hqbot.android.clawchannels

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.hqbot.android.HqApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

private class ChannelConnection(private val api: HqApi) {
    override fun equals(other: Any?) = other is ChannelConnection && api === other.api
    override fun hashCode() = System.identityHashCode(api)
}

/** More → Settings → Channels. The host supplies the app bar and the Settings navigation stack. */
@Composable
internal fun ClawChannelsPage(
    api: HqApi,
    can: (String) -> Boolean,
    current: () -> Boolean,
    submit: suspend (ReviewedChannelCheck) -> JSONObject,
    onClose: () -> Unit,
) {
    val connection = ChannelConnection(api)
    var accessAttempt by remember(connection) { mutableIntStateOf(0) }
    val attempt = accessAttempt
    val recheck: () -> Unit = { accessAttempt++ }
    if (!current()) {
        ChannelUnavailable(recheck, onClose)
        return
    }
    if (api.demo) {
        key(connection, api.accountId, api.profile, api.readOnly) {
            ClawChannelsDemo(onClose, api.readOnly)
        }
        return
    }
    val owner = channelOwner(api.accountId, api.profile, api.profiles, api.readOnly, can)
    if (!owner.available) {
        ChannelUnavailable(recheck, onClose)
        return
    }
    val latestConnection by rememberUpdatedState(connection)
    val latestCurrent by rememberUpdatedState(current)
    val latestCan by rememberUpdatedState(can)
    val latestSubmit by rememberUpdatedState(submit)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    key(connection, owner, lifecycle, attempt) {
        val link = remember {
            val valid = {
                latestConnection == connection && latestCurrent() && !api.demo &&
                    lifecycle.currentState == Lifecycle.State.RESUMED &&
                    owner == channelOwner(api.accountId, api.profile, api.profiles, api.readOnly, latestCan)
            }
            ChannelLink(
                owner = owner,
                current = valid,
                rpc = { operation, params ->
                    if (!valid() || operation !in owner.reads || !latestCan(operation.method)) throw ChannelAccessChanged()
                    api.rpc(operation.method, params)
                },
                submit = { request ->
                    if (!valid() || !owner.mayCheck || request.method !in channelCheckScopes ||
                        !latestCan(request.method)) throw ChannelAccessChanged()
                    latestSubmit(request)
                },
            )
        }
        ChannelPage(link, onClose, recheck)
    }
}

@Composable
internal fun ClawChannelsDemo(onClose: () -> Unit = {}, readOnly: Boolean = false) {
    val sample = remember(readOnly) { ChannelSample(readOnly = readOnly) }
    key(sample) { ChannelPage(sample.link, onClose) }
}

@Composable
private fun ChannelUnavailable(recheck: () -> Unit, onClose: () -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ChannelHeading("Channels unavailable")
        ChannelNote("Check the selected OpenClaw gateway, agent and channel permissions.")
        OutlinedButton(onClick = recheck, modifier = Modifier.heightIn(min = 48.dp)) { Text("Check access again") }
        TextButton(onClick = onClose) { Text("Back to Settings") }
    }
}

@Composable
private fun ChannelPage(link: ChannelLink, onClose: () -> Unit, recheck: (() -> Unit)? = null) {
    val session = remember(link) { ReviewedChannelCheck.Session(link) }
    val view by session.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val directory = remember { LazyListState() }
    val search = remember { FocusRequester() }
    var term by remember { mutableStateOf("") }
    var searching by remember { mutableStateOf(false) }
    var returnTo by remember { mutableStateOf<String?>(null) }
    val review = view.review

    DisposableEffect(session) { onDispose { session.close() } }
    LifecycleResumeEffect(session) {
        session.resume()
        val load = scope.launch { session.refresh() }
        onPauseOrDispose {
            session.pause()
            load.cancel()
        }
    }
    LaunchedEffect(review) {
        if (review != null) {
            delay(ReviewedChannelCheck.Session.REVIEW_MS)
            session.expire(review)
        }
    }
    LaunchedEffect(view.notice) {
        if (view.notice != null && view.selection == null) directory.scrollToItem(0)
    }

    val filter: (String) -> Unit = {
        term = it.take(96)
        scope.launch { directory.scrollToItem(0) }
    }
    val refresh: () -> Unit = {
        focus.clearFocus()
        if (view.notice == ChannelNotice.Access && recheck != null) recheck()
        else scope.launch { session.refresh() }
    }
    val back: () -> Unit = {
        val hadFocus = searching
        focus.clearFocus()
        if (!session.back()) {
            if (term.isNotEmpty()) filter("") else if (!hadFocus) onClose()
        }
    }
    val inspect: (ChannelSelection) -> Unit = { target -> scope.launch { session.inspect(target) } }
    BackHandler(
        enabled = !view.atRoot || term.isNotEmpty() || searching ||
            view.work == ChannelWork.Verify || view.work == ChannelWork.Check,
        onBack = back,
    )
    BoxWithConstraints(
        Modifier.fillMaxSize().imePadding().testTag("openclaw:channels").onPreviewKeyEvent { event ->
            when {
                event.type != KeyEventType.KeyDown || review != null -> false
                event.key == Key.Escape -> { back(); true }
                !view.interactive || !(event.isCtrlPressed || event.isMetaPressed) -> false
                event.key == Key.R && !view.inspecting -> { refresh(); true }
                event.key == Key.F && view.atRoot && view.snapshot?.channels?.isNotEmpty() == true -> {
                    scope.launch {
                        directory.scrollToItem(1)
                        withFrameNanos { }
                        if (session.state.value.atRoot && directory.layoutInfo.visibleItemsInfo.any { it.key == "search" })
                            search.requestFocus()
                    }
                    true
                }
                else -> false
            }
        },
        contentAlignment = Alignment.TopCenter,
    ) {
        val wide = maxWidth >= 800.dp && LocalDensity.current.fontScale <= 1.35f
        val list: @Composable () -> Unit = {
            ChannelDirectory(
                session, view, directory, term, filter, search, { searching = it }, refresh,
                returnTo = returnTo, returned = { returnTo = null },
                select = { row ->
                    focus.clearFocus()
                    searching = false
                    returnTo = row.id
                    session.openChannel(row)
                },
            )
        }
        val detail: @Composable () -> Unit = {
            ChannelDetails(session, view, back, refresh, inspect)
        }
        when {
            wide && view.channel != null -> Row(Modifier.widthIn(max = 1240.dp).fillMaxSize()) {
                Box(Modifier.weight(0.44f).fillMaxHeight()) { list() }
                VerticalDivider()
                Box(Modifier.weight(0.56f).fillMaxHeight()) { detail() }
            }
            view.channel != null -> Box(Modifier.widthIn(max = 760.dp).fillMaxSize()) { detail() }
            else -> Box(Modifier.widthIn(max = 820.dp).fillMaxSize()) { list() }
        }
    }
    if (review != null) ChannelConfirmation(link.owner, review, session::dismiss) {
        scope.launch { session.confirm(review) }
    }
}

@Composable
private fun ChannelConfirmation(
    owner: ChannelOwner,
    review: ChannelReview,
    dismiss: () -> Unit,
    confirm: () -> Unit,
) {
    val all = review.target == null
    AlertDialog(
        onDismissRequest = dismiss,
        modifier = Modifier.testTag("channels.review").onPreviewKeyEvent {
            if (it.type == KeyEventType.KeyDown && it.key == Key.Escape) { dismiss(); true } else false
        },
        title = { Text(if (all) "Check all channels?" else "Check this channel?") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("${owner.gatewayName} · Agent ${owner.agentName}")
                Text(when {
                    owner.sample -> "This demo uses fictional results. No services will be contacted."
                    all -> "The gateway will contact all configured channel providers to check connectivity."
                    else -> "The gateway will contact this provider to check every account on the channel."
                })
                Text("The check can take 30 seconds. It sends no messages and changes no settings.")
                review.rows.forEach { row ->
                    val names = listOf(row.name, row.id).distinct().joinToString(" · ")
                    val accounts = when (row.accounts.size) {
                        0 -> ""
                        in 1..8 -> " · " + row.accounts.joinToString(", ") { it.id }
                        else -> " · All ${row.accounts.size} accounts"
                    }
                    Text(names + accounts)
                }
            }
        },
        confirmButton = {
            Button(onClick = confirm, modifier = Modifier.heightIn(min = 48.dp).testTag("channels.confirm")) {
                Text(if (owner.sample) "Simulate check" else "Check now")
            }
        },
        dismissButton = { TextButton(onClick = dismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Cancel") } },
    )
}
