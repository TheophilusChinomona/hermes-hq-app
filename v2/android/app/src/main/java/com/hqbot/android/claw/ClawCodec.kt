package com.hqbot.android.claw

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

data class ClawBot(
    val id: String,
    val name: String,
    val description: String,
    val primary: Boolean,
    val mainKey: String,
    val model: String,
    val provider: String,
    val preview: String,
    val lastActiveMs: Long,
) {
    fun owns(key: String): Boolean =
        (key == "global" && primary) || (key.startsWith("agent:$id:") && key.length in (id.length + 8)..512 &&
            key.trim() == key && key.none { it.isISOControl() })
}

enum class ClawFilter { STORED, LIVE, PINNED, UNREAD, ARCHIVED }

data class ClawSession(
    val agentId: String,
    val key: String,
    val sessionId: String?,
    val lifecycleRevision: String?,
    val title: String,
    val preview: String,
    val lastActiveMs: Long,
    val model: String,
    val provider: String,
    val thinkingLevel: String?,
    val source: String,
    val running: Boolean,
    val archived: Boolean,
    val pinned: Boolean,
    val unread: Boolean,
    val markedUnreadAt: Long?,
    val readOnly: Boolean,
    val messageCount: Int,
    val readOnlyFlag: Boolean? = null,
    val sendPolicy: String? = null,
) {
    val ordinary: Boolean get() = source !in backgroundSources
}

internal fun deriveReadOnly(readOnlyFlag: Boolean?, sendPolicy: String?): Boolean =
    readOnlyFlag == true || sendPolicy == "deny"

data class ClawSessions(val sessions: List<ClawSession>, val nextOffset: Int?)
data class ClawFile(val name: String, val mime: String, val bytes: Long)
data class ClawTool(val id: String, val name: String, val phase: String, val text: String, val failed: Boolean)
data class ClawUsage(val input: Long?, val output: Long?, val total: Long?, val reasoning: Long?, val costUsd: Double?)
data class ClawMessage(
    val id: String,
    val role: String,
    val text: String,
    val timestampMs: Long,
    val files: List<ClawFile> = emptyList(),
    val tool: ClawTool? = null,
    val usage: ClawUsage? = null,
    val inputId: String = "",
)

data class ClawRun(val runId: String, val text: String)
data class ClawHistory(
    val session: ClawSession,
    val messages: List<ClawMessage>,
    val nextOffset: Int?,
    val windowReset: Boolean,
    val inFlight: ClawRun?,
    val usage: ClawUsage?,
    val contextWindow: Long?,
)

data class ClawModel(
    val id: String,
    val provider: String,
    val name: String,
    val available: Boolean,
    val efforts: List<String>,
    val contextWindow: Long?,
) {
    val reference: String get() = if (provider == "openclaw") id else "$provider/$id"
}

internal val terminalStates = setOf("final", "aborted", "error")
internal val backgroundSources = setOf("cron", "scheduled", "automation", "oneshot", "job", "kanban", "tool", "subagent")

internal fun JSONObject.key(): String = str("key").ifEmpty { str("sessionKey") }
internal fun JSONObject.belongs(agent: String, key: String, sessionId: String? = null): Boolean =
    (!has("agentId") || str("agentId") == agent) &&
        (!has("key") || str("key") == key) &&
        (!has("sessionKey") || str("sessionKey") == key) &&
        (!has("sessionId") || (validRunId(str("sessionId")) && (sessionId == null || str("sessionId") == sessionId)))

internal fun checkOffset(offset: Int) {
    if (offset !in 0..999_999_999) invalidRequest()
}

internal fun validRunId(id: String): Boolean =
    id.isNotBlank() && id.length <= 256 && id == id.trim() && id.none { it.isISOControl() }

