package com.hqbot.android.groups

import org.json.JSONObject

internal fun hostedRoom(raw: JSONObject, owner: String, profiles: GroupProfiles, features: GroupFeatures): GroupRoom {
    val id = raw.str("room_id")
    requireGroup(id.validKey() && raw.isNull("disbanded_at") &&
        (raw.isNull("profile") || raw.str("profile") == owner), "This group is no longer available here.")
    val members = raw.strictRows("members").map { row ->
        val profile = row.str("profile")
        val member = row.str("member_id").ifEmpty { profile }
        val target = row.optJSONObject("target")
        val remote = target?.str("kind") == "peer"
        val local = row.isNull("target") || target != null && target.str("kind") == "local" &&
            (target.isNull("profile") || target.str("profile") == profile)
        val bot = if (local) profiles.bot(profile) else null
        val tag = row.str("handle").ifBlank { if (profile == "default") "hermes" else profile.ifBlank { member } }
        val label = row.str("display_name").ifBlank { bot?.display ?: profile.ifBlank { member } }
        val source = target?.str("connection_id").orEmpty().ifBlank {
            target?.str("installation_id").orEmpty().ifBlank { target?.str("peer_id").orEmpty() }
        }
        requireGroup(member.validKey() && tag.validKey(128))
        Seat(member, profile, tag, label, !local, source,
            if (remote) "Another gateway" else if (!local) "Unknown target" else "",
            bot?.binding.orEmpty(), (remote || local && bot != null) &&
                (remote || features.canSeat(profile)) && !row.flag("unavailable") && bot?.readOnly != true && !row.locked(),
            bot?.aliases.orEmpty(), sha(stableJson(target)))
    }
    val name = raw.str("name").trim()
    val authority = raw.str("authority_gateway_id").ifBlank { features.authority }
    val authorityMismatch = authority.isNotEmpty() && features.authority.isNotEmpty() && authority != features.authority
    val locked = features.readOnly || profiles.readOnly || profiles.bot(owner)?.readOnly != false || raw.locked() ||
        !profiles.valid || name.isEmpty() || authorityMismatch || raw.rows("members").any { it.locked() } ||
        members.any { !it.remote && profiles.bot(it.profile)?.readOnly == true } ||
        members.distinctBy { it.id }.size != members.size || members.any { it.sourceLabel == "Unknown target" } ||
        (!raw.isNull("authority_epoch") && raw.count("authority_epoch") == null) ||
        (!raw.isNull("latest_seq") && raw.count("latest_seq") == null)
    return GroupRoom(owner, id, name.ifBlank { "Group chat" }, members, raw.count("revision"),
        raw.count("latest_seq") ?: 0, stamp(raw.opt("updated_at")) ?: 0,
        authority = authority, epoch = raw.count("authority_epoch"), ownerBinding = profiles.bot(owner)?.binding.orEmpty(),
        readOnly = locked)
}

internal fun hostedDecision(raw: JSONObject): Decision? {
    val kind = raw.str("kind")
    val member = raw.str("member_id")
    val task = raw.str("task_id")
    val generation = raw.count("execution_generation") ?: return null
    if (kind !in setOf("approval", "retry", "discard") || !member.validKey() ||
        !task.validKey(512) || generation < 1) return null
    if (!raw.isNull("approval") && raw.optJSONObject("approval") == null) return null
    val content = raw.obj("approval")
    val edit = if (!content.isNull("edit")) content else raw
    if (!edit.isNull("edit") && edit.optJSONObject("edit") == null) return null
    val request = raw.str("request_id").ifBlank { content.str("request_id").ifBlank { content.str("prompt_id") } }
    val list = if (!content.isNull("choices")) content else raw
    val choices = list.strings("choices")
    if (!list.isNull("choices") && (choices.isEmpty() || choices.any { it.isBlank() } ||
            choices.size != list.items("choices").size)) return null
    val end = listOf(content, raw).firstNotNullOfOrNull { item ->
        listOf("expires_at", "deadline_at").firstNotNullOfOrNull { k ->
            if (item.isNull(k)) null else stamp(item.opt(k)) ?: 0L
        }
    }
    fun text(key: String) = if (content.isNull(key)) raw.str(key) else content.str(key)
    return Decision(kind, member, task, generation, request, text("title"), text("description"),
        text("command"), choices, end, sha(stableJson(raw)),
        proposedEdit = edit.optJSONObject("edit")?.toString(2).orEmpty())
}

