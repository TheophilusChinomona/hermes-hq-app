package com.hqbot.android.communications

import org.json.JSONArray
import org.json.JSONObject

/**
 * One chronological projection per chat and replay generation. The parent authenticates
 * envelopes and supplies a common replyId for sibling calls. Rebuild from history on replay.
 * This object never retains the input JSON, arbitrary tool output or ordinary user text.
 */
class CommunicationFeed(val scope: CommunicationScope) {
    private class Start(val name: String, val card: CommunicationCard?, val replyId: String, val locked: Boolean)
    private class Slot(val card: CommunicationCard, val humans: Int) {
        var receipt: CommunicationReceipt? = null
        var ambiguous = false
        var replaced = false
        var earlier = false
    }

    private val pending = mutableMapOf<String, Start?>()
    private val slots = linkedMapOf<String, Slot>()
    private val recent = mutableMapOf<String, Slot>()
    private val sources = mutableSetOf<String>()
    private val resolved = mutableSetOf<String>()
    private var humans = 0
    private var blocked = !scope.valid()
    private var rowNumber = 0L

    fun history(rows: JSONArray): CommunicationTranscript {
        for (i in 0 until rows.length()) {
            val row = rows.optJSONObject(i)
            if (row == null) blocked = true else history(row)
        }
        return snapshot()
    }

    /** Feed both assistant tool_calls and tool/function result rows, oldest first. */
    fun history(row: JSONObject, replyId: String? = null) {
        rowNumber++
        if (!scope.accepts(row)) {
            blocked = true
            return
        }
        try {
            val stored = row.longOrNull("row_id")?.takeIf { it > 0 }?.let { "row:$it" }
            val group = replyId ?: (row.item("admission_id") as? String) ?: stored ?: "entry:$rowNumber"
            when (row.item("role")) {
                "assistant" -> {
                    val calls = row.optJSONArray("tool_calls")
                    val visible = row.visible() && !row.has("display_content")
                    if (calls != null) {
                        require(calls.length() <= 256)
                        for (i in 0 until calls.length()) {
                            val call = calls.optJSONObject(i) ?: continue
                            val id = call.identifier("id") ?: continue
                            val fn = call.optJSONObject("function") ?: call
                            start(id, fn, group, visible && call.visible() && !call.has("display_content"),
                                row.locked() || call.locked())
                        }
                    }
                    if (visible && (calls == null || calls.length() == 0) && !row.has("author") && !row.has("attachments") &&
                        !row.has("reactions") && !row.has("job")) {
                        preview(row.publicText(), group)
                    }
                }
                "tool", "function" -> finish(row, group, stored, live = false)
                "system" -> if (row.item("display_kind") == "plugin_card" && row.visible(plugin = true) &&
                    !row.has("display_content")) {
                    val meta = row.item("display_metadata")?.asObject() ?: return
                    plugin(meta, group, stored, row.locked())
                }
                "user" -> {
                    pending.clear()
                    if (row.item("author") != null || row.item("sender") != null ||
                        row.item("job") != null || row.item("automation") == true) return
                    if (!row.visible()) {
                        // A missing or partial human decision cannot establish permission for a new attempt.
                        if (row.item("truncated") == true || row.item("partial") == true ||
                            row.item("pending") == true || row.item("failed") == true) blocked = true
                        return
                    }
                    val words = row.publicText()
                    if (row.has("display_content") && words.isBlank()) {
                        blocked = true
                        return
                    }
                    val delivery = when (row.item("delivery")) {
                        null -> if (row.flag("isPending") == true) CommunicationStatus.SENDING else CommunicationStatus.ACCEPTED
                        "queued" -> CommunicationStatus.QUEUED
                        "sending" -> CommunicationStatus.SENDING
                        else -> CommunicationStatus.UNCONFIRMED
                    }
                    if (!answer(words, delivery) && delivery == CommunicationStatus.ACCEPTED &&
                        !row.locked() && !syntheticTurn.containsMatchIn(words.trimStart())) humanTurn()
                }
            }
        } catch (_: Exception) {
            if (row.item("role") in setOf("user", "tool", "function") || row.has("tool_calls")) blocked = true
        }
    }

