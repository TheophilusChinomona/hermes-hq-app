package com.hqbot.android

import org.json.JSONObject

// This account-local document contains only choices made before a connection was available.
// A PATCH that may have reached the gateway never enters this queue.
internal const val OFFLINE_FLAGS = "offlineChatFlags"
internal enum class FlagPlan { WAIT, MATCHED, SUPERSEDED, APPLY }

internal data class OfflineFlag(
    val flag: SessionFlag, val profile: String, val sid: String, val value: Boolean,
    val activity: Long, val watermark: Long?, val token: String
) {
    val chatKey get() = threadKey(profile, sid)
    val key get() = flag.field + "/" + chatKey

    fun json() = obj("profile" to profile, "sid" to sid, "value" to value, "field" to flag.field,
        "activity" to activity, "watermark" to watermark, "token" to token)

    fun plan(row: ThreadRef?): FlagPlan {
        if (row == null || row.profile != profile || row.sid != sid) return FlagPlan.WAIT
        if (row.hidden || row.archived || row.protected || row.fresh) return FlagPlan.SUPERSEDED
        val actual = if (flag == SessionFlag.PIN) row.pinned else row.unread
        if (actual == value) return FlagPlan.MATCHED
        if (activity <= 0 || row.updated <= 0) return FlagPlan.WAIT
        if (row.updated != activity) return FlagPlan.SUPERSEDED
        if (flag == SessionFlag.UNREAD && watermark != null && row.readThrough != null &&
            row.readThrough != watermark) return FlagPlan.SUPERSEDED
        return FlagPlan.APPLY
    }

    companion object {
        fun make(thread: ThreadRef, flag: SessionFlag, value: Boolean): OfflineFlag? {
            if (thread.hidden || thread.protected || thread.archived || thread.fresh || thread.updated <= 0) return null
            return OfflineFlag(flag, thread.profile, thread.sid, value, thread.updated, thread.readThrough, id())
        }
        fun read(document: JSONObject): List<OfflineFlag> = document.keys().asSequence().toList().mapNotNull { key ->
            val row = document.child(key)
            val flag = SessionFlag.entries.singleOrNull { it.field == row.text("field") } ?: return@mapNotNull null
            val value = row.opt("value") as? Boolean ?: return@mapNotNull null
            OfflineFlag(flag, row.text("profile"), row.text("sid"), value, row.optLong("activity"),
                (row.opt("watermark") as? Number)?.toLong(), row.text("token")).takeIf {
                it.key == key && it.profile.isNotBlank() && it.sid.isNotBlank() && it.activity > 0L && it.token.isNotBlank()
            }
        }
    }
}

internal fun ThreadRef.readStamp() = updated.takeIf { it > 0L } ?: timeNow()
internal fun ThreadRef.flagged(flag: SessionFlag, value: Boolean) =
    if (flag == SessionFlag.PIN) copy(pinned = value) else copy(unread = value)

internal fun JSONObject.withoutFlag(thread: ThreadRef, flag: SessionFlag): JSONObject {
    val pending = child(OFFLINE_FLAGS)
    val key = flag.field + "/" + thread.key
    if (!pending.has(key)) return this
    return copyObject().put(OFFLINE_FLAGS, pending.copyObject().apply { remove(key) })
}

/** A fresh, revision-fenced read must confirm the same conversation before sending an offline choice. */
internal suspend fun HqApi.deliverOfflineFlag(
    pending: OfflineFlag, thread: ThreadRef, current: () -> Boolean, consume: suspend () -> Boolean
): FlagPlan {
    if (demo || readOnly || !current() || pending.profile !in profiles) return FlagPlan.WAIT
    val planned = pending.plan(thread)
    if (planned != FlagPlan.APPLY) return planned
    val revision = readRevision(pending.sid, pending.profile) ?: return FlagPlan.WAIT
    if (!current()) return FlagPlan.WAIT
    val raw = request("/api/sessions/" + encode(pending.sid), profile = pending.profile)
    if (raw.text("profile_name", "profile") != pending.profile) return FlagPlan.WAIT
    val verified = ThreadRef.parse(raw, pending.profile) ?: return FlagPlan.WAIT
    if (raw.opt(pending.flag.field) !is Boolean) return FlagPlan.WAIT
    val fresh = pending.plan(verified)
    if (fresh != FlagPlan.APPLY || !current()) return if (current()) fresh else FlagPlan.WAIT
    if (!consume() || !current() || readOnly) return FlagPlan.WAIT
    sendSessionFlag(thread, pending.flag, pending.value, revision)
    return FlagPlan.APPLY
}
