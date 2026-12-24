package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

/** Device-local keys match the iPhone notification vocabulary. Only expose kinds with a source. */
internal enum class AlertKind(val key: String, val label: String, val channel: String, val generic: String) {
    APPROVAL("approval", "Approval needed", "requests", "Open HQ to review an approval."),
    INPUT("input", "Input needed", "input", "A Bot needs your answer."),
    REPLY("turnDone", "Response ready", "messages", "You have a new reply."),
    FAILURE("turnError", "Turn failed", "failures", "A Bot couldn’t finish a reply."),
    BACKGROUND("backgroundDone", "Background task finished", "background", "A background command finished."),
    CREDIT("credits", "Credit alerts", "credits", "Credit access changed."),
    TASK("task", "Task reminders", "tasks", "A task is due. Open Tasks to review it.");

    val request get() = this == APPROVAL || this == INPUT
    val mutableByBot get() = this == REPLY || this == BACKGROUND
    val preference get() = "notify-$key"
    fun enabled(settings: JSONObject, profile: String, project: com.hqbot.android.projects.ProjectSummary? = null): Boolean =
        settings.optBoolean(preference, true) && (!mutableByBot || !settings.isMuted(profile)) &&
            (this == CREDIT || project?.allowsNotification(key) != false)

    fun copy(thread: ThreadRef, previews: Boolean): Pair<String, String> {
        fun clean(raw: String) = maskFields(raw.take(4096)).replace(Regex("""[\p{Cc}\p{Cf}\s]+"""), " ").trim().take(140)
        val title = if (previews && this != CREDIT) clean(thread.title).ifEmpty { "HQ Bot" } else "HQ Bot"
        // Request contents, command output, diagnostics and credit balances never leave the app.
        val body = if (previews && this == REPLY) clean(thread.preview).ifEmpty { generic } else generic
        return title to body
    }
}

private const val ALERT_LIFETIME = 7 * 86_400_000L
internal fun Question.proof() = digest(JSONArray(listOf(id, kind, generation, context, deadline, session)).toString())

internal data class AlertSignal(
    val kind: AlertKind,
    val event: String,
    val requestId: String = "",
    val proof: String = "",
    val deadline: Long = 0,
    val room: String = "",
) {
    companion object {
        fun request(q: Question) = AlertSignal(if (q.approval) AlertKind.APPROVAL else AlertKind.INPUT,
            q.proof(), q.id, q.proof(), q.deadline)
        fun turn(event: GatewayEvent, chat: ChatSnapshot, failed: Boolean = false): AlertSignal {
            val body = event.payload
            val reference = body.text("run_id", "admission_id", "row_id", "id", "input_id").ifBlank {
                if (event.sequence > 0) "seq=" + event.sequence
                else digest(body.toString()) + "/" + chat.revision
            }
            return AlertSignal(if (failed) AlertKind.FAILURE else AlertKind.REPLY,
                digest(JSONArray(listOf(chat.runtime, chat.replayEpoch, chat.generation, reference)).toString()))
        }
    }
}

