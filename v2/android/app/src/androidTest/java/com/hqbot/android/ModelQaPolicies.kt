package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

/** Expected wire representations are independent of the production policy parsers and encoders. */
internal class ModelQaPolicies(private val catalog: ModelQaCatalog) {
    private val retained = modelQaPick("cove", "fern").put("routing", obj("lane" to "east", "weight" to 3))
    private val config = obj("model_context_length" to 0, "compression" to obj("threshold" to .7),
        "fallback_providers" to JSONArray().put(retained), "fallback_model" to "loom:linen",
        "delegation" to obj("backend" to "default", "max_concurrent_children" to 4,
            "max_spawn_depth" to 2, "other_limit" to 8))
    private val delegation get() = config.getJSONObject("delegation")
    private var map = obj("options" to JSONArray(), "edition" to "paper")
    private var preset: JSONObject? = null
    private var active = ""
    var wrongOwner = false
    var backendAvailable = true

    fun changeWindow() { config.put("model_context_length", 96000) }

    fun read(path: String, owner: String): JSONObject {
        if (owner == "ivy") return when (path) {
            "/api/config" -> obj("profile" to "ivy", "model_context_length" to 0)
            "/api/model/info" -> catalog.ivy.copyObject().put("profile", "ivy")
                .put("auto_context_length", 400000).put("config_context_length", 0)
            else -> error("Unexpected Ivy policy read")
        }
        require(owner == "default")
        return when (path) {
            "/api/config" -> config.copyObject().put("profile", if (wrongOwner) "ivy" else owner)
            "/api/model/info" -> catalog.main.copyObject().put("profile", owner)
                .put("auto_context_length", 128000).put("config_context_length", config.getInt("model_context_length"))
            "/api/model/auxiliary" -> catalog.helpers().put("profile", owner)
            "/api/model/moa" -> catalog.mixture
            "/api/delegation/routing" -> obj("profile" to owner, "model_map" to map,
                "configured" to delegation.getString("backend"), "backends" to JSONArray().put(
                    obj("name" to "model_map", "label" to "Model routes", "available" to backendAvailable,
                        "reason" to "The sample router is offline.")))
            "/api/plugins/advanced-delegation/presets" -> obj("profile" to owner, "active" to active,
                "names" to if (preset == null) JSONArray() else JSONArray().put("PrintDesk"))
            else -> error("Unexpected policy read")
        }
    }

    fun writeConfig(action: String, body: JSONObject) {
        val change = when (action) {
            "limit", "unapplied limit" -> obj("model_context_length" to 200000)
            "automatic" -> obj("model_context_length" to 0)
            "children" -> obj("delegation" to obj("max_concurrent_children" to 3, "max_spawn_depth" to 4,
                "inherit_mcp_toolsets" to false))
            "combine", "shorten" -> {
                val list = JSONArray().put(retained).put(modelQaPick("loom", "weave"))
                if (action == "combine") list.put("loom:linen")
                obj("fallback_providers" to list.put(modelQaPick("cove", "grove")))
            }
            else -> error("Unexpected config change")
        }
        val expected = obj("config" to change)
        if (action == "combine") expected.put("unset", JSONArray().put(JSONArray().put("fallback_model")))
        modelQaExact(body, expected)
        if (action == "unapplied limit") return
        if (action == "combine") config.remove("fallback_model")
        if (action == "children") {
            val limits = change.getJSONObject("delegation")
            for (key in limits.keys()) delegation.put(key, limits.get(key))
        } else for (key in change.keys()) config.put(key, change.get(key))
    }

    fun writeVision(action: String, body: JSONObject): JSONObject {
        val selected = if (action == "inherit") modelQaPick("main", "") else modelQaPick("loom", "weave")
        modelQaExact(body, selected.copyObject().put("task", "vision").put("scope", "auxiliary")
            .put("base_url", "").put("reasoning_effort", JSONObject.NULL)
            .put("confirm_expensive_model", action == "accept"))
        if (action == "quote") return obj("profile" to "default", "confirm_required" to true,
            "ok" to false, "confirm_message" to "Weave costs more for exhibit photos.")
        catalog.vision = selected
        return obj("ok" to true, "profile" to "default")
    }

    fun writeMixture(action: String, body: JSONObject) {
        val expected = catalog.mixtureDocument(copied = true, removeOld = action == "retire")
        modelQaExact(body, expected)
        catalog.mixture = expected
    }

    fun setBackend(action: String, body: JSONObject) {
        val name = if (action == "route backend") "model_map" else "default"
        require(name == "default" || backendAvailable)
        modelQaExact(body, obj("backend" to name))
        delegation.put("backend", name)
    }

    fun writeRoutes(action: String, body: JSONObject) {
        require(delegation.getString("backend") == "default")
        val ink = modelQaPick("cove", "grove").put("name", "ink").put("description", "Draft exhibit cards.")
            .put("service_tier", "fast").put("reasoning_effort", "high")
            .put("fallback_providers", JSONArray().put(modelQaPick("loom", "weave")))
        val options = JSONArray().put(ink)
        if (action == "two routes") options.put(modelQaPick("cove", "fern").put("name", "paper")
            .put("description", "Check printed labels."))
        val expected = obj("options" to options, "default" to "ink", "edition" to "paper")
        modelQaExact(body, expected)
        map = expected
        active = ""
    }

    fun writePreset(action: String, body: JSONObject) {
        if (action == "store preset") {
            modelQaExact(body, obj("action" to "save", "name" to "PrintDesk", "overwrite" to false))
            require(preset == null && map.getJSONArray("options").length() == 2)
            preset = map.copyObject()
        } else {
            modelQaExact(body, obj("action" to "use", "name" to "PrintDesk"))
            require(active.isEmpty() && map.getJSONArray("options").length() == 1)
            map = checkNotNull(preset).copyObject()
        }
        active = "PrintDesk"
    }
}
