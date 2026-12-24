package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

internal data class ComposerCommand(
    val name: String, val summary: String, val section: String,
    val acceptsText: Boolean = false, val gateway: Boolean = false,
    val allowed: List<String>? = null, val busy: Boolean = false,
) {
    fun validArgument(argument: String): Boolean {
        if (argument.isBlank()) return true
        if (name in setOf("/usage", "/suggestions", "/suggest") || argument.length > 8192 || '\u0000' in argument) return false
        return allowed == null || argument.takeWhile { !it.isWhitespace() }.lowercase() in allowed
    }
}

internal val sampleCommands = linkedMapOf(
    "/helpers" to "See helper runs, teammate waits and progress",
    "/demo" to "Try /demo draft, /demo ask, /demo alerts or /demo communications",
    "/report" to "Open a web report, ask about a passage or pin it to Tiles",
    "/links" to "Review link cards and open a sample website safely",
    "/changes" to "Expand file edits and review the changed lines",
    "/suggestions" to "Try a check-in with four suggested tasks",
    "/list" to "Review a task list for a gallery walk",
    "/plan" to "Review a goal plan for a workshop",
    "/done" to "Review a proposed task completion",
    "/busy" to "Practice guiding a reply or queuing your next message",
    "/approval" to "Practice an approval decision",
    "/question" to "Answer a clarification",
    "/questions" to "Answer several questions or come back to them later",
    "/unconfirmed" to "Review a message with uncertain delivery",
    "/table" to "Sort, filter and export a table",
    "/diagram" to "Explore a diagram",
    "/math" to "Read a typeset equation",
    "/screen" to "Follow a Bot’s computer screen",
    "/watch" to "Watch a Bot’s browser",
    "/shopping" to "Compare sample products",
    "/orders" to "Review an order",
    "/hotels" to "Compare places to stay",
    "/flights" to "Compare flights",
)

internal fun sampleReplyCommand(name: String) = name == "/edits" || name in sampleCommands && name != "/helpers"

private val word = Regex("""/[a-z0-9][a-z0-9._:-]{0,78}""")
private val aliases = mapOf("/commands" to "/help", "/reset" to "/new", "/clear" to "/new",
    "/q" to "/queue", "/side" to "/btw", "/background" to "/bg", "/fork" to "/branch")
internal fun commandName(input: String): String? {
    val value = input.trim().takeWhile { !it.isWhitespace() }.lowercase()
    return value.takeIf(word::matches)?.let { aliases[it] ?: it }
}
internal fun commandPrefix(input: String) = input.takeIf {
    it.length in 1..80 && it.startsWith('/') && (it == "/" || word.matches(it.lowercase()))
}?.lowercase()

private fun catalogWord(value: String): String? {
    val token = value.trim().removePrefix("/").lowercase()
    return ("/" + token).takeIf(word::matches)
}

internal class ComposerCatalog(val entries: List<ComposerCommand>) {
    fun find(name: String) = entries.firstOrNull { it.name == name }
    fun matches(query: String): List<ComposerCommand> {
        val terms = query.trim().removePrefix("/").lowercase().split(Regex("""\s+""")).filter { it.isNotEmpty() }
        return if (terms.isEmpty()) entries else entries.filter { item ->
            terms.all { part -> item.name.contains(part) || item.summary.contains(part, true) || item.section.contains(part, true) }
        }.sortedBy { !it.name.drop(1).startsWith(terms.first()) }
    }
    fun starred(favorites: List<String>) = favorites.distinct().mapNotNull(::find)

