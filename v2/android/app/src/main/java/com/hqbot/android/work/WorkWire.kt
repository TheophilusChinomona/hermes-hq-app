package com.hqbot.android.work

import com.hqbot.android.HqApi
import java.net.URLEncoder
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

internal const val TASKS = "/api/plugins/hermes-hq-push/tasks"
internal const val GOALS = "/api/plugins/hermes-hq-push/goals"
internal const val KANBAN = "/api/plugins/kanban"
internal const val CRON = "/api/cron"
internal const val JOBS = "$CRON/jobs"

internal fun obj(vararg entries: Pair<String, Any?>): JSONObject = JSONObject().apply {
    entries.forEach { (key, value) -> put(key, value ?: JSONObject.NULL) }
}

internal fun array(items: Iterable<*>): JSONArray = JSONArray().apply {
    for (item in items) put(item ?: JSONObject.NULL)
}

internal fun JSONObject.copyJson() = JSONObject(toString())
internal fun JSONObject.namesList(): List<String> = keys().asSequence().toList()
internal fun JSONObject.str(key: String, default: String = ""): String = when (val value = opt(key)) {
    is String, is Number -> value.toString()
    else -> default
}

internal val JSONObject.id: String get() = str("id")
internal val JSONObject.rev: Long get() = optLong("rev", -1L)
internal val JSONObject.title: String get() = str("title")
internal val JSONObject.status: String get() = str("status")
internal fun JSONObject.rows(key: String): List<JSONObject> {
    val list = optJSONArray(key) ?: return emptyList()
    return (0 until list.length()).mapNotNull { list.optJSONObject(it) }
}

internal fun JSONObject.strings(key: String): List<String> {
    val list = optJSONArray(key) ?: return emptyList()
    return (0 until list.length()).mapNotNull {
        when (val item = list.opt(it)) {
            is String, is Number -> item.toString()
            else -> null
        }
    }
}

internal fun JSONObject.pick(keys: Collection<String>) = JSONObject().also { result ->
    for (key in keys) if (has(key)) result.put(key, opt(key))
}

internal fun JSONObject.withChanges(changes: JSONObject) = copyJson().also { out ->
    for (key in changes.namesList()) out.put(key, changes.opt(key))
}

// org.json on Android lacks similar(). Object field order is not a revision.
internal fun sameValue(left: Any?, right: Any?): Boolean = when {
    left === right -> true
    left == null || left === JSONObject.NULL -> right == null || right === JSONObject.NULL
    left is JSONObject && right is JSONObject ->
        left.length() == right.length() && left.namesList().all { right.has(it) && sameValue(left.opt(it), right.opt(it)) }
    left is JSONArray && right is JSONArray ->
        left.length() == right.length() && (0 until left.length()).all { sameValue(left.opt(it), right.opt(it)) }
    left is Number && right is Number ->
        left.toString().toBigDecimalOrNull()?.stripTrailingZeros() == right.toString().toBigDecimalOrNull()?.stripTrailingZeros()
    else -> left == right
}

internal fun JSONObject.delta(before: JSONObject) = JSONObject().also { out ->
    for (key in namesList()) if (!sameValue(opt(key), before.opt(key))) out.put(key, opt(key))
}

internal fun String.orNull(): String? = takeIf { it.isNotBlank() }
internal fun String.human() = replace('_', ' ').replaceFirstChar { it.titlecase(Locale.getDefault()) }
internal fun parts(vararg values: String?) = values.filterNotNull().filter { it.isNotBlank() }.joinToString(" · ")
internal fun String.commaList() = split(',', '\n').map { it.trim() }.filter { it.isNotEmpty() }.distinct()

internal fun escaped(value: String): String = URLEncoder.encode(value, "UTF-8").replace("+", "%20")
internal fun segment(value: String): String {
    require(value.isNotBlank() && value != "." && value != ".." && value.length <= 1024 &&
        value.none { it.isISOControl() || it == '/' || it == '\\' }) { "Select a valid item." }
    return escaped(value)
}

internal fun validOwner(value: String): Boolean =
    !value.equals("all", true) && value.matches(Regex("[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}"))

internal class WorkConflict(message: String, val latest: JSONObject? = null) : IllegalStateException(message)
internal class WorkUnconfirmed(message: String) : IllegalStateException(message)
internal fun unconfirmed(what: String): Nothing = throw WorkUnconfirmed(
    "HQ couldn’t confirm $what. Refresh and check its status before trying again."
)

internal fun Throwable.workReason(): String = when (this) {
    is CancellationException -> throw this
    else -> message?.let(::masked)?.take(450)?.orNull() ?: "Couldn’t reach HQ. Check your connection and try again."
}

internal suspend fun <T> optionalRead(block: suspend () -> T): T? = try {
    block()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    null
}

private val privateText = listOf(
    Regex("""-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)"""),
    Regex("""(?i)\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*:[^\n]*"""),
    Regex("""(?i)\b(?:bearer|basic)\s+[-\w./+=~]+"""),
    Regex("""\b(?:sk-(?:proj-)?|github_pat_|gh[pousr]_|xox[baprs]-|AKIA|AIza)[\w.-]{8,}"""),
    Regex("""\beyJ[\w_-]{3,}\.[\w_-]{3,}\.[\w_-]{3,}"""),
    Regex("""(?i)\b(?:[\w-]{0,32}[_-])?(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|secret|password|passcode|pwd|verification code|one[- ]time code|otp|pin)["']?\s*(?:is\s+|[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)"""),
    Regex("""(?i)\bhttps?://[^/\s:@]+:[^/\s]*@""")
)

