package com.hqbot.android.profiles

import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

internal const val BOT_META = "hermes-bots"
private val existingId = Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,127}")
private val newId = Regex("[a-z0-9][a-z0-9_-]{0,63}")
private val reserved = setOf("default", "hermes", "sudo", "tmp", "test", "root")
// These are literal subroutes of /api/profiles, not safe profile registry paths.
private val routes = setOf("active", "sessions", "import")

internal fun handleProblem(id: String, taken: Collection<String>): String? = when {
    !newId.matches(id) -> "Use up to 64 lowercase letters, digits, hyphens or underscores. Start with a letter or digit."
    id in reserved || id in routes -> "This handle is reserved."
    taken.any { it.equals(id, ignoreCase = true) } -> "This handle is already in use."
    else -> null
}

internal fun suggestCopy(id: String, taken: Set<String>): String {
    val base = id.lowercase(Locale.ROOT).replace(Regex("[^a-z0-9_-]+"), "-")
    for (i in 2..(taken.size + 2)) {
        val suffix = "-$i"
        val candidate = base.take(64 - suffix.length) + suffix
        if (handleProblem(candidate, taken) == null) return candidate
    }
    return ""
}

internal fun displayTitle(id: String): String =
    if (id.equals("default", true)) "Hermes"
    else id.split('-', '_').filter(String::isNotBlank).joinToString(" ") { it.replaceFirstChar(Char::uppercaseChar) }

internal fun String.hasUnsafeText(): Boolean = any {
    (it.isISOControl() && it != '\n' && it != '\t') ||
        it in '\u202a'..'\u202e' || it in '\u2066'..'\u2069'
}

internal data class ModelChoice(val model: String, val provider: String) {
    val label: String get() = "$model · $provider"
}

// Only a model identifier and provider slug can travel between Bots. No endpoint URLs,
// arbitrary configuration, connection records, free text or profile assets.
private val modelId = Regex("[A-Za-z0-9][A-Za-z0-9_.+:/-]{0,159}")
private val providerId = Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")
private fun validModel(id: String) = modelId.matches(id) && "//" !in id && ".." !in id

internal data class ManagedBot(
    val id: String,
    val title: String,
    val description: String = "",
    val model: String? = null,
    val provider: String? = null,
    val skills: Int? = null,
    val primary: Boolean = false,
    val active: Boolean = false,
    val working: Boolean = false,
    val hidden: Boolean = false,
    val pinned: Boolean = false,
    val previousNames: List<String> = emptyList(),
    // Opaque identity evidence stays in this open manager. Never send it in a mutation.
    val path: String? = null,
    val chatId: String? = null,
    val revision: Long? = null,
    val editableMeta: Map<String, Any>? = null,
    val identityIssue: String? = null,
    val modelVerified: Boolean = true,
    val style: ProfileStyle? = null,
) {
    val choice: ModelChoice?
        get() = if (modelVerified && model != null && provider != null && validModel(model) && providerId.matches(provider))
            ModelChoice(model, provider) else null

    val label: String get() = "$title · @$id"

    fun matches(raw: String): Boolean {
        val term = raw.trim().removePrefix("@")
        return term.isEmpty() || listOfNotNull(title, id, model, provider).any { it.contains(term, true) } ||
            previousNames.any { it.contains(term, true) }
    }
}

internal data class ProfilePolicy(
    val current: String,
    val protectedIds: Set<String>,
    val localNames: Set<String> = emptySet(),
) {
    fun protects(id: String): Boolean =
        protectedIds.any { it.removePrefix("@").equals(id, true) } || id.equals(current, true)
}

