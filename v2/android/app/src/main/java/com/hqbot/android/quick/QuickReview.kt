package com.hqbot.android.quick

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.yield
import org.json.JSONObject
import java.net.URI
import java.security.MessageDigest
import java.util.Base64

internal fun safeAddress(value: String): String? {
    val typed = value.trim()
    if (typed.isEmpty() || typed.length > 2048 || '\\' in typed) return null
    val full = if ("://" in typed) typed else "https://$typed"
    val uri = try { URI(full) } catch (_: Exception) { return null }
    if (uri.scheme?.lowercase() !in setOf("https", "http") || uri.host.isNullOrBlank() ||
        uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null || uri.port !in -1..65535) return null
    return full
}

private val commandLine = Regex("""/[A-Za-z0-9_-]+(?:[ \t][^\r\n\u0000]*)?""")

private fun targetIssue(tile: QuickTile, scope: QuickScope, feed: QuickFeed): String? {
    if (feed.accountId != scope.account) return "The gateway changed. Open this action again."
    if (tile.kind == "new-chat" && tile.target().isEmpty()) return null
    val matches = feed.matches(tile)
    if (matches.size > 1) return "This target is ambiguous. Choose it again in Edit."
    if (matches.isEmpty() && tile.feedKind() in feed.completeKinds && tile.target().isNotEmpty()) {
        return "This target is no longer available. Choose another in Edit."
    }
    val hit = matches.singleOrNull() ?: return null
    if (!hit.available) return "This target is unavailable. Choose another in Edit."
    val oldName = when (tile.kind) {
        "run-job" -> tile["jobName"]
        "new-chat" -> tile["projectName"]
        else -> ""
    }
    if (oldName.isNotBlank() && hit.name.isNotBlank() && hit.name != oldName) {
        return "The target changed. Choose it again in Edit."
    }
    return null
}

internal fun issue(
    tile: QuickTile,
    scope: QuickScope,
    prompts: List<Prompt>,
    feed: QuickFeed,
    step: Boolean = false,
    checkSteps: Boolean = true
): String? {
    val kind = tile.kind
    if (step) {
        if (kind !in stepTitles || !tile.data.readable(true)) return "This step is unavailable in this version."
    } else {
        if (!tile.supported) return "This action needs a newer version of HQ or a repair on its original device."
        if (!tile.belongsTo(scope)) return "This action belongs to another gateway."
    }
    if (!scope.demo && scope.account.isBlank()) return "Choose a gateway first."
    if (kind in botRequired && tile.bot.isEmpty()) return "Choose a Bot in Edit."
    if (tile.bot.isNotEmpty() && !scope.knows(tile.bot)) return "This Bot is unavailable. Choose another in Edit."
    val route = when (kind) {
        "page", "open-page" -> tile["page"]
        "open-tile" -> "pinned"
        else -> quickTypes[kind]?.route
    }
    if (route != null && (route !in quickRoutes || route !in scope.routes)) return "This page is unavailable here."
    when (kind) {
        "routine" -> {
            val steps = tile.steps
            if (steps.size !in 1..MAX_STEPS) return "Add between 1 and $MAX_STEPS steps."
            if (steps.distinctBy { it.string("id") }.size != steps.size) return "Each step needs its own ID."
            if (checkSteps) for ((index, raw) in steps.withIndex()) {
                stepIssue(raw, index, steps.lastIndex, scope, prompts, feed)?.let { return it }
            }
        }
        "send", "prompt", "new-chat" -> {
            if (kind == "new-chat" && tile["projectId"].isNotEmpty() && tile["project"].isBlank()) {
                return "Choose the project again in Edit."
            }
            val template = tile.template(prompts) ?: return "The linked prompt is missing or ambiguous. Review its copy in Edit."
            if (kind != "new-chat" && template.isBlank()) return "Add the message in Edit."
            if (promptFields(template) == null) return "Use up to 16 named, non-private fields such as {{topic}}."
        }
        "slash-command" -> if (tile["command"].length > 1000 || !commandLine.matches(tile["command"]) ||
            promptFields(tile["command"])?.isEmpty() != true) {
            return "Enter a single slash command without template fields."
        }
        "run-job", "job-card" -> if (kind == "run-job" || tile["job"].isNotEmpty()) {
            val key = tile["job"]
            val owner = key.substringBefore('|')
            if (key.substringAfter('|', "").isBlank() || !scope.knows(owner) ||
                (tile.bot.isNotEmpty() && tile.bot != owner)) return "Choose a job belonging to an available Bot."
        }
        "dashboard-tile", "open-tile" -> if (tile["pin"].isBlank()) return "Choose a tile."
        "goal" -> if (tile["goalId"].isBlank()) return "Choose a goal."
        "group-chat" -> if (tile["roomKey"].isBlank()) return "Choose a group chat."
        "chat-session" -> if (tile["sessionId"].isBlank()) return "Choose a conversation."
        "files-folder" -> if (tile["folderPath"].isBlank()) return "Add a folder hint."
        "link" -> if (safeAddress(tile["url"]) == null) return "Use a web address without sign-in details, query or fragment."
        "tasks" -> {
            val view = tile["taskView"].ifEmpty { "today" }
            if (view !in taskViews && !(view.startsWith("list:") && view.drop(5).isNotBlank())) {
                return "Choose a supported task list."
            }
        }
    }
    return targetIssue(tile, scope, feed)
}

