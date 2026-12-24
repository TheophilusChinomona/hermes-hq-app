package com.hqbot.android.groups

import java.security.MessageDigest
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

internal const val GROUP_META = "hermes-bots-groups"
internal const val BOT_META = "hermes-bots"
internal const val CHANGED = "This group changed. Refresh and review it again."
internal const val READ_ONLY = "This gateway is read-only. You can browse the group and keep a draft."
internal const val UNAVAILABLE = "This gateway doesn’t offer that group action."
internal const val INVALID = "Hermes returned incomplete group data. Refresh before continuing."
internal const val BUSY = "Finish pending replies and requests before changing this group."
internal const val UNCONFIRMED = "Hermes didn’t confirm the change. Refresh to check before trying again."
internal const val NO_REVISION = "This gateway can’t check group revisions. You can read the history here."
internal const val SCOPE_CHANGED = "The gateway or Bot changed. Reopen the group."
internal const val MAX_MESSAGE = 8000
internal const val MAX_NOTES = 4096
internal const val MAX_PURPOSE = 500
internal const val MAX_PICTURE = 24_000

internal fun String.roomPicture() = length <= MAX_PICTURE && matches(
    Regex("""data:image/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}"""))

internal class GroupProblem(val words: String) : Exception(words)
internal fun refuse(reason: String): Nothing = throw GroupProblem(reason)
internal fun requireGroup(ok: Boolean, reason: String = INVALID) {
    if (!ok) refuse(reason)
}
internal fun Throwable.groupWords(fallback: String = "Couldn’t reach Hermes. Check your connection and refresh."): String {
    if (this is CancellationException) throw this
    // Never copy a gateway error, a session transcript or an approval's command into a banner.
    return (this as? GroupProblem)?.words ?: fallback
}

internal fun uid(): String = UUID.randomUUID().toString()
internal fun sha(text: String): String {
    val bytes = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
    val digits = "0123456789abcdef"
    return buildString(64) {
        for (byte in bytes) {
            append(digits[(byte.toInt() ushr 4) and 15])
            append(digits[byte.toInt() and 15])
        }
    }
}

internal fun json(vararg pairs: Pair<String, Any?>) = JSONObject().apply {
    for ((key, value) in pairs) {
        if (value != null) put(key, if (value is Iterable<*>) array(value) else value)
    }
}
internal fun array(items: Iterable<*>) = JSONArray().apply {
    for (item in items) put(item ?: JSONObject.NULL)
}
internal fun JSONObject.cloneJson(): JSONObject = JSONObject(toString())
internal fun JSONObject.keysList() = keys().asSequence().toList()
internal fun JSONObject.str(key: String) = opt(key) as? String ?: ""
internal fun JSONObject.flag(key: String) = opt(key) as? Boolean == true
internal fun JSONObject.obj(key: String) = optJSONObject(key) ?: JSONObject()
internal fun JSONObject.items(key: String): List<Any?> {
    val a = optJSONArray(key) ?: return emptyList()
    return (0 until a.length()).map { a.opt(it) }
}
internal fun JSONObject.rows(key: String) = items(key).filterIsInstance<JSONObject>()
internal fun JSONObject.strings(key: String) = items(key).filterIsInstance<String>()
internal fun JSONObject.strictRows(key: String): List<JSONObject> {
    val a = optJSONArray(key) ?: refuse(INVALID)
    return (0 until a.length()).map { a.optJSONObject(it) ?: refuse(INVALID) }
}
internal fun JSONObject.count(key: String): Long? {
    val n = opt(key) as? Number ?: return null
    val value = n.toLong()
    return value.takeIf { it in 0..9_007_199_254_740_991L && it.toDouble() == n.toDouble() }
}
internal fun JSONObject.locked() = listOf("read_only", "readonly", "readOnly", "locked").any {
    !isNull(it) && opt(it) != false
} || listOf("can_write", "canWrite", "writable").any { !isNull(it) && opt(it) != true }

internal fun stableJson(value: Any?): String = when (value) {
    null, JSONObject.NULL -> "null"
    is JSONObject -> value.keysList().sorted().joinToString(",", "{", "}") {
        JSONObject.quote(it) + ":" + stableJson(value.opt(it))
    }
    is JSONArray -> (0 until value.length()).joinToString(",", "[", "]") { stableJson(value.opt(it)) }
    is String -> JSONObject.quote(value)
    is Number -> value.toString().toBigDecimalOrNull()?.stripTrailingZeros()?.toPlainString() ?: "invalid"
    else -> value.toString()
}
internal fun digest(vararg fields: Any?): String = sha(stableJson(array(fields.toList())))
internal fun stamp(v: Any?): Long? {
    if (v is String) {
        return v.toDoubleOrNull()?.let(::stamp) ?: runCatching { Instant.parse(v).toEpochMilli() }.getOrNull()
    }
    val numeric = (v as? Number)?.toDouble()?.takeIf { it.isFinite() && it >= 0 } ?: return null
    return (if (numeric < 100_000_000_000.0) numeric * 1000 else numeric).toLong()
}
internal fun String.validKey(max: Int = 256) =
    isNotBlank() && length <= max && this == trim() && none { it.isISOControl() }
