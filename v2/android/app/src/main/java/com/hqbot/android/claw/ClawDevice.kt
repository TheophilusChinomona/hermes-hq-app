package com.hqbot.android.claw

import okio.ByteString.Companion.toByteString
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.json.JSONArray
import org.json.JSONObject
import java.security.SecureRandom
import java.util.Base64

private val secretKeys = listOf("token", "password", "bootstrapToken", "deviceToken")
private val encoder = Base64.getUrlEncoder().withoutPadding()
// RFC 8410 Ed25519 PKCS#8 v0 with an inner 32-byte OCTET STRING, as exported by HQ desktop.
private val keyPrefix = Base64.getDecoder().decode("MC4CAQAwBQYDK2VwBCIEIA==")

private fun secret(name: String, value: String): String {
    val s = if (name == "password") value else value.trim()
    if (value.length > 16384 || s.isBlank() || value.any { it.isISOControl() } ||
        (name != "password" && '|' in s)) invalidCredentials()
    return s
}

/** Identity and grants are local to exactly one encrypted account. Do not turn this into a data class. */
internal class ClawDevice private constructor(
    val base: String,
    private val key: Ed25519PrivateKeyParameters,
    private val authName: String,
    private val authValue: String,
    private val scopes: List<String>,
    val fingerprint: String?,
) {
    private val publicKey = key.generatePublicKey().encoded
    val id = publicKey.toByteString().sha256().hex()

    companion object {
        fun read(endpoint: String, input: JSONObject): ClawDevice {
            val name = secretKeys.singleOrNull { input.has(it) } ?: invalidCredentials()
            val value = secret(name, input.str(name))
            val hasKey = input.has("privateKey")
            if (input.has("base") && ClawSetup.endpoint(input.str("base")) != endpoint) invalidCredentials()
            if ((hasKey && !input.has("base")) || (name == "deviceToken" && !hasKey)) invalidCredentials()
            if (input.has("scopes") && name != "deviceToken") invalidCredentials()
            if (input.has("management") && input.flag("management") != false) invalidCredentials()
            val pin = if (input.has("tlsFingerprint")) ClawSetup.fingerprint(input.str("tlsFingerprint")) else null
            val scopes = try {
                input.namesOf("scopes") ?: ClawProtocol.chatScopes
            } catch (_: ClawException) {
                invalidCredentials()
            }
            if (scopes.distinct() != scopes || !ClawProtocol.acceptedScopes.containsAll(scopes)) invalidCredentials()
            val key = if (!hasKey) Ed25519PrivateKeyParameters(SecureRandom()) else {
                val encoded = input.str("privateKey")
                if (encoded.length != 64) invalidCredentials()
                val bytes = try {
                    Base64.getUrlDecoder().decode(encoded)
                } catch (_: IllegalArgumentException) {
                    invalidCredentials()
                }
                try {
                    if (bytes.size != keyPrefix.size + 32 || !bytes.copyOf(keyPrefix.size).contentEquals(keyPrefix) ||
                        encoder.encodeToString(bytes) != encoded) invalidCredentials()
                    Ed25519PrivateKeyParameters(bytes, keyPrefix.size)
                } finally {
                    bytes.fill(0)
                }
            }
            val device = ClawDevice(endpoint, key, name, value, scopes, pin)
            if (input.has("deviceId") && input.str("deviceId") != device.id) invalidCredentials()
            return device
        }
    }

    fun connectParams(challenge: JSONObject, nowMs: Long = System.currentTimeMillis()): JSONObject {
        val nonce = challenge.str("nonce").trim()
        val ts = challenge.number("ts")
        if (nonce.isEmpty() || nonce.length > 4096 || nonce.any { it == '|' || it.isISOControl() } ||
            ts == null || ts > nowMs + 300_000L) {
            throw ClawException("BAD_CHALLENGE", "OpenClaw sent an invalid sign-in challenge. Check the gateway clock.")
        }
        val clientId = "openclaw-android"
        val platform = "android"
        val family = "mobile"
        val client = JSONObject()
            .put("id", clientId).put("displayName", "HQ").put("version", "0.5.0")
            .put("mode", "ui").put("platform", platform).put("deviceFamily", family)
        // OpenClaw protocol 4 authenticates the v3 proof. Passwords never enter the proof.
        val proof = listOf(
            "v3", id, clientId, "ui", "operator", scopes.joinToString(","), ts.toString(),
            if (authName == "password") "" else authValue, nonce, platform, family,
        ).joinToString("|").toByteArray(Charsets.UTF_8)
        val signature = try {
            Ed25519Signer().run {
                init(true, key)
                update(proof, 0, proof.size)
                generateSignature()
            }
        } finally {
            proof.fill(0)
        }
        val device = JSONObject()
            .put("id", id).put("publicKey", encoder.encodeToString(publicKey))
            .put("nonce", nonce).put("signedAt", ts).put("signature", encoder.encodeToString(signature))
        return JSONObject()
            .put("minProtocol", 4).put("maxProtocol", 4).put("client", client)
            .put("role", "operator").put("scopes", JSONArray(scopes))
            .put("caps", JSONArray(listOf("agent-kind", "tool-events", "approvals", "exec-approvals")))
            .put("device", device).put("auth", JSONObject().put(authName, authValue))
    }

    private fun saved(): JSONObject {
        if (authName != "deviceToken") invalidCredentials()
        val seed = key.encoded
        val encoded = keyPrefix + seed
        try {
            return JSONObject().put("base", base).put("deviceId", id)
                .put("privateKey", encoder.encodeToString(encoded)).put("deviceToken", authValue)
                .put("scopes", JSONArray(scopes)).withString("tlsFingerprint", fingerprint)
        } finally {
            seed.fill(0)
            encoded.fill(0)
        }
    }

    /** Validate hello-ok and return the sanitized handshake plus any credential record needing persistence. */
    internal fun prepare(raw: JSONObject): Pair<ClawHandshake, JSONObject?> {
        if (raw.str("type") != "hello-ok" || raw.number("protocol") != 4L) protocolError()
        val auth = raw.optJSONObject("auth") ?: protocolError()
        if (!auth.isNull("role") && auth.str("role") != "operator") protocolError()
        if (auth.has("deviceTokens") && auth.optJSONArray("deviceTokens") == null) protocolError()
        val entries = auth.optJSONArray("deviceTokens").objects().filter { it.str("role") == "operator" }
        if (entries.size > 1) protocolError()
        val operator = entries.firstOrNull()
        val source = if (!auth.isNull("deviceToken")) auth else operator
        val issued = source?.let { secret("deviceToken", it.str("deviceToken")) }
        val nextToken = issued ?: if (authName == "deviceToken") authValue else null
        if (nextToken == null) {
            throw ClawException("DEVICE_TOKEN_REQUIRED", "OpenClaw did not issue a device token. Check device pairing.")
        }
        val listed = auth.namesOf("scopes")
        val nested = operator.namesOf("scopes")
        val grants = when {
            listed != null -> listed
            auth.has("deviceTokens") -> nested ?: emptyList()
            else -> nested
        }
        val live = grants?.let(ClawProtocol::scopes) ?: scopes
        val statusAccess = grants?.contains("operator.admin") == true
        val pairingAccess = grants?.contains("operator.pairing") == true
        val hello = ClawHandshake.sanitize(raw, live)
        val savedScopes = live
        val tokenChanged = authName != "deviceToken" || nextToken != authValue
        val scopesChanged = grants != null && savedScopes != scopes
        if (!tokenChanged && !scopesChanged) return ClawHandshake(hello, this, statusAccess, pairingAccess) to null
        val next = ClawDevice(base, key, "deviceToken", nextToken, savedScopes, fingerprint)
        return ClawHandshake(hello, next, statusAccess, pairingAccess) to next.saved()
    }

    /** Persist token rotations and scope changes before publishing readiness. */
    fun accept(raw: JSONObject, save: (JSONObject) -> Unit): ClawHandshake {
        val (handshake, record) = prepare(raw)
        if (record != null) {
            try {
                save(record)
            } catch (_: Exception) {
                throw ClawException("SAVE_FAILED", "HQ couldn’t save the OpenClaw sign-in. Unlock local storage and try again.")
            }
        }
        return handshake
    }
}