/** Stateless mapping helpers. The owning ClawChat additionally validates live, account-bound handles. */
object ClawCodec {
    private val agentId = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
    private val reserved = setOf(
        "constructor", "toString", "valueOf", "isPrototypeOf", "toLocaleString", "hasOwnProperty", "propertyIsEnumerable",
        "prototype",
    )
    private val providerId = Regex("[a-zA-Z0-9_.:-]{1,128}")
    private val privateModel = Regex("""(?i)[?#=\\\s]|://|^/|\b(?:sk-|api[_-]?key|bearer\s|ghp_|AIza)""")
    private val efforts = setOf("none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra")
    private val mediaTypes = setOf("image", "image_url", "input_image", "file", "document", "attachment", "audio", "video")
    private val cron = Regex("(^|:)cron(:|_)", RegexOption.IGNORE_CASE)

    private fun instant(raw: Any?): Long = when (raw) {
        is Number -> raw.toLong().let { if (it in 1..99_999_999_999L) it * 1000L else it.coerceAtLeast(0L) }
        is String -> try { Instant.parse(raw).toEpochMilli() } catch (_: Exception) { 0L }
        else -> 0L
    }

    private fun activity(row: JSONObject?): Long =
        instant(row?.opt("lastInteractionAt") ?: row?.opt("updatedAt") ?: row?.opt("createdAt"))

    private fun modelPair(raw: Any?, hint: String = ""): Pair<String, String> {
        var id = ((raw as? JSONObject)?.str("primary") ?: raw as? String).orEmpty().trim()
        val provider = hint.trim().ifEmpty { id.substringBefore('/', "") }
        if (provider.isNotEmpty()) id = id.removePrefix("$provider/")
        if (id.length !in 1..256 || id == "*" || id.equals("reset", true) || privateModel.containsMatchIn(id) ||
            id.any { it.isISOControl() } || privateModel.containsMatchIn(provider) ||
            (provider.isNotEmpty() && !providerId.matches(provider))) return "" to ""
        return id to provider
    }

    private fun effort(raw: String): String? =
        raw.lowercase().let { if (it == "off") "none" else it }.takeIf { it in efforts }

    fun models(data: JSONObject): List<ClawModel> {
        val rows = data.optJSONArray("models") ?: data.optJSONArray("items") ?: badReply()
        return rows.objects().mapNotNull { row ->
            val (id, provider) = modelPair(row.opt("id"), row.str("provider"))
            if (id.isEmpty()) return@mapNotNull null
            val levels = row.optJSONArray("thinkingLevels") ?: row.optJSONArray("thinkingOptions")
            val choices = if (levels == null || row.flag("reasoning") == false) emptyList() else
                (0 until levels.length()).mapNotNull { i ->
                    val value = levels.opt(i)
                    effort((value as? String) ?: (value as? JSONObject).str("id"))
                }.distinct()
            ClawModel(id, provider.ifEmpty { "openclaw" }, row.label("name").ifEmpty { id }.take(200),
                row.flag("available") != false && row.flag("manualSelectionAllowed") != false,
                choices, row.number("contextWindow"))
        }.distinctBy { it.reference }
    }

    internal fun summaryIndex(summaries: JSONObject?, mainOwners: Map<String, String>): Map<String, JSONObject> {
        val rows = summaries?.optJSONArray("sessions").objects()
        if (rows.isEmpty() || mainOwners.isEmpty()) return emptyMap()
        val excluded = hashSetOf<String>()
        for (row in rows) {
            val key = row.key()
            if (key.isEmpty()) continue
            val expectedAgent = mainOwners[key] ?: continue
            if (!row.belongs(expectedAgent, key)) excluded.add(key)
        }
        val index = linkedMapOf<String, JSONObject>()
        for (row in rows) {
            val key = row.key()
            val expectedAgent = mainOwners[key] ?: continue
            if (key in excluded || key in index || !row.belongs(expectedAgent, key)) continue
            index[key] = row
        }
        return index
    }

