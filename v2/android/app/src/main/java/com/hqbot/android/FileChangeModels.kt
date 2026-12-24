package com.hqbot.android

import org.json.JSONObject

internal const val FILE_CHANGES = "fileChanges"
internal const val FILE_CHANGE_KEY = "hq.chat.fileChanges"
internal const val LEGACY_FILE_CHANGE_KEY = "hq.chat.showFileChanges"
internal val fileChangeStyles = linkedMapOf("off" to "Off", "folded" to "Folded", "open" to "Open")

internal fun JSONObject.fileChangeStyle() = text(FILE_CHANGES).takeIf { it in fileChangeStyles } ?: "folded"

internal data class FileEdit(val name: String, val body: String, val added: Int, val removed: Int, val edits: Int)
internal data class ChangedSet(val files: List<FileEdit>, val limited: Boolean) {
    val totals get() = "+" + files.sumOf { it.added } + "  −" + files.sumOf { it.removed }
    val title get() = when {
        limited -> "File changes · partial"
        files.size == 1 -> "1 file changed"
        else -> files.size.toString() + " files changed"
    }
}

private val changeTools = setOf("write_file", "edit_file", "apply_patch", "patch", "edit", "write")
internal fun isFileEdit(name: String) = name.lowercase() in changeTools
private val startPatch = Regex("""^\*\*\* (?:Update|Add|Delete) File: (.+)$""")
private val startHunk = Regex("""^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@""")
private val nonPrinting = Regex("""[\p{Cc}\p{Cf}]""")

/** Only public, completed tool results can contribute. Never treat the assistant's Markdown as a change. */
internal fun replyChanges(rows: List<Bubble>, running: Boolean): Map<String, List<String>> {
    val byReply = linkedMapOf<String, List<String>>()
    val patches = mutableListOf<String>()
    var anchor: String? = null
    fun finish() {
        val key = anchor
        if (!key.isNullOrBlank() && patches.isNotEmpty()) byReply[key] = patches.toList()
        patches.clear()
        anchor = null
    }
    for (row in rows) {
        when (row.role) {
            "user" -> finish()
            "assistant" -> if (!row.partial && !row.failed && !row.commentary && !row.decisionOnly &&
                !row.protectedTurn && row.text.isNotBlank()) anchor = row.key
            "tool" -> if (isFileEdit(row.label) && !row.partial && !row.failed &&
                !row.protectedTurn && !row.missingResult && !row.inlineDiff.isNullOrBlank()) {
                patches += row.inlineDiff
                anchor = null
            }
        }
    }
    if (!running) finish()
    return byReply
}

private fun pathLabel(raw: String): String = raw.substringBefore('\t').trim().removeSurrounding("\"")
    .replace(nonPrinting, "").take(1024).takeUnless { it == "/dev/null" }.orEmpty()

private class EditBody {
    val lines = StringBuilder()
    var edits = 0
    var added = 0
    var removed = 0
}

/** File names are labels only. A diff is never interpreted as a file-system grant. */
internal fun collectChanges(patches: List<String>): ChangedSet {
    val files = linkedMapOf<String, EditBody>()
    var totalBytes = 0
    var lineCount = 0
    var limited = false
    for (raw in patches) {
        if (totalBytes + raw.length > 512_000 || files.size >= 128) { limited = true; break }
        totalBytes += raw.length
        val lines = raw.lineSequence().take(30_001).toList()
        val block = StringBuilder()
        var path = ""
        var plus = 0
        var minus = 0
        var old = 0
        var fresh = 0
        var inPatch = false
        var seenHeaders = false
        var changed = false
        fun flush() {
            if (changed && block.isNotEmpty()) {
                val file = files.getOrPut(path.ifBlank { "Changes" }) { EditBody() }
                if (file.edits > 0) file.lines.append('\n')
                file.lines.append(block.trimEnd())
                file.edits++
                file.added += plus
                file.removed += minus
            }
            changed = false
            block.clear()
            path = ""
            plus = 0
            minus = 0
            old = 0
            fresh = 0
            inPatch = false
            seenHeaders = false
        }
        var at = 0
        while (at < lines.size) {
            if (++lineCount > 30_000 || files.size >= 128) { limited = true; break }
            val line = lines[at++]
            if (line == "*** Begin Patch" || line == "*** End Patch") continue
            val patch = startPatch.matchEntire(line)
            val hunk = startHunk.find(line)
            when {
                line.startsWith("diff --git ") -> {
                    flush()
                    path = pathLabel(line.substringAfterLast(" b/", ""))
                }
                patch != null -> {
                    flush()
                    path = pathLabel(patch.groupValues[1])
                    inPatch = true
                    changed = true
                }
                !inPatch && old == 0 && fresh == 0 && line.startsWith("--- ") &&
                    lines.getOrNull(at)?.startsWith("+++ ") == true -> {
                    if (seenHeaders || changed) flush()
                    val next = lines[at++]
                    val previous = pathLabel(line.drop(4)).removePrefix("a/")
                    path = pathLabel(next.drop(4)).removePrefix("b/").ifBlank { previous }
                    block.appendLine(line)
                    block.appendLine(next)
                    seenHeaders = true
                    continue
                }
                hunk != null -> {
                    old = hunk.groupValues[1].toIntOrNull() ?: 1
                    fresh = hunk.groupValues[2].toIntOrNull() ?: 1
                }
                line.startsWith('+') -> { plus++; changed = true; if (fresh > 0) fresh-- }
                line.startsWith('-') -> { minus++; changed = true; if (old > 0) old-- }
                line.startsWith(' ') -> { if (old > 0) old--; if (fresh > 0) fresh-- }
                line.startsWith("Binary files ") || line.startsWith("rename to ") -> changed = true
            }
            block.appendLine(line)
        }
        if (files.size < 128) flush()
        if (limited) break
    }
    return ChangedSet(files.map { (name, body) ->
        FileEdit(name, body.lines.toString(), body.added, body.removed, body.edits)
    }, limited)
}
