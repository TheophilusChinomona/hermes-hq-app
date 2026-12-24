package com.hqbot.android.claw

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.IOException
import java.util.Base64

/** Only locally chosen diagnostics cross this boundary. The gateway's error and close text never do. */
class ClawException internal constructor(
    val code: String,
    message: String,
    val pairingRequestId: String? = null,
    val retryAfterMs: Long? = null,
    val accountAuth: Boolean = false,
) : IOException(message)

internal val accountClawErrors = setOf(
    "NOT_CONNECTED", "CONNECTION_LOST", "UNAUTHORIZED", "PAIRING_REQUIRED",
    "BOOTSTRAP_TOKEN_INVALID", "DEVICE_TOKEN_REQUIRED", "INVALID_CREDENTIALS",
    "PROTOCOL_MISMATCH", "CERTIFICATE_MISMATCH", "SAVE_FAILED", "INVALID_ADDRESS",
    "CONNECT_FAILED", "EVENT_GAP", "NO_AGENTS",
)

internal fun ClawException.isAccountError(): Boolean = accountAuth || code in accountClawErrors

internal fun invalidAddress(): Nothing =
    throw ClawException("INVALID_ADDRESS", "Enter a wss:// gateway address without credentials, query or fragment.")

internal fun invalidCredentials(): Nothing =
    throw ClawException("INVALID_CREDENTIALS", "Check the OpenClaw sign-in details and try again.")

internal fun protocolError(): Nothing =
    throw ClawException("PROTOCOL_MISMATCH", "HQ needs an OpenClaw gateway that supports protocol 4.")

internal fun badReply(): Nothing =
    throw ClawException("INVALID_RESPONSE", "OpenClaw sent an incomplete response. Refresh and try again.")

internal fun changed(): Nothing =
    throw ClawException("SESSION_CHANGED", "The conversation changed. Reopen it before continuing.")

internal fun forbidden(accountAuth: Boolean = false): Nothing =
    throw ClawException("FORBIDDEN", "Check this device’s chat permissions in OpenClaw.", accountAuth = accountAuth)

internal fun unavailable(): Nothing =
    throw ClawException("UNKNOWN_METHOD", "This OpenClaw gateway doesn’t support that action.")

internal fun invalidRequest(): Nothing =
    throw ClawException("INVALID_REQUEST", "OpenClaw couldn’t accept this request.")

internal fun tooLarge(): Nothing =
    throw ClawException("TOO_LARGE", "This request exceeds the OpenClaw size limit.")

internal fun connectionLost() =
    ClawException("CONNECTION_LOST", "The connection to OpenClaw was interrupted.")

internal fun connectFailed() =
    ClawException("CONNECT_FAILED", "Couldn’t sign in. Check the OpenClaw address and certificate.")

internal fun isCertificateFailure(t: Throwable?): Boolean {
    val chain = generateSequence(t) { it.cause }.take(8).toList()
    if (chain.any {
            it is java.io.EOFException || it is java.net.SocketException ||
                it is java.net.SocketTimeoutException
        }) return false
    return chain.any {
        it is javax.net.ssl.SSLPeerUnverifiedException ||
            it is java.security.cert.CertificateException ||
            it is java.security.cert.CertPathValidatorException ||
            it is javax.net.ssl.SSLHandshakeException
    }
}

internal fun notConnected(): Nothing =
    throw ClawException("NOT_CONNECTED", "Reconnect to OpenClaw and try again.")

