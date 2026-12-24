package com.hqbot.android.services

import java.net.URLDecoder
import org.json.JSONObject

/** An in-memory gateway for the same readers, validation, review and write paths
 * as a live connection. No HqApi, HTTP, credential, sign-in or persistence fallback. */
internal class FictionalServices(profiles: List<String> = listOf("default"), private val initial: String = "default") {
    private val bots = (profiles + initial).filter(::botId).distinct().associateWith { DemoBot(it) }
    private val nous = DemoNous()
    private val shared = mutableSetOf(initial)
    private val accounts = mutableMapOf(
        "papertrail_demo" to listOf(LinkedAccount("notebook", "studio", "ACTIVE", "2026-05-14"),
            LinkedAccount("planning", "planning", "ACTIVE", "2026-06-18")),
        "lookout_demo" to listOf(LinkedAccount("lookout", "weekly", "EXPIRED", "2026-04-11")),
    )
    private val apps = listOf(
        Triple("papertrail_demo", "Paper Meadow", "Shared notebooks and project outlines."),
        Triple("lookout_demo", "Lookout Post", "Collect weekly team updates."),
        Triple("gmail", "Orchard Mail", "Sort a fictional project inbox."),
        Triple("googlecalendar", "Garden Calendar", "Plan a team work session."),
        Triple("github", "Garden Forge", "Review changes in the sample workshop."),
        Triple("slack", "Porch Chat", "Catch up on sample conversations."),
        Triple("googledrive", "Cloud Cabin", "Browse your team’s sample folders."),
        Triple("notion", "Field Notes", "Organize project notes by topic."),
        Triple("trello", "Woodland Tasks", "Review the next steps on a sample board."),
        Triple("hubspot", "Sunrise Studio", "Group leads by project."),
    )
    init { if (initial in bots) setGrant(initial, true) }

    fun listings(kind: AddonKind) = sampleListings.filter { it.kind == kind }
    fun grants(profiles: List<String>): List<BotGrant> = profiles.map { bot ->
        BotGrant(bot, when { bot !in bots -> "unavailable"; bot in shared -> "on"; else -> "off" })
    }
    fun setGrant(bot: String, allow: Boolean) {
        val data = bots[bot] ?: problem(CHANGED)
        if (allow) {
            shared.add(bot)
            data.servers["composio"] = sampleServer("composio", "Connected project apps")
        } else {
            shared.remove(bot)
            data.servers.remove("composio")
        }
    }
    fun toolkits(search: String, slugs: List<String>, connected: Boolean): ToolkitPage {
        val rows = apps.filter { (slug, name, detail) ->
            matches(search, name, detail, slug) && (slugs.isEmpty() || slug in slugs) &&
                (!connected || accounts[slug].orEmpty().isNotEmpty())
        }.map { (slug, name, detail) ->
            ComposioApp(slug, name, detail, accounts[slug]?.firstOrNull()?.state.orEmpty(), false, false)
        }
        return ToolkitPage(rows, "")
    }
    fun composioAccounts(slug: String) = accounts[slug].orEmpty().toList()
    fun changeComposioAccount(slug: String, item: LinkedAccount, alias: String?) {
        val rows = composioAccounts(slug)
        insist(item in rows, CHANGED)
        accounts[slug] = rows.mapNotNull { if (it != item) it else alias?.let { text -> item.copy(alias = text) } }
    }

    fun rpc(target: String, method: String, params: JSONObject): JSONObject {
        val bot = bots[target] ?: problem(CHANGED)
        insist(!params.has("password") && !params.has("secret") && !params.has("bearer_token"))
        val result = when {
            method == "profiles.list" -> obj("install_id" to "garden-workshop", "profiles" to (bots.keys + "default").distinct().map { name ->
                obj("name" to name, "ui_meta" to if (name == "default") obj("dispatch-composio" to
                    ProjectRecord("garden", "spring-project", false).wire()) else obj())
            })
            method.startsWith("connectors.") -> nous.rpc(method, params)
            method.startsWith("vault.") -> bot.vault(method, params)
            method == "plugins.manage" -> bot.plugins(params)
            method.startsWith("mcp.servers.") -> bot.mcp(method, params)
            else -> demoUnavailable()
        }
        return JSONObject(result.toString())
    }