internal fun String.profileId() = matches(Regex("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}"))
internal fun String.points() = codePointCount(0, length)
internal fun String.messageName() = trim().takeIf { it.validKey(128) && it.points() <= 64 }.orEmpty()
internal fun String.compact(limit: Int): String {
    if (length <= limit) return this
    val mark = "… [truncated]"
    return take((limit - mark.length).coerceAtLeast(0)).dropLastWhile { it.isHighSurrogate() } + mark
}

internal data class GroupBot(
    val profile: String, val display: String, val binding: String,
    val hidden: Boolean = false, val readOnly: Boolean = false, val aliases: List<String> = emptyList(),
)

internal data class Seat(
    val id: String, val profile: String, val handle: String, val title: String,
    val remote: Boolean = false, val connection: String = "", val sourceLabel: String = "",
    val binding: String = "", val available: Boolean = true, val aliases: List<String> = emptyList(),
    // Stable identity of an opaque peer target. Never turn a peer into a local profile by name.
    val targetKey: String = "",
) {
    val tag get() = "@$handle"
    val label get() = title.ifBlank { profile.ifBlank { id } }
    val caption get() = (if (label.equals(tag, true)) label else "$label · $tag") +
        if (remote) " · " + sourceLabel.ifBlank { "Another gateway" } else ""
    val canDrive get() = available && !remote && profile.profileId()
    val identity get() = digest(id, profile, handle, title, remote, connection, binding, available, targetKey)
    fun hostedJson(): JSONObject {
        requireGroup(canDrive && id.profileId() && handle.profileId(), CHANGED)
        return json("member_id" to id, "profile" to profile, "handle" to handle, "display_name" to label,
            "target" to json("kind" to "local", "profile" to profile))
    }
}

internal data class GroupRoom(
    val owner: String, val id: String, val name: String, val members: List<Seat>,
    val revision: Long?, val latest: Long = 0, val updated: Long = 0, val hosted: Boolean = true,
    val authority: String = "", val epoch: Long? = null, val ownerBinding: String = "",
    val readOnly: Boolean = false, val holdDetection: Boolean = true, val omitted: Int = 0,
    val picture: String? = null,
) {
    val mirrorKey get() = if (id.isEmpty()) "name:$name" else "id:$id"
    // Electron gives a renamed legacy room this same stable ID on its first rename.
    val localId get() = id.ifBlank { "legacy-" + sha(JSONObject.quote(name).replace("\\/", "/")).take(28) }
    val key get() = if (hosted) "gw:$owner/$id" else "app:$owner/$localId"
    val identity get() = digest(key, ownerBinding, authority, epoch, name, holdDetection,
        array(members.map { it.identity }))
    val revisionKey get() = digest(identity, revision, picture)
    val editableRoster get() = members.none { it.remote } &&
        members.distinctBy { it.profile.lowercase() }.size == members.size &&
        members.distinctBy { it.id.lowercase() }.size == members.size &&
        members.distinctBy { it.handle.lowercase() }.size == members.size
    fun member(id: String) = members.singleOrNull { it.id == id }
    fun titleFor(id: String) = member(id)?.caption ?: id.ifBlank { "Bot" }
    val source get() = if (hosted) "Hosted · @$owner" else "App-run"
}

internal data class GroupEntry(
    val id: String, val at: Long, val text: String, val thread: String,
    val member: String = "", val author: String = "You", val source: String = "",
    val truncated: Boolean = false, val seq: Long = 0, val files: List<String> = emptyList(),
    val original: String = "",
) {
    val user get() = member.isEmpty()
    val mine get() = user && source.isBlank()
    val threadKey get() = thread.ifEmpty { "legacy" }
    val key get() = id.ifEmpty { "legacy-" + digest(at, user, author, source, threadKey, text) }
    fun speaker(room: GroupRoom): String = when {
        source == "cron" -> "Scheduled"
        mine -> "You"
        source.isNotBlank() -> "$author · $source"
        else -> room.member(member)?.caption ?: author.ifBlank { member }
    }
}
internal data class GroupActivity(val at: Long, val text: String, val member: String = "", val thread: String = "")
internal data class GroupContext(
    val purpose: String = "", val notes: String = "", val routing: String = "everyone", val lead: String = "",
) {
    val normalizedPurpose get() = purpose.trim().replace(Regex("\\s+"), " ")
    val notesBytes get() = notes.toByteArray(Charsets.UTF_8).size
    fun normalized() = copy(purpose = normalizedPurpose, lead = if (routing == "lead") lead else "")
    fun issue(room: GroupRoom, modes: Set<String>): String? = when {
        normalizedPurpose.points() > MAX_PURPOSE -> "Use up to 500 characters for the purpose."
        notesBytes > MAX_NOTES -> "Use up to 4,096 UTF-8 bytes for shared notes."
        routing !in setOf("everyone", "auto", "lead") ||
            !(routing in modes || modes.isEmpty() && routing == "everyone") -> "Choose a supported routing mode."
        routing == "lead" && room.member(lead)?.available != true -> "Choose an available Lead Bot."
        else -> null
    }
}

