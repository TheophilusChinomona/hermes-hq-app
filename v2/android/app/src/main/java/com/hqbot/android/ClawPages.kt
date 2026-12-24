package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import com.hqbot.android.claw.ClawException
import com.hqbot.android.claw.ClawText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Only show pages backed by this connection's advertised RPCs and actual device grants. */
internal val clawSections = mapOf(
    "openclaw:workboard" to listOf("workboard.cards.list"),
    "openclaw:files" to listOf("agents.files.list", "agents.workspace.list"),
    "openclaw:questions" to listOf("question.list"),
    "openclaw:skills" to listOf("skills.status", "skills.search", "skills.library.list", "tools.catalog"),
    "openclaw:plugins" to listOf("plugins.list", "plugins.catalog.browse"),
    "openclaw:status" to listOf("health"),
    "openclaw:devices" to listOf("node.list", "device.pair.list", "node.pair.list"),
    "openclaw:channels" to listOf("channels.status"),
    "openclaw:jobs" to listOf("cron.list"),
    "openclaw:approvals" to listOf("exec.approval.list", "plugin.approval.list", "openclaw.approval.list")
)

internal fun clawAvailable(id: String, allowed: (String) -> Boolean) = when {
    id == "openclaw:live" && (allowed(com.hqbot.android.clawlive.BROWSER) ||
        allowed(com.hqbot.android.clawlive.DESKTOP) && allowed(com.hqbot.android.clawlive.RELEASE)) -> true
    id == "openclaw:custodian" && allowed(com.hqbot.android.clawpages.CARETAKER) -> true
    id in com.hqbot.android.clawinfo.infoMethods -> com.hqbot.android.clawinfo.infoMethods[id].orEmpty().any(allowed)
    id in com.hqbot.android.clawpages.workspaceMethods -> com.hqbot.android.clawpages.workspaceAvailable(id, allowed)
    id.startsWith("openclaw:") -> clawSections[id].orEmpty().any(allowed)
    id == "models" -> allowed("models.list")
    else -> true
}

internal data class ClawDetail(val name: String, val detail: String, val file: String? = null)

private fun JSONObject.flag(key: String, yes: String, no: String) = when (opt(key)) {
    true -> yes
    false -> no
    else -> ""
}

private val fileName = Regex("[A-Za-z0-9_.-]+\\.md", RegexOption.IGNORE_CASE)
private val privateLine = Regex(
    """(?im)^([^\r\n]{0,256}?(?:^|[\s"'{,;_-])(?:password|passwd|passphrase|(?:access|refresh|auth|session|device|bot|api|id)?token|pat|api[ _-]?key|client[ _-]?secret|private[ _-]?key|secret|authorization|cookie|setup[ _-]?code|view[ _-]?ticket)(?:[_-][A-Za-z0-9_-]{0,40})?\s*["']?\s*[:=])([^\r\n]+)"""
)
private val querySecret = Regex(
    """(?i)([?&#](?:openclaw_portal|access_token|refresh_token|id_token|auth_token|session_token|token|bt|ticket|api_key|apikey|key|secret|password|auth|jwt|code|sig|signature|x-amz-[\w-]+)=)[^&\s#"'<>)]*"""
)
internal fun maskFields(input: String): String = input
    .replace(privateLine) { it.groupValues[1] + " [hidden]" }
    .replace(querySecret) { it.groupValues[1] + "[hidden]" }
    .replace(Regex("""(?i)\b(?:sk-[A-Za-z0-9_-]{16,}|Bearer\s+\S+|gh[pousr]_[A-Za-z0-9_]{18,}|github_pat_[A-Za-z0-9_]{18,}|AIza[0-9A-Za-z_-]{20,}|xox[bpars]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+)"""), "[hidden]")
    .replace(Regex("""(?s)-----BEGIN [^-]*PRIVATE KEY-----.*?(?:-----END [^-]*PRIVATE KEY-----|$)"""), "[hidden]")

private fun JSONObject.expiryMs(): Long? {
    if (!has("expiresAtMs") || isNull("expiresAtMs")) return null
    return (opt("expiresAtMs") as? Number)?.toLong() ?: 0L
}

private fun matchesAgentScope(outer: JSONObject, inner: JSONObject?, profile: String): Boolean {
    val outerAgent = outer.text("agentId")
    val innerAgent = inner?.text("agentId").orEmpty()
    if (outerAgent.isNotEmpty() && innerAgent.isNotEmpty() && outerAgent != innerAgent) return false
    val outerSid = outer.text("sessionKey")
    val innerSid = inner?.text("sessionKey").orEmpty()
    if (outerSid.isNotEmpty() && innerSid.isNotEmpty() && outerSid != innerSid) return false
    if (profile.isNotBlank()) {
        val agent = innerAgent.ifEmpty { outerAgent }
        val sid = innerSid.ifEmpty { outerSid }
        if (agent.isNotEmpty() && agent != profile) return false
        if (sid.startsWith("agent:") && !sid.startsWith("agent:$profile:")) return false
    }
    return true
}

