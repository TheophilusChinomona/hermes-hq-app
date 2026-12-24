package com.hqbot.android.prices

import java.time.Instant
import org.json.JSONArray
import org.json.JSONObject

internal enum class PriceBot {
    Otto, Ivy, Herald, Wren, Juno;

    companion object {
        fun forProfile(profile: String): PriceBot = entries.firstOrNull {
            it.name.equals(profile, ignoreCase = true)
        } ?: Otto
    }
}

private fun fields(vararg pairs: Pair<String, Any>): JSONObject = JSONObject().apply {
    pairs.forEach { (name, value) -> put(name, value) }
}
private fun array(vararg items: Any) = JSONArray().apply { items.forEach { put(it) } }

/** Fiction only. Use the same wire types and parser as a gateway response. */
internal fun demoPrices(bot: PriceBot, now: Long, revision: Int): JSONObject {
    val later = revision % 2 != 0
    fun after(hours: Int) = now + hours * 3_600_000L
    fun iso(hours: Int) = Instant.ofEpochMilli(after(hours)).toString()
    fun gauge(label: String, left: Double, hours: Int) = fields(
        "label" to label, "left_fraction" to left, "resets_at_ms" to after(hours), "style" to "bar",
        "scope" to if (label == "top_tier") "top_tier" else "all",
    )
    fun window(title: String, used: Double, hours: Int, model: Boolean = false) = fields(
        "label" to title, "used_percent" to used, "resets_at" to iso(hours),
        "scope" to if (model) "model" else "account",
    )
    fun prices(input: String, output: String, cache: String = "") =
        fields("input" to input, "output" to output, "cache" to cache, "free" to false)
    fun provider(name: String, vararg ids: String) = fields(
        "slug" to name.lowercase(), "name" to name, "authenticated" to true, "models" to array(*ids),
        "capabilities" to JSONObject().apply {
            ids.forEachIndexed { index, id -> put(id, fields("context_window" to (64_000 * (index + 1)))) }
        },
    )

    val ivy = bot == PriceBot.Ivy
    val plan = fields(
        "kind" to "usage_window", "plan" to if (ivy) "Plus" else "Studio",
        "credits_pay" to ivy, "subscription_model_ids" to array("sprout"),
        "gauges" to array(
            gauge("day", if (later) 0.58 else 0.62, 9),
            gauge("week", if (ivy) 0.34 else 0.47, 96),
            gauge("top_tier", if (ivy) 0.0 else 0.12, 2),
        ),
    )
    if (bot == PriceBot.Juno) plan.put("paused_reason", "Demo pause")
    val orchard = provider("Orchard", "sprout", "canopy")
        .put("plan_usage", plan)
        .put("pricing", fields("canopy" to prices("$1.25", "$5.00", "$0.12")))
        .put("usage_multipliers", fields("canopy" to 2.5))
        .put("usage_basis", "sprout").put("usage_basis_name", "Sprout")

    val quarry = provider("Quarry", "pebble", "summit")
        .put("pricing", fields("pebble" to prices("$0.15", "$0.60", "$0.015"),
            "summit" to prices("$2.50", "$10.00")))
    when (bot) {
        PriceBot.Herald -> quarry.put("usage", fields("accounts" to array(
            fields("state" to "ready", "label" to "Studio", "windows" to array(
                window("Session", if (later) 48.0 else 43.0, 2), window("Summit week", 94.0, 96, true))),
            fields("state" to "limited", "label" to "Research", "resets_at" to iso(3),
                "windows" to array(window("Session", 100.0, 3))),
            fields("state" to "unknown"),
        )))
        PriceBot.Juno -> quarry.put("usage", fields("on_demand" to true,
            "windows" to array(window("Monthly", 25.4, 144))))
        else -> quarry.put("plan_usage", fields("plan" to "Essentials", "kind" to "usage_window",
            "subscription_model_ids" to array(), "gauges" to array(gauge("month", 0.81, 168))))
    }
    if (ivy) quarry.put("limit", fields("scope" to "models", "models" to fields("summit" to iso(1))))

    val meadow = provider("Meadow", "clover", "reed", "willow", "cedar-mini")
        .put("pricing", fields(
            "clover" to fields("input" to "free", "output" to "free", "free" to true),
            "reed" to prices("$0.00", "$0.40"),
            "cedar-mini" to prices("$0.0042", ""),
        ))
    val providers = when (bot) {
        PriceBot.Herald -> array(quarry, meadow, orchard)
        PriceBot.Wren -> {
            val pending = provider("Harbor", "sail")
            if (revision == 0) pending.put("pricing_pending", true)
            else pending.put("pricing", fields("sail" to prices("$0.00", "$0.00")))
            meadow.put("unavailable_models", array("cedar-mini"))
            array(meadow, pending, quarry, orchard)
        }
        PriceBot.Juno -> array(quarry, orchard, meadow)
        else -> array(orchard, quarry, meadow)
    }
    return fields("providers" to providers)
}