// Filter owner-specific actions with the same catalog checks used at review. A missing
// snapshot is not evidence of a missing target. General overviews remain discoverable.
internal fun QuickTile.here(scope: QuickScope, prompts: List<Prompt>, feed: QuickFeed): Boolean {
    if (!belongsTo(scope)) return false
    return when (kind) {
        "section", "link", "search", "needs-you", "gateway-status", "usage",
        "approvals", "active-runs", "live-peek" -> true
        "proactivity" -> bot.isBlank() || scope.knows(bot)
        else -> issue(this, scope, prompts, feed) == null
    }
}

private fun stepIssue(
    raw: JSONObject, index: Int, last: Int, scope: QuickScope, prompts: List<Prompt>, feed: QuickFeed
): String? {
    val tile = QuickTile(raw)
    val reason = issue(tile, scope, prompts, feed, step = true)
        ?: if (index < last && tile.kind.startsWith("open-")) "Only the last step can open a destination." else null
    return reason?.let { "Step ${index + 1} · $it" }
}

internal sealed interface Handoff {
    data class Draft(val profile: String, val text: String) : Handoff
    data class Destination(val id: String) : Handoff
    data class Address(val text: String) : Handoff
}

internal data class ReviewedStep(val title: String, val note: String, val handoff: Handoff,
                                 val job: FavoriteEntry.Job? = null) {
    val fields get() = (handoff as? Handoff.Draft)?.let { promptFields(it.text) }.orEmpty()
    fun filled(values: Map<String, String>): Handoff? {
        val draft = handoff as? Handoff.Draft ?: return handoff
        val text = fillPrompt(draft.text, values) ?: return null
        if (draft.text.isNotBlank() && text.isBlank()) return null
        return draft.copy(text = text)
    }
}

internal data class ReviewPlan(
    val rows: List<ReviewedStep> = emptyList(),
    val error: String? = null
) {
    val fields get() = rows.flatMap { it.fields }.distinct()
}

private fun reviewRow(tile: QuickTile, scope: QuickScope, prompts: List<Prompt>, question: String): ReviewedStep? {
    val kind = tile.kind
    val title = stepTitles[kind] ?: quickTypes[kind]?.title ?: return null
    val who = scope.recipient(tile.bot)
    fun draft(text: String, note: String = who) = ReviewedStep(title, note, Handoff.Draft(tile.bot, text))
    fun destination(id: String, note: String) = ReviewedStep(title, note, Handoff.Destination(id))
    return when (kind) {
        "new-chat" -> {
            val project = tile["projectName"].ifEmpty { tile["project"] }
            val hint = if (project.isNotEmpty()) " · Select $project in chat" else ""
            draft(tile["message"], who + hint)
        }
        "open-chat", "bot-card" -> draft("")
        "memo" -> draft("", "$who · Record a voice note. The microphone stays off until you start recording.")
        "talk" -> draft("", "$who · Open voice call options. The microphone stays off until you start.")
        "send", "prompt" -> draft(tile.template(prompts) ?: return null)
        "inline-ask", "quick-ask" -> draft(question.trim())
        "slash-command" -> draft(tile["command"], "$who · Plain text for review")
        "link" -> ReviewedStep(title, if (scope.demo) "Sample address. This stays in HQ." else "Check the address before opening it in your browser.", Handoff.Address(safeAddress(tile["url"]) ?: return null))
        "page", "open-page" -> destination(tile["page"], quickRoutes[tile["page"]] ?: return null)
        "run-job" -> destination("jobs", "${tile["jobName"].ifBlank { "Saved job" }} · ${scope.recipient(tile.targetBot())}")
        "open-tile", "dashboard-tile" -> destination("pinned", "Open ${tile["pinName"].ifBlank { "the saved tile" }} in Tiles.")
        "dashboard-page" -> destination("pinned", "Open ${tile["dashboardPageName"].ifBlank { "the saved page" }} in Tiles.")
        "files-folder" -> destination("files", "Open this folder in Files for " +
            scope.recipient(tile.bot.ifBlank { scope.profile }) + "\n" + tile["folderPath"])
        "group-chat" -> destination("groups", "Open " + tile["roomName"].ifBlank { "this group chat" } + ".")
        "chat-session" -> destination("sessions", "$who · " + tile["sessionTitle"].ifBlank { "Open saved chat" })
        else -> quickTypes[kind]?.route?.let { destination(it, "Choose the item in ${quickRoutes[it]}.") }
    }
}

