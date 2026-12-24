package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

/** The primary profile owns the shared documents. Scheduler rows are scoped independently. */
internal class ModelQaDocuments {
    private val menus = "hermes-hq-sync.providers"
    private val settings = "hermes-hq-sync.settings"
    private val pins = "hermes-hq-sync.pins"
    private val revisions = obj(menus to 13, settings to 26, pins to 37)
    private val clock = 1_800_000_000_000.25
    private val metadata = obj(
        menus to envelope(obj("models" to obj("loom::linen" to "Cloth"), "layout" to "compact")),
        settings to envelope(obj(
            "hqn.appearance" to entry(obj("s" to "dark")),
            tile("overrides") to entry(obj("o" to obj("ivy|proof" to typed("loom", "spindle")))),
            tile("applied") to entry(obj("o" to obj("ivy|proof" to typed("loom", "spindle")))))),
        pins to envelope(obj("pins" to JSONArray()
            .put(pin("press", "Maple print", "default"))
            .put(pin("duplicate", "Also Maple", "default"))
            .put(pin("thread", "Ivy print", "ivy")))))
    private val jobs = mapOf(
        "default" to job("default"),
        "ivy" to job("ivy").put("provider", "loom").put("model", "spindle"))
    var versioned = true
    var servingJobs = false

    private fun envelope(data: JSONObject) =
        obj("v" to 1, "at" to clock, "by" to "Sample tablet", "format" to "paper", "data" to data)
    private fun entry(value: JSONObject, at: Number = clock) = obj("v" to value, "at" to at)
    private fun tile(name: String) = "hq.tileModels.$name|{account}"
    private fun typed(provider: String, model: String) =
        obj("o" to obj("provider" to obj("s" to provider), "model" to obj("s" to model)))
    private fun pin(id: String, title: String, profile: String) = obj("kind" to "file", "id" to id,
        "title" to title, "profile" to profile, "jobId" to "proof", "value" to "$id.html")
    private fun job(profile: String) = obj("id" to "proof", "profile" to profile, "state" to "scheduled",
        "enabled" to true, "prompt" to "Summarize the sample print.", "fallback_providers" to JSONArray())

    fun attach(profile: JSONObject): JSONObject {
        profile.put("ui_meta", metadata.copyObject())
        if (versioned) profile.put("ui_meta_revisions", revisions.copyObject())
        else profile.remove("ui_meta_revisions")
        return profile
    }

    fun movePin() {
        // A new revision with identical links must invalidate a review, too.
        revisions.put(pins, revisions.getInt(pins) + 1)
    }

    fun list(profile: String) = obj("profile" to profile, "jobs" to JSONArray().put(jobs.getValue(profile))
        .put(job(profile).put("id", "unlinked")))

    fun updateJob(profile: String, operation: String, body: JSONObject): JSONObject {
        val row = jobs.getValue(profile)
        if (operation == "models") {
            val update = if (profile == "default") modelQaPick("cove", "grove") else obj()
            update.put("fallback_providers", JSONArray().put(modelQaPick("loom", "weave")))
            modelQaExact(body, obj("updates" to update))
            for (key in update.keys()) row.put(key, update.get(key))
        } else {
            modelQaExact(body, obj())
            require(operation in setOf("pause", "resume"))
            val pause = operation == "pause"
            require(row.getBoolean("enabled") == pause)
            row.put("enabled", !pause).put("state", if (pause) "paused" else "scheduled")
        }
        return row
    }

    private fun tileChoices(data: JSONObject, at: Long) {
        val primary = typed("cove", "grove")
        val backup = typed("loom", "weave")
        val owners = obj("default|proof" to primary.copyObject(), "ivy|proof" to typed("loom", "spindle"))
        for (profile in jobs.keys) {
            val row = jobs.getValue(profile)
            require(row.text("model") == if (profile == "default") "grove" else "spindle")
            modelQaExact(row.getJSONArray("fallback_providers"), JSONArray().put(modelQaPick("loom", "weave")))
            owners.getJSONObject("$profile|proof").getJSONObject("o").put("fallback", backup)
        }
        data.put(tile("default"), entry(primary, at)).put(tile("fallback"), entry(backup, at))
            .put(tile("applied"), entry(obj("o" to owners), at))
    }

    fun configure(action: String, input: JSONObject): JSONObject {
        require(versioned)
        val key = if (action == "tile choices") settings else menus
        val previous = metadata.getJSONObject(key)
        val current = revisions.getLong(key)
        val at = input.getJSONObject("ui_meta").getJSONObject(key).getLong("at")
        require(at > previous.getDouble("at"))
        val expected = previous.copyObject().put("at", at).put("by", "HQ on Android")
        val data = expected.getJSONObject("data")
        if (key == settings) tileChoices(data, at) else {
            data.put("providers", obj("cove" to "Paper Studio"))
            data.getJSONObject("models").put("cove::grove", "Paper sketch")
            data.put("hidden", JSONArray(listOf("cove::cedar", "cove::shale")))
        }
        modelQaExact(input, obj("name" to "default", "ui_meta" to obj(key to expected),
            "ui_meta_expected_revisions" to obj(key to current)))
        revisions.put(key, current + 1)
        if (action == "menu conflict") {
            // The other device won between preflight and compare-and-set.
            previous.put("at", at).getJSONObject("data").put("layout", "spacious")
                .getJSONObject("models").put("loom::weave", "Silk")
            return obj("applied" to obj("ui_meta" to false, "ui_meta_conflicts" to obj(key to true)))
        }
        metadata.put(key, expected)
        return obj("ok" to true, "name" to "default", "applied" to obj("ui_meta" to true))
    }
}
