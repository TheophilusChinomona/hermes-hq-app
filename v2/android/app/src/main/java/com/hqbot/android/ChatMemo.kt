package com.hqbot.android

import com.hqbot.android.library.GatewayPath
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import java.util.Base64

private const val MEMO_PREFIX = "Voice memo transcript: "
private const val NO_TRANSCRIPT = "(unavailable)"
private const val STT_OFF = "(unavailable: speech-to-text is off on the gateway)"
private const val NO_SPEECH = "(No speech detected)"
internal const val MAX_MEMO_BYTES = 8 * FILE_MB
internal const val MAX_MEMO_WORDS = 12_000
private val extensions = setOf("wav", "m4a", "mp3", "aac", "ogg", "opus", "aiff", "flac", "caf")
private val recorded = Regex("""voice-memo(?:-\d+)?\.[a-z0-9]+""", RegexOption.IGNORE_CASE)

internal fun recordingName(mime: String) = when (mime) {
    "audio/mp4" -> "voice-memo.m4a"
    "audio/wav" -> "voice-memo.wav"
    else -> throw GatewayError("This recording format isn’t available.")
}

internal fun normalizedCaption(text: String): String {
    if (text.length > MAX_MEMO_WORDS || text.any { it.isISOControl() && !it.isWhitespace() }) {
        throw GatewayError("Use a shorter transcript without control characters.")
    }
    return text.trim().replace(Regex("""[\r\n\t\u0085\u2028\u2029]+"""), " ")
}

/** A local draft records which file was captured. Names from an external picker alone
 * never turn an ordinary audio attachment into a recorded message. */
internal data class DraftMemo(val id: String, val words: String = "") {
    override fun toString() = "DraftMemo"
    fun matches(pick: Picked) = pick.id == id && pick.bytes in 1..MAX_MEMO_BYTES &&
        pick.mime in setOf("audio/wav", "audio/mp4") && pick.name == recordingName(pick.mime)
    fun json() = obj("file" to id, "words" to words)
    companion object {
        fun read(row: JSONObject?, files: List<Picked>): DraftMemo? {
            if (row == null) return null
            val id = (row.opt("file") as? String)?.takeIf { it.length in 1..128 } ?: return null
            val words = runCatching { normalizedCaption(row.opt("words") as? String ?: "") }.getOrNull() ?: return null
            return DraftMemo(id, words).takeIf { memo -> files.count { memo.matches(it) } == 1 }
        }
    }
}

/** The shared iPhone, iPad and desktop representation. Keep the path out of previews,
 * clipboard text, searchable room history and individual group member sessions. */
internal class ChatMemo private constructor(val path: String, val words: String, val typed: String) {
    val title get() = GatewayPath.label(path).let { if (recorded.matches(it)) "Voice Memo" else it }
    val summary get() = listOf(title + ": " + words.ifEmpty { "(no transcript)" }, typed)
        .filter { it.isNotBlank() }.joinToString("\n")
    val copyText get() = listOf(words, typed).filter { it.isNotBlank() }.joinToString("\n\n").ifBlank { summary }
    override fun toString() = "ChatMemo"

    companion object {
        private fun valid(path: String): Boolean = path.length in 2..4096 && !path.startsWith("~/") &&
            !path.startsWith("\\\\") && '"' !in path && path.none(Char::isISOControl) &&
            path.substringAfterLast('.', "").lowercase() in extensions &&
            GatewayPath.normal(path)?.replace('\\', '/') == path.replace('\\', '/')

        fun reference(path: String, words: String): String? {
            if (!valid(path)) return null
            return "MEDIA:\"$path\"\n\n" + MEMO_PREFIX + normalizedCaption(words).ifBlank { NO_TRANSCRIPT }
        }

        fun read(text: String): ChatMemo? {
            val raw = text.trimStart()
            if (!raw.startsWith("MEDIA:\"")) return null
            val first = raw.substringBefore('\n').trimEnd(' ', '\t', '\r')
            if (first.length < 9 || first.last() != '"') return null
            val path = first.substring(7, first.lastIndex)
            if (!valid(path)) return null
            val next = raw.substringAfter('\n', "").trimStart('\r', '\n', '\t', ' ')
            val caption = next.startsWith(MEMO_PREFIX)
            val words = if (!caption) "" else next.substringBefore('\n').removePrefix(MEMO_PREFIX).trim()
                .takeUnless { it in setOf(NO_TRANSCRIPT, STT_OFF) }.orEmpty()
            if (words.length > 40_000 || words.any { it.isISOControl() && it != '\t' }) return null
            val typed = if (caption) next.substringAfter('\n', "") else next
            return ChatMemo(path, words, typed.trim())
        }
    }
}

/** A recorded message has a distinct player and two independently authored text fields.
 * Keep the wire summary intact for reconciliation and remove its generated label for Find. */
internal class MemoPresentation(val file: ChatMedia, val words: String, val caption: String) {
    val primary get() = words.ifBlank { caption.ifBlank { "Voice memo (no transcript)" } }
    val secondary get() = caption.takeIf { words.isNotBlank() }.orEmpty()
    val searchText get() = listOf(words, caption).filter(String::isNotBlank).joinToString("\n\n")
    val copyText get() = searchText.ifBlank { primary }
    override fun toString() = "MemoPresentation"
}

internal fun Bubble.memoPresentation(): MemoPresentation? {
    if (role != "user" || partial) return null
    val file = media.singleOrNull { it.recorded } ?: return null
    if (!file.mime.startsWith("audio/") || file.path.isBlank() && file.sampleFile.isBlank()) return null
    val first = text.substringBefore('\n')
    val prefix = listOf("Voice Memo: ", file.name + ": ").firstOrNull { first.startsWith(it) } ?: return null
    val words = first.removePrefix(prefix).trim().takeUnless { it == "(no transcript)" }.orEmpty()
    return MemoPresentation(file, words, text.substringAfter('\n', "").trim())
}

internal fun Draft.renderedText(): String {
    val memo = recording ?: return text
    if (files.none(memo::matches)) return text
    return listOf("Voice Memo: " + memo.words.ifBlank { "(no transcript)" }, text)
        .filter { it.isNotBlank() }.joinToString("\n")
}

/** Separate request with an explicit preview and acceptance step. Never invoked by Send. */
internal suspend fun transcribeMemo(
    api: HqApi, profile: String, file: Picked, current: () -> Boolean, read: suspend () -> ByteArray,
): String {
    suspend fun checkOwner() {
        currentCoroutineContext().ensureActive()
        if (!current() || api.readOnly || !api.demo && profile !in api.profiles)
            throw GatewayError("Open the original conversation to transcribe this recording.")
    }
    checkOwner()
    require(file.bytes in 1..MAX_MEMO_BYTES && file.name == recordingName(file.mime))
    if (api.demo) return "Please bring the brass samples to the gallery."
    val data = read()
    val body = try {
        checkOwner()
        check(data.size == file.bytes)
        withContext(Dispatchers.Default) {
            obj("mime_type" to file.mime, "data_url" to ("data:" + file.mime + ";base64," +
                Base64.getEncoder().encodeToString(data)))
        }
    } finally { data.fill(0) }
    return try {
        checkOwner()
        val result = withTimeout(45_000L) { api.request("/api/audio/transcribe", "POST", body, profile) }
        checkOwner()
        val words = com.hqbot.android.dictation.dictationTranscript(result)
        if (words.isBlank() || words == NO_SPEECH) throw GatewayError("No speech detected. You can add a transcript yourself.")
        normalizedCaption(words)
    } finally { body.remove("data_url") }
}
