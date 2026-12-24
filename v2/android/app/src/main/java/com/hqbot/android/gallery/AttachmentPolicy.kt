package com.hqbot.android.gallery

import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

internal const val MIB = 1024 * 1024
internal const val MAX_ATTACHMENT_BYTES = 100 * MIB
internal const val MAX_COPY_BYTES = 25 * MIB
internal const val MAX_PHOTO_PIXELS = 4_194_304
internal const val MAX_TEXT_BYTES = 48 * 1024
internal const val MAX_PAGES = 1_000
internal const val MAX_MEDIA_MILLIS = 24 * 60 * 60 * 1000

internal enum class FileKind(val label: String, val previewLimit: Int) {
    Photo("Photo", 25 * MIB),
    Pdf("PDF", 32 * MIB),
    Audio("Audio", 64 * MIB),
    Video("Video", 64 * MIB),
    Text("Text", MAX_ATTACHMENT_BYTES),
    File("File", 0),
}

internal data class AttachmentInfo(
    val name: String,
    val mime: String,
    val kind: FileKind,
    val bytes: Int,
    val exportName: String,
    val reportedType: String?,
) {
    val canSave get() = bytes in 0..MAX_ATTACHMENT_BYTES
    val canPreview get() = bytes in 1..kind.previewLimit
    val canThumbnail get() = when (kind) {
        FileKind.Photo -> bytes in 1..(16 * MIB)
        FileKind.Video -> bytes in 1..(12 * MIB)
        FileKind.Pdf -> bytes in 1..(4 * MIB)
        else -> false
    }
    val markedName get() = name.substringBeforeLast('.').ifBlank { "Photo" } + "-marked.png"
    val summary get() = kind.label + " · " + byteLabel(bytes)
}

internal fun byteLabel(bytes: Int): String = when {
    bytes < 1024 -> if (bytes == 1) "1 byte" else "$bytes bytes"
    bytes < MIB -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
    else -> String.format(Locale.US, "%.1f MB", bytes.toDouble() / MIB)
}

internal fun playbackTime(millis: Int): String {
    val seconds = millis.coerceAtLeast(0) / 1000
    val minutes = seconds / 60
    val tail = (seconds % 60).toString().padStart(2, '0')
    return if (minutes < 60) "$minutes:$tail"
    else "${minutes / 60}:${(minutes % 60).toString().padStart(2, '0')}:$tail"
}

