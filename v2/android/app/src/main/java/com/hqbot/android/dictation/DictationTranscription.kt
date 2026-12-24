package com.hqbot.android.dictation

import com.hqbot.android.HqApi
import com.hqbot.android.calls.successful
import com.hqbot.android.calls.transcriptBody
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

internal class DictationFailure(val note: DictationNote) : Exception(note.title)

internal data class DictationTarget(val account: String, val profile: String, val demo: Boolean) {
    val allowed get() = !demo && account.isNotBlank() && profile.isNotBlank()
}

internal fun HqApi.dictationTarget() = DictationTarget(accountId, profile, demo)

/** One-shot POST, as in Electron gatewayTranscript and native VoiceGateway.transcribe.
 * The speech settings, unrelated voice services and chat/session endpoints are never queried. */
internal suspend fun transcribeDictation(
    wave: ByteArray,
    target: DictationTarget,
    current: () -> DictationTarget?,
    request: suspend (String, String, JSONObject, String) -> JSONObject
): String {
    suspend fun checkCurrent() {
        currentCoroutineContext().ensureActive()
        if (!target.allowed || target != current()) throw DictationFailure(DictationNote.Disconnected)
    }
    val body = try {
        checkCurrent()
        withContext(Dispatchers.Default) { transcriptBody(wave) }
    } finally {
        wave.fill(0)
    }
    return try {
        checkCurrent()
        val reply = withTimeout(45_000) {
            withContext(Dispatchers.IO) {
                currentCoroutineContext().ensureActive()
                request("/api/audio/transcribe", "POST", body, target.profile)
            }
        }
        checkCurrent()
        dictationTranscript(reply)
    } finally {
        body.remove("data_url")
    }
}

internal fun dictationTranscript(reply: JSONObject): String {
    val text = reply.opt("transcript") as? String
    if (!reply.successful() || text == null || !usableWords(text) ||
        (reply.has("final") && reply.opt("final") != true) ||
        (reply.has("partial") && reply.opt("partial") != false) ||
        (reply.has("streaming") && reply.opt("streaming") != false) ||
        (reply.has("status") && reply.opt("status") !in setOf("ok", "success", "done", "complete", "completed", "final")) ||
        reply.opt("type") in setOf("partial", "interim", "delta", "pending", "streaming", "error", "failed")
    ) throw DictationFailure(DictationNote.Provider)
    val value = text.trim()
    if (value.equals("(No speech detected)", ignoreCase = true)) return ""
    if (value.startsWith("(unavailable", ignoreCase = true)) throw DictationFailure(DictationNote.Provider)
    return value
}