internal fun gatewayError(error: JSONObject?, connecting: Boolean): ClawException {
    val details = error?.optJSONObject("details")
    val outer = error.str("code")
    val code = details.str("code").ifEmpty { outer }
    return when {
        code == "PAIRING_REQUIRED" || outer == "NOT_PAIRED" || outer == "PAIRING_REQUIRED" -> {
            val id = details.str("requestId").ifEmpty { details.str("pairingRequestId") }
                .takeIf { it.matches(Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,127}")) && !it.equals("latest", true) }
            ClawException(
                "PAIRING_REQUIRED",
                "Review and approve this device" + (id?.let { " (request $it)" } ?: "") +
                    " in OpenClaw, then try again.",
                pairingRequestId = id,
            )
        }
        code == "AUTH_RATE_LIMITED" || outer == "RATE_LIMITED" ->
            ClawException("RATE_LIMITED", "OpenClaw is limiting requests. Wait a moment and try again.",
                retryAfterMs = error.number("retryAfterMs") ?: details.number("retryAfterMs"),
                accountAuth = code == "AUTH_RATE_LIMITED")
        code == "AUTH_BOOTSTRAP_TOKEN_INVALID" || code == "BOOTSTRAP_TOKEN_INVALID" ->
            ClawException("BOOTSTRAP_TOKEN_INVALID", "This setup code is invalid or expired. Get a new code from OpenClaw.",
                accountAuth = true)
        connecting && (code == "PROTOCOL_MISMATCH" || code == "PROTOCOL_VERSION_MISMATCH" ||
            details?.has("expectedProtocol") == true) ->
            ClawException("PROTOCOL_MISMATCH", "HQ needs an OpenClaw gateway that supports protocol 4.")
        code == "AUTH_SCOPE_MISMATCH" || code == "OPERATOR_ACCESS_DENIED" ->
            ClawException("FORBIDDEN", "Check this device’s chat permissions in OpenClaw.", accountAuth = true)
        code.startsWith("AUTH_") || code.startsWith("DEVICE_AUTH_") ||
            outer == "UNAUTHORIZED" || (connecting && outer == "FORBIDDEN") ->
            ClawException("UNAUTHORIZED", "OpenClaw refused this sign-in. Check your token, password or paired device.",
                accountAuth = true)
        !connecting && outer == "FORBIDDEN" ->
            ClawException("FORBIDDEN", "Check this device’s chat permissions in OpenClaw.", accountAuth = false)
        connecting -> connectFailed()
        outer == "UNKNOWN_METHOD" ||
            (outer == "INVALID_REQUEST" && error.str("message").startsWith("unknown method", true)) ->
            ClawException("UNKNOWN_METHOD", "This OpenClaw gateway doesn’t support that action.")
        outer == "INVALID_REQUEST" || outer == "INVALID_PARAMS" ->
            ClawException("INVALID_REQUEST", "OpenClaw couldn’t accept this request.")
        else -> ClawException("REQUEST_FAILED", "OpenClaw couldn’t complete this request.")
    }
}

// Android's optString and optBoolean coerce other types, including JSON null and quoted booleans.
internal fun JSONObject?.str(key: String): String = this?.opt(key) as? String ?: ""
internal fun JSONObject?.flag(key: String): Boolean? = this?.opt(key) as? Boolean
internal fun JSONObject?.number(key: String): Long? {
    val n = this?.opt(key) as? Number ?: return null
    val v = n.toLong()
    return v.takeIf { it in 0L..9_007_199_254_740_991L && it.toDouble() == n.toDouble() }
}

internal fun JSONObject?.label(vararg keys: String): String =
    keys.firstNotNullOfOrNull { key -> str(key).trim().takeIf { it.isNotEmpty() } }.orEmpty()

internal fun JSONArray?.objects(): List<JSONObject> =
    if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }

internal fun JSONObject?.namesOf(key: String): List<String>? {
    if (this == null || !has(key)) return null
    val a = optJSONArray(key) ?: protocolError()
    return List(a.length()) { (a.opt(it) as? String)?.takeIf { name -> name.isNotBlank() } ?: protocolError() }
}

internal fun JSONObject.withString(key: String, value: String?): JSONObject = apply {
    if (!value.isNullOrEmpty()) put(key, value)
}

internal fun JSONObject?.payload(key: String): JSONObject = when (val v = this?.opt(key)) {
    is JSONObject -> v
    is JSONArray -> JSONObject().put("items", v)
    null, JSONObject.NULL -> JSONObject()
    else -> JSONObject().put("value", v)
}

internal const val MIB = 1024 * 1024
internal const val SOCKET_LIMIT = 16 * MIB // OkHttp 4.12 closes a socket that exceeds its send queue.

internal fun JSONObject?.limit(key: String, default: Int, ceiling: Int): Int =
    minOf(number(key)?.takeIf { it > 0 } ?: default.toLong(), ceiling.toLong()).toInt()

internal object ClawProtocol {
    val chatScopes = listOf("operator.read", "operator.write", "operator.approvals")
    val acceptedScopes = chatScopes + listOf("operator.sessions.read", "operator.sessions.write", "operator.questions", "operator.talk")

    private val sessionReads = setOf(
        "agents.list", "agent.identity.get", "models.list", "sessions.list", "sessions.search",
        "sessions.groups.list", "sessions.get", "sessions.preview", "sessions.describe",
        "sessions.subscribe", "sessions.messages.subscribe", "sessions.messages.unsubscribe",
        "sessions.branches.list", "sessions.resolve", "chat.history", "chat.metadata", "chat.message.get",
        "chat.startup", "sessions.companion.state", "progressCard.get", "projects.list", "session.reactions.list",
    )
    private val otherReads = setOf(
        "health", "status", "usage.status", "usage.cost", "sessions.usage", "commands.list",
        "agents.files.list", "agents.files.get", com.hqbot.android.clawfiles.DIRECTORY, "models.snapshot", "cron.list", "cron.status",
        "cron.runs", "workboard.cards.list", "node.list", "skills.status", "plugins.list",
        "tts.status", "memory.search", "channels.status",
    )
    private val sessionWrites = setOf("sessions.companion.ask", "sessions.companion.reset", "sessions.create", "sessions.patch", "chat.send", "chat.abort")
    private val approvalReads = setOf("exec.approval.list", "plugin.approval.list", "openclaw.approval.list")
    private val patchKeys = setOf(
        "key", "agentId", "expectedSessionId", "expectedLifecycleRevision", "label", "pinned", "archived",
        "unread", "expectedMarkedUnreadAt", "model", "thinkingLevel",
    )