internal class ClawHandshake(val hello: JSONObject, val device: ClawDevice, private val statusAccess: Boolean = false,
    private val pairingAccess: Boolean = false) {
    val methods = hello.optJSONObject("features").namesOf("methods").orEmpty().toSet()
    val events = hello.optJSONObject("features").namesOf("events").orEmpty().toSet()
    private val scopes = hello.optJSONObject("auth").namesOf("scopes").orEmpty().toSet()
    private val policy = hello.optJSONObject("policy")
    val maxPayload = policy.limit("maxPayload", SOCKET_LIMIT, SOCKET_LIMIT)
    val maxBuffered = policy.limit("maxBufferedBytes", SOCKET_LIMIT, SOCKET_LIMIT)
    val silenceMs = 2L * policy.limit("tickIntervalMs", 30_000, 120_000)

    val administrator get() = statusAccess
    val channelChecks get() = "operator.write" in scopes && "channels.status" in methods

    fun supports(method: String): Boolean = methods.isEmpty() || method in methods
    fun allowed(method: String): Boolean {
        val pairing = com.hqbot.android.clawdevices.deviceReadScopes[method] == "operator.pairing" ||
            method in com.hqbot.android.clawdevices.deviceWriteScopes
        if (pairing) return (pairingAccess || statusAccess) && method in methods
        val needsAdmin = method == "config.patch" || method == "config.schema.lookup" || method == com.hqbot.android.clawpages.CARETAKER ||
            method == com.hqbot.android.clawfiles.SAVE_AGENT_FILE ||
            method in com.hqbot.android.clawlive.liveManagement ||
            method in com.hqbot.android.clawcron.cronWriteScopes ||
            com.hqbot.android.clawcatalog.catalogWriteScopes[method] == "operator.admin" ||
            com.hqbot.android.clawimport.importScopes[method] == "operator.admin" ||
            com.hqbot.android.clawpages.workspaceScopes[method] == "operator.admin" ||
            com.hqbot.android.clawinfo.infoScopes[method] == "operator.admin"
        // A live administrator grant is never persisted or requested on reconnect.
        if (needsAdmin) return statusAccess && method in methods
        if ((method in setOf("question.resolve", "webSearch.test") ||
            method in com.hqbot.android.clawtheme.themeWriteScopes ||
            method in com.hqbot.android.clawvoice.voiceWriteScopes ||
            method in com.hqbot.android.clawboard.boardWriteScopes) && method !in methods) return false
        return ClawProtocol.allowed(method, scopes)
    }

    companion object {
        // Construct a public hello from known fields. Raw hello may contain several tokens and signed URLs.
        fun sanitize(raw: JSONObject, scopes: List<String>): JSONObject {
            val features = JSONObject()
            val input = raw.optJSONObject("features")
            if (raw.has("features") && input == null) protocolError()
            for (key in listOf("methods", "events", "capabilities")) {
                val names = input.namesOf(key) ?: continue
                if (names.any { it.length > 256 || it.any { ch -> ch.isISOControl() } }) protocolError()
                features.put(key, JSONArray(names))
            }
            val policy = JSONObject()
            val limits = raw.optJSONObject("policy")
            for (key in listOf("tickIntervalMs", "maxPayload", "maxBufferedBytes")) {
                limits.number(key)?.takeIf { it > 0 }?.let { policy.put(key, it) }
            }
            val media = limits?.optJSONObject("attachments")
            if (media != null) {
                val attachments = JSONObject()
                for (key in listOf("maxBytes", "maxImageBytes")) {
                    media.number(key)?.takeIf { it > 0 }?.let { attachments.put(key, it) }
                }
                policy.put("attachments", attachments)
            }
            val server = JSONObject()
            for (key in listOf("version", "connId")) {
                val value = raw.optJSONObject("server").str(key)
                if (value.matches(Regex("[a-zA-Z0-9._:+-]{1,160}"))) server.put(key, value)
            }
            return JSONObject().put("type", "hello-ok").put("protocol", 4)
                .put("auth", JSONObject().put("role", "operator").put("scopes", JSONArray(scopes)))
                .put("features", features).put("policy", policy).put("server", server)
        }
    }
}
