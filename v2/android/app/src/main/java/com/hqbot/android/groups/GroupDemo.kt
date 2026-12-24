package com.hqbot.android.groups

import org.json.JSONObject

/** Fictional gateway and journal. This object deliberately has no HqApi, Context or network client. */
internal class GroupDemo(private val clock: () -> Long = System::currentTimeMillis) : GroupRpc {
    val storage = MemoryGroups()
    val audio = SampleAudio()
    private val names = linkedMapOf("default" to "Otto", "ivy" to "Ivy", "research" to "Research",
        "jasper" to "Jasper", "atlas" to "Atlas", "scout" to "Scout", "ink" to "Ink",
        "herald" to "Herald", "wren" to "Wren", "juno" to "Juno")
    val profiles get() = names.keys.toList()
    private fun bot(name: String) = names[name] ?: refuse(CHANGED)
    private val bots = names.mapValues { (id, title) ->
        json("name" to id, "display_name" to title, "path" to "/fictional/$id", "is_default" to (id == "default"),
            "ui_meta" to json(BOT_META to json("title" to title, "groups" to emptyList<String>())),
            "ui_meta_revisions" to json(BOT_META to 1, GROUP_META to 0))
    }

    private data class Room(
        val raw: JSONObject, val events: MutableList<JSONObject> = mutableListOf(),
        var context: GroupContext = GroupContext(), var actions: List<JSONObject> = emptyList(),
        var pending: List<Seat> = emptyList(), var thread: String = "", var due: Long = 0,
    )
    private val rooms = linkedMapOf<String, Room>()
    private val modes = mutableMapOf<String, String>()
    private val methods = listOf("groups.capabilities", "groups.list", "groups.state", "groups.log",
        "groups.send", "groups.create", "groups.context", "groups.members.update", "groups.rename",
        "groups.continue", "groups.stop", "groups.approve", "groups.retry", "groups.discard", "groups.disband")
    private val memberSessions = mutableMapOf<String, JSONObject>()
    private val clientIds = mutableMapOf<String, String>()

    private fun seats(vararg ids: String) = ids.map {
        Seat(it, it, if (it == "default") "hermes" else it, bot(it))
    }
    private fun make(id: String, name: String, roster: List<JSONObject>): Room {
        val raw = json("room_id" to id, "name" to name, "revision" to 1, "latest_seq" to 0,
            "authority_gateway_id" to "fiction", "authority_epoch" to 1, "members" to roster,
            "updated_at" to clock() / 1000.0)
        return Room(raw).also { rooms[id] = it }
    }
    private fun Room.event(
        kind: String, payload: JSONObject, actor: String = "gateway", id: String = uid(), time: Long = clock(),
    ): JSONObject {
        val role = when (kind) { "message.user" -> "user"; "message.member" -> "member"; else -> "gateway" }
        val seq = events.size + 1
        val value = json("room_id" to raw.str("room_id"), "kind" to kind, "seq" to seq, "event_id" to id,
            "actor" to json("id" to actor, "kind" to role), "payload" to payload, "created_at" to time / 1000.0)
        raw.put("latest_seq", seq).put("updated_at", time / 1000.0)
        events += value
        return value
    }

    init {
        val now = clock()
        val launch = make("launch", "Launch Room", seats("default", "ivy", "research").map { it.hostedJson() })
        launch.context = GroupContext("Plan the studio opening", "Keep the first tour under an hour.")
        launch.event("message.user", json("text" to "Who can take the release notes?", "thread_id" to "doors"),
            "user", time = now - 520_000)
        launch.event("message.member", json("text" to "I’ll draft the welcome and the tour schedule.",
            "thread_id" to "doors"), "ivy", time = now - 510_000)
        launch.event("message.member", json("text" to "I checked the floor plan. The west entrance has step-free access.",
            "thread_id" to "doors"), "research", time = now - 470_000)
        launch.event("turn.settled", json("member_id" to "research"), time = now - 460_000)
        val club = make("book", "Book club", seats("jasper", "atlas").map { it.hostedJson() })
        club.event("message.user", json("text" to "@jasper Can you review chapter two?", "thread_id" to "chapter"),
            "user", time = now - 350_000)
        club.actions = listOf(json("kind" to "approval", "member_id" to "jasper", "task_id" to "review-chapter",
            "execution_generation" to 3, "request_id" to "sample-one", "run_id" to "reading",
            "approval" to json("description" to "Read the sample chapter in the fictional studio?",
                "command" to "Read chapter-two.md", "choices" to listOf("once", "deny"))))
        val exhibit = make("gallery", "Gallery walk", seats("ivy", "atlas").map { it.hostedJson() })
        exhibit.event("message.member", json("text" to "I’ve marked three stops on the tour.", "thread_id" to "route"),
            "atlas", time = now - 640_000)
        exhibit.event("room.activity", json("status" to "bounded", "discussion_event_id" to "walk"),
            time = now - 630_000)
        val readOnly = make("archive", "Opening archive", seats("jasper", "research").map { it.hostedJson() })
        readOnly.raw.put("read_only", true)
        readOnly.event("message.user", json("text" to "The gallery opens on Saturday.", "thread_id" to "memo"),
            "cron:opening", time = now - 86_400_000)
        val app = json("name" to "Studio notes", "roomId" to "studio", "revision" to 4,
            "holdDetection" to true, "members" to listOf(json("name" to "ivy", "handle" to "ivy"),
                json("name" to "ink", "handle" to "ink")),
            "log" to listOf(GroupEntry("paper", now - 180_000, "The blue ink proof is ready for review.",
                "proof", "ink", "ink").toMirror()))
        bots.getValue("default").obj("ui_meta").put(GROUP_META,
            json("version" to 3, "rooms" to json("id:studio" to app), "deleted" to json()))
        bots.getValue("default").obj("ui_meta_revisions").put(GROUP_META, 4)
        for (id in listOf("ivy", "ink")) {
            val meta = bots.getValue(id).obj("ui_meta")
            meta.put(BOT_META, meta.obj(BOT_META).withGroups(listOf("Studio notes")))
        }
    }