internal fun hostedContext(raw: JSONObject): GroupContext {
    requireGroup(listOf("purpose", "notes", "routing", "lead_member_id").all { raw.isNull(it) || raw.opt(it) is String })
    return GroupContext(raw.str("purpose"), raw.str("notes"), raw.str("routing").ifBlank { "everyone" },
        raw.str("lead_member_id")).normalized()
}

internal fun hostedState(raw: JSONObject, room: GroupRoom, features: GroupFeatures): GroupView {
    val driver = raw.obj("driver_status")
    val pending = driver.rows("pending_actions")
    val requests = pending.mapNotNull(::hostedDecision)
    val activeRows = driver.rows("member_activity")
    val live = activeRows.map { row ->
        val status = when (row.str("status")) {
            "queued" -> "Queued"
            "stopping" -> "Stopping"
            "waiting" -> "Waiting"
            else -> "Replying"
        }
        row.str("member_id") to status
    }
    val liveKey = digest(array(activeRows.map { row ->
        array(listOf("member_id", "thread_id", "task_id", "round_index", "execution_generation", "started_at")
            .map { field -> row.opt(field) })
    }))
    val working = driver.flag("working") || live.isNotEmpty()
    val malformed = (!driver.isNull("pending_actions") && driver.optJSONArray("pending_actions") == null) ||
        driver.items("pending_actions").size != requests.size ||
        requests.distinctBy { it.fingerprint }.size != requests.size
    val blocked = driver.flag("blocked")
    val pause = driver.obj("paused_discussion").str("discussion_event_id")
        .ifBlank { driver.str("bounded_discussion_event_id") }.takeIf { it.validKey() }.orEmpty()
    val locked = room.readOnly || raw.locked() || driver.locked() ||
        !raw.isNull("driver_status") && raw.optJSONObject("driver_status") == null ||
        !raw.isNull("context") && raw.optJSONObject("context") == null ||
        !driver.isNull("member_activity") && (driver.optJSONArray("member_activity") == null ||
            activeRows.size != driver.items("member_activity").size || activeRows.any { !it.str("member_id").validKey() }) ||
        !driver.isNull("routing_modes") && (driver.optJSONArray("routing_modes") == null ||
            driver.strings("routing_modes").size != driver.items("routing_modes").size) ||
        listOf("working", "blocked").any { !driver.isNull(it) && driver.opt(it) !is Boolean }
    val modes = driver.strings("routing_modes").toSet()
    return GroupView(room.copy(readOnly = locked), features, context = hostedContext(raw.obj("context")),
        modes = modes, working = working, blocked = blocked, live = live, liveIdentity = liveKey, requests = requests,
        unknownRequests = malformed,
        paused = if (!working && !blocked && requests.isEmpty() && !malformed) pause else "",
        error = if (driver.str("last_error").isNotEmpty()) "A member couldn’t start. Check Activity and requests." else "")
}

internal data class LogPage(
    val events: List<JSONObject>, val cursor: Long, val latest: Long, val more: Boolean,
    val epoch: Long?, val authority: String, val complete: Boolean, val readOnly: Boolean,
)

internal fun readLogPage(raw: JSONObject, room: GroupRoom, since: Long): LogPage {
    val events = raw.strictRows("events")
    val authority = raw.obj("authority")
    val epoch = authority.count("epoch")
    val gateway = authority.str("gateway_id")
    requireGroup((raw.isNull("authority") || raw.optJSONObject("authority") != null) &&
        (authority.isNull("epoch") || epoch != null) && (authority.isNull("gateway_id") || gateway.validKey()) &&
        (raw.isNull("has_more") || raw.opt("has_more") is Boolean) &&
        (raw.isNull("latest_seq") || raw.count("latest_seq") != null) &&
        (raw.isNull("cursor") || raw.count("cursor") != null))
    requireGroup((room.epoch == null || epoch == null || room.epoch == epoch) &&
        (gateway.isEmpty() || room.authority.isEmpty() || gateway == room.authority), CHANGED)
    var last = since
    var contiguous = true
    for (event in events) {
        val seq = event.count("seq") ?: refuse(INVALID)
        requireGroup((event.isNull("room_id") || event.str("room_id") == room.id) &&
            seq > last && event.str("event_id").validKey(512) && event.str("kind").isNotBlank() &&
            event.optJSONObject("payload") != null, CHANGED)
        requireGroup(event.str("kind") != "room.disbanded", "This group has been disbanded.")
        if (seq != last + 1L) contiguous = false
        last = seq
    }
    val cursor = raw.count("cursor") ?: last
    val latest = raw.count("latest_seq") ?: maxOf(room.latest, cursor)
    val more = raw.flag("has_more") || cursor < latest
    requireGroup(cursor >= last && cursor <= latest && (!more || cursor > since))
    return LogPage(events, cursor, latest, more, epoch, gateway, contiguous && cursor == last, raw.locked())
}

