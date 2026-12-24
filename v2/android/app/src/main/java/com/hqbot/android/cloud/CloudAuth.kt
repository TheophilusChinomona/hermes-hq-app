package com.hqbot.android.cloud

import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.FormBody
import okhttp3.Request
import okhttp3.RequestBody
import org.json.JSONArray
import org.json.JSONObject

internal data class Login(val id: String, val provision: Provision? = null) {
    override fun toString() = "Login"
}

private fun nonce() = UUID.randomUUID().toString()

/** Private to the transport and the parent's vault. Never a Compose state or a data class. */
internal class PortalRecord(
    val login: Login,
    val client: String,
    val access: String,
    val refresh: String?,
    val expires: Long,
    val revision: String = nonce(),
) {
    fun needsRenewal(now: Long) = expires > 0 && expires - now <= 60_000L

    fun withProvision(provision: Provision?) =
        PortalRecord(login.copy(provision = provision), client, access, refresh, expires)

    fun json(): JSONObject {
        val record = JSONObject().put("v", 1).put("revision", revision).put("login", login.id)
            .put("client", client).put("access", access).put("expires", expires)
        if (refresh != null) record.put("refresh", refresh)
        login.provision?.let { pending ->
            val entry = JSONObject().put("name", pending.name).put("submitted", pending.submitted)
            if (pending.id != null) entry.put("id", pending.id)
            record.put("provision", entry)
        }
        return record
    }

    override fun toString() = "PortalRecord"

    companion object {
        fun parse(record: JSONObject): PortalRecord {
            checkCloud(record.opt("v") == 1, Issue.Storage)
            fun get(key: String, max: Int = 65536) = printable(record.opt(key), max) ?: fail(Issue.Storage)
            val expires = (record.opt("expires") as? Number)?.toLong() ?: fail(Issue.Storage)
            checkCloud(expires >= 0L, Issue.Storage)
            val pending = if (!record.has("provision")) null else {
                val entry = record.optJSONObject("provision") ?: fail(Issue.Storage)
                val name = safeCloudText(entry.opt("name")) ?: fail(Issue.Storage)
                val made = (entry.opt("submitted") as? Number)?.toLong() ?: fail(Issue.Storage)
                val id = if (entry.has("id")) entry.identifier("id") ?: fail(Issue.Storage) else null
                checkCloud(made in 1L..Long.MAX_VALUE - 3_600_000L, Issue.Storage)
                Provision(name, made, id)
            }
            return PortalRecord(
                Login(get("login", 64), pending), get("client", 1024), get("access"),
                if (record.has("refresh")) get("refresh") else null, expires, get("revision", 64),
            )
        }

        fun token(client: String, json: JSONObject, now: Long, prior: PortalRecord? = null): PortalRecord {
            checkCloud(!json.has("error"))
            if (!json.isNull("token_type")) checkCloud((json.opt("token_type") as? String).equals("bearer", true))
            if (!json.isNull("scope")) checkCloud(json.opt("scope") == SCOPE, Issue.Denied)
            if (!json.isNull("resource")) checkCloud(json.opt("resource") == RESOURCE, Issue.Denied)
            val access = printable(json.opt("access_token")) ?: fail(Issue.Invalid)
            val refresh = if (json.isNull("refresh_token")) prior?.refresh else
                printable(json.opt("refresh_token")) ?: fail(Issue.Invalid)
            val seconds = json.opt("expires_in")?.toString()?.toDoubleOrNull() ?: 0.0
            val expires = if (seconds > 0 && seconds <= 1e10) now + (seconds * 1000).toLong() else 0L
            return PortalRecord(prior?.login ?: Login(nonce()), client, access, refresh, expires)
        }
    }
}

// A second page with the same vault must not spend a rotating refresh token twice.
private val rotation = Mutex()

