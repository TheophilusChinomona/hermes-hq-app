package com.hqbot.android.projectlook

import org.json.JSONObject
import java.util.Locale
import java.util.regex.Pattern

/**
 * The value at sessions.data.projectLooks[projectKey]. Color is a SessionColors index.
 * Keep the original SF Symbol identifier across platforms, even for an unfamiliar glyph.
 * A null style means the source did not specify one. Derive it only for presentation.
 */
data class ProjectAppearance(
    val emoji: String? = null,
    val symbol: String? = null,
    val color: Int? = null,
    val style: String? = null,
    private val extraFields: String? = null,
) {
    val empty: Boolean get() = emoji == null && symbol == null && color == null && style == null

    // ProjectOptions compares only the fields Android can edit. Its session document keeps
    // the full original record, including fields that must pass through on a later write.
    internal fun visualOnly() = copy(extraFields = null)

    val summaryLabel: String
        get() {
            val tint = color?.let(projectColorNames::getOrNull)
            val label = when {
                emoji != null -> emoji
                symbol != null -> projectSymbolLabel(symbol)
                iconStyle == ProjectIconStyle.Letters -> "Letters"
                style != null && iconStyle != ProjectIconStyle.Emoji -> "${iconStyle.label} Folder"
                else -> return if (tint == null) "Default Folder" else "$tint Folder"
            }
            return if (tint == null) label else "$label · $tint"
        }

    /** An empty object is an explicit reset in Sessions. Retain any fields owned by a newer client. */
    fun reset(): ProjectAppearance = copy(emoji = null, symbol = null, color = null, style = null)

    fun normalized(): ProjectAppearance {
        val mark = oneProjectEmoji(emoji)
        return copy(
            emoji = mark,
            symbol = if (mark == null) symbol?.trim()?.takeIf(symbolName::matches) else null,
            color = color?.takeIf { it in projectColorNames.indices },
            style = style?.takeUnless { it.isBlank() },
        )
    }

    /**
     * Produce a detached object. For a read/modify/write pass the latest project entry as [base],
     * so changes or removals of other clients' fields win over the copy made when editing began.
     */
    fun toJson(base: JSONObject? = null): JSONObject {
        val record = when {
            base != null -> JSONObject(base.toString())
            extraFields != null -> JSONObject(extraFields)
            else -> JSONObject()
        }
        val value = normalized()
        for (key in ownedKeys) record.remove(key)
        value.emoji?.let { record.put("emoji", it) }
        value.symbol?.let { record.put("symbol", it) }
        value.color?.let { record.put("color", it) }
        value.style?.let { record.put("style", it) }
        return record
    }

    companion object {
        private val symbolName = Regex("[A-Za-z0-9._-]{1,64}")
        private val ownedKeys = setOf("emoji", "symbol", "color", "style")

        fun fromJson(record: JSONObject?): ProjectAppearance {
            if (record == null) return ProjectAppearance()
            val extra = JSONObject()
            record.keys().forEach { key ->
                if (key !in ownedKeys) extra.put(key, record.get(key))
            }
            // Swift JSONValue.int also accepts numeric strings and truncates toward zero.
            val number = when (val raw = record.opt("color")) {
                is Number -> raw.toDouble()
                is String -> raw.takeIf { it == it.trim() }?.toDoubleOrNull()
                else -> null
            }
            return ProjectAppearance(
                emoji = record.opt("emoji") as? String,
                symbol = record.opt("symbol") as? String,
                color = number?.takeIf { it.isFinite() }?.toInt(),
                style = record.opt("style") as? String,
                extraFields = if (extra.length() == 0) null else extra.toString(),
            ).normalized()
        }
    }
}

// Android's ICU regular expressions and the host JDK support extended grapheme clusters.
private val grapheme = Pattern.compile("\\X")

/** ProjectLook.oneEmoji accepts any single character. Typing before the existing mark replaces it. */
fun oneProjectEmoji(text: String?, replacing: String? = null): String? {
    val raw = text?.trim() ?: return null
    val match = grapheme.matcher(raw)
    if (!match.find()) return null
    val first = match.group()
    var last = 0
    while (match.find()) last = match.start()
    val tail = raw.substring(last)
    return if (last > 0 && tail == replacing && first != replacing) first else tail
}

/** SessionProjects.initials takes the first letter or number of the first two words. */
fun projectInitials(name: String): String? {
    val clusters = grapheme.matcher(name)
    val result = StringBuilder()
    var inWord = false
    var words = 0
    while (clusters.find()) {
        val point = name.codePointAt(clusters.start())
        val word = Character.isLetterOrDigit(point) ||
            Character.getType(point) == Character.LETTER_NUMBER.toInt() ||
            Character.getType(point) == Character.OTHER_NUMBER.toInt()
        if (word && !inWord) {
            result.append(clusters.group())
            if (++words == 2) break
        }
        inWord = word
    }
    if (words == 0) return null
    // Uppercasing can expand a single character, for example ß → SS.
    val upper = result.toString().uppercase(Locale.ROOT)
    val letters = grapheme.matcher(upper)
    return if (letters.find() && letters.find()) upper.substring(0, letters.end()) else upper
}

/** The five phone folder colors are indexed by UTF-8 bytes, independent of list order and locale. */
internal fun projectFolderIndex(key: String): Int = key.toByteArray(Charsets.UTF_8).fold(0) { index, byte ->
    (index * 31 + (byte.toInt() and 0xff)) % 5
}

/** ProjectFolderTile uses its own six tints for header monograms. Match Swift's wrapping UInt64. */
internal fun projectTileIndex(key: String): Int {
    val bytes = key.lowercase(Locale.ROOT).toByteArray(Charsets.UTF_8)
    val value = bytes.fold(14695981039346656037uL) { hash, byte ->
        (hash xor byte.toUByte().toULong()) * 1099511628211uL
    }
    return (value % 6uL).toInt()
}

internal val projectColorNames = listOf(
    "Red", "Orange", "Yellow", "Lime", "Green", "Mint", "Teal", "Sky", "Blue", "Purple", "Magenta", "Pink",
)
