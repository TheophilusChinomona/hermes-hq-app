package com.hqbot.android

import android.content.Context
import com.hqbot.android.groups.DemoAccounts
import com.hqbot.android.groups.GroupFiles
import com.hqbot.android.groups.GroupGateway
import com.hqbot.android.groups.digest
import com.hqbot.android.groups.GroupMirror
import com.hqbot.android.groups.GroupRoom
import com.hqbot.android.groups.GroupsPolicy
import com.hqbot.android.groups.HostedGroups
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.withTimeoutOrNull

/** Only the room directory belongs on a roster. History and controls need a fresh live GroupHub
 * after focus has moved and the destination has verified this exact account-scoped room key. */
internal suspend fun gatewayRooms(api: HqApi, app: Context? = null, current: () -> Boolean) =
    visibleGatewayRooms(api, app, current, null)

internal suspend fun visibleGatewayRooms(
    api: HqApi, app: Context?, current: () -> Boolean, inbox: HostedInbox?,
): List<GatewayRoom> {
    if (!current() || api.profile !in api.profiles) return emptyList()
    val sample = if (api.demo) DemoAccounts.get(api.accountId) else null
    val profile = sample?.let { api.profile.takeIf { key -> key in it.profiles } ?: "default" } ?: api.profile
    val store = sample?.storage ?: app?.let { GroupFiles(it.applicationContext, api.accountId) }
    val known = mutableListOf<GroupRoom>()
    try {
        val policy = GroupsPolicy(readOnly = true)
        val access = if (sample != null) GroupGateway(sample.profiles, policy, sample)
            else GroupGateway.live(api, policy, { api }, current)
        try {
            withTimeoutOrNull(8_000) {
                val roster = access.registry()
                if (!roster.valid) return@withTimeoutOrNull
                known += GroupMirror(roster).records.values.map { it.room }
                val caps = access.capabilities(profile)
                if ("groups.list" in caps.methods && caps.known && !caps.absent) {
                    known += HostedGroups(access).list(profile, roster, caps)
                }
            }
        } finally { access.close() }
    } catch (e: CancellationException) {
        if (e !is TimeoutCancellationException) throw e
    } catch (_: Exception) {
        // A legacy gateway can still supply app-run rooms when it has no hosted groups service.
    }
    val roster = sample?.profiles ?: api.profiles
    val visible = mutableListOf<Pair<GatewayRoom, Long>>()
    val watched = mutableListOf<GroupRoom>()
    for (room in known.filter { it.owner in roster && it.name.isNotBlank() }
        .distinctBy { it.key }.sortedByDescending { it.updated }.take(200)) {
        if (!current()) return emptyList()
        val book = try { store?.read(digest(room.ownerBinding, room.key)) }
        catch (cancel: CancellationException) { throw cancel }
        catch (_: Exception) { continue }
        if (book?.hidden != true) {
            visible += GatewayRoom(room.key, room.name) to (book?.pinned ?: 0L)
            if (room.hosted) watched += room
        }
    }
    if (current()) inbox?.observe(api.accountId, watched)
    return if (current()) visible.sortedByDescending { it.second }.map { it.first } else emptyList()
}
