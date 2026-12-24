package com.hqbot.android.billing

import java.time.Instant
import java.time.ZoneOffset
import org.json.JSONArray
import org.json.JSONObject

internal enum class BillingBot(val title: String, val handle: String) {
    Otto("Otto", "default"),
    Ivy("Ivy", "ivy"),
    Herald("Herald", "herald"),
    Wren("Wren", "wren"),
    Juno("Juno", "juno");

    companion object {
        fun forProfile(profile: String): BillingBot = entries.firstOrNull { it.handle == profile } ?: Otto
    }
}

private fun sample(vararg fields: Pair<String, Any>): JSONObject = JSONObject().apply {
    fields.forEach { (key, value) -> put(key, value) }
}

private fun samples(vararg values: JSONObject): JSONArray = JSONArray().apply { values.forEach { put(it) } }

/** The demo follows the production parsers. Reopening the page discards every choice and reading. */
internal class BillingExample(val bot: BillingBot, private val now: Long, private val refresh: Int) {
    private val offline = bot == BillingBot.Juno && refresh == 0
    private val later = refresh % 2 == 1
    private val hour = 3_600_000L
    private fun iso(offset: Long): String = Instant.ofEpochMilli(now + offset).toString()
    private fun day(offset: Long) = Instant.ofEpochMilli(now + offset * DAY_MS).atZone(ZoneOffset.UTC).toLocalDate().toString()

    private fun ivyPlan() = sample(
        "kind" to "usage_window", "plan" to "Plus", "credits_pay" to true,
        "gauges" to samples(
            sample("label" to "day", "left_fraction" to if (later) 0.58 else 0.62, "resets_at_ms" to now + 9 * hour),
            sample("label" to "week", "left_fraction" to 0.34, "resets_at_ms" to now + 4 * DAY_MS),
            sample("label" to "top_tier", "left_fraction" to 0, "scope" to "top_tier", "resets_at_ms" to now + 2 * hour),
        ),
    )

    fun account(): BillingRead<BillingAccount> {
        if (offline) return BillingRead(issue = BillingIssue.Offline)
        val none = BillingRead<JSONObject>(issue = BillingIssue.Unsupported)
        if (bot == BillingBot.Herald) return accountView(BillingRead(sample(
            "free_tier_account" to true, "free_tier_model" to "Cedar Mini",
        )), none)
        if (bot == BillingBot.Wren) return accountView(BillingRead(sample("logged_in" to false)), none)

        val studio = bot == BillingBot.Otto
        val ivy = bot == BillingBot.Ivy
        val org = when (bot) {
            BillingBot.Otto -> "Fieldwork Studio"
            BillingBot.Ivy -> "Willow Press"
            else -> "Orchard Lab"
        }
        val name = if (studio) "Team Plus" else if (ivy) "Plus" else "Standard"
        val cycle = iso(12 * DAY_MS)
        val bill = sample("logged_in" to true, "org_name" to org,
            "role" to if (studio) "owner" else "member",
            "balance_display" to if (studio) "$12.50" else if (ivy) "$6.25" else "$0.00")
        val tier = sample("tier_name" to name, "cycle_ends_at" to cycle, "cancel_at_period_end" to (bot == BillingBot.Juno))
        if (ivy) {
            bill.put("plan_usage", ivyPlan()).put("keep_going_on_credits", true)
            tier.put("pending_downgrade_tier_name", "Standard").put("pending_downgrade_at", cycle)
        } else if (studio) {
            bill.put("usage", sample(
                "available" to true, "status" to "active", "plan_name" to name, "renews_at" to cycle,
                "total_spendable_display" to if (later) "$41.75" else "$42.75",
                "plan_bar" to sample("remaining_display" to if (later) "$29.25" else "$30.25",
                    "total_display" to "$50", "spent_display" to if (later) "$20.75" else "$19.75"),
                "topup_bar" to sample("remaining_display" to "$12.50"),
            ))
            bill.put("auto_reload", sample("enabled" to true, "reload_to_display" to "$25", "threshold_display" to "$5"))
            bill.put("monthly_cap", sample("spent_display" to "$25", "limit_display" to "$60"))
            bill.put("invoices", samples(
                sample("date_display" to day(-18), "amount_display" to "$50", "status" to "paid"),
                sample("date_display" to day(-48), "amount_display" to "$50", "status" to "paid"),
            ))
        } else {
            bill.put("auto_reload", sample("enabled" to false))
            tier.put("cancellation_effective_at", cycle).put("monthly_credits", "100").put("credits_remaining", "24")
        }
        val sub = sample(
            "logged_in" to true, "org_name" to org, "paid_plan" to true, "context" to if (studio) "team" else "personal",
            "current" to tier, "tiers" to samples(sample("name" to name, "is_current" to true,
                "dollars_per_month_display" to if (studio) "$50" else if (ivy) "$30" else "$10")),
        )
        return accountView(BillingRead(bill), BillingRead(sub))
    }

