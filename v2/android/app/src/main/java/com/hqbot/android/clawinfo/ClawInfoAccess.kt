package com.hqbot.android.clawinfo

import com.hqbot.android.HqApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

internal const val MEMORY = "openclaw:memory"
internal const val ACTIVITY = "openclaw:activity"
internal const val CONFIG = "openclaw:config"
internal const val SECRETS = "openclaw:secrets"
internal const val DEBUG = "openclaw:debug"

/**
 * Only named, read-only operations are representable. Scopes describe requirements for the
 * host's existing grants, never scopes to request. Session reads follow OpenClawFrame's
 * sessionReadMethods, which does not include sessions.usage. HQ's configuration editor
 * requires admin for the schema. The config snapshot is also used by read-only Labs and MCP.
 */
internal enum class InfoRead(
    val method: String,
    val route: String,
    val scope: String = "operator.read",
    val opensPage: Boolean = true,
) {
    MemoryStatus("doctor.memory.status", MEMORY),
    MemorySearch("memory.search", MEMORY),
    MemoryGet("memory.get", MEMORY, opensPage = false),
    MemoryFile("agents.workspace.get", MEMORY, opensPage = false),
    WikiOverview("wiki.overview", MEMORY),
    WikiSearch("wiki.search", MEMORY),
    WikiInsights("wiki.importInsights", MEMORY),
    WikiStatus("wiki.status", MEMORY),
    WikiHistory("wiki.importRuns", MEMORY),
    WikiGet("wiki.get", MEMORY, opensPage = false),
    Plugins("plugins.list", MEMORY, opensPage = false),
    Sessions("sessions.list", ACTIVITY, "operator.sessions.read"),
    ProviderUsage("usage.status", ACTIVITY),
    Usage("sessions.usage", ACTIVITY),
    Cost("usage.cost", ACTIVITY),
    Audit("audit.activity.list", ACTIVITY),
    LegacyAudit("audit.list", ACTIVITY),
    Suggestions("taskSuggestions.list", ACTIVITY),
    Run("audit.run.inspect", ACTIVITY, opensPage = false),
    Artifacts("artifacts.list", ACTIVITY, opensPage = false),
    Config("config.get", CONFIG),
    Schema("config.schema", CONFIG, "operator.admin"),
    Store("secrets.store.list", SECRETS, "operator.admin"),
    Health("health", DEBUG),
    Status("status", DEBUG),
    System("system.info", DEBUG),
    Presence("system-presence", DEBUG),
    Models("models.list", DEBUG, "operator.sessions.read"),
    Commands("commands.list", DEBUG),
    LogCounts("logs.tail", DEBUG);

    fun belongsTo(page: String): Boolean = route == page || (this == Config && page == MEMORY)
}

/** Alternatives, not a list of requirements. Source readers alone cannot open a page. */
internal val infoMethods: Map<String, List<String>> = InfoRead.entries
    .filter { it.opensPage }.groupBy({ it.route }, { it.method })

internal val infoScopes: Map<String, String> = InfoRead.entries.associate { it.method to it.scope }

internal enum class InfoTab(val label: String, vararg val reads: InfoRead) {
    Overview("Overview", InfoRead.MemoryStatus),
    Memories("Memories", InfoRead.MemorySearch),
    Pages("Pages", InfoRead.WikiOverview),
    Insights("Insights", InfoRead.WikiInsights),
    WikiSearch("Search wiki", InfoRead.WikiSearch),
    Vault("Vault", InfoRead.WikiStatus, InfoRead.WikiHistory),
    MemorySettings("Settings", InfoRead.Plugins, InfoRead.Config),
    Sessions("Sessions", InfoRead.Sessions),
    Usage("Usage", InfoRead.ProviderUsage, InfoRead.Usage, InfoRead.Cost),
    Audit("Audit", InfoRead.Audit, InfoRead.LegacyAudit),
    Suggestions("Tasks", InfoRead.Suggestions),
    Configuration("Settings", InfoRead.Config, InfoRead.Schema),
    Entries("Entries", InfoRead.Store),
    Snapshots("Snapshots", InfoRead.Health, InfoRead.Status, InfoRead.System, InfoRead.Presence),
    Catalog("Catalog", InfoRead.Models, InfoRead.Commands),
    Logs("Logs", InfoRead.LogCounts);

