package com.hqbot.android.clawchannels

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

internal const val CHANNEL_STATUS = "channels.status"

internal enum class ChannelRead(val method: String, val scope: String, val timeout: Long) {
    Status(CHANNEL_STATUS, "operator.read", 20_000L),
    Config("config.get", "operator.admin", 15_000L),
    Schema("config.schema.lookup", "operator.admin", 10_000L);

    fun params(channel: String? = null): JSONObject = when (this) {
        Status -> {
            require(channel == null)
            JSONObject().put("probe", false)
        }
        Config -> {
            require(channel == null)
            JSONObject()
        }
        Schema -> {
            require(channel != null && channelKey(channel) == channel)
            JSONObject().put("path", "channels.$channel")
        }
    }
}

// Requirements for advertised RPCs, never a request for additional grants. Keep the maps
// separate. The host must validate the check scope before consuming a reviewed request.
internal val channelReadScopes: Map<String, String> = ChannelRead.entries.associate { it.method to it.scope }
internal val channelCheckScopes: Map<String, String> = mapOf(CHANNEL_STATUS to "operator.write")

/**
 * Pass ChannelGrants(read, check) as can to resolve the two scope maps independently.
 * A plain method predicate can authorize browsing only. Local readOnly=false does not
 * establish that the operator has a write grant.
 */
internal class ChannelGrants(
    private val read: (String) -> Boolean,
    private val check: (String) -> Boolean,
) : (String) -> Boolean {
    override fun invoke(method: String): Boolean = method in channelReadScopes && read(method)
    fun allowsCheck(): Boolean = invoke(CHANNEL_STATUS) && check(CHANNEL_STATUS)
}

internal fun channelOwner(
    account: String,
    profile: String,
    profiles: List<String>,
    readOnly: Boolean,
    can: (String) -> Boolean,
): ChannelOwner {
    val reads = ChannelRead.entries.filterTo(mutableSetOf()) { can(it.method) }
    val checkGranted = !readOnly && ChannelRead.Status in reads && can is ChannelGrants && can.allowsCheck()
    return ChannelOwner(account, profile, profiles.toList(), readOnly, reads, checkGranted)
}

internal data class ChannelOwner(
    val account: String,
    val profile: String,
    val profiles: List<String>,
    val readOnly: Boolean,
    val reads: Set<ChannelRead>,
    val checkGranted: Boolean,
    val sample: Boolean = false,
) {
    private val listed get() = profiles.count { it == profile } == 1
    val available get() = account.isNotBlank() && profile.isNotBlank() && (profiles.isEmpty() || listed) &&
        ChannelRead.Status in reads
    val mayCheck get() = available && listed && !readOnly && checkGranted
    val mayInspect get() = available && ChannelRead.Config in reads

    val gatewayName: String get() = when {
        sample -> "Sample gateway"
        else -> channelKey(account)?.takeIf { it.length <= 24 } ?: "Current gateway"
    }
    val agentName get() = publicLabel(profile) ?: "Current agent"
    override fun toString() = "ChannelOwner"

    // Top-level accountId identifies the gateway. In a channel's accounts list it
    // identifies a service account, which can occur in several different channels.
    fun verifyOwner(row: JSONObject, envelope: Boolean = true) {
        if ((envelope && !row.agrees("accountId", account)) || !row.agrees("gatewayAccountId", account) ||
            !row.agrees("agentId", profile) || !row.agrees("profileId", profile) ||
            !row.agrees("effectiveAgentId", profile) || !row.agrees("requestedAgentId", profile) ||
            (envelope && !row.agrees("profile", profile))
        ) throw ChannelAccessChanged()
    }
}

internal class ChannelAccessChanged : Exception()
internal class BadChannelReply : Exception()
internal fun validReply(condition: Boolean) {
    if (!condition) throw BadChannelReply()
}

internal fun JSONObject.agrees(key: String, value: String): Boolean = isNull(key) || opt(key) == value

internal fun ChannelOwner.verifyReply(reply: JSONObject) {
    verifyOwner(reply)
    validReply(reply.visible() && reply.isNull("error") && reply.isNull("errorCode") &&
        reply.isNull("errorMessage") && reply.isNull("nextCursor"))
    for (key in listOf("ok", "success", "applied")) validReply(reply.isNull(key) || reply.opt(key) == true)
    for (key in listOf("failed", "denied", "stale", "deliveryUncertain")) {
        validReply(reply.isNull(key) || reply.opt(key) == false)
    }
    validReply((reply.opt("status") as? String)?.lowercase() !in setOf("failed", "error", "denied", "rejected"))
}

internal class ChannelLink(
    val owner: ChannelOwner,
    val current: () -> Boolean,
    private val rpc: suspend (ChannelRead, JSONObject) -> JSONObject,
    val submit: suspend (ReviewedChannelCheck) -> JSONObject,
) {
    suspend fun read(operation: ChannelRead, channel: String? = null, attached: () -> Boolean): JSONObject {
        suspend fun verify() {
            currentCoroutineContext().ensureActive()
            if (!attached() || !owner.available || operation !in owner.reads || !current()) throw ChannelAccessChanged()
        }
        verify()
        val response = withTimeout(operation.timeout) {
            verify()
            rpc(operation, operation.params(channel))
        }
        verify()
        owner.verifyReply(response)
        return response
    }
}
