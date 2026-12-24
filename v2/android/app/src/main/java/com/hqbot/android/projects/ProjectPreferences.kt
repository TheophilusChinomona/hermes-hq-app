package com.hqbot.android.projects

import com.hqbot.android.HqApi
import org.json.JSONArray
import org.json.JSONObject

// GatewaySync and SessionStore+Sync keep one versioned document on the default roster row.
// Project IDs address RPCs. These keys are normalized working folders (or id:<profile>/<id>).
internal const val SESSION_DOCUMENT = "hermes-hq-sync.sessions"
internal const val SETTINGS_UNAVAILABLE = "Project settings couldn’t be read. Refresh projects to try again."
internal const val CHANGED_ELSEWHERE = "This setting changed on another device. Refresh projects and review it again."

internal val projectColors = com.hqbot.android.projectlook.projectColorNames

internal val reasoningChoices = linkedMapOf(
    "none" to "Off", "minimal" to "Minimal", "low" to "Low", "medium" to "Medium",
    "high" to "High", "xhigh" to "Extra high", "max" to "Max", "ultra" to "Ultra",
)

/** Keep emoji families, modifiers, keycaps and paired regional indicators intact even on API 26. */
internal fun oneMark(text: String, replacing: String? = null): String? {
    val raw = text.trim()
    if (raw.isBlank() || raw.length > 256 || raw.any { it.isISOControl() }) return null
    val starts = mutableListOf<Int>()
    var offset = 0
    var regional = 0
    var joinNext = false
    while (offset < raw.length) {
        val cp = Character.codePointAt(raw, offset)
        val flag = cp in 0x1f1e6..0x1f1ff
        val extend = cp == 0x200d || cp in 0xfe00..0xfe0f || cp in 0x1f3fb..0x1f3ff ||
            cp in 0xe0020..0xe007f || Character.getType(cp) == Character.NON_SPACING_MARK.toInt() ||
            Character.getType(cp) == Character.ENCLOSING_MARK.toInt()
        if (offset == 0 || (!extend && !joinNext && !(flag && regional % 2 == 1))) starts += offset
        regional = if (flag) regional + 1 else 0
        joinNext = cp == 0x200d
        offset += Character.charCount(cp)
    }
    val last = raw.substring(starts.last())
    val picked = if (starts.size > 1 && last == replacing) raw.substring(0, starts[1]) else last
    return picked.takeIf { it.length <= 64 && it.isNotBlank() }
}

internal fun Project.effectiveLook(options: ProjectOptions): ProjectLook {
    if (!options.look.empty || options.explicitFolder) return options.look
    val colorIndex = color.toIntOrNull()?.takeIf { it in projectColors.indices }
        ?: projectColors.indexOfFirst { it.equals(color, ignoreCase = true) }.takeIf { it >= 0 }
    val emoji = oneMark(icon)?.takeIf { it == icon }
    return ProjectLook(emoji, null, colorIndex)
}

private val mapFields = listOf(
    "projectBots", "codingProjects", "projectBranchRows", "projectKeep", "projectPinsLocal", "projectPins",
    "projectNotify", "projectSorts", "projectAutoDone", "projectNewChat", "projectLooks",
)

