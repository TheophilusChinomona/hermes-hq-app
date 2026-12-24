package com.hqbot.android.clawvoice

import java.util.IllformedLocaleException
import java.util.Locale

internal const val MAX_PHRASES = 32
internal const val MAX_PHRASE_LENGTH = 64
internal const val MAX_WAKE_INPUT = 4096

internal data class VoiceChoice(val value: String, val label: String = value, val enabled: Boolean = true)

internal class WakeInput(val words: List<String>, val error: String?) {
    val restoreDefaults get() = error == null && words.isEmpty()
}

internal fun parseWakeInput(input: String): WakeInput {
    if (input.length > MAX_WAKE_INPUT) return WakeInput(emptyList(), "Shorten the list of wake phrases.")
    val words = buildList {
        for (line in input.lineSequence()) {
            val phrase = line.trim()
            if (phrase.isNotEmpty()) add(phrase)
        }
    }
    val problem = when {
        words.size > MAX_PHRASES -> "Use up to 32 phrases, one per line."
        words.any { it.length > MAX_PHRASE_LENGTH } -> "Shorten each phrase to 64 characters or fewer. Some symbols count twice."
        words.any { voiceText(it, MAX_PHRASE_LENGTH) == null } -> "Remove private information or unsupported characters."
        else -> null
    }
    return WakeInput(words, problem)
}

internal fun displayVoiceValue(field: VoiceField, value: String?): String = when {
    value.isNullOrEmpty() -> field.defaultLabel
    field == VoiceField.Auto -> value.replaceFirstChar { it.uppercaseChar() }
    else -> value
}

private fun validLocale(value: String): Boolean {
    if (voiceId(value) == null) return false
    return try {
        Locale.Builder().setLanguageTag(value).build().language.isNotBlank()
    } catch (_: IllformedLocaleException) {
        false
    }
}

private fun choice(id: String, name: String, configured: Boolean?): VoiceChoice {
    val label = if (id == name) id else "$name · $id"
    return VoiceChoice(id, if (configured == false) "$label · Setup needed" else label, configured != false)
}

private val automatic = listOf("off", "always", "inbound", "tagged")
private val modes = listOf("realtime", "stt-tts", "transcription")
private val brains = listOf("agent-consult", "direct-tools", "none")

/** A fresh immutable editor instance is produced for every keystroke or pick. The UI can
 * only ask to review the exact one it drew, and never supplies a path or a method. */
