package com.hqbot.android.services

import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

internal const val MIXTURES = "/api/model/moa"
internal data class ModelSlot(
    val provider: String = "", val model: String = "", val enabled: Boolean = true, val effort: String = "",
) {
    val label get() = details(model, provider).ifEmpty { "Choose a model" }
    val valid get() = providerSlug(provider) && modelId(model)
    fun wire(reference: Boolean = false) = obj("provider" to provider, "model" to model,
        "enabled" to enabled.takeIf { reference }, "reasoning_effort" to effort.ifEmpty { null })
}
internal data class Backup(val slot: ModelSlot, val url: String = "", val source: Int? = null)
internal data class BackupList(
    val rows: List<Backup>, val legacy: Boolean, val editable: Boolean, val revision: List<Byte>,
)

private fun backupRecords(config: JSONObject): Pair<List<Any>, Boolean> {
    insist(config.isNull("fallback_providers") || config.opt("fallback_providers") is JSONArray,
        "The existing fallback format needs the full Hermes editor.")
    val raw = config.optJSONArray("fallback_providers") ?: JSONArray()
    val values = (0 until raw.length()).map { raw.get(it) }.toMutableList()
    val older = config.opt("fallback_model")
    val legacy = older is String && older.isNotBlank() || older is JSONObject && older.length() > 0
    if (legacy && older != null) values.add(older)
    return values to legacy
}

internal fun backups(config: JSONObject): BackupList {
    val (raw, legacy) = backupRecords(config)
    val digest = MessageDigest.getInstance("SHA-256").digest(JSONArray(raw).toString().toByteArray()).toList()
    var editable = config.editable()
    val entries = raw.mapIndexed { index, value ->
        val row = when (value) {
            is JSONObject -> value
            is String -> {
                insist(':' in value, "A saved fallback needs the full Hermes editor.")
                obj("provider" to value.substringBefore(':'), "model" to value.substringAfter(':'))
            }
            else -> problem("A saved fallback needs the full Hermes editor.")
        }
        val slot = ModelSlot(row.id("provider"), row.id("model"))
        val url = row.raw("base_url")
        insist(slot.valid && (url.isBlank() || endpointAddress(url) != null), "Review this fallback on the gateway before editing.")
        if (!row.editable() || row.namesList().any { sensitiveName(it) && !row.isNull(it) }) editable = false
        Backup(slot, url, index)
    }
    return BackupList(entries, legacy, editable, digest)
}

internal fun backupPayload(latest: JSONObject, before: BackupList, next: List<Backup>): JSONObject {
    insist(before.editable && backups(latest) == before, CHANGED)
    val (raw, legacy) = backupRecords(latest)
    val seen = mutableSetOf<Triple<String, String, String>>()
    val values = next.map { row ->
        insist(row.slot.valid && seen.add(Triple(row.slot.provider.lowercase(), row.slot.model, row.url)),
            "Choose different models for each fallback.")
        val source = row.source
        if (source != null) {
            insist(before.rows.getOrNull(source) == row, CHANGED)
            raw[source]
        } else {
            insist(row.url.isEmpty(), CHANGED)
            row.slot.wire()
        }
    }
    val body = obj("config" to obj("fallback_providers" to values))
    if (legacy) body.put("unset", JSONArray().put(JSONArray().put("fallback_model")))
    return body
}
internal suspend fun ServiceGateway.saveBackups(before: BackupList, next: List<Backup>) {
    checkAvailableSlots(next.filter { it.source == null }.map { it.slot })
    val body = backupPayload(request(CONFIG), before, next)
    request(CONFIG, "PUT", body).accepted()
    val after = backups(request(CONFIG))
    insist(!after.legacy && after.rows.map { it.copy(source = null) } == next.map { it.copy(source = null) }, UNCONFIRMED)
}
internal suspend fun ServiceGateway.checkAvailableSlots(slots: List<ModelSlot>) {
    if (slots.isEmpty()) return
    val catalog = modelCatalog()
    insist(slots.all { slot -> catalog.any { row ->
        row.slug == slot.provider && row.ready && row.editable && slot.valid &&
            (row.models.isEmpty() || row.models.any { it.id == slot.model })
    } }, "The available models changed. Refresh and choose again.")
}