internal data class SessionDocument(
    val profile: String,
    val revision: Long?,
    val timestamp: Long,
    val data: JSONObject,
    val names: Map<String, String>,
) {
    fun preferences(): ProjectPreferences {
        val favorites = data.optJSONArray("favoriteProjects").words().toSet()
        val archived = data.optJSONArray("archivedProjects").words().toSet()
        val keys = (favorites + archived).toMutableSet()
        mapFields.forEach { field ->
            data.optJSONObject(field)?.keys()?.let { iterator -> while (iterator.hasNext()) keys.add(iterator.next()) }
        }
        fun map(field: String) = data.optJSONObject(field)
        val all = keys.associateWith { key ->
            val look = map("projectLooks")?.optJSONObject(key)
            val mark = ProjectLook.fromJson(look).visualOnly()
            val newChat = map("projectNewChat")?.optJSONObject(key)
            val model = newChat?.word("model")
            ProjectOptions(
                favorite = key in favorites, archived = key in archived,
                defaultBot = map("projectBots")?.word(key),
                coding = map("codingProjects")?.flag(key) == true,
                branchRows = map("projectBranchRows")?.flag(key) == true,
                keep = map("projectKeep")?.flag(key) == true,
                localPins = map("projectPinsLocal")?.flag(key) == true,
                pins = map("projectPins")?.optJSONArray(key).words().distinct(),
                notify = map("projectNotify")?.word(key)?.takeIf { it in listOf("all", "needsMe", "mute") } ?: "all",
                sort = ProjectSort.entries.firstOrNull { it.raw == map("projectSorts")?.word(key) } ?: ProjectSort.NeedsFirst,
                autoDone = AutoDone.parse(map("projectAutoDone")?.word(key)),
                look = mark, explicitFolder = look != null && mark.empty,
                model = model,
                provider = if (model == null) null else newChat?.word("provider"),
                reasoning = newChat?.word("reasoning"),
            )
        }
        return ProjectPreferences(all, data.optJSONArray("projectOrder").words().distinct(), names, favorites.toList())
    }

    /** Apply only the fields edited in this interaction to a fresh copy, retaining unrelated keys and settings. */
    fun patched(key: String, before: ProjectOptions, next: ProjectOptions): SessionDocument {
        val remote = preferences()[key]
        val result = JSONObject(data.toString())
        fun changed(old: Any?, new: Any?, current: Any?): Boolean {
            if (old == new || current == new) return false
            if (current != old) throw ProjectFailure(CHANGED_ELSEWHERE)
            return true
        }
        fun membership(field: String, old: Boolean, new: Boolean, current: Boolean) {
            if (!changed(old, new, current)) return
            if (result.has(field) && result.optJSONArray(field) == null) throw ProjectFailure(SETTINGS_UNAVAILABLE)
            val entries = result.optJSONArray(field).words() - key
            result.put(field, JSONArray(if (new) entries + key else entries))
        }
        fun put(field: String, value: Any?) {
            if (result.has(field) && result.optJSONObject(field) == null) throw ProjectFailure(SETTINGS_UNAVAILABLE)
            val group = result.optJSONObject(field) ?: JSONObject().also { result.put(field, it) }
            if (value == null) group.remove(key) else group.put(key, value)
        }
        fun update(field: String, old: Any?, new: Any?, current: Any?, value: Any? = new) {
            if (changed(old, new, current)) put(field, value)
        }
        membership("favoriteProjects", before.favorite, next.favorite, remote.favorite)
        membership("archivedProjects", before.archived, next.archived, remote.archived)
        update("projectBots", before.defaultBot, next.defaultBot, remote.defaultBot)
        update("codingProjects", before.coding, next.coding, remote.coding)
        update("projectBranchRows", before.branchRows, next.branchRows, remote.branchRows)
        update("projectKeep", before.keep, next.keep, remote.keep)
        update("projectPinsLocal", before.localPins, next.localPins, remote.localPins)
        update("projectNotify", before.notify, next.notify, remote.notify)
        update("projectSorts", before.sort, next.sort, remote.sort, next.sort.raw)
        update("projectAutoDone", before.autoDone, next.autoDone, remote.autoDone, next.autoDone.wire)
        if (before.pins != next.pins) {
            val removing = (before.pins - next.pins.toSet()).toSet()
            val adding = next.pins - before.pins.toSet()
            val merged = (adding + remote.pins.filterNot { it in removing }).distinct()
            put("projectPins", JSONArray(merged))
        }
        // Preserve fields owned by other clients even if they changed while this picker was open.
        fun ProjectOptions.mark() = listOf(look.emoji, look.symbol, look.color, look.style, explicitFolder)
        if (changed(before.mark(), next.mark(), remote.mark())) {
            val look = result.optJSONObject("projectLooks")?.optJSONObject(key) ?: JSONObject()
            put("projectLooks", next.look.toJson(look))
        }
        val defaults = result.optJSONObject("projectNewChat")?.optJSONObject(key) ?: JSONObject()
        if (changed(before.model to before.provider, next.model to next.provider, remote.model to remote.provider)) {
            defaults.put("model", next.model)
            defaults.put("provider", next.provider.takeIf { next.model != null })
            put("projectNewChat", defaults)
        }
        if (changed(before.reasoning, next.reasoning, remote.reasoning)) {
            defaults.put("reasoning", next.reasoning)
            put("projectNewChat", defaults)
        }
        return copy(data = result)
    }

    fun reordered(before: List<String>, next: List<String>): SessionDocument {
        if (data.has("projectOrder") && data.optJSONArray("projectOrder") == null) throw ProjectFailure(SETTINGS_UNAVAILABLE)
        val remote = data.optJSONArray("projectOrder").words().distinct()
        if (next == remote || before == next) return this
        if (remote != before) throw ProjectFailure(CHANGED_ELSEWHERE)
        return copy(data = JSONObject(data.toString()).put("projectOrder", JSONArray(next.distinct())))
    }

    fun writeParams(now: Long): JSONObject {
        val envelope = json("v" to 1, "at" to maxOf(timestamp + 1, now), "by" to "Android", "data" to data)
        if (envelope.toString().toByteArray(Charsets.UTF_8).size > 60_000)
            throw ProjectFailure("The Sessions settings are too large to sync. No changes were saved.")
        val params = json("name" to profile, "ui_meta" to json(SESSION_DOCUMENT to envelope))
        if (revision != null) params.put("ui_meta_expected_revisions", json(SESSION_DOCUMENT to revision))
        return params
    }
}