    private fun Room.finish() {
        if (pending.isEmpty() || clock() < due) return
        for (seat in pending) {
            val words = when (seat.profile) {
                "ivy" -> "I can check the wording against our opening schedule."
                "jasper" -> "I’ll mark the lines that need a second look."
                "research" -> "I’ll compare this with the notes from the studio tour."
                "atlas" -> "I’ll add this to our route for the gallery walk."
                else -> "I’ve added this to my list for the studio opening."
            }
            event("message.member", json("text" to words, "thread_id" to thread), seat.id)
            event("turn.settled", json("member_id" to seat.id, "thread_id" to thread))
        }
        pending = emptyList()
        event("room.activity", json("status" to "settled"))
    }

    override suspend fun call(method: String, params: JSONObject): JSONObject = synchronized(this) {
        rpc(method, params.cloneJson()).cloneJson()
    }

    private fun rpc(method: String, p: JSONObject): JSONObject {
        val owner = p.str("profile")
        val id = p.str("room_id")
        when (method) {
            "profiles.list" -> return json("profiles" to bots.values, "install_id" to "studio")
            "profiles.configure" -> {
                val row = bots.getValue(p.str("name"))
                val key = p.obj("ui_meta").keysList().single()
                val revision = row.obj("ui_meta_revisions").count(key) ?: 0
                if (p.obj("ui_meta_expected_revisions").count(key) != revision) {
                    return json("applied" to json("ui_meta_conflicts" to json(key to true)))
                }
                row.obj("ui_meta").put(key, p.obj("ui_meta").get(key))
                row.obj("ui_meta_revisions").put(key, revision + 1)
                return json("ok" to true, "applied" to json("ui_meta" to true,
                    "ui_meta_revisions" to json(key to revision + 1)))
            }
            "groups.capabilities" -> return json("driver" to true, "methods" to methods,
                "authority_gateway_id" to "fiction", "seatable_profiles" to profiles.filterNot { it == "ink" })
            "groups.list" -> return json("rooms" to if (owner == "default") rooms.values.map { it.raw } else emptyList<JSONObject>())
            "groups.create" -> {
                requireGroup(owner == "default" && id.validKey(), CHANGED)
                return json("room" to (rooms[id] ?: make(id, p.str("name"), p.strictRows("members"))).raw)
            }
            "config.get" -> return json("value" to (modes[owner] ?: "manual"))
            "config.set" -> { modes[owner] = p.str("value"); return json("value" to p.str("value")) }
            "session.create", "session.resume", "session.interrupt", "prompt.submit" -> return member(method, p)
        }
        val room = rooms[id] ?: refuse(CHANGED)
        requireGroup(owner == "default", CHANGED)
        if (method !in setOf("groups.state", "groups.log")) requireGroup(!room.raw.locked(), READ_ONLY)
        fun context() = json("purpose" to room.context.purpose, "notes" to room.context.notes,
            "routing" to room.context.routing, "lead_member_id" to room.context.lead)
        return when (method) {
            "groups.state" -> {
                room.finish()
                json("room" to room.raw, "context" to context(), "driver_status" to json(
                    "working" to room.pending.isNotEmpty(), "blocked" to room.actions.isNotEmpty(),
                    "member_activity" to room.pending.map { json("member_id" to it.id, "status" to "running") },
                    "pending_actions" to room.actions, "routing_modes" to listOf("everyone", "auto", "lead")))
            }
            "groups.log" -> {
                val offset = p.getInt("since_seq")
                val log = room.events.drop(offset).take(p.getInt("limit"))
                json("events" to log, "cursor" to offset + log.size, "latest_seq" to room.events.size,
                    "has_more" to (offset + log.size < room.events.size),
                    "authority" to json("gateway_id" to "fiction", "epoch" to 1))
            }
            "groups.rename", "groups.members.update" -> {
                if (method == "groups.rename") room.raw.put("name", p.str("name"))
                else {
                    requireGroup(room.raw.count("revision") == p.count("expected_revision"), CHANGED)
                    room.raw.put("members", p.getJSONArray("members"))
                }
                room.raw.put("revision", room.raw.getInt("revision") + 1)
                room.event(if (method == "groups.rename") "room.renamed" else "room.members_updated", json())
                json("room" to room.raw)
            }
            "groups.context" -> {
                room.context = hostedContext(p)
                room.event("room.context_set", context())
                json("context" to context())
            }
            "groups.send" -> {
                val clientId = p.str("event_id")
                val eventId = "user:" + sha(clientId)
                val payload = p.obj("payload")
                val event = room.events.firstOrNull { it.str("event_id") == eventId } ?: run {
                    val roster = room.raw.rows("members").map {
                        Seat(it.str("member_id"), it.str("profile"), it.str("handle"), it.str("display_name"))
                    }
                    room.thread = payload.str("thread_id")
                    val targets = addressed(payload.str("text"), roster)
                    room.pending = when (room.context.routing) {
                        "lead" -> targets.filter { it.id == room.context.lead }.ifEmpty { targets.take(1) }
                        "auto" -> targets.take(1)
                        else -> targets
                    }
                    room.due = clock() + 4000
                    room.event("message.user", payload, "user", eventId)
                }
                json("accepted" to true, "event" to event, "client_event_id" to clientId)
            }
            "groups.stop" -> {
                val count = room.pending.size
                room.pending = emptyList()
                room.actions = emptyList()
                room.event("room.stop_requested", json())
                json("cancelled" to count)
            }
            "groups.approve", "groups.retry", "groups.discard" -> {
                val action = room.actions.singleOrNull { it.str("task_id") == p.str("task_id") } ?: refuse(CHANGED)
                room.actions = room.actions - action
                val text = if (p.str("choice") == "once") "Thanks. I’ll read the sample chapter." else "I’ve left the chapter alone."
                room.event("message.member", json("text" to text, "thread_id" to "chapter"), p.str("member_id"))
                json("approved" to (p.str("choice") == "once"), "retried" to true, "discarded" to true)
            }
            "groups.continue" -> {
                val event = room.event("discussion.continued", json("discussion_event_id" to p.str("discussion_event_id")))
                room.event("message.member", json("text" to "The next stop is the print room.", "thread_id" to "route"), "ivy")
                json("continued" to true, "event" to event)
            }
            "groups.disband" -> {
                rooms.remove(id)
                json("tombstone" to json("room_id" to id))
            }
            else -> throw MissingGroupMethod()
        }
    }