/**
 * Pure local preflight. No gateway, Intent, script, send, upload or other action is available here.
 * Cancellation and a changed review both discard the entire plan. No prefix can run on failure.
 */
internal suspend fun preflight(
    source: QuickTile,
    scope: QuickScope,
    prompts: List<Prompt>,
    feed: QuickFeed,
    question: String = "",
    stillCurrent: () -> Boolean = { true },
    onProgress: suspend (Int, Int) -> Unit = { _, _ -> }
): ReviewPlan {
    val stale = ReviewPlan(error = "This action changed. Close and review the latest version.")
    currentCoroutineContext().ensureActive()
    if (!stillCurrent()) return stale
    issue(source, scope, prompts, feed, checkSteps = false)?.let { return ReviewPlan(error = it) }
    if (source.kind in asks && (question.isBlank() || promptFields(question) == null)) {
        return ReviewPlan(error = "Enter a question without private or incomplete fields.")
    }
    val routine = source.kind == "routine"
    val steps = if (routine) source.steps else listOf(source.data)
    val ready = mutableListOf<ReviewedStep>()
    for ((index, value) in steps.withIndex()) {
        currentCoroutineContext().ensureActive()
        onProgress(index + 1, steps.size)
        yield()
        if (!stillCurrent()) return stale
        if (routine) {
            stepIssue(value, index, steps.lastIndex, scope, prompts, feed)?.let { return ReviewPlan(error = it) }
        }
        val row = reviewRow(QuickTile(value), scope, prompts, question)
            ?: return ReviewPlan(error = "This action is unavailable.")
        ready += row
    }
    currentCoroutineContext().ensureActive()
    if (!stillCurrent()) return stale
    if (ready.flatMap { it.fields }.distinct().size > 16) return ReviewPlan(error = "Use at most 16 fields in a routine.")
    return ReviewPlan(rows = ready)
}

// Local receipts are not approvals. Only completed steps contribute to the digest, so a
// title change or repair to a later step does not offer to send an earlier one a second time.
private fun digestSteps(value: String): String =
    Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)))

private fun QuickTile.prefix(count: Int): String = digestSteps(
    listOf(this["gatewayId"], id, steps.take(count).map { it.toString() }.array()).array().toString()
)

internal enum class RoutineResult(val title: String) {
    Opened("Opened"), Draft("Added to draft"), Accepted("Message accepted"),
    Queued("Message queued"), Requested("Run requested")
}

private fun QuickBoard.progress(tile: QuickTile) = root.optJSONObject("routineReviews")?.optJSONObject(tile.id)

internal fun QuickBoard.reviewPosition(tile: QuickTile): Int {
    if (tile.kind != "routine") return 0
    val entry = progress(tile) ?: return 0
    val count = entry.optInt("count", 0).takeIf { it in 1..tile.steps.size } ?: return 0
    if (entry.has("prefix")) return if (entry.string("prefix") == tile.prefix(count)) count else 0
    return if (entry.string("revision") == digestSteps(tile.signature)) count else 0
}

internal fun QuickBoard.reviewResult(tile: QuickTile, index: Int): RoutineResult {
    val value = progress(tile)?.optJSONArray("results")?.optString(index)
    return RoutineResult.entries.firstOrNull { it.name == value } ?: RoutineResult.Opened
}

internal fun QuickBoard.markReviewed(
    tile: QuickTile, count: Int, result: RoutineResult = RoutineResult.Opened
): QuickBoard {
    if (tile.kind != "routine" || find(tile.id)?.signature != tile.signature || count !in 0..tile.steps.size) return this
    val all = root.optJSONObject("routineReviews") ?: JSONObject()
    val next = if (count == 0) null else {
        val lines = List(count) { if (it == count - 1) result.name else reviewResult(tile, it).name }
        obj("prefix" to tile.prefix(count), "count" to count, "results" to lines.array())
    }
    return copy(root = root.patch("routineReviews" to all.patch(tile.id to next)))
}

/** A late acknowledgement may advance only the very step that was reviewed. */
internal fun QuickBoard.recordStep(source: QuickTile, index: Int, result: RoutineResult): QuickBoard? {
    if (source.kind != "routine" || index !in source.steps.indices) return null
    val tile = find(source.id) ?: return null
    if (locked || !tile.supported || tile.kind != "routine" || index !in tile.steps.indices ||
        tile.prefix(index + 1) != source.prefix(index + 1) || reviewPosition(tile) != index) return null
    return markReviewed(tile, index + 1, result)
}

internal fun sameReview(
    original: QuickTile, latest: QuickBoard, scope: QuickScope,
    originalPage: String, originalText: String?, feed: QuickFeed
): Boolean {
    if (latest.locked || latest.selected != originalPage) return false
    val tile = latest.find(original.id) ?: return false
    return tile.signature == original.signature && tile.template(latest.prompts) == originalText &&
        issue(tile, scope, latest.prompts, feed) == null
}
