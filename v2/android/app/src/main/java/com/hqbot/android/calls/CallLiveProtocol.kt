package com.hqbot.android.calls

import java.io.ByteArrayOutputStream
import java.net.URI
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject

internal const val LIVE_ROOT = "/api/audio/voice-live/"
internal const val LEGACY_GROK = "/api/plugins/hermes-hq-push/voice/grok-live/"

internal data class LiveStatus(val grok: Boolean?, val gpt: Boolean?, val legacy: Boolean = false)

internal fun liveStatus(data: JSONObject): LiveStatus {
    if (!data.successful()) throw CallProblem("Live voice status is unavailable.")
    fun reported(engine: String): Boolean? {
        val item = data.optJSONObject("engines")?.optJSONObject(engine)
        return (item?.opt("available") as? Boolean)
            ?: if (data.opt("mode") == engine) data.opt("available") as? Boolean else null
    }
    return LiveStatus(reported("grok-live"), reported("gpt-live"))
}

// The session secret travels only in the subprotocol of a connection to xAI. Never
// forward gateway headers or include an issued secret in a URL, saved state or logs.
internal class GrokSetup(
    val url: String, val protocol: String, val update: String, val rate: Int
)

private fun defaultUpdate(data: JSONObject): JSONObject {
    val format = JSONObject().put("format", JSONObject().put("type", "audio/pcm").put("rate", 24000))
    val parameters = JSONObject().put("type", "object")
        .put("properties", JSONObject().put("request", JSONObject().put("type", "string")))
        .put("required", JSONArray().put("request"))
    val tool = JSONObject().put("type", "function").put("name", "ask_agent")
        .put("description", "Pass a spoken request for work to the Bot for review.").put("parameters", parameters)
    val session = JSONObject().put("instructions", data.opt("instructions") as? String ?: "")
        .put("turn_detection", JSONObject().put("type", "server_vad"))
        .put("audio", JSONObject().put("input", format).put("output", format))
        .put("tools", JSONArray().put(tool))
    (data.opt("voice") as? String)?.takeIf(String::isNotBlank)?.let { session.put("voice", it) }
    return JSONObject().put("type", "session.update").put("session", session)
}

internal fun grokSetup(data: JSONObject): GrokSetup {
    val problem = CallProblem("The gateway did not return a supported Grok Live audio session.")
    if (!data.successful()) throw problem
    val url = data.opt("url") as? String ?: throw problem
    val uri = runCatching { URI(url) }.getOrNull() ?: throw problem
    if (url.length > 4096 || uri.scheme != "wss" || uri.rawAuthority != "api.x.ai" ||
        uri.rawFragment != null || uri.rawPath !in setOf("/v1/realtime", "/v1/realtime/", "/realtime", "/realtime/")) throw problem
    val secret = data.opt("token") as? String ?: data.opt("client_secret") as? String
        ?: data.optJSONObject("client_secret")?.opt("value") as? String ?: throw problem
    if (!Regex("""[a-zA-Z0-9_.-]{1,8192}""").matches(secret) || url.contains(secret)) throw problem
    val update = data.optJSONObject("session_update") ?: defaultUpdate(data)
    if (update.opt("type") != "session.update") throw problem
    val session = update.optJSONObject("session") ?: throw problem
    val audio = session.optJSONObject("audio") ?: throw problem
    fun rate(key: String): Int {
        val format = audio.optJSONObject(key)?.optJSONObject("format") ?: throw problem
        if (!format.isNull("type") && format.opt("type") != "audio/pcm") throw problem
        val raw = format.opt("rate") as? Number ?: throw problem
        if (raw.toDouble() != raw.toInt().toDouble()) throw problem
        return raw.toInt()
    }
    val inputRate = rate("input")
    if (inputRate !in setOf(16000, 24000) || rate("output") != 24000) throw problem
    val tools = session.optJSONArray("tools")
    if (tools != null && (0 until tools.length()).any { tools.optJSONObject(it)?.opt("name") != "ask_agent" }) throw problem
    val wire = update.toString()
    if (wire.length > 131072 || wire.contains(secret)) throw problem
    return GrokSetup(url, "xai-client-secret.$secret", wire, inputRate)
}

