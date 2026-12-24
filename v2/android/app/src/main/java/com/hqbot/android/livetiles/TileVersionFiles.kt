package com.hqbot.android.livetiles

import com.hqbot.android.HqApi
import java.net.URLEncoder
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject

internal data class CheckedFile(val path: String, val stamp: String, val host: Boolean, val text: String) {
    val sha256 by lazy { digest(text) }
    val design by lazy { tileDesign(text) }
    override fun toString() = "CheckedFile"
}

internal class VersionState(
    val live: CheckedFile,
    val index: CheckedFile?,
    val hasFolder: Boolean,
    val writable: Boolean,
    profile: String
) {
    val history = VersionIndex.parse(index?.text)
    val changed = !live.design.matches(history.shown?.design)
    val revision = digest(versionJson(listOf(profile, live.path, live.text, index?.text.orEmpty())))

    fun sameFiles(other: VersionState) =
        revision == other.revision && live == other.live && index == other.index && hasFolder == other.hasFolder
}

private class Paths(val live: String) {
    val sep = if ('\\' in live) "\\" else "/"
    private val split = live.lastIndexOf(sep)
    val parent = if (split == 0 || split == 2 && live[1] == ':') live.take(split + 1) else live.take(split)
    val folder = live.substringBeforeLast('.') + ".versions"
    val index = folder + sep + "versions.json"
    init {
        verify(split >= 0 && !live.startsWith("~/") && safeTilePath(live) &&
            (live.endsWith(".html", true) || live.endsWith(".htm", true)) && index.length <= 4096)
    }
    fun copy(number: Int): String {
        verify(number in 1 until VERSION_LIMIT)
        return (folder + sep + "v$number.html").also { verify(it.length <= 4096) }
    }
}

private fun encoded(value: String) = URLEncoder.encode(value, "UTF-8").replace("+", "%20")
private fun samePath(a: String, b: String): Boolean =
    a == b || (a.getOrNull(1) == ':' && a.replace('\\', '/') == b.replace('\\', '/'))

private fun JSONObject.regular(directory: Boolean, listing: Boolean = false) {
    val flags = listOf("isDirectory", "is_directory").filter { has(it) }
    verify((!listing || flags.isNotEmpty()) && flags.all { opt(it) == directory })
    for (key in listOf("isLink", "isSymlink", "is_symlink", "is_link", "symlink")) {
        verify(!has(key) || opt(key) == false)
    }
    if (!directory) {
        for (field in listOf("nlink", "linkCount")) if (has(field)) verify(intField(field) == 1)
        verify(!has("isFile") || opt("isFile") == true)
    }
}

private data class FileStat(val path: String, val size: Int, val stamp: String, val host: Boolean)

/**
 * Only the approved HTML page, its sibling index and generated vN.html names.
 * An index entry's file string is checked by VersionIndex but is never a route.
 * All three POST destinations are private and derived again after confirmation.
 */
internal class VersionFiles(private val session: LiveTileSession, private val api: HqApi) {
    init { verify(session.owns(api), OWNER_CHANGED) }
    private val pin get() = session.pin
    private var attempted = false

    private fun query(file: String) = "?path=" + encoded(file) +
        if (pin.sessionId.isEmpty()) "" else "&session_id=" + encoded(pin.sessionId)

    private suspend fun request(route: String, body: JSONObject? = null): JSONObject {
        session.checkActive(body != null)
        if (body != null) attempted = true
        val reply = api.request(route, if (body == null) "GET" else "POST", body, pin.profile)
        session.checkActive(body != null)
        reply.checked()
        for (key in listOf("profile", "profile_name")) {
            verify(reply.isNull(key) || reply.opt(key) == pin.profile, OWNER_CHANGED)
        }
        verify(reply.isNull("session_id") || reply.opt("session_id") == pin.sessionId, OWNER_CHANGED)
        return reply
    }

    private suspend fun stat(requested: String, limit: Int): FileStat {
        val result = request("/api/fs/stat" + query(requested))
        result.regular(directory = false)
        val path = result.opt("path") as? String ?: throw TileProblem(INVALID)
        val stamp = result.opt("stamp") as? String ?: throw TileProblem(INVALID)
        val size = result.intField("size")
        verify(stamp.isNotBlank() && size in 1 until limit)
        val expanded = requested.startsWith("~/") && path.startsWith('/') &&
            path.endsWith(requested.drop(1)) && safeTilePath(path)
        verify(samePath(requested, path) || expanded)
        return FileStat(path, size, stamp, (result.opt("mtimeMs") as? Number)?.toDouble()?.isFinite() == true)
    }

