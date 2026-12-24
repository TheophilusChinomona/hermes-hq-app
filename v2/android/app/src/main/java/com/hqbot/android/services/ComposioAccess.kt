package com.hqbot.android.services

import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject

internal const val PROJECT_KEY = "COMPOSIO_API_KEY"
private const val RECORD = "dispatch-composio"
private const val SESSIONS = "/api/v3.1/tool_router/session"

internal fun trustedComposio(link: String): Boolean {
    val uri = httpsLink(link) ?: return false
    val host = uri.host.lowercase()
    return (host == "composio.dev" || host.endsWith(".composio.dev")) && uri.port in listOf(-1, 443)
}
internal fun composioSessionId(link: String): String? {
    if (!trustedComposio(link)) return null
    val uri = httpsLink(link) ?: return null
    if (uri.rawQuery != null || uri.rawFragment != null) return null
    return Regex("/(?:api/)?tool_router/(?:v[0-9]+/)?([A-Za-z0-9_][A-Za-z0-9_.-]{0,199})/mcp/?")
        .matchEntire(uri.rawPath)?.groupValues?.get(1)
}
internal data class ProjectRecord(val user: String, val session: String, val allBots: Boolean) {
    fun wire() = obj("userId" to user, "sessionId" to session, "allBots" to allBots)
}
internal data class GatewayProject(
    val record: ProjectRecord?, val revision: Long?, val installation: String, val profiles: List<String>,
)
internal data class VerifiedProject(val record: ProjectRecord, val mcp: String, val multi: Boolean)
internal data class BotGrant(val bot: String, val state: String, val revision: String = "")
internal data class ComposioApp(
    val slug: String, val name: String, val description: String, val status: String, val noAuth: Boolean, val custom: Boolean,
) {
    val issue get() = status in setOf("EXPIRED", "INACTIVE")
    val connected get() = issue || status == "ACTIVE"
}
internal data class ToolkitPage(val items: List<ComposioApp>, val next: String)
internal data class LinkedAccount(val id: String, val alias: String, val state: String, val date: String)
internal class AppLink(val url: String, val account: String, val expires: Long)
internal fun projectFrom(value: JSONObject): GatewayProject {
    val profiles = value.rows(if (value.has("profiles")) "profiles" else "items", true)
    val home = profiles.singleOrNull { it.id("name") == "default" }
        ?: problem("The gateway didn’t return its default Bot. Check your gateway account.")
    val meta = home.nested("ui_meta")
    val record = if (meta.isNull(RECORD)) null else {
        val stored = meta.nested(RECORD)
        val user = stored.id("userId")
        val session = stored.id("sessionId")
        insist(simpleName(user) && simpleName(session), "The gateway has an incomplete Composio project. Review it on the host.")
        ProjectRecord(user, session, stored.flag("allBots"))
    }
    val revisions = home.optJSONObject("ui_meta_revisions")
    val revision = revisions?.let { if (it.has(RECORD)) (it.opt(RECORD) as? Number)?.toLong() ?: problem(CHANGED) else 0L }
    return GatewayProject(record, revision, value.id("install_id"), profiles.map { it.id("name") }.filter(::botId).distinct().sorted())
}
internal fun verifiedProject(answer: JSONObject, user: String, known: ProjectRecord?): VerifiedProject {
    val session = answer.id("session_id").ifEmpty { answer.id("id") }
    val config = answer.nested("config")
    val owner = config.id("user_id").ifEmpty { answer.id("user_id") }
    val mcp = answer.nested("mcp").raw("url")
    insist(simpleName(session) && simpleName(user) && (owner.isEmpty() || user == owner) && composioSessionId(mcp) == session &&
        (known == null || (session == known.session && user == known.user)),
        "The session doesn’t match this gateway’s Composio project.")
    val multi = config.nested("multi_account").opt("enable") as? Boolean
        ?: answer.nested("multi_account").opt("enable") as? Boolean ?: (known == null)
    return VerifiedProject(ProjectRecord(user, session, known?.allBots ?: false), mcp, multi)
}
internal fun parseToolkit(value: JSONObject): ComposioApp? {
    val slug = value.id("slug").takeIf(::simpleName) ?: return null
    val meta = value.nested("meta")
    val state = value.nested("connected_account").text("status").uppercase()
    val noAuth = value.flag("is_no_auth") || value.flag("no_auth") || meta.flag("isNoAuth")
    val schemes = value.strings("auth_schemes")
    val custom = !noAuth && state.isBlank() && schemes.isNotEmpty() && schemes.all { it == "OAUTH1" || it == "OAUTH2" } &&
        value.optJSONArray("composio_managed_auth_schemes")?.length() == 0
    return ComposioApp(slug, value.text("name").ifEmpty { human(slug) }, meta.text("description"), state, noAuth, custom)
}

