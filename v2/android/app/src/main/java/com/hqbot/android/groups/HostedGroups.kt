package com.hqbot.android.groups

import org.json.JSONObject

/** Hosted groups always use the profile that listed the room. No method in this class
 * falls back to profiles.configure, session.create or a Bot's individual chat. */
internal class HostedGroups(private val gateway: GroupGateway) {
    private data class Window(
        val key: String, val identity: String, val start: Long, val cursor: Long,
        val events: List<JSONObject>, val epoch: Long?, val authority: String, val complete: Boolean, val readOnly: Boolean,
    )
    private var window: Window? = null

    suspend fun list(owner: String, bots: GroupProfiles, features: GroupFeatures): List<GroupRoom> {
        if (!gateway.policy.hosted) return emptyList()
        val rooms = linkedMapOf<String, GroupRoom>()
        var offset = 0L
        repeat(100) {
            val params = json("limit" to 100)
            if (offset > 0) params.put("offset", offset)
            val raw = try {
                gateway.call("groups.list", params, owner)
            } catch (_: MissingGroupMethod) {
                if (offset == 0L && (features.absent || !features.known)) return emptyList()
                throw MissingGroupMethod()
            }
            for (row in raw.strictRows("rooms")) {
                if (!row.isNull("disbanded_at")) continue
                val r = hostedRoom(row, owner, bots, features)
                requireGroup(!rooms.containsKey(r.key))
                rooms[r.key] = r.copy(readOnly = r.readOnly || raw.locked())
            }
            if (raw.isNull("next_offset")) return rooms.values.toList()
            val next = raw.count("next_offset") ?: refuse(INVALID)
            requireGroup(next > offset)
            offset = next
        }
        refuse("There are too many groups to load at once. Narrow the Bot list and refresh.")
    }

    private suspend fun state(room: GroupRoom, profiles: GroupProfiles, caps: GroupFeatures): GroupView {
        requireGroup(room.hosted && room.owner in gateway.profiles, SCOPE_CHANGED)
        val raw = gateway.call("groups.state", json("room_id" to room.id), room.owner)
        val updated = hostedRoom(raw.optJSONObject("room") ?: refuse(CHANGED), room.owner, profiles, caps)
        requireGroup(updated.key == room.key && room.ownerBinding == updated.ownerBinding, CHANGED)
        return hostedState(raw, updated.copy(readOnly = updated.readOnly || room.readOnly), caps)
    }

    suspend fun load(
        room: GroupRoom, earlier: Boolean = false, refresh: Boolean = false,
        profiles: GroupProfiles? = null, caps: GroupFeatures? = null,
    ): GroupView {
        val current = state(room, profiles ?: gateway.registry(), caps ?: gateway.capabilities(room.owner))
        return log(current, earlier, refresh)
    }

    private suspend fun log(view: GroupView, earlier: Boolean = false, refresh: Boolean = false): GroupView {
        val room = view.room
        val old = window?.takeIf { it.key == room.key && it.identity == room.identity &&
            (room.latest == 0L || it.cursor <= room.latest) }
        val amount = view.features.limit
        val start = when {
            old == null -> maxOf(0L, room.latest - amount)
            earlier -> maxOf(0L, old.start - amount)
            else -> old.start
        }
        val reuse = old != null && !refresh && !earlier
        val events = if (reuse) old!!.events.toMutableList() else mutableListOf()
        var cursor = if (reuse) old!!.cursor else start
        var epoch = room.epoch ?: if (reuse) old!!.epoch else null
        var authority = room.authority.ifEmpty { if (reuse) old!!.authority else "" }
        var latest = room.latest
        var complete = !reuse || old!!.complete
        var readOnly = reuse && old!!.readOnly
        // Gateways may cap a page below the requested limit. Never follow a non-advancing cursor.
        var pages = 0
        do {
            if (reuse && room.latest > 0 && cursor == room.latest) break
            val data = gateway.call("groups.log",
                json("room_id" to room.id, "since_seq" to cursor, "limit" to amount), room.owner)
            val page = readLogPage(data, room, cursor)
            if ((epoch != null && page.epoch != null && epoch != page.epoch) ||
                (authority.isNotEmpty() && page.authority.isNotEmpty() && authority != page.authority)) {
                window = null
                refuse(CHANGED)
            }
            if (epoch == null) epoch = page.epoch
            if (authority.isEmpty()) authority = page.authority
            complete = complete && page.complete
            readOnly = readOnly || page.readOnly
            events += page.events
            latest = page.latest
            cursor = page.cursor
            if (!page.more) break
            requireGroup(++pages <= 200, "The history is too long for one refresh. Reopen this group.")
        } while (true)
        requireGroup(cursor >= room.latest, CHANGED)
        val result = timeline(view.copy(room = room.copy(latest = maxOf(room.latest, latest),
            readOnly = room.readOnly || readOnly), historyComplete = complete), events, start > 0)
        window = Window(room.key, room.identity, start, cursor, events, epoch, authority, complete, readOnly)
        return result
    }