    val wiki: Boolean get() = this == Pages || this == Insights || this == WikiSearch || this == Vault
    val remoteSearch: Boolean get() = this == Memories || this == WikiSearch
}

/** Everything retained by a page, including reviews and search state, is keyed by this snapshot. */
internal data class InfoAccess(
    val route: String,
    val account: String,
    val profile: String,
    val demo: Boolean,
    val allowed: Set<InfoRead>,
) {
    fun matches(api: HqApi): Boolean =
        api.accountId == account && api.profile == profile && api.demo == demo

    fun permits(read: InfoRead): Boolean = read.belongsTo(route) && read in allowed

    val available: Boolean get() = account.isNotBlank() && profile.isNotBlank() &&
        allowed.any { it.route == route && it.opensPage }

    val tabs: List<InfoTab> get() = if (!available) emptyList() else InfoTab.entries.filter { tab ->
        when (tab) {
            InfoTab.Configuration -> route == CONFIG
            InfoTab.MemorySettings -> route == MEMORY
            else -> true
        } && tab.reads.any(::permits)
    }

    companion object {
        fun snapshot(route: String, api: HqApi, can: (String) -> Boolean): InfoAccess {
            val allowed = InfoRead.entries.filterTo(linkedSetOf()) { it.belongsTo(route) && can(it.method) }
            return InfoAccess(route, api.accountId, api.profile, api.demo, allowed)
        }
    }
}

internal enum class InfoProblem(val description: String) {
    Access("This information is unavailable for the current Bot and gateway."),
    Shape("OpenClaw returned incomplete information. Try refreshing."),
    Offline("Couldn’t load this information. Check the connection and try again."),
    Timeout("OpenClaw took too long to respond. Try again."),
    Unsupported("This gateway doesn’t offer this view."),
    Params("This gateway couldn’t use these filters. Try another selection."),
    Rebuilding("The gateway is rebuilding the wiki. Refresh when it’s ready."),
    Compile("The gateway needs to compile this wiki before it can be read."),
    Unavailable("This item is no longer available. Go back and refresh the list."),
    Withheld("This content is hidden because it may contain private information."),
    Search("Enter a short search without private information."),
    Score("Enter a nonnegative minimum score or leave it blank."),
}

internal class InfoFailure(val problem: InfoProblem) : Exception()

internal fun requireInfo(condition: Boolean, problem: InfoProblem = InfoProblem.Shape) {
    if (!condition) throw InfoFailure(problem)
}

// Never show gateway errors. Accept only protocol codes and the transport's fixed local error
// sentences. HqApi exposes Exception, so mapping these also keeps the page independent of a client.
private fun codeProblem(code: Any?): InfoProblem? = when (code) {
    "UNKNOWN_METHOD", "METHOD_NOT_FOUND", -32601,
    "This OpenClaw gateway doesn’t support that action." -> InfoProblem.Unsupported
    "INVALID_REQUEST", "INVALID_PARAMS", -32602,
    "OpenClaw couldn’t accept this request." -> InfoProblem.Params
    "FORBIDDEN", "MISSING_SCOPE", "UNAUTHORIZED", "OPERATOR_ACCESS_DENIED", "AUTH_SCOPE_MISMATCH",
    "Check this device’s chat permissions in OpenClaw." -> InfoProblem.Access
    "WIKI_REBUILDING", "rebuilding" -> InfoProblem.Rebuilding
    "WIKI_COMPILE_REQUIRED", "compile-required" -> InfoProblem.Compile
    "NOT_FOUND", "not_found" -> InfoProblem.Unavailable
    else -> null
}

internal fun infoProblem(error: Exception): InfoProblem = when (error) {
    is InfoFailure -> error.problem
    is TimeoutCancellationException -> InfoProblem.Timeout
    else -> codeProblem(error.message) ?: InfoProblem.Offline
}

