package com.hqbot.android

import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

private val searchName = Regex("[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}")
private fun changedSearch(): Nothing = throw GatewayError("The search settings changed. Reload before continuing.", 409)
private fun invalidSearch(): Nothing = throw GatewayError("Check the search provider and limits.")
private fun JSONObject.searchChild(key: String): JSONObject =
    if (isNull(key)) JSONObject() else optJSONObject(key) ?: changedSearch()
private fun JSONObject.searchId(key: String): String? =
    if (isNull(key)) null else (opt(key) as? String)?.takeIf(searchName::matches) ?: changedSearch()

internal data class SearchDefaults(
    val enabled: Boolean, val provider: String?, val results: String, val timeout: String, val cache: String
) {
    fun diff(before: SearchDefaults, installed: Set<String>): List<Pair<String, String>> = buildList {
        if (enabled != before.enabled) add("Search" to if (enabled) "On" else "Off")
        if (provider != before.provider) {
            if (provider != null && (!searchName.matches(provider) || provider !in installed)) invalidSearch()
            add("Provider" to (provider ?: "Automatic"))
        }
        fun number(label: String, current: String, old: String, range: IntRange) {
            if (current == old) return
            if (current.isNotEmpty() && (current.toIntOrNull() !in range || current.toInt().toString() != current)) invalidSearch()
            add(label to current.ifEmpty { "Use default" })
        }
        number("Maximum results", results, before.results, 1..100)
        number("Timeout in seconds", timeout, before.timeout, 1..600)
        number("Cache in minutes", cache, before.cache, 0..Int.MAX_VALUE)
    }

    fun changes(before: SearchDefaults, installed: Set<String>): JSONObject {
        if (diff(before, installed).isEmpty()) invalidSearch()
        val fields = JSONObject()
        if (enabled != before.enabled) fields.put("enabled", enabled)
        if (provider != before.provider) fields.put("provider", provider ?: JSONObject.NULL)
        fun number(key: String, current: String, old: String) {
            if (current != old) fields.put(key, current.toIntOrNull() ?: JSONObject.NULL)
        }
        number("maxResults", results, before.results)
        number("timeoutSeconds", timeout, before.timeout)
        number("cacheTtlMinutes", cache, before.cache)
        return obj("tools" to obj("web" to obj("search" to fields)))
    }
}

/** The model preview belongs to the Bot. Only the defaults below are gateway-wide. */
internal data class SearchSnapshot(
    val profile: String, val active: Boolean, val installed: Set<String>, val route: String,
    val managed: Boolean, val testProvider: String?, val hash: String?, val defaults: SearchDefaults?,
) {
    val testable get() = managed || testProvider != null

    companion object {
        fun read(profile: String, status: JSONObject, config: JSONObject?): SearchSnapshot {
            if (!searchName.matches(profile) || status.has("agentId") && status.opt("agentId") != profile ||
                status.opt("ok") == false || status.opt("status") == "error") changedSearch()
            val route = status.searchChild("route")
            val managed = route.opt("kind") == "managed" && route.opt("testable") == true
            val provider = if (managed) null else status.searchChild("testProvider").searchId("id")
            val active = status.opt("enabled") as? Boolean ?: if (!status.has("enabled")) true else changedSearch()
            val installed = status.rows("providers").filter { it.opt("installed") != false }
                .mapNotNull { it.searchId("id") }.take(128).toSet()
            val hash = (config?.opt("hash") as? String)?.takeIf {
                it.isNotBlank() && it.length <= 256 && it.none { c -> c.isWhitespace() || c.isISOControl() }
            }
            val defaults = if (config == null || hash == null || config.opt("valid") == false || config.opt("ok") == false) null
                else runCatching {
                    val root = listOf("sourceConfig", "resolved", "config").firstOrNull { !config.isNull(it) }
                        ?: changedSearch()
                    val search = config.searchChild(root).searchChild("tools").searchChild("web").searchChild("search")
                    fun number(key: String): String {
                        if (search.isNull(key)) return ""
                        return (search.opt(key) as? Number)?.toString()?.takeIf { it.toIntOrNull() != null }
                            ?: changedSearch()
                    }
                    SearchDefaults(if (search.isNull("enabled")) active else search.get("enabled") as Boolean,
                        search.searchId("provider"), number("maxResults"), number("timeoutSeconds"), number("cacheTtlMinutes"))
                }.getOrNull()
            return SearchSnapshot(profile, active, installed, status.searchId("provider") ?: route.searchId("provider") ?: "",
                managed, provider, hash, defaults)
        }
    }
}

