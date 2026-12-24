package com.hqbot.android

import android.content.Context
import androidx.compose.runtime.*
import com.hqbot.android.groups.GroupFiles
import com.hqbot.android.groups.GroupFeatures
import com.hqbot.android.groups.GroupHub
import com.hqbot.android.groups.GroupRoom
import com.hqbot.android.groups.GroupView
import com.hqbot.android.groups.groupReplyMuted
import com.hqbot.android.groups.displayText
import com.hqbot.android.groups.profileId
import com.hqbot.android.groups.readLogPage
import com.hqbot.android.groups.timeline
import com.hqbot.android.groups.validKey
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

internal val LocalHostedInbox = staticCompositionLocalOf<HostedInbox?> { null }

internal fun roomNoticeId(key: String) = "hq-room-" + digest(key)

internal fun validRoomRoute(profile: String, key: String, sid: String): Boolean {
    val prefix = "gw:$profile/"
    return profile.profileId() && key.startsWith(prefix) && key.removePrefix(prefix).validKey() &&
        sid == roomNoticeId(key)
}

/** A broadcast is an invalidation, never a message. Keep only the last verified sequence for
 * rooms this account has seen. Read the journal using the socket that received the change.
 * While a room is visible the GroupHub owns its history, and only needs a refresh signal. */
