package com.hqbot.android.offers

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

// These validators deliberately avoid optString, optLong and optBoolean. On Android they
// coerce numbers, nulls and strings that cannot safely identify a task or a decision.
private val botPattern = Regex("[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}")
private val idPattern = Regex("[a-zA-Z0-9_-][a-zA-Z0-9_.~-]{0,191}")
private val unsafeText = Regex("""[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]""")
private val secret = Regex(
    """(?i)-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:bearer|basic)\s+[-\w./+=~]{8,}|\b(?:sk-|github_pat_|gh[pousr]_|xox[baprs]-|AKIA|AIza)[\w.-]{8,}|\b(?:authorization|cookie|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|secret|passcode)\s*[:=]|\bhttps?://[^/\s:@]+:[^/\s]*@"""
)

internal fun validBot(value: String): Boolean = !value.equals("all", true) && botPattern.matches(value)

internal fun checkedText(s: String, max: Int = 4096): String {
    require(s.length <= max && !unsafeText.containsMatchIn(s) && !secret.containsMatchIn(s))
    return s
}

internal fun JSONObject.valueOf(key: String): Any? = opt(key)?.takeUnless { it === JSONObject.NULL }

internal fun JSONObject.words(key: String, max: Int = 4096): String? {
    val value = valueOf(key) ?: return null
    require(value is String)
    return checkedText(value, max).takeUnless { it.isBlank() }
}

internal fun JSONObject.required(key: String, max: Int = 4096): String = requireNotNull(words(key, max))
internal fun JSONObject.idOrNull(key: String): String? =
    words(key, 192)?.also { require(idPattern.matches(it)) }
internal fun JSONObject.identifier(key: String = "id"): String = requireNotNull(idOrNull(key))
internal fun JSONObject.botOrNull(key: String = "bot"): String? =
    words(key, 64)?.also { require(validBot(it)) }

internal fun JSONObject.flag(key: String): Boolean? {
    val value = valueOf(key) ?: return null
    require(value is Boolean)
    return value
}

internal fun JSONObject.revision(): Long {
    val value = valueOf("rev")
    require(value is Int || value is Long)
    return (value as Number).toLong().also { require(it in 0L..9007199254740991L) }
}

internal fun JSONObject.objectAt(key: String): JSONObject? {
    val value = valueOf(key) ?: return null
    require(value is JSONObject)
    return value
}

internal fun JSONObject.values(key: String, max: Int): List<Any> {
    val value = valueOf(key) ?: return emptyList()
    require(value is JSONArray && value.length() <= max)
    return List(value.length()) { value.get(it) }
}

private fun JSONObject.ids(key: String, max: Int): List<String> = values(key, max).map {
    require(it is String && idPattern.matches(it))
    it
}.also { require(it.size == it.distinct().size) }

internal fun JSONObject.writesAllowed(): Boolean =
    flag("read_only") != true && flag("readOnly") != true && flag("can_write") != false &&
        flag("archived") != true && flag("enabled") != false

internal fun JSONObject.failed(): Boolean {
    val error = valueOf("error")
    return error != null && error != false && error != "" || flag("ok") == false ||
        flag("success") == false || flag("is_error") == true ||
        (opt("status") as? String) in setOf("failed", "error", "rejected", "interrupted", "cancelled", "canceled")
}

/** Parse a whole structured value only. Never mine prose, truncated prefixes or Markdown for a card. */
internal fun structured(value: Any?): Any? {
    if (value is JSONObject || value is JSONArray) return value
    if (value !is String || value.length > 512_000) return null
    val text = value.trim()
    if (!(text.startsWith('{') && text.endsWith('}') || text.startsWith('[') && text.endsWith(']'))) return null
    // Limit nesting before invoking Android's recursive JSONTokener.
    var depth = 0
    var quoted = false
    var escaped = false
    for (c in text) {
        if (escaped) escaped = false
        else if (quoted && c == '\\') escaped = true
        else if (c == '"') quoted = !quoted
        else if (!quoted) when (c) {
            '[', '{' -> if (++depth > 32) return null
            ']', '}' -> if (--depth < 0) return null
            '/', '\'', '#', '\u0000' -> return null // no lenient comments or single-quoted strings
        }
    }
    if (quoted || depth != 0) return null
    val reader = JSONTokener(text)
    val parsed = reader.nextValue()
    return parsed.takeIf { reader.nextClean() == '\u0000' }
}

internal fun JSONObject.taskStamp(): TaskStamp {
    require(!failed())
    val owner = required("who")
    val status = required("status")
    require(owner in setOf("me", "together", "bot") && status in setOf("open", "needs_you", "ready", "working", "done"))
    val reason = objectAt("offer")?.takeIf { it.length() != 0 }?.let {
        require(it.required("kind") == "done")
        CloseReason(requireNotNull(it.botOrNull("by")), it.required("text"), it.words("at", 128), it.flag("kept") == true)
    }
    val chat = objectAt("chat")
    val profile = chat?.botOrNull("profile")
    val session = chat?.words("session_id", 1024)
    if (chat != null && chat.length() > 0) require(profile != null && session != null)
    return TaskStamp(
        identifier(), revision(), required("title", 512), owner, botOrNull(), status, reason,
        profile, session, words("due", 128), idOrNull("section"), idOrNull("goal"), idOrNull("milestone"),
        flag("edited") == true, words("repeat", 128), writesAllowed(),
    )
}

