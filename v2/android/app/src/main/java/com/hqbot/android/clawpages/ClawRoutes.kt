package com.hqbot.android.clawpages

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject

/**
 * HQ Bot's native destination IDs plus openclaw:jobs, a host alias for Jobs. Pins, More,
 * search, settings presentation, chat and the selected account belong to the host.
 * Each list is an OR. Use workspaceAvailable for the additional dashboard dependency.
 */
val workspaceMethods: Map<String, List<String>> = linkedMapOf(
    "openclaw:questions" to listOf("question.list"),
    "openclaw:workboard" to listOf("workboard.cards.list"),
    "openclaw:jobs" to listOf("cron.list"),
    "openclaw:dashboards" to listOf("board.get"),
    "openclaw:meetings" to listOf("transcripts.list", "transcripts.status", "logbook.days", "logbook.status"),
    "openclaw:custodian" to listOf("openclaw.chat.history", "openclaw.changes.list"),
    "openclaw:dreaming" to listOf("doctor.memory.status", "doctor.memory.dreamDiary"),
    "openclaw:memory-import" to listOf("migrations.memory.plan", "memory.sessionBackfill.preview"),
    "openclaw:systems" to listOf("system.info", "node.list", "environments.list", "backup.status",
        "storage.locations.list", "worktrees.list", "projects.list"),
    "openclaw:portals" to listOf("portal.list"),
    "openclaw:live" to listOf("terminal.list", "computer.status"),
    "openclaw:profile" to listOf("users.self", "users.prefs.get", "users.listModelAccounts"),
    "openclaw:search" to listOf("webSearch.status"),
    "openclaw:voice" to listOf("tts.status", "talk.catalog", "talk.config", "talk.voice.get", "voicewake.get", "voicewake.routing.get"),
    "openclaw:skill-workshop" to listOf("skills.proposals.list"),
    "openclaw:mcp" to listOf("config.get", "mcp.app.discover"),
    "openclaw:labs" to listOf("config.get"),
    "openclaw:about" to listOf("status", "system.info", "update.status", "update.runs.list"),
)

val workspaceTitles: Map<String, String> = linkedMapOf(
    "openclaw:questions" to "Questions",
    "openclaw:workboard" to "Workboard",
    "openclaw:jobs" to "Jobs",
    "openclaw:dashboards" to "Dashboards",
    "openclaw:meetings" to "Meetings",
    "openclaw:custodian" to "Ask OpenClaw",
    "openclaw:dreaming" to "Dreaming",
    "openclaw:memory-import" to "Memory Import",
    "openclaw:systems" to "Systems",
    "openclaw:portals" to "Portals",
    "openclaw:live" to "Live Workspace",
    "openclaw:profile" to "Profile",
    "openclaw:search" to "Web Search",
    "openclaw:voice" to "Voice & Speech",
    "openclaw:skill-workshop" to "Skill Workshop",
    "openclaw:mcp" to "MCP Servers",
    "openclaw:labs" to "Labs",
    "openclaw:about" to "About & Updates",
)

val workspaceSettings: Set<String> = setOf(
    "openclaw:profile", "openclaw:search", "openclaw:voice", "openclaw:skill-workshop",
    "openclaw:mcp", "openclaw:labs", "openclaw:about",
)

/**
 * Conservative transport policy for the host. These values never grant access. The
 * host also checks the live method advertisement, scope compatibility and local
 * read-only mode. Admin-only pages on iOS remain admin-only even for status reads.
 * question.resolve is the only mutation here and has a separate checked entry point.
 */
val workspaceScopes: Map<String, String> = buildMap {
    fun grant(scope: String, vararg names: String) = names.forEach { put(it, scope) }
    grant("operator.read",
        "board.get", "workboard.cards.list", "workboard.sessionsBoard.read",
        "cron.list", "cron.get", "cron.runs", "cron.status",
        "transcripts.status", "transcripts.list", "transcripts.get",
        "logbook.status", "logbook.days", "logbook.timeline",
        "doctor.memory.status", "doctor.memory.dreamDiary",
        "system.info", "node.list", "environments.list", "backup.status", "storage.locations.list",
        "worktrees.list", "portal.list", "users.listModelAccounts", "webSearch.status",
        "tts.status", "talk.catalog", "talk.config", "voicewake.get", "voicewake.routing.get",
        "skills.proposals.list", "skills.proposals.inspect", "skills.proposals.events.list",
        "mcp.app.discover", "config.get", "status",
    )
    grant("operator.sessions.read",
        "sessions.list", "progressCard.get", "agents.list", "projects.list", "models.list",
        "users.self", "users.prefs.get",
    )
    grant("operator.admin",
        "openclaw.chat.history", "openclaw.changes.list",
        "migrations.memory.plan", "memory.sessionBackfill.preview",
        "terminal.list", "computer.status", "update.status", "update.runs.list", "update.runs.get",
    )
    grant("operator.talk", "talk.voice.get")
    grant("operator.questions", "question.list", "question.get", "question.resolve")
}

