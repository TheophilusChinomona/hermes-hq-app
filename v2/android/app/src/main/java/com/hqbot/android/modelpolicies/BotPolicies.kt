package com.hqbot.android.modelpolicies

import java.math.BigDecimal
import java.math.RoundingMode
import java.util.Locale

internal data class WindowPolicy(
    val input: String, val own: Long?, val main: Pick, val compression: String = "",
) : Policy {
    val sizes get() = listOf(1_000_000L, 400_000L, 256_000L, 200_000L, 128_000L, 64_000L)
        .filter { own == null || it < own }
    val caution get() = if (own != null && (parseWindow(input) ?: 0L) > own)
        "This exceeds the model’s reported window. Long chats may fail before Hermes can summarize them." else null
}

internal fun parseWindow(raw: String): Long? {
    if (raw.length > 40) return null
    val input = raw.trim().lowercase(Locale.ROOT)
    if (input in setOf("0", "automatic", "auto")) return 0
    val text = input.filterNot { it.isWhitespace() || it == ',' || it == '_' }.removeSuffix("tokens")
    val parts = Regex("""([0-9]+(?:\.[0-9]+)?)([km]?)""").matchEntire(text) ?: return null
    val scale = when (parts.groupValues[2]) { "m" -> 6; "k" -> 3; else -> 0 }
    val n = BigDecimal(parts.groupValues[1]).movePointRight(scale).setScale(0, RoundingMode.HALF_UP)
    return if (n >= BigDecimal(64_000) && n <= BigDecimal(100_000_000)) n.toLong() else null
}
internal fun tokens(value: Long): String = when {
    value == 0L -> "Automatic"
    value % 1_000_000L == 0L -> "${value / 1_000_000}M"
    value % 1_000L == 0L -> "${value / 1_000}K"
    else -> "%,d".format(Locale.US, value)
}

internal fun readWindow(config: Fields, info: Fields): WindowPolicy {
    val model = info.pick()
    val own = info["auto_context_length"]?.integer()?.takeIf { it > 0L }
    val length = config["model_context_length"]?.integer()
    val reported = info["config_context_length"]?.integer()
    // Only the flat settings API field is writable. A raw model object is not a patch target.
    ensure(length != null || config.isNotEmpty() && (reported != null || own != null) && config["model"] !is Map<*, *>)
    ensure(length == null || reported == null || length == reported,
        "Hermes reported two different context limits. Reload to check the default model.")
    val count = length ?: reported ?: 0L
    ensure(count >= 0L)
    val compression = config["compression"].fieldsOrEmpty()
    val threshold = (compression["threshold"] as? Number)?.toDouble()
    val summary = when {
        compression["enabled"] == false -> "Compression is off."
        threshold != null && threshold > 0 && threshold <= 1 -> "Hermes summarizes older messages at ${Math.round(100 * threshold)}% of the window."
        else -> ""
    }
    return WindowPolicy(if (count == 0L) "Automatic" else count.toString(), own, model, summary)
}

internal fun windowChange(old: WindowPolicy, edit: WindowPolicy): Change {
    val value = parseWindow(edit.input) ?: problem("Enter 64K to 100M tokens, or choose Automatic.")
    ensure(value != parseWindow(old.input), "Choose a different size.")
    return Change(
        listOfNotNull("Context window · ${old.input} → ${tokens(value)}", edit.caution,
            "Applies to new chats using this Bot’s default model."),
        Call(CONFIG, mapOf("config" to mapOf("model_context_length" to value))),
    ) { it is WindowPolicy && parseWindow(it.input) == value && it.main == old.main }
}

