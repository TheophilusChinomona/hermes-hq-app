package com.hqbot.android.calls

import com.hqbot.android.HqApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

internal class CallProblem(val notice: String) : Exception(notice)

internal fun HqApi.owns(owner: CallOwner): Boolean =
    accountId == owner.account && profile == owner.profile && demo == owner.demo

/** The HTTP audio endpoints return data to this device. voice.record and voice.tts
 * operate on the gateway host itself and are deliberately not substitutes. */
internal class CallGateway(private val owner: CallOwner, private val api: HqApi) {
    private suspend fun checkOwner() {
        currentCoroutineContext().ensureActive()
        if (owner.demo || !owner.valid || !api.owns(owner)) throw CallProblem("Open the original chat.")
    }

    suspend fun transcribe(wave: ByteArray): String = withContext(Dispatchers.IO) {
        checkOwner()
        val body = transcriptBody(wave)
        checkOwner()
        val result = withTimeout(45_000) {
            api.request("/api/audio/transcribe", "POST", body, owner.profile)
        }
        checkOwner()
        val transcript = result.opt("transcript") as? String
        if (!result.completeAudio() || transcript == null || transcript.length > 40_000) {
            throw CallProblem("Gateway transcription is unavailable. Check your Bot’s speech settings.")
        }
        when (val value = transcript.trim()) {
            "(No speech detected)" -> ""
            "(unavailable)", "(unavailable: speech-to-text is off on the gateway)" ->
                throw CallProblem("The gateway has no speech recognition available.")
            else -> value
        }
    }

    suspend fun speak(text: String): ByteArray = withContext(Dispatchers.IO) {
        checkOwner()
        require(text.isNotBlank() && text.length <= 10_000 && !containsPrivateText(text))
        val result = withTimeout(65_000) {
            api.request("/api/audio/speak", "POST", JSONObject().put("text", text), owner.profile)
        }
        checkOwner()
        speechBytes(result)
    }

    suspend fun status(): LiveStatus = withContext(Dispatchers.IO) {
        checkOwner()
        val reply = withTimeout(10_000) { api.request(LIVE_ROOT + "status", profile = owner.profile) }
        checkOwner()
        val status = liveStatus(reply)
        if (status.grok != null) return@withContext status
        val legacy = try {
            withTimeout(10_000) { api.request(LEGACY_GROK + "status", profile = owner.profile) }
        } catch (error: Exception) {
            currentCoroutineContext().ensureActive()
            null
        }
        checkOwner()
        if (legacy?.opt("ok") == true && legacy.opt("available") == true) status.copy(grok = true, legacy = true)
        else status
    }

    suspend fun openGrok(): GrokSetup = withContext(Dispatchers.IO) {
        val supported = status()
        if (supported.grok != true) throw CallProblem("Grok Live is unavailable for this Bot.")
        checkOwner()
        val path = if (supported.legacy) LEGACY_GROK else LIVE_ROOT
        val body = if (supported.legacy) JSONObject() else JSONObject().put("engine", "grok-live")
        val reply = withTimeout(35_000) { api.request(path + "session", "POST", body, owner.profile) }
        checkOwner()
        grokSetup(reply)
    }

    suspend fun phoneResults(cursor: String? = null): PhonePage = withContext(Dispatchers.IO) {
        checkOwner()
        val params = JSONObject().put("session_id", owner.session).put("profile", owner.profile)
            .put("order", "latest").put("limit", 100).put("inline_images", false)
        if (cursor != null) params.put("cursor", cursor)
        val result = withTimeout(15_000) { api.rpc("session.transcript", params) }
        checkOwner()
        phonePage(owner, result, cursor)
    }
}

internal fun JSONObject.successful(): Boolean =
    (!has("ok") || opt("ok") == true) && (!has("success") || opt("success") == true) && isNull("error")

// The one-shot HTTP endpoints normally omit any progress fields. Reject contradictory
// progress markers, including a string "false" in place of a Boolean final flag.
private fun JSONObject.completeAudio(): Boolean {
    if (!successful() || (has("final") && opt("final") != true) ||
        (has("partial") && opt("partial") != false) || (has("streaming") && opt("streaming") != false)) return false
    if (has("status") && opt("status") !in setOf("ok", "success", "done", "complete", "completed", "final")) return false
    return opt("type") !in setOf("partial", "delta", "interim", "pending", "streaming", "error", "failed")
}

