package com.hqbot.android.billing

import com.hqbot.android.GatewayError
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

internal enum class BillingIssue {
    NoGateway, Changed, Unauthorized, Denied, Unsupported, Offline, TimedOut, Busy, Incomplete, Failed;

    val transient: Boolean get() = this == Offline || this == TimedOut || this == Busy
}

internal data class BillingRead<T : Any>(val value: T? = null, val issue: BillingIssue? = null) {
    init { require((value == null) != (issue == null)) }
}

internal fun billingIssue(code: Int): BillingIssue = when (code) {
    0 -> BillingIssue.Offline
    401 -> BillingIssue.Unauthorized
    403 -> BillingIssue.Denied
    404, 405, 501, -32601 -> BillingIssue.Unsupported
    408, 504 -> BillingIssue.TimedOut
    429, 503 -> BillingIssue.Busy
    else -> BillingIssue.Failed
}

internal fun responseIssue(json: JSONObject): BillingIssue? {
    val failure = json.opt("error")
    val hasError = !json.isNull("error") && failure != false && !(failure is String && failure.isBlank())
    if (!hasError && (json.isNull("ok") || json.flag("ok") == true)) return null
    if (!hasError && json.isNull("code") &&
        (json.flag("free_tier_account") == true || json.flag("logged_in") == false)) return null
    val code = (failure as? JSONObject)?.opt("code") ?: json.opt("code") ?: failure
    return when (code) {
        is Number -> billingIssue(code.toInt())
        "endpoint_unavailable", "method_not_found", "not_supported" -> BillingIssue.Unsupported
        "insufficient_scope", "org_access_denied", "role_required", "forbidden" -> BillingIssue.Denied
        "session_revoked", "unauthorized" -> BillingIssue.Unauthorized
        "network_error", "offline" -> BillingIssue.Offline
        "rate_limited", "temporarily_unavailable" -> BillingIssue.Busy
        else -> BillingIssue.Failed
    }
}

private val botHandle = Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,127}")

internal fun validBillingScope(api: HqApi): Boolean = api.demo ||
    (api.accountId.isNotBlank() && botHandle.matches(api.profile) && api.profile != "all" &&
        (api.profiles.isEmpty() || api.profile in api.profiles))