private val liveId = Regex("""[A-Za-z0-9_.:-]{1,256}""")
internal fun grokAnswer(id: String, text: String, respond: Boolean): List<String> {
    require(liveId.matches(id) && text.isNotBlank() && text.length <= 4000 && !containsPrivateText(text))
    val item = JSONObject().put("type", "function_call_output").put("call_id", id)
        .put("output", JSONObject().put("answer", text).toString())
    val message = JSONObject().put("type", "conversation.item.create").put("item", item).toString()
    if (!respond) return listOf(message)
    return listOf(message, """{"type":"response.create","response":{"tool_choice":"none"}}""")
}

internal sealed interface GrokEvent {
    data object Ready : GrokEvent
    data object Failed : GrokEvent
    data object Interrupted : GrokEvent
    data object Started : GrokEvent
    class FinalInput(val id: String, val words: String) : GrokEvent
    class Words(val delta: String) : GrokEvent
    class Audio(val pcm: ByteArray) : GrokEvent
    class Ask(val id: String, val request: String) : GrokEvent
    class Done(val id: String) : GrokEvent
}

/** The socket delivers frames serially. Deduplicate by provider IDs, never by text or
 * audio content. Adjacent chunks of silence can legitimately be byte-for-byte identical. */
internal class GrokFrames {
    private val recent = linkedSetOf<String>()
    private val complete = mutableSetOf<String>()
    private var current: String? = null

    fun read(raw: String): GrokEvent? {
        if (raw.length > 1_048_576) return GrokEvent.Failed
        return try {
            val data = JSONObject(raw)
            if (!data.isNull("event_id")) {
                val id = data.opt("event_id") as? String ?: return GrokEvent.Failed
                if (!liveId.matches(id)) return GrokEvent.Failed
                if (!recent.add(id)) return null
                if (recent.size > 8192) recent.remove(recent.first())
            }
            val event = parse(data) ?: return null
            if (event is GrokEvent.Audio || event is GrokEvent.Words || event is GrokEvent.Ask || event is GrokEvent.Done) {
                val id = if (event is GrokEvent.Done) event.id else data.opt("response_id") as? String
                if (!id.isNullOrEmpty()) {
                    if (!liveId.matches(id)) return GrokEvent.Failed
                    if (id in complete) return null
                    if (current != null && current != id) return GrokEvent.Failed
                    current = id
                }
                if (event is GrokEvent.Done) {
                    current?.let { complete.add(it) }
                    if (complete.size > 1000) return GrokEvent.Failed
                    current = null
                }
            }
            event
        } catch (_: Exception) {
            GrokEvent.Failed
        }
    }

    private fun parse(data: JSONObject): GrokEvent? {
        return when (data.opt("type")) {
            "session.updated" -> GrokEvent.Ready
            "session.closed" -> GrokEvent.Failed
            "error" -> when (data.optJSONObject("error")?.opt("code")) {
                "response_cancel_not_active", "context_injection_incomplete" -> null
                else -> GrokEvent.Failed
            }
            "input_audio_buffer.speech_started" -> GrokEvent.Started
            "response.cancelled" -> GrokEvent.Interrupted
            "conversation.item.input_audio_transcription.completed" -> {
                val id = data.opt("item_id") as? String ?: return GrokEvent.Failed
                val words = data.opt("transcript") as? String ?: return GrokEvent.Failed
                if (liveId.matches(id) && words.length <= 8000) GrokEvent.FinalInput(id, phraseWords(words))
                else GrokEvent.Failed
            }
            "response.output_audio_transcript.delta", "response.audio_transcript.delta" -> {
                val delta = data.opt("delta") as? String ?: return null
                if (delta.length <= 8000) GrokEvent.Words(delta) else GrokEvent.Failed
            }
            "response.output_audio.delta", "response.audio.delta" -> {
                val encoded = data.opt("delta") as? String ?: return GrokEvent.Failed
                if (encoded.isEmpty() || encoded.length > 512_000) return GrokEvent.Failed
                val bytes = Base64.getDecoder().decode(encoded)
                if (bytes.isEmpty() || bytes.size % 2 != 0) GrokEvent.Failed else GrokEvent.Audio(bytes)
            }
            "response.function_call_arguments.done" -> {
                if (data.opt("name") != "ask_agent") return GrokEvent.Failed
                val id = data.opt("call_id") as? String ?: return GrokEvent.Failed
                val arguments = data.opt("arguments") as? String ?: return GrokEvent.Failed
                val request = (JSONObject(arguments).opt("request") as? String)?.trim() ?: return GrokEvent.Failed
                if (!liveId.matches(id) || request.isBlank() || request.length > 6000 ||
                    containsPrivateText(request)) GrokEvent.Failed else GrokEvent.Ask(id, request)
            }
            "response.done" -> {
                val response = data.optJSONObject("response")
                if (response?.opt("status") !in listOf(null, "completed")) GrokEvent.Interrupted
                else GrokEvent.Done(response?.opt("id") as? String ?: "")
            }
            else -> null // In particular, never use an input delta as final text.
        }
    }
}