    private suspend fun read(file: String, limit: Int): CheckedFile {
        val before = stat(file, limit)
        session.checkActive()
        val bytes = api.download("/api/fs/download" + query(file), pin.profile)
        session.checkActive()
        verify(bytes.size == before.size, STALE)
        val text = bytes.completeText(limit)
        verify(stat(file, limit) == before, STALE)
        return CheckedFile(before.path, before.stamp, before.host, text)
    }

    suspend fun original(): CheckedFile {
        verify(pin.html && pin.valid(), OWNER_CHANGED)
        val result = read(pin.path, PAGE_LIMIT)
        verify(!result.path.startsWith("~/") && safeTilePath(result.path))
        return result
    }

    /** A failed request, partial list or mismatched entry can never prove absence. */
    private suspend fun directory(path: String): Map<String, JSONObject> {
        val data = request("/api/fs/list?path=" + encoded(path))
        for (key in listOf("truncated", "partial", "hasMore", "has_more")) {
            verify(!data.has(key) || data.opt(key) == false)
        }
        for (key in listOf("next", "cursor", "nextCursor", "next_cursor")) {
            verify(data.isNull(key) || data.opt(key) == "")
        }
        if (!data.isNull("path")) verify(samePath(path, data.opt("path") as? String ?: ""))
        val entries = data.optJSONArray("entries") ?: throw TileProblem(INVALID)
        verify(entries.length() <= 5000 && (!data.has("total") || data.intField("total") == entries.length()))
        val rows = linkedMapOf<String, JSONObject>()
        val sep = if ('\\' in path) "\\" else "/"
        val prefix = path.removeSuffix(sep) + sep
        for (i in 0 until entries.length()) {
            val row = entries.optJSONObject(i) ?: throw TileProblem(INVALID)
            val name = row.opt("name") as? String ?: throw TileProblem(INVALID)
            verify(name.isNotEmpty() && name != "." && name != ".." && '/' !in name && '\\' !in name)
            // A mismatched name can conceal an occupied copy or an existing index.
            verify(samePath(prefix + name, row.opt("path") as? String ?: ""))
            verify(rows.put(name, row) == null)
        }
        return rows
    }

    private fun Map<String, JSONObject>.entry(path: String, folder: Boolean): Boolean {
        val name = path.substringAfterLast('/').substringAfterLast('\\')
        // Also reject case aliases on a case-insensitive gateway.
        verify(keys.none { it != name && it.equals(name, ignoreCase = true) })
        val row = get(name) ?: return false
        verify(samePath(path, row.opt("path") as? String ?: ""))
        row.regular(folder, listing = true)
        return true
    }

    private suspend fun hasFolder(paths: Paths): Boolean {
        val siblings = directory(paths.parent)
        verify(siblings.entry(paths.live, false), STALE)
        return siblings.entry(paths.folder, true)
    }

    private suspend fun historyFiles(paths: Paths): Map<String, JSONObject> {
        verify(hasFolder(paths), STALE)
        return directory(paths.folder)
    }

    private suspend fun index(paths: Paths, entries: Map<String, JSONObject>): CheckedFile? =
        if (entries.entry(paths.index, false)) read(paths.index, INDEX_LIMIT) else null

    suspend fun load(): VersionState {
        val writable = session.checkBoard()
        val live = original()
        val paths = Paths(live.path)
        val folder = hasFolder(paths)
        val index = if (folder) index(paths, directory(paths.folder)) else null
        session.checkActive()
        return VersionState(live, index, folder, writable, pin.profile)
    }

    private suspend fun version(state: VersionState, number: Int): CheckedFile {
        val row = state.history.rows.singleOrNull { it.number == number } ?: throw TileProblem(STALE)
        val paths = Paths(state.live.path)
        val copy = paths.copy(number)
        verify(historyFiles(paths).entry(copy, false), "That version’s copy is missing. Refresh versions.")
        val file = read(copy, PAGE_LIMIT)
        verify(file.design.matches(row.design))
        return file
    }

    suspend fun preview(state: VersionState, number: Int): CheckedFile {
        val current = load()
        verify(state.sameFiles(current), STALE)
        return version(current, number)
    }

