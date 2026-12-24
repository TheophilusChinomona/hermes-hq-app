package com.hqbot.android.clawboard

import java.security.MessageDigest
import java.text.Normalizer
import org.json.JSONArray
import org.json.JSONObject

private val boardIdPattern = Regex("[a-z0-9][a-z0-9._-]{0,79}")
private val cardIdPattern = Regex("[A-Za-z0-9][A-Za-z0-9._:-]{0,255}")
private val agentPattern = Regex("[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}")
private val statusPattern = Regex("[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}")
private val sessionPattern = Regex("""agent:[a-zA-Z0-9_-]+:[a-zA-Z0-9._:+-]+""")
private val unsafeControls = Regex("""[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u200E\u200F\u2028-\u202E\u2066-\u2069\uFEFF\uFFFD]""")
private val credential = Regex(
    """(?i)(?:-----BEGIN|__OPENCLAW_|\[(?:redacted|private key|credentials|private header|withheld)]|""" +
        """\b(?:bearer|basic)\s+\S+|\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*:|""" +
        """\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|ASIA|AIza|glpat-|ssh-rsa|eyJ)[\w.+/-]{4,}|""" +
        """(?:^|[^a-z])(?:api[ _-]?key|(?:auth|access|refresh|id|session|device)[ _-]?token|token|secret|""" +
        """password|passwd|passcode|passphrase|pwd|otp|pin|pairing code|verification code|private[ _-]?key)""" +
        """["']?\s*(?:is\s+|[:=])|[?&#](?:key|sig|signature|auth|code|ticket|bt|jwt|x-amz-[\w-]+)=|""" +
        """://[^\s/@]+@|[a-z0-9_+=/-]{48,})""",
)

internal fun boardText(value: String, limit: Int, multiline: Boolean = false): Boolean {
    if (value.length > limit || !multiline && value.any { it == '\n' || it == '\r' || it == '\t' }) return false
    val checked = Normalizer.normalize(value, Normalizer.Form.NFKC)
    return !unsafeControls.containsMatchIn(checked) && !credential.containsMatchIn(checked)
}

private fun validId(value: String, pattern: Regex): Boolean = pattern.matches(value) &&
    value !in setOf("prototype", "constructor") && ".." !in value && boardText(value, 256)

internal fun validAgent(value: String): Boolean = validId(value, agentPattern)
internal fun validCardId(value: String): Boolean = validId(value, cardIdPattern)
internal fun validBoardId(value: String): Boolean = validId(value, boardIdPattern)

/** Match the gateway's structured conflict fields. Never display or classify by the error message. */
internal fun JSONObject.cardConflict(): Boolean = listOfNotNull(this, optJSONObject("error")).any { entry ->
    entry.opt("code") == "workboard_conflict" ||
        listOfNotNull(entry, entry.optJSONObject("data"), entry.optJSONObject("details")).any {
            it.opt("type") == "workboard_card_conflict"
        }
}

internal fun JSONObject.cleanReply(): Boolean =
    listOf("ok", "success", "applied").all { isNull(it) || opt(it) == true } &&
        listOf("error", "errorCode", "conflict", "pending", "approvalRequired", "requiresApproval").all {
            isNull(it) || opt(it) == false
        } && !cardConflict()

private fun JSONObject.visibleRecord(): Boolean =
    listOf("private", "isPrivate", "sensitive", "isSensitive", "hidden", "isHidden", "redacted", "isRedacted",
        "isSecret", "withheld", "isWithheld", "masked", "isMasked", "confidential", "protected", "doNotShare").all {
        isNull(it) || opt(it) == false
    } && listOf("visible", "canView").all { isNull(it) || opt(it) == true } &&
        (opt("visibility") as? String)?.lowercase() !in setOf("private", "hidden", "secret", "internal", "restricted")

private fun JSONObject.string(field: String): String? =
    if (isNull(field)) null else opt(field) as? String ?: throw BoardProblem.Incomplete

private fun JSONObject.obj(field: String): JSONObject? =
    if (isNull(field)) null else optJSONObject(field) ?: throw BoardProblem.Incomplete

private fun JSONObject.timestamp(field: String): Long? {
    if (isNull(field)) return null
    val n = opt(field) as? Number ?: throw BoardProblem.Incomplete
    val value = n.toLong()
    if (value !in 0L..9_007_199_254_740_991L || n.toDouble() != value.toDouble()) throw BoardProblem.Incomplete
    return value
}