internal fun sessionDocument(roster: JSONObject): SessionDocument {
    val rows = roster.requiredRows("profiles", SETTINGS_UNAVAILABLE)
    val row = rows.firstOrNull { it.word("name") == "default" } ?: rows.firstOrNull { it.flag("is_default") }
        ?: throw ProjectFailure(SETTINGS_UNAVAILABLE)
    val names = rows.mapNotNull { profile ->
        val id = profile.word("name") ?: return@mapNotNull null
        id to (profile.word("display_name") ?: id)
    }.toMap()
    val meta = row.optJSONObject("ui_meta")
    if (meta == null && row.has("ui_meta") && !row.isNull("ui_meta")) throw ProjectFailure(SETTINGS_UNAVAILABLE)
    val envelope = meta?.optJSONObject(SESSION_DOCUMENT)
    // Native clocks can include fractional milliseconds. Writing the next integer still advances the stamp.
    val at = (envelope?.opt("at") as? Number)?.toDouble()?.takeIf { it.isFinite() && it >= 0 && it < 9.0e15 }
    if (meta?.has(SESSION_DOCUMENT) == true && (envelope == null || envelope.count("v") != 1 ||
            at == null || envelope.optJSONObject("data") == null)
    ) throw ProjectFailure("This version of HQ can’t update these Sessions settings.")
    val revisions = row.optJSONObject("ui_meta_revisions")
    val revision = if (revisions != null) {
        if (revisions.has(SESSION_DOCUMENT)) revisions.whole(SESSION_DOCUMENT) ?: throw ProjectFailure(SETTINGS_UNAVAILABLE)
        else 0L
    } else null
    return SessionDocument(
        row.word("name") ?: "default", revision, at?.toLong() ?: 0L,
        envelope?.optJSONObject("data") ?: JSONObject(), names,
    )
}

internal suspend fun readSessionDocument(api: HqApi) =
    sessionDocument(api.rpc("profiles.list", json("include_sessions" to false)))

internal suspend fun updateSettings(
    api: HqApi,
    key: String,
    before: ProjectOptions,
    next: ProjectOptions,
): ProjectPreferences = updateSessionDocument(api) { it.patched(key, before, next) }

internal suspend fun updateSessionDocument(
    api: HqApi, patch: (SessionDocument) -> SessionDocument,
): ProjectPreferences {
    repeat(2) {
        val latest = readSessionDocument(api)
        val merged = patch(latest)
        if (merged.data.toString() == latest.data.toString()) return latest.preferences()
        val answer = api.rpc("profiles.configure", merged.writeParams(System.currentTimeMillis()))
        val applied = answer.optJSONObject("applied")
        if (applied?.flag("ui_meta") == true && answer.opt("ok") != false) return merged.preferences()
        if (applied?.has("ui_meta_conflicts") != true) throw ProjectFailure("Hermes didn’t save the project settings.")
    }
    throw ProjectFailure(CHANGED_ELSEWHERE)
}
