package com.hqbot.android.modelpolicies

import java.net.URI
import java.security.MessageDigest
import java.util.Locale

// Pure Kotlin at the wire boundary. Never keep or display a full Bot configuration.
internal typealias Fields = Map<String, Any?>

internal const val CONFIG = "/api/config"
internal const val INFO = "/api/model/info"
internal const val OPTIONS = "/api/model/options"
internal const val HELPERS = "/api/model/auxiliary"
internal const val SET_MODEL = "/api/model/set"
internal const val MOA = "/api/model/moa"
internal const val ROUTING = "/api/delegation/routing"
internal const val BACKEND = "/api/delegation/backend"
internal const val MODEL_MAP = "/api/delegation/backends/model_map"
internal const val PROFILE_ROUTES = "/api/delegation/backends/profile_routes"
internal const val PRESETS = "/api/plugins/advanced-delegation/presets"
internal const val JOBS = "/api/cron/jobs"

internal enum class Area(val title: String, val hint: String, val needsCatalog: Boolean = false) {
    WINDOW("Context window", "Automatic size or a token limit for new chats"),
    FALLBACKS("Fallback models", "Choose which models to try next, in order", true),
    TASKS("Helper models", "Vision, summaries, chat titles and other tasks", true),
    MIXTURES("Mixture of Agents", "Named presets, reference models and aggregators", true),
    BACKENDS("Subagent backend", "Select a backend or return to Default"),
    LIMITS("Subagent defaults", "Model, fallbacks, limits and tool access", true),
    MODELS("Model routes", "Choose a subagent model by task", true),
    TEAMS("Profile routes", "Choose which Bots can take delegated work"),
    SAVED("Routing presets", "Save and reapply model routes"),
    TILES("Tile models", "Defaults, individual jobs and scheduled updates", true),
    MENUS("Provider and model menus", "Names, visibility and additional model IDs", true);

    val shared get() = this == TILES || this == MENUS
}

internal data class Owner(val account: String, val profile: String, val demo: Boolean)
internal sealed interface Policy
internal data class Snapshot(val owner: Owner, val area: Area, val policy: Policy, val stamp: String, val locked: String? = null)
internal data class Call(val path: String, val body: Fields, val method: String = "PUT")
internal class Change(
    val lines: List<String>,
    val call: Call? = null,
    val action: String = "Save changes",
    val destructive: Boolean = false,
    val verify: (Policy) -> Boolean = { false },
)
internal class Review(val base: Snapshot, val edit: Policy, val change: Change)
internal const val UNREADABLE = "This gateway returned an unsupported format. These settings were left alone."
internal const val PROTECTED = "This record contains protected values. Edit it in the full Hermes editor."
internal const val STALE = "These settings changed elsewhere. Your draft is still here. Reload to start from the current settings."
internal const val UNVERIFIED = "The gateway did not confirm the saved values. Reload to check what changed before trying again."
internal const val WRONG_BOT = "The active Bot or account changed. Reopen model settings for that Bot."
internal class PolicyProblem(val reason: String) : Exception(reason)
internal fun problem(message: String): Nothing = throw PolicyProblem(message)
internal fun ensure(ok: Boolean, message: String = UNREADABLE) { if (!ok) problem(message) }

@Suppress("UNCHECKED_CAST")
internal fun Any?.fields(): Fields {
    ensure(this is Map<*, *> && keys.all { it is String })
    return this as Fields
}
internal fun Any?.fieldsOrEmpty(): Fields = this?.fields() ?: emptyMap()
internal fun Any?.items(): List<*> = this as? List<*> ?: problem(UNREADABLE)
internal fun Any?.itemsOrEmpty(): List<*> = this?.items() ?: emptyList<Any>()
internal fun Any?.string(): String = this as? String ?: problem(UNREADABLE)
internal fun Fields.text(key: String): String = this[key]?.string().orEmpty()
internal fun Fields.flag(key: String, fallback: Boolean = false): Boolean =
    this[key]?.let { it as? Boolean ?: problem(UNREADABLE) } ?: fallback
internal fun Any?.integer(): Long {
    val n = this as? Number ?: problem(UNREADABLE)
    val v = n.toLong()
    ensure(v in -9007199254740991L..9007199254740991L && v.toDouble() == n.toDouble())
    return v
}
internal fun Fields.hasError() = this["error"] !in listOf<Any?>(null, false, "") ||
    this["ok"] == false || this["success"] == false
internal fun Fields.checked(): Fields {
    ensure(!hasError(), "The gateway could not provide these settings. Check access and try again.")
    return this
}

