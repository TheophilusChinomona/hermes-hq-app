package com.hqbot.android

import okhttp3.mockwebserver.MockResponse
import org.json.JSONArray
import org.json.JSONObject

/** Independent copies with the same display names exercise the profile boundary at every
 * read, review and write. The gateway commits hub actions only on their final status poll. */
internal class MarketQaAddons(private val gate: MarketQaGateway) {
    private val scenario = gate.scenario
    private val bot get() = gate.bot
    private val catalog = scenario == MarketQaCase.CATALOG_SKILL || scenario == MarketQaCase.CATALOG_PLUGIN
    private val lifecycle = scenario == MarketQaCase.SKILL_LIFECYCLE
    private val update = scenario == MarketQaCase.PLUGIN_UPDATE

    private data class Skill(var locked: Boolean = false, var enabled: Boolean = true)
    private val skills = mutableMapOf("default" to Skill()).apply { if (lifecycle) put("ivy", Skill()) }
    private var protectionAttempts = 0
    private var actionNumber = 0
    private var activeAction: String? = null
    private var polled = false

    private data class Plugin(
        var current: Boolean = false,
        var available: Boolean = false,
        var caption: String = "Short title",
        var automatic: Boolean = false
    )

    private val plugins = mutableMapOf<String, Plugin>().apply {
        if (update) {
            put("default", Plugin())
            put("ivy", Plugin())
        }
    }
    private val installed = "a".repeat(40)
    private val latest = "b".repeat(40)
    private var inspections = 0
    private var updateAttempts = 0

    fun verify() {
        check(activeAction == null && skills["default"] == Skill())
        when (scenario) {
            MarketQaCase.CATALOG_SKILL -> {
                check(inspections == 1 && plugins.isEmpty() && gate.count("inspect") == 1)
                check(actionNumber == 2 && skills["ivy"] == Skill())
                check(gate.count("instructions:default") == 1 && gate.count("instructions:ivy") == 1)
            }
            MarketQaCase.CATALOG_PLUGIN -> {
                check(inspections == 4 && gate.count("install plugin") == 1)
                check(plugins == mapOf("ivy" to Plugin(current = true)))
                check(gate.count("plugins:default") >= 2)
            }
            MarketQaCase.SKILL_LIFECYCLE -> {
                check(protectionAttempts == 2 && gate.count("unlock") == 1 && gate.count("disable") == 1)
                check(actionNumber == 1 && "ivy" !in skills && gate.count("instructions:ivy") == 1)
            }
            MarketQaCase.PLUGIN_UPDATE -> {
                check(plugins["default"] == Plugin() && updateAttempts == 3 && gate.count("settings") == 1)
                check(plugins["ivy"] == Plugin(current = true, caption = "Gallery title", automatic = true))
            }
            else -> error("Not an add-on case")
        }
    }

    fun http(call: MarketQaHttp): MockResponse {
        require(catalog || lifecycle || update)
        return when (call.path) {
            "/api/tools/toolsets" -> {
                require(lifecycle || update)
                call.read(bot)
                marketQaReply(obj("items" to JSONArray().put(obj("name" to "paper", "label" to "Paper tools for @$bot",
                    "enabled" to true, "tools" to JSONArray()))))
            }
            "/api/skills" -> {
                call.read(bot)
                gate.saw("skills:$bot")
                val rows = JSONArray()
                skills[bot]?.let { skill ->
                    rows.put(obj("name" to "Paper folds", "description" to "Sample folding guide for @$bot.",
                        "category" to "Printmaking", "locked" to skill.locked, "enabled" to skill.enabled,
                        "provenance" to "hub", "usage" to 4))
                }
                marketQaReply(obj("items" to rows))
            }
            "/api/skills/content" -> {
                call.read(bot, "name" to "Paper folds")
                require(bot in skills)
                gate.saw("instructions:$bot", reviewed = true)
                val detail = if (bot == "default") "Maple’s sample uses linen." else "Ivy’s sample uses cotton."
                marketQaReply(obj("content" to "Fold along the grain. $detail"))
            }
            "/api/skills/lock" -> {
                require(lifecycle && bot == "ivy")
                val skill = skills.getValue(bot)
                val lock = !skill.locked
                call.write(bot, "PUT", obj("name" to "Paper folds", "locked" to lock))
                gate.saw(if (lock) "lock" else "unlock", reviewed = true)
                // First reply acknowledges a request without persisting the lock. The UI
                // must check a fresh list before announcing that protection was applied.
                if (!lock || ++protectionAttempts > 1) skill.locked = lock
                marketQaReply(obj("ok" to true))
            }
            "/api/skills/toggle" -> {
                require(lifecycle && bot == "ivy")
                val skill = skills.getValue(bot)
                require(skill.enabled && skill.locked)
                call.write(bot, "PUT", obj("name" to "Paper folds", "enabled" to false))
                gate.saw("disable", reviewed = true)
                skill.enabled = false
                marketQaReply(obj("ok" to true))
            }
            "/api/skills/hub/install", "/api/skills/hub/uninstall" -> startAction(call)
            else -> poll(call)
        }
    }

