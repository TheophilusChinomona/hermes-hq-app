package com.hqbot.android.realtime

import java.text.Normalizer
import java.util.Locale
import org.json.JSONObject

internal const val EVENT_LIMIT = 65_536
internal const val PHRASE_LIMIT = 6_000
internal const val TRANSCRIPT_LIMIT = 40
private const val TRANSCRIPT_CHARS = 24_000

internal sealed interface RealtimeEvent {
    data object Started : RealtimeEvent
    data object Boundary : RealtimeEvent
    data object SpeechStarted : RealtimeEvent
    data object UnsupportedRequest : RealtimeEvent
    class Delegation(val id: String) : RealtimeEvent
    data object Ended : RealtimeEvent
    data object Failed : RealtimeEvent
    class Fragment(val mine: Boolean, val delta: String) : RealtimeEvent
}

// Controls are fixed. The only content-bearing frames are RealtimeAppend.
internal enum class RealtimeControl(val frame: String) {
    Mute("""{"type":"session.input_audio.mute"}"""),
    Unmute("""{"type":"session.input_audio.unmute"}"""),
    Interrupt("""{"type":"session.instructions.append","content":"The user interrupted. Stop speaking now and listen.","delegation_id":null}"""),
    Close("""{"type":"session.close"}""")
}

internal val eventKey = Regex("[A-Za-z0-9_.:-]{1,256}")

/** The ordered oai-events channel in the pinned HermesKit/Voice/LiveVoiceWire.swift. */
internal class RealtimeFrames {
    private val seen = hashSetOf<String>()
    private var idChars = 0
    private val requests = mutableSetOf<String>()
    private var session: String? = null

    fun read(raw: String): RealtimeEvent? {
        if (raw.length > EVENT_LIMIT) return RealtimeEvent.Failed
        val json = try {
            JSONObject(raw)
        } catch (_: Exception) {
            return RealtimeEvent.Failed
        }
        val type = json.opt("type") as? String ?: return RealtimeEvent.Failed
        val declared = if (type == "session.started") json.optJSONObject("session")?.opt("id") else null
        val sid = if (json.isNull("session_id")) declared else json.opt("session_id")
        if (sid != null) {
            if (sid !is String || !eventKey.matches(sid) || declared != null && declared != sid ||
                session != null && sid != session) return RealtimeEvent.Failed
            session = sid
        }
        if (!json.isNull("event_id")) {
            val id = json.opt("event_id") as? String ?: return RealtimeEvent.Failed
            if (!eventKey.matches(id)) return RealtimeEvent.Failed
            if (!seen.add(id)) return null
            // Never turn an old transcript delta into fresh speech by evicting
            // its event ID. Bound both the count and the retained wire data.
            idChars += id.length
            if (seen.size > 65_536 || idChars > 4_000_000) return RealtimeEvent.Failed
        }
        return when (type) {
            "session.started" -> RealtimeEvent.Started
            "session.closed" -> RealtimeEvent.Ended
            "input_audio_buffer.speech_started" -> RealtimeEvent.SpeechStarted
            "response.cancelled" -> RealtimeEvent.Boundary
            "response.done" -> when (json.optJSONObject("response")?.opt("status")) {
                "failed" -> RealtimeEvent.Failed
                else -> RealtimeEvent.Boundary
            }
            "session.input_transcript.delta", "session.output_transcript.delta" -> {
                val delta = json.opt("delta") as? String ?: return RealtimeEvent.Failed
                when {
                    delta.isEmpty() -> null
                    delta.length > PHRASE_LIMIT -> RealtimeEvent.Failed
                    else -> RealtimeEvent.Fragment(type == "session.input_transcript.delta", delta)
                }
            }
            // A provider supplies a correlation ID, never the message or its destination.
            // Keep IDs for the whole attempt, including ones declined while already busy.
            "session.delegation.created" -> {
                val id = json.optJSONObject("delegation")?.opt("id")
                when {
                    id !is String || !eventKey.matches(id) -> RealtimeEvent.UnsupportedRequest
                    !requests.add(id) -> null
                    requests.size > 500 -> RealtimeEvent.Failed
                    else -> RealtimeEvent.Delegation(id)
                }
            }
            "response.function_call_arguments.done" -> RealtimeEvent.UnsupportedRequest
            "error" -> when (json.optJSONObject("error")?.opt("code")) {
                "context_injection_incomplete", "response_cancel_not_active" -> null
                else -> RealtimeEvent.Failed
            }
            else -> null
        }
    }
}

private val privateText = Regex(
    """(?i)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*:|""" +
        """\b(?:bearer|basic)\s+[-\w./+=~]{5,}|\b(?:sk-|github_pat_|gh[pousr]_|xox[baprs]-|AKIA|AIza)[\w.-]{8,}|""" +
        """\beyJ[\w_-]{3,}\.[\w_-]{3,}\.[\w_-]{3,}|\bhttps?://[^/\s:@]+:[^/\s]*@|""" +
        """\b(?:api[_ -]?key|(?:access|refresh)[_ -]?token|client[_ -]?secret|token|secret|password|passcode|pwd|verification code|one[- ]time code|otp|pin)["']?\s*(?:is\s+|[:=]\s*)\S|""" +
        """<\s*/?\s*(?:think|thinking|thought|reasoning|reasoning_scratchpad|analysis|scratchpad)\b|(?:^|\s)(?:MEDIA:|data:(?:audio|image)/|hq://)|""" +
        """^\s*\[(?:system|internal|runtime note|hermes hq|out-of-band user message)\b"""
)
private val unsafeCharacters = Regex("""[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]""")
private val lineBreaks = Regex("""[\t\r\n\u2028\u2029]+""")
private val whitespace = Regex("""\s+""")