    fun bots(data: JSONObject, summaries: JSONObject? = null): List<ClawBot> {
        val agents = data.optJSONArray("agents") ?: badReply()
        val primary = data.label("defaultId").ifEmpty { "main" }
        val suffix = data.label("mainKey").ifEmpty { "main" }.replaceFirst(Regex("^agent:[^:]+:"), "")
        val valid = agents.objects().mapNotNull { agent ->
            val id = agent.str("id")
            if (!agentId.matches(id) || id in reserved || (agent.str("kind") == "system" && id != primary)) return@mapNotNull null
            val key = "agent:$id:$suffix"
            Triple(agent, id, key)
        }
        val byKey = summaryIndex(summaries, valid.associate { it.third to it.second })
        val bots = valid.mapNotNull { (agent, id, key) ->
            val identity = agent.optJSONObject("identity")
            val summary = byKey[key]?.takeIf { it.belongs(id, key) }
            val (model, provider) = modelPair(agent.opt("model"), agent.label("modelProvider", "provider"))
            ClawBot(id, identity.label("name").ifEmpty { agent.label("name") }.ifEmpty { id }.take(160),
                identity.label("theme").ifEmpty { agent.label("description") }.take(500), id == primary,
                key, model, provider, ClawText.preview(summary), activity(summary)).takeIf { it.owns(key) }
        }.distinctBy { it.id }.sortedByDescending { it.primary }
        if (bots.isEmpty()) throw ClawException("NO_AGENTS", "No Bots are available on this OpenClaw gateway.")
        return bots
    }

    private fun source(row: JSONObject, key: String): String {
        val tags = listOf("kind", "source", "createdVia", "classification").map { row.str(it).lowercase() }
        if (cron.containsMatchIn(key) || "cron" in tags || row.flag("hasAutomation") == true ||
            row.str("sessionId").startsWith("cron_", true)) return "cron"
        if (key.contains(":subagent:", true)) return "subagent"
        tags.firstOrNull { it in backgroundSources }?.let { return it }
        val channel = row.label("channel", "lastChannel").ifEmpty { row.optJSONObject("origin").str("provider") }.lowercase()
        return if (channel in listOf("", "webchat", "ui", "gateway")) "OpenClaw" else channel
    }

    private fun title(row: JSONObject, main: Boolean, fallback: String = "New chat"): String {
        if (main) return "Bot Chat"
        val title = row.label("customName", "label", "derivedTitle", "displayName", "subject", "title").ifEmpty { fallback }
        return if (title == "Bot Chat") "Other chat" else title.take(256)
    }

    internal fun session(bot: ClawBot, key: String, row: JSONObject): ClawSession {
        if (!bot.owns(key) || !row.belongs(bot.id, key)) changed()
        val (model, provider) = modelPair(row.opt("model"), row.label("modelProvider", "provider"))
        val marked = row.number("markedUnreadAt")
        val readOnlyFlag = row.flag("readOnly")
        val sendPolicy = row.str("sendPolicy").lowercase().takeIf { it == "deny" || it == "allow" }
        return ClawSession(
            bot.id, key, row.label("sessionId").ifEmpty { null }, row.label("lifecycleRevision").ifEmpty { null },
            title(row, key == bot.mainKey), ClawText.preview(row), activity(row), model, provider,
            effort(row.str("thinkingLevel")), source(row, key),
            row.flag("hasActiveRun") == true || row.flag("running") == true || row.str("status") == "running",
            row.flag("archived") == true || row.flag("isArchived") == true || row.str("status") == "archived",
            row.flag("pinned") == true || row.flag("isPinned") == true || instant(row.opt("pinnedAt")) > 0,
            row.flag("unread") == true || (row.number("unreadCount") ?: 0) > 0 || (marked ?: 0) > 0, marked,
            deriveReadOnly(readOnlyFlag, sendPolicy),
            row.number("messageCount")?.coerceAtMost(Int.MAX_VALUE.toLong())?.toInt() ?: 0,
            readOnlyFlag = readOnlyFlag,
            sendPolicy = sendPolicy,
        )
    }