    private fun window(label: String, used: Number, time: Long, modelOnly: Boolean = false) = sample(
        "label" to label, "used_percent" to used, "resets_at" to iso(time),
        "scope" to if (modelOnly) "model" else "account",
    )

    fun providers(): BillingRead<ProviderCatalog> {
        if (offline) return BillingRead(issue = BillingIssue.Offline)
        val claude = sample(
            "slug" to "anthropic", "name" to "Claude", "authenticated" to true,
            "usage" to sample("accounts" to samples(
                sample("state" to "ready", "label" to "Studio", "windows" to samples(
                    window("Session", if (later) 48 else 43, 2 * hour),
                    window("Weekly", 29, 4 * DAY_MS),
                    window("Opus week", 94, 4 * DAY_MS, modelOnly = true))),
                sample("state" to "limited", "label" to "Research", "resets_at" to iso(hour),
                    "windows" to samples(window("Session", 100, hour), window("Weekly", 46, DAY_MS))),
            )),
        )
        val codex = sample(
            "slug" to "openai-codex", "name" to "Codex", "authenticated" to true,
            "usage" to sample(
                "precision" to 1, "windows" to samples(window("Session", 18.5, hour), window("Weekly", 76.2, 3 * DAY_MS)),
                "model_shares" to samples(
                    sample("model_id" to "Cedar", "percent" to 65), sample("model_id" to "Maple", "percent" to 35),
                ),
            ),
        )
        val simple = sample("slug" to "openrouter", "name" to "OpenRouter", "authenticated" to true)
        val providers = when (bot) {
            BillingBot.Otto -> samples(codex, claude, simple)
            BillingBot.Ivy -> samples(codex, sample("name" to "Nous", "slug" to "nous", "plan_usage" to ivyPlan()))
            BillingBot.Herald -> samples(claude, simple)
            BillingBot.Wren -> samples(simple, sample("slug" to "local", "name" to "Local", "authenticated" to true))
            BillingBot.Juno -> samples(codex)
        }
        val current = when (bot) {
            BillingBot.Otto, BillingBot.Herald -> "anthropic"
            BillingBot.Ivy -> "nous"
            BillingBot.Wren -> "local"
            BillingBot.Juno -> "openai-codex"
        }
        return BillingRead(requireNotNull(parseCatalog(sample("providers" to providers, "provider" to current))))
    }

    fun cloud(): BillingRead<CloudSnapshot> {
        if (offline) return BillingRead(issue = BillingIssue.Offline)
        if (bot == BillingBot.Wren) return BillingRead(issue = BillingIssue.Unsupported)
        val machines = when (bot) {
            BillingBot.Otto -> samples(
                sample("id" to "one", "name" to "Workshop", "status" to "running", "health" to "healthy",
                    "size" to sample("key" to "Pro", "cpus" to 4, "memoryMb" to 4096, "diskGb" to 25)),
                sample("id" to "two", "name" to "Archive", "status" to "sleeping", "plan" to "Starter"),
            )
            BillingBot.Ivy -> samples(sample("id" to "desk", "name" to "Proof desk", "status" to "paused", "tier" to "Standard"))
            else -> samples()
        }
        return BillingRead(requireNotNull(parseCloud(sample(
            "logged_in" to (bot != BillingBot.Herald), "stale" to (bot == BillingBot.Ivy), "machines" to machines,
        ))))
    }
}
