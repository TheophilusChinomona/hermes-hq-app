package com.hqbot.android.quota

import com.hqbot.android.GatewayError
import com.hqbot.android.HqApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

/** A reconnect may replace the transport without changing any of the account or Bot strings. */
internal class QuotaConnection(
    val api: HqApi?,
    val openClaw: Boolean,
    val provider: String,
    val sessionId: String,
) {
    private val account = api?.accountId
    private val profile = api?.profile
    private val listed = api != null && api.profile in api.profiles
    private val readOnly = api?.readOnly
    val demo = api?.demo == true
    val valid = api != null && (demo || (!account.isNullOrBlank() &&
        (openClaw || validProfile(api.profile)) && (listed || api.profiles.isEmpty())))

    fun matches(): Boolean = api != null && valid && api.accountId == account && api.profile == profile &&
        api.demo == demo && api.readOnly == readOnly &&
        (demo || api.profile in api.profiles || !listed && api.profiles.isEmpty())

    override fun equals(other: Any?) = other is QuotaConnection && api === other.api &&
        openClaw == other.openClaw && provider == other.provider && sessionId == other.sessionId &&
        account == other.account && profile == other.profile && demo == other.demo &&
        listed == other.listed && valid == other.valid && readOnly == other.readOnly

    override fun hashCode() = System.identityHashCode(api)
}

internal fun QuotaSnapshot.due(now: Long): Boolean =
    checkedAt == null || now < checkedAt || now - checkedAt >= MINUTE

private enum class Read(val method: String, val timeout: Long) {
    Catalog("model.options", 20_000),
    Picker("model.options", 20_000),
    Bars("usage.bars", 10_000),
    Router("session.account_usage", 20_000),
    Status("usage.status", 15_000),
}

private class ReadFailure(val notice: String, val discard: Boolean = false, val retry: Boolean = false) : Exception()

private fun readFailure(code: Any?): ReadFailure = when (code) {
    401, 403, "forbidden", "unauthorized", "insufficient_scope", "session_revoked" ->
        ReadFailure("Usage isn’t available for this account.", discard = true)
    404, 405, 501, -32601, "method_not_found", "not_supported" ->
        ReadFailure("This gateway doesn’t report usage.")
    429, "rate_limited" -> ReadFailure("Please wait before refreshing usage again.")
    else -> ReadFailure("Couldn’t refresh usage. Try again.", retry = true)
}

/**
 * Invoked on the observer's coroutine (Main). Only RPCs and parsing leave that dispatcher.
 * Each bounded read and each publication rechecks ownership. No one-shot intent is replayed
 * on resume, account change or reconnect.
 */
