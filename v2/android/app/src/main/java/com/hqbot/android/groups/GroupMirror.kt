package com.hqbot.android.groups

import org.json.JSONArray
import org.json.JSONObject

internal data class AppRecord(val room: GroupRoom, val entries: List<GroupEntry>, val raw: JSONObject)

internal fun JSONObject.memberGroups(): List<String> =
    if (optJSONArray("groups") != null) strings("groups").distinct()
    else listOfNotNull(str("group").takeIf { it.isNotBlank() })

internal fun JSONObject.withGroups(groups: List<String>): JSONObject = cloneJson()
    .put("groups", array(groups)).put("group", groups.firstOrNull() ?: JSONObject.NULL)

internal fun mirrorEntry(row: JSONObject): GroupEntry? {
    val from = row.obj("from")
    val kind = from.str("kind")
    val user = kind == "user"
    val name = from.str("name").ifEmpty { if (user) "You" else "" }
    val at = row.opt("at") as? Number ?: return null
    val text = row.opt("text") as? String ?: return null
    val id = row.str("id")
    val thread = row.str("thread")
    if (kind !in setOf("user", "member") || !name.validKey(128) || !at.toDouble().isFinite() ||
        at.toDouble() < 0 || at.toDouble() > 9_007_199_254_740_991.0 ||
        !row.isNull("id") && (row.opt("id") !is String || id.length > 160) ||
        !row.isNull("thread") && (row.opt("thread") !is String || thread.length > 256)) return null
    return GroupEntry(id, at.toLong(), text, thread, if (user) "" else name, name,
        from.str("source"), row.flag("truncated"), original = row.toString())
}

internal fun GroupEntry.toMirror(compact: Boolean = false): JSONObject {
    val raw = if (original.isEmpty()) JSONObject() else JSONObject(original)
    val from = raw.obj("from")
    from.put("name", author).put("kind", if (user) "user" else "member")
    if (source.isNotEmpty()) from.put("source", source)
    from.remove("gateway")
    raw.put("from", from)
    if (!raw.has("at")) raw.put("at", at)
    if (id.isNotEmpty()) raw.put("id", id)
    if (thread.isNotEmpty()) raw.put("thread", thread)
    val body = if (compact) text.compact(1200) else text
    raw.put("text", body)
    if (truncated || body != text) raw.put("truncated", true)
    return raw
}

// Count like the gateway's json.dumps, including escaped UTF-16 units and spaces after separators.
internal fun mirrorSize(value: Any?): Int = when (value) {
    is JSONObject -> 2 + value.keysList().sumOf { mirrorSize(it) + 2 + mirrorSize(value.opt(it)) } +
        maxOf(0, value.length() - 1) * 2
    is JSONArray -> 2 + (0 until value.length()).sumOf { mirrorSize(value.opt(it)) } + maxOf(0, value.length() - 1) * 2
    is String -> 2 + value.fold(0) { total, c -> total + when (c) {
        '"', '\\', '\n', '\r', '\t', '\b', '\u000c' -> 2
        in ' '..'~' -> 1
        else -> 6
    } }
    else -> value.toString().length
}

/** Reads both sources of app-run groups. Unknown keys survive edits. A damaged or newer
 * envelope remains browseable, but cannot be rewritten as a partial v3 snapshot. */
internal class GroupMirror(val profiles: GroupProfiles) {
    private val stored = profiles.value(profiles.owner, GROUP_META)
    private val envelope = stored as? JSONObject ?: JSONObject()
    private val rawRooms = JSONObject()
    private val deleted = linkedMapOf<String, Long>()
    private val mutableRecords = linkedMapOf<String, AppRecord>()
    val records: Map<String, AppRecord> get() = mutableRecords
    var safe = true
        private set
    val writable get() = profiles.writable && safe
    val reason get() = when {
        profiles.readOnly -> READ_ONLY
        !safe -> "This group format can’t be safely changed here. Its readable history is still available."
        !profiles.writable -> NO_REVISION
        else -> ""
    }

