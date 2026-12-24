package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArrayList

internal enum class GroupSeed { Empty, Hosted, FormerProfile, Legacy, Approvals }

/**
 * One instance per GatewayDeviceTest. Only handles the group-specific part of the authenticated
 * WebSocket. Keep separate seat, profile, room and event IDs so an accidental substitution fails.
 * The fixture speaks the wire format directly, without using the app's driver or its demo rooms.
 */
internal class LoopbackGroups(maple: JSONObject, val seed: GroupSeed) {
    private val installation = id()
    private val profiles = listOf("default", "ivy")
    private val owner = maple.copyObject().put("is_default", true)
    private val ivy = obj("name" to "ivy", "display_name" to "Ivy", "ui_meta_revisions" to obj())
    private val legacy = if (seed == GroupSeed.Legacy) LoopbackAppRoom(owner, ivy) else null
    private val methods = listOf("groups.capabilities", "groups.list", "groups.state", "groups.log",
        "groups.create", "groups.rename", "groups.members.update", "groups.send", "groups.stop",
        "groups.approve", "groups.continue", "groups.context", "groups.disband")
    private val readMethods = setOf("profiles.list", "groups.capabilities", "groups.list", "groups.state",
        "groups.log", "session.resume", "session.list", "config.get")
    private val history = CopyOnWriteArrayList<Pair<String, JSONObject>>()
    val errors = CopyOnWriteArrayList<String>()
    val stateRevisions = CopyOnWriteArrayList<Int>()
    val writes get() = history.map { it.first }.filterNot { it in readMethods }
    fun calls(method: String) = history.filter { it.first == method }.map { it.second }
    fun sent(text: String) = history.any { text in it.second.toString() }

    private val events = mutableListOf<JSONObject>()
    private val usedIds = mutableSetOf<String>()
    private val requests = mutableListOf<JSONObject>()
    private val started = System.currentTimeMillis() / 1000 - 60
    private var room: JSONObject? = null
    private var context = obj("purpose" to "", "notes" to "", "routing" to "everyone")
    private var active: JSONObject? = null
    private var paused = false
    private var automatic = true
    private val approvalModes = profiles.associateWith { "manual" }.toMutableMap()
    @Volatile var roomId = "print-" + id()
        private set

    init {
        if (seed != GroupSeed.Empty && seed != GroupSeed.Legacy) {
            // Ivy's old local profile is no longer in the registry. Only Maple and Ivy exist.
            val former = seed == GroupSeed.FormerProfile
            if (former) ivy.put("previous_names", JSONArray(listOf("ivy-old")))
            val seats = JSONArray()
                .put(seat("seat-maple", "default", "hermes", "Maple"))
                .put(seat("seat-ivy", if (former) "ivy-old" else "ivy", "ivy", "Ivy"))
            room = makeRoom("Print table", seats, 7)
            event("message.member", obj("text" to "The paper samples arrived.", "thread_id" to "paper"),
                actor = actor("seat-maple"))
            event("turn.settled", obj("member_id" to "seat-maple", "thread_id" to "paper"))
        }
        if (seed == GroupSeed.Approvals) {
            requests += approval("seat-maple", "cover", 3)
            requests += approval("seat-ivy", "index", 8)
        }
    }

    private fun seat(key: String, profile: String, handle: String, name: String) =
        obj("member_id" to key, "profile" to profile, "handle" to handle, "display_name" to name,
            "target" to obj("kind" to "local", "profile" to profile))

    private fun makeRoom(name: String, seats: JSONArray, revision: Int) =
        obj("room_id" to roomId, "name" to name, "members" to seats, "revision" to revision,
            "latest_seq" to 0, "authority_gateway_id" to installation, "authority_epoch" to 3,
            "created_at" to started, "updated_at" to started)

    private fun actor(member: String): JSONObject {
        val seat = checkNotNull(room).rows("members").single { it.text("member_id") == member }
        return obj("kind" to "member", "id" to member, "profile" to seat.text("profile"))
    }

    private fun approval(member: String, item: String, generation: Int) =
        obj("kind" to "approval", "task_id" to "check-$item", "member_id" to member,
            "execution_generation" to generation, "approval" to obj("prompt_id" to "permit-$item",
                "description" to "Read the sample $item?", "command" to "Read $item.txt",
                "choices" to JSONArray(listOf("once", "deny"))))

    private fun event(kind: String, payload: JSONObject, actor: JSONObject = obj("kind" to "gateway", "id" to "press"),
                      key: String = id()): JSONObject {
        val seq = events.size + 1
        val at = started + seq
        val row = obj("room_id" to roomId, "kind" to kind, "seq" to seq, "event_id" to key,
            "authority_epoch" to 3, "created_at" to at, "actor" to actor, "payload" to payload)
        events += row
        checkNotNull(room).put("latest_seq", seq).put("updated_at", at)
        return row
    }