private val forbidden = Regex("""[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>:"/\\|?*]""")
private val mediaType = Regex("""[a-z0-9][a-z0-9!#&^_.+-]{0,31}/[a-z0-9][a-z0-9!#&^_.+-]{0,94}""")
private val textExtensions = setOf(
    "txt", "md", "markdown", "csv", "tsv", "log", "json", "jsonl", "xml", "html",
    "htm", "css", "js", "svg", "yaml", "yml", "toml", "ini", "kt", "py", "java", "swift",
)
private val photoExtensions = setOf("jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "avif", "bmp")
private val movieExtensions = setOf("mp4", "m4v", "mov", "webm", "mkv", "3gp")
private val soundExtensions = setOf("mp3", "wav", "ogg", "oga", "flac", "m4a", "aac", "opus", "amr")

// The name is a label. It never identifies a local file, a URL or a decoder input.
internal fun displayFilename(raw: String): String {
    val leaf = raw.takeLast(512).substringAfterLast('/').substringAfterLast('\\')
        .replace(forbidden, "_").trim { it.isWhitespace() || it == '.' }
    if (leaf.isBlank()) return "Attachment"
    if (leaf.length <= 72) return leaf
    val suffix = leaf.substringAfterLast('.', "").takeIf { it.length in 1..10 }
    val head = leaf.take(60).trimEnd { it.isHighSurrogate() || it.isWhitespace() || it == '.' }
    return if (suffix == null) head else "$head.$suffix"
}

private fun ByteArray.matchesAscii(offset: Int, text: String): Boolean =
    offset >= 0 && size - offset >= text.length &&
        text.indices.all { (this[it + offset].toInt() and 255) == text[it].code }

private fun ByteArray.hasHeader(vararg header: Int): Boolean =
    size >= header.size && header.indices.all { (this[it].toInt() and 255) == header[it] }

// Gate platform parsers with a small allowlist of container signatures. In particular a
// claimed audio/video type must never turn text (including playlists) into a media source.
private fun container(data: ByteArray, audioHint: Boolean): String? = with(data) {
    when {
        hasHeader(0xff, 0xd8, 0xff) -> "image/jpeg"
        hasHeader(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10) -> "image/png"
        matchesAscii(0, "GIF87a") || matchesAscii(0, "GIF89a") -> "image/gif"
        matchesAscii(0, "RIFF") && matchesAscii(8, "WEBP") -> "image/webp"
        matchesAscii(0, "BM") && size >= 26 && hasBitmapHeader(this) -> "image/bmp"
        matchesAscii(0, "%PDF-") -> "application/pdf"
        matchesAscii(4, "ftyp") && size >= 12 -> {
            when (String(this, 8, 4, Charsets.US_ASCII)) {
                "heic", "heix", "hevc", "hevx" -> "image/heic"
                "mif1", "msf1" -> "image/heif"
                "avif", "avis" -> "image/avif"
                "M4A ", "M4B " -> "audio/mp4"
                "qt  " -> "video/quicktime"
                "isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "M4V ",
                "3gp4", "3gp5", "3gp6", "avc1", "dash" -> if (audioHint) "audio/mp4" else "video/mp4"
                else -> null
            }
        }
        hasHeader(0x1a, 0x45, 0xdf, 0xa3) -> if (audioHint) "audio/webm" else "video/webm"
        matchesAscii(0, "RIFF") && matchesAscii(8, "WAVE") -> "audio/wav"
        matchesAscii(0, "fLaC") -> "audio/flac"
        matchesAscii(0, "OggS") -> "audio/ogg"
        matchesAscii(0, "#!AMR") -> "audio/amr"
        matchesAscii(0, "ID3") -> "audio/mpeg"
        size >= 4 && this[0] == (-1).toByte() && (this[1].toInt() and 0xf6) == 0xf0 -> "audio/aac"
        size >= 4 && this[0] == (-1).toByte() && (this[1].toInt() and 0xe6) == 0xe2 -> "audio/mpeg"
        else -> null
    }
}

private fun hasBitmapHeader(bytes: ByteArray) = (6..9).all { bytes[it].toInt() == 0 }

private fun kindOf(type: String, extension: String): FileKind = when {
    type == "application/pdf" || extension == "pdf" -> FileKind.Pdf
    type == "image/svg+xml" || type.startsWith("text/") ||
        type in setOf("application/json", "application/xml", "application/javascript") ||
        type.endsWith("+json") || type.endsWith("+xml") || extension in textExtensions -> FileKind.Text
    type.startsWith("image/") || extension in photoExtensions -> FileKind.Photo
    type.startsWith("audio/") || extension in soundExtensions -> FileKind.Audio
    type.startsWith("video/") || extension in movieExtensions -> FileKind.Video
    else -> FileKind.File
}

internal fun inspectAttachment(name: String, mime: String, data: ByteArray?): AttachmentInfo {
    val label = displayFilename(name)
    val extension = label.substringAfterLast('.', "").lowercase(Locale.ROOT)
    val declared = mime.take(128).substringBefore(';').trim().lowercase(Locale.ROOT)
    val hint = kindOf(declared, extension)
    val detected = data?.let { container(it, hint == FileKind.Audio) }
    val kind = when {
        detected != null -> kindOf(detected, "")
        data == null || hint == FileKind.Text -> hint
        else -> FileKind.File
    }
    val type = detected ?: if (kind == FileKind.Text) "text/plain" else "application/octet-stream"
    // Use a document extension matching the bytes for recognized media. Give active text a
    // plain-text extension, even when a sender appended another suffix to the display name.
    val suffix = when (type) {
        "application/pdf" -> "pdf"
        "image/jpeg" -> if (extension == "jpeg") "jpeg" else "jpg"
        "image/png", "image/gif", "image/webp", "image/bmp", "image/heic",
        "image/heif", "image/avif", "audio/aac", "audio/amr", "audio/wav", "audio/flac" ->
            type.substringAfter('/')
        "audio/mpeg" -> "mp3"
        "audio/ogg" -> if (extension == "opus") "opus" else "ogg"
        "audio/mp4" -> "m4a"
        "video/quicktime" -> "mov"
        "video/mp4" -> if (extension in setOf("m4v", "3gp")) extension else "mp4"
        "audio/webm", "video/webm" -> if (extension == "mkv") "mkv" else "webm"
        "text/plain" -> if (extension in textExtensions && extension !in setOf("html", "htm", "svg", "js")) extension else "txt"
        else -> if (extension in setOf("doc", "docx", "xls", "xlsx", "ppt", "pptx", "zip", "rtf", "epub")) extension else "bin"
    }
    val exportName = if (extension == suffix) label else "$label.$suffix"
    val reported = declared.takeIf { it != type && it != "application/octet-stream" && mediaType.matches(it) }
    return AttachmentInfo(label, type, kind, data?.size ?: 0, exportName, reported)
}

internal data class PixelSize(val width: Int, val height: Int)

internal fun mediaSizeAllowed(width: Int, height: Int): Boolean =
    width in 1..4096 && height in 1..4096 && width.toLong() * height <= 4096L * 2304

internal fun photoTarget(width: Int, height: Int, mime: String?, side: Int, budget: Int): PixelSize? {
    // Some formats require a full-size working buffer even for a small destination.
    val sourceLimit = when (mime) {
        "image/jpeg" -> 64_000_000L
        "image/gif", "image/bmp", "image/webp" -> 16_000_000L
        else -> 32_000_000L
    }
    if (width.toLong() * height > sourceLimit) return null
    return boundedSize(width, height, side, budget)
}

internal fun boundedSize(
    width: Int,
    height: Int,
    longest: Int,
    pixelBudget: Int,
    upscale: Boolean = false,
): PixelSize? {
    if (width !in 1..32_768 || height !in 1..32_768 || longest <= 0 || pixelBudget <= 0) return null
    if (width.toLong() * height > 100_000_000L) return null
    val factor = min(
        min(longest, pixelBudget).toDouble() / max(width, height),
        sqrt(pixelBudget.toDouble() / (width.toLong() * height)),
    ).coerceAtMost(if (upscale) Double.MAX_VALUE else 1.0)
    return PixelSize(max(1, (width * factor).toInt()), max(1, (height * factor).toInt()))
}

internal fun sampleSize(width: Int, height: Int, target: PixelSize): Int {
    require(width in 1..32_768 && height in 1..32_768 && target.width > 0 && target.height > 0)
    var sample = 1
    while ((width + sample - 1) / sample > target.width ||
        (height + sample - 1) / sample > target.height
    ) sample *= 2
    return sample
}

internal data class TextSnippet(val chunks: List<String>, val truncated: Boolean)

// Decode only a bounded prefix. A multibyte character cut by the prefix is left for the
// complete file. Invalid sequences inside the preview, NULs and binary controls fail closed.
internal fun textSnippet(bytes: ByteArray): TextSnippet? {
    val utf16le = bytes.hasHeader(0xff, 0xfe)
    val utf16be = bytes.hasHeader(0xfe, 0xff)
    val charset = when {
        utf16le -> Charsets.UTF_16LE
        utf16be -> Charsets.UTF_16BE
        else -> Charsets.UTF_8
    }
    val offset = when {
        utf16le || utf16be -> 2
        bytes.hasHeader(0xef, 0xbb, 0xbf) -> 3
        else -> 0
    }
    val capped = bytes.size > MAX_TEXT_BYTES
    val input = ByteBuffer.wrap(bytes, offset, min(bytes.size, MAX_TEXT_BYTES) - offset)
    val output = CharBuffer.allocate(input.remaining())
    val status = charset.newDecoder().decode(input, output, !capped)
    if (status.isError || status.isOverflow) return null
    output.flip()
    val decoded = output.toString()
    if (decoded.any { it.isISOControl() && it !in "\r\n\t" }) return null
    val normalized = decoded.replace("\r\n", "\n").replace('\r', '\n')
    // Bound both the count and the layout height of individual paragraphs on small devices.
    val chunks = mutableListOf<String>()
    var cursor = 0
    var lines = 0
    while (cursor < normalized.length && lines < 1_000) {
        val nextBreak = normalized.indexOf('\n', cursor).let { if (it == -1) normalized.length else it }
        var end = min(nextBreak, cursor + 1_024)
        if (end > cursor && normalized[end - 1].isHighSurrogate()) end--
        chunks.add(normalized.substring(cursor, end))
        cursor = if (end == nextBreak) end + 1 else end
        lines++
    }
    return TextSnippet(chunks, capped || cursor < normalized.length)
}

// MediaDataSource coordinates use Long. Check the range before narrowing or adding offsets.
internal fun readAttachment(
    source: ByteArray,
    position: Long,
    destination: ByteArray,
    offset: Int,
    count: Int,
): Int {
    if (position < 0 || count < 0 || offset < 0 || offset > destination.size - count) return -1
    if (count == 0) return 0
    if (position >= source.size.toLong()) return -1
    val start = position.toInt()
    val length = min(count, source.size - start)
    source.copyInto(destination, offset, start, start + length)
    return length
}