/**
 * One reader per load. Both access and the selected account are rechecked on every request
 * and on return, including optional sections, pagination and protocol fallback. A page can
 * survive one unavailable section, but never publish after its owner or grants change.
 */
internal class InfoReader(
    val access: InfoAccess,
    private val current: () -> Boolean,
    private val can: (String) -> Boolean,
    private val rpc: suspend (String, JSONObject) -> JSONObject,
) {
    val profile get() = access.profile
    private val completed = mutableSetOf<InfoRead>()
    private var partialFailure: InfoProblem? = null

    fun allows(read: InfoRead): Boolean = access.available && access.permits(read) && current() && can(read.method)

    fun verify() {
        requireInfo(current() && access.available && completed.all(::allows), InfoProblem.Access)
    }

    fun agent(): JSONObject = fields("agentId" to profile)

    private fun checkRequest(read: InfoRead, params: JSONObject) {
        requireInfo(allows(read), InfoProblem.Access)
        val agentRead = read in agentReads
        if (agentRead) requireInfo(params.opt("agentId") == profile, InfoProblem.Access)
        val names = parameterNames[read].orEmpty()
        requireInfo(params.keys().asSequence().all { key ->
            key in names || (key == "agentId" && agentRead)
        }, InfoProblem.Access)
        val safeProbe = if (read == InfoRead.Health) params.opt("probe") == false else !params.has("probe")
        requireInfo(safeProbe, InfoProblem.Access)
        if (read == InfoRead.Commands) requireInfo(params.opt("includeArgs") == false, InfoProblem.Access)
        if (read == InfoRead.MemoryFile) {
            requireInfo(memoryPath(params.opt("path") as? String) != null, InfoProblem.Access)
        }
        if (read == InfoRead.LogCounts) {
            requireInfo(params.opt("limit") == LOG_LIMIT && params.opt("maxBytes") == LOG_BYTES &&
                params.length() == 2, InfoProblem.Access)
        }
    }

    suspend fun read(read: InfoRead, params: JSONObject = JSONObject()): JSONObject {
        currentCoroutineContext().ensureActive()
        checkRequest(read, params)
        val result = try {
            withTimeout(if (read.method.startsWith("wiki.")) 55_000L else 30_000L) {
                checkRequest(read, params)
                rpc(read.method, params)
            }
        } catch (_: TimeoutCancellationException) {
            currentCoroutineContext().ensureActive()
            throw InfoFailure(InfoProblem.Timeout)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            currentCoroutineContext().ensureActive()
            requireInfo(allows(read), InfoProblem.Access)
            throw InfoFailure(infoProblem(error))
        }
        currentCoroutineContext().ensureActive()
        requireInfo(allows(read) && result.matchesAgent(profile), InfoProblem.Access)
        requireInfo(!result.isPrivateInfo(), InfoProblem.Withheld)
        val error = result.optJSONObject("error")
        val health = read == InfoRead.Health
        val domainError = health || read == InfoRead.MemoryStatus
        if (error != null || (!domainError && !result.isNull("error")) ||
            (!health && (result.opt("ok") == false || result.opt("success") == false))
        ) {
            val detail = error?.optJSONObject("data") ?: error?.optJSONObject("details")
            throw InfoFailure(codeProblem(detail?.opt("state")) ?: codeProblem(detail?.opt("code"))
                ?: codeProblem(error?.opt("code"))
                ?: codeProblem(result.opt("code")) ?: codeProblem(result.opt("error")) ?: InfoProblem.Offline)
        }
        if (read == InfoRead.WikiOverview || read == InfoRead.WikiInsights) {
            codeProblem(result.opt("state"))?.let { throw InfoFailure(it) }
        }
        completed += read
        return result
    }

    suspend fun <T : Any> optional(
        read: InfoRead,
        params: JSONObject = JSONObject(),
        project: (JSONObject) -> T,
    ): T? {
        if (!access.permits(read)) return null
        return try {
            project(this.read(read, params))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            val problem = infoProblem(error)
            if (problem == InfoProblem.Access || !allows(read)) throw InfoFailure(InfoProblem.Access)
            partialFailure = partialFailure ?: problem
            null
        }
    }

    suspend fun load(request: InfoRequest): InfoPage {
        currentCoroutineContext().ensureActive()
        verify()
        val page = when (request) {
            is InfoRequest.Root -> {
                requireInfo(request.tab in access.tabs, InfoProblem.Access)
                val options = request.options
                when (request.tab) {
                    InfoTab.Overview -> memoryOverview()
                    InfoTab.Memories -> memoryResults(options)
                    InfoTab.Pages -> wikiPages(insights = false)
                    InfoTab.Insights -> wikiPages(insights = true)
                    InfoTab.WikiSearch -> wikiResults(options)
                    InfoTab.Vault -> wikiVault()
                    InfoTab.MemorySettings -> memorySettings()
                    InfoTab.Sessions -> sessionActivity(options)
                    InfoTab.Usage -> usageReport(options)
                    InfoTab.Audit -> auditHistory(options)
                    InfoTab.Suggestions -> taskSuggestions()
                    InfoTab.Configuration -> configuration()
                    InfoTab.Entries -> storeMetadata()
                    InfoTab.Snapshots -> debugSnapshots()
                    InfoTab.Catalog -> debugCatalog()
                    InfoTab.Logs -> logSummary(options)
                }
            }
            is InfoRequest.Source -> memorySource(request)
            is InfoRequest.Wiki -> wikiDocument(request)
            is InfoRequest.Run -> runSummary(request)
            is InfoRequest.Files -> artifactList(request)
            is InfoRequest.Local -> request.page
        }
        currentCoroutineContext().ensureActive()
        verify()
        val failure = partialFailure ?: return page
        if (page.groups.isEmpty() && page.stats.isEmpty()) throw InfoFailure(failure)
        return page.copy(notices = page.notices + "Some information is unavailable. Refresh to try again.")
    }

    private companion object {
        // Agent ID is checked separately. Anything absent here accepts no other parameters.
        val parameterNames = mapOf(
            InfoRead.MemorySearch to setOf("query", "maxResults", "minScore", "version", "sources"),
            InfoRead.MemoryGet to setOf("reference", "from", "lines"),
            InfoRead.MemoryFile to setOf("path"),
            InfoRead.WikiSearch to setOf("query", "maxResults", "corpus", "backend"),
            InfoRead.WikiHistory to setOf("limit"),
            InfoRead.WikiGet to setOf("lookup", "fromLine", "lineCount"),
            InfoRead.Sessions to setOf("rowMode", "archived", "includeDerivedTitles", "includeActivitySummary",
                "sortBy", "limit", "excludeSubagents", "activeMinutes", "involvingMe", "activityPulseBoundaries"),
            InfoRead.Usage to setOf("limit", "mode", "timeZone", "startDate", "endDate", "range"),
            InfoRead.Cost to setOf("days"),
            InfoRead.Audit to setOf("kind", "status", "cursor", "limit"),
            InfoRead.LegacyAudit to setOf("kind", "status", "cursor", "limit"),
            InfoRead.Run to setOf("runId", "decisionLimit", "executionLimit", "decisionCursor", "executionCursor"),
            InfoRead.Artifacts to setOf("sessionKey", "type", "limit", "cursor"),
            InfoRead.Health to setOf("probe"),
            InfoRead.Commands to setOf("includeArgs"),
            InfoRead.LogCounts to setOf("limit", "maxBytes"),
        )

        val agentReads = setOf(
            InfoRead.MemoryStatus, InfoRead.MemorySearch, InfoRead.MemoryGet, InfoRead.MemoryFile,
            InfoRead.WikiOverview, InfoRead.WikiSearch, InfoRead.WikiInsights, InfoRead.WikiStatus,
            InfoRead.WikiHistory, InfoRead.WikiGet, InfoRead.Sessions, InfoRead.Usage,
            InfoRead.Cost, InfoRead.Artifacts,
        )
    }
}
