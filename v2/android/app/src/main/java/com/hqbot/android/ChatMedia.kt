package com.hqbot.android

import com.hqbot.android.library.GatewayPath
import com.hqbot.android.library.LibraryFile
import com.hqbot.android.library.webLink
import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** A transcript may describe a file, but it cannot choose the gateway, session, or local file to read. */
internal data class ChatMedia(
    val name: String,
    val mime: String,
    val path: String = "",
    val inline: String = "",
    val website: String = "",
    val folder: Boolean = false,
    val sampleFile: String = "",
    val recorded: Boolean = false,
) {
    fun cached(): JSONObject? = if (path.isBlank() || sampleFile.isNotEmpty() || inline.isNotEmpty() || website.isNotEmpty()) null else
        obj("name" to name, "mime" to mime, "path" to path, "folder" to folder).also {
            if (recorded) it.put("hq_recorded", true)
        }
    fun decode(): ByteArray? = if (inline.isBlank()) null else try {
        Base64.getDecoder().decode(inline).takeIf { it.isNotEmpty() && it.size <= INLINE_LIMIT }
    } catch (_: IllegalArgumentException) { null }
    fun endpoint(chat: ThreadRef): String {
        if (chat.fresh || folder || path.isBlank() || GatewayPath.normal(path) != path)
            throw GatewayError("Open this file from its original chat.")
        return "/api/fs/download" + LibraryFile(chat.profile, path, chat.sid).query()
    }
    override fun toString() = "ChatMedia($mime)"
}

internal data class MediaContent(val text: String, val media: List<ChatMedia>)
private const val INLINE_LIMIT = 4 * FILE_MB
private val imageDataTypes = setOf("image/jpeg", "image/png", "image/gif", "image/webp")
private val mimePattern = Regex("[a-zA-Z0-9+_.-]{1,80}/[a-zA-Z0-9+_.-]{1,80}")
private fun fileType(name: String): String = when (name.substringAfterLast('.').lowercase()) {
    "jpg", "jpeg" -> "image/jpeg"
    "png", "gif", "webp", "heic", "bmp", "avif" -> "image/" + name.substringAfterLast('.').lowercase()
    "pdf" -> "application/pdf"
    "htm", "html" -> "text/html"
    "wav" -> "audio/wav"
    "mp3" -> "audio/mpeg"
    "aac", "ogg", "opus", "aiff", "flac", "caf" -> "audio/" + name.substringAfterLast('.').lowercase()
    "m4a" -> "audio/mp4"
    "mp4", "m4v" -> "video/mp4"
    "webm" -> "video/webm"
    "mov" -> "video/quicktime"
    "md", "txt", "csv", "log" -> "text/plain"
    else -> "application/octet-stream"
}

private fun attachment(value: String, name: String = "", mime: String = "", folder: Boolean = false): ChatMedia? {
    if (value.startsWith("data:")) {
        val type = value.take(64).substringAfter("data:").substringBefore(';')
        val marker = "data:$type;base64,"
        if (type !in imageDataTypes || !value.startsWith(marker) || value.length !in (marker.length + 1)..(INLINE_LIMIT * 4 / 3 + 64))
            return null
        val content = value.drop(marker.length)
        if (content.length > INLINE_LIMIT * 4 / 3 + 2 || content.any { it !in 'A'..'Z' && it !in 'a'..'z' && it !in '0'..'9' && it !in "+/=" }) return null
        return ChatMedia(sanitizePickName(name.ifBlank { "Photo." + type.substringAfter('/') }), type, inline = content)
    }
    if (value.length !in 1..4096 || value.any { it.isISOControl() }) return null
    val raw = if (value.first() in listOf('"', '\u0060', '\'') && value.last() == value.first() && value.length > 2)
        value.drop(1).dropLast(1) else value
    val web = webLink(raw)?.takeIf { it.scheme.equals("https", true) }
    if (web != null && !folder) return ChatMedia(web.host, "text/uri-list", website = web.toASCIIString())
    val path = GatewayPath.fromReference(raw) ?: return null
    if (path.startsWith("\\\\") || path in setOf("/", "~/")) return null
    val label = sanitizePickName(name.ifBlank { GatewayPath.label(path) })
    val type = if (folder) "inode/directory" else mime.takeIf(mimePattern::matches) ?: fileType(label)
    return ChatMedia(label, type, path, folder = folder)
}