    /** Only after the host verified the account, subscription, runtime, generation and event sequence. */
    fun event(type: String, payload: JSONObject, replyId: String) {
        if (!scope.accepts(payload) || !replyId.safeId() ||
            !payload.isNull("execution_generation") && payload.longOrNull("execution_generation") != scope.generation) {
            blocked = true
            return
        }
        try {
            when (type) {
                "message.start", "message.complete", "error" -> pending.clear()
                "tool.start" -> payload.identifier("tool_id", "tool_call_id")?.let {
                    start(it, payload, replyId, payload.item("role") in listOf(null, "tool", "function"), false)
                }
                "tool.complete" -> finish(payload, replyId, null, live = true)
                "plugin.card" -> if (payload.visible(plugin = true)) plugin(payload, replyId, null, true)
                "tool.output_risk" -> payload.identifier("tool_id")?.let {
                    pending[it] = null
                    val source = "call:$it"
                    sources.add(source)
                    val row = slots.remove(source)
                    if (row != null && recent[row.card.id] === row) recent.remove(row.card.id)
                }
            }
        } catch (_: Exception) {
            blocked = true
        }
    }

    /** Only a settled public assistant reply. Prose cannot create actionable decisions. */
    fun preview(text: String, replyId: String) {
        if (!replyId.safeId() || slots.values.any { it.card.replyId == replyId && !it.card.prose }) return
        for (card in digestCards(scope, replyId, text)) append(card, false)
    }

    /** Use for a normal typed turn, memo or attachment when the parent supplies its own projection. */
    fun humanTurn() {
        humans++
    }

    /** Never call for assistant, system, quoted or notification text. */
    fun answer(text: String, delivery: CommunicationStatus = CommunicationStatus.ACCEPTED): Boolean {
        // Only the matching RPC receipt can make a refused admission retryable.
        val evidence = if (delivery == CommunicationStatus.REFUSED) CommunicationStatus.UNCONFIRMED else delivery
        val receipt = communicationReceipt(text, evidence) ?: return false
        val target = recent[receipt.id] ?: return true
        val existing = target.receipt
        if (existing?.status !in listOf(CommunicationStatus.ACCEPTED, CommunicationStatus.DECLINED)) {
            target.receipt = receipt
        }
        return true
    }

    /** Feed the current canonical pending array after history, including queued and uncertain admissions. */
    fun pending(admissions: JSONArray, profileId: String = scope.profile) {
        if (admissions.length() > 0) blocked = true
        for (i in 0 until admissions.length()) {
            val row = admissions.optJSONObject(i) ?: continue
            if (row.item("automation") == true || !scope.accepts(row) ||
                runCatching { row.visible() }.getOrNull() != true) continue
            val ref = row.optJSONObject("ref")
            if (ref != null && (ref.item("session_id") != scope.runtimeSessionId ||
                    !ref.isNull("profile_id") && ref.item("profile_id") != profileId)) continue
            val status = when (row.item("status")) {
                "queued" -> CommunicationStatus.QUEUED
                "started" -> CommunicationStatus.SENDING
                else -> CommunicationStatus.UNCONFIRMED
            }
            answer(row.item("text") as? String ?: continue, status)
        }
    }

    fun snapshot(): CommunicationTranscript {
        val records = slots.values.map { slot ->
            val card = slot.card
            val turns = humans - slot.humans
            val status = when {
                slot.ambiguous -> CommunicationStatus.AMBIGUOUS
                slot.receipt != null -> requireNotNull(slot.receipt).status
                slot.replaced -> CommunicationStatus.REPLACED
                slot.earlier || card.kind == CommunicationKind.DRAFT && turns >= 2 ||
                    card.kind == CommunicationKind.ASK && turns >= 1 -> CommunicationStatus.EARLIER
                card.restriction != null -> CommunicationStatus.READ_ONLY
                else -> CommunicationStatus.OPEN
            }
            CardRecord(card, status, slot.receipt)
        }
        return CommunicationTranscript(scope, records, blocked || pending.isNotEmpty())
    }

    private fun start(id: String, row: JSONObject, replyId: String, allowed: Boolean, locked: Boolean) {
        require(pending.size < 256)
        if (!allowed || !scope.accepts(row) || !row.visible() || row.has("display_content") || id in pending) {
            pending[id] = null
            return
        }
        val name = row.identifier("name", "tool_name") ?: return
        if (!isCommunicationTool(name)) {
            pending[id] = null
            return
        }
        // A failed start must poison its matching completion, even if that completion has its own arguments.
        pending[id] = null
        val readOnly = locked || row.locked()
        val card = row.arguments()?.let { parseCommunication(scope, replyId, "call:$id", name, it, readOnly) }
        pending[id] = Start(name, card, replyId, readOnly)
    }

