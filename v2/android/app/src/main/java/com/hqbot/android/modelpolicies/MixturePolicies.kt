package com.hqbot.android.modelpolicies

import java.util.Locale

internal fun presetSlug(input: String): String {
    val slug = input.trim().lowercase(Locale.ROOT).replace(Regex("""[^\p{L}\p{N}-]+"""), "_")
        .trim('_').take(40).trimEnd('_')
    return slug.dropLastWhile { it.isHighSurrogate() }
}

internal data class Slot(
    val pick: Pick = Pick.Empty,
    val effort: String = "",
    val enabled: Boolean = true,
    val extras: Fields = emptyMap(),
) {
    fun wire(reference: Boolean): Fields {
        pick.check()
        ensure(!pick.provider.equals("moa", true), "A preset cannot use Mixture of Agents as one of its models.")
        ensure(effort in effortLevels, "Choose a supported reasoning effort.")
        return (extras + pick.wire()).toMutableMap().apply {
            if (effort.isNotEmpty()) put("reasoning_effort", effort)
            if (reference) put("enabled", enabled)
        }
    }
    fun summary(): String = listOf(pick.title, if (enabled) "" else "Off", effort).filter { it.isNotEmpty() }.joinToString(" · ")
}
private fun readSlot(value: Any?, reference: Boolean): Slot {
    val row = value.fieldsOrEmpty()
    val fields = listOf("provider", "model", "reasoning_effort") + if (reference) listOf("enabled") else emptyList()
    ensure(safeEndpoint(row.text("base_url")), PROTECTED)
    return Slot(row.pick(), row.effort(), !reference || row.flag("enabled", true), row - fields)
}

private val mirroredKeys = setOf(
    "aggregator", "aggregator_temperature", "reference_models", "reference_temperature",
    "reference_timeout", "degraded_reference_policy", "fanout", "enabled",
)
private fun decimal(value: String, timeout: Boolean = false): Double? {
    if (value.isEmpty()) return null
    val n = value.toDoubleOrNull()
    ensure(n != null && n.isFinite() && n >= 0 && (!timeout || n > 0),
        if (timeout) "Use a positive reference timeout or leave it blank."
        else "Enter a nonnegative temperature or leave it blank.")
    return n
}
private fun Any?.numberInput(): String = when (this) {
    null -> ""
    is Number -> this.toDouble().takeIf { it.isFinite() }?.toString()?.removeSuffix(".0") ?: problem(UNREADABLE)
    else -> problem(UNREADABLE)
}
internal data class Mixture(
    val name: String,
    val aggregator: Slot = Slot(),
    val references: List<Slot> = listOf(Slot()),
    val enabled: Boolean = true,
    val fanout: String = "user_turn",
    val reportFailures: Boolean = true,
    val timeout: String = "",
    val referenceTemp: String = "",
    val aggregatorTemp: String = "",
    val extras: Fields = emptyMap(),
) {
    fun wire(): Fields {
        ensure(references.isNotEmpty(), "Keep at least one reference model in $name.")
        ensure(fanout in setOf("user_turn", "per_iteration") ||
            (fanout.startsWith("every_n:") && fanout.substringAfter(':').toIntOrNull()?.let { it >= 2 } == true &&
                fanout.substringAfter(':').all { it in '0'..'9' }), "Choose a frequency of at least two iterations.")
        return extras + mapOf(
            "enabled" to enabled,
            "aggregator" to aggregator.wire(false),
            "reference_models" to references.map { it.wire(true) },
            "fanout" to fanout,
            "degraded_reference_policy" to if (reportFailures) "loud" else "silent",
            "reference_timeout" to decimal(timeout, true),
            "reference_temperature" to decimal(referenceTemp),
            "aggregator_temperature" to decimal(aggregatorTemp),
        )
    }
    fun summary(): String = buildList {
        add("$name · ${if (enabled) "Shown" else "Off"}")
        add("Aggregator · ${aggregator.summary()}")
        references.forEachIndexed { index, slot -> add("Reference ${index + 1} · ${slot.summary()}") }
        add(when (fanout) {
            "user_turn" -> "Once per message"
            "per_iteration" -> "Every iteration"
            else -> "Every ${fanout.substringAfter(':')} iterations"
        })
        add(if (reportFailures) "Report failed references" else "Continue quietly if a reference fails")
        add("Timeout · ${timeout.ifBlank { "Default" }}${if (timeout.isEmpty()) "" else " seconds"}")
        add("Reference temperature · ${referenceTemp.ifBlank { "Default" }}")
        add("Aggregator temperature · ${aggregatorTemp.ifBlank { "Default" }}")
    }.joinToString("\n")
}