/** Instance per visible account, Bot and demo choice. Never put the account ID in display state. */
internal class BillingGateway(
    private val current: () -> HqApi,
    private val preview: BillingExample? = null,
) {
    private val source = current()
    private val accountId = source.accountId
    private val origin = source.profile
    private val demo = source.demo
    private val originallyValid = validBillingScope(source)
    private val knownRoster = source.profiles.isNotEmpty()

    fun inScope(): Boolean = matches(current())

    private fun matches(live: HqApi): Boolean {
        return originallyValid && live.demo == demo && accountId == live.accountId && origin == live.profile &&
            validBillingScope(live) && (demo || (preview == null && (!knownRoster || origin in live.profiles)))
    }

    // Only the gateway contract's ProfileParams reads, the model catalog, and the two read-only
    // Cloud list endpoints from GatewayCloudAPI. Never follow URLs or identifiers in a response.
    private enum class Query { Billing, Subscription, Bars, Options, Demand, Catalog, Machines, Agents }

    private suspend fun read(query: Query): BillingRead<JSONObject> {
        currentCoroutineContext().ensureActive()
        if (!originallyValid) return BillingRead(issue = BillingIssue.NoGateway)
        val api = current()
        if (!matches(api) || demo) return BillingRead(issue = BillingIssue.Changed)
        val result = try {
            val reply = withTimeoutOrNull(20_000L) {
                val params = JSONObject().put("profile", origin)
                when (query) {
                    Query.Billing -> api.rpc("billing.state", params)
                    Query.Subscription -> api.rpc("subscription.state", params)
                    Query.Bars -> api.rpc("usage.bars", params)
                    Query.Options, Query.Demand -> api.rpc("model.options", params
                        .put("include_unconfigured", false).put("picker_usage", query == Query.Demand))
                    Query.Catalog -> api.request("/api/model/options?explicit_only=1", profile = origin)
                    Query.Machines -> api.request("/api/cloud/machines", profile = origin)
                    Query.Agents -> api.request("/api/cloud/agents", profile = origin)
                }
            }
            val issue = when {
                reply == null -> BillingIssue.TimedOut
                !reply.isNull("profile") && reply.opt("profile") != origin -> BillingIssue.Changed
                else -> responseIssue(reply)
            }
            if (issue != null) BillingRead<JSONObject>(issue = issue) else BillingRead(requireNotNull(reply))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            BillingRead<JSONObject>(issue = when (error) {
                is GatewayError -> billingIssue(error.code)
                is SocketTimeoutException -> BillingIssue.TimedOut
                is IOException -> BillingIssue.Offline
                else -> BillingIssue.Failed
            })
        }
        currentCoroutineContext().ensureActive()
        return if (inScope()) result else BillingRead(issue = BillingIssue.Changed)
    }

    suspend fun account(): BillingRead<BillingAccount> {
        if (demo) return example { it.account() }
        val bill = read(Query.Billing)
        when (val issue = bill.issue) {
            BillingIssue.NoGateway, BillingIssue.Changed, BillingIssue.Unauthorized,
            BillingIssue.Offline, BillingIssue.Busy, BillingIssue.TimedOut -> return BillingRead(issue = issue)
            else -> Unit
        }
        if (bill.value?.flag("free_tier_account") == true || bill.value?.flag("logged_in") == false) {
            return accountView(bill, BillingRead(issue = BillingIssue.Unsupported))
        }
        val sub = read(Query.Subscription)
        if (sub.issue == BillingIssue.Changed || sub.issue == BillingIssue.Unauthorized) {
            return BillingRead(issue = sub.issue)
        }
        val result = accountView(bill, sub)
        val info = result.value
        // Older gateways can expose usage.bars without the two newer state methods.
        // Never use it to fill in a signed-out, denied or conflicting account.
        val needsCredits = info?.state == NousState.Connected && info.credits == null &&
            info.plan?.paused != true && info.plan?.gauges.isNullOrEmpty() &&
            bill.issue != BillingIssue.Denied && sub.issue != BillingIssue.Denied
        if (!needsCredits && result.issue != BillingIssue.Unsupported) return result
        val bars = read(Query.Bars)
        if (bars.issue == BillingIssue.Changed || bars.issue == BillingIssue.Unauthorized) {
            return BillingRead(issue = bars.issue)
        }
        val credits = parseCredits(bars.value, embedded = false) ?: return result
        return BillingRead(info?.copy(credits = credits) ?: BillingAccount(NousState.CreditsOnly, credits = credits))
    }

    suspend fun providers(explicitUsage: Boolean): BillingRead<ProviderCatalog> {
        if (demo) return example { it.providers() }
        val rpc = read(Query.Options)
        val reply = if (rpc.issue == BillingIssue.Unsupported) read(Query.Catalog) else rpc
        val source = reply.value ?: return BillingRead(issue = reply.issue)
        val extra = if (rpc.value != null && explicitUsage && hasOnDemand(source)) read(Query.Demand) else null
        val issue = extra?.issue
        if (issue == BillingIssue.Changed || issue == BillingIssue.Unauthorized) {
            return BillingRead(issue = issue)
        }
        val catalog = withContext(Dispatchers.Default) { parseCatalog(source, extra) }
        if (!inScope()) return BillingRead(issue = BillingIssue.Changed)
        return if (catalog != null) BillingRead(catalog)
        else BillingRead(issue = BillingIssue.Incomplete)
    }

    suspend fun cloud(): BillingRead<CloudSnapshot> {
        if (demo) return example { it.cloud() }
        val machines = read(Query.Machines)
        val reply = if (machines.issue == BillingIssue.Unsupported) read(Query.Agents) else machines
        val source = reply.value ?: return BillingRead(issue = reply.issue)
        val state = withContext(Dispatchers.Default) { parseCloud(source) }
        if (!inScope()) return BillingRead(issue = BillingIssue.Changed)
        return if (state != null) BillingRead(state)
        else BillingRead(issue = BillingIssue.Incomplete)
    }

    private fun <T : Any> example(select: (BillingExample) -> BillingRead<T>): BillingRead<T> {
        if (preview == null || !inScope()) return BillingRead(issue = BillingIssue.Changed)
        return select(preview)
    }
}