internal fun kindOf(raw: String?): OfferKind = when (raw) {
    null, "list" -> OfferKind.LIST
    "goal" -> OfferKind.GOAL
    "plan" -> OfferKind.PLAN
    "checkin" -> OfferKind.CHECK_IN
    "tasks" -> OfferKind.GOAL_TASKS
    else -> throw IllegalArgumentException()
}

private fun JSONObject.measure(): Measure? = objectAt("measure")?.let { measure ->
    fun number(key: String): Double? = measure.valueOf(key)?.let { raw ->
        require(raw is Number)
        raw.toDouble().also { require(it.isFinite()) }
    }
    Measure(number("start") ?: 0.0, requireNotNull(number("target")), measure.words("unit", 128))
}

private fun JSONObject.milestone() = Milestone(required("title", 512), words("due", 128))

internal fun JSONObject.proposal(fromTool: Boolean = false): Proposal {
    require(!failed() && flag("held") != true)
    val kind = kindOf(words("kind", 16))
    val list = words("list", 512)
    val title = words("title", 512)
    require(title == null || list == null || title == list)
    val name = requireNotNull(title ?: list)
    val section = idOrNull("section")
    val newList = kind == OfferKind.LIST && (flag("new") ?: (section == null))
    val goal = idOrNull("goal")
    val tasks = values("tasks", 20).map {
        require(it is JSONObject)
        val who = it.words("who") ?: "me"
        require(who == "me" || who == "bot" && kind != OfferKind.LIST)
        PlannedTask(it.required("title", 512), it.words("due", 128), it.words("notes"), who,
            it.botOrNull(), it.words("milestone", 512))
    }
    val milestones = values("milestones", 30).map {
        when (it) {
            is String -> Milestone(checkedText(it, 512).also { title -> require(title.isNotBlank()) }, null)
            is JSONObject -> it.milestone()
            else -> throw IllegalArgumentException()
        }
    }
    val move = values("move", 200).map {
        require(it is JSONObject)
        Move(it.identifier(), it.required("title", 512))
    }
    require(move.distinctBy { it.id }.size == move.size)
    val setup = objectAt("setup")?.let {
        Setup(it.words("name", 512), it.words("why"), it.words("due", 128), it.measure())
    }?.takeUnless { it == Setup(null, null, null, null) }
    val builtOn = values("built_on", 3).map { require(it is String); checkedText(it, 512) }
    val summary = words("summary")
    val state = words("state") ?: if (fromTool) "new" else throw IllegalArgumentException()
    require(state in setOf("new", "accepted", "declined", "undone"))
    if (kind == OfferKind.LIST) {
        require(goal == null && milestones.isEmpty() && setup == null)
        require(newList || section != null)
        require(!newList || section == null || state != "new")
        require(newList || tasks.isNotEmpty() || move.isNotEmpty())
    } else {
        require(section == null && move.isEmpty())
        require((kind == OfferKind.GOAL) == (goal == null))
        require(setup == null || kind == OfferKind.PLAN)
        require(milestones.isEmpty() || kind == OfferKind.GOAL || kind == OfferKind.PLAN)
        when (kind) {
            OfferKind.CHECK_IN -> require(summary != null)
            OfferKind.GOAL_TASKS -> require(tasks.isNotEmpty())
            OfferKind.PLAN -> require(tasks.isNotEmpty() || milestones.isNotEmpty() || setup != null)
            else -> Unit
        }
    }
    val details = ProposalDetails(
        identifier(), kind, name, botOrNull(), words("session_id", 1024), words("at", 128), goal,
        section, newList, words("why"), summary, tasks, milestones, move, setup, builtOn, words("due", 128), measure(),
    )
    val moveState = words("move_state", 16)
    require(moveState == null || moveState in setOf("new", "left", "moved"))
    return Proposal(
        details, state, if (valueOf("rev") == null) null else revision(), words("answered_at", 128),
        ids("added", 20), idOrNull("made_goal"), ids("made_milestones", 30), flag("listed"),
        flag("plan"), flag("in_goal"), moveState, ids("kept", 64), writesAllowed(),
    )
}

internal fun JSONObject.goalStamp(): GoalStamp {
    val milestones = values("milestones", 30).map {
        require(it is JSONObject)
        it.identifier() to it.milestone()
    }
    require(milestones.distinctBy { it.first }.size == milestones.size)
    return GoalStamp(identifier(), required("title", 512), revision(), botOrNull("lead"), required("status"),
        milestones.toMap(), words("why"), words("due", 128), measure())
}