internal data class ProfileDirectory(
    val rows: List<ManagedBot>,
    val installation: String? = null,
    val unfinished: Set<String> = emptySet(),
    val readOnlyReason: String? = null,
) {
    fun find(id: String): ManagedBot? = rows.singleOrNull { it.id == id }

    fun taken(policy: ProfilePolicy): Set<String> = buildSet {
        addAll(unfinished)
        addAll(policy.localNames)
        addAll(policy.protectedIds.map { it.removePrefix("@") })
        add(policy.current)
        for (bot in rows) {
            add(bot.id)
            addAll(bot.previousNames)
        }
    }

    fun lock(bot: ManagedBot, policy: ProfilePolicy): String? = when {
        readOnlyReason != null -> readOnlyReason
        bot.primary || bot.id.equals("default", true) -> "The default Bot is protected."
        bot.id.equals(policy.current, true) -> "This Bot is open in chat. Switch to another Bot before making changes."
        bot.active || bot.working -> "This Bot is active. Finish its work and refresh before making changes."
        policy.protects(bot.id) -> "This Bot is protected on this device. Check open chats, drafts and pending requests."
        bot.identityIssue != null -> bot.identityIssue
        bot.revision == null && bot.editableMeta == null ->
            "The gateway didn’t provide enough information to verify this Bot."
        bot.id.lowercase(Locale.ROOT) in routes || !newId.matches(bot.id) ->
            "This handle can’t be changed here."
        bot.path.isNullOrBlank() -> "The gateway didn’t identify this Bot’s folder. Refresh before making changes."
        unfinished.any { it.equals(bot.id, true) } -> "The gateway has an unfinished deletion for this handle."
        else -> null
    }
}

internal fun JSONObject.stringField(key: String): String? =
    (opt(key) as? String)?.takeIf { it.isNotBlank() && !it.hasUnsafeText() }

private fun JSONObject.line(key: String): String? =
    stringField(key)?.trim()?.takeIf { '\n' !in it && '\t' !in it }

private fun JSONObject.hasValue(key: String) = has(key) && !isNull(key)

// Treat ambiguous protection flags conservatively. A string "false" is common on old hosts.
private fun JSONObject.flag(key: String): Boolean = hasValue(key) && when (val value = opt(key)) {
    false, 0, 0L -> false
    is String -> value.lowercase(Locale.ROOT) !in setOf("false", "0", "no")
    else -> true
}

private fun JSONObject.count(): Int? = when (val v = opt("skill_count")) {
    is String -> v.toIntOrNull()
    is Number -> v.toString().toIntOrNull()
    else -> null
}?.coerceAtLeast(0)

private fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else
    (0 until length()).mapNotNull { (opt(it) as? String)?.takeIf(existingId::matches) }.distinct()

private fun JSONObject.botRevision(): Long? {
    val revisions = optJSONObject("ui_meta_revisions") ?: return null
    if (!revisions.has(BOT_META)) return 0L
    val revision = revisions.opt(BOT_META) as? Number ?: return null
    return revision.toString().toLongOrNull()?.takeIf { it >= 0L }
}

// Hermes replaces the entire namespace. Preserve recognized *same-Bot* presentation
// fields under CAS. Refuse an unfamiliar record instead of echoing it or dropping data.
private fun JSONObject.presentation(): Map<String, Any>? {
    if (!hasValue("ui_meta")) return emptyMap()
    val namespaces = optJSONObject("ui_meta") ?: return null
    if (!namespaces.hasValue(BOT_META)) return emptyMap()
    val meta = namespaces.optJSONObject(BOT_META) ?: return null
    val fields = mutableMapOf<String, Any>()
    for (key in meta.keys()) {
        val value = meta.opt(key) ?: return null
        val known = when (key) {
            "title", "description", "sectionName", "sectionId", "shape", "color", "imageKind" ->
                value is String && value.length <= 1000 && !value.hasUnsafeText()
            "custom", "pinned", "hidden" -> value is Boolean
            "created", "pinOrder" -> value is Number && value.toDouble().isFinite()
            else -> false
        }
        if (!known) return null
        fields[key] = value
    }
    return fields
}

private class ProfileRows(root: JSONObject?) {
    val list = root?.optJSONArray("profiles") ?: root?.optJSONArray("items")
    val rows = linkedMapOf<String, JSONObject>()
    val duplicates = mutableSetOf<String>()
    var malformed = false
    init {
        val seen = mutableSetOf<String>()
        for (index in 0 until (list?.length() ?: 0)) {
            val row = list?.optJSONObject(index)
            val id = row?.stringField("name")
            if (row == null || id == null || !existingId.matches(id)) {
                malformed = true
                continue
            }
            if (!seen.add(id.lowercase(Locale.ROOT))) duplicates += id.lowercase(Locale.ROOT)
            else rows[id] = row
        }
    }
}

private fun JSONObject.busy(): Boolean = flag("gateway_running") || flag("running") ||
    listOf("canonical_session", "worker_session", "last_session").any { key ->
        hasValue(key) && optJSONObject(key)?.flag("running") != false
    }