    companion object {
        private val excluded = setOf("/logs", "/mouse", "/density", "/details", "/yolo", "/wake", "/pet",
            "/hatch", "/skin", "/handoff", "/reload", "/terminal", "/key", "/login", "/logout")
        private val unavailable = setOf("advanced", "composer-voice", "messaging", "settings", "terminal", "hidden")
        fun read(engine: Engine, source: JSONObject = JSONObject()): ComposerCatalog {
            val items = linkedMapOf<String, ComposerCommand>()
            fun add(name: String, label: String, group: String = "Chat", text: Boolean = false) {
                items[name] = ComposerCommand(name, label, group, text)
            }
            add("/status", if (engine == Engine.OPENCLAW) "Ask OpenClaw for this session’s status" else "Inspect this conversation")
            add("/help", "Browse all commands and favorites")
            add("/new", "Start a new chat")
            add("/stop", "Interrupt a running reply")
            add("/save", "Export this chat as Markdown, HTML or JSON", text = true)
            add("/btw", "Ask a side question", text = true)
            add("/title", "Rename a saved conversation", text = true)
            if (engine != Engine.OPENCLAW) {
                add("/bg", "Review a background task", text = true)
                add("/branch", "Branch this conversation")
                add("/queue", "View queued messages or add one", text = true)
                add("/usage", "View model and token usage", "Workspace")
                add("/reasoning", "Choose the model and reasoning effort", "Workspace")
            }
            if (engine == Engine.DEMO) sampleCommands.forEach { (name, description) -> add(name, description, "Try a sample", text = name == "/demo") }
            if (engine != Engine.HERMES) return ComposerCatalog(items.values.toList())
            add("/compress", "Summarize older messages to free context, optionally with a focus topic", text = true)
            val metadata = source.child("commands")
            val busy = source.namesOf("plugin_busy_commands").mapNotNull(::catalogWord).map { it.replace('_', '-') }.toSet()
            val canonical = source.child("canon")
            val retired = source.child("retired")
            fun rows(pairs: JSONArray?, section: String) {
                if (pairs == null) return
                for (index in 0 until pairs.length().coerceAtMost(512)) {
                    if (items.size >= 512) return
                    val row = pairs.optJSONArray(index) ?: continue
                    val name = catalogWord(row.opt(0) as? String ?: continue) ?: continue
                    if (name in items || name in aliases || name in excluded || name == "/model") continue
                    val bare = name.drop(1)
                    if (retired.has(name) || retired.has(bare)) continue
                    val alias = canonical.text(name, bare)
                    if (alias.isNotEmpty() && catalogWord(alias) != name) continue
                    val meta = metadata.optJSONObject(name) ?: metadata.optJSONObject(bare) ?: continue
                    if (meta.opt("slash_exec") != true || meta.text("desktop") in unavailable) continue
                    val allowed = if (meta.has("desktop_subcommands")) meta.namesOf("desktop_subcommands").map { it.lowercase() } else null
                    val detail = (row.opt(1) as? String).orEmpty().lineSequence().first().trim().take(180)
                    items[name] = ComposerCommand(name, detail.ifBlank { "Command on this gateway" }, section,
                        meta.text("argument_mode") in setOf("text", "mixed", "options"), true, allowed,
                        name.replace('_', '-') in busy)
                }
            }
            source.rows("categories").take(64).forEach {
                rows(it.optJSONArray("pairs"), it.text("name").take(44).ifBlank { "Gateway" })
            }
            rows(source.optJSONArray("pairs"), "Gateway")
            return ComposerCatalog(items.values.toList())
        }
    }
}

internal suspend fun HqApi.commandCatalog(runtime: String): ComposerCatalog {
    val parameters = obj("session_id" to runtime.takeIf(String::isNotBlank))
    return ComposerCatalog.read(Engine.HERMES, rpc("commands.catalog", parameters))
}

internal class CommandResponse(val command: String, val text: String, val draft: String = "")

internal fun commandResponse(command: String, response: JSONObject): CommandResponse {
    val directive = response.optJSONObject("directive") ?: response
    val stage = if (directive.text("type") in setOf("prefill", "send"))
        (directive.opt("message") as? String)?.takeIf { it.isNotBlank() && it.length <= 12000 }.orEmpty() else ""
    val body = listOf(response.text("warning"), response.text("output", "notice"), directive.text("notice"), stage)
        .filter(String::isNotBlank).distinct().joinToString("\n\n").take(64000)
    val fallback = when {
        directive.text("type") in setOf("alias", "exec", "plugin", "skill", "prefill", "send") ->
            "Open the requested command directly to review its details."
        response.optBoolean("error") || response.opt("ok") == false -> "The command was rejected."
        else -> "The gateway returned no output."
    }
    return CommandResponse(command, body.ifBlank { fallback }, stage)
}