/** No reveal route, keystore copy, background reconciliation or automatic Bot grants.
 * A key is held only for the current in-memory browser and wiped when it closes. */
internal class ComposioAccess(private val gateway: ServiceGateway) {
    private var transientKey: CharArray? = null
    private var project: VerifiedProject? = null
    private var installId: String? = null
    private var generation = 0

    fun close() {
        generation++
        transientKey?.fill('\u0000')
        transientKey = null
        project = null
        installId = null
    }

    suspend fun snapshot(): GatewayProject = projectFrom(gateway.rpc("profiles.list", obj("include_sessions" to false)))

    fun linked(state: GatewayProject) = gateway.demo || (transientKey != null && installId == state.installation &&
        project?.record?.session == state.record?.session && project?.record?.user == state.record?.user)

    fun multi() = gateway.demo || project?.multi == true

    private suspend fun same(state: GatewayProject, needsLink: Boolean = true) {
        insist(snapshot() == state && (!needsLink || linked(state)), "The Composio project changed. Close it and refresh before continuing.")
    }

    private suspend fun send(path: String, method: String = "GET", body: JSONObject? = null, key: String? = null): JSONObject {
        gateway.checkScope()
        insist(!gateway.demo)
        val epoch = generation
        val supplied = key ?: transientKey?.let { String(it) } ?: problem("Enter the project key to continue.")
        insist(Regex("[A-Za-z0-9_.-]{8,256}").matches(supplied), "Enter the API key from your Composio project.")
        val result = try {
            publisherRequest(COMPOSIO_HOST, path, method, supplied, body) { input ->
                val raw = input.limitedText(4 * 1024 * 1024)
                if (raw.isBlank()) obj() else JSONObject(raw.replace(supplied, "[private]"))
            }
        } catch (e: CancellationException) { throw e }
        catch (e: ServiceProblem) { throw e }
        catch (_: Exception) { problem("Couldn’t reach Composio. Check your connection and project access.") }
        currentCoroutineContext().ensureActive()
        gateway.checkScope()
        insist(generation == epoch, CHANGED)
        return result
    }

    private suspend fun write(before: GatewayProject, record: ProjectRecord?): GatewayProject {
        same(before, false)
        val body = obj("name" to "default", "ui_meta" to obj(RECORD to (record?.wire() ?: JSONObject.NULL)))
        if (before.revision != null) body.put("ui_meta_expected_revisions", obj(RECORD to before.revision))
        val result = gateway.rpc("profiles.configure", body)
        insist(result.nested("applied").flag("ui_meta"), UNCONFIRMED)
        val after = snapshot()
        insist(after.installation == before.installation && after.record == record, UNCONFIRMED)
        return after
    }

    suspend fun verify(state: GatewayProject, key: String) {
        insist(!gateway.demo)
        same(state, false)
        val known = state.record
        val user = known?.user ?: "dispatch-" + UUID.randomUUID().toString().replace("-", "").take(12)
        val result = if (known != null) send("$SESSIONS/${segment(known.session)}", key = key)
            else send(SESSIONS, "POST", obj("user_id" to user, "manage_connections" to obj("enable" to true),
                "multi_account" to obj("enable" to true, "max_accounts_per_toolkit" to 5, "require_explicit_selection" to false)), key)
        val verified = verifiedProject(result, user, known)
        same(state, false)
        if (known == null) write(state, verified.record)
        close()
        transientKey = key.toCharArray()
        project = verified
        installId = state.installation
    }

    private suspend fun grant(bot: String, state: GatewayProject): BotGrant {
        if (bot !in gateway.profiles) return BotGrant(bot, "unavailable")
        val servers = gateway.servers(bot).filter { it.name == "composio" }
        val server = servers.singleOrNull()
        val status = when {
            servers.isEmpty() -> "off"
            server == null || state.record == null || !server.editable || server.source != "config" ||
                server.composioSession != state.record.session -> "conflict"
            !server.enabled -> "disabled"
            else -> "on"
        }
        return BotGrant(bot, status, server?.revision.orEmpty())
    }