    private fun member(method: String, p: JSONObject): JSONObject {
        val profile = p.str("profile")
        val target = p.str("session_id")
        if (method == "session.create") {
            requireGroup(p.flag("hidden") && p.flag("room_plumbing"))
            val saved = clientIds.getOrPut(p.str("idempotency_key")) { uid() }
            return memberSessions.getOrPut(saved) {
                json("session_id" to "run-$saved", "stored_session_id" to saved, "running" to false,
                    "messages" to emptyList<JSONObject>(), "info" to json("title" to p.str("title"), "profile_name" to profile))
            }
        }
        val row = memberSessions.values.singleOrNull {
            it.obj("info").str("profile_name") == profile &&
                target in setOf(it.obj("info").str("title"), it.str("stored_session_id"), it.str("session_id"))
        } ?: throw MissingGroupSession()
        if (method == "session.resume") return row
        requireGroup(target == row.str("session_id"))
        if (method == "session.interrupt") return json("status" to "not_interrupted")
        val messages = row.getJSONArray("messages")
        val reply = if (messages.length() > 0) "(pass)" else if (profile == "ink")
            "I’ll compare both proofs in daylight." else "I’ll check the paper sample and send my notes."
        messages.put(json("role" to "user", "content" to p.str("text")))
        messages.put(json("role" to "assistant", "content" to reply))
        return json("status" to "streaming")
    }
}
