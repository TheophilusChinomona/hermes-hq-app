package com.hqbot.android.cloud

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject

/** Implementations receive no generic URL, HTTP method, provider name or arbitrary tool from the UI. */
internal interface CloudSource {
    suspend fun saved(): Login?
    suspend fun signIn(previous: String?, other: Boolean): Login
    suspend fun signOut(login: String)
    suspend fun checkLogin(login: String)
    suspend fun read(login: String, selected: String?): CloudView
    suspend fun submit(preview: Preview, value: String, valid: () -> Boolean)
    suspend fun webapp(login: String, agent: Agent): String
}

internal class CloudPortal(
    owner: CloudOwner,
    vault: CloudVault,
    current: () -> Boolean,
    private val bind: suspend () -> CloudCallback,
    private val launch: (CloudLink) -> Boolean,
    private val wire: CloudWire = CloudHttp,
    private val now: () -> Long = System::currentTimeMillis,
) : CloudSource {
    init { checkCloud(!owner.demo, Issue.Missing) }

    private val auth = PortalAuth(owner.key, vault, wire, current, now)
    private val enabled = owner.mayChange
    private var initializedFor: String? = null
    private var session: String? = null
    private var sequence = 0

    private fun reset() {
        session = null
        initializedFor = null
    }

    override suspend fun saved() = auth.saved()?.login

    override suspend fun signIn(previous: String?, other: Boolean): Login {
        val next = auth.signIn(previous, other, bind, launch)
        reset()
        return next
    }

    override suspend fun signOut(login: String) {
        auth.forget(login)
        reset()
    }

    override suspend fun checkLogin(login: String) {
        auth.active(login)
    }

    private suspend fun post(
        login: String,
        method: String,
        params: JSONObject?,
        mutation: Boolean = false,
        valid: () -> Boolean = { true },
    ): JSONObject {
        val note = method == "notifications/initialized"
        val message = JSONObject().put("jsonrpc", "2.0").put("method", method)
        val id = if (note) null else ++sequence
        if (id != null) message.put("id", id)
        if (params != null) message.put("params", params)
        var record = auth.grant(login)
        var retried = false
        while (true) {
            val request = Request.Builder().url(RESOURCE)
                .post(message.asBody().sendOnce())
                .header("Accept", "application/json, text/event-stream")
                .header("Cache-Control", "no-store")
                .header("MCP-Protocol-Version", PROTOCOL)
                .header("Authorization", "Bearer " + record.access)
            session?.let { request.header("Mcp-Session-Id", it) }
            currentCoroutineContext().ensureActive()
            checkCloud(valid(), Issue.Expired)
            val reply = wire.send(request.build(), if (mutation) 330 else 60, RPC_REPLY, id)
            auth.active(login)
            when {
                reply.status == 401 && reply.wall -> fail(Issue.Offline)
                reply.status == 401 && !retried && !mutation -> {
                    retried = true
                    record = auth.grant(login, refused = record.access)
                    continue
                }
                reply.status == 401 -> fail(Issue.Access)
                reply.status == 403 -> fail(Issue.Denied)
                reply.status == 429 -> fail(Issue.Busy)
                reply.status == 404 -> {
                    reset()
                    fail(Issue.Offline)
                }
                !reply.ok -> fail(Issue.Offline)
            }
            reply.headers["Mcp-Session-Id"]?.let {
                session = printable(it, 1024) ?: fail(Issue.Invalid)
            }
            if (id == null) return JSONObject()
            val answer = withContext(Dispatchers.Default) {
                val obj = cloudJson(reply.body) as? JSONObject ?: fail(Issue.Invalid)
                // Do not let an echoed bearer or refresh credential enter an agent label.
                val privateValues = listOfNotNull(record.access, record.refresh, session).filter { it.length >= 8 }
                if (privateValues.any { reply.body.contains(it) }) fail(Issue.Invalid)
                obj
            }
            checkCloud(answer.rpcIdMatches(id))
            if (!answer.isNull("error")) fail(Issue.Denied)
            return answer.optJSONObject("result") ?: fail(Issue.Invalid)
        }
    }

    private suspend fun discover(login: String): Catalog {
        if (initializedFor != login) {
            reset()
            val params = JSONObject().put("protocolVersion", PROTOCOL)
                .put("capabilities", JSONObject())
                .put("clientInfo", JSONObject().put("name", "hermes-hq").put("version", "1"))
            val hello = post(login, "initialize", params)
            checkCloud(hello.opt("protocolVersion") == PROTOCOL, Issue.Missing)
            post(login, "notifications/initialized", null)
            initializedFor = login
        }
        val listing = post(login, "tools/list", JSONObject())
        return withContext(Dispatchers.Default) { parseCatalog(listing) }
    }

    private suspend fun call(
        login: String,
        tool: Tool,
        agent: Agent? = null,
        args: JSONObject = JSONObject(),
        valid: () -> Boolean = { true },
    ): Any? {
        checkCloud(initializedFor == login, Issue.Changed)
        val write = tool.name == "agent"
        val result = post(login, "tools/call", tool.params(agent, args), write, valid)
        if (result.flag("isError") == true) fail(Issue.Denied)
        val structured = result.first("structuredContent")
        val content = if (structured != null) structured else {
            val text = result.optJSONArray("content")?.members(128)?.filterIsInstance<JSONObject>()
                ?.filter { it.opt("type") == "text" || it.isNull("type") }
                ?.mapNotNull { it.opt("text") as? String }?.joinToString("\n")
            withContext(Dispatchers.Default) { text?.let(::cloudJson) }
        }
        if (content is JSONObject && (content.flag("ok") == false || content.flag("success") == false ||
                !content.isNull("error"))) fail(Issue.Denied)
        if (!write) checkCloud(content is JSONObject || content is JSONArray)
        return content
    }

    /** A price or linked channel list may be unavailable independently of the machine. */
    private suspend fun optional(login: String, tool: Tool?, agent: Agent, directory: Directory): Any? {
        if (tool == null || !tool.usableFor(agent, directory)) return null
        val reply = try {
            call(login, tool, agent)
        } catch (e: CloudFailure) {
            if (e.issue == Issue.Denied || e.issue == Issue.Invalid) return null
            throw e
        }
        if (reply is JSONObject) {
            val id = reply.identifier("agent_id", "agentId")
            if (id != null && id != agent.id) return null
            if (!reply.scope().agrees(agent.scope) || !reply.scope().agrees(directory.scope)) return null
        }
        return reply
    }

    override suspend fun read(login: String, selected: String?): CloudView {
        val catalog = discover(login)
        val listed = call(login, catalog.list)
        var directory = withContext(Dispatchers.Default) { directoryOf(listed) }
        checkCloud(directory.signedIn, Issue.Access)
        val target = directory.agent(selected)
        if (target != null && !directory.stale) {
            val agent = catalog.detail?.takeIf { it.usableFor(target, directory) }?.let {
                detailOf(call(login, it, target), target).also { detail ->
                    checkCloud(directory.scope.agrees(detail.scope), Issue.Changed)
                }
            } ?: target
            val spend = spendOf(optional(login, catalog.spend, agent, directory))
            val team = teamOf(optional(login, catalog.team, agent, directory))
            directory = directory.updating(agent.copy(spend = spend, team = team ?: agent.team))
        }
        val pending = auth.active(login).login.provision
        val next = if (pending == null || directory.stale) pending else {
            val listedAgent = directory.agents.singleOrNull(pending::matches)
            when {
                !pending.live(now()) -> null
                listedAgent == null -> pending
                listedAgent.ready || listedAgent.state in setOf(MachineState.Failed, MachineState.Deleted, MachineState.Stopped) -> null
                else -> pending.copy(id = listedAgent.id)
            }
        }
        if (pending != next) auth.mark(login, pending, next)
        return CloudView(login, directory, catalog, target?.id, next)
    }

    override suspend fun submit(preview: Preview, value: String, valid: () -> Boolean) {
        checkCloud(enabled, Issue.ReadOnly)
        val login = preview.login
        val tool = preview.form.tool ?: fail(Issue.Missing)
        checkCloud(tool.name == "agent" && tool.action == preview.change.action, Issue.Missing)
        val args = preview.arguments(value)
        val pending = if (preview.change == Change.Create) Provision(preview.name, now()) else null
        checkCloud(valid(), Issue.Expired)
        if (pending != null) auth.mark(login, null, pending)
        // A send can outlive the UI. Mark first, send exactly once, then require a fresh list.
        try {
            val result = call(login, tool, preview.agent, args, valid)
            if (pending != null && result != null) {
                val created = try {
                    directoryOf(result).agents.singleOrNull { it.name.equals(pending.name, true) }
                } catch (_: CloudFailure) { null }
                if (created != null) auth.mark(login, pending, pending.copy(id = created.id))
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: CloudFailure) {
            if (e.issue in setOf(Issue.Denied, Issue.Access, Issue.Busy, Issue.Expired)) {
                if (pending != null) auth.mark(login, pending, null)
                throw e
            }
            if (e.issue == Issue.Changed) throw e
            fail(Issue.Uncertain)
        } catch (_: Exception) {
            fail(Issue.Uncertain)
        }
    }

    override suspend fun webapp(login: String, agent: Agent): String {
        val base = dashboard(agent.address) ?: fail(Issue.DesktopUnavailable)
        checkCloud(agent.ready, Issue.Unready)
        checkLogin(login)
        // Intentionally unauthenticated. Only this explicit Desktop action touches the host.
        val request = Request.Builder().url("$base/api/status")
            .header("Accept", "application/json").header("Cache-Control", "no-store").build()
        val reply = wire.send(request, 8, SMALL_REPLY, null)
        checkLogin(login)
        if (reply.status == 401 || reply.status == 403) return desktopAddress(base, JSONObject())
        checkCloud(reply.status == 200, Issue.DesktopUnavailable)
        val status = cloudJson(reply.body) as? JSONObject ?: fail(Issue.DesktopUnavailable)
        return desktopAddress(base, status)
    }
}