private fun String.wellFormed(): Boolean = indices.all { i ->
    when {
        this[i].isHighSurrogate() -> getOrNull(i + 1)?.isLowSurrogate() == true
        this[i].isLowSurrogate() -> getOrNull(i - 1)?.isHighSurrogate() == true
        else -> true
    }
}

internal fun safeRealtimeText(value: String): Boolean =
    value.length <= PHRASE_LIMIT && value.wellFormed() && !unsafeCharacters.containsMatchIn(value) &&
        !privateText.containsMatchIn(value.replace(lineBreaks, " "))

internal fun reviewedPhrase(value: String): String? =
    if (safeRealtimeText(value)) value.replace(lineBreaks, " ").trim().takeIf { it.isNotBlank() } else null

private val endCommands = setOf(
    "stop", "stop listening", "stop it", "stop please", "please stop", "stop stop", "that is all",
    "that s all", "never mind", "nevermind", "end conversation", "end the conversation", "end call",
    "end the call", "goodbye", "good bye", "bye", "cancel"
)
private val punctuation = Regex("""[\p{P}\p{Z}\s]+""")
private val wakeWord = Regex("^(?:hey hermes|hermes|ok|okay|hey) ")

internal fun isEndPhrase(text: String): Boolean = Normalizer.normalize(text, Normalizer.Form.NFKC)
    .lowercase(Locale.ROOT).replace(punctuation, " ").trim().replace(wakeWord, "") in endCommands

internal class RealtimeLine(
    val id: Long, val mine: Boolean, val words: String, val bot: Boolean = false, val reviewed: Boolean = false
)

/** Deltas can include just a space, or two identical words with different event IDs.
 * Coalesce only adjoining fragments from the same speaker in the same utterance. */
internal class RealtimeTranscript(previous: List<RealtimeLine> = emptyList()) {
    var lines = previous
        private set
    private var boundary = true
    private var sequence = previous.lastOrNull()?.id ?: 0L
    private var firstWord: Long? = null
    private var awaitingWords = false

    fun beginSpeech() {
        awaitingWords = true
        separate()
    }

    fun responseEnded() {
        separate()
    }

    fun discardRequest() {
        firstWord = null
        awaitingWords = false
        separate()
    }

    /** No fallback to a previous utterance, the assistant, or a clipped prefix.
     * Join the person's own words across short spoken interjections. */
    fun takeRequest(): String? {
        val first = firstWord.takeUnless { awaitingWords }
        discardRequest()
        if (first == null || lines.none { it.id == first }) return null
        val parts = lines.filter { it.id >= first && it.mine }.map { it.words.trim() }
        if (isEndPhrase(parts.last())) return parts.last()
        return reviewedPhrase(parts.joinToString(" "))
    }

    fun separate() {
        boundary = true
    }

    fun append(event: RealtimeEvent.Fragment): RealtimeLine {
        val last = lines.lastOrNull()?.takeIf { !boundary && it.mine == event.mine }
        val words = last?.words.orEmpty() + event.delta
        if (!safeRealtimeText(words)) {
            // Never leave an apparently valid prefix of a private or truncated utterance.
            if (last != null) lines = lines.dropLast(1)
            throw RealtimeFailure(RealtimeIssue.Private)
        }
        val line = RealtimeLine(last?.id ?: ++sequence, event.mine, words)
        if (event.mine && words.isNotBlank()) {
            awaitingWords = false
            if (firstWord == null) firstWord = line.id
        }
        // LiveVoiceWire.spokenRequest treats ten words as an answer, while
        // a short interjection can divide a single spoken request.
        if (!event.mine && words.trim().split(whitespace, limit = 10).size >= 10) firstWord = null
        val previous = if (last == null) lines else lines.dropLast(1)
        keep(previous, line)
        boundary = false
        return line
    }

    fun appendReviewed(words: String) {
        require(delegationWords(words) == words)
        discardRequest()
        keep(lines, RealtimeLine(++sequence, false, words, reviewed = true))
    }

    fun appendReply(words: String) {
        require(words.isNotBlank() && safeRealtimeText(words))
        discardRequest()
        keep(lines, RealtimeLine(++sequence, false, words, bot = true))
    }

    private fun keep(previous: List<RealtimeLine>, line: RealtimeLine) {
        // Drop whole lines. Never present the tail of a sentence as a full draft.
        var remaining = TRANSCRIPT_CHARS - line.words.length
        lines = previous.takeLast(TRANSCRIPT_LIMIT - 1).takeLastWhile {
            remaining -= it.words.length
            remaining >= 0
        } + line
    }
}

/** The sample follows the same event parser and transcript boundaries as a real call. */
internal fun sampleExchange(step: Int): List<String> {
    val (user, voice) = when (step % 3) {
        0 -> "What could we call our little rooftop garden?" to
            "How about Sky Patch? It feels small and sunny."
        1 -> "Suggest two herbs for a sunny spot." to
            "Try basil and thyme. They both like plenty of light."
        else -> "Can you ask the Bot to draft a garden sign?" to ""
    }
    fun delta(speaker: String, words: String) = JSONObject()
        .put("type", "session." + speaker + "_transcript.delta").put("delta", words).toString()
    return buildList {
        add("""{"type":"input_audio_buffer.speech_started"}""")
        add(delta("input", user))
        if (voice.isNotEmpty()) {
            add(delta("output", voice))
            add("""{"type":"response.done","response":{"status":"completed"}}""")
        } else add("""{"type":"session.delegation.created","delegation":{"id":"sample-$step"}}""")
    }
}