internal class PortalAuth(
    private val owner: String,
    private val vault: CloudVault,
    private val wire: CloudWire,
    private val current: () -> Boolean,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private suspend fun guard() {
        currentCoroutineContext().ensureActive()
        checkCloud(current(), Issue.Changed)
    }

    private suspend fun <T> stored(block: suspend () -> T): T {
        guard()
        val value = try {
            withContext(Dispatchers.IO) { block() }
        } catch (e: CancellationException) {
            throw e
        } catch (e: CloudFailure) {
            throw e
        } catch (_: Exception) {
            fail(Issue.Storage)
        }
        guard()
        return value
    }

    suspend fun saved(): PortalRecord? = stored { vault.read(owner)?.let { PortalRecord.parse(it) } }

    suspend fun active(login: String): PortalRecord {
        val grant = saved() ?: fail(Issue.Access)
        checkCloud(grant.login.id == login, Issue.Changed)
        return grant
    }

    private suspend fun replace(old: PortalRecord?, next: PortalRecord?) {
        val ok = stored { vault.replace(owner, old?.revision, next?.json()) }
        checkCloud(ok, Issue.Changed)
    }

    suspend fun forget(login: String) = replace(active(login), null)

    suspend fun mark(login: String, previous: Provision?, next: Provision?) {
        val grant = active(login)
        checkCloud(grant.login.provision == previous, Issue.Changed)
        replace(grant, grant.withProvision(next))
    }

    private suspend fun exchange(path: String, body: RequestBody, refresh: Boolean = false): JSONObject {
        guard()
        val request = Request.Builder().url(PORTAL + path).post(body.sendOnce())
            .header("Accept", "application/json").header("Cache-Control", "no-store").build()
        val reply = wire.send(request, 30, SMALL_REPLY, null)
        guard()
        val json = cloudJson(reply.body) as? JSONObject
        if (!reply.ok) {
            if (reply.status == 429) fail(Issue.Busy)
            if (!reply.wall && reply.status in setOf(400, 401, 403) && json != null &&
                (json.opt("error") is String || !json.isNull("detail"))) {
                fail(if (refresh) Issue.Access else Issue.Denied)
            }
            fail(Issue.Offline)
        }
        return json ?: fail(Issue.Invalid)
    }

    suspend fun signIn(
        previous: String?,
        chooseAccount: Boolean,
        bind: suspend () -> CloudCallback,
        launch: (CloudLink) -> Boolean,
    ): Login {
        val original = saved()
        checkCloud(original?.login?.id == previous, Issue.Changed)
        try {
            return withTimeout(600_000L) {
                val next = bind().use { listener ->
                    val attempt = PortalAttempt(listener.redirectUri)
                    val registration = JSONObject().put("client_name", "HQ Bot")
                        .put("redirect_uris", JSONArray().put(attempt.redirectUri))
                        .put("grant_types", JSONArray().put("authorization_code").put("refresh_token"))
                        .put("response_types", JSONArray().put("code"))
                        .put("token_endpoint_auth_method", "none").put("scope", SCOPE)
                    val offered = exchange("/api/oauth/register", registration.asBody())
                    checkCloud(offered.isNull("client_secret") &&
                        (offered.isNull("token_endpoint_auth_method") || offered.opt("token_endpoint_auth_method") == "none"))
                    if (offered.has("redirect_uris")) {
                        val redirects = offered.optJSONArray("redirect_uris")
                        checkCloud(redirects != null && redirects.length() == 1 && redirects.opt(0) == attempt.redirectUri, Issue.Callback)
                    }
                    val client = printable(offered.opt("client_id"), 1024) ?: fail(Issue.Invalid)
                    guard()
                    checkCloud(launch(attempt.link(client, chooseAccount)), Issue.Browser)
                    val code = attempt.accept(listener.awaitRedirect())
                    guard()
                    checkCloud(saved()?.revision == original?.revision, Issue.Changed)
                    val form = FormBody.Builder().add("grant_type", "authorization_code").add("code", code)
                        .add("client_id", client).add("code_verifier", attempt.verifier)
                        .add("redirect_uri", attempt.redirectUri).add("resource", RESOURCE).build()
                    PortalRecord.token(client, exchange("/api/oauth/token", form), now())
                }
                // A cancelled/failed account switch leaves the previous login intact.
                replace(original, next)
                next.login
            }
        } catch (_: TimeoutCancellationException) {
            currentCoroutineContext().ensureActive()
            fail(Issue.Timeout)
        } catch (e: CancellationException) {
            throw e
        } catch (e: CloudFailure) {
            throw e
        } catch (_: Exception) {
            fail(Issue.Callback)
        }
    }

    suspend fun grant(login: String, refused: String? = null): PortalRecord = rotation.withLock {
        val prior = active(login)
        if (!prior.needsRenewal(now()) && (refused == null || prior.access != refused)) return@withLock prior
        val refresh = prior.refresh ?: fail(Issue.Access)
        val form = FormBody.Builder().add("grant_type", "refresh_token").add("client_id", prior.client)
            .add("refresh_token", refresh).add("resource", RESOURCE).build()
        val response = exchange("/api/oauth/token", form, refresh = true)
        val next = PortalRecord.token(prior.client, response, now(), prior)
        // A stale reply cannot restore a signed-out or replaced Portal account.
        replace(prior, next)
        next
    }
}
