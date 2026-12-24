package com.hqbot.android.library

import com.hqbot.android.HqApi
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONArray
import org.json.JSONObject

internal const val FILE_LIMIT = 32 * 1024 * 1024
internal const val DOCUMENT_LIMIT = 2 * 1024 * 1024

internal fun json(vararg pairs: Pair<String, Any?>) = JSONObject().apply {
    for ((key, value) in pairs) put(key, value ?: JSONObject.NULL)
}

internal fun jsonArray(values: Iterable<*>) = JSONArray().apply {
    for (value in values) put(value ?: JSONObject.NULL)
}

internal fun JSONObject.text(key: String): String = opt(key) as? String ?: ""
internal fun JSONObject.word(key: String): String = when (val value = opt(key)) {
    is Number, is String -> value.toString()
    else -> ""
}

internal fun JSONObject.items(key: String): List<JSONObject> {
    val array = optJSONArray(key) ?: return emptyList()
    return List(array.length()) { array.optJSONObject(it) }.filterNotNull()
}

internal fun JSONObject.cloneObject(): JSONObject = JSONObject(toString())
internal fun joinDetails(vararg words: String?) = words.filterNotNull().filter { it.isNotBlank() }.joinToString(" · ")
internal fun encoded(value: String) = URLEncoder.encode(value, "UTF-8").replace("+", "%20")
internal fun decoded(value: String): String? = try {
    URLDecoder.decode(value.replace("+", "%2B"), "UTF-8").takeUnless { '\uFFFD' in it }
} catch (_: IllegalArgumentException) { null }

internal fun ByteArray.readUtf8(): String = try {
    Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(this)).toString().removePrefix("\uFEFF")
} catch (_: java.nio.charset.CharacterCodingException) {
    error("This file isn’t UTF-8 text. Save a copy to open it in another app.")
}

internal fun fingerprint(vararg fields: String): String {
    val bytes = MessageDigest.getInstance("SHA-256").digest(jsonArray(fields.asList()).toString().toByteArray())
    val digits = "0123456789abcdef"
    return buildString(bytes.size * 2) {
        for (byte in bytes) {
            val n = byte.toInt() and 255
            append(digits[n ushr 4]).append(digits[n and 15])
        }
    }
}

internal fun millis(value: Any?): Long {
    val numeric = (value as? Number)?.toDouble() ?: (value as? String)?.toDoubleOrNull()
    if (numeric != null && numeric.isFinite() && numeric > 0) {
        return (if (numeric < 10_000_000_000.0) numeric * 1000.0 else numeric).toLong()
    }
    return if (value is String) runCatching { Instant.parse(value).toEpochMilli() }.getOrNull() ?: 0L else 0L
}

internal fun dateLabel(millis: Long): String = if (millis <= 0L) "" else
    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
        .withLocale(Locale.getDefault()).withZone(ZoneId.systemDefault()).format(Instant.ofEpochMilli(millis))

