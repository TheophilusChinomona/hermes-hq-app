package com.hqbot.android.prices

import com.hqbot.android.HqApi
import java.io.IOException
import java.net.SocketTimeoutException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

internal enum class PriceIssue(val title: String, val help: String) {
    NoProfile("Choose a connected Bot", "Open prices from a chat on a connected gateway."),
    Changed("Connection changed", "Return to the model picker and reopen prices for this Bot."),
    Offline("Couldn’t reach the gateway", "Check your connection and try again."),
    TimedOut("The gateway took too long", "Try again when the gateway is ready."),
    Unsupported("Prices aren’t available here", "This gateway doesn’t provide a model catalog."),
    Invalid("Incomplete model catalog", "The gateway didn’t return a usable list. Try again."),
    Failure("Couldn’t load prices", "Check access to this Bot and try again."),
    Interrupted("Price check stopped", "Refresh to read the current gateway catalog."),
}

internal sealed interface PriceRead {
    data class Ready(val catalog: PriceCatalog) : PriceRead
    data class Failed(val issue: PriceIssue) : PriceRead
}

private val handle = Regex("""[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}""")

/** Identity matters. A reconnect can replace HqApi while keeping the same account and Bot strings. */
internal class PriceConnection(private val api: HqApi) {
    val source get() = api
    private val account = api.accountId
    val profile = api.profile
    val demo = api.demo
    private val listed = profile in api.profiles
    val valid = demo || (account.isNotBlank() && handle.matches(profile) &&
        !profile.equals("all", ignoreCase = true) && (listed || api.profiles.isEmpty()))

    override fun equals(other: Any?): Boolean = other is PriceConnection && api === other.api &&
        account == other.account && profile == other.profile && demo == other.demo &&
        valid == other.valid && listed == other.listed

    override fun hashCode(): Int = System.identityHashCode(api)

    fun matches(active: HqApi): Boolean = valid && active === api && active.demo == demo &&
        active.accountId == account && active.profile == profile &&
        (demo || profile in active.profiles || !listed && active.profiles.isEmpty())

    // The first read is the cached, configured catalog. Only "Check plan usage" opts into
    // picker_usage. Neither request refreshes discovery, opens a session or invokes a model.
    suspend fun read(
        current: () -> HqApi,
        usageFor: PriceCatalog? = null,
        sample: PriceBot? = null,
        revision: Int = 0,
        now: () -> Long = System::currentTimeMillis,
    ): PriceRead {
        currentCoroutineContext().ensureActive()
        if (!valid) return PriceRead.Failed(PriceIssue.NoProfile)
        if (!matches(current()) || demo != (sample != null)) return PriceRead.Failed(PriceIssue.Changed)
        if (usageFor != null && usageFor.providers.none { it.plan.demand != Demand.None }) {
            return PriceRead.Ready(usageFor)
        }
        val read = try {
            val result = if (sample != null) demoPrices(sample, now(), revision) else {
                withTimeoutOrNull(20_000L) {
                    withContext(Dispatchers.IO) {
                        currentCoroutineContext().ensureActive()
                        if (!matches(current())) return@withContext null
                        api.rpc("model.options", JSONObject()
                            .put("profile", profile)
                            .put("explicit_only", true)
                            .put("include_unconfigured", false)
                            .put("picker_usage", usageFor != null))
                    }
                }
            }
            currentCoroutineContext().ensureActive()
            if (!matches(current())) return PriceRead.Failed(PriceIssue.Changed)
            when {
                result == null -> PriceRead.Failed(PriceIssue.TimedOut)
                !result.isNull("profile") && result.opt("profile") != profile -> PriceRead.Failed(PriceIssue.Changed)
                !result.isNull("account_id") && result.opt("account_id") != account -> PriceRead.Failed(PriceIssue.Changed)
                !result.isNull("error") || !result.isNull("ok") && result.opt("ok") != true -> {
                    val code = result.optJSONObject("error")?.opt("code") ?: result.opt("code")
                    PriceRead.Failed(when (code) {
                        -32601, 404, 405, 501, "method_not_found", "not_supported" -> PriceIssue.Unsupported
                        else -> PriceIssue.Failure
                    })
                }
                result.optJSONArray("providers") == null -> PriceRead.Failed(PriceIssue.Invalid)
                else -> withContext(Dispatchers.Default) {
                    val at = now()
                    val catalog = usageFor?.withDemand(result, at) ?: parsePrices(result, at)
                    if (catalog == null) PriceRead.Failed(PriceIssue.Invalid) else PriceRead.Ready(catalog)
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            PriceRead.Failed(when (failure) {
                is SocketTimeoutException -> PriceIssue.TimedOut
                is IOException -> PriceIssue.Offline
                else -> PriceIssue.Failure
            })
        }
        currentCoroutineContext().ensureActive()
        if (!matches(current())) return PriceRead.Failed(PriceIssue.Changed)
        // Older gateways can reject picker_usage or return an incomplete response. Only
        // that optional reading is missing. Never retain data across an access or scope error.
        if (usageFor != null && read is PriceRead.Failed &&
            (read.issue == PriceIssue.Unsupported || read.issue == PriceIssue.Invalid)) {
            return PriceRead.Ready(usageFor.withDemand(JSONObject(), now()))
        }
        return read
    }
}

/** A comparison contains exact keys only. An updated catalog can remove a pick but can never add one. */
internal data class ComparedModels(val keys: List<PriceKey> = emptyList()) {
    fun toggle(key: PriceKey): ComparedModels = when {
        key in keys -> ComparedModels(keys - key)
        keys.size < 2 -> ComparedModels(keys + key)
        else -> this
    }

    fun reconcile(catalog: PriceCatalog) = ComparedModels(keys.filter { catalog.entry(it) != null })
    fun rows(catalog: PriceCatalog) = keys.mapNotNull(catalog::entry)

    fun choice(catalog: PriceCatalog, key: PriceKey, current: PriceKey?, now: Long): PriceKey? {
        val entry = catalog.entry(key) ?: return null
        return key.takeIf { key in keys && key != current && entry.blockReason(now) == null }
    }
}