internal sealed interface SearchChoice {
    data class Change(val next: SearchDefaults) : SearchChoice
    class Test(raw: String) : SearchChoice {
        val query = raw.trim()
        override fun toString() = "Test search"
    }
}

/** A closed request builder. The public RPC facade cannot submit arbitrary configuration. */
internal class ReviewedSearch private constructor(
    val profile: String, val method: String, private val params: JSONObject
) {
    private val sent = AtomicBoolean()
    fun consume(): JSONObject {
        if (!sent.compareAndSet(false, true)) changedSearch()
        return params
    }

    companion object {
        fun build(snapshot: SearchSnapshot, choice: SearchChoice): ReviewedSearch = when (choice) {
            is SearchChoice.Change -> {
                val defaults = snapshot.defaults ?: changedSearch()
                val patch = choice.next.changes(defaults, snapshot.installed)
                ReviewedSearch(snapshot.profile, "config.patch", obj("raw" to patch.toString(),
                    "baseHash" to (snapshot.hash ?: changedSearch()), "note" to "webSearch: update search defaults"))
            }
            is SearchChoice.Test -> {
                if (!snapshot.testable || choice.query.length !in 1..500 || choice.query.any(Char::isISOControl)) invalidSearch()
                ReviewedSearch(snapshot.profile, "webSearch.test", obj("query" to choice.query, "agentId" to snapshot.profile,
                    "providerId" to if (snapshot.managed) null else snapshot.testProvider))
            }
        }
    }
}

internal class SearchReview(
    val before: SearchSnapshot, val choice: SearchChoice, private val now: () -> Long = System::nanoTime
) {
    private val created = now()
    private val consumed = AtomicBoolean()

    suspend fun submit(
        can: (String) -> Boolean, current: () -> Boolean, fresh: suspend () -> SearchSnapshot,
        send: suspend (ReviewedSearch) -> JSONObject,
    ): String {
        if (!consumed.compareAndSet(false, true)) changedSearch()
        val request = ReviewedSearch.build(before, choice)
        fun check() {
            if (!current() || !can(request.method) || now() - created !in 0L..120_000_000_000L) changedSearch()
        }
        check()
        if (before != fresh()) changedSearch()
        check()
        val result = send(request)
        if (!current() || result.opt("ok") == false || result.text("status") == "error")
            throw GatewayError("The gateway didn’t confirm the action. Refresh before continuing.")
        return when (choice) {
            is SearchChoice.Change -> {
                val saved = fresh()
                if (!current() || saved.profile != before.profile || saved.hash == null || saved.hash == before.hash || saved.defaults != choice.next)
                    throw GatewayError("Couldn’t confirm the saved settings. Check the gateway before changing them again.")
                "Web search defaults updated."
            }
            is SearchChoice.Test -> {
                if (result.has("agentId") && result.opt("agentId") != before.profile ||
                    before.testProvider != null && result.has("provider") && result.opt("provider") != before.testProvider)
                    changedSearch()
                val count = result.rows("results").size + (result.optJSONArray("citations")?.length() ?: 0)
                if (count > 0) "Search complete · $count results and citations"
                else if (result.opt("ok") == true || result.text("status") in listOf("completed", "success", "ok") ||
                    result.text("content").isNotEmpty()) "Search complete."
                else throw GatewayError("The gateway didn’t confirm the search.")
            }
        }
    }
}