    private fun finish(row: JSONObject, group: String, stored: String?, live: Boolean) {
        val id = row.identifier("tool_id", "tool_call_id")
        val paired = id != null && pending.containsKey(id)
        val start = id?.let { pending.remove(it) }
        val source = id?.let { "call:$it" } ?: stored ?: return
        if (!live && !resolved.add(source)) {
            val previous = slots[source]
            if (previous != null) previous.ambiguous = true
            else if (start != null || isCommunicationTool(row.optString("name"))) blocked = true
            return
        }
        if (paired && start == null || row.item("role") !in listOf(null, "tool", "function") ||
            !row.visible() || row.has("display_content")) return
        val name = row.identifier("name", "tool_name") ?: start?.name ?: return
        if (!isCommunicationTool(name)) return
        require(start == null || name == start.name && (!live || group == start.replyId))
        val replyId = start?.replyId ?: group
        val fromEnd = row.arguments()?.let { parseCommunication(scope, replyId, source, name, it) }
        val fromStart = start?.card
        if (fromStart != null && fromEnd != null) require(fromStart.revision == fromEnd.revision)
        val card = fromStart ?: fromEnd ?: return
        val results = listOf("result", "result_text", "text", "content").mapNotNull { key ->
            val value = row.item(key) ?: return@mapNotNull null
            if (value is String && !value.trimStart().startsWith("{")) {
                require(!value.endsWith("… (truncated)") && !value.startsWith("Error", ignoreCase = true))
                return@mapNotNull null
            }
            value.asObject()
        }
        if (results.any { !it.visible() || !scope.accepts(it) }) return
        val confirmed = row.flag("is_error") == false || results.any { result ->
            result.flag("ok") == true || result.flag("success") == true ||
                card.kind == CommunicationKind.ASK && result.item("ask") == "waiting" && result.item("id") == card.id
        }
        if (results.any { result ->
                val resultId = result.item("id") as? String
                resultId != null && resultId.matches(Regex("[dan]-[0-9a-f]{8}")) && resultId != card.id
            }) return
        val reason = when {
            !confirmed -> "The gateway hasn’t confirmed this result."
            row.locked() || start?.locked == true || results.any { it.locked() } -> VIEW_ONLY
            else -> card.restriction
        }
        val deadline = (results.mapNotNull { it.expiry() } + listOfNotNull(row.expiry(), card.expiresAtMillis)).minOrNull()
        append(CommunicationCard(scope, replyId, source, card.kind, card.id, card.revision, card.content,
            card.destination, card.options, deadline, reason), live)
    }

    private fun plugin(meta: JSONObject, group: String, stored: String?, locked: Boolean) {
        if (!scope.accepts(meta) || !meta.visible(plugin = true) || meta.has("display_content")) return
        val directive = meta.optJSONObject("directive")
        val name = (directive?.item("name") ?: meta.item("directive_name") ?: meta.item("directive")) as? String ?: return
        if (name !in alertDirectives) return
        val attributes = directive?.optJSONObject("attrs") ?: meta.optJSONObject("directive_attrs")
            ?: meta.optJSONObject("attrs") ?: return
        val args = JSONObject()
        for (key in attributes.keys()) {
            val value = attributes.item(key)
            require(value is String && value.length <= 8000)
            if (key in setOf("read_only", "readonly", "replyable", "can_reply", "writable")) {
                args.put(key, requireNotNull(value.toBooleanStrictOrNull()))
            } else args.put(key, value)
        }
        val text = when {
            meta.has("display_text") -> meta.words("display_text", max = 6400).ifBlank { return }
            stored == null -> meta.words("text", max = 6400)
            else -> ""
        }
        if (listOf("body", "text", "message", "preview").none { args.has(it) }) args.put("body", text)
        val source = stored ?: "plugin:" + sha256(group + name + canonical(args))
        append(parseCommunication(scope, group, source, name, args, locked || stored == null || meta.locked(),
            original = text, plugin = true), live = stored == null)
    }