private val profilePattern = Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,127}")
private val forbidden = setOf("__proto__", "constructor", "prototype")
private val controls = Regex("[\\p{Cntrl}\\u202A-\\u202E\\u2066-\\u2069]")
private val sensitive = Regex(
    """(?i)(?:\b(?:bearer\s|basic\s+[a-z0-9+/]{12}|sk-|gh[pousr]_|github_pat_|AIza|xox[baprs]-|AKIA[A-Z0-9]{12}|eyJ[\w-]{8,}\.|\w*(?:password|api[_-]?key|access[_-]?token|auth[_-]?token|secret)\s*[:=])|-----BEGIN |\$\{|<redacted>|\*{5}|•{4}|[a-zA-Z0-9_+=-]{96,})"""
)
private val sensitiveKey = Regex(
    """(?i)(?:^|[_-])(?:key|api[_-]?key|authorization|proxy[_-]?authorization|auth|token|access[_-]?token|refresh[_-]?token|id[_-]?token|password|passwd|secret|cookie|credentials?|private[_-]?key|headers?|env)(?:$|[_-])"""
)
internal fun validProfile(id: String): Boolean = profilePattern.matches(id) &&
    !id.equals("all", true) && id !in forbidden && !sensitive.containsMatchIn(id)
internal fun safeText(value: String, limit: Int = 256): Boolean =
    value.length <= limit && !controls.containsMatchIn(value) && !sensitive.containsMatchIn(value) &&
        "://" !in value && !value.startsWith("data:", true) && !value.startsWith("file:", true)
internal fun label(value: Any?, fallback: String, limit: Int = 160): String =
    (value as? String)?.trim()?.takeIf {
        it.isNotBlank() && safeText(it, limit) && !it.startsWith('{') && !it.startsWith('[')
    } ?: fallback
internal fun validId(id: String, max: Int = 512): Boolean = id.isNotBlank() && safeText(id, max) &&
    id.none(Char::isWhitespace) && id !in forbidden && id != "*" && !id.equals("reset", true) &&
    !id.equals("__reset__", true) && !id.startsWith("-") && !id.startsWith('/') &&
    id.split('/').none { it == "." || it == ".." } && id.none { it in "\\?#=\"<>{}" } &&
    ('@' !in id || id.count { it == '@' } == 1 && id.substringAfter('@').matches(Regex("[0-9]{8}")))
internal fun checkedId(id: String, max: Int = 512): String {
    ensure(validId(id, max), "Use an ID without spaces, addresses or private values.")
    return id
}
// A safe transport URL may survive as metadata. It never belongs in a label.
internal fun Fields.plain(key: String, limit: Int): String =
    text(key).also { ensure(safeText(it, limit), PROTECTED) }
internal fun Fields.optionalId(key: String, limit: Int = 256): String =
    text(key).also { if (it.isNotEmpty()) checkedId(it, limit) }
internal fun Fields.effort(): String = when (this["reasoning_effort"]) {
    false, "false", "disabled" -> "none"
    else -> plain("reasoning_effort", 48)
}
internal fun safeEndpoint(value: String): Boolean {
    if (value.isEmpty()) return true
    if (value.length > 2048 || controls.containsMatchIn(value) || sensitive.containsMatchIn(value)) return false
    return try {
        val uri = URI(value)
        uri.scheme.orEmpty().lowercase(Locale.ROOT) in setOf("https", "http") && !uri.host.isNullOrBlank() &&
            uri.userInfo == null && uri.rawQuery == null && uri.rawFragment == null &&
            (uri.port == -1 || uri.port in 1..65535) && '%' !in value && '@' !in value
    } catch (_: Exception) { false }
}

// Lists and whole-document APIs replace unknown fields too. Block an unsafe
// round trip instead of dropping a field, moving a key or echoing a preview.
internal fun protectReplacement(value: Any?, depth: Int = 0) {
    ensure(depth <= 24, PROTECTED)
    when (value) {
        null, is Boolean -> Unit
        is Number -> ensure(value.toDouble().isFinite())
        is String -> ensure(safeText(value, 65536) || safeEndpoint(value), PROTECTED)
        is List<*> -> value.forEach { protectReplacement(it, depth + 1) }
        is Map<*, *> -> value.fields().forEach { (key, item) ->
            ensure(key !in forbidden && safeText(key, 512) &&
                (!sensitiveKey.containsMatchIn(key) || item == null || item == ""), PROTECTED)
            protectReplacement(item, depth + 1)
        }
        else -> problem(UNREADABLE)
    }
}

internal fun pretty(id: String): String =
    id.replace('_', ' ').replaceFirstChar { it.titlecase(Locale.ROOT) }
internal fun flagWord(value: Boolean) = if (value) "On" else "Off"
internal fun <T> List<T>.replacing(index: Int, next: T): List<T> = toMutableList().apply { this[index] = next }
internal fun <T> List<T>.without(index: Int): List<T> = toMutableList().apply { removeAt(index) }
internal fun <T> List<T>.move(from: Int, to: Int): List<T> =
    if (from !in indices || to !in indices || from == to) this
    else toMutableList().apply { add(to, removeAt(from)) }