internal fun clawDetails(method: String, data: JSONObject, profile: String = "", now: Long = timeNow()): List<ClawDetail> {
    fun line(vararg values: String) = values.filter { it.isNotBlank() }.joinToString(" · ")
    fun dataRows(key: String) = data.rows(key).ifEmpty { data.rows("items") }.take(500)
    val rows = when (method) {
        "workboard.cards.list" -> dataRows("cards").map {
            ClawDetail(it.text("title"), line(it.text("status"), it.text("priority"), it.text("description")))
        }
        "agents.files.list" -> dataRows("files").mapNotNull {
            val name = it.text("name")
            if (!fileName.matches(name)) return@mapNotNull null
            if (it.optBoolean("missing")) ClawDetail(name, "Missing")
            else ClawDetail(name, if (it.has("size")) it.optLong("size").toString() + " bytes" else "", name)
        }
        "memory.search" -> dataRows("results").mapNotNull {
            if (ClawText.hidden(it)) return@mapNotNull null
            val snippet = if (ClawText.projected(it)) ClawText.text(it) else it.text("snippet")
            if (snippet.isBlank()) return@mapNotNull null
            ClawDetail(it.text("path").ifEmpty { "Memory" }, snippet)
        }
        "usage.status" -> dataRows("providers").map { p ->
            val limits = p.rows("windows").filter { it.has("usedPercent") }.joinToString("\n") {
                it.text("label") + " · " + it.text("usedPercent") + "% used"
            }
            ClawDetail(p.text("displayName", "provider"), line(p.text("plan"), limits))
        }
        "usage.cost" -> dataRows("daily").map {
            ClawDetail(it.text("date", "day"), line(it.text("totalTokens").let { n -> if (n.isEmpty()) "" else "$n tokens" },
                it.text("totalCost").let { n -> if (n.isEmpty()) "" else "Estimated cost $n" }))
        }
        "skills.status" -> dataRows("skills").map {
            ClawDetail(it.text("name"), line(it.flag("disabled", "Disabled", "Enabled"),
                it.flag("eligible", "Ready", "Missing requirements"), it.text("description")))
        }
        "plugins.list" -> dataRows("plugins").filterNot { it.opt("installed") == false }.map {
            ClawDetail(it.text("name", "id"), line(it.text("version"), it.text("status"), it.text("description")))
        }
        "health" -> listOf(ClawDetail("Gateway", line(data.flag("ok", "Healthy", "Check gateway"), data.text("version")))) +
            dataRows("agents").map { ClawDetail(it.text("name", "agentId"), it.flag("isDefault", "Default agent", "")) }
        "node.list" -> dataRows("nodes").map {
            ClawDetail(it.text("displayName", "nodeId"), line(it.text("platform"), it.text("version"), it.flag("connected", "Connected", "Offline")))
        }
        "channels.status" -> {
            val channels = data.child("channelAccounts")
            channels.keys().asSequence().flatMap { name ->
                channels.rows(name).map { account ->
                    ClawDetail(line(name, account.text("name", "accountId")), line(account.flag("configured", "Configured", "Setup needed"),
                        account.flag("running", "Running", "Stopped"), account.flag("connected", "Connected", "Offline")))
                }
            }.toList()
        }
        "cron.list" -> dataRows("jobs").map {
            val schedule = it.child("schedule")
            ClawDetail(it.text("name", "id"), line(it.text("agentId"), it.flag("enabled", "Enabled", "Paused"),
                schedule.text("expr", "at", "kind"), schedule.text("tz"), it.child("state").text("lastStatus")))
        }
        "question.list" -> dataRows("questions").filter { outer ->
            val inner = outer.optJSONObject("question")
            val row = inner ?: outer
            val statuses = listOf(outer.text("status"), row.text("status")).filter { it.isNotEmpty() }.map { it.lowercase() }
            val expiry = listOfNotNull(outer.expiryMs(), inner?.expiryMs()).minOrNull()
            statuses.all { it == "pending" } && (expiry == null || expiry > now) && matchesAgentScope(outer, inner, profile)
        }.flatMap { outer ->
            val group = outer.optJSONObject("question") ?: outer
            group.rows("questions").map {
                ClawDetail(it.text("question"), line(it.flag("isSecret", "Private answer", ""), "Respond in OpenClaw"))
            }
        }
        "exec.approval.list", "plugin.approval.list", "openclaw.approval.list" ->
            dataRows("approvals").ifEmpty { data.rows("requests") }.ifEmpty { data.rows("pending") }.filter { outer ->
                val inner = outer.optJSONObject("request")
                val statuses = listOfNotNull(outer.text("status"), inner?.text("status")).filter { it.isNotEmpty() }.map { it.lowercase() }
                val expiry = listOfNotNull(outer.expiryMs(), inner?.expiryMs()).minOrNull()
                statuses.all { it == "pending" || it == "open" } && (expiry == null || expiry > now) &&
                    matchesAgentScope(outer, inner, profile)
            }.map { outer ->
                val request = outer.optJSONObject("request") ?: outer
                val command = request.text("commandText", "commandPreview", "command")
                    .ifEmpty { outer.text("commandText", "commandPreview", "command") }
                val title = request.text("name", "title", "toolName").ifEmpty { command }.ifBlank { "Pending approval" }
                val agent = request.text("agentId").ifEmpty { outer.text("agentId") }
                val session = request.text("sessionKey").ifEmpty { outer.text("sessionKey") }
                val scope = line(
                    if (agent.isNotEmpty()) "Agent $agent" else if (session.isEmpty()) "Gateway-wide" else "",
                    session,
                    request.text("host", "nodeId").ifEmpty { outer.text("host", "nodeId") },
                    request.text("cwd").ifEmpty { outer.text("cwd") },
                )
                val desc = request.text("description", "reason", "path").ifEmpty { outer.text("description", "reason", "path") }
                val detail = listOf(
                    if (command != title) command else "",
                    if (desc != title) desc else "",
                    scope,
                    "Respond in OpenClaw",
                ).filter(String::isNotEmpty).distinct().joinToString("\n")
                ClawDetail(title, detail)
            }
        else -> emptyList()
    }
    return rows.filter { it.name.isNotBlank() }.map { it.copy(name = maskFields(it.name), detail = maskFields(it.detail)) }
}