internal class GrokResult(
    val input: String, val output: String, val pcm: ByteArray?, val request: GrokEvent.Ask?
)

/** One session's duplicate filter. A tool call never authorizes a Bot turn by itself.
 * Buffer audio until response.done so cancelled or half-written replies are never played. */
internal class GrokExchange {
    private val items = mutableSetOf<String>()
    private val requests = mutableSetOf<String>()
    private val replies = mutableSetOf<String>()
    private var heard = ""
    private val words = StringBuilder()
    private val audio = object : ByteArrayOutputStream() {
        override fun reset() {
            buf.fill(0, 0, count)
            super.reset()
        }
    }
    private var ask: GrokEvent.Ask? = null
    private val invalid get() = CallProblem("Live voice stopped. Check Chat before starting again.")

    fun clear() {
        heard = ""
        words.setLength(0)
        audio.reset()
        ask = null
    }

    fun receive(event: GrokEvent, speakingAnswer: Boolean, finalInput: (String) -> Unit): GrokResult? {
        when (event) {
            GrokEvent.Failed, GrokEvent.Interrupted -> throw invalid
            GrokEvent.Started -> if (heard.isNotEmpty() || ask != null || audio.size() > 0 || speakingAnswer) throw invalid
            GrokEvent.Ready -> Unit
            is GrokEvent.FinalInput -> {
                if (!items.add(event.id)) return null
                if (speakingAnswer || items.size > 500 || heard.isNotEmpty() || event.words.isBlank() ||
                    containsPrivateText(event.words)) throw invalid
                heard = event.words
                finalInput(heard)
            }
            is GrokEvent.Ask -> {
                if (!requests.add(event.id)) return null
                if (speakingAnswer || heard.isBlank() || requests.size > 100 || ask != null) throw invalid
                ask = event
            }
            is GrokEvent.Words -> {
                if (words.length + event.delta.length > 10_000) throw invalid
                words.append(event.delta)
            }
            is GrokEvent.Audio -> {
                if (audio.size() + event.pcm.size > 24_000 * 2 * 120) throw invalid
                audio.write(event.pcm)
                event.pcm.fill(0)
            }
            is GrokEvent.Done -> {
                if (event.id.isNotBlank() && !replies.add(event.id)) throw invalid
                if (replies.size > 1000 || (!speakingAnswer && heard.isBlank())) throw invalid
                val raw = words.toString()
                if (containsPrivateText(raw) || hasCallProposal(raw)) throw invalid
                val text = spokenWords(raw)
                if (ask == null && (text.isEmpty() || audio.size() == 0)) throw invalid
                val result = GrokResult(heard, text, if (ask == null) audio.toByteArray() else null, ask)
                clear()
                return result
            }
        }
        return null
    }
}

internal fun liveWave(pcm: ByteArray): ByteArray {
    require(pcm.isNotEmpty() && pcm.size % 2 == 0 && pcm.size <= 24_000 * 2 * 120)
    return ByteBuffer.allocate(44 + pcm.size).order(ByteOrder.LITTLE_ENDIAN)
        .put("RIFF".toByteArray()).putInt(36 + pcm.size).put("WAVEfmt ".toByteArray())
        .putInt(16).putShort(1).putShort(1).putInt(24000).putInt(48000).putShort(2).putShort(16)
        .put("data".toByteArray()).putInt(pcm.size).put(pcm).array()
}
