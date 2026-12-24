package com.hqbot.android.clawfiles

import com.hqbot.android.HqApi
import com.hqbot.android.maskFields
import com.hqbot.android.obj
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.Base64
import java.util.concurrent.atomic.AtomicBoolean

internal const val SAVE_AGENT_FILE = "agents.files.set"
internal const val DIRECTORY = "agents.workspace.list"
internal const val CORE_LIST = "agents.files.list"
internal const val CORE_READ = "agents.files.get"
internal const val WORKSPACE_READ = "agents.workspace.get"
internal const val MAX_TEXT = 2 * 1024 * 1024
private const val MAX_IMAGE = 5 * 1024 * 1024
private val coreName = Regex("""[A-Za-z0-9_-][A-Za-z0-9_.-]{0,156}\.md""", RegexOption.IGNORE_CASE)
private val hashPattern = Regex("[a-fA-F0-9]{64}")
private val unsafe = Regex("""[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\\?#%]""")
private val reserved = Regex("""(?i)(?:credentials?|secrets?|tokens?|passwords?|id_(?:rsa|ed25519|ecdsa)|\.env)(?:\..*)?|.*\.(?:pem|p12|pfx|key|keystore|jks)""")

internal fun validPath(path: String): Boolean = path.length in 1..2048 && !unsafe.containsMatchIn(path) &&
    path.split('/').all { it.isNotEmpty() && it.length <= 255 && !it.startsWith(".") && it == it.trim() &&
        !reserved.matches(it) && maskFields(it) == it } && !path.contains(':')

internal data class FoundFile(
    val path: String, val core: Boolean = false, val directory: Boolean = false,
    val missing: Boolean = false, val optional: Boolean = false, val bytes: Long? = null,
) {
    val name get() = path.substringAfterLast('/')
    init {
        require(validPath(path))
        if (core) require(!directory && coreName.matches(path))
    }
}
internal data class FolderPage(val entries: List<FoundFile>, val next: Int? = null)
internal data class FileSnapshot(
    val agent: String,
    val row: FoundFile,
    val content: String,
    val hash: String?,
    val missing: Boolean,
    val truncated: Boolean,
    val redacted: Boolean,
    val image: ByteArray? = null,
    val mime: String? = null,
    val binary: Boolean = false,
) {
    val editable get() = row.core && !truncated && !redacted && !binary &&
        (missing || hash != null && hashPattern.matches(hash))
}

private fun JSONObject.matches(key: String, value: String) = !has(key) || opt(key) == value
private fun JSONObject.owned(agent: String) {
    check(matches("agentId", agent) && opt("ok") != false && opt("success") != false &&
        isNull("error") && opt("status") !in setOf("error", "failed", "conflict", "denied") &&
        listOf("sensitive", "isSensitive", "private", "isSecret", "masked", "hidden", "modelOnly")
            .all { isNull(it) || opt(it) == false })
}

internal fun listing(agent: String, root: String?, offset: Int, data: JSONObject): FolderPage {
    val core = root == null
    require(offset in 0..100_000 && (core || root.isNullOrEmpty() || validPath(root)))
    data.owned(agent)
    if (!core) check(data.matches("path", root.orEmpty()))
    val items = data.getJSONArray(if (core) "files" else "entries")
    val length = items.length()
    check(length <= if (core) 500 else 200)
    val prefix = if (root.isNullOrEmpty()) "" else "$root/"
    val files = (0 until length).mapNotNull { index ->
        val raw = items.optJSONObject(index) ?: return@mapNotNull null
        val name = raw.opt("name") as? String ?: return@mapNotNull null
        if ('/' in name || !validPath(prefix + name) || core && !coreName.matches(name)) return@mapNotNull null
        if (!core && raw.opt("path") != prefix + name) return@mapNotNull null
        if (raw.opt("symlink") == true || raw.opt("kind") !in setOf(null, "directory", "file")) return@mapNotNull null
        if (core && raw.opt("kind") == "directory") return@mapNotNull null
        if (runCatching { raw.owned(agent) }.isFailure) return@mapNotNull null
        val missing = raw.opt("missing") == true
        FoundFile(prefix + name, core, raw.opt("kind") == "directory", missing,
            missing && raw.opt("expectedAbsent") == true, (raw.opt("size") as? Number)?.toLong()?.takeIf { it >= 0 })
    }
    val duplicates = files.groupingBy { it.path }.eachCount().filterValues { it > 1 }.keys
    val more = offset + length
    val total = (data.opt("totalEntries") as? Number)?.toInt()
    val next = if (core || length == 0 || more > 100000 || data.opt("hasMore") == false) null
        else more.takeIf { total?.let { it > more } ?: (data.opt("hasMore") == true || length == 200) }
    return FolderPage(files.filterNot { it.path in duplicates }, next)
}