internal suspend fun loadClawSections(
    available: List<String>,
    profile: String,
    query: String = "",
    rpc: suspend (String, JSONObject) -> JSONObject,
): List<ClawDetail> {
    if (available.isEmpty()) throw statusError(403)
    var lastError: Exception? = null
    var succeeded = false
    val rows = mutableListOf<ClawDetail>()
    for (method in available) {
        val params = when (method) {
            "channels.status" -> obj("probe" to false)
            "agents.files.list", "skills.status" -> obj("agentId" to profile)
            "memory.search" -> obj("agentId" to profile, "query" to query, "maxResults" to 30)
            "cron.list" -> obj("includeDisabled" to true)
            else -> JSONObject()
        }
        try {
            rows += clawDetails(method, rpc(method, params), profile)
            succeeded = true
        } catch (e: CancellationException) {
            if (e !is TimeoutCancellationException) throw e
            lastError = e
        } catch (e: ClawException) {
            if (e.code in setOf("NOT_CONNECTED", "CONNECTION_LOST", "UNAUTHORIZED")) throw e
            lastError = e
        } catch (e: Exception) {
            lastError = e
        }
    }
    if (!succeeded && lastError != null) throw lastError
    return rows
}

@Composable internal fun ClawPage(m: HqModel, api: ClawGateway, route: String) {
    val scope = rememberCoroutineScope()
    var input by remember { mutableStateOf("") }
    var term by remember { mutableStateOf("") }
    var detail by remember { mutableStateOf<ClawDetail?>(null) }
    var fetching by remember { mutableStateOf(false) }
    val memory = route == "openclaw:memory"
    val gatewayWide = route in setOf("openclaw:status", "openclaw:devices", "openclaw:channels", "openclaw:plugins")
    val available = clawSections[route].orEmpty().filter(api::can)
    Column {
        Box(Modifier.weight(1f)) {
            if (memory && term.isBlank()) EmptyState("Search memory", "Find matching notes for this OpenClaw agent.")
            else Remote(route, api, term, read = {
                loadClawSections(available, api.profile, term, api::rpc)
            }) { result, refresh ->
                val rows = if (memory) result else result.filter { (it.name + " " + it.detail).contains(input.trim(), true) }
                LazyColumn(Modifier.fillMaxSize()) {
                    item {
                        Section(if (gatewayWide) "OpenClaw Gateway" else "OpenClaw · " + (m.bot?.name ?: api.profile)) {
                            ActionIcon("Refresh", Icons.Rounded.Refresh, refresh)
                        }
                    }
                    if (rows.isEmpty()) item {
                        EmptyState("Nothing to show", if (input.isBlank()) "There are no entries for this gateway." else "Try a different search.")
                    }
                    items(rows) { row ->
                        val file = row.file
                        val open = file != null && api.can("agents.files.get")
                        LinkRow(row.name.take(160), detail = row.detail.take(180), onClick = if (!open && row.detail.length <= 180 && row.name.length <= 160) null else ({
                            if (!open) detail = row
                            else if (!fetching) {
                                fetching = true
                                scope.launch {
                                    try {
                                        val body = api.rpc("agents.files.get", obj("agentId" to api.profile, "name" to file))
                                        val content = body.optJSONObject("file") ?: body
                                        if ((content.has("name") && content.text("name") != file) || content.opt("content") !is String)
                                            throw GatewayError("This file changed. Refresh the list.")
                                        detail = row.copy(detail = maskFields(content.getString("content")))
                                    } catch (e: Exception) { m.warn(e) }
                                    finally { fetching = false }
                                }
                            }
                        }))
                    }
                }
            }
        }
        if (fetching) LinearProgressIndicator(Modifier.fillMaxWidth())
        SearchField(input, if (memory) "Search agent memory" else "Filter results", { input = it }) {
            if (memory) ActionIcon("Search", Icons.Rounded.Search) { term = input.trim() }
        }
    }
    detail?.let { Document(it.name, it.detail, { detail = null }) }
}
