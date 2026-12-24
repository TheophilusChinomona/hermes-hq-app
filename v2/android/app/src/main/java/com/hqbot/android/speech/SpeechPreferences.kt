package com.hqbot.android.speech

import java.util.Locale
import org.json.JSONObject
import org.json.JSONTokener

internal val speechRates = listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f)

internal fun speechRate(value: Float): Float = value.takeIf { it.isFinite() && it in 0.5f..2f } ?: 1f

internal fun rateLabel(rate: Float): String = rate.toString().removeSuffix(".0") + "×"

internal fun eligibleVoice(
    needsNetwork: Boolean, missingData: Boolean, networkFeature: Boolean, embeddedFeature: Boolean
): Boolean = !needsNetwork && !missingData && (!networkFeature || embeddedFeature)

internal data class VoiceKey(val engine: String, val name: String, val language: String) {
    val valid: Boolean
        get() = listOf(engine, name, language).all { field ->
            field.isNotBlank() && field.length <= 256 && field.none {
                it.isISOControl() || it in '\u202a'..'\u202e' || it in '\u2066'..'\u2069'
            }
        } && language.length <= 64 && Locale.forLanguageTag(language).language.isNotBlank()
}

internal data class InstalledVoice(
    val key: VoiceKey,
    val quality: Int = 0,
    val system: Boolean = false
) {
    val locale: Locale = Locale.forLanguageTag(key.language)
    val language: String = locale.displayName.ifBlank { key.language }
    val label: String = "$language · ${key.name}"
}

internal fun automaticVoice(voices: List<InstalledVoice>, locale: Locale): InstalledVoice? =
    voices.firstOrNull { it.system } ?: voices
        .filter { it.locale.language == locale.language }
        .maxWithOrNull(compareBy<InstalledVoice>({ it.locale == locale }, { it.quality }))

internal fun chooseVoice(
    voices: List<InstalledVoice>,
    selected: VoiceKey?,
    locale: Locale
): InstalledVoice {
    if (selected != null) {
        return voices.firstOrNull { it.key == selected } ?: throw SpeechProblem(MISSING_VOICE)
    }
    return automaticVoice(voices, locale) ?: throw SpeechProblem(NO_VOICE)
}

// The entire blob belongs to the current account and Bot in the parent's local store.
// A synced replyVoice, a call preference, or a demo setting never enables a transfer.
internal data class SpeechPreferences(
    val voice: VoiceKey? = null,
    val speed: Float? = null,
    val hermes: Boolean = false,
    val recover: Boolean = false
) {
    internal fun fields(demo: Boolean): Map<String, Any> = buildMap {
        put("readAloud", 1)
        put("demo", demo)
        voice?.takeIf { it.valid }?.let {
            put("engine", it.engine)
            put("voice", it.name)
            put("language", it.language)
        }
        speed?.let { put("speed", speechRate(it).toDouble()) }
        put("allowHermesSpeech", hermes && !demo)
        put("continueOnDevice", recover && hermes && !demo)
    }

    fun encoded(demo: Boolean): String = JSONObject(fields(demo)).toString()

    companion object {
        fun decode(value: String, demo: Boolean): SpeechPreferences {
            if (value.isBlank() || value.length > 4096) return SpeechPreferences()
            return try {
                val input = JSONTokener(value)
                val json = input.nextValue() as? JSONObject ?: return SpeechPreferences()
                if (input.nextClean() != '\u0000') return SpeechPreferences()
                fromFields(demo) { json.opt(it) }
            } catch (_: Exception) {
                SpeechPreferences()
            }
        }

        internal fun fromFields(demo: Boolean, field: (String) -> Any?): SpeechPreferences {
            if (field("readAloud") != 1 || field("demo") != demo) return SpeechPreferences()
            val voice = if (field("voice") != null || field("language") != null || field("engine") != null) {
                VoiceKey(
                    field("engine") as? String ?: return SpeechPreferences(),
                    field("voice") as? String ?: return SpeechPreferences(),
                    field("language") as? String ?: return SpeechPreferences()
                ).takeIf { it.valid } ?: return SpeechPreferences()
            } else null
            val speed = (field("speed") as? Number)?.toFloat()?.takeIf { it in 0.5f..2f }
            val hermes = !demo && field("allowHermesSpeech") == true
            return SpeechPreferences(voice, speed, hermes, hermes && field("continueOnDevice") == true)
        }
    }
}

internal class SpeechProblem(val notice: String) : Exception(notice)

internal const val NO_VOICE =
    "No offline Android voice is available for this language. Install voice data or choose another language."
internal const val MISSING_VOICE =
    "The saved voice is unavailable. Choose another Android voice or reinstall its language data."
internal const val NO_ENGINE =
    "Android text-to-speech is unavailable. Check your speech engine and offline voice data, then refresh."
internal const val AUDIO_CHANGED = "Audio output changed. Check your headphones and volume before resuming."
internal const val BUSY_AUDIO = "Audio is in use. Finish other playback or your call, then try again."
internal const val FOCUS_LOST = "Another app needs audio. Resume when you’re ready."
internal const val NO_GATEWAY =
    "Gateway speech is unavailable. Use an Android voice or reconnect to this Bot on Hermes."
internal const val GATEWAY_FAILED =
    "Hermes couldn’t make speech. Check this Bot’s text-to-speech provider or use an Android voice."
internal const val CLIP_FAILED =
    "Android couldn’t play this gateway clip. Check the audio output or choose an Android voice."
internal const val READ_FAILED = "Playback stopped. Check your voice and audio output, then try again."
internal const val NO_WORDS = "There’s nothing to read in this reply."
internal const val PRIVATE_WORDS =
    "This reply may contain private or hidden information. Choose a different reply."
