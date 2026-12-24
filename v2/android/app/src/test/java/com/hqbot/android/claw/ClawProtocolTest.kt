package com.hqbot.android.claw

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.PKCS8EncodedKeySpec
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

internal const val endpoint = "wss://studio.example/team/gateway"
internal fun json(text: String) = JSONObject(text)
internal fun challenge() = JSONObject().put("nonce", "hq-test-challenge").put("ts", System.currentTimeMillis() - 1000)
internal fun hello(
    token: String = "dt-demo",
    scopes: List<String> = listOf("operator.read", "operator.write", "operator.approvals"),
    methods: List<String>? = null,
): JSONObject = JSONObject().put("type", "hello-ok").put("protocol", 4)
    .put("auth", JSONObject().put("role", "operator").put("scopes", JSONArray(scopes)).put("deviceToken", token))
    .put("features", JSONObject().apply { if (methods != null) put("methods", JSONArray(methods)) })
    .put("policy", JSONObject().put("tickIntervalMs", 60_000))

internal inline fun expectClaw(code: String, body: () -> Unit): ClawException {
    try {
        body()
    } catch (error: ClawException) {
        assertEquals(code, error.code)
        assertFalse(error.toString().contains("fictional-private"))
        assertNull(error.cause)
        return error
    }
    throw AssertionError("Expected a ClawException with code $code")
}

class ClawProtocolTest {
    @Test fun strictWssAndSetupDestination() {
        assertEquals(endpoint, ClawSetup.endpoint(" WSS://STUDIO.example:443/team/gateway "))
        assertEquals("wss://[::1]:18789/a%2Fb/", ClawSetup.endpoint("wss://[::1]:18789/a%2Fb/"))
        for (bad in listOf("ws://127.0.0.1", "https://studio.example", "wss:///gateway", "wss://host:0",
            "wss://host?a=fictional-private", "wss://host#token", "wss://user:fictional-private@host",
            "wss://@host", "wss://host\\path", "wss://host/a b")) {
            expectClaw("INVALID_ADDRESS") { ClawSetup.endpoint(bad) }
        }
        val code = JSONObject().put("url", endpoint).put("bootstrapToken", "demo-bootstrap-456")
            .put("tlsFingerprint", "ab".repeat(32))
        val encoded = Base64.getUrlEncoder().withoutPadding().encodeToString(code.toString().toByteArray())
        val decoded = ClawSetup.fromCode(endpoint, "oc-pair://$encoded")
        assertEquals("demo-bootstrap-456", decoded.getString("bootstrapToken"))
        assertEquals(List(32) { "AB" }.joinToString(":"), decoded.getString("tlsFingerprint"))
        expectClaw("INVALID_ADDRESS") { ClawSetup.fromCode("$endpoint/other", encoded) }
        expectClaw("INVALID_CREDENTIALS") { ClawSetup.fromCode(endpoint, code.put("password", "x").toString()) }
        code.remove("password")
        expectClaw("BOOTSTRAP_TOKEN_INVALID") { ClawSetup.fromCode(endpoint, code.put("expiresAtMs", 1).toString()) }
    }

    @Test fun independentJcaVerificationOfEveryV3ProofAndSavedIdentity() {
        val keyFactory = KeyFactory.getInstance("Ed25519")
        val decode = Base64.getUrlDecoder()
        for (method in listOf("token", "password", "bootstrapToken")) {
            val value = if (method == "password") " spaces | inside " else "fictional-credential"
            val first = ClawDevice.read(endpoint, JSONObject().put(method, value))
            var saved: JSONObject? = null
            val time = challenge()
            for ((i, identity) in listOf(first, first.accept(hello()) { saved = it }.device,
                ClawDevice.read(endpoint, saved!!)).withIndex()) {
                val params = identity.connectParams(time)
                val device = params.getJSONObject("device")
                val auth = params.getJSONObject("auth")
                val client = params.getJSONObject("client")
                val raw = decode.decode(device.getString("publicKey"))
                assertEquals(32, raw.size)
                assertEquals(4, params.getInt("minProtocol"))
                assertEquals(4, params.getInt("maxProtocol"))
                assertEquals("operator", params.getString("role"))
                assertEquals("openclaw-android", client.getString("id"))
                assertEquals("android", client.getString("platform"))
                assertEquals("mobile", client.getString("deviceFamily"))
                assertEquals("ui", client.getString("mode"))
                assertEquals(first.id, device.getString("id"))
                assertEquals(MessageDigest.getInstance("SHA-256").digest(raw).joinToString("") { "%02x".format(it) }, first.id)
                val publicKey = keyFactory.generatePublic(X509EncodedKeySpec(decode.decode("MCowBQYDK2VwAyEA") + raw))
                assertEquals(time.getLong("ts"), device.getLong("signedAt"))
                assertEquals("hq-test-challenge", device.getString("nonce"))
                val signedSecret = if (i > 0) "dt-demo" else if (method == "password") "" else value
                assertEquals(1, auth.length())
                assertEquals(if (i > 0) "dt-demo" else value, auth.getString(if (i > 0) "deviceToken" else method))
                val expected = listOf("v3", first.id, "openclaw-android", "ui", "operator",
                    "operator.read,operator.write,operator.approvals", time.getLong("ts").toString(),
                    signedSecret, "hq-test-challenge", "android", "mobile").joinToString("|")
                val verifier = Signature.getInstance("Ed25519")
                verifier.initVerify(publicKey)
                verifier.update(expected.toByteArray())
                assertTrue(verifier.verify(decode.decode(device.getString("signature"))))
                assertFalse(params.toString().contains("privateKey"))
            }
            assertNotNull(keyFactory.generatePrivate(PKCS8EncodedKeySpec(decode.decode(saved!!.getString("privateKey")))))
            assertFalse(saved!!.has(method))
            assertEquals(first.id, saved!!.getString("deviceId"))
            expectClaw("INVALID_CREDENTIALS") { ClawDevice.read("$endpoint/other", saved!!) }
            expectClaw("INVALID_CREDENTIALS") { ClawDevice.read(endpoint, saved!!.put("privateKey", "a".repeat(64))) }
        }
    }

