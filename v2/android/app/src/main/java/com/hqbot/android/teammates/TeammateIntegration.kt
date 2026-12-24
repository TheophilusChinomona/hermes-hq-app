package com.hqbot.android.teammates

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner

/**
 * Bind once per authenticated chat, above the transcript and Inspector.
 *
 *   val team = rememberTeammateController(
 *       access, current = { parent.activeAccessOrNull() },
 *       restored = parent.localFor(access.scope.localOwner()),
 *       onLocalChange = parent::storeOnThisDevice,
 *       reload = parent::readExistingChatSnapshot,
 *   )
 *   TeammateHost(team, observe = true, onOpenChat = parent::openDeclaredChat,
 *       onOpenStep = parent::openExistingToolResult)
 *   TeammateShelf(team, visibleRequests = visibleHelperLines, holdProgress = composerBusy)
 *   TeammateInspector(team)
 *
 * Parent names above are placeholders. Pass an authoritative synchronous [current] which
 * returns null as soon as the attachment is no longer selected. Use a non-secret
 * connectionKey and change it on reconnect. A grant must be present on screen and in
 * the live binding. A read-only binding may still inspect and dismiss locally.
 *
 * On the parent's ordered snapshot/event stream, call team.snapshot(TeammateSnapshot(
 * originScope, fullSnapshot, todoRun, activeRun, protectedRows)) and team.event(
 * TeammateEvent(originScope, type, payload, sequence, admissionId, epochMillis)).
 * Pass immutable, already-authenticated values captured with the original envelope.
 * Use only display_messages in saved transcript order. Supply a combined loaded
 * window after pagination. Leave unknown run ids null. Protect any parent-only
 * controls, highlighted replies or failed sends using teammateRowKey(row).
 *
 * Collect team.state with collectAsStateWithLifecycle(). At a row's key use
 * state.helpersFor(key) for TeammateHelperLine(team, key), and state.groupFor(key)
 * for TeammateUpdateLine(team, group) at group.anchor. Only suppress a member if
 * group.canReplace and the disclosure is mounted. Leave other rows with the parent.
 * From a pin or Find, load the declared chat and row first, then call
 * team.openUpdate(originScope, key) for a saved member or team.openHelpers(originScope,
 * key) for the originating request. A false result leaves ordinary navigation intact.
 *
 * Observe enables reads on a resumed screen. Leave it false if the parent schedules
 * refreshHelpers(), refreshWaits(), refreshOutput(childId) and refreshProgress().
 * [reload] is a read of the current Hermes snapshot, never a turn or a session resume.
 * No API method or credential is inferred from a link or a transcript row.
 */
@Composable
fun rememberTeammateController(
    access: TeammateAccess,
    current: () -> TeammateAccess?,
    restored: TeammateLocal? = null,
    onLocalChange: (TeammateLocal) -> Unit = {},
    reload: (suspend (TeammateScope) -> TeammateSnapshot?)? = null,
): TeammateController {
    val displayed = rememberUpdatedState(access)
    val live = rememberUpdatedState(current)
    val store = rememberUpdatedState(onLocalChange)
    val reader = rememberUpdatedState(reload)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val controller = remember(access.scope, access.api, access.authenticated, lifecycle, reload != null) {
        TeammateController(
            initial = access,
            current = {
                val screen = displayed.value
                val actual = live.value.invoke()
                if (actual == null || !screen.authenticated || actual.api !== screen.api || actual.scope != screen.scope) null
                else actual.copy(
                    connected = screen.connected && actual.connected,
                    foreground = screen.foreground && actual.foreground &&
                        lifecycle.currentStateFlow.value.isAtLeast(Lifecycle.State.RESUMED),
                    readOnly = screen.readOnly || actual.readOnly,
                    methods = screen.methods.intersect(actual.methods),
                    // Never resolve an ambiguous declaration by dropping just one of its entries.
                    targets = if (screen.targets == actual.targets) actual.targets else emptyList(),
                )
            },
            restored = restored,
            onLocalChange = { store.value.invoke(it) },
            reload = if (reload == null) null else { owner -> reader.value?.invoke(owner) },
        )
    }
    DisposableEffect(controller) { onDispose { controller.close() } }
    return controller
}