    private suspend fun checked(before: GroupView, method: String, idle: Boolean = false): GroupView {
        val room = before.room
        requireGroup(room.hosted && before.allows(method), UNAVAILABLE)
        val profiles = gateway.registry()
        val caps = gateway.capabilities(room.owner)
        requireGroup(caps.allows(method), if (caps.readOnly) READ_ONLY else UNAVAILABLE)
        val current = state(room, profiles, caps)
        verifySameRoom(room, current.room)
        requireGroup(!idle || before.idle && current.idle, BUSY)
        return current
    }

    private suspend fun post(room: GroupRoom, method: String, body: JSONObject) =
        gateway.call(method, body.put("room_id", room.id), room.owner)

    suspend fun create(id: String, name: String, seats: List<Seat>, primary: String, binding: String): GroupRoom {
        val profiles = gateway.registry()
        requireGroup(primary == profiles.owner && profiles.bot(primary)?.binding == binding && profiles.valid &&
            !profiles.readOnly && profiles.bot(primary)?.readOnly == false, CHANGED)
        val caps = gateway.capabilities(primary)
        val picked = seats.map { it.profile }
        requireGroup(caps.hosts(picked) && rosterFor(picked, profiles.bots) == seats &&
            id.profileId() && name == name.messageName() && name.isNotEmpty(), CHANGED)
        val raw = gateway.call("groups.create", json("name" to name, "room_id" to id,
            "members" to seats.map { it.hostedJson() }), primary)
        val made = hostedRoom(raw.optJSONObject("room") ?: refuse(UNCONFIRMED), primary, profiles, caps)
        requireGroup(made.id == id && made.name == name && sameSeats(made.members, seats), UNCONFIRMED)
        return made
    }

    private fun sameSeats(actual: List<Seat>, asked: List<Seat>) = actual.size == asked.size &&
        asked.all { seat -> actual.singleOrNull { it.id == seat.id }?.let {
            it.profile == seat.profile && it.handle == seat.handle && !it.remote
        } == true }

    suspend fun updateMembers(before: GroupView, requested: List<Seat>) {
        val state = checked(before, "groups.members.update", idle = true)
        val room = state.room
        val registry = gateway.registry()
        requireGroup(before.context == state.context && (state.context.routing != "lead" ||
            requested.any { it.id == state.context.lead }), "Choose another Lead Bot before removing this one.")
        requireGroup(!registry.readOnly && registry.bot(room.owner)?.binding == room.ownerBinding &&
            room.editableRoster && state.features.driver && requested.all { state.features.canSeat(it.profile) } &&
            rosterFor(requested.map { it.profile }, registry.bots, room.members) == requested, CHANGED)
        val raw = post(room, "groups.members.update", json("event_id" to uid(), "expected_revision" to room.revision,
            "members" to requested.map { it.hostedJson() }))
        val changed = hostedRoom(raw.optJSONObject("room") ?: refuse(UNCONFIRMED), room.owner, registry, state.features)
        val revision = changed.revision ?: refuse(UNCONFIRMED)
        fun matches(saved: GroupRoom) = saved.key == room.key && saved.ownerBinding == room.ownerBinding &&
            saved.authority == room.authority && saved.epoch == room.epoch && !saved.readOnly &&
            sameSeats(saved.members, requested)
        requireGroup(revision > (room.revision ?: refuse(UNCONFIRMED)) && matches(changed), UNCONFIRMED)
        // A response can echo the requested seats before the room has committed them.
        // Verify against a new snapshot. A failed read must never retry the update.
        val refreshed = state(room, gateway.registry(), gateway.capabilities(room.owner)).room
        requireGroup((refreshed.revision ?: refuse(UNCONFIRMED)) >= revision && matches(refreshed), UNCONFIRMED)
    }

