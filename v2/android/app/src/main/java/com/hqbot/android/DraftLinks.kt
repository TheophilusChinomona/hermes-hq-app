package com.hqbot.android

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

internal const val MAX_DRAFT_LINKS = 50
private val bareDomain = Regex("""(?i)(?:(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}|(?:[0-9]{1,3}\.){3}[0-9]{1,3})(?::[0-9]{1,5})?""")
private val delimiters = listOf('\u0060', '"', '\'')
private val referenceSpaces = "()[]{}<>\"'\u0060"

/** Keep the user's spelling on the wire, but compare canonical HTTP URLs.
 * No network request, preview lookup or upload is made while composing. */
internal fun attachmentUrl(input: String): String? {
    val raw = input.trim()
    if (raw.isBlank() || raw.length > 8192 || raw.any { it.isISOControl() || it == '\\' ||
            it in '\u202a'..'\u202e' || it in '\u2066'..'\u2069' } || delimiters.all { it in raw }) return null
    val value = when {
        raw.startsWith("https://", true) || raw.startsWith("http://", true) -> raw
        raw.none { it.isWhitespace() } && bareDomain.matches(raw.takeWhile { it !in "/?#" }) -> "https://$raw"
        else -> return null
    }
    val host = value.substringAfter("://").takeWhile { it !in "/?#" }
    if (host.isBlank() || '@' in host || host.any { it.isWhitespace() } || value.length > 8192) return null
    val url = value.toHttpUrlOrNull() ?: return null
    return value.takeIf { url.host.isNotBlank() && url.username.isEmpty() && url.password.isEmpty() }
}

internal fun urlReference(value: String): String {
    val address = attachmentUrl(value) ?: throw GatewayError("Check the attached address before sending.")
    if (address.none { it.isWhitespace() || it in referenceSpaces }) return "@url:$address"
    val delimiter = delimiters.first { it !in address }
    return "@url:$delimiter$address$delimiter"
}

internal fun cleanLinks(values: List<String>): List<String> {
    val saved = linkedMapOf<String, String>()
    for (item in values) {
        val url = attachmentUrl(item) ?: throw GatewayError("Enter a web address without a username or password.")
        saved.putIfAbsent(url.toHttpUrlOrNull()!!.toString(), url)
        if (saved.size > MAX_DRAFT_LINKS) throw GatewayError("Attach up to 50 links per message.")
    }
    return saved.values.toList()
}

internal fun boundaryLink(line: String): String? {
    if (!line.startsWith("@url:")) return null
    val source = line.drop(5).trimEnd()
    val quoted = source.length > 2 && source.first() in delimiters && source.last() == source.first()
    val url = attachmentUrl(if (quoted) source.drop(1).dropLast(1) else source) ?: return null
    return url.takeIf { urlReference(it) == line.trimEnd() }
}

internal fun Draft.withReferences(body: String, claw: Boolean = false, files: List<String> = emptyList()): String {
    if (links.isEmpty() && files.isEmpty()) return body
    val seen = mutableSetOf<String>()
    if ("@url:" in body) {
        val lines = body.lines()
        for (end in listOf(lines, lines.asReversed())) {
            for (line in end.take(MAX_DRAFT_LINKS)) {
                val url = boundaryLink(line) ?: break
                seen += url.toHttpUrlOrNull().toString()
            }
        }
    }
    val added = cleanLinks(links).filter { it.toHttpUrlOrNull().toString() !in seen }
        .joinToString("\n") { if (claw) it else urlReference(it) }
    // A recorded memo's directive and transcript must lead the user turn on every client.
    val memo = files.firstOrNull()?.takeIf { recording != null && ChatMemo.read(it) != null }
    val remaining = if (memo != null) files.drop(1) else files
    val references = (listOf(added) + remaining).filter { it.isNotBlank() }.joinToString("\n")
    return listOfNotNull(memo, references, body).filter { it.isNotBlank() }.joinToString("\n\n")
}

internal fun Draft.linkMedia(): List<ChatMedia> = links.mapNotNull {
    val url = attachmentUrl(it)?.toHttpUrlOrNull() ?: return@mapNotNull null
    ChatMedia(url.host, "text/uri-list", website = url.toString())
}

internal fun HqModel.attachLink(url: String, note: String = "") {
    val old = draft()
    try {
        val next = cleanLinks(old.links + url)
        if (old.links == next && note.isEmpty()) return
        val words = if (note.isBlank() || note in old.text) old.text else
            listOf(old.text, note).filter(String::isNotBlank).joinToString("\n\n")
        edit(old.editing().copy(text = words, links = next))
    } catch (e: GatewayError) { warn(e) }
}