    private suspend fun writeText(path: String, content: String, limit: Int): CheckedFile {
        val size = content.toByteArray().size
        verify(size in 1 until limit)
        val body = JSONObject().put("path", path).put("content", content)
        if (pin.sessionId.isNotEmpty()) body.put("session_id", pin.sessionId)
        val reply = request("/api/fs/write-text", body)
        verify(reply.opt("ok") == true && samePath(path, reply.opt("path") as? String ?: "") &&
            reply.intField("byteSize") == size)
        val result = read(path, limit)
        verify(result.text == content)
        return result
    }

    /**
     * Match the desktop remote version store. write-text has no conditional write.
     * Re-read immediately before each write, check the exact acknowledgement and
     * read back bytes. Never replay a POST or compensate after an uncertain result.
     */
    suspend fun commit(ticket: VersionReview): VersionState {
        val approval = session.versions.claim(ticket)
        val expected = approval.expected
        val number = approval.number
        val reviewed = approval.selected
        verify(!attempted && expected.writable, READ_ONLY)
        val state = load()
        verify(state.writable, READ_ONLY)
        verify(expected.sameFiles(state), STALE)
        val paths = Paths(state.live.path)
        val selected = number?.let { version(state, it) }
        verify(selected == reviewed && (selected == null || selected.sha256 == reviewed?.sha256), STALE)
        verify(if (selected == null) state.changed else selected.text != state.live.text, STALE)
        // Before replacing a saved design ensure there really is a way back.
        val previous = if (selected != null && !state.changed) version(state, state.history.current) else null
        val entries = if (state.hasFolder) historyFiles(paths) else emptyMap()
        val backup = if (state.changed) state.history.nextNumber(entries.keys.mapTo(mutableSetOf()) { it.lowercase(Locale.ROOT) }) else null
        val encoded = state.history.updated(backup, state.live.design.preferred, System.currentTimeMillis() / 1000.0, number)

        try {
            if (!state.hasFolder) {
                verify(state.live.host, "This gateway needs an existing versions folder beside the tile.")
                session.checkBoard(write = true)
                verify(original() == state.live && !hasFolder(paths), STALE)
                val response = request("/api/files/mkdir", JSONObject().put("path", paths.folder))
                verify(response.opt("ok") == true && (response.isNull("path") ||
                    samePath(paths.folder, response.opt("path") as? String ?: "")))
                verify(hasFolder(paths))
            }

            val saved = if (backup != null) {
                val copy = paths.copy(backup)
                verify(index(paths, historyFiles(paths)) == state.index && original() == state.live, STALE)
                session.checkBoard(write = true)
                verify(!historyFiles(paths).entry(copy, false), STALE)
                writeText(copy, state.live.text, PAGE_LIMIT)
            } else null

            if (number != null) verify(version(state, number) == selected, STALE)
            if (backup != null) {
                val copy = paths.copy(backup)
                verify(historyFiles(paths).entry(copy, false) && read(copy, PAGE_LIMIT) == saved, STALE)
            }
            verify(original() == state.live, STALE)
            session.checkBoard(write = true)
            verify(index(paths, historyFiles(paths)) == state.index, STALE)
            val writtenIndex = writeText(paths.index, encoded, INDEX_LIMIT)

            if (selected != null && number != null) {
                // Publishing the index does not prove the recovery copy still exists.
                // Never replace the page if another client moved or changed that copy.
                val recovery = paths.copy(backup ?: state.history.current)
                val recoveryFile = saved ?: previous ?: throw TileProblem(UNCERTAIN)
                val latest = historyFiles(paths)
                verify(latest.entry(recovery, false) && read(recovery, PAGE_LIMIT) == recoveryFile, STALE)
                verify(version(state, number) == selected && index(paths, historyFiles(paths)) == writtenIndex, STALE)
                session.checkBoard(write = true)
                verify(original() == state.live, STALE)
                writeText(paths.live, selected.text, PAGE_LIMIT)
            }
            val final = load()
            verify(final.index == writtenIndex && final.live.text == (selected ?: state.live).text &&
                !final.changed && final.history.current == (number ?: backup))
            // On a plain save there is no live replacement step to recheck the
            // new copy. An index pointing at a missing file isn't a saved version.
            if (backup != null && selected == null) verify(version(final, backup) == saved, STALE)
            return final
        } catch (timeout: TimeoutCancellationException) {
            currentCoroutineContext().ensureActive()
            if (attempted) throw TileProblem(UNCERTAIN)
            throw timeout
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (failure: Exception) {
            if (attempted) throw TileProblem(UNCERTAIN)
            throw failure
        }
    }
}
