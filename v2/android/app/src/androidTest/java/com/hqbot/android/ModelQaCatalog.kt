package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

// Only fictional IDs. Matching IDs deliberately recur across profiles, providers and schedules.
internal fun modelQaPick(provider: String, model: String) = obj("provider" to provider, "model" to model)

internal fun modelQaExact(actual: Any?, expected: Any, path: String = "body") {
    when (expected) {
        is JSONObject -> {
            require(actual is JSONObject && actual.length() == expected.length()) { path }
            for (key in expected.keys()) {
                require(actual.has(key)) { "$path.$key" }
                modelQaExact(actual.get(key), expected.get(key), "$path.$key")
            }
        }
        is JSONArray -> {
            require(actual is JSONArray && actual.length() == expected.length()) { path }
            for (i in 0 until expected.length()) modelQaExact(actual.get(i), expected.get(i), "$path[$i]")
        }
        is Number -> require(actual is Number && actual.toDouble() == expected.toDouble()) { path }
        else -> require(actual == expected) { path }
    }
}

internal class ModelQaCatalog {
    var main = modelQaPick("cove", "cedar")
    val ivy = modelQaPick("loom", "spindle")
    var withdrawn = false
    var vision = modelQaPick("main", "")
    var mixture = mixtureDocument(copied = false, removeOld = false)
    val reset = System.currentTimeMillis() + 5 * 3_600_000L

    fun options(profile: String): JSONObject {
        val cove = if (profile == "default") listOf("cedar", "grove", "fern", "shale") else listOf("grove")
        val loom = if (profile == "default") listOf("weave", "linen") else listOf("spindle", "weave")
        val providers = JSONArray()
            .put(provider("cove", "Cove", cove)
                .put("unavailable_models", JSONArray(if (withdrawn) listOf("shale", "grove") else listOf("shale")))
                .put("capabilities", obj(
                    "grove" to obj("reasoning" to true, "reasoning_efforts" to JSONArray(listOf("low", "high")),
                        "fast" to true, "ultrafast" to false),
                    "fern" to obj("reasoning" to false, "fast" to false))))
            .put(provider("loom", "Loom", loom))
        if (profile == "default") {
            val presets = mixture.getJSONObject("presets")
            providers.put(provider("moa", "Mixture of Agents",
                presets.keys().asSequence().filter { presets.getJSONObject(it).getBoolean("enabled") }.sorted().toList()))
        }
        return obj("profile" to profile, "providers" to providers)
    }

    private fun provider(id: String, name: String, models: List<String>) =
        obj("slug" to id, "name" to name, "models" to JSONArray(models), "authenticated" to true)

    fun helpers(): JSONObject {
        val effective = if (vision.text("provider") == "main") main else vision
        return obj("main" to main, "tasks" to JSONArray()
            .put(vision.copyObject().put("task", "vision").put("label", "Vision")
                .put("effective", effective).put("hint", "Read exhibit photographs."))
            .put(modelQaPick("cove", "fern").put("task", "compression").put("label", "Summaries")))
    }

    fun mixtureDocument(copied: Boolean, removeOld: Boolean): JSONObject {
        fun preset(new: Boolean) = obj(
            "enabled" to true, "fanout" to "user_turn", "degraded_reference_policy" to "loud",
            "aggregator" to (if (new) modelQaPick("loom", "weave") else modelQaPick("cove", "cedar")),
            "reference_models" to JSONArray().put(
                (if (new) modelQaPick("cove", "grove") else modelQaPick("cove", "fern"))
                    .put("enabled", true).put("lane", "left")),
            "reference_timeout" to 18, "reference_temperature" to JSONObject.NULL,
            "aggregator_temperature" to JSONObject.NULL)
        val name = if (copied) "paper_pair" else "studio"
        val all = obj()
        if (!removeOld) all.put("studio", preset(false).put("layout", "narrow"))
        if (copied) all.put(name, preset(true).put("layout", "narrow"))
        return preset(copied).put("presets", all).put("default_preset", name).put("active_preset", name)
            .put("edition", "winter")
    }

    fun prices(profile: String, usage: Boolean): JSONObject {
        if (usage) {
            // Usage-only rows cannot change prices or add a choice to the chat menu.
            val window = obj("label" to "Weekly", "scope" to "account", "used_percent" to 27,
                "resets_at" to Instant.ofEpochMilli(reset).toString())
            return obj("profile" to profile, "providers" to JSONArray().put(obj("slug" to "loom",
                "models" to JSONArray().put("extra"), "usage" to obj("windows" to JSONArray().put(window)))))
        }
        fun gauge(label: String, left: Double, offset: Long) = obj(
            "label" to label, "left_fraction" to left, "resets_at_ms" to reset + offset)
        val cove = provider("cove", "Cove", listOf("cedar", "grove", "shale"))
            .put("unavailable_models", JSONArray().put("shale"))
            .put("plan_usage", obj("plan" to "Paper", "kind" to "usage_window",
                "gauges" to JSONArray().put(gauge("week", .36, 0L)).put(gauge("top_tier", .02, 3600000L))
                    .put(gauge("day", .01, -86400000L))))
        val loom = provider("loom", "Loom", listOf("weave", "grove", "linen"))
            .put("pricing", obj("weave" to obj("input" to "0.00", "output" to "0.00", "free" to false),
                "grove" to obj("free" to true)))
            .put("plan_usage", obj("plan" to "Fabric"))
            .put("usage", obj("on_demand" to true))
        return obj("profile" to profile, "providers" to JSONArray().put(cove).put(loom))
    }
}