    private fun next(data: JSONObject, offset: Int, count: Int, total: Long? = null): Int? {
        val next = data.number("nextOffset")?.takeIf { it > 0 } ?: (offset.toLong() + count)
        val more = data.flag("hasMore") ?: (total != null && next < total)
        return if (more && next > offset && next <= 999_999_999) next.toInt() else null
    }

    fun sessions(
        bot: ClawBot,
        data: JSONObject,
        offset: Int = 0,
        query: String = "",
        filter: ClawFilter = ClawFilter.STORED,
        matches: JSONObject? = null,
    ): ClawSessions {
        checkOffset(offset)
        val rows = data.optJSONArray("sessions") ?: badReply()
        val rowObjects = rows.objects()
        val searchMode = query.isNotBlank() && offset == 0 && filter == ClawFilter.STORED
        val matchRows = if (searchMode) matches?.optJSONArray("results").objects().take(25) else emptyList()
        val excluded = hashSetOf<String>()
        for (row in rowObjects + matches?.optJSONArray("sessions").objects()) {
            if (row.has("agentId") && row.str("agentId") != bot.id) {
                val key = row.key()
                if (key.isNotEmpty()) excluded.add(key)
            }
        }
        for (row in matchRows) {
            if (row.has("agentId") && row.str("agentId") != bot.id) {
                val key = row.str("sessionKey").ifEmpty { row.str("sessionId") }
                if (key.isNotEmpty()) excluded.add(key)
            }
        }
        val results = linkedMapOf<String, ClawSession>()
        for (row in rowObjects) {
            val key = row.key()
            if (!bot.owns(key) || key in excluded || !row.belongs(bot.id, key) || key in results) continue
            if (filter != ClawFilter.ARCHIVED && query.isBlank() && key != bot.mainKey &&
                instant(row.opt("snoozedUntil") ?: row.opt("wakeAt")) > System.currentTimeMillis()) continue
            val session = session(bot, key, row)
            if (filter == ClawFilter.LIVE && !session.running || filter == ClawFilter.PINNED && !session.pinned ||
                filter == ClawFilter.UNREAD && !session.unread) continue
            results[key] = session
        }
        if (searchMode) {
            val seen = hashSetOf<String>()
            for (row in matchRows) {
                val key = row.str("sessionKey").ifEmpty { row.str("sessionId") }
                if (!bot.owns(key) || key in excluded || !row.belongs(bot.id, key) || ClawText.hidden(row)) continue
                val excerpt = ClawText.preview(JSONObject().put("preview", row.str("snippet")))
                if (excerpt.isEmpty() || !seen.add(key)) continue
                val prior = results[key] ?: session(bot, key, JSONObject().put("key", key)
                    .put("label", excerpt).put("source", row.opt("source")).put("updatedAt", row.opt("timestamp")))
                results[key] = prior.copy(preview = excerpt)
            }
        }
        return ClawSessions(results.values.toList(), if (filter == ClawFilter.LIVE) null else next(data, offset, rows.length()))
    }

    internal fun usage(row: JSONObject?): ClawUsage? {
        if (row == null) return null
        val cost = (row.optJSONObject("cost")?.opt("total") ?: row.opt("costUsd")) as? Number
        val usage = ClawUsage(row.number("input") ?: row.number("inputTokens"), row.number("output") ?: row.number("outputTokens"),
            row.number("totalTokens") ?: row.number("total"), row.number("reasoningTokens"),
            cost?.toDouble()?.takeIf { it.isFinite() && it >= 0 })
        return usage.takeIf { it.input != null || it.output != null || it.total != null || it.reasoning != null || it.costUsd != null }
    }