internal data class AlertTarget(
    val accountKey: String, val profile: String, val sid: String, val time: Long, val token: String,
    val kind: AlertKind = AlertKind.REPLY, val requestId: String = "", val proof: String = "", val deadline: Long = 0,
    val room: String = "",
) {
    val chatKey get() = threadKey(profile, sid)
    val systemId get() = digest(JSONArray(listOf(profile, sid, kind.key, requestId)).toString()).take(7).toInt(16)
    fun matches(thread: ThreadRef) = room.isEmpty() && thread.profile == profile && thread.sid == sid
    fun question(chat: ChatSnapshot?, now: Long): Question? {
        if (!kind.request || !valid(now) || chat == null || !matches(chat.thread) || chat.runtime.isBlank()) return null
        return chat.questions.singleOrNull {
            !it.readOnly && matchesCurrent(it) && it.session == chat.runtime &&
                (it.deadline <= 0 || it.deadline > now) && (it.generation < 0 || chat.generation == it.generation) &&
                it.approval == (kind == AlertKind.APPROVAL)
        }
    }
    fun json() = obj("account" to accountKey, "profile" to profile, "sid" to sid, "created" to time,
        "token" to token, "kind" to kind.key, "request" to requestId, "proof" to proof, "expires" to deadline, "room" to room)
    fun valid(now: Long) = accountKey.isNotBlank() && profile.isNotBlank() &&
        (room.isEmpty() || (kind == AlertKind.REPLY && validRoomRoute(profile, room, sid))) &&
        (sid.isNotBlank() || kind == AlertKind.CREDIT) && (!kind.request || requestId.isNotBlank() && proof.isNotEmpty()) &&
        time > 0 && time <= now && now - time < ALERT_LIFETIME && (deadline <= 0 || now < deadline)
    companion object {
        fun list(body: JSONObject?, key: String, now: Long): List<AlertTarget> = body?.rows("items").orEmpty().mapNotNull {
            val raw = it.text("kind").ifBlank { AlertKind.REPLY.key }
            val kind = AlertKind.entries.find { event -> raw == event.key } ?: return@mapNotNull null
            AlertTarget(it.text("account"), it.text("profile"), it.text("sid"), it.optLong("created"), it.text("token"),
                kind, it.text("request"), it.text("proof"), it.optLong("expires"), it.text("room"))
        }.filter { it.accountKey == key && it.valid(now) && it.token.isNotEmpty() }
        fun encode(items: List<AlertTarget>, seen: List<String> = emptyList()) =
            obj("items" to JSONArray(items.takeLast(80).map { it.json() }), "seen" to JSONArray(seen.takeLast(384)))
    }
}

/** Calls run on the same serial dispatcher used for account removal and draft persistence.
 * One-time targets and short replay history are committed together, even after a tap or dismissal. */
internal fun LocalStore.claimAlert(owner: String, thread: ThreadRef, signal: AlertSignal, now: Long = timeNow(),
                                   evicted: (AlertTarget) -> Unit = {}): AlertTarget? {
    val item = AlertTarget(owner, thread.profile, thread.sid, now, id(), signal.kind, signal.requestId, signal.proof, signal.deadline, signal.room)
    if (!item.valid(now)) return null
    val key = "$owner/alerts"
    val previous = read(key)
    val seen = previous?.namesOf("seen").orEmpty()
    val marker = digest(JSONArray(listOf(thread.profile, thread.sid, signal.kind.key, signal.event)).toString())
    if (marker in seen) return null
    val retained = AlertTarget.list(previous, owner, now).filterNot {
        it.profile == thread.profile && it.sid == thread.sid && it.room == signal.room &&
            it.kind == signal.kind && it.requestId == signal.requestId
    }
    write(key, AlertTarget.encode(retained + item, seen + marker))
    retained.dropLast(79).forEach(evicted)
    return item
}

internal fun LocalStore.issueAlert(owner: String, thread: ThreadRef, now: Long = timeNow()) =
    checkNotNull(claimAlert(owner, thread, AlertSignal(AlertKind.REPLY, id()), now))

internal fun LocalStore.dismissAlerts(owner: String, now: Long = timeNow(), filter: (AlertTarget) -> Boolean): List<AlertTarget> {
    val key = "$owner/alerts"
    val record = read(key) ?: return emptyList()
    val (remove, keep) = AlertTarget.list(record, owner, now).partition(filter)
    if (remove.isNotEmpty() || keep.size != record.rows("items").size)
        write(key, AlertTarget.encode(keep, record.namesOf("seen")))
    return remove
}

internal fun LocalStore.takeAlert(owners: List<String>, token: String, now: Long = timeNow()): AlertTarget? {
    if (!token.matches(Regex("[0-9a-f-]{36}"))) return null
    for (owner in owners) {
        val hit = dismissAlerts(owner, now) { it.token == token }.singleOrNull() ?: continue
        return hit
    }
    return null
}