    init {
        if (stored != null && stored !== JSONObject.NULL && stored !is JSONObject ||
            !envelope.isNull("rooms") && envelope.optJSONObject("rooms") == null ||
            envelope.locked()) safe = false
        val version = if (envelope.isNull("version")) 1L else envelope.count("version") ?: 0L
        if (version !in 1L..3L) safe = false
        when (val tombs = envelope.opt("deleted")) {
            null, JSONObject.NULL -> Unit
            is JSONArray -> for (i in 0 until tombs.length()) {
                val name = tombs.opt(i) as? String
                if (name == null) safe = false else deleted["name:$name"] = 0
            }
            is JSONObject -> for (key in tombs.keysList()) {
                val rev = if (version == 1L) 0L else tombs.count(key)
                if (rev == null) safe = false
                deleted[if (version < 3) "name:$key" else key] = rev ?: 0
            }
            else -> safe = false
        }
        val byName = mutableMapOf<String, String>()
        val suppressed = mutableSetOf<String>()
        val rows = envelope.obj("rooms")
        for (key in rows.keysList()) {
            val raw = rows.optJSONObject(key)
            if (raw == null) { safe = false; continue }
            val name = (if (version < 3) key else raw.str("name")).messageName()
            val roomId = raw.str("roomId")
            if (name.isEmpty() || !raw.isNull("log") && raw.optJSONArray("log") == null ||
                !raw.isNull("members") && raw.optJSONArray("members") == null) {
                safe = false
                continue
            }
            if (!raw.isNull("roomId") && !roomId.validKey(128) ||
                !raw.isNull("holdDetection") && raw.opt("holdDetection") !is Boolean ||
                (version == 3L || !raw.isNull("revision")) && raw.count("revision") == null ||
                !raw.isNull("omitted") && raw.count("omitted") == null) safe = false
            val seats = raw.rows("members").mapNotNull { readSeat(it) }
            val entries = raw.rows("log").mapNotNull(::mirrorEntry)
            if (seats.size != raw.items("members").size || seats.size > 6 ||
                seats.distinctBy { it.id }.size != seats.size || entries.size != raw.items("log").size ||
                entries.filter { it.id.isNotEmpty() }.groupBy { it.id }.values.any { it.size > 1 }) safe = false
            val log = emptyList<GroupEntry>().mergedWith(entries).retained()
            val image = raw.str("image").takeIf { it.roomPicture() }
            val room = base(name, roomId, seats).copy(revision = raw.count("revision") ?: 0,
                latest = log.size.toLong(), updated = log.lastOrNull()?.at ?: 0, readOnly = raw.locked(),
                holdDetection = raw.opt("holdDetection") != false,
                omitted = (raw.count("omitted") ?: 0L).coerceAtMost(Int.MAX_VALUE.toLong()).toInt(), picture = image)
            if (rawRooms.has(room.mirrorKey) || version == 3L && key != room.mirrorKey) safe = false
            val normalized = raw.cloneJson().put("name", name)
            if (version < 3 && normalized.isNull("revision")) normalized.put("revision", 0)
            rawRooms.put(room.mirrorKey, normalized)
            val gone = deleted[room.mirrorKey]
            if (gone != null && (roomId.isNotEmpty() || gone >= (room.revision ?: 0))) {
                suppressed += name
                continue
            }
            if (byName.put(name, room.key) != null || mutableRecords.containsKey(room.key)) safe = false
            mutableRecords[room.key] = AppRecord(room, log, raw)
        }
        for ((profile, row) in profiles.rows) {
            val meta = row.obj("ui_meta")
            val bot = meta.obj(BOT_META)
            if (!meta.isNull(BOT_META) && meta.optJSONObject(BOT_META) == null ||
                !bot.isNull("groups") && (bot.optJSONArray("groups") == null ||
                    bot.items("groups").any { it !is String || it.isBlank() }) ||
                !bot.isNull("group") && bot.opt("group") !is String) safe = false
            for (name in bot.memberGroups()) {
                if (name != name.messageName() || name.isEmpty() || name in suppressed) continue
                val before = byName[name]?.let { mutableRecords[it] }
                if (before == null && deleted.containsKey("name:$name")) continue
                val record = before ?: AppRecord(base(name, "", emptyList()), emptyList(), JSONObject())
                val room = record.room
                if (room.members.any { !it.remote && it.profile == profile }) continue
                val seat = readSeat(json("name" to profile)) ?: continue
                val members = room.members + seat
                if (members.size > 6) safe = false
                byName[name] = room.key
                mutableRecords[room.key] = record.copy(room = room.copy(members = members))
            }
        }
        mutableRecords.replaceAll { _, record ->
            val r = record.room
            record.copy(room = r.copy(readOnly = r.readOnly || !writable || r.members.any { it.remote }))
        }
    }