    fun history(
        bot: ClawBot,
        key: String,
        data: JSONObject,
        offset: Int = 0,
        listed: ClawSession? = null,
    ): ClawHistory {
        checkOffset(offset)
        val messages = data.optJSONArray("messages") ?: badReply()
        val info = data.optJSONObject("sessionInfo") ?: JSONObject()
        val id = data.label("sessionId").ifEmpty { info.label("sessionId") }.ifEmpty { null }
        if (!bot.owns(key) || !data.belongs(bot.id, key, id) || !info.belongs(bot.id, key, id)) changed()
        if (listed != null && (listed.agentId != bot.id || listed.key != key)) changed()
        val matching = listed?.takeIf { id == null || it.sessionId == null || id == it.sessionId }
        if (offset > 0 && listed != null && matching == null) changed()
        val prior = matching ?: session(bot, key, JSONObject())
        val defaults = data.optJSONObject("defaults")
        val current = session(bot, key, info)
        val infoModel = modelPair(info.opt("model"), info.label("modelProvider", "provider"))
        val (model, provider) = when {
            !info.isNull("model") && infoModel.first.isNotEmpty() -> infoModel
            prior.model.isNotEmpty() -> prior.model to prior.provider
            defaults != null && !defaults.isNull("model") -> modelPair(defaults.opt("model"), defaults.label("modelProvider", "provider"))
            else -> bot.model to bot.provider
        }
        val pending = data.optJSONObject("inFlightRun")
        if (pending != null && !pending.belongs(bot.id, key, id ?: prior.sessionId)) changed()
        val ids = info.optJSONArray("activeRunIds")
        val runId = pending.str("runId").ifEmpty { if (ids?.length() == 1) ids.opt(0) as? String ?: "" else "" }
        val run = if (validRunId(runId)) ClawRun(runId, ClawText.reply(ClawText.text(pending), true)) else null
        val mergedReadOnlyFlag = current.readOnlyFlag ?: prior.readOnlyFlag
        val mergedSendPolicy = current.sendPolicy ?: prior.sendPolicy
        val session = prior.copy(
            sessionId = id ?: prior.sessionId, lifecycleRevision = current.lifecycleRevision ?: prior.lifecycleRevision,
            model = model, provider = provider, title = title(info, key == bot.mainKey, prior.title),
            thinkingLevel = current.thinkingLevel ?: effort(data.str("thinkingLevel")) ?: prior.thinkingLevel,
            source = if (current.ordinary && !prior.ordinary || current.source == "OpenClaw") prior.source else current.source,
            archived = info.flag("archived") ?: (current.archived || prior.archived),
            readOnly = deriveReadOnly(mergedReadOnlyFlag, mergedSendPolicy),
            readOnlyFlag = mergedReadOnlyFlag,
            sendPolicy = mergedSendPolicy,
            running = run != null || (info.flag("hasActiveRun") ?: (current.running || prior.running)),
            pinned = info.flag("pinned") ?: prior.pinned, unread = info.flag("unread") ?: prior.unread,
            markedUnreadAt = current.markedUnreadAt ?: prior.markedUnreadAt,
        )
        val total = data.number("totalMessages")
        return ClawHistory(session, transcript(messages, offset, total), next(data, offset, messages.length(), total),
            data.flag("windowReset") == true, run, usage(info.optJSONObject("usage") ?: info),
            info.number("contextWindow") ?: defaults.number("contextWindow"))
    }

    internal fun tool(row: JSONObject, phase: String, previous: ClawTool? = null): ClawTool {
        val id = row.label("toolCallId", "tool_call_id", "tool_use_id", "id")
        val name = row.label("name", "toolName", "tool_name").ifEmpty { previous?.name ?: "tool" }.take(100)
        val value = if (ClawText.projected(row)) ClawText.display(row) else
            row.opt("result") ?: row.opt("output") ?: ClawText.display(row)
        val result = value as? JSONObject
        fun hasError(obj: JSONObject?, key: String): Boolean = when (val value = obj?.opt(key)) {
            is Boolean -> value
            is String -> value.isNotBlank()
            is JSONObject -> value.length() > 0
            else -> false
        }
        val failed = row.flag("isError") == true || row.flag("is_error") == true ||
            hasError(row, "error") || hasError(row, "errorMessage") ||
            row.str("status") == "error" || result.str("status") == "error" ||
            result.flag("isError") == true || result.flag("success") == false || hasError(result, "error")
        val text = when {
            failed -> "Tool failed."
            phase == "start" -> ""
            phase == "progress" && !ClawText.projected(row) -> row.label("summary", "message")
            else -> ClawText.text(value)
        }
        return ClawTool(id, name, phase, text.take(4000), failed)
    }

