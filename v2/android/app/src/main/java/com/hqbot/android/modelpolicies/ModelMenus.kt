package com.hqbot.android.modelpolicies

import java.util.Locale

internal const val MENU_DOC = "hermes-hq-sync.providers"
internal const val SETTINGS_DOC = "hermes-hq-sync.settings"
internal const val PINS_DOC = "hermes-hq-sync.pins"
internal const val SYNC_UNAVAILABLE = "This gateway does not provide preference revisions. These settings are read-only."
internal const val TOO_LARGE = "This shared preference record exceeds 60 KB. No changes were sent."
internal const val ROSTER = "profiles.list"
internal const val CONFIGURE = "profiles.configure"
internal val rosterParams: Fields = mapOf("include_sessions" to false)

internal fun ownerRow(roster: Fields): Fields =
    roster.checked()["profiles"].items().map { it.fields() }.singleOrNull { it["name"] == "default" }
        ?: problem("Connect to the default Hermes profile to use shared model settings.")

// iOS clocks use fractional epoch milliseconds. Retain the wire value in
// untouched records, rounding up only to compute a strictly newer clock.
internal fun Any?.syncTime(): Long {
    val value = (this as? Number)?.toDouble() ?: problem(UNREADABLE)
    ensure(value.isFinite() && value in 0.0..9_007_199_254_740_990.0)
    return kotlin.math.ceil(value).toLong()
}

// A fresh envelope is used only at the network boundary. The editor retains
// typed menu or Tile values and a revision, never the rest of ui_meta.
internal class SyncDocument(val key: String, val raw: Fields, val revision: Long?) {
    val data = raw["data"].fieldsOrEmpty()
    val at = raw["at"]?.syncTime() ?: 0L
    val version get() = stamp(listOf(revision, raw))
    fun nextAt(now: Long) = maxOf(now, at + 1)
    fun params(updated: Fields, now: Long): Fields {
        ensure(key == MENU_DOC || key == SETTINGS_DOC)
        val rev = revision ?: problem(SYNC_UNAVAILABLE)
        ensure(updated != data, "These settings have already been saved.")
        val envelope = raw + mapOf("v" to 1, "at" to nextAt(now), "by" to "HQ on Android", "data" to updated)
        ensure(wireSize(envelope) <= 60_000, TOO_LARGE)
        // UserDefaults stores some unrelated collections as typed Base64 Data.
        // Preserve those exact bytes while screening the rest of the replacement.
        val scrubbed = if (key == SETTINGS_DOC) updated.mapValues { (k, entry) ->
            if (entry == data[k] && entry is Map<*, *>) {
                val v = entry["v"]
                if (v is Map<*, *> && v.keys == setOf("d") && v["d"] is String) {
                    val bytes = try {
                        java.util.Base64.getDecoder().decode(v["d"] as String)
                    } catch (_: IllegalArgumentException) { problem(PROTECTED) }
                    val decoded = bytes.toString(Charsets.UTF_8)
                    ensure(safeText(decoded, 65536), PROTECTED)
                    entry.fields() - "v"
                } else entry
            } else entry
        } else updated
        protectReplacement(envelope + ("data" to scrubbed))
        return mapOf("name" to "default", "ui_meta" to mapOf(key to envelope),
            "ui_meta_expected_revisions" to mapOf(key to rev))
    }
}
internal fun syncDocument(row: Fields, key: String): SyncDocument {
    ensure(row["name"] == "default")
    val meta = row["ui_meta"].fieldsOrEmpty()
    val revisions = row["ui_meta_revisions"]?.fields()
    val raw = meta[key].fieldsOrEmpty()
    val rev = revisions?.let { if (key in it) it[key].integer() else 0L }
    ensure(rev == null || rev >= 0)
    if (key in meta) {
        ensure(raw["v"].integer() == 1L)
        raw["at"].syncTime()
        raw["data"].fields()
    } else ensure(rev == null || rev == 0L)
    return SyncDocument(key, raw, rev)
}
internal fun verifySyncReply(reply: Fields, key: String) {
    val applied = reply["applied"].fieldsOrEmpty()
    ensure(key !in applied["ui_meta_conflicts"].fieldsOrEmpty(), STALE)
    ensure(!reply.hasError() && applied["ui_meta"] == true, UNVERIFIED)
}
private fun wireSize(v: Any?): Long = when (v) {
    is String -> 2L + v.toByteArray(Charsets.UTF_8).size + v.sumOf { ch ->
        when (ch) {
            '"', '\\', '/' -> 1L
            in '\u0000'..'\u001f' -> 5L
            else -> 0L
        }
    }
    is Map<*, *> -> 2L + v.entries.sumOf { wireSize(it.key) + 1L + wireSize(it.value) } + maxOf(0, v.size - 1)
    is List<*> -> 2L + v.sumOf { wireSize(it) } + maxOf(0, v.size - 1)
    is Number, is Boolean, null -> v.toString().length.toLong()
    else -> problem(UNREADABLE)
}
internal fun providerKey(id: String) = id.trim().lowercase(Locale.ROOT)
internal fun modelKey(provider: String, model: String) = "${providerKey(provider)}::${model.trim()}"

/** A read-only view of the gateway's menu preferences for other Android pickers.
 * Display labels never replace a provider slug or a case-sensitive request ID. */
