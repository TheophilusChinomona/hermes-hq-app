package com.hqbot.android.billing

import java.math.BigDecimal
import java.math.MathContext
import org.json.JSONObject

internal enum class NousState { Connected, FreeTier, SignedOut, CreditsOnly }

internal data class CreditBar(
    val remaining: BigDecimal,
    val total: BigDecimal?,
    val spent: BigDecimal?,
    val left: Double?,
)

internal data class Credits(
    val name: String?,
    val status: String?,
    val renewal: Long?,
    val renewalLabel: String?,
    val available: BigDecimal?,
    val allowance: CreditBar?,
    val topUp: CreditBar?,
) {
    // A top-up is independent of the subscription period.
    fun live(now: Long, cycleEnd: Long? = null): Credits {
        val ends = renewal ?: cycleEnd
        return if (ends != null && ends <= now) {
            copy(available = null, allowance = null, renewalLabel = null, status = null)
        } else this
    }
}

internal data class Subscription(
    val tier: String?,
    val monthlyPrice: BigDecimal?,
    val monthlyCredits: BigDecimal?,
    val remaining: BigDecimal?,
    val cycleEnds: Long?,
    val cancelling: Boolean,
    val cancellationAt: Long?,
    val cancellationLabel: String?,
    val nextTier: String?,
    val changesAt: Long?,
    val changesLabel: String?,
)

internal data class AutoReload(val enabled: Boolean, val target: BigDecimal?, val threshold: BigDecimal?)
internal data class MonthlyCap(val limit: BigDecimal?, val spent: BigDecimal?, val defaultCap: Boolean)
internal data class Invoice(val date: String?, val total: BigDecimal, val status: String?)

internal data class BillingAccount(
    val state: NousState,
    val freeModel: String? = null,
    val organization: String? = null,
    val role: String? = null,
    val context: String? = null,
    val paid: Boolean? = null,
    val balance: BigDecimal? = null,
    val credits: Credits? = null,
    val plan: PlanWindows? = null,
    val subscription: Subscription? = null,
    val cap: MonthlyCap? = null,
    val reload: AutoReload? = null,
    val keepGoing: Boolean? = null,
    val invoices: List<Invoice> = emptyList(),
    val missingBilling: BillingIssue? = null,
    val missingSubscription: BillingIssue? = null,
) {
    val planName: String? get() = subscription?.tier ?: plan?.name ?: credits?.name

    fun currentCredits(now: Long): Credits? = credits?.live(now, subscription?.cycleEnds)

    fun reportsBalance(now: Long): Boolean {
        val live = currentCredits(now)
        return balance != null || live?.available != null || live?.topUp != null || live?.allowance != null
    }
}

private fun JSONObject.creditBar(isPlan: Boolean, embedded: Boolean): CreditBar? {
    val bar = optJSONObject(if (isPlan) "plan_bar" else "topup_bar")
    val remaining = bar?.usd("remaining_display")
        ?: usd(if (isPlan) "subscription_remaining_display" else "topup_remaining_display") ?: return null
    val total = bar?.usd("total_display")?.takeIf { it.signum() > 0 && it >= remaining }
    val used = bar?.finite("pct_used")
    val fill = bar?.finite("fill_fraction")
    // The embedded billing view historically sent used fill, usage.bars sends remaining fill.
    // Prefer the stated amounts or explicit pct_used. A top-up has no percentage cap.
    val fraction = when {
        !isPlan -> null
        total != null -> remaining.divide(total, MathContext.DECIMAL64).toDouble()
        used != null -> (100.0 - used) / 100.0
        fill != null -> if (embedded) 1 - fill else fill
        else -> null
    }
    return CreditBar(remaining, total, bar?.usd("spent_display"), fraction?.coerceIn(0.0, 1.0))
}

internal fun parseCredits(json: JSONObject?, embedded: Boolean = true): Credits? {
    if (json == null || json.flag("available") != true || responseIssue(json) != null) return null
    val status = when (json.text("status")?.lowercase()) {
        "active" -> "Active"
        "trialing", "trial" -> "Trial"
        "paused" -> "Paused"
        "past_due", "past due" -> "Past due"
        "cancelled", "canceled" -> "Canceled"
        "expired" -> "Expired"
        "inactive" -> "Inactive"
        "pending" -> "Pending"
        "free" -> "Free"
        else -> null
    }
    val renewal = instant(json.opt("renews_at"))
    val invalidDate = renewal == null && !json.isNull("renews_at")
    val credits = Credits(
        name = json.label("plan_name"), status = status,
        renewal = renewal, renewalLabel = if (invalidDate) null else json.dateLabel("renews_display"),
        available = if (invalidDate) null else json.usd("total_spendable_display"),
        allowance = if (invalidDate) null else json.creditBar(isPlan = true, embedded = embedded),
        topUp = json.creditBar(isPlan = false, embedded = embedded),
    )
    return credits.takeIf {
        it.name != null || it.status != null || it.renewal != null || it.renewalLabel != null ||
            it.available != null || it.allowance != null || it.topUp != null
    }
}

