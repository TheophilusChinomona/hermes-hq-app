package com.hqbot.android.groups

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import com.hqbot.android.HqApi
import kotlinx.coroutines.CancellationException

internal const val MUTE_ALWAYS = 9_000_000_000_000_000L
private fun muteStorageKey(owner: String, id: String, hosted: Boolean) = digest("group-replies", owner, id, hosted)
internal fun GroupRoom.muteKey() = muteStorageKey(owner, if (hosted) id else localId, hosted)
internal fun muteLabel(until: Long, now: Long = System.currentTimeMillis()): String = when {
    until <= now -> "Off"
    until == MUTE_ALWAYS -> "Always"
    else -> "Until " + groupTime(until, full = true)
}

/** Optional parent notification hook. Call only for ordinary group replies, never for approvals
 * or questions. roomId is the hosted room_id or app-run roomId (legacy rooms use localId).
 * Reads the same encrypted, account-scoped preference as the page. No RPC or background job. */
suspend fun groupReplyMuted(
    context: Context, api: HqApi, ownerProfile: String, roomId: String, hosted: Boolean = true,
): Boolean {
    if ((!api.demo && api.accountId.isBlank()) || !ownerProfile.profileId() || !roomId.validKey()) return false
    val key = muteStorageKey(ownerProfile, roomId, hosted)
    return try {
        val store: GroupStorage = if (api.demo) DemoAccounts.get(api.accountId).storage
            else GroupFiles(context.applicationContext, api.accountId)
        (store.read(key)?.mutedUntil ?: 0L) > System.currentTimeMillis()
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (_: Exception) {
        // An unreadable preference cannot authorize a reply alert.
        true
    }
}

@Composable
internal fun MuteForm(h: GroupHub, r: GroupRoom) {
    val previous = h.mutedUntil(r)
    val clock = com.hqbot.android.LocalMuteClock.current
    val now = clock.now()
    val values = listOf(0L to "Off", 3_600_000L to "For 1 hour", 28_800_000L to "For 8 hours",
        604_800_000L to "For 1 week", MUTE_ALWAYS to "Always")
    var selected by remember { mutableLongStateOf(when {
        previous <= now -> 0L
        previous == MUTE_ALWAYS -> MUTE_ALWAYS
        else -> -1L
    }) }
    val changed = selected >= 0L && when (selected) {
        0L -> previous > now
        MUTE_ALWAYS -> previous != MUTE_ALWAYS
        else -> true
    }
    GroupForm(h, "Mute group replies", "Save", enabled = h.stored && changed, localOnly = true,
        onSubmit = {
            h.mute(r, if (selected == 0L || selected == MUTE_ALWAYS) selected else clock.now() + selected)
        }) {
        Caption(r.name)
        Detail("Current setting · " + muteLabel(previous, now))
        Column(Modifier.selectableGroup()) {
            for ((duration, label) in values) Choice(label, selected == duration) { selected = duration }
        }
        Detail("Only on this device. Requests and approvals still appear.")
    }
}
