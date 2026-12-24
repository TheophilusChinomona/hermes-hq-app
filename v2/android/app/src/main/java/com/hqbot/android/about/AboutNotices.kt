package com.hqbot.android.about

import java.io.IOException
import java.util.Locale
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

/** A bundled file reference. Untrusted index fields never become arbitrary asset paths. */
@JvmInline
internal value class NoticeFile private constructor(val path: String) {
    companion object {
        private val filename = Regex("""(?:[0-9a-f]{16}|[0-9a-f]{64})\.txt""")

        fun parse(value: Any?): NoticeFile? =
            if (value is String && filename.matches(value)) NoticeFile("notices/$value") else null
    }
}

internal data class LibraryNotice(
    val group: String,
    val name: String,
    val version: String,
    val title: String,
    val licenses: List<String>,
    val source: OfficialPage?,
    val files: List<NoticeFile>,
    val incomplete: Boolean,
) {
    val artifact = listOf(group, name).filter(String::isNotEmpty).joinToString(":")
    // A display name or version may contain a colon. Keep the saved list key unambiguous.
    val id = listOf(group, name, version).joinToString(":") { it.replace("%", "%25").replace(":", "%3A") }
    val meta = (listOf(version) + licenses).filter(String::isNotEmpty).joinToString(" · ")

    fun matches(query: AboutQuery): Boolean = query.matches(title, "$artifact:$version", meta)

    fun merge(other: LibraryNotice) = copy(
        title = if (title == name) other.title else title,
        licenses = (licenses + other.licenses).distinct(),
        // A single external license page would be ambiguous when rows disagree.
        source = source?.takeIf { it == other.source },
        files = (files + other.files).distinct(),
        incomplete = incomplete || other.incomplete,
    )
}

internal data class NoticeIndex(val libraries: List<LibraryNotice>, val skippedRows: Boolean)

private fun JSONObject.field(key: String): String = (opt(key) as? String).orEmpty().trim()

private fun library(row: JSONObject): LibraryNotice? {
    val name = row.field("name")
    val group = row.field("group")
    val version = row.field("version")
    if (name.isEmpty()) return null
    val license = row.field("license")
    val refs = row.optJSONArray("files") ?: return null
    val files = linkedSetOf<NoticeFile>()
    var incomplete = refs.length() == 0
    for (index in 0 until refs.length()) {
        val file = NoticeFile.parse(refs.opt(index))
        if (file == null) incomplete = true else files.add(file)
    }
    return LibraryNotice(
        group, name, version, row.field("title").ifEmpty { name }, listOf(license).filter(String::isNotEmpty),
        OfficialPage.forLicense(license, row.opt("source") as? String), files.toList(), incomplete,
    )
}

/** The caller supplies the APK asset reader. A missing or malformed index differs from an empty one. */
internal fun readNoticeIndex(read: (String) -> String): NoticeIndex? =
    readNoticeIndex(false, read)

internal fun readNoticeIndex(firebase: Boolean, read: (String) -> String): NoticeIndex? {
    val rows = try {
        val json = JSONTokener(read(if (firebase) "notices/firebase.json" else "notices/index.json").removePrefix("\uFEFF"))
        val root = json.nextValue() as? JSONObject ?: return null
        if (json.nextClean() != '\u0000') return null
        root.optJSONArray("libraries") ?: return null
    } catch (_: IOException) {
        return null
    } catch (_: JSONException) {
        return null
    }

    val byId = linkedMapOf<String, LibraryNotice>()
    var skipped = false
    for (i in 0 until rows.length()) {
        val entry = rows.optJSONObject(i)?.let(::library)
        if (entry == null) {
            skipped = true
            continue
        }
        // Several references to one artifact may contribute different notice files.
        byId[entry.id] = byId[entry.id]?.merge(entry) ?: entry
    }
    val sorted = byId.values.sortedWith(compareBy({ it.title.lowercase(Locale.ROOT) }, { it.id }))
    return NoticeIndex(sorted, skipped)
}

/** Rejoin hard-wrapped lines for narrow screens, keeping paragraph boundaries and every word. */
internal fun noticeParagraphs(raw: String): List<String> = buildList {
    val paragraph = StringBuilder()
    fun finish() {
        if (paragraph.isNotEmpty()) {
            add(paragraph.toString())
            paragraph.clear()
        }
    }
    for (line in raw.removePrefix("\uFEFF").lineSequence()) {
        val part = line.trim()
        if (part.isEmpty()) {
            finish()
        } else {
            if (paragraph.isNotEmpty()) paragraph.append(' ')
            paragraph.append(part)
        }
    }
    finish()
}

/** A filtered-out file and an unavailable one need different treatment in the reader. */
internal data class NoticePart(val number: Int, val paragraphs: List<String>, val unavailable: Boolean) {
    fun matching(query: AboutQuery): NoticePart =
        if (!query.active) this else copy(paragraphs = paragraphs.filter { query.matches(it) })
}

internal fun readNoticeText(notice: LibraryNotice, read: (String) -> String): List<NoticePart> =
    notice.files.mapIndexed { index, file ->
        val paragraphs = try {
            noticeParagraphs(read(file.path))
        } catch (_: IOException) {
            emptyList()
        }
        NoticePart(index + 1, paragraphs, unavailable = paragraphs.isEmpty())
    }