internal fun parseProfiles(http: JSONObject?, rpc: JSONObject?): ProfileDirectory {
    val registry = ProfileRows(http)
    val roster = ProfileRows(rpc)
    if (registry.list == null && roster.list == null) throw ProfileIssue("Couldn’t read Bot profiles. Refresh to try again.")
    val notices = http?.optJSONArray("unfinished_deletes")
    val unfinished = linkedSetOf<String>()
    var badNotice = http?.hasValue("unfinished_deletes") == true && notices == null
    for (i in 0 until (notices?.length() ?: 0)) {
        val name = notices?.optJSONObject(i)?.stringField("name")
        if (name != null && existingId.matches(name)) unfinished.add(name) else badNotice = true
    }
    val roots = listOfNotNull(http, rpc)
    val active = roots.flatMap { listOfNotNull(it.line("active"), it.line("active_profile")) }
    val installations = roots.mapNotNull { it.stringField("install_id") }.distinct()
    val issue = when {
        roots.any { it.flag("read_only") || it.flag("readOnly") } -> "This gateway is read-only."
        registry.list == null || roster.list == null -> "Only part of the directory is available. Refresh to verify the profiles."
        registry.malformed || roster.malformed || badNotice -> "The gateway sent incomplete profile details. Refresh before making changes."
        installations.size > 1 || registry.rows.keys != roster.rows.keys ->
            "The gateway’s profile lists disagree. Refresh after the directory updates."
        registry.duplicates.isNotEmpty() || roster.duplicates.isNotEmpty() ->
            "More than one Bot has the same handle. Changes are paused."
        roster.rows.isEmpty() -> "No Bot profiles are available. Refresh to check the gateway."
        else -> null
    }
    val ids = (registry.rows.keys + roster.rows.keys).distinctBy { it.lowercase(Locale.ROOT) }
    val rows = ids.map { id ->
        val api = registry.rows[id] ?: JSONObject()
        val bot = roster.rows[id] ?: JSONObject()
        val meta = bot.optJSONObject("ui_meta")?.optJSONObject(BOT_META)
        val paths = listOfNotNull(bot.stringField("path"), api.stringField("path")).distinct()
        val canonical = bot.optJSONObject("canonical_session")
        val rpcModel = bot.line("model")
        val rpcProvider = bot.line("provider")
        val httpModel = api.line("model")
        val httpProvider = api.line("provider")
        val model = rpcModel ?: httpModel
        val provider = rpcProvider ?: httpProvider
        // Never synthesize a transferable pair from separate, possibly stale answers.
        val completePair = (rpcModel != null && rpcProvider != null) || (httpModel != null && httpProvider != null)
        ManagedBot(
            id = id,
            title = meta?.line("title") ?: bot.line("display_name") ?: api.line("display_name")
                ?: api.line("bot_title") ?: displayTitle(id),
            description = (meta?.stringField("description") ?: bot.stringField("description")
                ?: api.stringField("description")).orEmpty().trim(),
            model = model?.takeIf(::validModel),
            provider = provider?.takeIf(providerId::matches),
            modelVerified = completePair &&
                (httpModel == null || rpcModel == null || httpModel == rpcModel) &&
                (httpProvider == null || rpcProvider == null || httpProvider == rpcProvider),
            skills = api.count() ?: bot.count(),
            primary = id.equals("default", true) || api.flag("is_default") || bot.flag("is_default"),
            active = api.flag("is_active") || bot.flag("is_active") || api.flag("active") || bot.flag("active") ||
                active.any { it.equals(id, true) },
            working = api.busy() || bot.busy(),
            hidden = meta?.flag("hidden") == true,
            pinned = meta?.flag("pinned") == true,
            previousNames = bot.optJSONArray("previous_names").strings(),
            path = paths.singleOrNull(),
            chatId = canonical?.stringField("resolved_id") ?: canonical?.stringField("id"),
            revision = bot.botRevision(),
            style = ProfileStyle.read(bot),
            editableMeta = bot.presentation(),
            identityIssue = when {
                paths.size > 1 -> "The two profile folders disagree. Refresh to check this Bot."
                canonical != null && canonical.stringField("id") == null && canonical.stringField("resolved_id") == null ->
                    "The gateway couldn’t identify this Bot’s chat. Refresh to check it."
                else -> null
            },
        )
    }.sortedByDescending { it.primary }
    return ProfileDirectory(rows, installations.singleOrNull(), unfinished, issue)
}