    private fun startAction(call: MarketQaHttp): MockResponse {
        require(bot == "ivy" && activeAction == null)
        if (lifecycle) {
            require(call.path.endsWith("/uninstall") && skills[bot] == Skill(enabled = false))
            call.write(bot, "POST", obj("name" to "Paper folds"))
            gate.saw("uninstall", reviewed = true)
        } else {
            require(scenario == MarketQaCase.CATALOG_SKILL && call.path.endsWith("/install") && bot !in skills)
            call.write(bot, "POST", obj("identifier" to "atelier/paper-folds"))
            gate.saw("install skill", reviewed = true)
        }
        activeAction = "paper-$bot-${++actionNumber}"
        polled = false
        return marketQaReply(obj("ok" to true, "name" to activeAction))
    }

    private fun poll(call: MarketQaHttp): MockResponse {
        val name = checkNotNull(activeAction)
        require(bot == "ivy" && call.path == "/api/actions/$name/status")
        call.read(bot, "lines" to "200")
        if (!polled) {
            polled = true
            gate.saw("running", reviewed = true)
            return marketQaReply(obj("name" to name, "running" to true))
        }
        activeAction = null
        val blocked = !lifecycle && actionNumber == 1
        gate.saw(if (blocked) "blocked" else "finished", reviewed = true)
        if (lifecycle) skills.remove(bot)
        else if (!blocked) skills[bot] = Skill()
        val lines = JSONArray()
        if (blocked) lines.put("Installation blocked by the sample policy")
        return marketQaReply(obj("name" to name, "running" to false, "exit_code" to if (blocked) 1 else 0,
            "lines" to lines))
    }

    private fun pluginRow(plugin: Plugin): JSONObject {
        val version = if (plugin.current) "2.0" else "1.0"
        val caption = obj("key" to "caption", "label" to "Print caption", "type" to "string", "value" to plugin.caption)
        return obj("name" to "paper-loom", "key" to "installed-loom-$bot", "source" to "catalog",
            "catalog_name" to "paper-loom", "description" to "Sample print titles for @$bot.",
            "version" to version, "installed_sha" to if (plugin.current) latest else installed,
            "catalog_sha" to if (plugin.available || plugin.current) latest else installed,
            "catalog_version" to if (plugin.available) "2.0" else version, "update_available" to plugin.available,
            "enabled" to true, "settings_schema" to JSONArray().put(caption))
    }

    fun rpc(input: JSONObject): JSONObject {
        require(catalog || update)
        val action = input.getString("action")
        fun exact(vararg more: Pair<String, Any>) {
            marketQaExact(input, obj("action" to action, "profile" to bot, *more))
        }
        if (action == "list") {
            exact()
            gate.saw("plugins:$bot")
            val rows = JSONArray()
            plugins[bot]?.let { rows.put(pluginRow(it)) }
            return obj("plugins" to rows)
        }
        if (action == "inspect") {
            require(catalog && bot !in plugins)
            require(bot == if (scenario == MarketQaCase.CATALOG_SKILL) "default" else "ivy")
            exact("catalog_name" to "paper-loom")
            gate.saw("inspect", reviewed = true)
            // Between the first inspection and confirmation the published commit changes.
            val sha = if (++inspections == 1) installed else latest
            return obj("ok" to true, "agent" to true, "sha" to sha, "capabilities" to obj(
                "declared" to JSONArray().put("list_prints"), "hash" to "sample-loom-$sha",
                "descriptions" to obj("list_prints" to "Read print titles.")))
        }
        if (action == "install") {
            require(scenario == MarketQaCase.CATALOG_PLUGIN && bot == "ivy" && bot !in plugins && inspections == 4)
            exact("catalog_name" to "paper-loom", "enable" to true, "inspected_sha" to latest,
                "capability_consent" to obj("sha" to latest, "hash" to "sample-loom-$latest"))
            gate.saw("install plugin", reviewed = true)
            plugins[bot] = Plugin(current = true)
            return obj("ok" to true)
        }
        require(update && bot == "ivy")
        val plugin = plugins.getValue(bot)
        return when (action) {
            "auto_update" -> {
                if (input.has("enable")) {
                    exact("enable" to true)
                    require(!plugin.automatic)
                    gate.saw("enable automatic", reviewed = true)
                    plugin.automatic = true
                } else {
                    exact()
                    gate.saw("automatic")
                }
                obj("auto_apply" to plugin.automatic, "check_hours" to 12)
            }
            "check" -> {
                exact()
                require(!plugin.current && !plugin.available)
                gate.saw("check", reviewed = true)
                plugin.available = true
                obj("check_results" to JSONArray().put(obj("name" to "paper-loom", "current" to "1.0",
                    "latest" to "2.0", "update_available" to true)))
            }
            "update" -> {
                require(plugin.available && !plugin.current)
                if (++updateAttempts < 3) {
                    exact("name" to "paper-loom")
                    gate.saw("ask consent", reviewed = true)
                    obj("ok" to false, "consent_required" to true, "sha" to if (updateAttempts == 1) installed else latest,
                        "delta_lines" to JSONArray().put("Read paper dimensions"))
                } else {
                    exact("name" to "paper-loom", "accept_capabilities" to true)
                    gate.saw("update", reviewed = true)
                    plugin.current = true
                    plugin.available = false
                    obj("ok" to true, "restart_required" to true, "gateway_reloaded" to false)
                }
            }
            "settings" -> {
                require(plugin.current && plugin.caption == "Short title")
                exact("key" to "installed-loom-ivy", "values" to obj("caption" to "Gallery title"))
                gate.saw("settings", reviewed = true)
                plugin.caption = "Gallery title"
                obj("ok" to true)
            }
            else -> error("Unexpected plugin action")
        }
    }
}
