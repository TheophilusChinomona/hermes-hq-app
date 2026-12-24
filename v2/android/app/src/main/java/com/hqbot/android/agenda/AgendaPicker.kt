package com.hqbot.android.agenda

import android.view.ViewTreeObserver
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.delay

/**
 * Host in a foreground dialog keyed to the account, chat and local opt-in. current
 * must still authorize that exact destination. onDraft accepts only the displayed
 * text and returns true on handoff. Acceptance and explicit cancel call onClose.
 */
@Composable
internal fun AgendaPicker(
    demo: Boolean,
    current: () -> Boolean,
    onDraft: (String) -> Boolean,
    onEvent: (String) -> Unit,
    onClose: () -> Unit,
) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    key(demo, lifecycle) {
        val owner by rememberUpdatedState(current)
        val draft by rememberUpdatedState(onDraft)
        val event by rememberUpdatedState(onEvent)
        val close by rememberUpdatedState(onClose)
        val calendar = if (demo) null else {
            val context = LocalContext.current
            val view = LocalView.current
            remember(context, view) { AgendaCalendar(context, view, lifecycle) }
        }
        val session = remember(calendar) {
            val today = if (demo) AgendaStudio.today else {
                val zone = ZoneId.systemDefault()
                AgendaDay(LocalDate.now(zone), zone)
            }
            AgendaSession(
                today = today,
                initiallyGranted = calendar?.granted() ?: true,
                current = { owner() },
                access = {
                    when {
                        lifecycle.currentState != Lifecycle.State.RESUMED -> AgendaAccess.Stopped
                        calendar == null -> AgendaAccess.Granted
                        else -> calendar.access()
                    }
                },
                cancelRead = { calendar?.cancel() },
                onDraft = { draft(it) },
                onEvent = { event(it) },
                onClose = { close() },
            )
        }
        DisposableEffect(session) {
            val observer = LifecycleEventObserver { _, transition ->
                when (transition) {
                    Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_STOP -> session.interrupt()
                    Lifecycle.Event.ON_DESTROY -> session.dispose()
                    else -> Unit
                }
            }
            lifecycle.addObserver(observer)
            onDispose {
                lifecycle.removeObserver(observer)
                session.dispose()
            }
        }

        val request = if (calendar == null) null else permissionAction(session, calendar, lifecycle)
        val page by session.state.collectAsState()
        val active = page
        if (active is AgendaPage.Review) {
            LaunchedEffect(active.list, active.item) {
                if (session.allowed(active)) event("Preview opened")
            }
        }
        if (active is AgendaPage.Reading || active is AgendaPage.Events || active is AgendaPage.Review) {
            // A grant or the host's opt-in can disappear while a query is blocked
            // or a preview is idle. Every read and handoff also checks synchronously.
            LaunchedEffect(active) {
                while (session.allowed(active)) delay(500)
            }
        }
        if (active is AgendaPage.Reading) {
            LaunchedEffect(active) {
                if (calendar == null) session.receive(active, AgendaStudio.events(active.day))
                else calendar.read(session, active)
            }
            // Independent of the provider worker, even if a device ignores cancellation.
            LaunchedEffect(active) {
                delay(8_000)
                session.fail(active, AgendaAccess.Unavailable)
            }
        }
        AgendaContent(session, page, demo, request)
    }
}

private class PermissionReply(val ticket: AgendaPage.Permission, val granted: Boolean?)

/** Register only on device. Never launch from an effect, including on resume or retry. */
@Composable
private fun permissionAction(
    session: AgendaSession,
    calendar: AgendaCalendar,
    lifecycle: Lifecycle,
): (AgendaPage.Permission) -> Unit {
    val view = LocalView.current
    var foreground by remember(session) { mutableStateOf(calendar.foreground()) }
    var pending by remember(session) { mutableStateOf<AgendaPage.Permission?>(null) }
    var reply by remember(session) { mutableStateOf<PermissionReply?>(null) }
    // Request exactly one permission. An empty result distinguishes a canceled
    // Android request from an explicit negative answer when the OS reports it.
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        val ticket = pending
        pending = null
        if (ticket != null) reply = PermissionReply(ticket, result[CALENDAR_PERMISSION])
    }

    DisposableEffect(session, view) {
        val tree = view.viewTreeObserver
        val focus = ViewTreeObserver.OnWindowFocusChangeListener { focused ->
            foreground = focused && calendar.foreground()
            if (!focused) session.interrupt()
        }
        val observer = LifecycleEventObserver { _, _ -> foreground = calendar.foreground() }
        tree.addOnWindowFocusChangeListener(focus)
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            if (tree.isAlive) tree.removeOnWindowFocusChangeListener(focus)
        }
    }

    // Permission results may arrive before ON_RESUME or before dialog focus returns.
    LaunchedEffect(reply, foreground) {
        val result = reply ?: return@LaunchedEffect
        if (!calendar.foreground()) return@LaunchedEffect
        reply = null
        if (result.granted == null) session.back(result.ticket)
        else session.permissionResult(result.ticket, result.granted)
    }

    return { ticket ->
        if (pending != null) {
            session.fail(ticket, AgendaAccess.Unavailable)
        } else {
            pending = ticket
            try {
                launcher.launch(arrayOf(CALENDAR_PERMISSION))
            } catch (failure: RuntimeException) {
                pending = null
                throw failure
            }
        }
    }
}