private fun JSONObject.subscription(): Subscription? {
    val current = optJSONObject("current")
    // Never show the rest of the tier catalog or treat a quoted upgrade as the subscription.
    val option = rows("tiers", 64).singleOrNull { it.flag("is_current") == true }?.takeIf {
        val id = current?.text("tier_id")
        val name = current?.text("tier_name")
        (id == null || id == it.text("tier_id")) && (name == null || it.text("name") == null || name == it.text("name"))
    }
    if (current == null && option == null) return null
    val cancelling = current?.flag("cancel_at_period_end") == true
    return Subscription(
        tier = current?.label("tier_name") ?: option?.label("name"),
        monthlyPrice = option?.usd("dollars_per_month_display"),
        monthlyCredits = current?.creditCount("monthly_credits") ?: option?.creditCount("monthly_credits"),
        remaining = current?.creditCount("credits_remaining"),
        cycleEnds = instant(current?.opt("cycle_ends_at")),
        cancelling = cancelling,
        cancellationAt = if (cancelling) instant(current?.opt("cancellation_effective_at")) else null,
        cancellationLabel = if (cancelling) current?.dateLabel("cancellation_effective_display") else null,
        nextTier = if (cancelling) null else current?.label("pending_downgrade_tier_name"),
        changesAt = if (cancelling) null else instant(current?.opt("pending_downgrade_at")),
        changesLabel = if (cancelling) null else current?.dateLabel("pending_downgrade_display"),
    )
}

private fun JSONObject.autoReload(): AutoReload? {
    val reload = optJSONObject("auto_reload") ?: return null
    return when (reload.flag("enabled")) {
        false -> AutoReload(false, null, null)
        true -> AutoReload(
            true,
            reload.usd("reload_to_display", "reload_to_usd"),
            reload.usd("threshold_display", "threshold_usd"),
        )
        null -> null
    }
}

private fun JSONObject.monthlyCap(): MonthlyCap? {
    val cap = optJSONObject("monthly_cap") ?: return null
    val limit = cap.usd("limit_display", "limit_usd")
    val spent = cap.usd("spent_display", "spent_this_month_usd")
    if (limit == null && spent == null) return null
    return MonthlyCap(limit, spent, cap.flag("is_default_ceiling") == true)
}

private fun JSONObject.invoices(): List<Invoice> = rows("invoices", 30).mapNotNull { item ->
    val total = item.usd("amount_display") ?: item.usd("total_display") ?: return@mapNotNull null
    val status = when (item.text("status")?.lowercase()) {
        "paid" -> "Paid"
        "open" -> "Open"
        "draft" -> "Draft"
        "void" -> "Void"
        "uncollectible" -> "Uncollectible"
        "refunded" -> "Refunded"
        else -> null
    }
    Invoice(item.dateLabel("date_display"), total, status)
}

private fun JSONObject.accountRole(): String? = when (text("role")?.lowercase()) {
    "owner" -> "Owner"
    "admin", "administrator" -> "Administrator"
    "finance_admin", "finance admin" -> "Finance administrator"
    "member" -> "Member"
    "viewer" -> "Viewer"
    "user" -> "User"
    else -> if (flag("is_admin") == true) "Administrator" else null
}

private fun conflictingOwners(bill: JSONObject, sub: JSONObject): Boolean =
    listOf("org_name", "org_id", "account_id").any { key ->
        val first = bill.text(key)
        val second = sub.text(key)
        first != null && second != null && !first.equals(second, ignoreCase = key == "org_name")
    }

/** Both documents are private to the read. This projection contains no login IDs or payment details. */
internal fun accountView(
    billing: BillingRead<JSONObject>,
    subscription: BillingRead<JSONObject>,
): BillingRead<BillingAccount> {
    val bill = billing.value
    val sub = subscription.value
    if (bill?.flag("free_tier_account") == true) {
        return BillingRead(BillingAccount(NousState.FreeTier, freeModel = bill.modelName("free_tier_model")))
    }
    if (bill?.flag("logged_in") == false || sub?.flag("logged_in") == false) {
        return BillingRead(BillingAccount(NousState.SignedOut))
    }
    val connected = bill?.takeIf { it.flag("logged_in") == true }
    val enrolled = sub?.takeIf { it.flag("logged_in") == true }
    if (connected != null && enrolled != null && conflictingOwners(connected, enrolled)) {
        return BillingRead(issue = BillingIssue.Changed)
    }
    if (connected == null && enrolled == null) {
        val issues = listOfNotNull(billing.issue, subscription.issue)
        return BillingRead(issue = issues.firstOrNull { it != BillingIssue.Unsupported }
            ?: if (issues.size == 2) BillingIssue.Unsupported else BillingIssue.Incomplete)
    }
    return BillingRead(BillingAccount(
        state = NousState.Connected,
        organization = connected?.label("org_name") ?: enrolled?.label("org_name"),
        role = connected?.accountRole() ?: enrolled?.accountRole(),
        context = when (enrolled?.text("context")) {
            "team" -> "Team"
            "personal" -> "Personal"
            else -> null
        },
        paid = enrolled?.flag("paid_plan") ?: connected?.flag("paid_plan"),
        balance = connected?.usd("balance_display", "balance_usd"),
        credits = parseCredits(connected?.optJSONObject("usage")) ?: parseCredits(enrolled?.optJSONObject("usage")),
        plan = connected?.planWindows() ?: enrolled?.planWindows(),
        subscription = enrolled?.subscription(),
        cap = connected?.monthlyCap(),
        reload = connected?.autoReload(),
        keepGoing = connected?.flag("keep_going_on_credits"),
        invoices = connected?.invoices().orEmpty(),
        missingBilling = if (connected == null) billing.issue ?: BillingIssue.Incomplete else null,
        missingSubscription = if (enrolled == null) subscription.issue ?: BillingIssue.Incomplete else null,
    ))
}
