package com.hqbot.android.clawpages

import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlin.math.abs
import org.json.JSONArray
import org.json.JSONObject

// A page retains just the fields used by its native controls. In particular, a detail
// link must capture its ID or a projected page, never the response that contained it.
internal class ClawLink(val title: String, val local: Boolean = false, val fetch: suspend ClawReader.() -> ClawPage)
internal enum class ClawLayout { List, Gallery, Board }

internal data class ClawPage(
    val blocks: List<ClawBlock> = emptyList(),
    val tabs: List<ClawLink> = emptyList(),
    val initialTab: Int = 0,
    val search: String? = null,
    val filterName: String? = null,
    val allowTitleSort: Boolean = false,
    val empty: String = "There’s nothing to show here yet.",
    val partial: Boolean = false,
    val form: ClawForm? = null,
    val layout: ClawLayout = ClawLayout.List,
    val boardId: String? = null,
    val cardId: String? = null,
) {
    fun link(title: String): ClawLink = ClawLink(title, local = true) { this@ClawPage }
}

internal class ClawForm(
    val submitLabel: String,
    val searchLabel: String? = null,
    val dates: Boolean = false,
    val choices: List<Pair<String, String>> = emptyList(),
    val open: (String, LocalDate?, LocalDate?, String?) -> ClawLink,
)

internal sealed interface ClawBlock
internal data class ClawGroup(
    val title: String,
    val rows: List<ClawRow>,
    val note: String? = null,
) : ClawBlock

internal data class ClawRow(
    val label: String,
    val detail: String? = null,
    val caption: String? = null,
    val badge: String? = null,
    val next: ClawLink? = null,
    val tag: String? = null,
    val fraction: Float? = null,
    val preview: ClawLink? = null,
)
internal data class ClawNote(val text: String, val heading: String? = null) : ClawBlock
internal data class ClawNight(val active: Boolean?, val next: String?, val zone: String?) : ClawBlock
internal data class ClawStat(val label: String, val value: String, val detail: String? = null)
internal data class ClawStats(val items: List<ClawStat>, val heading: String? = null) : ClawBlock
internal data class ClawPoint(val label: String, val value: Double)
internal data class ClawChart(val title: String, val points: List<ClawPoint>, val line: Boolean) : ClawBlock
internal data class ClawTable(val title: String?, val columns: List<String>, val rows: List<List<String>>) : ClawBlock
internal data class ClawTurn(val user: Boolean, val text: String, val time: String?) : ClawBlock
internal data class ClawDraft(val text: String) : ClawBlock
internal data class ClawConversation(val agent: String, val session: String) : ClawBlock
internal val LocalClawConversation = androidx.compose.runtime.staticCompositionLocalOf<((ClawConversation) -> (() -> Unit)?)?> { null }
internal data class ClawQuestion(val review: QuestionReview) : ClawBlock
internal data class ClawNext(val label: String, val destination: ClawLink) : ClawBlock

internal fun page(vararg blocks: ClawBlock?, empty: String = "There’s nothing to show here yet."): ClawPage =
    ClawPage(blocks.filterNotNull(), empty = empty)

internal fun tabs(vararg links: ClawLink?): ClawPage = ClawPage(tabs = links.filterNotNull())

internal fun group(title: String, rows: List<ClawRow>, note: String? = null): ClawGroup? =
    if (rows.isEmpty()) null else ClawGroup(title, rows, note)

internal fun rows(title: String, vararg rows: ClawRow?): ClawGroup? = group(title, rows.filterNotNull())

internal fun row(label: String, value: Any?): ClawRow? =
    value?.toString()?.takeIf { it.isNotBlank() }?.let { ClawRow(label, it) }

internal fun stat(label: String, value: Any?, detail: String? = null): ClawStat? =
    value?.toString()?.takeIf { it.isNotBlank() }?.let { ClawStat(label, it, detail) }

internal fun stats(vararg values: ClawStat?): ClawStats? =
    values.filterNotNull().takeIf { it.isNotEmpty() }?.let { ClawStats(it) }

internal fun listText(vararg values: String?): String? =
    values.filterNotNull().filter { it.isNotBlank() }.joinToString(" · ").ifBlank { null }

internal fun Boolean?.words(yes: String = "On", no: String = "Off"): String? = when (this) {
    true -> yes
    false -> no
    null -> null
}

