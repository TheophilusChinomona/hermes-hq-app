package com.hqbot.android.library

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import com.hqbot.android.notebooks.LinkedNote
import com.hqbot.android.notebooks.LocalNote
import com.hqbot.android.notebooks.NotebookIntegration
import com.hqbot.android.notebooks.WorkbookViewer
import com.hqbot.android.notebooks.notePath
import com.hqbot.android.notebooks.validatedAnchor

internal data class NotebookRoute(val root: String, val name: String) {
    companion object {
        fun start(file: LibraryFile, folder: String?): NotebookRoute? {
            val root = GatewayPath.normal(folder.orEmpty()) ?: return null
            val relative = GatewayPath.relativeTo(file.path, root)?.takeIf { '#' !in it } ?: return null
            return notePath(relative)?.let { NotebookRoute(root, it) }
        }
    }
}

internal class NotebookCopy(val kind: NotebookIntegration, val preview: FilePreview, val bytes: ByteArray)
private const val MOVED = "This file changed. Reopen it from Files."
private const val NOT_AVAILABLE = "This note isn’t available in the original working folder."

/** Work only from one complete, bounded snapshot. Read the original bytes for sheets,
 * preserving quoted fields, encodings and line breaks. Never send XLSX to a text reader. */
internal suspend fun LibraryClient.notebook(
    file: LibraryFile?, local: LocalSelection?, name: String, route: NotebookRoute?
): NotebookCopy? {
    val type = NotebookIntegration.kind(name) ?:
        if (route != null && name.extension() == "txt") NotebookIntegration.NOTE else return null
    val info = if (local != null) FileInfo(local.bytes.size.toLong(), "", 0L) else stat(requireNotNull(file))
    require(info.size in 0..type.byteLimit.toLong()) {
        "This preview supports files up to " + byteLabel(type.byteLimit.toLong()) + ". Save a copy to open it elsewhere."
    }
    val content = local?.bytes ?: bytes(requireNotNull(file), type.byteLimit, info)
    check(content.size == info.size.toInt()) { MOVED }
    if (file != null) check(info == stat(file)) { MOVED }
    val text = if (type == NotebookIntegration.WORKBOOK) null
        else if (type == NotebookIntegration.NOTE) masked(content.readUtf8().also { require('\u0000' !in it) })
        else runCatching { content.readUtf8() }.getOrNull()?.takeUnless { '\u0000' in it }?.let(::masked)
    return NotebookCopy(type, FilePreview(text = text, info = info), content)
}

internal suspend fun LibraryClient.verifyNotebook(file: LibraryFile, snapshot: NotebookCopy) {
    val live = stat(file)
    check(snapshot.preview.info == live) { MOVED }
    if (live.stamp.isBlank()) {
        check(snapshot.bytes.contentEquals(bytes(file, snapshot.kind.byteLimit, live))) { MOVED }
    }
}

/** No path resolution by title. Validate each component against a fresh workspace listing,
 * on the same gateway, using the original Bot and session. Nothing launches an external URI. */
internal suspend fun LibraryClient.linkedFile(
    source: LibraryFile, scope: NotebookRoute, snapshot: NotebookCopy, link: String
): LibraryFile {
    val relative = notePath(link) ?: error(NOT_AVAILABLE)
    if ('#' in link) require(validatedAnchor(link.substringAfter('#')) != null) { NOT_AVAILABLE }
    require(snapshot.kind == NotebookIntegration.NOTE &&
        GatewayPath.relativeTo(source.path, scope.root) == notePath(scope.name)) { NOT_AVAILABLE }
    val parts = relative.split('/')
    var folder = scope.root
    for ((index, part) in parts.withIndex()) {
        val candidate = directory(source.profile, folder).singleOrNull { it.name == part } ?: error(NOT_AVAILABLE)
        require(!candidate.link && candidate.directory == (index != parts.lastIndex) &&
            GatewayPath.relativeTo(candidate.path, scope.root) == parts.take(index + 1).joinToString("/")) { NOT_AVAILABLE }
        folder = candidate.path
    }
    val target = LibraryFile(source.profile, folder, source.session, source.chat)
    val info = stat(target)
    require(info.size <= NotebookIntegration.NOTE.byteLimit && GatewayPath.relativeTo(info.resolved, scope.root) == relative) {
        NOT_AVAILABLE
    }
    verifyNotebook(source, snapshot)
    return target
}

@Composable internal fun LibraryNotebook(host: LibraryHost, file: LibraryFile?, name: String,
    route: NotebookRoute?, snapshot: NotebookCopy) {
    val panel = remember { host.panels.lastOrNull() }
    val draft: (String) -> Unit = { text ->
        if (panel != null && host.panels.lastOrNull() === panel && text.isNotBlank() && text.length <= 2000) {
            if (file == null) host.draft(text, host.client.profile, host.client.session)
            else host.submit(request = { host.client.verifyNotebook(file, snapshot) }, success = {
                if (host.panels.lastOrNull() === panel) host.draft(text, file.profile, file.session)
            })
        }
    }
    val info = snapshot.preview.info
    key(host.client.account, file?.id, file?.session, route, info) {
        when {
            snapshot.kind != NotebookIntegration.NOTE -> WorkbookViewer(name, snapshot.bytes, draft)
            route == null || file == null -> LocalNote(snapshot.preview.text.orEmpty(), name, draft)
            else -> LinkedNote(snapshot.preview.text.orEmpty(), route.name, onLink = { next ->
                if (host.panels.size >= 24) host.problem("Go back to a previous note before opening another link.")
                else if (host.panels.lastOrNull() === panel) host.submit(request = {
                    host.client.linkedFile(file, route, snapshot, next)
                }, success = { target ->
                    if (host.panels.lastOrNull() === panel) host.showFile(target, route = NotebookRoute(route.root, next))
                })
            }, onDraft = draft)
        }
    }
}