class ModelMenus internal constructor(
    internal val providers: Map<String, String> = emptyMap(),
    internal val models: Map<String, String> = emptyMap(),
    internal val hidden: Set<String> = emptySet(),
    internal val extra: Map<String, List<String>> = emptyMap(),
) {
    fun providerName(provider: String): String? = providers[providerKey(provider)]
    fun modelName(provider: String, model: String): String? = models[modelKey(provider, model)]
    fun providerHidden(provider: String): Boolean = modelKey(provider, "*") in hidden
    fun modelHidden(provider: String, model: String): Boolean = modelKey(provider, model) in hidden
    fun visibleModels(provider: String, ids: List<String>, current: String? = null): List<String> {
        val keep = current?.takeIf { validId(it) }
        if (providerHidden(provider)) return listOfNotNull(keep)
        val all = (ids + extra[providerKey(provider)].orEmpty()).filter { validId(it) }.distinct()
        val choices = if (keep != null && keep !in all) listOf(keep) + all else all
        return choices.filter { it == keep || !modelHidden(provider, it) }
    }
    internal fun copy(
        providers: Map<String, String> = this.providers, models: Map<String, String> = this.models,
        hidden: Set<String> = this.hidden, extra: Map<String, List<String>> = this.extra,
    ) = ModelMenus(providers, models, hidden, extra)
    override fun equals(other: Any?) = other is ModelMenus && providers == other.providers && models == other.models &&
        hidden == other.hidden && extra == other.extra
    override fun hashCode() = listOf(providers, models, hidden, extra).hashCode()
}

internal data class MenuPolicy(val menus: ModelMenus) : Policy {
    fun rename(provider: String, model: String?, input: String): MenuPolicy {
        ensure(safeText(input, 100), "Use a name of up to 100 characters without private values or addresses.")
        val key = if (model != null) modelKey(provider, model) else providerKey(provider)
        val values = if (model != null) menus.models else menus.providers
        val changed = if (input.isBlank()) values - key else values + (key to input.trim())
        return MenuPolicy(if (model == null) menus.copy(providers = changed) else menus.copy(models = changed))
    }
    fun show(provider: String, ids: List<String>, visible: Boolean): MenuPolicy {
        val keys = ids.map { modelKey(provider, it) }.toSet()
        return MenuPolicy(menus.copy(hidden = if (visible) menus.hidden - keys else menus.hidden + keys))
    }
    fun add(provider: Provider, model: String): MenuPolicy {
        val key = providerKey(provider.id)
        val list = menus.extra[key].orEmpty()
        ensure(key != "moa", "Create a preset in Mixture of Agents first.")
        ensure(validId(model, 256) && model !in list && model !in provider.models,
            "Enter a new model ID without spaces, addresses or private values.")
        return MenuPolicy(menus.copy(extra = menus.extra + (key to (list + model)),
            hidden = menus.hidden - modelKey(key, model)))
    }
    fun remove(provider: String, model: String): MenuPolicy {
        val key = providerKey(provider)
        val list = menus.extra[key].orEmpty()
        ensure(model in list)
        val remaining = list - model
        return MenuPolicy(menus.copy(
            extra = if (remaining.isEmpty()) menus.extra - key else menus.extra + (key to remaining),
            hidden = menus.hidden - modelKey(key, model), models = menus.models - modelKey(key, model),
        ))
    }
}

internal fun readMenus(data: Fields): MenuPolicy {
    fun names(field: String) = data[field].fieldsOrEmpty().mapValues { (key, value) ->
        ensure(safeText(key, 1024) && safeText(value.string(), 100), PROTECTED)
        value.string()
    }
    val hidden = data["hidden"].itemsOrEmpty().map {
        val key = it.string()
        ensure(safeText(key, 1024), PROTECTED)
        key
    }.toSet()
    val extra = data["extra"].fieldsOrEmpty().mapValues { (key, ids) ->
        ensure(validId(key, 256), PROTECTED)
        ids.items().map { checkedId(it.string()) }
    }
    return MenuPolicy(ModelMenus(names("providers"), names("models"), hidden, extra))
}
internal fun menuData(previous: Fields, old: ModelMenus, next: ModelMenus): Fields = previous.toMutableMap().apply {
    if (old.providers != next.providers) put("providers", next.providers)
    if (old.models != next.models) put("models", next.models)
    if (old.hidden != next.hidden) put("hidden", next.hidden.sorted())
    if (old.extra != next.extra) put("extra", next.extra)
}
internal fun menuChange(old: ModelMenus, next: ModelMenus): Change {
    val lines = buildList {
        fun names(before: Map<String, String>, after: Map<String, String>) {
            for (id in before.keys + after.keys) {
                if (before[id] != after[id]) add("$id · ${before[id] ?: "Original name"} → ${after[id] ?: "Original name"}")
            }
        }
        names(old.providers, next.providers)
        names(old.models, next.models)
        (next.hidden - old.hidden).sorted().forEach { add("Hide · $it") }
        (old.hidden - next.hidden).sorted().forEach { add("Show · $it") }
        for (id in old.extra.keys + next.extra.keys) {
            val before = old.extra[id].orEmpty()
            val after = next.extra[id].orEmpty()
            (after - before.toSet()).forEach { add("Add model · $id · $it") }
            (before - after.toSet()).forEach { add("Remove added model · $id · $it") }
        }
        add("Menus on this gateway keep using the original request IDs. Existing chat choices stay in place.")
    }
    return Change(lines, action = "Save menus") { it is MenuPolicy && it.menus == next }
}