private fun JSONObject.rows(field: String, max: Int): JSONArray {
    val rows = optJSONArray(field) ?: throw BoardProblem.Incomplete
    if (rows.length() > max) throw BoardProblem.Incomplete
    return rows
}

/** Compare relevant opaque metadata without retaining or rendering it. Object key order is immaterial. */
private fun revision(vararg values: Any?): String {
    val digest = MessageDigest.getInstance("SHA-256")
    fun add(text: String) {
        digest.update(text.toByteArray(Charsets.UTF_8))
        digest.update(0.toByte())
    }
    fun append(value: Any?, depth: Int) {
        if (depth > 12) throw BoardProblem.Incomplete
        when (value) {
            is JSONObject -> {
                add("{")
                value.keys().asSequence().sorted().forEach { key ->
                    add(JSONObject.quote(key))
                    append(value.opt(key), depth + 1)
                }
                add("}")
            }
            is JSONArray -> {
                add("[")
                for (index in 0 until value.length()) append(value.opt(index), depth + 1)
                add("]")
            }
            is String -> add(JSONObject.quote(value))
            else -> add(value.toString())
        }
    }
    values.forEach { append(it, 0) }
    return digest.digest().toString(Charsets.ISO_8859_1)
}

private fun readBoards(reply: JSONObject): List<BoardTarget> {
    val rows = reply.rows("boards", 1000)
    val seen = mutableSetOf<String>()
    return buildList {
        for (index in 0 until rows.length()) {
            val raw = rows.optJSONObject(index) ?: throw BoardProblem.Incomplete
            val id = raw.string("id") ?: throw BoardProblem.Incomplete
            if (!seen.add(id)) throw BoardProblem.Incomplete
            if (!validBoardId(id) || !raw.visibleRecord() || (raw.string("kind") ?: "cards") != "cards") continue
            // "archived" counts cards on the board. Only archivedAt marks the board itself.
            if ((raw.timestamp("archivedAt") ?: 0L) > 0L) continue
            val name = raw.string("name")?.ifBlank { id } ?: id
            if (!boardText(name, 512)) continue
            add(BoardTarget(id, name, revision(
                raw.opt("kind"), raw.opt("description"), raw.opt("appearance"), raw.opt("color"),
                raw.opt("archivedAt"), raw.opt("defaultWorkspace"), raw.opt("automationJobId"), raw.opt("updatedAt"),
            )))
        }
    }
}

private fun readStatuses(reply: JSONObject): List<String> {
    if (reply.isNull("statuses")) return boardStatuses
    val rows = reply.rows("statuses", 128)
    if (rows.length() == 0) return boardStatuses
    return List(rows.length()) { index ->
        val item = rows.opt(index)
        val status = if (item is JSONObject) item.string("id") else item as? String
        status?.takeIf { validId(it, statusPattern) } ?: throw BoardProblem.Incomplete
    }.distinct()
}

private fun JSONObject.labels(): List<String> {
    if (isNull("labels")) return emptyList()
    val array = rows("labels", 512)
    return List(array.length()) { index ->
        val label = array.opt(index) as? String ?: throw BoardProblem.Incomplete
        if (!boardText(label, 2048) || label.isBlank() || label != label.trim() || ',' in label)
            throw BoardProblem.Protected
        label
    }
}

private fun readCard(raw: JSONObject, id: String): BoardCard {
    val meta = raw.obj("metadata")
    val automation = meta?.obj("automation")
    val execution = raw.obj("execution")
    val board = automation?.string("boardId") ?: raw.string("boardId") ?: "default"
    val title = raw.string("title") ?: id
    val notes = raw.string("notes").orEmpty()
    val agent = raw.string("agentId").orEmpty()
    val status = raw.string("status") ?: "todo"
    val priority = raw.string("priority") ?: "normal"
    if (!raw.visibleRecord() || meta?.visibleRecord() == false || !validBoardId(board) ||
        !boardText(title, 2048) || !boardText(notes, 128_000, multiline = true) ||
        agent.isNotEmpty() && !validAgent(agent) || !validId(status, statusPattern) || priority !in boardPriorities)
        throw BoardProblem.Protected
    val archivedAt = meta?.timestamp("archivedAt")
    val proof = revision(
        raw.opt("createdAt"), raw.opt("runId"), raw.opt("sessionKey"), execution, meta?.opt("sessionKey"),
        meta?.opt("claim"), automation, archivedAt, raw.opt("boardId"), raw.opt("completedAt"),
    )
    return BoardCard(
        id, board, title, notes, raw.labels(), status, priority, agent, raw.timestamp("updatedAt"),
        (archivedAt ?: 0L) > 0L, proof,
        (raw.string("sessionKey") ?: execution?.string("sessionKey") ?: meta?.string("sessionKey"))
            ?.takeIf { it.length <= 512 && sessionPattern.matches(it) && boardText(it, 512) },
        (meta?.string("templateId") ?: raw.string("templateId"))?.takeIf { validId(it, statusPattern) },
    )
}