fun workspaceAvailable(route: String, can: (String) -> Boolean): Boolean =
    workspaceMethods[route]?.any(can) == true && (route != "openclaw:dashboards" || can("sessions.list"))

internal fun workspaceRoot(route: String): ClawLink = ClawLink(workspaceTitles[route] ?: "OpenClaw") {
    if (!workspaceAvailable(route) { can(it) }) throw AccessUnavailable()
    when (route) {
        "openclaw:dashboards" -> dashboards()
        "openclaw:meetings" -> meetings()
        "openclaw:custodian" -> custodian()
        "openclaw:dreaming" -> dreaming()
        "openclaw:memory-import" -> memoryImport()
        "openclaw:systems" -> systems()
        "openclaw:portals" -> portals()
        "openclaw:live" -> liveWorkspace()
        "openclaw:profile" -> profilePage()
        "openclaw:search" -> webSearch()
        "openclaw:voice" -> voice()
        "openclaw:skill-workshop" -> workshop()
        "openclaw:mcp" -> mcp()
        "openclaw:labs" -> labs()
        "openclaw:about" -> about()
        "openclaw:workboard" -> workboard()
        "openclaw:jobs" -> jobs()
        "openclaw:questions" -> questions()
        else -> throw AccessUnavailable()
    }
}

internal class AccessUnavailable : Exception()
internal class IncompletePage : Exception()
internal class QuestionChanged : Exception()
internal class AnswerUnconfirmed : Exception()
internal fun validPage(condition: Boolean) {
    if (!condition) throw IncompletePage()
}

/** A reader lives for one page load. Nothing is cached across profiles or navigation roots. */
internal class ClawReader(
    val profile: String,
    private val permits: (String) -> Boolean,
    private val current: () -> Boolean = { true },
    private val request: suspend (String, JSONObject) -> JSONObject,
) {
    private var incomplete = false
    private var succeeded = false

    fun can(method: String): Boolean = method in workspaceScopes && current() && permits(method)

    private suspend fun checked(method: String, params: JSONObject): JSONObject {
        currentCoroutineContext().ensureActive()
        if (!can(method)) throw AccessUnavailable()
        val result = try {
            request(method, params)
        } catch (_: TimeoutCancellationException) {
            // A per-request deadline is recoverable. Propagate cancellation of the page itself.
            currentCoroutineContext().ensureActive()
            throw IncompletePage()
        }
        currentCoroutineContext().ensureActive()
        if (!can(method)) throw AccessUnavailable()
        if (result.opt("ok") == false || result.optJSONObject("error") != null) throw IncompletePage()
        if (result.markedPrivate()) {
            if (method == "question.get") throw QuestionChanged()
            throw IncompletePage()
        }
        succeeded = true
        return result
    }

    suspend fun read(method: String, params: JSONObject = JSONObject()): JSONObject {
        if (method == "question.resolve") throw AccessUnavailable()
        return checked(method, params)
    }

    suspend fun optional(method: String, params: JSONObject = JSONObject()): JSONObject? {
        if (!can(method)) return null
        return try {
            read(method, params)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            incomplete = true
            null
        }
    }

    fun forAgent(): JSONObject {
        if (profile.isBlank()) throw AccessUnavailable()
        return JSONObject().put("agentId", profile)
    }

    fun checkAgent(reply: JSONObject) {
        validPage(!reply.has("agentId") || reply.isNull("agentId") || reply.opt("agentId") == profile)
    }

    suspend fun load(link: ClawLink): ClawPage {
        if (!current()) throw AccessUnavailable()
        val page = link.fetch(this)
        currentCoroutineContext().ensureActive()
        if (!current()) throw AccessUnavailable()
        if (incomplete && !succeeded && page.blocks.none { it is ClawNext }) throw IncompletePage()
        return if (incomplete) page.copy(partial = true) else page
    }

    suspend fun answer(review: QuestionReview, choices: Map<String, List<String>>, now: () -> Long) {
        if (!can("question.list") || !can("question.get") || !can("question.resolve")) throw AccessUnavailable()
        val fresh = read("question.get", JSONObject().put("id", review.id))
        val parsed = verifiedQuestion(fresh, profile, now())
        if (parsed != review) throw QuestionChanged()
        if (!can("question.list") || !can("question.get") || !can("question.resolve")) throw AccessUnavailable()
        val params = review.answerParams(choices, now())
        try {
            val reply = checked("question.resolve", params)
            if (reply.opt("success") == false || reply.opt("resolved") == false ||
                reply.id("status")?.lowercase() in setOf("error", "failed", "pending", "expired", "rejected") ||
                (reply.has("id") && reply.opt("id") != review.id) ||
                (reply.has("error") && !reply.isNull("error"))) throw AnswerUnconfirmed()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // Delivery may have succeeded. Never automatically repeat an answer.
            throw AnswerUnconfirmed()
        }
    }
}