internal data class MixturePolicy(
    val presets: List<Mixture>,
    val primary: String,
    val active: String,
    val extras: Fields = emptyMap(),
) : Policy {
    fun add(input: String, source: Mixture? = null): MixturePolicy {
        ensure(safeText(input, 100), "Use a name without addresses or private values.")
        val name = presetSlug(input)
        ensure(validId(name) && name.any { it.isLetterOrDigit() }, "Use letters or numbers in the name.")
        ensure(presets.none { it.name.equals(name, true) }, "Choose a different preset name.")
        val item = source?.copy(name = name, enabled = true) ?: Mixture(name)
        return copy(presets = presets + item, primary = primary.ifEmpty { name })
    }
    fun remove(name: String): MixturePolicy {
        val kept = presets.filterNot { it.name == name }
        ensure(kept.isNotEmpty() && kept.size < presets.size, "Keep at least one preset.")
        return copy(presets = kept, primary = if (primary == name) kept.minOf { it.name } else primary,
            active = if (active == name) "" else active)
    }
    fun wire(): Fields {
        val names = presets.map { it.name }
        ensure(names.isNotEmpty() && names.map { it.lowercase(Locale.ROOT) }.distinct().size == names.size,
            "Give each preset a different name.")
        ensure(primary in names && (active.isEmpty() || active in names), "Choose an existing default and active preset.")
        val all = presets.associate { checkedId(it.name) to it.wire() }
        // The API replaces the complete record. Older readers use the flat mirror.
        return extras + all.getValue(primary).filterKeys { it in mirroredKeys } +
            mapOf("presets" to all, "default_preset" to primary, "active_preset" to active)
    }
}

internal fun readMixture(raw: Fields): MixturePolicy {
    val record = raw - listOf("ok", "error", "success")
    protectReplacement(record)
    val all = record["presets"].fieldsOrEmpty().ifEmpty {
        ensure("aggregator" in record || "reference_models" in record || "presets" in record)
        mapOf("default" to record.filterKeys { it in mirroredKeys })
    }
    val presets = all.toSortedMap().map { (key, value) ->
        val p = value.fields()
        val failed = p.text("degraded_reference_policy").ifEmpty { "loud" }
        ensure(failed in setOf("silent", "loud"))
        Mixture(
            name = checkedId(key), aggregator = readSlot(p["aggregator"], false),
            references = p["reference_models"].itemsOrEmpty().map { readSlot(it, true) },
            enabled = p.flag("enabled", true), fanout = p.plain("fanout", 48).ifEmpty { "user_turn" },
            reportFailures = failed == "loud", timeout = p["reference_timeout"].numberInput(),
            referenceTemp = p["reference_temperature"].numberInput(),
            aggregatorTemp = p["aggregator_temperature"].numberInput(), extras = p - mirroredKeys,
        )
    }
    return MixturePolicy(
        presets, record.optionalId("default_preset").ifEmpty { presets.first().name }, record.optionalId("active_preset"),
        record - mirroredKeys - listOf("presets", "default_preset", "active_preset"),
    )
}
internal fun mixtureChange(old: MixturePolicy, edit: MixturePolicy): Change {
    val payload = edit.wire()
    val removed = old.presets.filter { p -> edit.presets.none { it.name == p.name } }
    val lines = buildList {
        add("Default · ${edit.primary}\nActive · ${edit.active.ifEmpty { "None" }}")
        removed.forEach { add("Delete preset · ${it.name}") }
        edit.presets.filterNot { it in old.presets }.forEach { add(it.summary()) }
        if (edit.presets.none { it.enabled }) add("No preset will be offered in the model menu.")
        add("Selecting a preset in chat can make several model requests per message.")
    }
    val expected = readMixture(payload)
    return Change(lines, Call(MOA, payload), destructive = removed.isNotEmpty()) {
        it is MixturePolicy && it == expected
    }
}