// Structural, order-insensitive for object keys and order-sensitive for lists.
// An opaque stamp lets a draft detect changes without retaining raw settings.
internal fun stamp(value: Any?): String {
    val digest = MessageDigest.getInstance("SHA-256")
    fun add(text: String) { digest.update(text.toByteArray(Charsets.UTF_8)) }
    fun visit(item: Any?) {
        when (item) {
            null -> add("n")
            is String -> add("s${item.length}:$item")
            is Number -> {
                ensure(item.toDouble().isFinite())
                add("i" + item.toString().toBigDecimal().stripTrailingZeros().toString() + ";")
            }
            is Boolean -> add(if (item) "t" else "f")
            is List<*> -> { add("["); item.forEach { visit(it) }; add("]") }
            is Map<*, *> -> {
                add("{")
                item.fields().toSortedMap().forEach { (k, v) -> visit(k); visit(v) }
                add("}")
            }
            else -> problem(UNREADABLE)
        }
    }
    visit(value)
    return java.util.Base64.getEncoder().encodeToString(digest.digest())
}

internal data class Pick(val provider: String, val model: String) {
    val title: String get() = listOf(model, provider).filter { it.isNotEmpty() }.joinToString(" · ").ifBlank { "Bot default" }
    val empty get() = model.isEmpty() && provider.isEmpty()
    fun check(allowModelOnly: Boolean = false) {
        ensure((allowModelOnly && provider.isEmpty() || validId(provider, 256)) && validId(model),
            "Choose a provider and model for every entry.")
    }
    fun wire(): Fields = mapOf("provider" to provider, "model" to model)
    companion object { val Empty = Pick("", "") }
}
internal fun Fields.pick(): Pick {
    val provider = text("provider")
    val model = text("model")
    if (provider.isNotEmpty()) checkedId(provider, 256)
    if (model.isNotEmpty()) checkedId(model)
    return Pick(provider, model)
}

internal val effortLevels = listOf("", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra")
internal val protocols = listOf("", "chat_completions", "codex_responses", "anthropic_messages")
internal val speeds = listOf("", "normal", "fast", "ultrafast")
internal data class Capabilities(val efforts: List<String>, val daybreak: Boolean?, val fast: Boolean?, val ultra: Boolean?)
internal data class Provider(
    val id: String, val name: String, val models: List<String>,
    val caps: Map<String, Capabilities> = emptyMap(), val unavailable: Set<String> = emptySet(),
)
internal data class Catalog(
    val providers: List<Provider> = emptyList(), val menus: ModelMenus = ModelMenus(),
    val menusAvailable: Boolean = true,
) {
    fun capabilities(pick: Pick) = providers.firstOrNull { it.id.equals(pick.provider, true) }?.caps?.get(pick.model)
    fun efforts(pick: Pick) = capabilities(pick)?.efforts ?: effortLevels
    fun unavailable(pick: Pick) = providers.any {
        it.id.equals(pick.provider, true) && pick.model in it.unavailable
    }
    fun choices(keep: Pick, allowMoa: Boolean = true): List<Pick> = providers.flatMap { p ->
        if (!allowMoa && p.id.equals("moa", true)) emptyList()
        else menus.visibleModels(p.id, p.models, keep.model.takeIf { keep.provider.equals(p.id, true) }).map { Pick(p.id, it) }
    }
    fun display(pick: Pick): String {
        if (pick.empty) return pick.title
        val provider = providers.firstOrNull { it.id == pick.provider }
        val name = menus.providerName(pick.provider) ?: provider?.name ?: pick.provider
        return listOf(menus.modelName(pick.provider, pick.model) ?: pick.model, name).filter(String::isNotEmpty).joinToString(" · ")
    }
}
internal fun parseProviders(raw: Fields): List<Provider> {
    val seen = mutableSetOf<String>()
    return raw["providers"].items().mapNotNull { item ->
        val row = item.fields()
        val id = row.text("slug")
        if (!validId(id, 256) || "::" in id || !seen.add(id.lowercase(Locale.ROOT))) return@mapNotNull null
        val models = (row["featured_models"].itemsOrEmpty() + row["models"].itemsOrEmpty())
            .filterIsInstance<String>().filter { validId(it) }.distinct()
        if (row["authenticated"] == false && models.isEmpty()) return@mapNotNull null
        val caps = row["capabilities"].fieldsOrEmpty().filterKeys { validId(it) }.mapValues { (_, itemCaps) ->
            val c = itemCaps.fields()
            val offered = c["reasoning_efforts"].itemsOrEmpty().filterIsInstance<String>().filter { it in effortLevels }
            val levels = when {
                c["reasoning"] == false -> listOf("")
                c["reasoning_efforts"] is List<*> -> listOf("") + offered
                else -> effortLevels
            }.toMutableSet()
            if (c["can_disable_reasoning"] == false) levels.remove("none")
            if (c["reasoning"] != false && c["can_disable_reasoning"] == true) levels.add("none")
            Capabilities(levels.toList(), c["daybreak"] as? Boolean, c["fast"] as? Boolean, c["ultrafast"] as? Boolean)
        }
        val unavailable = row["unavailable_models"].itemsOrEmpty().filterIsInstance<String>().toSet()
        Provider(id, label(row["name"], id), models, caps, unavailable)
    }
}