    fun scopes(grants: List<String>): List<String> =
        if ("operator.admin" in grants) chatScopes else acceptedScopes.filter { it in grants }

    /** A positive list keeps approval decisions, device administration and arbitrary plugins out of rpc(). */
    fun allowed(method: String, scopes: Collection<String>): Boolean {
        val write = "operator.write" in scopes
        val read = write || "operator.read" in scopes
        val sessionWrite = write || "operator.sessions.write" in scopes
        return when (method) {
            // Explicit empty or unrecognized grants do not inherit session reads.
            in sessionReads -> read || sessionWrite || "operator.sessions.read" in scopes
            in otherReads -> read
            in sessionWrites -> sessionWrite
            "progressCard.refresh", "webSearch.test", "voicewake.set" -> write
            in com.hqbot.android.clawboard.boardWriteScopes, in com.hqbot.android.clawtheme.themeWriteScopes -> write
            "talk.voice.get", "talk.voice.set" -> write || "operator.talk" in scopes
            in approvalReads -> "operator.approvals" in scopes
            // OpenClawFrame.hasScope admits each question method through either grant.
            "question.list", "question.get", "question.resolve" -> sessionWrite || "operator.questions" in scopes
            else -> when (com.hqbot.android.clawtheme.themeReadScopes[method]
                ?: com.hqbot.android.clawvoice.voiceReadScopes[method]
                ?: com.hqbot.android.clawmcp.mcpReadScopes[method]
                ?: com.hqbot.android.clawcron.cronReadScopes[method]
                ?: com.hqbot.android.clawcatalog.catalogReadScopes[method]
                ?: com.hqbot.android.clawdevices.deviceReadScopes[method]
                ?: com.hqbot.android.clawimport.importScopes[method]
                ?: com.hqbot.android.clawpages.workspaceScopes[method]
                ?: com.hqbot.android.clawinfo.infoScopes[method]) {
                "operator.read" -> read
                "operator.sessions.read" -> read || sessionWrite || "operator.sessions.read" in scopes
                "operator.talk" -> "operator.talk" in scopes
                else -> false
            }
        }
    }

    fun observation(method: String): Boolean = when (method) {
        in sessionReads, in otherReads, in approvalReads, "question.get", "question.list" -> true
        in com.hqbot.android.clawmcp.mcpReadScopes, in com.hqbot.android.clawcron.cronReadScopes -> true
        in com.hqbot.android.clawcron.cronWriteScopes -> false
        in com.hqbot.android.clawtheme.themeReadScopes, in com.hqbot.android.clawvoice.voiceReadScopes,
        in com.hqbot.android.clawchannels.channelReadScopes -> true
        in com.hqbot.android.clawdevices.deviceReadScopes, in com.hqbot.android.clawcatalog.catalogReadScopes -> true
        in com.hqbot.android.clawimport.importScopes -> method !in com.hqbot.android.clawimport.importMutations
        in sessionWrites, "question.resolve", "progressCard.refresh", "webSearch.test", "config.patch" -> false
        else -> (com.hqbot.android.clawpages.workspaceScopes[method]
            ?: com.hqbot.android.clawinfo.infoScopes[method]) in setOf("operator.read", "operator.sessions.read", "operator.talk")
    }

    fun checkParams(method: String, params: JSONObject) {
        when (method) {
            "sessions.patch" -> if (params.keys().asSequence().any { it !in patchKeys }) forbidden()
            "chat.send" -> if (params.flag("deliver") != false) forbidden()
            "chat.abort" -> if (params.str("runId").isBlank()) invalidRequest()
            "sessions.companion.ask", "sessions.companion.state", "sessions.companion.reset" -> {
                val ask = method.endsWith(".ask")
                val fields = if (ask) setOf("agentId", "sessionKey", "question", "selectionContext") else setOf("agentId", "sessionKey")
                if (params.keys().asSequence().any { it !in fields } || params.str("agentId").isBlank() ||
                    params.str("sessionKey").isBlank() || ask && (params.str("question").trim().length !in 1..400 ||
                    params.str("selectionContext").length > 16_000)) invalidRequest()
            }
            "progressCard.refresh" -> if (params.length() != 3 ||
                listOf("agentId", "sessionKey", "idempotencyKey").any { params.str(it).isBlank() }) invalidRequest()
            "channels.status" -> if (params.flag("probe") != false) forbidden()
            "talk.config", "themes.list" -> if (params.length() != 0) forbidden()
            "config.schema.lookup" -> {
                val path = params.str("path")
                if (params.length() != 1 || !path.startsWith("channels.") ||
                    com.hqbot.android.clawchannels.channelKey(path.removePrefix("channels.")) == null) forbidden()
            }
        }
    }