internal class VoiceDraft private constructor(
    val base: VoiceSnapshot,
    val area: VoiceArea,
    val editor: Any,
    private val edits: Map<VoiceField, String>,
    val text: String,
) {
    private fun original(field: VoiceField) = base.config?.fields?.get(field).orEmpty()
    fun value(field: VoiceField) = edits[field] ?: original(field)
    val changes: Map<VoiceField, String> get() = buildMap {
        for ((field, raw) in edits) {
            val next = raw.trim()
            if (next != original(field)) put(field, next)
        }
    }

    val changed: Boolean get() = when (area) {
        VoiceArea.Speech, VoiceArea.Talk -> changes.isNotEmpty()
        VoiceArea.Live -> text.trim() != base.live?.voice.orEmpty()
        VoiceArea.Wake -> base.triggers != null && (wake.error != null || wake.words != base.triggers)
    }

    val wake: WakeInput by lazy { parseWakeInput(text) }

    fun withText(input: String): VoiceDraft {
        require(area == VoiceArea.Wake || area == VoiceArea.Live)
        return VoiceDraft(base, area, editor, edits, input)
    }

    fun withField(field: VoiceField, input: String): VoiceDraft {
        require(field.area == area)
        val next = edits.toMutableMap()
        next[field] = input
        if (field == VoiceField.RealtimeProvider && input.trim() != value(field).trim()) {
            // A provider change drops provider-specific overrides. Both removals appear in review.
            for (dependent in listOf(VoiceField.Model, VoiceField.Speaker)) {
                next[dependent] = if (input.trim() == original(field)) original(dependent) else ""
            }
        }
        return VoiceDraft(base, area, editor, next.toMap(), text)
    }

    // Runtime fallbacks guide the picker but must never turn into saved overrides.
    val providerId: String? get() {
        val runtime = base.talk?.get(VoiceField.RealtimeProvider)
        return when (area) {
            VoiceArea.Live -> base.live?.provider ?: runtime
            else -> value(VoiceField.RealtimeProvider).trim().ifEmpty { null }
                ?: runtime.takeIf { VoiceField.RealtimeProvider !in changes }
        } ?: base.catalog?.activeProvider
    }

    val realTime: TalkProvider? get() = base.catalog?.provider(providerId)
    val model: String? get() {
        val configured = base.talk?.get(VoiceField.RealtimeProvider)
        val runtime = base.talk?.get(VoiceField.Model)?.takeIf { configured == null || providerId == configured }
        return when (area) {
            VoiceArea.Live -> base.live?.model ?: runtime
            else -> value(VoiceField.Model).trim().ifEmpty { null }
                ?: runtime.takeIf { VoiceField.Model !in changes && VoiceField.RealtimeProvider !in changes }
        } ?: realTime?.defaultModel
    }
    val voices: List<String> get() = realTime?.voicesFor(model).orEmpty()
    private val conflictingProvider: Boolean get() {
        val reported = base.catalog?.realtime?.active ?: return false
        return base.live?.provider == null && reported != providerId
    }

    fun choices(field: VoiceField): List<VoiceChoice> {
        val speech = base.speech
        val catalog = base.catalog
        return when (field) {
            VoiceField.Auto -> automatic.map { VoiceChoice(it, displayVoiceValue(field, it)) }
            VoiceField.SpeechProvider -> speech?.providers.orEmpty().map { choice(it.id, it.label, it.configured) }
            VoiceField.Persona -> speech?.personas.orEmpty().map {
                val provider = value(VoiceField.SpeechProvider).trim()
                val available = provider.isEmpty() || it.provider == null || provider == it.provider
                val label = listOfNotNull(it.label, it.id.takeUnless { id -> id == it.label }, it.provider).joinToString(" · ")
                VoiceChoice(it.id, label, available)
            }
            VoiceField.TalkProvider -> catalog?.speech?.providers.orEmpty().map { choice(it.id, it.label, it.configured) }
            VoiceField.Locale -> emptyList()
            VoiceField.RealtimeProvider -> catalog?.realtime?.providers.orEmpty().map { choice(it.id, it.label, it.configured) }
            VoiceField.Model -> realTime?.modelIds.orEmpty().map { VoiceChoice(it) }
            VoiceField.Speaker -> voices.map { VoiceChoice(it) }
            VoiceField.Mode -> modes.map { VoiceChoice(it, enabled = catalog?.modes.isNullOrEmpty() || it in catalog?.modes.orEmpty()) }
            VoiceField.Brain -> brains.map { VoiceChoice(it) }
        }
    }

    val unsupportedSpeaker: Boolean get() {
        val selected = value(VoiceField.Speaker).trim()
        return selected.isNotEmpty() && voices.isNotEmpty() && selected !in voices
    }

    private fun defaultsProblem(): String? {
        val updates = changes
        for ((field, value) in updates) {
            if (value.isEmpty() && field != VoiceField.Auto) continue
            val valid = when (field) {
                VoiceField.Auto -> value in automatic
                VoiceField.Mode -> value in modes
                VoiceField.Brain -> value in brains
                VoiceField.Locale -> validLocale(value)
                VoiceField.Model -> modelId(value) != null
                VoiceField.Speaker -> speakerName(value) != null
                else -> voiceId(value) != null
            }
            if (!valid) return when (field) {
                VoiceField.Locale -> "Use a language tag such as en-US, or leave the locale blank."
                else -> "Check the value for ${field.label.lowercase()}. Use a short name without private information."
            }
            val options = choices(field)
            if (options.isNotEmpty() && options.none { it.value == value && it.enabled }) {
                return "Choose an available value for ${field.label.lowercase()}."
            }
        }
        if (VoiceField.SpeechProvider in updates && value(VoiceField.Persona).isNotBlank() &&
            choices(VoiceField.Persona).any { it.value == value(VoiceField.Persona).trim() && !it.enabled }
        ) return "Choose a persona for this speech provider or use the default."
        if ((VoiceField.Model in updates || VoiceField.RealtimeProvider in updates) && unsupportedSpeaker) {
            return "Choose a voice supported by this model or use the provider default."
        }
        return null
    }

    val problem: String? get() = when (area) {
        VoiceArea.Speech, VoiceArea.Talk -> defaultsProblem()
        VoiceArea.Wake -> wake.error
        VoiceArea.Live -> when {
            speakerName(text.trim()) == null -> "Enter a voice name without private information."
            conflictingProvider -> "The active provider and Talk settings disagree. Refresh before changing the voice."
            base.catalog?.realtime?.ready == false || realTime?.configured == false -> "The Talk provider needs setup."
            base.catalog?.realtime?.providers?.isNotEmpty() == true && realTime == null ->
                "The active Talk provider couldn’t be matched to the catalog."
            voices.isNotEmpty() && text.trim() !in voices -> "Choose a voice supported by the active Talk model."
            else -> null
        }
    }

    companion object {
        fun open(base: VoiceSnapshot, area: VoiceArea): VoiceDraft {
            val text = when (area) {
                VoiceArea.Wake -> base.triggers.orEmpty().joinToString("\n")
                VoiceArea.Live -> base.live?.voice.orEmpty()
                else -> ""
            }
            return VoiceDraft(base, area, Any(), emptyMap(), text)
        }
    }
}