private val speechHeader = Regex("""^data:audio/(?:mpeg|x-wav|wav|aac|flac|ogg|mp4|webm);base64,""", RegexOption.IGNORE_CASE)
internal fun speechBytes(response: JSONObject): ByteArray {
    val absent = CallProblem("The gateway returned no playable speech.")
    if (!response.completeAudio()) throw absent
    val url = response.opt("data_url") as? String ?: throw absent
    if (url.length > 8 * 1024 * 1024) throw absent
    val header = speechHeader.find(url) ?: throw absent
    val encoded = url.substring(header.value.length)
    if (encoded.isBlank()) throw absent
    return try {
        // Decode only the in-memory content. Never open a location supplied by the server.
        Base64.getDecoder().decode(encoded)
    } catch (_: IllegalArgumentException) {
        throw absent
    }
}

internal const val CALL_RATE = 16_000
internal const val TURN_LIMIT = CALL_RATE * 120

// Same mono, 16 kHz PCM16 WAVE used by the desktop gateway fixtures.
internal fun callWave(samples: ShortArray, first: Int, end: Int): ByteArray {
    require(first >= 0 && end <= samples.size && end > first && end - first <= TURN_LIMIT)
    val bytes = 2 * (end - first)
    val buffer = ByteBuffer.allocate(44 + bytes).order(ByteOrder.LITTLE_ENDIAN)
    buffer.put("RIFF".toByteArray()).putInt(bytes + 36).put("WAVEfmt ".toByteArray())
        .putInt(16).putShort(1).putShort(1).putInt(CALL_RATE).putInt(CALL_RATE * 2)
        .putShort(2).putShort(16).put("data".toByteArray()).putInt(bytes)
    buffer.asShortBuffer().put(samples, first, end - first)
    return buffer.array()
}

internal fun transcriptBody(wave: ByteArray): JSONObject {
    require(wave.size in 46..(44 + TURN_LIMIT * 2) && wave.size % 2 == 0)
    val header = ByteBuffer.wrap(wave).order(ByteOrder.LITTLE_ENDIAN)
    require(header.int == 0x46464952 && header.int == wave.size - 8 &&
        header.int == 0x45564157 && header.int == 0x20746D66 && header.int == 16 &&
        header.short.toInt() == 1 && header.short.toInt() == 1 && header.int == CALL_RATE &&
        header.int == CALL_RATE * 2 && header.short.toInt() == 2 && header.short.toInt() == 16 &&
        header.int == 0x61746164 && header.int == wave.size - 44)
    return JSONObject().put("mime_type", "audio/wav")
        .put("data_url", "data:audio/wav;base64," + Base64.getEncoder().encodeToString(wave))
}

/** A small level gate for gateway clips. Keep a lead-in, discard silence-only input,
 * and reject a turn at the limit instead of sending a truncated sentence. */
internal class VoiceActivity {
    private var first = -1
    private var last = 0
    private var loudSamples = 0
    private var total = 0
    private val speech get() = loudSamples >= CALL_RATE / 10

    fun append(buffer: ShortArray, offset: Int, size: Int): Boolean {
        require(size > 0 && offset == total && size <= buffer.size - offset)
        var power = 0L
        for (i in offset until offset + size) power += buffer[i].toLong() * buffer[i]
        total += size
        if (power > 680L * 680 * size) {
            if (first < 0 || (!speech && offset - last > CALL_RATE / 3)) {
                first = offset
                loudSamples = 0
            }
            last = total
            loudSamples += size
        }
        if (total >= TURN_LIMIT) throw CallProblem("Try a shorter phrase. Nothing was sent.")
        return if (speech) total - last >= CALL_RATE * 11 / 10 else total >= CALL_RATE * 18
    }

    fun wave(samples: ShortArray): ByteArray? = if (!speech) null else callWave(
        samples, (first - CALL_RATE / 3).coerceAtLeast(0), (last + CALL_RATE / 4).coerceAtMost(total)
    )
}