// Attach each original entry to its model. A move retains strings, endpoint
// metadata and plugin fields. Model IDs are case sensitive.
internal data class Backup(val pick: Pick, val source: Any? = null) {
    val endpoint get() = if (source is Map<*, *>) source.fields().text("base_url") else ""
    fun wire(): Any {
        val raw = source ?: return pick.wire().also { pick.check() }
        val original = readBackup(raw)
        if (original.pick == pick) return raw
        pick.check(allowModelOnly = endpoint.isNotEmpty())
        ensure(endpoint.isEmpty() || original.pick.provider == pick.provider,
            "Remove this custom endpoint entry and add a new fallback to change providers.")
        return if (raw is Map<*, *>) raw.fields() + pick.wire() else pick.wire()
    }
}
internal fun readBackup(raw: Any?): Backup {
    protectReplacement(raw)
    val pick = if (raw is String) {
        val split = raw.indexOf(':')
        if (split > 0) Pick(checkedId(raw.substring(0, split), 256), checkedId(raw.substring(split + 1)))
        else Pick("", checkedId(raw))
    } else {
        val row = raw.fields()
        ensure(safeEndpoint(row.text("base_url")), PROTECTED)
        row.pick()
    }
    ensure(!pick.empty)
    return Backup(pick, raw)
}
internal fun readChain(raw: Any?): List<Backup>? = raw?.items()?.map(::readBackup)
internal fun chainWire(chain: List<Backup>?): List<Any>? {
    val seen = mutableSetOf<Triple<String, String, String>>()
    return chain?.map { entry ->
        ensure(seen.add(Triple(entry.pick.provider.lowercase(Locale.ROOT), entry.pick.model, entry.endpoint)),
            "Remove duplicate fallback models.")
        entry.wire()
    }
}
internal fun chainSummary(chain: List<Backup>?): String = when {
    chain == null -> "Inherit fallbacks"
    chain.isEmpty() -> "No fallbacks"
    else -> chain.mapIndexed { i, entry -> "${i + 1}. ${entry.pick.title}" +
        if (entry.endpoint.isEmpty()) "" else " · Custom endpoint" }.joinToString("\n")
}
internal data class FallbackPolicy(
    val entries: List<Backup>, val legacy: Backup?, val reconcile: Boolean = false,
) : Policy {
    fun includeLegacy(): FallbackPolicy {
        val entry = legacy ?: problem(UNREADABLE)
        val same = entries.find { it.pick == entry.pick && it.endpoint == entry.endpoint }
        ensure(same == null || same.source == entry.source,
            "This model already has different settings. Review which entry to keep.")
        return copy(entries = if (same == null) entries + entry else entries, reconcile = true)
    }
}
internal fun readFallbacks(config: Fields): FallbackPolicy {
    val legacy = config["fallback_model"]?.takeUnless {
        (it is String && it.isBlank()) || (it is Map<*, *> && it.isEmpty())
    }?.let(::readBackup)
    return FallbackPolicy(readChain(config["fallback_providers"]).orEmpty(), legacy)
}
internal fun fallbackChange(old: FallbackPolicy, edit: FallbackPolicy): Change {
    ensure(edit.reconcile == (old.legacy != null), "Choose how to handle the older fallback first.")
    val entries = chainWire(edit.entries)!!
    val patch = mutableMapOf<String, Any?>("config" to mapOf("fallback_providers" to entries))
    if (edit.reconcile) patch["unset"] = listOf(listOf("fallback_model"))
    return Change(
        listOfNotNull("Current order\n${chainSummary(old.entries)}", "New order\n${chainSummary(edit.entries)}",
            old.legacy?.let { "Remove the older fallback setting for ${it.pick.title}." }),
        Call(CONFIG, patch), destructive = edit.reconcile || edit.entries.size < old.entries.size,
    ) { it is FallbackPolicy && it.legacy == null && it.entries.map { e -> e.source } == entries }
}

internal data class Helper(
    val id: String, val title: String, val hint: String, val inherit: String, val effective: Pick?,
    val pick: Pick, val effort: String, val endpoint: String, val locked: Boolean,
) {
    val follows get() = pick.provider in setOf("", "main", "auto") && pick.model.isEmpty()
    val summary get() = when {
        !follows -> pick.title
        pick.provider == "main" -> "Main model"
        inherit.isNotEmpty() -> "Automatic · Follows ${pretty(inherit)}"
        else -> "Automatic"
    }
    fun select(next: Pick): Helper {
        val inheritNow = next.provider in setOf("main", "auto") && next.model.isEmpty()
        return copy(pick = next, effort = if (next != pick) "" else effort,
            endpoint = if (inheritNow || next.provider != pick.provider) "" else endpoint)
    }
}
internal data class HelperPolicy(val main: Pick, val tasks: List<Helper>) : Policy
internal fun readHelpers(raw: Fields): HelperPolicy {
    val seen = mutableSetOf<String>()
    val tasks = raw["tasks"].items().map { item ->
        val row = item.fields()
        val task = checkedId(row.text("task"), 256)
        ensure(task.lowercase(Locale.ROOT) == task && task != "__reset__" && seen.add(task))
        val url = row.text("base_url")
        val effort = row.text("reasoning_effort")
        val locked = !safeEndpoint(url) || !row["api_key"].let { it == null || it == "" } ||
            !safeText(effort, 48)
        Helper(task, label(row["label"], pretty(task)), label(row["hint"], "", 320),
            label(row["inherit_from"], ""), row["effective"]?.fields()?.pick(), row.pick(),
            if (locked) "" else effort, if (locked) "" else url, locked)
    }
    return HelperPolicy(raw["main"].fieldsOrEmpty().pick(), tasks)
}
internal fun helperChange(old: HelperPolicy, edit: HelperPolicy): Change {
    ensure(old.tasks.map { it.id } == edit.tasks.map { it.id })
    val index = old.tasks.indices.singleOrNull { old.tasks[it] != edit.tasks[it] }
        ?: problem("Review one helper at a time.")
    val before = old.tasks[index]
    val next = edit.tasks[index]
    ensure(!before.locked, PROTECTED)
    if (!next.follows) next.pick.check()
    ensure(next.pick.provider.isNotEmpty() && next.effort in effortLevels && safeEndpoint(next.endpoint))
    ensure(before.pick.provider != next.pick.provider || before.endpoint.isEmpty() || next.endpoint.isNotEmpty(),
        "Hermes keeps the endpoint for this provider. Choose another provider to clear it.")
    val body = next.pick.wire() + mapOf(
        "scope" to "auxiliary", "task" to before.id, "base_url" to next.endpoint,
        "reasoning_effort" to next.effort.ifBlank { null }, "confirm_expensive_model" to false,
    )
    return Change(
        listOfNotNull("${before.title} · ${before.summary} → ${next.summary}",
            "Reasoning effort · ${next.effort.ifBlank { "Inherit" }}",
            if (before.endpoint != next.endpoint) "Remove this helper’s custom endpoint." else null,
            "Other helpers and the main model stay unchanged."),
        Call(SET_MODEL, body, "POST"),
    ) { value ->
        val task = (value as? HelperPolicy)?.tasks?.find { it.id == before.id }
        task != null && task.pick == next.pick && task.effort == next.effort && task.endpoint == next.endpoint
    }
}