    @Test fun invalidCredentialsAndChallengesAreRejectedBeforeSigning() {
        for (raw in listOf("{}", """{"password":" "}""", """{"token":"t","password":"p"}""",
            """{"deviceToken":"without-key"}""", """{"token":"abc\nxyz"}""", """{"token":"a","management":true}""",
            """{"token":null}""", """{"token":"a","scopes":["operator.admin"]}""")) {
            expectClaw("INVALID_CREDENTIALS") { ClawDevice.read(endpoint, json(raw)) }
        }
        val identity = ClawDevice.read(endpoint, json("""{"token":"sample"}"""))
        for (bad in listOf(JSONObject().put("nonce", "n"), challenge().put("ts", -1), challenge().put("ts", 1.5),
            challenge().put("ts", "0"), challenge().put("ts", System.currentTimeMillis() + 600_000L),
            challenge().put("nonce", "   "), challenge().put("nonce", "n|x"), challenge().put("nonce", "n".repeat(4097)))) {
            expectClaw("BAD_CHALLENGE") { identity.connectParams(bad) }
        }
        expectClaw("PROTOCOL_MISMATCH") { ClawProtocol.decode("{}".repeat(2)) }
        expectClaw("PROTOCOL_MISMATCH") { ClawProtocol.decode("[".repeat(150) + "]".repeat(150)) }
    }

    @Test fun bootstrapHandoffChoosesOnlyOperatorAndRotationsPersistBeforeReady() {
        val device = ClawDevice.read(endpoint, json("""{"bootstrapToken":"setup"}"""))
        val nested = json("""{"method":"bootstrapToken","deviceTokens":[{"role":"node","deviceToken":"ignore-me"},
            {"role":"operator","deviceToken":"one","scopes":["operator.sessions.write"]}]}""")
        val saves = mutableListOf<JSONObject>()
        val first = device.accept(hello().put("auth", nested)) { saves.add(it) }
        assertEquals("one", saves.single().getString("deviceToken"))
        assertTrue(first.allowed("chat.send"))
        assertTrue(first.allowed("agents.list"))
        assertFalse(first.allowed("exec.approval.resolve"))
        assertFalse(first.hello.toString().contains("deviceToken"))
        val unchanged = first.device.accept(hello("one", emptyList())) { saves.add(it) }
        assertFalse(unchanged.allowed("chat.send"))
        assertFalse(unchanged.allowed("chat.history"))
        assertFalse(unchanged.allowed("agents.list"))
        assertEquals(2, saves.size)
        assertEquals("one", saves.last().getString("deviceToken"))
        assertEquals(0, saves.last().getJSONArray("scopes").length())
        assertEquals(0, unchanged.device.connectParams(challenge()).getJSONArray("scopes").length())
        val sameEmpty = unchanged.device.accept(hello("one", listOf("operator.pairing"))) { fail() }
        assertFalse(sameEmpty.allowed("chat.history"))
        val unrelated = first.device.accept(hello("one", listOf("operator.pairing"))) { saves.add(it) }
        assertFalse(unrelated.allowed("chat.history"))
        assertFalse(unrelated.allowed("sessions.list"))
        assertEquals(3, saves.size)
        assertEquals(0, saves.last().getJSONArray("scopes").length())
        val omittedToken = first.device.accept(
            hello("one", listOf("operator.read")).apply { getJSONObject("auth").remove("deviceToken") },
        ) { saves.add(it) }
        assertEquals(4, saves.size)
        assertEquals("one", saves.last().getString("deviceToken"))
        assertEquals("operator.read", omittedToken.device.connectParams(challenge()).getJSONArray("scopes").getString(0))
        val rotated = first.device.accept(hello("two", listOf("operator.admin"))) { saves.add(it) }
        assertEquals("two", saves.last().getString("deviceToken"))
        assertFalse(saves.last().toString().contains("operator.admin"))
        assertFalse(rotated.allowed("device.token.rotate"))
        assertFalse(rotated.allowed("approval.resolve"))
        assertTrue(rotated.allowed("exec.approval.list"))
        assertEquals(saves.first().getString("privateKey"), saves.last().getString("privateKey"))
    }

