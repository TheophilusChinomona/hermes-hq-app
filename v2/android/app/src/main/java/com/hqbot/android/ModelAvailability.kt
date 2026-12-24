package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

private val ordinaryEfforts = listOf("low", "medium", "high")
private val effortNames = DefaultEffort.entries.map { it.wire }

internal data class PickOptions(
    val available: Boolean = true,
    val efforts: List<String> = ordinaryEfforts,
    val fast: Boolean = false,
) {
    fun accepts(choice: ModelChoice) = available && (choice.reasoning.isEmpty() || choice.reasoning in efforts)
    fun constrain(choice: ModelChoice) = if (accepts(choice)) choice else choice.copy(reasoning = "")
}

private fun modelName(value: Any?): String? = when (value) {
    is String -> value
    is JSONObject -> value.text("id", "model", "name")
    else -> null
}?.takeIf { it.isNotBlank() && it.length <= 512 && it.trim() == it && it.none(Char::isISOControl) }

private fun modelOptions(entry: JSONObject?, caps: JSONObject?, available: Boolean): PickOptions {
    val data = caps ?: entry?.optJSONObject("capabilities") ?: entry
    val advertised = data?.optJSONArray("reasoning_efforts")
    val efforts = when {
        data?.opt("reasoning") == false -> emptyList()
        advertised != null && advertised.length() > 0 -> {
            val offered = advertised.strings().map { it.trim().lowercase() }.toSet()
            effortNames.filter { it in offered }
        }
        data?.opt("can_disable_reasoning") == true -> listOf("none") + ordinaryEfforts
        else -> ordinaryEfforts
    }
    return PickOptions(
        available && entry?.opt("available") != false && entry?.opt("unavailable") != true &&
            data?.opt("available") != false && data?.opt("unavailable") != true,
        efforts.filterNot { it == "none" && data?.opt("can_disable_reasoning") == false },
        data?.opt("fast") == true,
    )
}

/** Keep display and availability metadata out of model_override and the user's saved IDs. */
internal class ModelAvailability private constructor(
    val choices: List<ModelChoice>,
    private val limits: Map<Pair<String, String>, PickOptions>,
    private val disabled: Set<String>,
) {
    fun options(choice: ModelChoice): PickOptions =
        if (choice.provider in disabled) PickOptions(available = false)
        else limits[choice.provider to choice.model] ?: PickOptions()

    companion object {
        val empty = ModelAvailability(emptyList(), emptyMap(), emptySet())

        fun parse(document: JSONObject, profile: String): ModelAvailability {
            if (listOf("profile", "profile_name").any { !document.isNull(it) && document.opt(it) != profile })
                throw GatewayError("Reopen Models for the current Bot.")
            val choices = linkedSetOf<ModelChoice>()
            val limits = mutableMapOf<Pair<String, String>, PickOptions>()
            val disabled = mutableSetOf<String>()
            var remaining = 10_000
            for (row in document.rows("providers")) {
                val provider = row.text("slug", "id", "name")
                val unavailable = row.optJSONArray("unavailable_models")
                if (!row.isNull("unavailable_models") && (unavailable == null || unavailable.length() > 10000)) {
                    disabled.add(provider)
                } else if (unavailable != null) {
                    for (index in 0 until unavailable.length()) {
                        val id = modelName(unavailable.opt(index))
                        if (id == null) disabled.add(provider)
                        else limits[provider to id] = PickOptions(available = false)
                    }
                }
                if (row.opt("available") == false || row.opt("disabled") == true) disabled.add(provider)
                val models = row.optJSONArray("models") ?: JSONArray()
                for (index in 0 until models.length()) {
                    if (--remaining < 0) throw GatewayError("The model catalog is too large. Narrow the provider list.")
                    val raw = models.opt(index)
                    val model = modelName(raw) ?: continue
                    val key = provider to model
                    val caps = row.optJSONObject("capabilities")?.optJSONObject(model)
                    val value = modelOptions(raw as? JSONObject, caps, limits[key]?.available != false)
                    val choice = ModelChoice(model, provider)
                    if (choices.add(choice)) limits[key] = value
                    else if (value != limits[key]) limits[key] = PickOptions(available = false)
                }
            }
            return ModelAvailability(choices.toList(), limits, disabled)
        }
    }
}

internal fun ModelChoice.presetKey(profile: String) =
    listOf(profile, provider, model).joinToString("") { it.length.toString() + ":" + it }

internal fun modelPreset(prefs: JSONObject, profile: String, choice: ModelChoice, options: PickOptions): ModelChoice {
    val saved = prefs.child("modelPresets").child(choice.presetKey(profile))
    return options.constrain(choice.copy(reasoning = saved.text("reasoning")))
}

internal fun savedModelSpeed(prefs: JSONObject, profile: String, choice: ModelChoice, options: PickOptions): Boolean? {
    if (!options.fast || !options.available || choice.model.isBlank() || profile.isBlank()) return null
    return prefs.child("modelPresets").child(choice.presetKey(profile)).opt("fast") as? Boolean
}

internal fun verifiedBotModel(rows: List<Bot>, profile: String, requested: ModelChoice): Boolean {
    val current = rows.singleOrNull { it.key == profile } ?: return false
    return current.model == requested.model && (requested.provider.isBlank() || current.provider == requested.provider)
}