    // Change only one precondition at a time, while the user is looking at the previous state.
    @Synchronized fun advanceRevision() {
        val current = checkNotNull(room)
        current.put("revision", current.getInt("revision") + 1)
    }

    @Synchronized fun addLateReply() {
        event("message.member", obj("text" to "One more proof is ready.", "thread_id" to "paper"),
            actor = actor("seat-ivy"))
    }

    @Synchronized fun settleElsewhere() {
        check(requests.single().text("task_id") == "check-cover")
        requests.clear()
        paused = true
        event("room.activity", obj("status" to "bounded", "discussion_event_id" to "paper-limit",
            "thread_id" to "paper"))
    }

    @Synchronized fun removeAutomaticRouting() { automatic = false }

    /** Null hands an ordinary chat RPC back to GatewayDeviceTest's existing listener. */
    @Synchronized fun reply(method: String, input: JSONObject): JSONObject? {
        val hiddenLookup = method == "session.list" && input.optBoolean("include_hidden")
        if (!method.startsWith("groups.") && !method.startsWith("bot_relay.") && !hiddenLookup &&
            method !in setOf("profiles.list", "profiles.configure", "session.resume", "session.create",
                "session.interrupt", "prompt.submit", "approval.respond", "clarify.respond") &&
            !(method in setOf("config.get", "config.set") && input.text("key") == "approvals.mode")) return null
        history += method to input
        if (method == "session.resume" && input.text("session_id") == "room" &&
            input.text("profile") in setOf("", "default")) return null
        return try {
            val result = when {
                method == "profiles.list" -> obj("install_id" to installation,
                    "profiles" to JSONArray().put(owner).put(ivy))
                method == "config.get" || method == "config.set" -> {
                    val profile = input.text("profile")
                    require(profile in profiles)
                    if (method == "config.set") {
                        require(input.text("value") in listOf("manual", "smart", "off"))
                        approvalModes[profile] = input.text("value")
                    }
                    obj("profile" to profile, "key" to "approvals.mode", "value" to approvalModes.getValue(profile))
                }
                legacy != null -> legacy.call(method, input)
                else -> hosted(method, input)
            }
            // Freeze each reply before a second profile's socket can change the room or registry.
            obj("result" to result.copyObject())
        } catch (failure: GroupRpcFailure) {
            obj("error" to obj("code" to failure.code, "message" to failure.message))
        } catch (failure: Exception) {
            val source = failure.stackTrace.firstOrNull { it.fileName?.startsWith("Loopback") == true }
            errors.add("$method at $source")
            obj("error" to obj("code" to 4000, "message" to "Invalid group fixture request"))
        }
    }