internal class HostedInbox(
    private val model: HqModel,
    private val context: Context,
    private val scope: () -> CoroutineScope,
) {
    private val known = linkedMapOf<String, GroupRoom>()
    private val broadcasts = linkedSetOf<String>()
    private val pending = linkedMapOf<String, MobileGateway>()
    private var reader: Job? = null
    val settled get() = pending.isEmpty() && reader?.isActive != true
    private var shown by mutableStateOf("")
    private var subscription: GroupHub? = null
    private var revision by mutableLongStateOf(0L)

    fun reset() {
        reader?.cancel()
        reader = null
        subscription = null
        shown = ""
        pending.clear()
        broadcasts.clear()
        known.clear()
    }

    fun observe(account: String, rooms: List<GroupRoom>) {
        if (account != model.account?.key || model.engine != Engine.HERMES) return
        for (room in rooms.take(200)) {
            if (!room.hosted || !room.owner.profileId() || !room.id.validKey() || room.latest < 0) continue
            val previous = known[room.key]
            if (previous != null && previous.ownerBinding == room.ownerBinding &&
                previous.authority == room.authority && previous.epoch == room.epoch && previous.latest > room.latest) continue
            if (previous != null && previous == room.copy(picture = null)) continue
            // Neither the profile photo nor a message body belongs in the observer.
            known[room.key] = room.copy(picture = null)
        }
        while (known.size > 200) known.remove(known.keys.first())
    }

    @Composable
    fun Attach(account: String, hub: GroupHub) {
        val index = hub.directory
        val room = hub.room
        val visible = room?.key.orEmpty().takeIf { hub.foreground }.orEmpty()
        DisposableEffect(hub, account) {
            subscription = hub
            onDispose {
                if (subscription === hub) {
                    subscription = null
                    shown = ""
                }
            }
        }
        LaunchedEffect(hub, visible) {
            if (subscription !== hub || account != model.account?.key) return@LaunchedEffect
            shown = visible
            if (visible.isNotBlank()) model.alerts.clear { it.room == visible }
        }
        LaunchedEffect(hub, index, room) {
            if (index != null) observe(account, index.rooms.filterNot { hub.bookFor(it).hidden })
            if (room != null) observe(account, listOf(room))
        }
        // Wait for the current edit, load or review to complete. A refresh must never dismiss it.
        LaunchedEffect(hub, revision) {
            if (revision == 0L || index == null) return@LaunchedEffect
            delay(160)
            snapshotFlow { !hub.reading && !hub.busy && !hub.stale && hub.panel == null && hub.foreground }
                .first { it }
            if (subscription === hub && account == model.account?.key) hub.refresh(silent = true)
        }
    }

    fun mayNotify(profile: String, key: String): Boolean =
        model.engine == Engine.HERMES && model.online && !model.switching && !model.credentialsForm &&
            known[key]?.owner == profile && key != shown && model.bots.any { it.key == profile && !it.hidden } &&
            model.pages.any { it.id == "groups" }

    fun changed(source: MobileGateway, body: JSONObject) {
        if (!model.currentGateway(source) || model.switching || model.credentialsForm) return
        val raw = body.optJSONArray("room_ids")
        if (body.has("room_ids") && raw == null || raw != null && raw.length() > 200) return
        val ids = raw?.let {
            List(it.length()) { i -> (it.opt(i) as? String)?.takeIf { value -> value.validKey() } ?: return }.toSet()
        }.orEmpty()
        val broadcast = body.text("broadcast_id")
        if (broadcast.isNotEmpty()) {
            if (!broadcast.validKey() || !broadcasts.add(broadcast)) return
            if (broadcasts.size > 128) broadcasts.remove(broadcasts.first())
        }
        var refresh = ids.isEmpty()
        for (room in known.values) {
            if (ids.isNotEmpty() && room.id !in ids || room.owner !in source.profiles) continue
            refresh = true
            if (room.key == shown || ids.isEmpty()) continue
            pending[room.key] = source
        }
        if (refresh && subscription != null) revision++
        if (pending.isEmpty() || reader?.isActive == true) return
        reader = scope().launch {
            delay(100)
            while (pending.isNotEmpty()) {
                val key = pending.keys.first()
                val origin = pending.remove(key) ?: continue
                val room = known[key] ?: continue
                try {
                    withTimeoutOrNull(8_000) { read(origin, room) }
                } catch (cancel: CancellationException) { throw cancel }
                catch (_: Exception) { /* The ordinary room refresh owns history recovery. */ }
            }
        }
    }

    private suspend fun read(source: MobileGateway, room: GroupRoom) {
        fun current() = model.currentGateway(source) && room.owner in source.profiles &&
            known[room.key] === room && mayNotify(room.owner, room.key)
        if (!current()) return
        var cursor = room.latest
        val events = mutableListOf<JSONObject>()
        repeat(4) {
            val reply = source.rpc("groups.log", obj("room_id" to room.id, "profile" to room.owner,
                "since_seq" to cursor, "limit" to 48))
            if (!current() || reply.text("profile", "profile_id").let { it.isNotBlank() && it != room.owner } ||
                reply.text("room_id").let { it.isNotBlank() && it != room.id }) return
            val page = readLogPage(reply, room, cursor)
            if (!page.complete || page.events.size > 48 ||
                room.epoch != null && room.epoch != page.epoch ||
                room.authority.isNotBlank() && room.authority != page.authority) return
            cursor = page.cursor
            events += page.events
            if (page.more) return@repeat
            val view = timeline(GroupView(room, GroupFeatures(readOnly = true)), events, true)
            val last = view.entries.lastOrNull { item ->
                !item.user && item.source.isBlank() && room.members.any { seat -> seat.id == item.member }
            }
            if (!current()) return
            val next = room.copy(latest = cursor)
            known[room.key] = next
            if (last == null || groupReplyMuted(context, source, room.owner, room.id)) return
            val storage = GroupFiles(context, source.accountId)
            val local = storage.read(com.hqbot.android.groups.digest(room.ownerBinding, room.key))
            if (local?.hidden == true || (local?.lastRead ?: -1L) >= last.seq) return
            if (known[room.key] !== next || !model.currentGateway(source) || !mayNotify(room.owner, room.key)) return
            val thread = ThreadRef(room.owner, roomNoticeId(room.key), room.name,
                last.speaker(room) + " · " + last.displayText.take(160))
            model.alerts.post(thread, AlertSignal(AlertKind.REPLY, digest(room.key + "/" + last.id), room = room.key))
            return
        }
    }
}