    suspend fun grants(state: GatewayProject): List<BotGrant> {
        same(state, false)
        if (gateway.demo) return gateway.fiction!!.grants(state.profiles)
        return state.profiles.map { bot -> optionalRead { grant(bot, state) } ?: BotGrant(bot, "unavailable") }
    }

    suspend fun turnOffFuture(state: GatewayProject) {
        val before = state.record ?: problem(CHANGED)
        insist(before.allBots)
        write(state, before.copy(allBots = false))
    }

    suspend fun unlink(state: GatewayProject) {
        insist(state.record != null && !state.record.allBots && grants(state).all { it.state == "off" },
            "Revoke every Bot’s access and resolve unavailable servers first.")
        write(state, null)
        close()
    }

    suspend fun changeAccess(state: GatewayProject, before: BotGrant, allow: Boolean) {
        same(state)
        val record = state.record ?: problem(CHANGED)
        insist(before.bot in state.profiles && before.bot in gateway.profiles &&
            (if (allow) before.state in listOf("off", "disabled") else before.state in listOf("on", "disabled")), CHANGED)
        if (!allow) insist(!record.allBots, "Turn off automatic access for future Bots first.")
        if (gateway.demo) {
            val demo = gateway.fiction ?: problem(CHANGED)
            insist(demo.grants(state.profiles).singleOrNull { it.bot == before.bot } == before, CHANGED)
            demo.setGrant(before.bot, allow)
            return
        }
        val bot = before.bot
        insist(grant(bot, state) == before, CHANGED)
        if (!allow) {
            val result = gateway.rpc("mcp.servers.remove", obj("name" to "composio"), bot)
            insist(result.flag("removed") && grant(bot, state).state == "off", UNCONFIRMED)
            // Without reading the stored key we cannot prove which project owns it.
            // Never delete another project's value as part of a server removal.
            return
        }
        if (before.state == "disabled") {
            gateway.request("/api/mcp/servers/composio/enabled", "PUT", obj("enabled" to true), bot).accepted()
        } else {
            val env = gateway.environmentKeys(bot)
            val keyMeta = env.singleOrNull { it.key == PROJECT_KEY }
            insist(env.isNotEmpty() && keyMeta?.editable != false && keyMeta?.set != true,
                "The Bot already has a key or its key is managed. Review COMPOSIO_API_KEY in Passwords before granting access.")
            val url = project?.mcp ?: problem(CHANGED)
            val key = transientKey?.let { String(it) } ?: problem(CHANGED)
            same(state)
            insist(grant(bot, state) == before, CHANGED)
            gateway.request("/api/env", "PUT", obj("key" to PROJECT_KEY, "value" to key), bot).accepted()
            try {
                insist(gateway.environmentKeys(bot).singleOrNull { it.key == PROJECT_KEY }?.set == true, UNCONFIRMED)
                same(state)
                insist(grant(bot, state) == before, CHANGED)
                val config = obj("url" to url, "headers" to obj("x-api-key" to "\${COMPOSIO_API_KEY}"))
                gateway.rpc("mcp.servers.add", obj("name" to "composio", "config" to config), bot).accepted(true)
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) {
                problem("The server wasn’t confirmed. A key may remain on @$bot. Review Composio and Passwords before retrying.")
            }
        }
        insist(grant(bot, state).state == "on", UNCONFIRMED)
    }

    suspend fun page(state: GatewayProject, search: String = "", slugs: List<String> = emptyList(), cursor: String = "", connected: Boolean = false): ToolkitPage {
        insist(linked(state) && search.length <= 300 && cursor.length <= 1200 && slugs.all(::simpleName))
        if (gateway.demo) return gateway.fiction!!.toolkits(search, slugs, connected)
        val session = state.record?.session ?: problem(CHANGED)
        val path = "$SESSIONS/${segment(session)}/toolkits" + query("limit" to if (connected) "50" else "30",
            "search" to search.trim(), "cursor" to cursor, "toolkits" to slugs.joinToString(","), "is_connected" to if (connected) "true" else "")
        val result = send(path)
        return ToolkitPage(result.rows("items", true).mapNotNull(::parseToolkit).distinctBy { it.slug }, result.id("next_cursor"))
    }