    @Test fun invalidHelloOrStorageFailureNeverCommitsSignIn() {
        val device = ClawDevice.read(endpoint, json("""{"password":"fictional-private"}"""))
        for (bad in listOf(hello().put("protocol", 3), hello().put("protocol", "4"), hello().put("type", "hello"),
            hello().apply { getJSONObject("auth").put("role", "node") },
            hello().apply { getJSONObject("auth").put("scopes", "operator.write") },
            hello().apply { getJSONObject("features").put("methods", "chat.send") })) {
            expectClaw("PROTOCOL_MISMATCH") { device.accept(bad) { fail() } }
        }
        expectClaw("DEVICE_TOKEN_REQUIRED") { device.accept(hello().put("auth", JSONObject())) { fail() } }
        expectClaw("SAVE_FAILED") { device.accept(hello()) { throw IllegalStateException("fictional-private") } }
        assertTrue(device.connectParams(challenge()).getJSONObject("auth").has("password"))
    }

    @Test fun deviceTokensWithoutTopLevelScopesFailClosedAndNullRoleOrTokenFallback() {
        val device = ClawDevice.read(endpoint, json("""{"token":"demo-token"}"""))
        val nodeOnly = json("""{"type":"hello-ok","protocol":4,"auth":{"deviceTokens":[{"role":"node","deviceToken":"skip"}]},"features":{}}""")
        expectClaw("DEVICE_TOKEN_REQUIRED") { device.accept(nodeOnly) { fail() } }

        val saved = mutableListOf<JSONObject>()
        val noScopesOnOp = json("""{"type":"hello-ok","protocol":4,"auth":{"role":null,"deviceToken":null,
            "deviceTokens":[{"role":"operator","deviceToken":"op-tok"}]},"features":{}}""")
        val accepted = device.accept(noScopesOnOp) { saved.add(it) }
        assertEquals("op-tok", saved.single().getString("deviceToken"))
        assertFalse(accepted.allowed("chat.history"))
        assertFalse(accepted.allowed("agents.list"))
        assertFalse(accepted.allowed("chat.send"))
        assertEquals(0, accepted.hello.getJSONObject("auth").getJSONArray("scopes").length())

        val conflictSaved = mutableListOf<JSONObject>()
        val conflictingTopEmpty = json("""{"type":"hello-ok","protocol":4,"auth":{"role":"operator","scopes":[],
            "deviceTokens":[{"role":"operator","deviceToken":"nested-one","scopes":["operator.sessions.write"]}]},"features":{}}""")
        val restricted = device.accept(conflictingTopEmpty) { conflictSaved.add(it) }
        assertEquals("nested-one", conflictSaved.single().getString("deviceToken"))
        assertEquals(0, conflictSaved.single().getJSONArray("scopes").length())
        assertEquals(0, restricted.device.connectParams(challenge()).getJSONArray("scopes").length())
        assertFalse(restricted.allowed("chat.send"))
        assertFalse(restricted.allowed("chat.history"))
    }

    @Test fun onlySafePairingIdsAndFixedErrorsAreExposed() {
        for (id in listOf("pair-demo-42", "latest", "bad\nfictional-private", ".invalid", "x".repeat(129))) {
            val error = JSONObject().put("code", "NOT_PAIRED").put("message", "fictional-private")
                .put("details", JSONObject().put("pairingRequestId", id))
            val failure = gatewayError(error, true)
            assertEquals(if (id == "pair-demo-42") id else null, failure.pairingRequestId)
            assertFalse(failure.message!!.contains("fictional-private"))
        }
        val error = json("""{"code":"UNAUTHORIZED","message":"fictional-private","details":{"code":"AUTH_BOOTSTRAP_TOKEN_INVALID"}}""")
        assertEquals("BOOTSTRAP_TOKEN_INVALID", gatewayError(error, true).code)
        assertFalse(gatewayError(error, true).message!!.contains("fictional-private"))
        assertEquals(3000L, gatewayError(json("""{"code":"RATE_LIMITED","retryAfterMs":3000}"""), true).retryAfterMs)
    }
}