internal fun masked(text: String): String = privateText.fold(text) { value, pattern ->
    pattern.replace(value, "[redacted]")
}

internal fun JSONObject.checked(): JSONObject = apply {
    if (optBoolean("success", true).not() || optBoolean("ok", true).not() ||
        (!isNull("error") && opt("error") != false && opt("error") != "")) {
        throw IllegalStateException(masked(str("message").orNull() ?: str("error").orNull()
            ?: str("reason").orNull() ?: "HQ declined this request. Refresh to check the latest version."))
    }
}

internal fun JSONObject.readOnly(): Boolean = optBoolean("read_only") || optBoolean("readOnly") ||
    (has("can_write") && !optBoolean("can_write", true))

/** Bind the entire page, including background reads and confirmations, to one account. */
internal class WorkClient(source: HqApi, current: () -> HqApi = { source }) {
    val demo = source.demo
    val readOnly = source.readOnly
    val account = source.accountId
    val profile = source.profile
    private val provider: () -> HqApi = if (demo) {
        val fixture = WorkDemo.forAccount(account, profile)
        ({ fixture })
    } else current
    val profiles get() = (listOf(profile) + provider().profiles).filter(::validOwner).distinct().ifEmpty { listOf("default") }
    val primary get() = profile.takeIf(::validOwner) ?: profiles.first()

    private fun checkScope(): HqApi {
        val api = provider()
        check(api.demo == demo && api.accountId == account && api.profile == profile) {
            "The account or Bot changed. Reopen this page."
        }
        return api
    }

    suspend fun request(path: String, method: String = "GET", body: JSONObject? = null, owner: String = "default"): JSONObject {
        val api = checkScope()
        require(path.startsWith("/") && validOwner(owner)) { "Select a Bot for this request." }
        return api.request(path, method, body, owner).checked().also { checkScope() }
    }

    // "all" is a read scope on this single endpoint, never a Bot or a mutation target.
    suspend fun allSchedules(): JSONObject {
        val api = checkScope()
        return api.request(JOBS, profile = "all").checked().also { checkScope() }
    }

    suspend fun rpc(method: String, params: JSONObject): JSONObject {
        return checkScope().rpc(method, params).checked().also { checkScope() }
    }

    suspend fun download(path: String, owner: String = "default"): ByteArray {
        return checkScope().download(path, owner).also { checkScope() }
    }

    suspend fun previewFile(file: com.hqbot.android.library.LibraryFile): ByteArray {
        check(!demo)
        return com.hqbot.android.library.LibraryClient(checkScope()).bytes(file).also { checkScope() }
    }

    suspend fun upload(path: String, file: WorkFile): JSONObject {
        return checkScope().upload(path, file.name, file.bytes, "default").checked().also { checkScope() }
    }
}

internal data class WorkFile(val name: String, val bytes: ByteArray)

internal fun parseMoment(value: String, zone: ZoneId = ZoneId.systemDefault()): Instant? {
    if (value.isBlank()) return null
    val epoch = value.toDoubleOrNull()
    if (epoch != null && epoch.isFinite()) {
        return runCatching { Instant.ofEpochMilli((if (kotlin.math.abs(epoch) < 100000000000.0) epoch * 1000 else epoch).toLong()) }.getOrNull()
    }
    val iso = value.replace(' ', 'T')
    return runCatching { OffsetDateTime.parse(iso).toInstant() }.getOrNull()
        ?: runCatching { LocalDateTime.parse(iso).atZone(zone).toInstant() }.getOrNull()
}

internal fun dayOf(value: String, zone: ZoneId = ZoneId.systemDefault()): LocalDate? = when {
    value.isBlank() -> null
    value.length == 10 && value.getOrNull(4) == '-' -> runCatching { LocalDate.parse(value) }.getOrNull()
    else -> parseMoment(value, zone)?.atZone(zone)?.toLocalDate()
}

internal fun timeOf(value: String, zone: ZoneId = ZoneId.systemDefault()): LocalTime? =
    parseMoment(value, zone)?.atZone(zone)?.toLocalTime()?.withNano(0)?.withSecond(0)

internal fun dueWire(day: LocalDate?, time: LocalTime?, zone: ZoneId = ZoneId.systemDefault()): String? {
    if (day == null) return null
    if (time == null) return day.toString()
    return day.atTime(time.withSecond(0).withNano(0)).atZone(zone)
        .format(DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ssxxx", Locale.ROOT))
}

internal fun localDay(day: LocalDate, today: LocalDate = LocalDate.now()): String = when (day) {
    today -> "Today"
    today.plusDays(1) -> "Tomorrow"
    today.minusDays(1) -> "Yesterday"
    else -> day.format(DateTimeFormatter.ofPattern(if (day.year == today.year) "EEE, MMM d" else "MMM d, uuuu"))
}

internal fun clockLabel(time: LocalTime): String = time.format(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT))
internal fun dateLabel(value: String): String {
    val day = dayOf(value) ?: return ""
    return parts(localDay(day), timeOf(value)?.let(::clockLabel))
}