internal fun String.human(): String = when (lowercase(Locale.ROOT)) {
    "todo" -> "To do"
    "in_progress" -> "In progress"
    "ok" -> "OK"
    "rem" -> "REM"
    "mcp" -> "MCP"
    "tts" -> "Text to speech"
    "stt-tts" -> "Speech to text and back"
    else -> replace('_', ' ').replace('-', ' ').replaceFirstChar { it.uppercase() }
}

internal fun count(n: Int, name: String, plural: String = name + "s"): String =
    "$n " + if (n == 1) name else plural

// Incoming prose is never interpreted as HTML, Markdown, ANSI, a command or a link.
// Suppress credential-bearing lines altogether, including prose from a server error.
private val privateLine = Regex(
    """(?i)(?:\b(?:authorization|cookie|password|passphrase|passwd|secret|credential|private[ _-]?key|api[ _-]?key|(?:access[ _-]?|refresh[ _-]?|auth[ _-]?|session[ _-]?|device[ _-]?)?token|view[ _-]?ticket|setup[ _-]?code|openclaw_portal)\s*["']?\s*(?:[=:]|is\s+)|\b(?:bearer|basic)\s+\S+|\b(?:sk-|gh[pousr]_|github_pat_|xox[bpars]-)[a-z0-9_-]{5,}|\beyJ[a-z0-9_-]{8,}\.[a-z0-9_-]+|-----BEGIN|[?&#][^\s=?#&]{1,80}=|\b[a-z0-9_/-]{45,}\b)"""
)
private val address = Regex("""(?i)\b(?:[a-z][\w+.-]{1,20}://|www\.)\S+|\b[\w.%+-]+@[\w.-]+\.[a-z]{2,}\b""")
private val controls = Regex("""[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]""")
private val sensitiveKind = Regex("""(?i)secret|password|passphrase|credential|private.?key|api.?key|one.?time|authentication|token|approval|authorize|permission|confirm|otp|pin.?code""")

internal fun sensitiveWord(value: String): Boolean = sensitiveKind.containsMatchIn(value)

internal fun display(value: String?, limit: Int = 512): String? {
    val source = value?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    if (source.startsWith("{") || source.startsWith("[{") || source.contains("-----BEGIN")) return null
    val shown = source.take(limit + 128).replace(controls, "").lineSequence().map { line ->
        if (privateLine.containsMatchIn(line)) "Content hidden" else address.replace(line, "Link hidden")
    }.joinToString("\n").take(limit).trim()
    return shown.takeIf { it.isNotEmpty() }?.let { if (source.length > limit && it.length >= limit) "$it…" else it }
}

internal fun JSONObject.markedPrivate(): Boolean =
    opt("isSecret") == true || opt("sensitive") == true || opt("isSensitive") == true ||
        !isNull("secretStore") || !isNull("secretStoreExisting")

internal fun JSONObject.text(vararg keys: String, limit: Int = 512): String? =
    if (markedPrivate()) null else keys.firstNotNullOfOrNull { key -> display(opt(key) as? String, limit) }

internal fun JSONObject.id(vararg keys: String): String? =
    keys.firstNotNullOfOrNull { key ->
        (opt(key) as? String)?.trim()?.takeIf { it.isNotEmpty() && it.length <= 1024 && !controls.containsMatchIn(it) }
    }

internal fun JSONObject.bool(key: String): Boolean? = opt(key) as? Boolean
internal fun JSONObject.num(key: String): Double? = (opt(key) as? Number)?.toDouble()?.takeIf { it.isFinite() }
internal fun JSONObject.long(vararg keys: String): Long? = keys.firstNotNullOfOrNull {
    num(it)?.takeIf { n -> abs(n) <= 9_007_199_254_740_991.0 && n % 1.0 == 0.0 }?.toLong()
}
internal fun JSONObject.integer(vararg keys: String): Int? =
    long(*keys)?.takeIf { it in 0..Int.MAX_VALUE.toLong() }?.toInt()

internal fun JSONObject.obj(key: String): JSONObject? = optJSONObject(key)
internal fun JSONObject.array(key: String): JSONArray? = optJSONArray(key)
internal fun JSONArray?.elements(max: Int = 500): List<Any> {
    if (this == null) return emptyList()
    return (0 until minOf(length(), max)).mapNotNull { opt(it) }
}
internal fun JSONObject.objects(key: String, max: Int = 500): List<JSONObject> =
    array(key).elements(max).filterIsInstance<JSONObject>().filterNot { it.markedPrivate() }

