package com.hqbot.android.notebooks

import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.text.Normalizer
import java.util.Locale

private val noteTypes = setOf("md", "markdown", "mdx", "txt")
private val component = Regex("""[\p{L}\p{M}\p{N} _.'()+-]+""")
private val protectedName = Regex(
    """(?i)(?:^|[ ._-])(?:credentials?|secrets?|private[ _-]?keys?|keys|passwords?|passcodes?|tokens?|auth|id_(?:rsa|ecdsa|ed25519|dsa))(?:$|[ ._-])"""
)
private val reservedName = Regex("""(?i)(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?""")
private val anchorCharacters = Regex("""[\p{L}\p{N}\p{M}_ '().,!-]+""")
private val discardInHeading = Regex("""[^\p{L}\p{N}\p{M}\s_-]""")
private val slugHyphens = Regex("""[-\s]+""")

internal fun headingSlug(title: String): String {
    val normalized = Normalizer.normalize(title, Normalizer.Form.NFC).lowercase(Locale.ROOT)
    return slugHyphens.replace(discardInHeading.replace(normalized, ""), "-").trim('-')
}

private fun allowedPart(value: String): Boolean =
    value.length in 1..180 && value == value.trim() && !value.startsWith('.') && !value.endsWith('.') &&
        !value.startsWith("www.", true) && component.matches(value) && !reservedName.matches(value) &&
        !protectedName.containsMatchIn(value) && previewText(value) == value &&
        Normalizer.normalize(value, Normalizer.Form.NFKC).let { folded ->
            component.matches(folded) && !folded.startsWith('.') && !folded.endsWith('.') &&
                !protectedName.containsMatchIn(folded) && !reservedName.matches(folded)
        }

// URLDecoder treats '+' as space and accepts malformed UTF-8. Decode each component exactly
// once instead, so a quoted delimiter can never change where path or fragment boundaries lie.
private fun decoded(value: String): String? {
    if ('%' !in value) return value
    val input = value.toByteArray()
    var from = 0
    var to = 0
    while (from < input.size) {
        val c = input[from++]
        if (c != 37.toByte()) {
            input[to++] = c
        } else {
            if (from + 1 >= input.size) return null
            val first = input[from++].toInt().toChar().digitToIntOrNull(16) ?: return null
            val second = input[from++].toInt().toChar().digitToIntOrNull(16) ?: return null
            input[to++] = (first * 16 + second).toByte()
        }
    }
    return try {
        Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(input, 0, to)).toString()
    } catch (_: CharacterCodingException) {
        null
    }
}

internal fun validatedAnchor(input: String): String? {
    if (input.length !in 1..512) return null
    val value = decoded(input) ?: return null
    if (value.length > 160 || !anchorCharacters.matches(value) || ".." in value || previewText(value) != value) return null
    return headingSlug(value).takeIf { it.length in 1..160 }
}

internal fun notePath(name: String): String? {
    if (name.length !in 1..1_536) return null
    val path = name.substringBefore('#')
    if (path.length > 1_024 || extension(path) !in noteTypes) return null
    val pieces = path.split('/')
    return path.takeIf { pieces.size <= 24 && pieces.all(::allowedPart) }
}

/**
 * Both [name] and the result are relative to the SAME authorized root, with an optional
 * "#heading-id" suffix. A bare name grants no parent directory. The result contains decoded
 * segments. Never decode again, treat it as a URI, or resolve it from a different root.
 * This helper does lexical validation only. The host must still enforce its file grant.
 */
fun workspaceNoteLink(name: String, href: String): String? {
    if (href.length !in 1..1_536 || href != href.trim()) return null
    val source = notePath(name) ?: return null
    val raw = href.substringBefore('#')
    val anchor = if ('#' in href) validatedAnchor(href.substringAfter('#')) ?: return null else null
    if (raw.isEmpty()) return if (anchor != null) "$source#$anchor" else null
    if (raw.startsWith('/') || raw.endsWith('/') || raw.startsWith("www.", true)) return null
    val path = source.split('/').dropLast(1).toMutableList()
    val pieces = raw.split('/')
    if (pieces.size > 32 || pieces.last() in listOf(".", "..")) return null
    for (part in pieces) {
        when (part) {
            "." -> continue
            ".." -> {
                if (path.isEmpty()) return null
                path.removeAt(path.lastIndex)
            }
            else -> {
                val segment = decoded(part) ?: return null
                if (!allowedPart(segment)) return null
                path.add(segment)
            }
        }
        if (path.size > 24) return null
    }
    val result = notePath(path.joinToString("/")) ?: return null
    return if (anchor == null) result else "$result#$anchor"
}
