package com.hqbot.android.clawvoice

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.*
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

private class VoiceConnection(private val api: HqApi) {
    override fun equals(other: Any?) = other is VoiceConnection && api === other.api
    override fun hashCode() = System.identityHashCode(api)
}

/** More → Settings → Voice. The host owns the route, top bar and return to Settings. */
@Composable
internal fun ClawVoicePage(
    api: HqApi,
    can: (String) -> Boolean,
    current: () -> Boolean,
    submit: suspend (ReviewedVoice) -> JSONObject,
    onClose: () -> Unit,
) {
    val connection = VoiceConnection(api)
    val active = current()
    val grants = if (active) (voiceReadScopes.keys + voiceWriteScopes.keys).filterTo(mutableSetOf(), can)
        else emptySet()
    val owner = VoiceOwner(api.accountId, api.profile, api.profiles.toList(), api.readOnly, api.demo, grants)
    val latestConnection by rememberUpdatedState(connection)
    val latestOwner by rememberUpdatedState(owner)
    val latestCan by rememberUpdatedState(can)
    val latestCurrent by rememberUpdatedState(current)
    val latestSubmit by rememberUpdatedState(submit)

    if (!active || !owner.available) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            VoiceHeading("Voice settings unavailable")
            VoiceNote("Check the selected gateway, profile and permissions.")
            TextButton(onClick = onClose) { Text("Close") }
        }
        return
    }

    key(connection, owner) {
        val link = remember {
            val valid = {
                latestConnection == connection && latestOwner == owner && current() && latestCurrent() &&
                    owner.matches(api.accountId, api.profile, api.profiles, api.readOnly, api.demo, latestCan)
            }
            VoiceLink(
                owner, valid,
                read = { operation ->
                    check(valid() && operation in owner.reads)
                    api.rpc(operation.method, JSONObject())
                },
                submit = { reviewed ->
                    check(valid() && owner.verified && reviewed.method in owner.grants && reviewed.method in voiceWriteScopes)
                    latestSubmit(reviewed)
                },
            )
        }
        VoiceContent(link, onClose)
    }
}

private sealed interface AfterDiscard {
    data object Leave : AfterDiscard
    data object Refresh : AfterDiscard
    class Select(val area: VoiceArea) : AfterDiscard
}

@Composable
private fun VoiceContent(link: VoiceLink, onClose: () -> Unit) {
    val session = remember(link) { ReviewedVoice.Session(link) }
    val view by session.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val draft = view.draft
    val review = view.review
    val base = view.snapshot
    val directoryScroll = rememberScrollState()
    val detailScroll = remember(base, draft?.area) { ScrollState(0) }
    var provider by remember(base, draft?.area) { mutableStateOf<TalkProvider?>(null) }
    var pending by remember(base, draft?.area) { mutableStateOf<AfterDiscard?>(null) }
    var returning by remember { mutableStateOf<VoiceArea?>(null) }

    DisposableEffect(session) { onDispose { session.close() } }
    LifecycleResumeEffect(session) {
        session.resume()
        scope.launch {
            val previous = session.state.value
            if (!previous.stale && previous.draft?.changed != true) session.refresh()
        }
        onPauseOrDispose {
            session.pause()
            scope.coroutineContext.cancelChildren()
        }
    }
    LaunchedEffect(review) {
        if (review != null) {
            delay(ReviewedVoice.Session.REVIEW_MS)
            session.expire(review)
        }
    }
    LaunchedEffect(view.notice, view.work) {
        if (view.notice != null || view.work != null) {
            if (draft != null) detailScroll.scrollTo(0) else directoryScroll.scrollTo(0)
        }
    }

    val navigate: (AfterDiscard) -> Unit = { destination ->
        focus.clearFocus()
        provider = null
        pending = null
        when (destination) {
            AfterDiscard.Leave -> {
                returning = draft?.area
                session.leave(discard = true)
            }
            AfterDiscard.Refresh -> scope.launch { session.refresh(discard = true) }
            is AfterDiscard.Select -> if (base != null) {
                session.leave(discard = true)
                session.open(base, destination.area)
            }
        }
    }
    val request: (AfterDiscard) -> Unit = { destination ->
        if (!view.busy && review == null) {
            if (draft?.changed == true) pending = destination else navigate(destination)
        }
    }
    val refresh = { request(AfterDiscard.Refresh) }
    val back: () -> Unit = {
        focus.clearFocus()
        when {
            pending != null -> pending = null
            review != null -> session.dismiss(review)
            provider != null -> provider = null
            view.busy && draft != null -> {
                session.stopWaiting()
                scope.coroutineContext.cancelChildren()
            }
            draft != null -> request(AfterDiscard.Leave)
            else -> onClose()
        }
    }
    BackHandler(enabled = draft != null, onBack = back)
    BoxWithConstraints(
        Modifier.fillMaxSize().imePadding().testTag("openclaw:voice").onPreviewKeyEvent { event ->
            when {
                event.type != KeyEventType.KeyDown -> false
                event.key == Key.Escape -> { back(); true }
                pending != null || provider != null || review != null || view.busy -> false
                (event.isCtrlPressed || event.isMetaPressed) && event.key == Key.R -> { refresh(); true }
                else -> false
            }
        },
        contentAlignment = Alignment.TopCenter,
    ) {
        val split = maxWidth >= 840.dp && LocalDensity.current.fontScale <= 1.35f && draft != null && review == null
        val directory: @Composable () -> Unit = {
            VoiceDirectory(view, link.owner, directoryScroll, returning, { returning = null }, refresh) { area ->
                if (area != draft?.area || provider != null) {
                    if (area == draft?.area) provider = null else request(AfterDiscard.Select(area))
                }
            }
        }
        val detail: @Composable () -> Unit = {
            val selected = provider
            when {
                review != null -> VoiceReviewPage(link.owner, review, view.acknowledged,
                    { session.acknowledge(review, it) }, back, { scope.launch { session.confirm(review) } })
                selected != null -> VoiceProviderPage(selected, back)
                draft != null -> VoiceDetail(
                    view, draft, session, detailScroll, back, refresh,
                    showProvider = { provider = it },
                    review = { focus.clearFocus(); session.review(draft) },
                )
            }
        }
        if (split) {
            val directoryWidth = (maxWidth * 0.37f).coerceAtMost(364.dp)
            Row(Modifier.widthIn(max = 1240.dp).fillMaxSize()) {
                Box(Modifier.width(directoryWidth).fillMaxHeight()) { directory() }
                VerticalDivider()
                Box(Modifier.weight(1f).fillMaxHeight()) { detail() }
            }
        } else {
            Box(Modifier.widthIn(max = 760.dp).fillMaxSize()) {
                if (draft == null) directory() else detail()
            }
        }
    }
    val destination = pending
    if (destination != null) {
        AlertDialog(
            onDismissRequest = { pending = null },
            title = { Text("Discard voice changes?") },
            text = {
                Text(if (view.notice == VoiceNotice.Unconfirmed)
                    "This clears your local draft. Refresh to see what the gateway saved."
                else "Leaving this editor will clear the changes on this device.")
            },
            dismissButton = { TextButton(onClick = { pending = null }) { Text("Keep editing") } },
            confirmButton = {
                TextButton(onClick = { navigate(destination) }) {
                    Text(if (destination == AfterDiscard.Refresh) "Discard and refresh" else "Discard changes",
                        color = MaterialTheme.colorScheme.error)
                }
            },
        )
    }
}