    suspend fun connected(state: GatewayProject): List<ComposioApp> {
        val apps = mutableListOf<ComposioApp>()
        var next = ""
        val seen = mutableSetOf<String>()
        for (i in 0 until 10) {
            val page = page(state, cursor = next, connected = true)
            apps.addAll(page.items.filter { it.connected })
            next = page.next
            if (next.isEmpty() || !seen.add(next)) break
        }
        return apps.distinctBy { it.slug }.sortedBy { it.name }
    }

    suspend fun accounts(state: GatewayProject, slug: String): List<LinkedAccount> {
        insist(linked(state) && simpleName(slug))
        if (gateway.demo) return gateway.fiction!!.composioAccounts(slug)
        val user = state.record?.user ?: problem(CHANGED)
        val data = send("/api/v3.1/connected_accounts" + query("user_ids" to user, "toolkit_slugs" to slug,
            "order_by" to "created_at", "order_direction" to "asc", "limit" to "50"))
        return data.rows("items", true).mapNotNull { row ->
            val id = row.id("id").ifEmpty { row.id("nanoid") }
            val stateName = row.text("status").uppercase()
            if (!simpleName(id) || stateName !in listOf("ACTIVE", "INACTIVE", "EXPIRED") ||
                row.id("user_id").let { it.isNotEmpty() && it != user } ||
                row.nested("toolkit").id("slug").let { it.isNotEmpty() && it != slug }) return@mapNotNull null
            LinkedAccount(id, row.text("alias"), stateName, row.text("created_at").ifEmpty { row.text("createdAt") }.take(10))
        }
    }

    suspend fun tools(state: GatewayProject, slug: String): List<Pair<String, String>> {
        insist(linked(state) && simpleName(slug))
        if (gateway.demo) return listOf("Find items" to "Search by title", "List recent items" to "Read recent activity")
        return send("/api/v3/tools" + query("toolkit_slug" to slug, "limit" to "50")).rows("items", true)
            .map { it.text("name").ifEmpty { it.text("slug") } to it.text("description") }
    }

    suspend fun link(state: GatewayProject, app: ComposioApp, before: List<LinkedAccount>, alias: String): AppLink {
        same(state)
        insist(!gateway.demo && !app.noAuth && simpleName(app.slug) && accounts(state, app.slug) == before &&
            (alias.isEmpty() || alias == normalizedAlias(alias) && before.none { it.alias == alias }), CHANGED)
        val count = before.count { it.state == "ACTIVE" }
        insist(count == 0 || multi() && count < 5 && alias.isNotEmpty(),
            "Choose a distinct account name or disconnect an existing account first.")
        val root = if (alias.isEmpty()) "/api/v3/tool_router/session" else SESSIONS
        val session = state.record?.session ?: problem(CHANGED)
        val answer = send("$root/${segment(session)}/link", "POST", obj("toolkit" to app.slug, "alias" to alias.ifEmpty { null }))
        val link = answer.raw("redirect_url")
        val account = answer.id("connected_account_id")
        insist(trustedComposio(link) && simpleName(account), "Composio didn’t return a trusted sign-in link.")
        return AppLink(link, account, System.currentTimeMillis() + 900000)
    }

    suspend fun editAccount(state: GatewayProject, app: ComposioApp, before: List<LinkedAccount>, item: LinkedAccount, alias: String?) {
        same(state)
        insist(accounts(state, app.slug) == before && before.singleOrNull { it.id == item.id } == item &&
            (alias == null || alias == normalizedAlias(alias) && before.none { it.alias == alias }), CHANGED)
        if (gateway.demo) {
            gateway.fiction!!.changeComposioAccount(app.slug, item, alias)
            return
        }
        if (alias == null) send("/api/v3/connected_accounts/${segment(item.id)}", "DELETE")
        else send("/api/v3.1/connected_accounts/${segment(item.id)}", "PATCH", obj("alias" to alias))
        val after = accounts(state, app.slug).singleOrNull { it.id == item.id }
        insist(if (alias == null) after == null else after?.alias == alias, UNCONFIRMED)
    }
}
