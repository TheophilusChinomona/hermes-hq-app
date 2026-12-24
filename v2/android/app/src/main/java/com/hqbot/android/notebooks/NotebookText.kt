package com.hqbot.android.notebooks

import java.nio.ByteBuffer
import java.nio.charset.Charset
import java.util.Locale

internal const val EXCERPT_LIMIT = 2_000
internal const val COPY_LIMIT = 100_000
internal const val REDACTED = "[redacted]"

internal fun String.prefixAt(limit: Int): String {
    if (length <= limit) return this
    val end = if (limit > 0 && this[limit - 1].isHighSurrogate()) limit - 1 else limit
    return substring(0, end)
}

internal fun String.abbreviate(limit: Int) = if (length <= limit) this else prefixAt(limit - 1) + "…"

// Keep a single Android text layout small, even if a cell consists only of line breaks.
// Preserve the exact value for copy and review. Only its on-screen layout is divided.
internal fun previewChunks(value: String): List<String> {
    val result = mutableListOf<String>()
    var start = 0
    while (start < value.length) {
        var stop = start
        var lines = 0
        while (stop < value.length && stop - start < 1_200 && lines < 32) {
            val ch = value[stop++]
            if (ch == '\r' && value.getOrNull(stop) == '\n') stop++
            if (ch == '\r' || ch == '\n') lines++
        }
        if (stop < value.length && value[stop - 1].isHighSurrogate()) stop--
        result.add(value.substring(start, stop))
        start = stop
    }
    return result
}

internal fun decodeStrict(bytes: ByteArray, charset: Charset = Charsets.UTF_8): String =
    charset.newDecoder().decode(ByteBuffer.wrap(bytes)).toString().removePrefix("\uFEFF")

// Keep the host's masking policy at the input boundary too. A workbook may arrive as bytes,
// bypassing the Library text loader. Treat an entire labeled value as private, including spaces.
private val unsafeControls = Regex("""[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]""")
private const val CREDENTIAL = """(?:authorization|proxy-authorization|(?:set-)?cookie|api[ _-]?key|(?:access|refresh|auth|session|bearer)[ _-]?token|token|(?:client[ _-]?)?secret|password|passcode|pwd|private[ _-]?key|verification code|one[- ]time code|otp|pin)"""
private val credentialHeader = Regex("""(?i)(?:[\w-]{1,32}[_ -])?$CREDENTIAL\s*[:=]?""")
private val credentialValue = Regex("""(?i)\b(?:[\w-]{1,32}[_-])?$CREDENTIAL["']?[ \t]*(?:is\b|[:=])[^\r\n]*""")
private val tokenValue = Regex("""(?i)\b(?:bearer[ \t]+|basic[ \t]+|sk-(?:proj-)?|github_pat_|gh[pousr]_|xox[baprs]-|AKIA|AIza)[\w./+=~-]{6,}|\beyJ[\w-]{3,}\.[\w-]{3,}\.[\w-]{3,}""")
private val privateKey = Regex("""-----BEGIN [A-Z0-9 ]{0,48}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,48}PRIVATE KEY-----|$)""")
private val urlWithAccount = Regex("""(?i)\b(?:https?|ftp)://[^\s/@]+@[\S]*""")

internal fun privateLabel(value: String): Boolean =
    value.length <= 96 && (value.trim() == REDACTED || credentialHeader.matches(value.trim()))

internal fun previewText(value: String): String {
    if (value.isEmpty()) return ""
    val clean = unsafeControls.replace(value, "")
    val noKeys = if ("-----BEGIN" in clean) privateKey.replace(clean, REDACTED) else clean
    return urlWithAccount.replace(tokenValue.replace(credentialValue.replace(noKeys, REDACTED), REDACTED), REDACTED)
}

internal fun displayName(name: String): String = previewText(
    name.substringBefore('#').substringAfterLast('/').substringAfterLast('\\').take(256)
).replace('\r', ' ').replace('\n', ' ').replace('\t', ' ').trim().abbreviate(96).ifBlank { "File" }

internal fun extension(name: String) = name.substringAfterLast('.', "").lowercase(Locale.ROOT)

// This exact string is displayed in the confirmation dialog and passed to the local draft
// callback. Do not append paths, IDs, hidden rows or a question after review.
internal fun draftExcerpt(label: String, value: String, query: String = ""): String? {
    val title = previewText(label).replace('\n', ' ').replace('\r', ' ').replace('\t', ' ').trim().abbreviate(200)
    val body = previewText(value).trimEnd()
    if (body.isBlank()) return null
    val prefix = if (title.isEmpty()) "" else "$title\n\n"
    val room = EXCERPT_LIMIT - prefix.length
    val match = if (query.isBlank()) -1 else body.indexOf(query, ignoreCase = true)
    if (body.length <= room || match < 0 || match + query.length < room) return prefix + body.abbreviate(room)
    // If the visible match is at the end of a long cell, include its surroundings in review.
    var start = (match - room / 3).coerceIn(0, body.length - room + 1)
    if (start > 0 && body[start].isLowSurrogate()) start--
    val excerpt = if (start > 0) "…" + body.substring(start) else body
    return prefix + excerpt.abbreviate(room)
}

/** One-shot approval for exactly the excerpt the dialog displays. */
internal class ExcerptReview private constructor(val text: String) {
    private var pending = true

    fun dismiss() { pending = false }

    fun confirm(onDraft: (String) -> Unit) {
        if (!pending) return
        pending = false
        onDraft(text)
    }

    companion object {
        fun create(value: String?): ExcerptReview? =
            if (value.isNullOrBlank() || value.length > EXCERPT_LIMIT) null else ExcerptReview(value)
    }
}