    private fun transcript(rows: JSONArray, offset: Int, total: Long?): List<ClawMessage> {
        val messages = mutableListOf<ClawMessage>()
        val calls = mutableMapOf<String, Int>()
        for (i in 0 until rows.length()) {
            val row = rows.optJSONObject(i) ?: continue
            if (ClawText.hidden(row)) continue
            val meta = row.optJSONObject("__openclaw")
            val serial = meta.number("seq") ?: ((total ?: 2_000_000_000L) - offset - rows.length() + i + 1)
            val id = "entry:claw:" + meta.label("id").ifEmpty { row.label("id") }.ifEmpty { serial.toString() }
            val time = instant(row.opt("timestamp") ?: row.opt("ts") ?: row.opt("createdAt"))
            fun addTool(block: JSONObject, part: Int, result: Boolean) {
                val callId = block.label("toolCallId", "tool_call_id", "tool_use_id", "id")
                val index = if (result) calls.remove(callId) else null
                val old = index?.let { messages[it] }
                val item = tool(block, if (result) "complete" else "start", old?.tool)
                if (old != null) messages[index] = old.copy(text = item.name, tool = item)
                else {
                    if (!result && callId.isNotEmpty()) calls[callId] = messages.size
                    messages.add(ClawMessage("$id:tool:$part", "tool", item.name, time, tool = item))
                }
            }
            val role = row.str("role").lowercase()
            if (role == "tool" || role == "toolresult" || role == "tool_result") {
                addTool(row, 0, true)
                continue
            }
            val user = role == "user" || role == "human"
            if (!user && role != "assistant") continue
            val files = mutableListOf<ClawFile>()
            fun addFile(block: JSONObject, kind: String, metadata: Boolean = false) {
                if (ClawText.hidden(block) || ClawText.projected(block)) return
                val mime = block.label("mimeType", "contentType").ifEmpty { block.optJSONObject("source").str("media_type") }
                    .takeIf { it.matches(Regex("[A-Za-z0-9.+_-]{1,80}/[A-Za-z0-9.+_-]{1,80}")) }
                    ?: if ("image" in kind) "image/png" else "application/octet-stream"
                val name = ClawText.filename(block.label("fileName", "name")).ifEmpty {
                    if (mime.startsWith("image/")) "Photo" else "Attachment"
                }
                if (!metadata || files.none { it.name == name && it.mime == mime })
                    files.add(ClawFile(name, mime, block.number("sizeBytes") ?: 0L))
            }
            val content = ClawText.display(row) as? JSONArray
            content.objects().forEachIndexed { j, part ->
                if (ClawText.hidden(part)) return@forEachIndexed
                val type = part.str("type").lowercase()
                when {
                    !user && type in listOf("toolresult", "tool_result") -> addTool(part, j, true)
                    ClawText.projected(part) -> Unit
                    !user && type in listOf("toolcall", "tool_use", "tool_call") -> addTool(part, j, false)
                    type in mediaTypes -> addFile(part.optJSONObject("attachment") ?: part, type)
                }
            }
            if (!ClawText.projected(row)) for (file in meta?.optJSONArray("media").objects()) {
                if (file.label("kind", "fileName", "name").isNotEmpty()) addFile(file, file.str("kind"), true)
            }
            val text = if (user) ClawText.user(ClawText.text(row)) else ClawText.reply(ClawText.text(row))
            val inputId = if (user) row.str("idempotencyKey").ifEmpty { meta.str("idempotencyKey") }.removeSuffix(":user") else ""
            if (text.isNotBlank() || files.isNotEmpty())
                messages.add(ClawMessage(id, if (user) "user" else "assistant", text, time, files,
                    usage = usage(row.optJSONObject("usage")), inputId = inputId))
            if (!user && row.str("stopReason") == "error" && text.isBlank())
                messages.add(ClawMessage("$id:error", "error", "OpenClaw couldn’t finish this reply.", time))
        }
        return messages
    }

