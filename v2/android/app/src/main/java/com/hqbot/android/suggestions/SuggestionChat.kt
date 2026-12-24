package com.hqbot.android.suggestions

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import kotlinx.coroutines.delay

/**
 * Mount once in the chat, outside its lazy list. The store is owned by the host and shared
 * across chats. Leave announceCards off unless this connection should register support
 * for native cards. Subsequent foreground checks are reads only, even after a reconnect.
 * If the host has a connection StateFlow, pass current = { flow.value } to catch
 * selection changes even before the next composition. A null result revokes access.
 */
@Composable
fun rememberSuggestionSession(
    connection: SuggestionConnection,
    replies: List<SuggestionDeck>,
    store: SuggestionStore,
    decisions: List<SuggestionDecision> = emptyList(),
    announceCards: Boolean = false,
    current: (() -> SuggestionConnection?)? = null,
    onSubmission: (SuggestionSubmission) -> Unit = {},
): SuggestionSession {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val stage by lifecycle.currentStateAsState()
    val active = connection.active && stage.isAtLeast(Lifecycle.State.RESUMED)
    val latest by rememberUpdatedState(connection)
    val lookup by rememberUpdatedState(current)
    val submitted by rememberUpdatedState(onSubmission)
    val session = remember(connection.scope, store, lifecycle) {
        SuggestionSession(
            scope = connection.scope,
            store = store,
            current = {
                val read = lookup
                val bound = latest
                when {
                    !lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) -> null
                    read == null -> bound
                    else -> read()?.takeIf { it == bound && it.api === bound.api }
                }
            },
            onSubmission = { submitted(it) },
        )
    }
    DisposableEffect(session) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) session.setReplies(emptyList())
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            session.close()
        }
    }
    SideEffect { session.setReplies(replies, decisions) }
    val newest = replies.lastOrNull { it.scope == connection.scope }
    LaunchedEffect(session, connection, active, newest, decisions, announceCards) {
        if (!active || !connection.connected || !connection.ready || connection.scope.runtimeSessionId == null) return@LaunchedEffect
        session.setReplies(replies, decisions)
        if (announceCards) session.announceCards()
        if (session.state.value.deck == null) return@LaunchedEffect
        while (true) {
            session.refresh()
            delay(60_000L)
        }
    }
    return session
}