    fun request(target: String, path: String, method: String, body: JSONObject?): JSONObject {
        val bot = bots[target] ?: problem(CHANGED)
        val input = body ?: obj()
        insist(listOf("secret", "password", "api_key", "bearer_token", "value").none(input::has))
        val route = path.substringBefore('?')
        val params = path.substringAfter('?', "").split('&').filter { '=' in it }.associate {
            it.substringBefore('=') to URLDecoder.decode(it.substringAfter('='), "UTF-8")
        }
        val result = when {
            route.startsWith("/api/skills") -> bot.skills(route, input, params)
            route.startsWith("/api/tools/") -> bot.tools(route, input, params)
            route.startsWith("/api/actions/") -> obj("running" to false, "exit_code" to 0, "lines" to emptyList<String>())
            route == "/api/analytics/usage" -> obj("tools" to listOf(obj("tool" to "search_notes", "count" to 18),
                obj("tool" to "open_note", "count" to 7), obj("tool" to "find_pages", "count" to 11)))
            route.startsWith("/api/mcp/") -> bot.mcpHttp(route, input)
            route == "/api/plugins/hermes-hq-push/status" -> obj("toolPermissions" to true, "toolPermissionsAsk" to true)
            route.startsWith("/api/messaging/") || route.startsWith(PAIRING) -> bot.messaging(route, method, input)
            route.startsWith(HOOKS) -> bot.webhooks(route, method, input)
            route.startsWith("/api/model/") || route.startsWith("/api/providers/") || route.startsWith(POOL) ->
                bot.providers(route, method, input)
            route.startsWith(CONFIG) -> bot.config(route, method, input)
            route == "/api/profiles/${segment(target)}/soul" -> {
                if (method == "PUT") bot.instructions = input.raw("content")
                obj("exists" to true, "content" to bot.instructions, "ok" to true)
            }
            route == "/api/env" && method == "GET" -> obj(
                "MEADOW_API_KEY" to obj("category" to "provider", "provider" to "meadow", "provider_label" to "Meadow AI",
                    "is_set" to false, "description" to "For a connected Meadow account."),
                "LOOKOUT_API_KEY" to obj("category" to "tool", "is_set" to false, "description" to "For the Lookout search tool."))
            else -> demoUnavailable()
        }
        return JSONObject(result.toString())
    }
}

internal fun demoUnavailable(): Nothing = problem("This action needs a connected gateway. No live request was sent.")
internal fun demoOk() = obj("ok" to true)
internal fun demoMerge(target: JSONObject, changes: JSONObject) {
    for (key in changes.namesList()) {
        val next = changes.optJSONObject(key)
        val prior = target.optJSONObject(key)
        if (next != null && prior != null) demoMerge(prior, next) else target.put(key, changes.opt(key))
    }
}

private class DemoNous {
    private val catalog = listOf(
        obj("slug" to "postbox", "name" to "Postbox Studio", "description" to "Find announcements and draft team replies.", "category" to "Messages"),
        obj("slug" to "woodland", "name" to "Woodland Board", "description" to "Manage project cards and due dates.", "category" to "Planning"),
        obj("slug" to "sunrise", "name" to "Sunrise Calendar", "description" to "Review shared schedules.", "category" to "Planning"))
    private val accounts = mutableListOf(
        obj("connector" to "postbox", "connection_id" to "studio", "alias" to "studio", "status" to "active"),
        obj("connector" to "woodland", "connection_id" to "workshop", "alias" to "workshop", "status" to "active"))
    private var revision = 1
    private val off = mutableSetOf<String>()
    private val disabled = obj("postbox" to listOf("send_draft"))
    fun rpc(method: String, params: JSONObject): JSONObject {
        val id = params.id("connection_id")
        return when (method) {
            "connectors.catalog" -> obj("connectors" to catalog)
            "connectors.list" -> obj("available" to true, "connectors" to catalog.map { row ->
                val slug = row.id("slug")
                val linked = accounts.any { it.id("connector") == slug }
                obj("connector" to slug, "enabled" to (slug !in off), "connected" to linked, "connection_status" to if (linked) "active" else "inactive")
            })
            "connectors.accounts" -> obj("accounts" to accounts)
            "connectors.accounts.rename", "connectors.accounts.remove" -> {
                val row = accounts.single { it.id("connection_id") == id }
                if (method.endsWith("remove")) {
                    accounts.remove(row)
                    row.put("status", "removed")
                } else row.put("alias", params.id("alias"))
            }
            "connectors.tools" -> obj("connector" to params.id("slug"), "tools" to listOf(
                obj("slug" to "find", "name" to "Find items", "description" to "Search titles in this workspace.", "facet" to "read"),
                obj("slug" to "send_draft", "name" to "Share a draft", "description" to "Send a reviewed draft to collaborators.", "facet" to "write")))
            "connectors.policy.get" -> obj("layers" to listOf(obj("kind" to "member", "revision" to revision.toString(),
                "body" to obj("mode" to "deny", "disabled_connectors" to off, "tools" to disabled))))
            "connectors.policy.set" -> {
                insist(params.id("expected_revision") == revision.toString(), CHANGED)
                val change = params.nested("change")
                val slug = change.id("connector")
                if (change.id("type") == "connector") {
                    if (change.flag("enabled")) off.remove(slug) else off.add(slug)
                } else disabled.put(slug, change.getJSONArray("disabled_tools"))
                revision++
                obj("revision" to revision.toString())
            }
            else -> demoUnavailable()
        }
    }
}