    fun request(id: String, method: String, params: JSONObject): String =
        JSONObject().put("type", "req").put("id", id).put("method", method).put("params", params).toString()

    fun decode(text: String): JSONObject {
        // Bound nesting before Android's recursive JSONTokener sees untrusted input.
        var depth = 0
        var quote = '\u0000'
        var escaped = false
        for (ch in text) {
            when {
                escaped -> escaped = false
                quote != '\u0000' -> {
                    if (ch == '\\') escaped = true else if (ch == quote) quote = '\u0000'
                }
                ch == '"' -> quote = ch
                ch == '\'' || ch == '/' || ch == '#' -> protocolError() // No comments or single-quoted strings.
                ch == '[' || ch == '{' -> if (++depth > 96) protocolError()
                ch == ']' || ch == '}' -> if (--depth < 0) protocolError()
            }
        }
        if (depth != 0 || quote != '\u0000') protocolError()
        val input = JSONTokener(text)
        val root = input.nextValue() as? JSONObject ?: protocolError()
        if (input.nextClean() != '\u0000') protocolError()
        return root
    }
}

/** Normalizes the exact socket endpoint, including the gateway's reverse proxy path. */
object ClawSetup {
    fun endpoint(base: String): String {
        val raw = base.trim()
        if (raw.length !in 7..2048 || !raw.startsWith("wss://", true) || raw[6] == '/' ||
            raw.any { it.isWhitespace() || it.isISOControl() || it in "\\?#" } ||
            '@' in raw.substring(6).substringBefore('/')) invalidAddress()
        val url = ("https://" + raw.substring(6)).toHttpUrlOrNull() ?: invalidAddress()
        if (url.username.isNotEmpty() || url.password.isNotEmpty() || url.port !in 1..65535) invalidAddress()
        return "wss://" + url.toString().removePrefix("https://")
    }

    /** Use only with an address the person has reviewed. A supplied leaf pin adds to normal TLS trust. */
    fun fromCode(base: String, code: String): JSONObject {
        try {
            val raw = code.trim().replaceFirst(Regex("^oc-pair://", RegexOption.IGNORE_CASE), "")
            if (raw.length !in 1..16384) invalidCredentials()
            val json = if (raw.startsWith('{')) raw else {
                val bytes = Base64.getUrlDecoder().decode(raw.replace('+', '-').replace('/', '_'))
                bytes.decodeToString(throwOnInvalidSequence = true)
            }
            val data = ClawProtocol.decode(json)
            val address = data.str("url").replaceFirst(Regex("^https://", RegexOption.IGNORE_CASE), "wss://")
            if (endpoint(address) != endpoint(base)) invalidAddress()
            if (listOf("token", "password", "deviceToken", "privateKey").any { data.has(it) }) invalidCredentials()
            val secret = data.str("bootstrapToken")
            if (secret.length !in 1..8192 || secret.any { it == '|' || it.isISOControl() || it.isWhitespace() })
                invalidCredentials()
            if (data.has("expiresAtMs") && (data.number("expiresAtMs") ?: invalidCredentials()) <= System.currentTimeMillis())
                throw ClawException("BOOTSTRAP_TOKEN_INVALID", "This setup code expired. Get a new code from OpenClaw.")
            return JSONObject().put("base", endpoint(base)).put("bootstrapToken", secret).apply {
                if (data.has("tlsFingerprint")) put("tlsFingerprint", fingerprint(data.str("tlsFingerprint")))
            }
        } catch (e: ClawException) {
            if (e.code == "INVALID_ADDRESS" || e.code == "BOOTSTRAP_TOKEN_INVALID") throw e
            invalidCredentials()
        } catch (_: Exception) {
            invalidCredentials()
        }
    }

    internal fun fingerprint(value: String): String {
        val pin = value.trim().replaceFirst(Regex("^sha-?256[: ]", RegexOption.IGNORE_CASE), "").trim()
        if (!pin.matches(Regex("[A-Fa-f0-9]{64}|(?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}"))) invalidCredentials()
        return pin.replace(":", "").uppercase().chunked(2).joinToString(":")
    }
}