internal fun numberLabel(number: Number) = NumberFormat.getNumberInstance().format(number)
internal fun byteLabel(bytes: Long): String = when {
    bytes >= 1_048_576 -> "%.1f MB".format(bytes / 1_048_576.0)
    bytes >= 1024 -> "%.1f KB".format(bytes / 1024.0)
    bytes == 1L -> "1 byte"
    bytes >= 0 -> "$bytes bytes"
    else -> ""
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

internal fun masked(value: String): String = privateText.fold(value) { text, pattern ->
    pattern.replace(text, "[redacted]")
}

private val badChars = Regex("""[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]""")
private val privatePath = Regex(
    """(?i)(?:^|/)(?:\.git|\.ssh|\.gnupg|\.aws|\.kube|\.docker|\.netrc|\.npmrc|\.env(?:\.[^/]*)?|id_(?:rsa|ed25519|ecdsa|dsa)|credentials(?:\.json)?|\.hermes/(?:[^/]+/)*(?:auth\.json|config\.yaml|state\.db|secrets|keys))(?:/|$)"""
)
private val profileName = Regex("""[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}""")
private val winDrive = Regex("""^[A-Za-z]:/""")

internal fun validBot(id: String) = id != "all" && profileName.matches(id)
internal fun validSession(id: String) = id.isNotBlank() && id.length <= 512 &&
    id !in listOf(".", "..", "draft-new") && '/' !in id && '\\' !in id && !badChars.containsMatchIn(id)
internal fun safeLabel(value: String) = masked(badChars.replace(value, " ").trim())
internal fun safeValue(value: String) = value.isNotBlank() && value.length <= 4096 &&
    !badChars.containsMatchIn(value) && !privatePath.containsMatchIn(value.replace('\\', '/')) && masked(value) == value

internal fun safeComponent(name: String): Boolean =
    name !in listOf(".", "..") && name.none { it == '/' || it == '\\' || it == ':' } && safeValue(name)

internal fun safeRelative(value: String): Boolean = safeValue(value) && value.split('/').all(::safeComponent)

/** Treat names as gateway paths only. A listing cannot redirect an entry to another location. */
internal object GatewayPath {
    private fun windows(path: String) = path.startsWith("\\\\") ||
        winDrive.containsMatchIn(path.replace('\\', '/'))

    fun normal(raw: String): String? {
        if (!safeValue(raw)) return null
        val windows = windows(raw)
        if (!windows && '\\' in raw) return null
        val path = raw.replace('\\', '/')
        val base = when {
            path.startsWith("//") && raw.startsWith("\\\\") -> "//"
            path.startsWith("//") -> return null
            path.startsWith("/") -> "/"
            path.startsWith("~/") -> "~/"
            winDrive.containsMatchIn(path) -> path.take(3)
            else -> return null
        }
        val suffix = path.drop(base.length).trimEnd('/')
        if (suffix.isNotEmpty() && !safeRelative(suffix)) return null
        if (base == "//" && suffix.count { it == '/' } < 1) return null
        val value = base + suffix
        return if (windows) value.replace('/', '\\') else value
    }

    fun label(path: String) = path.trimEnd('/', '\\').substringAfterLast('/').substringAfterLast('\\').ifBlank { "/" }

    fun parent(path: String): String? {
        val current = normal(path) ?: return null
        if (current.endsWith('/') || current.endsWith('\\')) return null
        val split = current.lastIndexOfAny(charArrayOf('/', '\\'))
        val root = current.take(split + 1)
        return normal(root)?.takeIf { it != current }
    }

    fun join(directory: String, name: String): String? {
        val dir = normal(directory) ?: return null
        if (!safeRelative(name)) return null
        val separator = if (windows(dir)) "\\" else "/"
        return normal(dir.removeSuffix(separator) + separator + name.replace("/", separator))
    }

    fun relativeTo(path: String, directory: String): String? {
        val current = normal(path)?.replace('\\', '/') ?: return null
        val root = normal(directory)?.replace('\\', '/') ?: return null
        if (current == root) return ""
        val prefix = root.trimEnd('/') + "/"
        return if (current.startsWith(prefix)) current.removePrefix(prefix).takeIf(::safeRelative) else null
    }

    fun matches(request: String, response: String): Boolean {
        val original = normal(request) ?: return false
        val resolved = normal(response) ?: return false
        return original == resolved || (original.startsWith("~/") &&
            resolved.startsWith("/") && resolved.endsWith(original.drop(1)))
    }

    fun fromReference(value: String, cwd: String = ""): String? {
        val raw = when {
            value.startsWith("file:///", true) -> decoded(value.drop(7)) ?: return null
            value.startsWith("sandbox:/", true) -> decoded(value.drop(8)) ?: return null
            else -> value
        }
        normal(raw)?.let { return it }
        if (cwd.isBlank()) return null
        return join(cwd, raw.removePrefix("./"))
    }
}

internal fun webLink(value: String): URI? {
    if (!(value.startsWith("https://", true) || value.startsWith("http://", true)) ||
        !safeValue(value) || '\\' in value) return null
    val uri = try { URI(value) } catch (_: Exception) { return null }
    if (uri.scheme?.lowercase() !in listOf("http", "https") || uri.host.isNullOrBlank() ||
        uri.rawUserInfo != null || uri.port > 65535 || !safeValue(decoded(value) ?: return null)) return null
    return uri
}

internal fun String.extension() = GatewayPath.label(this).substringAfterLast('.', "").lowercase()
internal val rasterTypes = setOf("png", "jpg", "jpeg", "bmp", "webp", "gif", "avif", "heif", "heic")
internal val textTypes = setOf("md", "mdx", "markdown", "txt", "text", "log", "json", "jsonl", "xml", "yaml", "yml",
    "toml", "ini", "cfg", "conf", "py", "js", "mjs", "cjs", "ts", "tsx", "jsx", "sh", "bash", "zsh", "swift",
    "rb", "go", "rs", "java", "kt", "kts", "c", "h", "cc", "cpp", "hpp", "html", "htm", "css", "scss",
    "sql", "csv", "tsv", "gitignore", "lock", "svg", "rst", "properties", "gradle", "diff", "patch", "lua", "r")
internal fun textCandidate(name: String): Boolean =
    name.extension() in textTypes || '.' !in GatewayPath.label(name).removePrefix(".")
internal fun Exception.reason(): String {
    if (this is CancellationException) throw this
    return if (this is org.json.JSONException) "HQ couldn’t read this response. Refresh and try again."
    else safeLabel(message.orEmpty()).take(360).ifBlank { "Couldn’t reach HQ. Check the connection and try again." }
}

internal data class LibraryFile(
    val profile: String, val path: String, val session: String = "", val chat: String = "",
    val bytes: Long = -1L, val time: Long = 0L, val title: String = "",
    val kind: String = when {
        webLink(path) != null -> "link"
        path.extension() in rasterTypes || path.extension() in setOf("svg", "tif", "tiff") -> "image"
        else -> "file"
    }
) {
    val id get() = profile + "\u001f" + path
    val hiddenKey by lazy { fingerprint(id) }
    val name get() = title.ifBlank { if (kind == "link") webLink(path)?.host ?: "Link" else GatewayPath.label(path) }
    fun query(): String {
        require(validBot(profile) && GatewayPath.normal(path) != null && (session.isEmpty() || validSession(session))) {
            "Choose this file from its original Bot again."
        }
        return "?path=" + encoded(path) + if (session.isEmpty()) "" else "&session_id=" + encoded(session)
    }
}

internal data class DirectoryItem(val name: String, val path: String, val directory: Boolean, val link: Boolean, val size: Long)
internal data class FileInfo(val size: Long, val stamp: String, val modified: Long, val resolved: String = "")
internal data class FilePreview(
    val text: String? = null, val binary: ByteArray? = null, val info: FileInfo, val truncated: Boolean = false
)

internal data class GitChange(
    val name: String, val file: String, val status: String, val staged: Boolean, val working: Boolean,
    val added: Int, val removed: Int
) {
    val statusName get() = when (status) {
        "A" -> "Added"
        "D" -> "Deleted"
        "R" -> "Renamed"
        "C" -> "Copied"
        "U" -> "Conflict"
        "?" -> "New file"
        else -> "Changed"
    }
    val stageLabel get() = when {
        status == "?" -> "Untracked"
        staged && working -> "Staged and unstaged"
        staged -> "Staged"
        else -> "Unstaged"
    }
}

internal data class ChangeList(val root: String, val directory: String, val files: List<GitChange>, val branch: String)
internal data class DiffPart(val staged: Boolean, val text: String)

internal fun directoryItems(directory: String, data: JSONObject): List<DirectoryItem> {
    val entries = data.optJSONArray("entries") ?: error("HQ couldn’t list this folder.")
    require(entries.length() <= 5000) { "Choose a smaller folder with up to 5,000 items." }
    return data.items("entries").mapNotNull { row ->
        val name = row.text("name").takeIf(::safeComponent) ?: return@mapNotNull null
        val expected = GatewayPath.join(directory, name) ?: return@mapNotNull null
        if (!row.isNull("path") && !GatewayPath.matches(expected, row.text("path"))) return@mapNotNull null
        val link = row.optBoolean("isSymlink") || row.optBoolean("isLink") || row.optBoolean("is_symlink")
        val folder = row.optBoolean("isDirectory") || row.optBoolean("is_directory")
        DirectoryItem(name, expected, folder && !link, link, row.optLong("size", -1L))
    }.distinctBy { it.path }.sortedWith(compareByDescending<DirectoryItem> { it.directory }.thenBy { it.name.lowercase() })
}

private val excludedChanges = setOf("node_modules", ".git", "dist", "build", ".next", ".cache", "__pycache__",
    ".venv", "venv", ".DS_Store", "Pods", "DerivedData", ".turbo", "coverage")

internal fun changeRows(directory: String, root: String, changes: JSONObject, status: JSONObject?): ChangeList {
    val relative = GatewayPath.relativeTo(directory, root) ?: error("This folder is outside the Git project.")
    val prefix = if (relative.isEmpty()) "" else "$relative/"
    require(changes.optJSONArray("files") != null) { "Couldn’t read changes for this folder." }
    val states = status?.items("files").orEmpty().associateBy { it.text("path") }
    val merged = linkedMapOf<String, GitChange>()
    val seenSides = hashSetOf<Pair<String, Boolean>>()
    for (row in changes.items("files")) {
        val file = row.text("path")
        if (!file.startsWith(prefix) || !safeRelative(file)) continue
        val name = file.removePrefix(prefix)
        if (name.split('/').any { it in excludedChanges }) continue
        val state = states[file]
        val code = row.text("status").trim().uppercase().take(1).takeIf { it in listOf("A", "D", "R", "C", "U", "?") } ?: "M"
        val staged = row.optBoolean("staged") || state?.optBoolean("staged") == true
        val working = !staged || state?.optBoolean("unstaged") == true || (row.has("staged") && !row.optBoolean("staged"))
        val prior = merged[name]
        val newSide = seenSides.add(file to row.optBoolean("staged"))
        merged[name] = GitChange(name, file, if (prior?.status == "U") "U" else code, staged || prior?.staged == true,
            working || prior?.working == true,
            (prior?.added ?: 0) + if (newSide) row.optInt("added").coerceIn(0, 10_000_000) else 0,
            (prior?.removed ?: 0) + if (newSide) row.optInt("removed").coerceIn(0, 10_000_000) else 0)
    }
    return ChangeList(root, directory, merged.values.toList(), safeLabel(status?.text("branch").orEmpty()))
}

/** Scope is fixed at construction and checked again after every suspension. */
internal class LibraryClient(private val source: HqApi, val session: String = "", val cwd: String = "") {
    val account = source.accountId
    val profile = source.profile
    val demo = source.demo
    val readOnly get() = source.readOnly
    internal val api: HqApi = if (demo) com.hqbot.android.tileschedule.tileScheduleApi(
        LibraryDemo.forAccount(account, profile, source.profiles)
    ) else source
    val bots = (listOf(profile) + api.profiles).filter(::validBot).distinct()
    val primary = profile.takeIf(::validBot) ?: bots.firstOrNull() ?: "default"

    fun checkScope() {
        check(source.accountId == account && source.profile == profile && source.demo == demo) {
            "The account or Bot changed. Reopen this page."
        }
    }

    private fun checkBot(owner: String) {
        checkScope()
        check(validBot(owner) && owner in bots && (owner == profile || owner in api.profiles)) {
            "This Bot is no longer available. Reopen the page."
        }
    }

    private fun checked(result: JSONObject): JSONObject {
        checkScope()
        val error = result.opt("error")
        if ((error != null && error != JSONObject.NULL && error != false && error != "") || result.opt("ok") == false) {
            val message = when (result.text("error").substringBefore(':')) {
                "ENOENT" -> "This item no longer exists on the gateway."
                "EPERM", "EACCES" -> "HQ doesn’t have permission to open this item."
                else -> result.text("message").ifBlank { result.text("error") }
            }
            error(safeLabel(message).take(300).ifBlank { "HQ couldn’t complete this request. Refresh and try again." })
        }
        return result
    }

    suspend fun read(path: String, owner: String): JSONObject {
        currentCoroutineContext().ensureActive()
        checkBot(owner)
        val data = checked(api.request(path, profile = owner))
        checkBot(owner)
        require(data.belongsTo(owner)) { "The Bot changed while loading. Refresh and try again." }
        return data
    }

    suspend fun rpc(method: String, parameters: JSONObject): JSONObject {
        currentCoroutineContext().ensureActive()
        checkScope()
        val result = api.rpc(method, parameters)
        checkScope()
        if (result.optJSONObject("applied")?.optJSONObject("ui_meta_conflicts")?.has(PINS_KEY) == true) error(BOARD_CONFLICT)
        return checked(result)
    }

    /** Only a confirmed, already linked schedule can be paused or resumed. Never run a job from file metadata. */
    suspend fun setPaused(pin: TilePin, job: TileJob, pause: Boolean) {
        val latest = board()
        check(!latest.readOnly && latest.available(pin) && pin.jobId == job.id && pin.profile == job.profile &&
            latest.find(pin.id) == pin && job.editable && job.paused != pause) { JOB_CHANGED }
        val verified = verifyJob(pin, job)
        check(verified.editable && verified.paused != pause) { JOB_CHANGED }
        val operation = if (pause) "pause" else "resume"
        checkBot(pin.profile)
        currentCoroutineContext().ensureActive()
        val result = checked(api.request("/api/cron/jobs/" + encoded(job.id) + "/" + operation,
            method = "POST", profile = pin.profile))
        checkBot(pin.profile)
        check(result.opt("success") != false && result.jobOwnerMatches(pin.profile) &&
            (result.isNull("id") || result.word("id") == job.id)) { JOB_CHANGED }
        val final = tileJobs(pin).singleOrNull { it.id == job.id }
        check(final?.paused == pause) { "HQ couldn’t confirm the change. Refresh updates before trying again." }
    }

    fun sessionFor(owner: String): String =
        if (owner == profile && !demo && validSession(session)) session else if (demo) "studio-main" else ""

    private fun chatFolder(owner: String) = if (owner == profile && !demo) GatewayPath.normal(cwd) else null

    fun chooserStart(owner: String, known: String?): String =
        GatewayPath.normal(known.orEmpty()) ?: chatFolder(owner) ?: "/"

    suspend fun root(owner: String, chosen: String?): Pair<String, String> {
        checkBot(owner)
        GatewayPath.normal(chosen.orEmpty())?.let { return it to "Folder you chose" }
        chatFolder(owner)?.let { return it to "Chat folder" }
        val path = read("/api/fs/default-cwd", owner).text("cwd")
        return (GatewayPath.normal(path) ?: error("Choose a working folder for this Bot.")) to "Gateway folder"
    }

    suspend fun directory(owner: String, path: String): List<DirectoryItem> {
        val dir = GatewayPath.normal(path) ?: error("Choose a folder on the gateway.")
        return directoryItems(dir, read("/api/fs/list?path=" + encoded(dir), owner))
    }

    suspend fun stat(file: LibraryFile): FileInfo {
        val result = read("/api/fs/stat" + file.query(), file.profile)
        val size = (result.opt("size") as? Number)?.let { number ->
            number.toLong().takeIf { it.toDouble() == number.toDouble() && it in 0..9_007_199_254_740_991L }
        } ?: -1
        require(size >= 0 && !result.optBoolean("isDirectory") && !result.optBoolean("isSymlink") &&
            !result.optBoolean("isLink") && !result.optBoolean("is_symlink") && !result.optBoolean("is_directory") &&
            (result.isNull("path") || GatewayPath.matches(file.path, result.text("path")))) {
            "Choose a regular file. HQ doesn’t follow links."
        }
        return FileInfo(size, result.text("stamp"), result.optLong("mtimeMs", result.optLong("mtime_ms", 0L)),
            GatewayPath.normal(result.text("path")) ?: file.path)
    }

    suspend fun bytes(file: LibraryFile, limit: Int = FILE_LIMIT, info: FileInfo? = null): ByteArray {
        val current = info ?: stat(file)
        require(current.size <= limit) { "This file is larger than ${byteLabel(limit.toLong())}." }
        checkBot(file.profile)
        currentCoroutineContext().ensureActive()
        val bytes = api.download("/api/fs/download" + file.query(), file.profile)
        checkBot(file.profile)
        require(bytes.size <= limit && current.size == bytes.size.toLong()) { "The file changed. Refresh and try again." }
        return bytes
    }

    suspend fun preview(file: LibraryFile): FilePreview {
        val info = stat(file)
        val ext = file.path.extension()
        if (textCandidate(file.path)) {
            val data = read("/api/fs/read-text" + file.query(), file.profile)
            check(data.isNull("path") || GatewayPath.matches(file.path, data.text("path"))) {
                "This file moved. Open it from the folder again."
            }
            if (!data.optBoolean("binary") && data.opt("text") is String) {
                val value = data.text("text")
                return FilePreview(masked(value.take(DOCUMENT_LIMIT)), info = info,
                    truncated = data.optBoolean("truncated") || value.length > DOCUMENT_LIMIT)
            }
        }
        return FilePreview(binary = if (ext in rasterTypes && info.size <= FILE_LIMIT) bytes(file, FILE_LIMIT, info) else null, info = info)
    }

    suspend fun changes(owner: String, directory: String): ChangeList = coroutineScope {
        val dir = GatewayPath.normal(directory) ?: error("Choose a working folder.")
        val root = GatewayPath.normal(read("/api/fs/git-root?path=" + encoded(dir), owner).text("root"))
            ?: error("Changes shows projects that use Git. Choose a Git folder.")
        require(GatewayPath.relativeTo(dir, root) != null) { "This folder is outside the Git project." }
        val path = encoded(root)
        val state = async {
            try { read("/api/git/status?path=$path", owner) } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                null // Older gateways only expose review/list and review/diff.
            }
        }
        val changes = read("/api/git/review/list?path=$path&scope=uncommitted", owner)
        changeRows(dir, root, changes, state.await())
    }

    suspend fun diff(owner: String, list: ChangeList, row: GitChange): List<DiffPart> {
        val latest = changes(owner, list.directory)
        val current = latest.files.firstOrNull { it.file == row.file }
        require(latest.root == list.root && current == row && row.status != "?") {
            "This change moved or disappeared. Refresh Changes."
        }
        val path = "/api/git/review/diff?path=" + encoded(latest.root) + "&file=" + encoded(row.file) + "&scope=uncommitted"
        return listOf(true, false).filter { if (it) row.staged else row.working }.map { staged ->
            val data = read("$path&staged=$staged", owner)
            val diff = data.opt("diff") as? String ?: error("Couldn’t read this diff.")
            DiffPart(staged, masked(diff.take(DOCUMENT_LIMIT)) + if (diff.length > DOCUMENT_LIMIT) "\n… Diff truncated" else "")
        }
    }
}

internal fun JSONObject.belongsTo(owner: String): Boolean = listOf("profile", "profile_name").all {
    isNull(it) || opt(it) == "" || opt(it) == owner
}