    suspend fun rename(before: GroupView, name: String) {
        val state = checked(before, "groups.rename", idle = true)
        requireGroup(name.isNotEmpty() && name == name.messageName() && name != state.room.name, CHANGED)
        val raw = post(state.room, "groups.rename", json("name" to name, "event_id" to uid())).obj("room")
        requireGroup(raw.str("room_id") == state.room.id && raw.str("name") == name && raw.isNull("disbanded_at"), UNCONFIRMED)
    }

    suspend fun context(before: GroupView, value: GroupContext) {
        val state = checked(before, "groups.context", idle = true)
        val next = value.normalized()
        requireGroup(before.context == state.context && before.modes == state.modes && next != state.context, CHANGED)
        next.issue(state.room, state.modes)?.let { refuse(it) }
        val params = json("event_id" to uid(), "purpose" to next.purpose, "notes" to next.notes)
        if (state.modes.isNotEmpty()) params.put("routing", next.routing)
        if (next.routing == "lead") params.put("lead_member_id", next.lead)
        val raw = post(state.room, "groups.context", params)
        requireGroup(hostedContext(raw.optJSONObject("context") ?: refuse(UNCONFIRMED)) == next, UNCONFIRMED)
    }

    suspend fun disband(before: GroupView, typed: String) {
        val state = checked(before, "groups.disband", idle = true)
        verifySameRoom(before.room, state.room, checkLast = true)
        requireGroup(typed == state.room.name, CHANGED)
        val raw = post(state.room, "groups.disband", json("cancel_id" to uid()))
        requireGroup(raw.obj("tombstone").str("room_id") == state.room.id, UNCONFIRMED)
        window = null
    }

    suspend fun send(before: GroupView, delivery: Delivery, markPending: suspend () -> Unit) {
        val current = checked(before, "groups.send")
        requireGroup(before.context == current.context && before.modes == current.modes, CHANGED)
        val view = log(current, refresh = true)
        if (delivery.found(view.entries)) return
        verifyDelivery(view, delivery)
        markPending()
        // Saving a receipt can suspend for the Android keystore. Recheck authorization after that boundary.
        val confirmed = checked(before, "groups.send")
        requireGroup(confirmed.context == current.context && confirmed.modes == current.modes &&
            confirmed.maySend && !confirmed.pending, CHANGED)
        val raw = post(view.room, "groups.send", json("event_id" to delivery.id, "payload" to
            json("text" to delivery.text, "thread_id" to delivery.thread)))
        requireGroup(raw.opt("accepted") != false && (raw.isNull("client_event_id") ||
            raw.str("client_event_id") == delivery.id), UNCONFIRMED)
        val event = raw.optJSONObject("event")
        if (event != null) {
            requireGroup((event.isNull("room_id") || event.str("room_id") == view.room.id) &&
                event.str("event_id") in setOf(delivery.id, delivery.serverId) && event.str("kind") == "message.user" &&
                event.obj("payload").let { payload ->
                    payload.str("text").ifEmpty { payload.str("content") } == delivery.text &&
                        (payload.isNull("thread_id") || payload.str("thread_id") == delivery.thread)
                }, UNCONFIRMED)
        } else if (raw.opt("accepted") != true || raw.str("client_event_id") != delivery.id) {
            requireGroup(delivery.found(load(view.room, refresh = true).entries), UNCONFIRMED)
        }
    }