    private fun hosted(method: String, p: JSONObject): JSONObject {
        val profile = p.text("profile")
        require(profile in profiles && method in methods)
        if (method == "groups.capabilities") return obj("protocol_version" to 1, "driver" to true,
            "persistent_process" to true, "authority_gateway_id" to installation, "max_log_limit" to 90,
            "methods" to JSONArray(methods), "features" to JSONArray(), "seatable_profiles" to JSONArray(profiles),
            "room_link" to obj("enabled" to false))
        if (method == "groups.list") {
            require(p.getInt("limit") == 100 && p.optInt("offset") == 0)
            val rows = JSONArray()
            if (profile == "default") room?.let { rows.put(it) }
            return obj("rooms" to rows)
        }
        require(profile == "default")
        if (method == "groups.create") {
            require(room == null && seed == GroupSeed.Empty && p.text("room_id").isNotEmpty())
            roomId = p.getString("room_id")
            room = makeRoom(p.getString("name"), roster(p), 1)
            return obj("room" to room)
        }
        val current = checkNotNull(room)
        require(p.text("room_id") == roomId)
        if (method == "groups.state") {
            stateRevisions += current.getInt("revision")
            val modes = if (automatic) listOf("everyone", "auto", "lead") else listOf("everyone", "lead")
            return obj("room" to current, "context" to context, "driver_status" to obj(
                "running" to true, "working" to (active != null), "blocked" to requests.isNotEmpty(),
                "member_activity" to JSONArray(listOfNotNull(active)), "pending_actions" to JSONArray(requests),
                "counts" to obj(), "peer_routes" to JSONArray(), "routing_modes" to JSONArray(modes)))
        }
        if (method == "groups.log") {
            val since = p.getInt("since_seq")
            val limit = p.getInt("limit")
            require(since in 0..events.size && limit in 1..90)
            // Deliberately paginate below the advertised limit.
            val rows = events.drop(since).take(minOf(limit, 2))
            val cursor = since + rows.size
            return obj("events" to JSONArray(rows), "cursor" to cursor, "latest_seq" to events.size,
                "has_more" to (cursor < events.size), "authority" to obj("gateway_id" to installation, "epoch" to 3))
        }
        require(active == null || method == "groups.stop")
        require(requests.isEmpty() || method == "groups.approve")
        val key = when (method) {
            "groups.approve", "groups.continue" -> ""
            "groups.stop", "groups.disband" -> uniqueId(p, "cancel_id")
            else -> uniqueId(p, "event_id")
        }
        return when (method) {
            "groups.rename" -> {
                current.put("name", p.getString("name"))
                advanceRevision()
                event("room.renamed", obj("name" to current.getString("name")), key = key)
                obj("room" to current)
            }
            "groups.members.update" -> {
                require(p.getLong("expected_revision") == current.getLong("revision"))
                current.put("members", roster(p))
                advanceRevision()
                event("room.members_updated", obj("members" to current.getJSONArray("members")), key = key)
                obj("room" to current)
            }
            "groups.context" -> {
                val notes = p.getString("notes")
                require(notes.toByteArray(Charsets.UTF_8).size <= 4096)
                val lead = p.getString("lead_member_id")
                require(p.text("routing") == "lead" && current.rows("members").any { it.text("member_id") == lead })
                context = obj("purpose" to p.getString("purpose"), "notes" to notes, "routing" to "lead",
                    "lead_member_id" to lead)
                obj("context" to context, "event" to event("room.context_set", context, key = key))
            }
            "groups.send" -> send(key, p.getJSONObject("payload"))
            "groups.stop" -> {
                val turn = checkNotNull(active)
                active = null
                event("room.stop_requested", obj("cancel_id" to key))
                event("turn.cancelled", obj("member_id" to turn.getString("member_id"),
                    "thread_id" to turn.getString("thread_id")))
                obj("cancelled" to 1)
            }
            "groups.approve" -> {
                val match = requests.single { it.text("task_id") == p.text("task_id") }
                require(match.text("member_id") == p.text("member_id") &&
                    match.getLong("execution_generation") == p.getLong("execution_generation") &&
                    match.child("approval").text("prompt_id") == p.text("request_id") &&
                    p.text("choice") in match.child("approval").namesOf("choices"))
                requests.remove(match)
                obj("approved" to (p.text("choice") == "once"), "result" to obj("resolved" to 1))
            }
            "groups.continue" -> {
                require(paused && p.text("discussion_event_id") == "paper-limit")
                paused = false
                val continued = event("discussion.continued", obj("discussion_event_id" to "paper-limit"))
                addLateReply()
                obj("continued" to true, "event" to continued)
            }
            "groups.disband" -> {
                val tombstone = obj("room_id" to roomId, "disbanded_at" to started + events.size + 1,
                    "idempotent" to false, "event" to event("room.disbanded", obj("cancel_id" to key)))
                room = null
                obj("tombstone" to tombstone)
            }
            else -> error("Unexpected group action")
        }
    }

    private fun uniqueId(p: JSONObject, name: String): String =
        p.getString(name).also { require(it.isNotBlank() && usedIds.add(it)) }

    private fun roster(p: JSONObject): JSONArray {
        val members = p.getJSONArray("members")
        val rows = p.rows("members")
        require(members.length() == 2 && rows.map { it.text("profile") }.toSet() == profiles.toSet())
        for (field in listOf("member_id", "handle")) {
            val values = rows.map { it.getString(field) }
            require(values.all { it.isNotBlank() } && values.distinct().size == 2)
        }
        for (row in rows) {
            val target = row.getJSONObject("target")
            require(target.text("kind") == "local" && target.text("profile") == row.text("profile"))
        }
        return members
    }

    private fun send(clientId: String, payload: JSONObject): JSONObject {
        require(payload.length() == 2 && payload.text("thread_id") == clientId)
        val tag = payload.getString("text").substringBefore(' ')
        val member = checkNotNull(room).rows("members").single { "@" + it.text("handle") == tag }
        val seat = member.getString("member_id")
        val hash = MessageDigest.getInstance("SHA-256").digest(clientId.toByteArray(Charsets.UTF_8))
            .joinToString("") { (it.toInt() and 255).toString(16).padStart(2, '0') }
        val posted = event("message.user", payload, obj("kind" to "user", "id" to "reader"), "user:$hash")
        if (seat == "seat-ivy") {
            event("message.member", obj("thread_id" to clientId, "text" to "Ivy checked the blue proof."), actor(seat))
            event("turn.settled", obj("member_id" to seat, "thread_id" to clientId))
        } else {
            // Stay live until Stop. Never rely on a wall-clock delay to catch a running turn.
            active = obj("member_id" to seat, "thread_id" to clientId, "status" to "running",
                "round_index" to 0, "started_at" to started + events.size)
        }
        return obj("event" to posted, "client_event_id" to clientId, "accepted" to true, "driver_started" to true)
    }
}

internal class GroupRpcFailure(val code: Int, message: String) : Exception(message)
