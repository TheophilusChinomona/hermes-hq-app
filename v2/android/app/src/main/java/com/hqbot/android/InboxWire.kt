package com.hqbot.android

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONArray
import org.json.JSONObject

internal const val INBOX_PATH = "/api/plugins/hermes-hq-push/android"
internal const val INBOX_PREFERENCE = "gatewayAlerts"
internal fun inboxKey(owner: String) = "$owner/gateway-alerts"
internal fun validDevice(value: String) = value.matches(Regex("[0-9a-f]{32}"))

/** Provider data is a wake hint only. Reject destinations, text and notification payloads. */
internal fun inboxWakeDevice(data: Map<String, String>, notification: Boolean): String? {
    if (notification || data.size != 1) return null
    return data["hqInbox"]?.takeIf(::validDevice)
}

private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
private fun randomBytes(size: Int) = ByteArray(size).also { SecureRandom().nextBytes(it) }

/** One independent device identity per gateway. Only the encrypted account vault may retain this record. */
internal data class InboxKey(
    val device: String,
    private val proof: String,
    private val seal: String,
    val profiles: Set<String>,
    val cursor: Long = 0,
    val channelHash: String = "",
    val project: String = "",
    val verifiedAt: Long = 0,
    val enabled: Boolean = true,
    val watch: Boolean = false
) {
    private fun secret() = Base64.getDecoder().decode(seal).also { require(it.size == 32) }
    val kid get() = MessageDigest.getInstance("SHA-256").digest(secret()).take(8).toByteArray().hex()
    fun identity() = obj("device" to device, "proof" to proof)
    fun poll() = identity().put("after", cursor)
    fun registration(channel: String) = identity().put("profiles", JSONArray(profiles.toList()))
        .put("seal", seal).put("channel", channel)
    fun record() = registration("").put("cursor", cursor).put("channelHash", channelHash)
        .put("project", project).put("verifiedAt", verifiedAt).put("enabled", enabled).put("watch", watch)
    override fun toString() = "Android alert registration"

    fun open(box: JSONObject): JSONObject {
        require(box.optInt("v") == 1 && box.opt("kid") == kid)
        val data = box.getString("box")
        require(data.length <= 8192)
        val bytes = Base64.getDecoder().decode(data)
        require(bytes.size > 28)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(secret(), "AES"), GCMParameterSpec(128, bytes, 0, 12))
        cipher.updateAAD("dispatch-push seal v1".toByteArray())
        return JSONObject(cipher.doFinal(bytes, 12, bytes.size - 12).decodeToString(throwOnInvalidSequence = true))
    }

    companion object {
        fun create(profiles: Set<String>) = InboxKey(randomBytes(16).hex(), randomBytes(32).hex(),
            Base64.getEncoder().encodeToString(randomBytes(32)), profiles)
        fun restore(record: JSONObject?): InboxKey? {
            if (record == null) return null
            return runCatching {
                val key = InboxKey(record.getString("device"), record.getString("proof"), record.getString("seal"),
                    record.namesOf("profiles").toSet(), record.getLong("cursor"), record.text("channelHash"), record.text("project"),
                    record.optLong("verifiedAt"), record.opt("enabled") == true, record.opt("watch") == true)
                require(validDevice(key.device) && key.proof.matches(Regex("[0-9a-f]{64}")))
                require(key.cursor >= 0 && key.profiles.size in 1..256 && key.profiles.none(String::isBlank))
                key.secret()
                key
            }.getOrNull()
        }
    }
}

internal data class InboxEvent(
    val seq: Long, val thread: ThreadRef, val signal: AlertSignal, val created: Long, val settled: Boolean
)