internal fun timeline(state: GroupView, events: List<JSONObject>, earlier: Boolean): GroupView {
    val entries = mutableListOf<GroupEntry>()
    val activity = mutableListOf<GroupActivity>()
    var pause = state.paused
    var prior = -1L
    val seen = mutableSetOf<String>()
    for (event in events) {
        val payload = event.obj("payload")
        val actor = event.obj("actor")
        val id = event.str("event_id")
        val seq = event.count("seq") ?: refuse(INVALID)
        requireGroup(seq > prior && seen.add(id), CHANGED)
        prior = seq
        val kind = event.str("kind")
        val at = stamp(event.opt("created_at")) ?: 0
        val thread = payload.str("thread_id")
        val key = payload.str("member_id").ifBlank { actor.str("id") }
        fun note(label: String, who: String = "") { activity += GroupActivity(at, label, who, thread) }
        when (kind) {
            "message.user", "message.member", "message" -> {
                val user = kind == "message.user" || kind == "message" && actor.str("kind") == "user"
                if (user) pause = ""
                val scheduled = user && actor.str("id").startsWith("cron")
                val memberId = actor.str("id").ifBlank { key }
                val profile = actor.str("profile")
                val connection = actor.str("connection_id")
                val seat = state.room.member(memberId)?.takeIf {
                    (profile.isBlank() || it.profile == profile) &&
                        (connection.isBlank() || it.remote && connection == it.connection)
                } ?: state.room.members.singleOrNull {
                    connection.isBlank() && !it.remote && it.profile == profile && (memberId.isBlank() || memberId == profile)
                }
                val historical = actor.str("display_name").ifBlank { profile.ifBlank { memberId.ifBlank { "Bot" } } }
                val author = when {
                    scheduled -> "Scheduled"
                    user -> "You"
                    else -> seat?.label ?: historical
                }
                val sender = if (user) "" else seat?.id ?: "former:$memberId"
                val body = payload.str("text").ifBlank { payload.str("content") }
                val files = payload.rows("attachments").map { it.str("name").substringAfterLast('/').ifBlank { "Attachment" } }
                if (body.isNotBlank() || files.isNotEmpty()) {
                    entries += GroupEntry(id, at, body, thread, sender, author, if (scheduled) "cron" else "",
                        seq = seq, files = files)
                }
            }
            "turn.settled" -> note(if (payload.flag("passed")) "Passed" else "Replied", key)
            "turn.failed" -> note("Couldn’t reply", key)
            "member.unavailable" -> note("Unavailable", key)
            "turn.cancelled" -> note("Stopped", key)
            "room.stop_requested" -> { pause = ""; note("Stop requested") }
            "discussion.continued", "room.continued" -> { pause = ""; note("Discussion continued") }
            "room.renamed" -> note("Group renamed")
            "room.members_updated" -> note("Members updated")
            "room.context_set", "room.context", "room.context_updated" -> note("Shared context updated")
            "room.disbanded" -> refuse("This group has been disbanded.")
            "room.activity" -> when (payload.str("status")) {
                "bounded" -> {
                    pause = payload.str("discussion_event_id").takeIf { it.validKey() }.orEmpty()
                    note("Round limit reached")
                }
                "settled" -> { pause = ""; note("Discussion finished") }
            }
        }
    }
    return state.copy(entries = entries, activity = activity, earlier = earlier,
        paused = if (state.idle && (state.paused.isEmpty() || state.paused == pause)) pause else "")
}