    private fun base(name: String, id: String, seats: List<Seat>) =
        GroupRoom(profiles.owner, id, name, seats, 0, hosted = false,
            ownerBinding = profiles.bot(profiles.owner)?.binding.orEmpty())

    private fun readSeat(row: JSONObject): Seat? {
        val profile = row.str("name").trim()
        if (!profile.validKey(128)) return null
        val connection = row.str("connectionId")
        val remote = row.flag("sourceScoped") || connection.isNotEmpty()
        if (!row.isNull("sourceScoped") && row.opt("sourceScoped") !is Boolean ||
            !row.isNull("connectionId") && row.opt("connectionId") !is String) safe = false
        val bot = if (remote) null else profiles.bot(profile)
        val id = if (remote) "${connection.ifBlank { "remote" }}::$profile" else profile
        val savedHandle = row.str("handle").trim()
        val handle = when {
            profile == "default" && !remote -> "hermes"
            savedHandle.isEmpty() || savedHandle == "default" -> profile
            else -> savedHandle
        }
        val title = row.str("title").ifBlank { bot?.display.orEmpty() }
        return Seat(id, profile, handle, title, remote, connection, row.str("connectionLabel"),
            bot?.binding.orEmpty(), bot != null && !bot.readOnly, bot?.aliases.orEmpty())
    }

    fun build(before: AppRecord?, next: AppRecord?, now: Long): JSONObject {
        requireGroup(writable, reason)
        requireGroup(before != null || next != null)
        requireGroup(before?.room?.readOnly != true && next?.room?.readOnly != true, READ_ONLY)
        requireGroup(before?.room?.hosted != true && next?.room?.hosted != true, CHANGED)
        val rooms = rawRooms.cloneJson()
        val tombs = deleted.toMutableMap()
        val revision = maxOf(profiles.revision(profiles.owner, GROUP_META) ?: refuse(NO_REVISION),
            before?.room?.revision ?: 0L) + 1
        requireGroup(revision <= 9_007_199_254_740_991L, NO_REVISION)
        if (before != null && before.room.mirrorKey != next?.room?.mirrorKey) {
            rooms.remove(before.room.mirrorKey)
            tombs[before.room.mirrorKey] = revision
        }
        if (next != null) {
            val room = next.room
            requireGroup(room.id.isEmpty() || room.mirrorKey !in tombs, CHANGED)
            tombs.remove(room.mirrorKey)
            val raw = next.raw.cloneJson()
            val oldSeats = raw.rows("members")
            val members = room.members.map { seat ->
                val r = oldSeats.singleOrNull { readSeat(it)?.id == seat.id }?.cloneJson() ?: JSONObject()
                r.put("name", seat.profile).put("handle", seat.handle)
                if (seat.title.isNotEmpty() && !r.has("title")) r.put("title", seat.title)
                if (seat.remote) r.put("sourceScoped", true)
                r
            }
            raw.put("members", array(members)).put("name", room.name).put("revision", revision)
                .put("holdDetection", room.holdDetection)
            if (room.id.isNotEmpty()) raw.put("roomId", room.id)
            if (before?.room?.picture != room.picture) {
                if (room.picture == null) raw.remove("image")
                else {
                    requireGroup(room.picture.roomPicture(), "Choose a smaller group photo.")
                    raw.put("image", room.picture)
                }
            }
            rooms.put(room.mirrorKey, raw)
        }
        val gone = JSONObject()
        for ((key, rev) in tombs) gone.put(key, rev)
        val result = envelope.cloneJson().put("version", 3).put("updatedAt", now)
            .put("deleted", gone).put("rooms", rooms)
        if (next != null) {
            val raw = rooms.getJSONObject(next.room.mirrorKey)
            val log = next.entries.takeLast(16).map { it.toMirror(compact = true) }.toMutableList()
            do {
                val omitted = next.room.omitted.toLong() + (next.entries.size - log.size)
                raw.put("log", array(log)).put("omitted", omitted)
                if (log.size <= 1 || mirrorSize(result) <= 48_000) break
                log.removeAt(0)
            } while (true)
        }
        // Do not compact or discard somebody else's room to make this edit fit.
        requireGroup(mirrorSize(result) <= 48_000, "The shared history is full. Other groups were left unchanged.")
        return result
    }
}