internal fun hydrateMedia(words: String, row: JSONObject): MediaContent {
    val result = mutableListOf<ChatMedia>()
    var inlineSize = 0
    fun add(item: ChatMedia?): Boolean {
        if (item == null) return false
        if (result.any { it.path.isNotEmpty() && it.path == item.path || it == item }) return true
        if (result.size >= CHAT_FILE_COUNT + MAX_DRAFT_LINKS) return false
        if (item.website.isBlank() && result.count { it.website.isBlank() } >= CHAT_FILE_COUNT) return false
        if (item.website.isNotBlank() && result.count { it.website.isNotBlank() } >= MAX_DRAFT_LINKS) return false
        if (inlineSize + item.inline.length > 8 * FILE_MB) return false
        inlineSize += item.inline.length
        result.add(item)
        return true
    }
    fun part(value: JSONObject) {
        if (!value.publicBlock()) return
        val source = value.child("source")
        val media = value.text("media_type", "mime", "mimeType").ifBlank { source.text("media_type") }
        val raw = value.text("path", "ref_path", "url").ifBlank { value.child("image_url").text("url") }
            .ifBlank { value.opt("image_url") as? String ?: source.text("url") }
            .ifBlank {
                if (source.text("type") == "base64" && media in imageDataTypes && source.optString("data").length <= 6 * FILE_MB)
                    "data:$media;base64," + source.optString("data") else ""
            }
        val file = attachment(raw, value.text("name", "filename", "fileName"), media, value.optBoolean("folder")) ?: return
        add(if (value.opt("hq_recorded") == true && row.text("role") == "user" && file.path.isNotEmpty() &&
            file.mime.startsWith("audio/")) file.copy(recorded = true) else file)
    }
    val memo = if (row.text("role") == "user") ChatMemo.read(words)?.takeIf { note ->
        add(attachment(note.path)?.takeIf { it.mime.startsWith("audio/") }?.copy(recorded = true))
    } else null
    row.rows("attachments").take(CHAT_FILE_COUNT).forEach(::part)
    val body = when {
        row.has("display_content") -> "display_content"
        row.opt("text") is JSONArray -> "text"
        else -> "content"
    }
    row.rows(body).filter { it.text("type") in setOf("image_url", "image", "input_image", "file", "audio", "video") }
        .take(CHAT_FILE_COUNT).forEach(::part)
    val kept = ArrayList<String>()
    var code = false
    for (line in (memo?.typed ?: words).lineSequence()) {
        val value = line.trim()
        if (value.startsWith("\u0060\u0060\u0060") || value.startsWith("~~~")) code = !code
        if (!code && !line.startsWith("    ")) {
            if (value.startsWith("@url:")) {
                val link = boundaryLink(value)?.toHttpUrlOrNull()
                if (link != null && add(ChatMedia(link.host, "text/uri-list", website = link.toString()))) continue
            }
            val token = when {
                value.startsWith("@file:") || value.startsWith("@image:") || value.startsWith("@folder:") ||
                    value.startsWith("MEDIA:") -> value.substringAfter(':').trim()
                value.startsWith("[Image attached at: ") && value.endsWith("]") -> value.substringAfter(": ").dropLast(1)
                else -> ""
            }
            if (token.isNotBlank() && add(attachment(token, folder = value.startsWith("@folder:")))) continue
        }
        kept.add(line)
    }
    val images = result.any { it.mime.startsWith("image/") }
    val text = if (result.isEmpty()) words else kept.filterNot { images && it.trim().lowercase() in setOf("[image]", "[screenshot]") }
        .joinToString("\n").trim().let { if (images && it == IMAGE_QUESTION) "" else it }
    val message = if (memo == null) text else listOf(memo.title + ": " + memo.words.ifEmpty { "(no transcript)" },
        text).filter { it.isNotBlank() }.joinToString("\n")
    return MediaContent(message, result)
}

internal fun Bubble.withMedia(row: JSONObject): Bubble {
    if (partial || role !in setOf("user", "assistant") || !row.publicBlock()) return this
    val display = hydrateMedia(text, row)
    return if (display.media.isEmpty()) this else copy(text = display.text, media = display.media)
}

internal fun AttachedFile.asMedia(): ChatMedia? = attachment(path, pick.name, imageMime.ifEmpty { pick.mime })

/** An exact occurrence. The same attachment can appear in several different messages. */
internal data class MediaPointer(
    val chatKey: String, val item: ChatMedia, val local: Picked? = null,
    val message: String? = null, val slot: Int = -1,
) {
    // Keep state across rotation of the same preview. Reopening an identical file,
    // even in the same thread, starts a new editor. Exclude this token from equality.
    val opening = id()
}