/** A response cannot move the cursor past an invalid box, a different device, or a truncated list. */
internal fun InboxKey.events(response: JSONObject, now: Long): List<InboxEvent> {
    require(response.opt("registered") == true)
    val items = response.getJSONArray("events")
    require(items.length() <= 64)
    var last = cursor
    return (0 until items.length()).map { i ->
        val row = items.getJSONObject(i)
        val seq = row.getLong("seq")
        require(seq > last)
        last = seq
        val payload = open(row.getJSONObject("seal"))
        require(payload.opt("device") == device && payload.getString("profile") in profiles)
        val kind = when (payload.getString("kind")) {
            "turnDone" -> AlertKind.REPLY
            "input" -> AlertKind.INPUT
            "approval" -> AlertKind.APPROVAL
            else -> error("Unavailable alert")
        }
        fun label(field: String) = payload.getString(field).also { raw ->
            require(raw.length in 1..512 && raw.isNotBlank() && raw.trim() == raw && raw.none(Char::isISOControl))
        }
        val sent = payload.getLong("created")
        val deadline = payload.getLong("expires")
        require(sent > 0 && sent <= now + 300_000 && deadline in (sent + 1)..(sent + 3600_000))
        val id = if (kind.request) label("request") else ""
        val thread = ThreadRef(label("profile"), label("sid"), "Conversation")
        val event = label("event")
        require(payload.opt("settled") is Boolean)
        val signal = AlertSignal(kind, "inbox/$device/$event", id,
            if (kind.request) REMOTE_REVIEW else "", deadline)
        InboxEvent(seq, thread, signal, sent, payload.getBoolean("settled"))
    }
}

internal const val REMOTE_REVIEW = "review-in-chat"

/** This marker only opens a conversation. An exact, fresh question must still be checked by the host. */
internal fun AlertTarget.matchesCurrent(q: Question) = requestId == q.id && kind.request &&
    (kind == AlertKind.APPROVAL) == q.approval && (proof == REMOTE_REVIEW || proof == q.proof())

internal fun InboxEvent.matches(target: AlertTarget) = target.matches(thread) && target.kind == signal.kind &&
    target.requestId == signal.requestId

internal fun LocalStore.saveInboxRead(owner: String, thread: ThreadRef, now: Long = timeNow()) {
    if (thread.fresh || read(inboxKey(owner)) == null) return
    val path = "$owner/inbox-recent"
    val mark = digest(thread.key)
    val history = read(path)?.rows("recent").orEmpty().filter { it.text("id") != mark && it.optLong("at") > now - 3600_000 }
    write(path, obj("recent" to JSONArray(history.takeLast(127) + obj("id" to mark, "at" to now))))
}

internal class InboxBatch(
    private val store: LocalStore, private val cancel: (AlertTarget) -> Unit,
    private val notify: (ThreadRef, AlertTarget) -> Unit
) {
    /** Always called on storeDispatcher, after re-reading the account and its permission switches. */
    fun apply(owner: String, key: InboxKey, prefs: JSONObject, events: List<InboxEvent>, now: Long,
              visibleChat: String? = null): InboxKey {
        val current = InboxKey.restore(store.read(inboxKey(owner)))
        check(current == key && key.enabled && prefs.optBoolean("notifications"))
        val roster = store.read("$owner/roster")
        val profiles = roster?.rows("bots")?.mapNotNull(Bot::parse)?.map { it.key }?.toSet()
        val known = roster?.rows("threads").orEmpty().mapNotNull { ThreadRef.parse(it) }.associateBy { it.key }
        val recent = store.read("$owner/inbox-recent")?.rows("recent").orEmpty().associate { it.text("id") to it.optLong("at") }
        val muted = store.read("$owner/inbox-projects")?.namesOf("quiet").orEmpty().toSet()
        for (event in events) {
            val thread = known[event.thread.key] ?: event.thread
            val signal = event.signal
            if (event.settled) {
                store.dismissAlerts(owner, now) { event.matches(it) && (it.kind.request || it.time < event.created + 1000) }
                    .forEach(cancel)
                continue
            }
            if (thread.archived || thread.key == visibleChat || profiles != null && thread.profile !in profiles ||
                !signal.kind.enabled(prefs, thread.profile) || now >= signal.deadline) continue
            if (signal.kind == AlertKind.REPLY && (thread.key in muted ||
                    maxOf(recent[digest(thread.key)] ?: 0L, prefs.child("read").optLong(thread.key)) >= event.created)) continue
            val existing = AlertTarget.list(store.read("$owner/alerts"), owner, now)
            if (existing.any { event.matches(it) && (signal.kind.request || it.time >= event.created - 5000) }) continue
            val target = store.claimAlert(owner, thread, signal, now, cancel) ?: continue
            notify(thread, target)
        }
        val next = key.copy(cursor = events.lastOrNull()?.seq ?: key.cursor, verifiedAt = now)
        store.write(inboxKey(owner), next.record())
        return next
    }
}