    suspend fun stop(before: GroupView) {
        val state = checked(before, "groups.stop")
        requireGroup((before.working || before.blocked || before.pending) && (state.working || state.blocked || state.pending) &&
            before.room.latest == state.room.latest && before.live == state.live &&
            before.liveIdentity == state.liveIdentity && before.requests == state.requests, CHANGED)
        val result = post(state.room, "groups.stop", json("cancel_id" to uid()))
        requireGroup(result.count("cancelled") != null, UNCONFIRMED)
    }

    suspend fun resume(before: GroupView) {
        val state = checked(before, "groups.continue", idle = true)
        val discussion = before.paused
        requireGroup(discussion.validKey() && (state.paused.isEmpty() || state.paused == discussion), CHANGED)
        val current = log(state, refresh = true)
        requireGroup(current.paused == discussion && current.room.latest == before.room.latest, CHANGED)
        val raw = post(state.room, "groups.continue", json("discussion_event_id" to discussion))
        requireGroup(raw.opt("continued") != false && (raw.flag("continued") ||
            raw.obj("event").str("kind") in setOf("discussion.continued", "room.continued")), UNCONFIRMED)
    }

    suspend fun decide(before: GroupView, decision: Decision, answer: String) {
        requireGroup(decision.kind in setOf("approval", "retry", "discard") &&
            before.requests.count { it == decision } == 1 && decision.permits(answer), CHANGED)
        val current = checked(before, decision.method)
        requireGroup(!before.unknownRequests && !current.unknownRequests &&
            current.requests.count { it == decision } == 1 && decision.permits(answer) &&
            (decision.kind != "approval" || current.room.member(decision.member) != null), CHANGED)
        val body = json("member_id" to decision.member, "task_id" to decision.task,
            "execution_generation" to decision.generation)
        if (decision.kind == "approval") body.put("request_id", decision.request).put("choice", answer)
        val raw = post(current.room, decision.method, body)
        val accepted = when (decision.kind) {
            "approval" -> (answer == "deny" || raw.opt("approved") != false) &&
                (raw.opt("approved") is Boolean || raw.optJSONObject("result") != null)
            "retry" -> raw.opt("retried") != false && (raw.flag("retried") || raw.obj("task").str("task_id") == decision.task)
            else -> raw.opt("discarded") != false && (raw.flag("discarded") || raw.obj("task").str("task_id") == decision.task)
        }
        requireGroup(accepted, UNCONFIRMED)
    }

    suspend fun approvalMode(before: GroupView, seat: Seat, expected: String? = null, next: String? = null): String {
        requireGroup(gateway.policy.profileApprovalModes && !seat.remote && seat.canDrive &&
            before.room.member(seat.id) == seat && before.writable, UNAVAILABLE)
        val profiles = gateway.registry()
        val now = state(before.room, profiles, gateway.capabilities(before.room.owner))
        verifySameRoom(before.room, now.room)
        requireGroup(now.room.member(seat.id) == seat && profiles.bot(seat.profile)?.readOnly == false, CHANGED)
        val modes = setOf("manual", "smart", "off")
        suspend fun read(): String {
            val value = gateway.call("config.get", json("key" to "approvals.mode"), seat.profile)
            val mode = value.str("value").trim().lowercase()
            requireGroup(!value.locked() && mode in modes &&
                (!value.has("profile") || value.str("profile") == seat.profile) &&
                (!value.has("key") || value.str("key") == "approvals.mode"), UNAVAILABLE)
            return mode
        }
        val old = read()
        if (next == null) return old
        requireGroup(old == expected && next in modes && old != next && now.idle, CHANGED)
        val saved = gateway.call("config.set", json("key" to "approvals.mode", "value" to next), seat.profile)
        requireGroup(!saved.locked() && (!saved.has("profile") || saved.str("profile") == seat.profile) &&
            (!saved.has("value") || saved.str("value").trim().lowercase() == next) &&
            (!saved.has("key") || saved.str("key") == "approvals.mode") && read() == next, UNCONFIRMED)
        return next
    }
}