internal fun readBoard(
    reply: JSONObject,
    cardId: String?,
    previousIds: Set<String>? = null,
): BoardSnapshot {
    if (!reply.cleanReply() || !reply.visibleRecord()) throw BoardProblem.Incomplete
    val boards = readBoards(reply)
    val statuses = readStatuses(reply)
    val cards = reply.rows("cards", 10_000)
    val ids = mutableSetOf<String>()
    val counts = mutableMapOf<String, Int>()
    val additions = mutableListOf<BoardCard>()
    var selected: BoardCard? = null
    for (index in 0 until cards.length()) {
        val raw = cards.optJSONObject(index) ?: throw BoardProblem.Incomplete
        val id = raw.string("id") ?: throw BoardProblem.Incomplete
        if (!validCardId(id) || !ids.add(id)) throw BoardProblem.Incomplete
        if (id == cardId) selected = readCard(raw, id)
        if (previousIds != null && id !in previousIds) additions.add(readCard(raw, id))
        if (!raw.visibleRecord() || raw.optJSONObject("metadata")?.visibleRecord() == false) continue
        val labels = raw.optJSONArray("labels") ?: continue
        for (i in 0 until minOf(labels.length(), 512)) {
            val label = labels.opt(i) as? String ?: continue
            if (label.isNotBlank() && label.trim() == label && ',' !in label && boardText(label, 64))
                counts[label] = (counts[label] ?: 0) + 1
        }
    }
    if (cardId != null && selected == null) throw BoardProblem.Target
    val suggestions = counts.keys.sortedWith(compareByDescending<String> { counts[it] }.thenBy { it })
    return BoardSnapshot(boards, statuses, selected, ids, suggestions, additions)
}

private val backgroundKinds = setOf("cron", "scheduled", "automation", "oneshot", "job", "kanban", "tool", "subagent", "internal")
private val backgroundKey = Regex("""(?i)(?:^|:)(?:cron|subagent|job|automation|kanban|tool|oneshot|scheduled)(?:[:_]|$)""")

internal fun readChats(reply: JSONObject, profile: String): List<BoardChat> {
    if (!reply.cleanReply() || !reply.visibleRecord() || !validAgent(profile)) throw BoardProblem.Incomplete
    val rows = reply.rows("sessions", 100)
    val candidates = mutableListOf<BoardChat>()
    val keys = mutableSetOf<String>()
    val duplicates = mutableSetOf<String>()
    for (index in 0 until rows.length()) {
        val row = rows.optJSONObject(index) ?: continue
        val key = row.string("key") ?: row.string("sessionKey") ?: continue
        if (!keys.add(key)) duplicates.add(key)
        if (!key.startsWith("agent:$profile:") || key.length > 512 || !sessionPattern.matches(key) ||
            !boardText(key, 512) || !row.visibleRecord() || backgroundKey.containsMatchIn(key) ||
            row.string("sessionKey")?.let { it != key } == true ||
            row.string("agentId")?.let { it != profile } == true ||
            row.string("sessionId")?.startsWith("cron_", ignoreCase = true) == true ||
            listOf("hasAutomation", "archived", "isInternal").any { !row.isNull(it) && row.opt(it) != false } ||
            (row.timestamp("archivedAt") ?: 0L) > 0L ||
            listOf("source", "kind", "createdVia", "channel", "lastChannel").any {
                row.string(it)?.trim()?.lowercase() in backgroundKinds
            }) continue
        val title = listOf("customName", "label", "displayName", "derivedTitle", "title")
            .firstNotNullOfOrNull { row.string(it)?.takeIf(String::isNotBlank) } ?: continue
        if (!boardText(title, 512) || title.contains("agent:", ignoreCase = true)) continue
        candidates.add(BoardChat(key, title.trim(), revision(row.opt("sessionId"), row.opt("lifecycleRevision"))))
    }
    // An unnamed or indistinguishable conversation cannot be reviewed without exposing a session key.
    val names = candidates.groupingBy { it.title.lowercase() }.eachCount()
    return candidates.filter { it.key !in duplicates && names[it.title.lowercase()] == 1 }
}