    /** Admission evidence is specific to the client-generated ID. Identical text is never evidence. */
    fun admitted(history: JSONObject, id: String): Boolean {
        if (!validRunId(id)) return false
        for (receipt in history.optJSONArray("inputReceipts").objects()) {
            if (receipt.str("runId") != id) continue
            if (receipt.str("state") == "consumed" || receipt.str("state") == "pending" &&
                receipt.flag("queued") == true && receipt.flag("cancelled") != true) return true
        }
        return history.optJSONArray("messages").objects().any { message ->
            val meta = message.optJSONObject("__openclaw")
            val key = message.str("idempotencyKey").ifEmpty { meta.str("idempotencyKey") }
            message.str("role") == "user" && (key.removeSuffix(":user") == id || meta.str("runId") == id)
        }
    }

    private val sensitiveKeyPattern = Regex(
        """(?i)(?:token$|^tokens$|passwd|password|secret|passphrase|credentials?|cookie|apikey|privatekey|setupcode|viewticket|tokenquery|authorization|bearer|authheader|^keymaterial$|clientkey|^args$|^headers$|^env$|^(?:error|errormessage|errordetails|rawerror|stack|stacktrace|accesstoken|refreshtoken|reviewtoken|bootstraptoken|devicetoken|devicetokens)$)"""
    )
    private val rawTokenOrPat = Regex("""(?i)(?:^|[-_])(?:token|pat)(?:$|[-_])""")
    private fun isPrivateKey(key: String): Boolean =
        sensitiveKeyPattern.containsMatchIn(key.replace(Regex("[-_]"), "")) ||
            rawTokenOrPat.containsMatchIn(key)
    private val routing = setOf("sessionKey", "sessionId", "agentId", "runId", "seq", "state", "stream", "phase", "type")

    private val diagnostics = setOf("message", "details", "body", "reason", "raw", "debug")

    private fun strip(value: Any?, event: Boolean) {
        when (value) {
            is JSONObject -> {
                val failed = value.flag("ok") == false || value.str("status") == "error" ||
                    value.str("phase") == "error" || value.str("state") == "error"
                val hidden = event && ClawText.hidden(value)
                val projected = event && ClawText.projected(value)
                val projection = if (value.has("openclawDisplayContent")) "openclawDisplayContent" else "display_content"
                for (key in value.keys().asSequence().toList()) {
                    if (isPrivateKey(key) || (failed && key in diagnostics) || (hidden && key !in routing) ||
                        (projected && key !in routing && key != projection)) {
                        value.remove(key)
                    } else strip(value.opt(key), event)
                }
                if (hidden) value.put("modelOnly", true)
            }
            is JSONArray -> for (i in 0 until value.length()) strip(value.opt(i), event)
        }
    }

    /** Strip diagnostic bodies even when an RPC reports an application error inside an ok frame. */
    internal fun rpcPayload(result: JSONObject): JSONObject = result.apply { strip(this, event = false) }

    /** Called only after processing a frame. Never give callbacks a raw failure or a hidden fallback body. */
    internal fun eventPayload(name: String, payload: JSONObject): JSONObject {
        if (name == "error" || name.endsWith(".error")) return JSONObject()
        if (name == "chat" && payload.str("state") == "error") {
            val safe = JSONObject()
            for (key in routing) {
                val value = payload.opt(key)
                if (value is String || value is Number) safe.put(key, value)
            }
            val kind = payload.str("errorKind")
            if (kind == "rate_limit" || kind == "context_length") safe.put("errorKind", kind)
            return safe
        }
        if (name == "chat" && !payload.isNull("message")) {
            // A message snapshot takes precedence over the raw delta, even if the snapshot is empty.
            payload.remove("deltaText")
        }
        strip(payload, event = true)
        return payload
    }
}