internal val mixEfforts = listOf("", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra")
internal data class MixPreset(
    val name: String, val enabled: Boolean, val aggregator: ModelSlot, val references: List<ModelSlot>,
    val fanout: String = "user_turn", val degraded: String = "loud", val timeout: String = "",
    val referenceTemp: String = "", val aggregatorTemp: String = "",
) {
    fun issue(): String? = when {
        !validPart(name) -> "Use a valid preset name."
        references.isEmpty() -> "Add at least one reference model."
        (references + aggregator).any { !it.valid || it.provider.equals("moa", true) || it.effort !in mixEfforts } ->
            "Choose a provider and model for every slot. A preset can’t reference Mixture of Agents."
        !Regex("user_turn|per_iteration|every_n:(?:[2-9]|[1-9][0-9]+)").matches(fanout) -> "Choose a valid frequency."
        degraded !in listOf("loud", "silent") -> "Choose how to report missing responses."
        timeout.isNotEmpty() && timeout.toDoubleOrNull()?.let { it.isFinite() && it > 0 } != true -> "Enter a positive timeout."
        listOf(referenceTemp, aggregatorTemp).any { it.isNotBlank() && it.toDoubleOrNull()?.isFinite() != true } ->
            "Enter a numeric temperature or leave it blank."
        else -> null
    }
    fun wire(): JSONObject {
        issue()?.let { problem(it) }
        return obj("enabled" to enabled, "aggregator" to aggregator.wire(),
            "reference_models" to references.map { it.wire(true) }, "fanout" to fanout,
            "degraded_reference_policy" to degraded, "reference_timeout" to (timeout.toDoubleOrNull() ?: JSONObject.NULL),
            "reference_temperature" to (referenceTemp.toDoubleOrNull() ?: JSONObject.NULL),
            "aggregator_temperature" to (aggregatorTemp.toDoubleOrNull() ?: JSONObject.NULL))
    }
}
internal fun presetName(value: String) = value.trim().lowercase().replace(Regex("[^a-z0-9-]+"), "_").trim('_').take(40)
internal data class Mixtures(
    val presets: Map<String, MixPreset>, val default: String, val active: String, val editable: Boolean,
) {
    fun updated(value: MixPreset) = copy(presets = presets + (value.name to value))
    fun remove(name: String): Mixtures {
        insist(presets.size > 1 && name in presets, "Keep at least one preset.")
        val next = presets - name
        return Mixtures(next, if (name == default) next.keys.sorted().first() else default, if (name == active) "" else active, editable)
    }
    fun wire(): JSONObject {
        insist(editable && default in presets && (active.isEmpty() || active in presets) &&
            presets.keys.map { it.lowercase() }.distinct().size == presets.size, "Review the default and active presets.")
        val rows = obj()
        for ((name, entry) in presets) {
            insist(name == entry.name)
            rows.put(name, entry.wire())
        }
        // Older Hermes versions read the top-level copy of the default preset.
        return presets.getValue(default).wire().put("presets", rows).put("default_preset", default).put("active_preset", active)
    }
}

internal fun mixturesFrom(raw: JSONObject): Mixtures {
    val all = raw.optJSONObject("presets")?.takeIf { it.length() > 0 } ?: obj("default" to raw)
    var editable = raw.editable()
    fun slot(row: JSONObject): ModelSlot {
        if (row.namesList().any { sensitiveName(it) || it == "base_url" && row.raw(it).isNotEmpty() } || !row.editable()) editable = false
        return ModelSlot(row.id("provider").takeIf(::providerSlug).orEmpty(), row.id("model").takeIf(::modelId).orEmpty(),
            row.flag("enabled", true), row.text("reasoning_effort"))
    }
    val presets = all.namesList().sorted().associateWith { name ->
        insist(validPart(name), "This preset name needs review on the gateway.")
        val data = all.optJSONObject(name) ?: problem(CHANGED)
        if (!data.editable()) editable = false
        fun number(key: String) = (data.opt(key) as? Number)?.toDouble()?.takeIf { it.isFinite() }?.toString().orEmpty()
        MixPreset(name, data.flag("enabled", true), slot(data.nested("aggregator")).copy(enabled = true),
            data.rows("reference_models").map(::slot), data.text("fanout").ifEmpty { "user_turn" },
            data.text("degraded_reference_policy").ifEmpty { "loud" }, number("reference_timeout"),
            number("reference_temperature"), number("aggregator_temperature"))
    }
    return Mixtures(presets, raw.id("default_preset").takeIf { it in presets } ?: presets.keys.first(),
        raw.id("active_preset"), editable)
}
internal suspend fun ServiceGateway.mixtures(): Mixtures {
    insist(profile == "default", "Mixture presets belong to the default Bot.")
    return mixturesFrom(request(MIXTURES))
}
internal suspend fun ServiceGateway.saveMixtures(before: Mixtures, next: Mixtures) {
    insist(profile == "default" && before.editable && next.editable, CHANGED)
    val wire = next.wire()
    val old = before.presets.values.flatMap { it.references + it.aggregator }.toSet()
    checkAvailableSlots(next.presets.values.flatMap { it.references + it.aggregator }.filter { it !in old })
    insist(mixtures() == before, CHANGED)
    request(MIXTURES, "PUT", wire).accepted()
    insist(mixtures() == mixturesFrom(wire), UNCONFIRMED)
}