internal fun JSONObject.strings(key: String, max: Int = 40): List<String> =
    if (markedPrivate()) emptyList() else array(key).elements(max).mapNotNull { display(it as? String) }

internal fun JSONObject.labels(key: String): String? = strings(key).joinToString(", ").ifBlank { null }

internal fun scalar(value: Any?): String? = when (value) {
    is String -> display(value, 1024)
    is Number -> value.toDouble().takeIf { it.isFinite() && abs(it) <= 9_007_199_254_740_991.0 }?.let(::number)
    else -> null
}

internal fun number(value: Double): String =
    NumberFormat.getNumberInstance().apply { maximumFractionDigits = 12 }.format(value)

internal fun bytes(value: Long?): String? {
    if (value == null || value < 0) return null
    val units = listOf("B", "KiB", "MiB", "GiB", "TiB", "PiB")
    var size = value.toDouble()
    var unit = 0
    while (size >= 1024 && unit < units.lastIndex) {
        size /= 1024
        unit++
    }
    return NumberFormat.getNumberInstance().apply { maximumFractionDigits = 1 }.format(size) + " " + units[unit]
}

internal fun duration(ms: Long?): String? {
    if (ms == null || ms < 0) return null
    val seconds = ms / 1000
    return when {
        seconds >= 86_400 -> "${seconds / 86_400}d ${seconds / 3600 % 24}h"
        seconds >= 3600 -> "${seconds / 3600}h ${seconds / 60 % 60}m"
        seconds >= 60 -> "${seconds / 60}m ${seconds % 60}s"
        ms in 1..999 -> "$ms ms"
        else -> "${seconds}s"
    }
}

internal fun JSONObject.stamp(vararg keys: String): Long? = keys.firstNotNullOfOrNull { key ->
    when (val raw = opt(key)) {
        is Number -> long(key)?.takeIf { it > 0 }?.let {
            if (!key.endsWith("Ms") && it < 100_000_000_000L) it * 1000 else it
        }
        is String -> runCatching { OffsetDateTime.parse(raw.take(64)).toInstant().toEpochMilli() }.getOrNull()
        else -> null
    }?.takeIf { it in 1..253_402_300_799_999L }
}

internal fun time(ms: Long?): String? = ms?.let {
    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
        .format(Instant.ofEpochMilli(it).atZone(ZoneId.systemDefault()))
}

internal fun JSONObject.whenAt(vararg keys: String): String? = time(stamp(*keys))

internal fun JSONObject.nextOffset(start: Int, loaded: Int): Int? {
    val next = long("nextOffset") ?: (start.toLong() + loaded)
    val more = bool("hasMore") ?: long("total")?.let { next < it } ?: (long("nextOffset") != null)
    if (!more || loaded <= 0 || next <= start || next > Int.MAX_VALUE) return null
    return next.toInt()
}

internal fun JSONObject.effectiveConfig(): JSONObject {
    validPage(bool("valid") != false)
    for (key in listOf("sourceConfig", "resolved", "config")) {
        if (!isNull(key)) return obj(key) ?: throw IncompletePage()
    }
    throw IncompletePage()
}

internal fun JSONObject.matchesProfile(profile: String): Boolean {
    for (field in listOf("agentId", "effectiveAgentId")) {
        if (!isNull(field) && opt(field) != profile) return false
    }
    for (field in listOf("sessionKey", "key")) {
        val session = id(field) ?: continue
        if (session.startsWith("agent:") && !session.startsWith("agent:$profile:")) return false
    }
    return true
}

internal fun visibleBlocks(
    page: ClawPage, query: String, tag: String?, alphabetical: Boolean,
): List<ClawBlock> {
    val text = query.trim()
    if (tag == null && text.isEmpty() && !alphabetical) return page.blocks
    return page.blocks.mapNotNull { block ->
        if (block !is ClawGroup) return@mapNotNull block.takeIf { text.isEmpty() && tag == null }
        val matches = block.rows.filter { row ->
            (tag == null || row.tag == tag) && (text.isEmpty() ||
                listOf(row.label, row.detail, row.caption, row.badge, row.tag).any { it?.contains(text, ignoreCase = true) == true })
        }
        group(block.title, if (alphabetical) matches.sortedBy { it.label.lowercase() } else matches, block.note)
    }
}