internal fun decodeFile(agent: String, row: FoundFile, response: JSONObject): FileSnapshot {
    check(!row.directory)
    response.owned(agent)
    val node = if (response.has("file")) response.getJSONObject("file") else response
    node.owned(agent)
    for (part in listOf(response, node)) {
        check(part.matches("name", row.name))
        if (!row.core) check(part.matches("path", row.path))
    }
    val truncated = listOf(node, response).any { it.has("truncated") && it.opt("truncated") != false }
    val hash = (node.opt("hash") as? String)?.takeIf { hashPattern.matches(it) }
    val missing = row.core && node.opt("missing") == true && node.isNull("hash")
    val raw = node.opt("content") as? String ?: if (missing) "" else error("Missing file contents")
    if (missing) check(raw.isEmpty())
    val mime = (node.opt("mimeType") as? String)?.lowercase()
    val encoding = if (node.has("encoding")) (node.opt("encoding") as? String)?.lowercase() else "utf8"
    if (!row.core && !truncated && encoding == "base64" && mime in setOf("image/jpeg", "image/png", "image/webp", "image/gif")) {
        check(raw.length <= (MAX_IMAGE + 2) / 3 * 4)
        val data = Base64.getDecoder().decode(raw)
        check(data.size in 1..MAX_IMAGE)
        return FileSnapshot(agent, row, "", null, false, false, false, data, mime)
    }
    if (encoding !in setOf("utf8", "utf-8") || '\u0000' in raw)
        return FileSnapshot(agent, row, "", null, false, truncated, false, binary = true)
    check(raw.length <= MAX_TEXT && raw.toByteArray().size <= MAX_TEXT)
    val clean = maskFields(raw)
    val shield = listOf(response, node).any { it.opt("redacted") == true || it.opt("readOnly") == true } ||
        clean != raw || raw.contains("[hidden]") || raw.contains("__OPENCLAW_REDACTED__")
    return FileSnapshot(agent, row, clean, hash, missing, truncated, shield)
}

internal class AgentDirectory(
    private val api: HqApi,
    val agent: String,
    private val can: (String) -> Boolean,
    private val current: () -> Boolean,
) {
    fun permitted(method: String): Boolean = agent in api.profiles && current() && can(method) &&
        (method != SAVE_AGENT_FILE || !api.readOnly)

    suspend fun list(folder: String?, offset: Int): FolderPage = withContext(Dispatchers.IO) {
        val method = if (folder == null) CORE_LIST else DIRECTORY
        check(permitted(method) && offset in 0..100000 && (folder.isNullOrEmpty() || validPath(folder)))
        val params = obj("agentId" to agent)
        if (folder != null) {
            params.put("offset", offset).put("limit", 200)
            if (folder.isNotEmpty()) params.put("path", folder)
        }
        val data = api.rpc(method, params)
        check(permitted(method))
        listing(agent, folder, offset, data)
    }

    suspend fun open(row: FoundFile): FileSnapshot = withContext(Dispatchers.IO) {
        check(!row.directory)
        val method = if (row.core) CORE_READ else WORKSPACE_READ
        check(permitted(method))
        val params = obj("agentId" to agent, (if (row.core) "name" else "path") to row.path)
        val data = api.rpc(method, params)
        check(permitted(method))
        decodeFile(agent, row, data)
    }
}

/** Root file changes always carry either the last verified gateway hash or a missing-file guard. */
internal class ReviewedFile private constructor(val review: FileReview, val current: () -> Boolean) {
    private val usable = AtomicBoolean(true)
    fun consume(): JSONObject {
        check(usable.compareAndSet(true, false) && current())
        val base = review.base
        return obj("agentId" to base.agent, "name" to base.row.name, "content" to review.content).apply {
            if (base.missing) put("expectedMissing", true) else put("expectedHash", requireNotNull(base.hash))
        }
    }

    companion object {
        suspend fun save(directory: AgentDirectory, review: FileReview,
                         submit: suspend (ReviewedFile) -> JSONObject): FileOutcome {
            val original = review.base
            fun available() = directory.agent == original.agent && directory.permitted(CORE_READ) &&
                directory.permitted(SAVE_AGENT_FILE)
            check(available())
            review.begin()
            val current = directory.open(original.row)
            if (current != original) return FileOutcome.Changed(current)
            check(available())
            val action = ReviewedFile(review, ::available)
            // A lost acknowledgement or a concurrent save must never trigger an automatic write.
            try {
                submit(action).owned(original.agent)
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { if (action.usable.get()) return FileOutcome.Unconfirmed }
            if (!available() || action.usable.get()) return FileOutcome.Unconfirmed
            val after = try { directory.open(original.row) }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { return FileOutcome.Unconfirmed }
            return when {
                !after.missing && !after.redacted && !after.truncated && !after.binary &&
                    after.content == review.content -> FileOutcome.Verified(after)
                after != original -> FileOutcome.Changed(after)
                else -> FileOutcome.Unconfirmed
            }
        }
    }
}

internal class FileReview(val base: FileSnapshot, val content: String) {
    private val available = AtomicBoolean(true)
    init {
        require(base.editable && (base.missing || content != base.content))
        require(content.length <= MAX_TEXT && content.toByteArray().size <= MAX_TEXT && '\u0000' !in content &&
            maskFields(content) == content && !content.contains("[hidden]") && !content.contains("__OPENCLAW_REDACTED__"))
    }
    fun begin() { check(available.compareAndSet(true, false)) }
}

internal sealed interface FileOutcome {
    data class Changed(val file: FileSnapshot) : FileOutcome
    data class Verified(val file: FileSnapshot) : FileOutcome
    data object Unconfirmed : FileOutcome
}
