package com.hqbot.android

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import org.json.JSONObject

internal enum class SessionFlag(val field: String) { PIN("pinned"), UNREAD("unread") }

internal fun ThreadRef.withReadState(markers: JSONObject): ThreadRef {
    val stamp = markers.opt(key) as? Number ?: return this
    return when {
        stamp.toLong() == -1L -> copy(unread = true)
        stamp.toLong() >= updated -> copy(unread = false)
        else -> this
    }
}

internal suspend fun HqApi.flagSession(thread: ThreadRef, flag: SessionFlag, value: Boolean,
    current: () -> Boolean = { true }) {
    val owner = thread.profile
    if (readOnly || thread.fresh || thread.hidden || thread.protected || thread.archived || owner !in profiles || !current())
        throw statusError(409)
    val revision = readRevision(thread.sid, owner)
    if (!current()) throw statusError(409)
    sendSessionFlag(thread, flag, value, revision)
}

internal suspend fun HqApi.sendSessionFlag(thread: ThreadRef, flag: SessionFlag, value: Boolean, revision: Revision?) {
    val owner = thread.profile
    if (readOnly || owner !in profiles || thread.fresh || thread.hidden || thread.archived || thread.protected) throw statusError(409)
    val body = obj(flag.field to value, "profile" to owner)
    val result = request("/api/sessions/" + encode(thread.sid), "PATCH", revision?.applyTo(body) ?: body, owner)
    if (result.opt("ok") == false || result.opt("success") == false || result.has("error") && !result.isNull("error") ||
        result.text("profile", "profile_name").let { it.isNotBlank() && it != owner } ||
        result.text("session_id", "stored_session_id").let { it.isNotBlank() && it != thread.sid } ||
        (result.has(flag.field) && result.opt(flag.field) != value)) throw statusError(409)
}

/** Synchronize explicit read markers and gateways that publish a last_read_at watermark.
 * Keep per-chat writes ordered. Reopening during a pending unread write supersedes it.
 * Never retry a failed request automatically or follow a new connection. */
internal class ReadMarkerSync {
    private class Lane {
        val lock = Mutex()
        var latest = Any()
        var writeCount = 0
    }
    private val lanes = mutableMapOf<String, Lane>()
    private val throttle = Semaphore(3)

    fun share(scope: CoroutineScope, thread: ThreadRef, unread: Boolean, api: MobileGateway,
              select: suspend (String) -> MobileGateway, current: () -> Boolean, failed: () -> Unit, accepted: () -> Unit = {}) {
        if (api.demo || api.readOnly || thread.archived || thread.hidden || thread.protected || thread.fresh) return
        val lane = lanes.getOrPut(thread.key) { Lane() }
        val token = Any()
        lane.latest = token
        lane.writeCount++
        scope.launch {
            fun fresh() = lane.latest === token && current()
            try {
                lane.lock.withLock {
                    throttle.withPermit {
                        if (!fresh()) return@withPermit
                        when (api) {
                            is HermesGateway -> {
                                api.flagSession(thread, SessionFlag.UNREAD, unread, ::fresh)
                                if (fresh()) accepted()
                            }
                            is ClawGateway -> if (api.can("sessions.patch")) {
                                val target = select(thread.profile) as? ClawGateway ?: throw statusError(409)
                                if (fresh() && target.accountId == api.accountId && target.profile == thread.profile)
                                    target.markUnread(thread, unread)
                            }
                            else -> Unit
                        }
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                if (fresh()) failed()
            } finally {
                if (--lane.writeCount == 0 && lanes[thread.key] === lane) lanes.remove(thread.key)
            }
        }
    }
}

internal suspend fun MobileGateway.archivedPage(offsets: Map<String, Int> = emptyMap()): Pair<List<ThreadRef>, Map<String, Int>> =
    when (this) {
        is ClawGateway -> archivedSessions(offsets)
        is HermesGateway -> hermesArchived(offsets)
        else -> emptyList<ThreadRef>() to emptyMap()
    }

internal suspend fun HqApi.hermesArchived(offsets: Map<String, Int> = emptyMap()): Pair<List<ThreadRef>, Map<String, Int>> {
    val offset = offsets["all"] ?: 0
    require(offset in 0..1_000_000)
    val result = request("/api/profiles/sessions?limit=200&offset=" + offset +
        "&min_messages=0&archived=only&order=recent", profile = "all")
    if (result.optJSONArray("sessions") == null) throw GatewayError("The gateway didn’t return an archive.")
    val page = result.rows("sessions")
    val rows = page.mapNotNull { row ->
        val owner = row.text("profile_name", "profile").ifBlank { if (profiles.size == 1) profiles.single() else "" }
        if (owner !in profiles || row.opt("archived") == false) null
        else ThreadRef.parse(row, owner)?.copy(archived = true)
    }.distinctBy { it.key }.sortedByDescending { it.updated }
    val next = result.optInt("next_offset", offset + page.size)
    val more = result.optBoolean("has_more", result.optInt("total", 0) > offset + page.size)
    val pages = if (more && page.isNotEmpty() && next in (offset + 1)..1_000_000) mapOf("all" to next) else emptyMap()
    return rows to pages
}