internal data class Decision(
    val kind: String, val member: String, val task: String, val generation: Long,
    val request: String, val title: String, val description: String, val command: String,
    val choices: List<String>, val expires: Long?, val fingerprint: String,
    val questionId: String = "", val session: String = "", val proposedEdit: String = "",
) {
    fun permits(answer: String, now: Long = System.currentTimeMillis()): Boolean {
        if (expires != null && expires <= now) return false
        return when (kind) {
            "approval" -> request.validKey() && (choices.isEmpty() || answer in choices) &&
                (answer == "deny" || answer == "once" && proposedEdit.length <= 32_000 &&
                    (description.isNotBlank() || command.isNotBlank() || proposedEdit.isNotBlank()))
            "retry", "discard" -> answer == kind
            "clarify" -> request.validKey() && answer.isNotBlank() && answer.length <= MAX_MESSAGE &&
                (choices.isEmpty() || answer in choices)
            else -> false
        }
    }
    val method get() = if (kind == "approval") "groups.approve" else "groups.$kind"
}

internal data class GroupFeatures(
    val driver: Boolean = false, val methods: Set<String> = emptySet(), val seatable: Set<String>? = null,
    val readOnly: Boolean = false, val limit: Int = 180, val authority: String = "",
    val absent: Boolean = false, val known: Boolean = true,
) {
    fun allows(method: String) = known && !absent && !readOnly && method in methods
    fun canSeat(name: String) = seatable == null || name in seatable
    fun hosts(profiles: List<String>) = driver && allows("groups.create") && profiles.all(::canSeat)
}

internal data class GroupView(
    val room: GroupRoom, val features: GroupFeatures, val entries: List<GroupEntry> = emptyList(),
    val activity: List<GroupActivity> = emptyList(), val context: GroupContext = GroupContext(),
    val modes: Set<String> = emptySet(), val working: Boolean = false, val blocked: Boolean = false,
    val live: List<Pair<String, String>> = emptyList(), val requests: List<Decision> = emptyList(),
    val unknownRequests: Boolean = false, val paused: String = "", val error: String = "",
    val earlier: Boolean = false, val holds: Set<String> = emptySet(), val canCheck: Boolean = false,
    val historyComplete: Boolean = true, val liveIdentity: String = "",
) {
    val pending get() = unknownRequests || requests.isNotEmpty()
    val idle get() = !working && !blocked && !pending && !canCheck
    val writable get() = !room.readOnly && !features.readOnly && room.revision != null
    fun allows(method: String) = writable && (historyComplete || method == "groups.stop") &&
        (!room.hosted || features.allows(method))
    val maySend get() = allows("groups.send") && historyComplete && !pending && !blocked && !working && !canCheck &&
        room.members.isNotEmpty() && if (room.hosted) features.driver else room.members.any { it.canDrive }
}

internal data class GroupIndex(
    val rooms: List<GroupRoom>, val bots: List<GroupBot>, val primary: String,
    val features: GroupFeatures, val mirrorWritable: Boolean, val warning: String = "",
    val install: String = "",
)

internal data class Draft(val text: String = "", val reply: String = "", val thread: String = "", val memo: RoomMemo? = null) {
    val present get() = text.isNotEmpty() || reply.isNotEmpty() || memo != null
}
internal data class Delivery(
    val key: String, val identity: String, val id: String, val text: String, val thread: String,
    val reply: String = "", val revision: Long? = null,
) {
    val serverId get() = "user:" + sha(id.trim())
    fun found(entries: List<GroupEntry>): Boolean {
        val seen = entries.filter { it.id == id || it.id == serverId }
        requireGroup(seen.all { it.mine && (it.text == text || it.truncated && it.text == text.compact(1200)) &&
            (it.thread.isEmpty() || it.threadKey == thread) }, CHANGED)
        return seen.isNotEmpty()
    }
}