    private fun append(card: CommunicationCard, live: Boolean) {
        val old = slots[card.source]
        if (!sources.add(card.source)) {
            if (old != null && live && old.card.matches(card) && old.card.replyId == card.replyId) return
            old?.ambiguous = true
            if (old == null) blocked = true
            return
        }
        val current = Slot(card, humans)
        val previous = recent[card.id]
        if (card.kind == CommunicationKind.ALERT && previous != null && previous.receipt == null) {
            val earlier = previous.card
            if (earlier.prose && !card.prose) {
                slots.remove(earlier.source)
            } else if (card.prose || earlier.sameAlert(card)) {
                return
            } else {
                // An eight-hex marker alone cannot distinguish two different target threads.
                previous.ambiguous = true
                current.ambiguous = true
            }
        }
        for (older in slots.values) {
            val prior = older.card
            if (older.receipt != null || prior.kind != card.kind) continue
            if (prior.replyId != card.replyId) {
                if (card.kind == CommunicationKind.DRAFT && prior.destination?.target == card.destination?.target) {
                    older.replaced = true
                }
                if (card.kind == CommunicationKind.ASK) older.earlier = true
            }
            if (card.kind != CommunicationKind.ALERT && prior.id == card.id && !older.replaced && !older.earlier) {
                older.ambiguous = true
                current.ambiguous = true
            }
        }
        slots[card.source] = current
        recent[card.id] = current
    }
}

/** Equivalent plugin and tool deliveries may have different raw wrappers or original prose. */
private fun CommunicationCard.sameAlert(other: CommunicationCard): Boolean =
    id == other.id && restriction == other.restriction && expiresAtMillis == other.expiresAtMillis &&
        destination?.alertLabel == other.destination?.alertLabel && content.service == other.content.service &&
        content.from == other.content.from && content.place == other.content.place &&
        content.title == other.content.title && content.body == other.content.body && content.workspace == other.content.workspace &&
        content.link?.url == other.content.link?.url && options.size == other.options.size &&
        options.zip(other.options).all { (a, b) -> a.verb == b.verb && a.label == b.label && a.initial == b.initial }

/** Optional plain fallback for an unrecognized plugin directive. Do not render attributes as UI. */
fun communicationPluginDescription(row: JSONObject): String? = try {
    if (row.item("role") == "system" && row.item("display_kind") == "plugin_card" && row.visible(plugin = true)) {
        val meta = row.item("display_metadata")?.asObject()
        when {
            row.has("display_content") -> row.publicText()
            meta?.has("display_text") == true -> meta.words("display_text", max = 6400)
            else -> null
        }?.takeIf { it.length in 1..6400 && it.isNotBlank() && it.safePublic() }
    } else null
} catch (_: Exception) { null }

private val syntheticTurn = Regex(
    """^(?:\[Hermes HQ |\[Scheduled job]|\[Cron delivery: |Cronjob Response: |\[Cronjob "|Gateway message origin \(JSON data,)""",
)

private fun JSONObject.publicText(): String {
    val value = if (has("display_content")) item("display_content") else item("text") ?: item("content")
    if (value is String) return value
    if (value !is JSONArray || value.length() > 1024) return ""
    return buildString {
        for (i in 0 until value.length()) {
            val part = value.optJSONObject(i)
            val line = if (part == null) {
                value.opt(i) as? String ?: continue
            } else {
                if (part.item("type") !in setOf("text", "input_text", "output_text") ||
                    part.item("role") == "system" || !part.visible()) continue
                part.item(if (part.has("display_content")) "display_content" else "text") as? String ?: continue
            }
            if (line.isEmpty()) continue
            require(length + line.length <= MAX_ARGUMENT_BYTES)
            if (isNotEmpty()) append('\n')
            append(line)
        }
    }
}

private fun JSONObject.identifier(vararg keys: String): String? =
    keys.mapNotNull { key ->
        val value = item(key) ?: return@mapNotNull null
        require(value is String && value.safeId())
        value
    }.distinct().also { require(it.size <= 1) }.singleOrNull()

private fun JSONObject.arguments(): JSONObject? {
    val explicit = listOf("args", "arguments").mapNotNull { item(it)?.asObject() }.filter { it.length() > 0 }
    if (explicit.isNotEmpty()) {
        val raw = (item("args_text") as? String)?.trim()
        if (explicit.size > 1 || raw?.startsWith('{') == true) {
            val all = if (raw?.startsWith('{') == true) explicit + raw.asObject() else explicit
            require(all.map { canonical(it) }.distinct().size == 1)
        }
        return explicit.first()
    }
    return (item("args_text") ?: item("context"))?.takeIf { it is String && it.trimStart().startsWith('{') }?.asObject()
}
