package com.hqbot.android.profilebackup

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicLong

internal const val CONFIG = "/api/config"
internal const val DEFAULTS = "/api/config/defaults"
internal const val REVIEW_LIFETIME_MS = 300_000L

private val botPattern = Regex("[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}")
internal fun validProfile(name: String): Boolean = botPattern.matches(name) && !name.equals("all", true)

internal class BackupOwner(
    private val account: String,
    val profile: String,
    val demo: Boolean,
) {
    fun matches(accountId: String, selected: String, offline: Boolean, profiles: List<String>): Boolean =
        account == accountId && profile == selected && demo == offline &&
            (demo || account.isNotBlank() && validProfile(profile) && profile in profiles)
}

internal fun interface ConfigRequest {
    suspend fun send(path: String, method: String, body: JSONObject?, profile: String): JSONObject
}

internal typealias DocumentWriter = suspend (bytes: ByteArray, checkCurrent: suspend () -> Unit) -> Unit

/** One Bot, one in-memory review. A new review, cancellation or any attempt to
 * commit consumes the previous authority. No write runs on page entry or resume. */
internal class ProfileBackupStore(
    val profile: String,
    private val request: ConfigRequest,
    private val isCurrent: () -> Boolean,
    private val readOnly: () -> Boolean,
    private val now: () -> Long = { System.nanoTime() / 1_000_000L },
    private val worker: CoroutineDispatcher = Dispatchers.Default,
) {
    private class Ticket(
        val review: Review,
        val revision: ByteArray,
        val defaults: ByteArray?,
        val created: Long,
        val generation: Long,
    )

    private val lock = Mutex()
    private val generation = AtomicLong()
    @Volatile private var ticket: Ticket? = null

    fun cancel() {
        generation.incrementAndGet()
        ticket = null
    }

    fun checkOwner(writing: Boolean) {
        if (!validProfile(profile) || !isCurrent()) fail(Problem.WrongBot)
        if (writing && readOnly()) fail(Problem.ReadOnly)
    }

    private suspend fun checkActive(id: Long, writing: Boolean, pending: Ticket? = null) {
        currentCoroutineContext().ensureActive()
        checkOwner(writing)
        if (generation.get() != id || pending != null &&
            (pending.generation != id || now() - pending.created !in 0L until REVIEW_LIFETIME_MS)) fail(Problem.Stale)
    }

    private suspend fun <T> exclusive(block: suspend (Long) -> T): T {
        if (!lock.tryLock()) fail(Problem.Busy)
        try {
            return block(generation.get())
        } finally {
            lock.unlock()
        }
    }

    private suspend fun read(
        id: Long,
        writing: Boolean,
        defaults: Boolean = false,
        patch: JSONObject? = null,
    ): Snapshot {
        checkActive(id, writing)
        val result = try {
            request.send(if (defaults) DEFAULTS else CONFIG, "GET", null, profile)
        } catch (_: Exception) {
            currentCoroutineContext().ensureActive()
            fail(if (defaults) Problem.DefaultsRead else Problem.GatewayRead)
        }
        checkActive(id, writing)
        val snapshot = withContext(worker) { snapshot(result, profile, writing, defaults, patch) }
        checkActive(id, writing)
        return snapshot
    }

    // A user-requested status check after an ambiguous save is only a read. It
    // neither recreates the consumed review nor grants permission to retry.
    suspend fun currentValues(): Map<Setting, PortableValue> = exclusive { id ->
        read(id, writing = false).portable.values
    }

    suspend fun prepare(operation: Operation, file: ByteArray? = null): Review = exclusive { id ->
        ticket = null
        val writing = operation != Operation.Export
        checkActive(id, writing)
        val imported = if (operation == Operation.Import) {
            withContext(worker) { decodeSettings(file ?: fail(Problem.InvalidFile)) }
        } else null
        val defaults = if (operation == Operation.Reset) read(id, writing, defaults = true) else null
        if (defaults != null && defaults.portable.values.isEmpty()) fail(Problem.DefaultsRead)
        val current = read(id, writing)
        val review = buildReview(operation, current.portable, imported ?: defaults?.portable ?: current.portable)
        checkActive(id, writing)
        if (review.rows.isNotEmpty()) ticket = Ticket(review, current.revision, defaults?.revision, now(), id)
        review
    }

    private fun ticketFor(review: Review, writing: Boolean): Ticket {
        val pending = ticket
        val expectsWrite = review.operation != Operation.Export
        if (pending == null || pending.review !== review || writing != expectsWrite) {
            fail(Problem.Stale)
        }
        return pending
    }

    private suspend fun consume(id: Long, review: Review, writing: Boolean): Ticket {
        val pending = ticketFor(review, writing)
        ticket = null
        checkActive(id, writing, pending)
        return pending
    }

    private suspend fun checkFresh(id: Long, pending: Ticket, patch: JSONObject?): Snapshot {
        val writing = patch != null
        pending.defaults?.let { baseline ->
            val latest = read(id, writing, defaults = true)
            if (!baseline.contentEquals(latest.revision)) fail(Problem.Stale)
        }
        // The verified contract has no compare-and-swap parameter. Read the target
        // last and send only the selected leaves, once, without inventing a revision.
        val current = read(id, writing, patch = patch)
        if (!current.revision.contentEquals(pending.revision)) fail(Problem.Stale)
        checkActive(id, writing, pending)
        return current
    }

    // ACTION_CREATE_DOCUMENT can itself create a zero-byte document. Avoid even
    // opening the chooser for a stale review, then recheck when the grant returns.
    suspend fun checkDestination(review: Review, selected: Set<Setting>) = exclusive { id ->
        val pending = ticketFor(review, writing = false)
        checkActive(id, writing = false, pending = pending)
        review.requireConsent(selected, Consent())
        checkFresh(id, pending, null)
        Unit
    }

    suspend fun export(review: Review, selected: Set<Setting>, writer: DocumentWriter) = exclusive { id ->
        val pending = consume(id, review, writing = false)
        val rows = review.requireConsent(selected.toSet(), Consent())
        val bytes = encodeSettings(rows.associate { it.setting to it.after })
        checkFresh(id, pending, null)
        try {
            writer(bytes) { checkActive(id, writing = false, pending = pending) }
            checkActive(id, writing = false)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            fail(Problem.DocumentWrite)
        }
    }

    suspend fun apply(
        review: Review,
        selected: Set<Setting>,
        consent: Consent,
        sending: () -> Unit = {},
    ): SaveReport = exclusive { id ->
        val pending = consume(id, review, writing = true)
        val rows = review.requireConsent(selected.toSet(), consent)
        val patch = settingsObject(rows.associate { it.setting to it.after })
        val body = JSONObject().put("config", patch)
        val current = checkFresh(id, pending, patch)
        sending()
        checkActive(id, writing = true, pending = pending)

        // From here on a disconnect, cancellation by the transport or a change of
        // owner may mean the write landed. Never label that as a safe preflight failure.
        val reply = try {
            request.send(CONFIG, "PUT", body, profile).also { checkActive(id, writing = true) }
        } catch (_: Exception) {
            currentCoroutineContext().ensureActive()
            fail(Problem.Unconfirmed)
        }
        if (reply.has("profile") && reply.opt("profile") != profile ||
            reply.has("partial") && reply.opt("partial") != false || !reply.isNull("errors")) {
            fail(Problem.Unconfirmed)
        }
        if (reply.opt("ok") == false) fail(Problem.Rejected)
        if (reply.opt("ok") != true || !reply.isNull("error") || !reply.isNull("detail")) fail(Problem.Unconfirmed)
        val latest = try {
            read(id, writing = true)
        } catch (_: Exception) {
            currentCoroutineContext().ensureActive()
            fail(Problem.Unconfirmed)
        }
        val (confirmed, missing) = rows.partition { latest.portable.values[it.setting] == it.after }
        SaveReport(
            confirmed.map { it.setting },
            missing.map { it.setting },
            unexpectedChanges = missing.isEmpty() && !current.expected.contentEquals(latest.revision),
        )
    }
}