internal class QuotaReader(
    private val source: QuotaConnection,
    private val current: () -> Boolean,
    private val now: () -> Long = System::currentTimeMillis,
    private val pause: suspend (Long) -> Unit = { delay(it) },
) {
    private val provider = source.provider
    private val session = source.sessionId

    private suspend fun checkOwner() {
        currentCoroutineContext().ensureActive()
        if (!source.matches() || !current()) throw CancellationException("Usage scope changed")
    }

    private suspend fun <T : Any> read(query: Read, decode: (JSONObject) -> T?): T {
        checkOwner()
        val api = checkNotNull(source.api)
        check(!source.demo && (query == Read.Status) == source.openClaw)
        val result = try {
            withTimeoutOrNull(query.timeout) {
                withContext(Dispatchers.IO) {
                    val params = JSONObject()
                    if (query != Read.Status) params.put("profile", api.profile)
                    when (query) {
                        Read.Catalog, Read.Picker -> params.put("explicit_only", true)
                            .put("include_unconfigured", false).put("picker_usage", query == Read.Picker)
                        Read.Router -> params.put("session_id", session)
                        else -> Unit
                    }
                    checkOwner()
                    val json = api.rpc(query.method, params)
                    checkOwner()
                    if ((!json.isNull("account_id") && json.opt("account_id") != api.accountId) ||
                        (!json.isNull("profile") && json.opt("profile") != api.profile) ||
                        (query == Read.Router && !json.isNull("session_id") && json.opt("session_id") != session)
                    ) throw ReadFailure("The active account changed.", discard = true)
                    val error = json.opt("error")
                    if ((!json.isNull("error") && error != false && error != "") ||
                        (!json.isNull("ok") && json.opt("ok") != true)
                    ) throw readFailure((error as? JSONObject)?.opt("code") ?: json.opt("code") ?: error)
                    decode(json) ?: throw ReadFailure("The gateway returned incomplete usage.")
                }
            } ?: throw ReadFailure("Usage took too long to refresh.", retry = true)
        } catch (_: TimeoutCancellationException) {
            currentCoroutineContext().ensureActive()
            throw ReadFailure("Usage took too long to refresh.", retry = true)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: ReadFailure) {
            throw failure
        } catch (failure: GatewayError) {
            throw readFailure(failure.code)
        } catch (_: Exception) {
            throw readFailure(null)
        }
        checkOwner()
        return result
    }

    suspend fun load(
        previous: QuotaSnapshot,
        manual: Boolean,
        publish: (QuotaSnapshot) -> Unit,
    ) {
        checkOwner()
        var latest = previous
        fun accept(result: QuotaSnapshot) {
            latest = result
            publish(result)
        }
        try {
            when {
                source.demo -> {
                    if (manual) pause(300)
                    checkOwner()
                    accept(demoQuota(source, previous, now()))
                }
                source.openClaw -> openClaw(::accept)
                else -> hermes(previous, manual, ::accept)
            }
        } catch (failure: ReadFailure) {
            checkOwner()
            val base = if (failure.discard) QuotaSnapshot() else latest
            accept(base.copy(issue = failure.notice, checkedAt = null))
        }
    }

    private suspend fun openClaw(publish: (QuotaSnapshot) -> Unit) {
        val delays = longArrayOf(1_000, 2_000, 4_000, 6_000)
        for (attempt in 0..delays.size) {
            val status = read(Read.Status) { parseClaw(it, provider, now()) }
            val final = attempt == delays.size
            if (status.blocks.isNotEmpty() || !status.refreshing || final) {
                val issue = if (final && status.refreshing) "Usage is still updating. Try again shortly." else null
                publish(QuotaSnapshot(claw = status, updatedAt = status.updatedAt, checkedAt = now(), issue = issue))
            }
            if (!status.refreshing || final) return
            pause(delays[attempt])
        }
    }

    private suspend fun hermes(
        previous: QuotaSnapshot,
        manual: Boolean,
        publish: (QuotaSnapshot) -> Unit,
    ) = coroutineScope {
        var latest = previous.copy(issue = null)
        var pickerRequested = false
        val requests = mutableMapOf<Read, Pair<List<ProviderKey>, Job>>()

        fun update(snapshot: QuotaSnapshot) {
            latest = snapshot
            publish(snapshot)
        }

        // Cold readbacks share a generation. A different route/login cancels just its supplement.
        // A picker request can only originate in a user's explicit refresh and runs at most once.
        fun supplement(query: Read, owners: List<ProviderKey>, fetch: suspend () -> (Supplements) -> Supplements) {
            val prior = requests[query]
            if (prior?.first == owners) return
            // A mixed picker response may still have a valid answer for an unchanged login.
            // Reconcile it against the latest catalog at publication, even if the list shrank.
            if (query == Read.Picker && prior != null && owners.any { it in prior.first }) return
            prior?.second?.cancel()
            requests.remove(query)
            if (owners.isEmpty()) return
            if (query == Read.Picker) {
                if (!manual || pickerRequested) return
                pickerRequested = true
            }
            val job = launch {
                val merge = try {
                    fetch()
                } catch (failure: ReadFailure) {
                    if (failure.discard) throw failure
                    checkOwner()
                    val extras = when (query) {
                        Read.Picker -> latest.extras.copy(picker = pickerReadings(owners, null, now()))
                        Read.Bars -> latest.extras.copy(bars = null)
                        Read.Router -> latest.extras.copy(router = null)
                        else -> latest.extras
                    }
                    val catalog = latest.catalog ?: return@launch
                    update(latest.copy(extras = extras.matching(catalog, provider, session, now()),
                        issue = "Some usage couldn’t be refreshed."))
                    return@launch
                }
                checkOwner()
                val catalog = latest.catalog ?: return@launch
                update(latest.copy(extras = merge(latest.extras).matching(catalog, provider, session, now())))
            }
            requests[query] = owners to job
        }

        var catalog = read(Read.Catalog, ::parseCatalog)
        var heardAt = now()
        val delays = longArrayOf(1_000, 3_000)
        for (attempt in 0..delays.size) {
            checkOwner()
            val pending = catalog.cold && attempt < delays.size
            val visible = if (pending) catalog.provisional(latest.catalog) else catalog
            val extras = latest.extras.matching(catalog, provider, session, now())
            update(latest.copy(catalog = visible, extras = extras, updatedAt = heardAt,
                checkedAt = if (pending) null else heardAt))

            val demand = catalog.demandKeys
            supplement(Read.Picker, demand) {
                val values = read(Read.Picker) { pickerReadings(demand, parseCatalog(it), now()) }
                val merge: (Supplements) -> Supplements = { it.copy(picker = values) }
                merge
            }
            val nous = catalog.nousKey()
            supplement(Read.Bars, listOfNotNull(nous)) {
                val owner = checkNotNull(nous)
                val value = read(Read.Bars) { listOfNotNull(nousBars(it, owner, now())) }.firstOrNull()
                val merge: (Supplements) -> Supplements = { it.copy(bars = value) }
                merge
            }
            val router = catalog.routerKey(provider, session)
            supplement(Read.Router, listOfNotNull(router)) {
                val notes = read(Read.Router, ::routerNotes)
                val value = if (notes.isEmpty()) null else Supplement(checkNotNull(router), notes, now() + SUPPLEMENT_LIFETIME)
                val merge: (Supplements) -> Supplements = { it.copy(router = value) }
                merge
            }
            if (!pending) break
            pause(delays[attempt])
            try {
                catalog = read(Read.Catalog, ::parseCatalog)
                heardAt = now()
            } catch (failure: ReadFailure) {
                if (!failure.retry) throw failure
                // A transient failure of the early readback leaves the later attempt available.
            }
        }
    }
}
