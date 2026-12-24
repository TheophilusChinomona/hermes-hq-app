package com.hqbot.android.cloud

import java.io.Closeable
import org.json.JSONObject

/**
 * The parent keeps the current conversation behind this page. Use an opaque, non-secret
 * key for the local owner, including the originating gateway and profile. Recreate this
 * value when that scope changes. Never use a display name or a credential as the key.
 *
 * A demo owner cannot reach a browser, a gateway, the vault or a network transport.
 * Changes on a live account require an explicit integration opt-in AND a local review.
 */
data class CloudOwner(
    val key: String,
    val demo: Boolean = false,
    val readOnly: Boolean = false,
    val allowChanges: Boolean = false,
    val currentGateway: String? = null,
    val savedGateways: Set<String> = emptySet(),
    val initialGateway: String? = null,
) {
    init { require(key.isNotBlank()) }
    internal val mayChange get() = !readOnly && (demo || allowChanges)
    override fun toString() = "CloudOwner"
}

/**
 * One encrypted, device-local JSON record per owner in a dedicated Portal namespace.
 * No other persistence. Read a detached copy. A missing record has a null revision.
 * Compare the existing "revision" with expectedRevision and atomically replace (or
 * remove) on a match. Throw on storage failure, return false on conflict. The parent
 * keeps this object stable and never logs the JSON. Calls run on Dispatchers.IO.
 */
interface CloudVault {
    suspend fun read(owner: String): JSONObject?
    suspend fun replace(owner: String, expectedRevision: String?, record: JSONObject?): Boolean
}

/**
 * The supplied listener must already be bound on IPv4 loopback, on an OS-assigned
 * port. Return the entire GET callback URI, in memory only. Close must unblock await.
 * The built-in implementation is also usable by a separate gateway PKCE flow.
 */
interface CloudCallback : Closeable {
    val redirectUri: String
    suspend fun awaitRedirect(): String
}

/** Open the URL unmodified in the Android browser. Never add cookies, tokens or headers. */
class CloudLink internal constructor(
    val url: String,
    val kind: Kind,
    val chooseAccount: Boolean = false,
) {
    enum class Kind { SignIn, Agents, Prices, Billing, Desktop }
    override fun toString() = "CloudLink($kind)"
}

/**
 * Invoked on Main after an explicit Connect. The parent guards an account switch and
 * authenticates the dashboard separately with Nous native PKCE. Check stillCurrent()
 * again immediately before adopting the verified gateway. Return false on cancellation.
 * No management bearer, code, browser cookie or conversation travels with this object.
 *
 * Dashboard contract from the pinned remoteAuth.ts and NousProtocol.swift
 * 1. GET baseUrl/api/status without cookies or a management bearer. Require
 *    auth_required to be present, auth_providers to contain nous and auth_flows
 *    to contain native_pkce. Show the destination and guard active device sessions.
 * 2. Start a new loopback callback and state/verifier. Open baseUrl/auth/native/authorize
 *    with provider=nous, code_challenge, code_challenge_method=S256, redirect_uri
 *    and state. Match exact callback URI, a single state and code and no error.
 * 3. POST {code, code_verifier} as JSON to baseUrl/auth/native/token. Require
 *    provider=nous, user_id and both access_token and refresh_token. Verify the
 *    user via GET baseUrl/api/auth/me with this dashboard bearer before adoption.
 *    Rotate only at baseUrl/auth/native/refresh with {provider, refresh_token}.
 * Confine all native requests to baseUrl, with redirects disabled and no logging.
 * The browser-based Desktop signs in independently. Never pass it a session.
 */
class CloudGateway internal constructor(
    val owner: String,
    val agentId: String,
    val name: String,
    val baseUrl: String,
    val saved: Boolean,
    val wakeApproved: Boolean,
    val stillCurrent: suspend () -> Boolean,
) {
    val provider: String get() = "nous"
    override fun toString() = "CloudGateway"
}

/**
 * Optional, only for an owner whose signed-in gateway supports the iOS Cloud bridge.
 * Use that gateway's authenticated client. These two reads are independent of Portal
 * management and never share tokens, estimates, agent selections or approvals.
 */
interface CloudMachineSource {
    /** GET /api/cloud/machines */
    suspend fun machines(owner: String): JSONObject
    /** POST /api/cloud/machines/refresh with {"accountId": accountId} */
    suspend fun refreshMachines(owner: String, accountId: String): JSONObject
}

internal const val PORTAL = "https://portal.nousresearch.com"
internal const val RESOURCE = "$PORTAL/mcp"
internal const val SCOPE = "mcp:manage_agents"
internal const val PROTOCOL = "2025-06-18"

internal enum class Issue(val words: String) {
    Access("Sign in to Hermes Cloud again. Your saved dashboard connections are unchanged."),
    Changed("The account, agent or available options changed. Refresh and review again."),
    Denied("Nous Portal declined this request. Check this account’s permissions."),
    Offline("Couldn’t reach Nous Portal. Check your connection and refresh."),
    Busy("Nous Portal is busy. Wait a moment and refresh."),
    Invalid("Couldn’t verify the response from Nous Portal. Refresh to try again."),
    Storage("HQ couldn’t read or save the Cloud sign-in securely. Check secure storage and try again."),
    Callback("Couldn’t verify this sign-in. Return to HQ and start again."),
    Timeout("Sign-in timed out. Start again when you’re ready."),
    Browser("Couldn’t open the browser. Check your default browser and try again."),
    Missing("This Cloud account doesn’t offer that action."),
    Unready("This agent isn’t ready. Refresh its status before connecting."),
    ReadOnly("This workspace can preview changes only."),
    Duplicate("An agent already has this name. Choose a different name."),
    Pending("A request may still be running. Check progress before trying again."),
    Approval("Check the impact of this change and complete the confirmation."),
    Expired("This review expired. Review the change again."),
    InvalidField("Check the required fields and use an option offered for this agent."),
    Uncertain("Nous Portal may have received the change. Check progress before trying again."),
    DesktopStarting("Hermes Desktop is starting. Check again in a moment."),
    DesktopDown("Hermes Desktop is offline on this agent."),
    DesktopUnavailable("Hermes Desktop isn’t available at this agent’s verified address."),
    Gateway("The gateway didn’t confirm sign-in. Your current chat is unchanged."),
    Machine("Couldn’t verify this gateway’s Cloud account. Refresh the machine list."),
    Cancelled("Sign-in cancelled. Your previous account is unchanged."),
}

internal class CloudFailure(val issue: Issue) : Exception(issue.words)
internal fun fail(issue: Issue): Nothing = throw CloudFailure(issue)
internal fun checkCloud(value: Boolean, issue: Issue = Issue.Invalid) {
    if (!value) fail(issue)
}
