package com.hqbot.android.realtime

import com.hqbot.android.calls.containsPrivateText
import com.hqbot.android.calls.spokenWords
import com.hqbot.android.reservedReply
import org.json.JSONObject

/** The chat owns delivery, its receipt and the final public reply. A call cannot
 * select a different destination, answer a prompt, or replay a previous turn. */
internal interface RealtimeChat {
    fun issue(): RealtimeIssue?
    fun submit(words: String, stillHere: () -> Boolean)
    fun result(): RealtimeResult
    fun detach()
}

internal sealed interface RealtimeResult {
    data object Waiting : RealtimeResult
    data object NoSpeech : RealtimeResult
    class Answer(val words: String) : RealtimeResult
    class Stopped(val issue: RealtimeIssue) : RealtimeResult
}

// Identity guards clicks from a previous review, edit, call or device rotation.
internal class RealtimeRequest(val id: String, val text: String, val original: String = text)

private val reservedStart = Regex("""(?i)^(?:/|\[(?:card answer|voice chat|hermes hq auto)]|<(?:card[-_]answer|voice[-_]chat)\b)""")

internal fun delegationWords(raw: String): String? = reviewedPhrase(raw)?.takeUnless {
    reservedStart.containsMatchIn(it) || it.reservedReply() || containsPrivateText(it) || isEndPhrase(it)
}

internal fun spokenResult(raw: String): RealtimeResult {
    val words = spokenWords(raw)
    return if (words.isBlank() || !safeRealtimeText(words) || words.reservedReply()) RealtimeResult.NoSpeech
        else RealtimeResult.Answer(words)
}

internal enum class RealtimeNoteKind(val words: String) {
    Unheard("Wait for the user to speak. No request was sent."),
    Busy("A request is already pending. No new work was sent."),
    Declined("The user declined this request. No work was sent."),
    NoSpeech("This request finished without a spoken result. Check Chat.")
}

internal const val APPEND_LIMIT = 1_400

/** Only the validated correlation ID and spoken text enter the data channel.
 * This type cannot send arbitrary control JSON or a function/tool result. */
internal class RealtimeAppend private constructor(val frame: String) {
    companion object {
        private fun append(id: String, type: String, words: String): RealtimeAppend {
            require(eventKey.matches(id) && words.isNotBlank() && words.length <= APPEND_LIMIT)
            return RealtimeAppend(JSONObject().put("type", type)
                .put("delegation_id", id).put("content", words).toString())
        }

        fun note(id: String, kind: RealtimeNoteKind) = append(id, "session.thinking.append", kind.words)

        fun reply(id: String, answer: RealtimeResult.Answer): List<RealtimeAppend> {
            val words = answer.words
            require(safeRealtimeText(words) && !containsPrivateText(words) && words.isNotBlank())
            return buildList {
                var offset = 0
                while (offset < words.length) {
                    var end = minOf(offset + APPEND_LIMIT, words.length)
                    if (end < words.length) {
                        val space = words.lastIndexOf(' ', end - 1)
                        if (space > offset + APPEND_LIMIT / 2) end = space + 1
                        if (words[end - 1].isHighSurrogate()) end--
                    }
                    add(append(id, "session.commentary.append", words.substring(offset, end)))
                    offset = end
                }
            }
        }
    }
}
