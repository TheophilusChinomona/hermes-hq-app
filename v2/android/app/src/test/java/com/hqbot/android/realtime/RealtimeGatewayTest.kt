package com.hqbot.android.realtime

import com.hqbot.android.HqApi
import java.io.IOException
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

internal const val STATUS_PATH = "/api/audio/voice-live/status"
internal const val SESSION_PATH = "/api/audio/voice-live/session"
internal const val RELEASE_PATH = "/api/audio/voice-live/release"

internal const val OFFER = "v=0\r\no=- 12 34 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n" +
    "m=audio 9 UDP/TLS/RTP/SAVPF 111 9 0 8\r\na=mid:0\r\n" +
    "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=mid:1\r\n"
internal val ANSWER = OFFER.replace("12 34", "56 78")
internal fun audioSession(): JSONObject = JSONObject().put("ok", true)
    .put("transport", JSONObject().put("type", "webrtc").put("sdp", ANSWER))
    .put("release_id", "sample:one-2").put("token", "unused-example").put("url", "https://example.invalid")

internal class RecordedRequest(val path: String, val method: String, val body: JSONObject?, val profile: String)

internal class SampleGateway(override var demo: Boolean = false) : HqApi {
    override var accountId = "fictional-gateway"
    override var profile = "ivy"
    override val profiles = listOf("ivy", "jasper")
    val owner get() = RealtimeOwner(accountId, profile, "garden-local-chat", demo)
    val calls = mutableListOf<RecordedRequest>()
    val routes get() = calls.map { it.path }
    var status: suspend () -> JSONObject = { JSONObject("""{"engines":{"gpt-live":{"available":true}}}""") }
    var session: suspend () -> JSONObject = { audioSession() }
    var release: suspend () -> JSONObject = { JSONObject().put("ok", true) }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        calls += RecordedRequest(path, method, body, profile)
        return when (path) {
            STATUS_PATH -> status()
            SESSION_PATH -> session()
            RELEASE_PATH -> release()
            else -> throw AssertionError("Unexpected endpoint")
        }
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject = throw AssertionError("Unexpected RPC")
    override suspend fun download(path: String, profile: String): ByteArray = throw AssertionError("Unexpected download")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        throw AssertionError("Unexpected upload")
}

class RealtimeGatewayTest {
    @Test fun profileStatusAndExplicitMultiEngineStatusAreSeparate() {
        fun read(raw: String) = gptCapability(JSONObject(raw))
        assertEquals(RealtimeDialect.Profile, read("""{"ok":true,"mode":"gpt-live","available":true}"""))
        assertEquals(RealtimeDialect.Profile, read("""{"ok":true,"mode":" GPT_LIVE ","available":true}"""))
        assertEquals(RealtimeDialect.Profile, read("""{"ok":true,"mode":"chained","available":true}"""))
        assertEquals(RealtimeDialect.Engines, read("""{"engines":{"gpt-live":{"available":true}}}"""))
        assertEquals(RealtimeDialect.Engines, read("""{"mode":"gpt-live","available":true}"""))
        listOf(
            """{}""", """{"ok":false,"available":true}""",
            """{"mode":"grok-live","ok":true,"available":true}""",
            """{"mode":"chained","available":true}""",
            """{"ok":true,"mode":"gpt-live","available":"true"}""",
            """{"ok":true,"available":false,"reason":"missing_key"}""",
            """{"error":"offline","engines":{"gpt-live":{"available":true}}}""",
            """{"engines":{"grok-live":{"available":true}}}""",
            """{"engines":{"gpt-live":{"available":1}}}""",
            """{"mode":"gpt-live","available":true,"engines":{"gpt-live":{"available":false}}}"""
        ).forEach { assertNull(read(it)) }
    }

    @Test fun legacyOfferIsExactAndUsesOnlyTheOriginalProfile() = runTest {
        val api = SampleGateway()
        api.status = { JSONObject("""{"ok":true,"mode":"chained","available":true}""") }
        api.session = { audioSession().apply { remove("release_id") } }
        val gateway = RealtimeGateway(api, api.owner, StandardTestDispatcher(testScheduler))
        gateway.checkCapability()
        assertEquals(ANSWER, gateway.exchange(OFFER))
        gateway.release()
        assertEquals(listOf(STATUS_PATH, SESSION_PATH), api.routes)
        assertTrue(api.calls.all { it.profile == "ivy" })
        assertEquals(listOf("GET", "POST"), api.calls.map { it.method })
        assertNull(api.calls.first().body)
        val post = requireNotNull(api.calls.last().body)
        assertEquals(1, post.length())
        assertEquals(OFFER, post.getString("sdp"))
    }

    @Test fun modernOfferAndReleaseAreOneShotAndNeverContainConversationData() = runTest {
        val api = SampleGateway()
        val gateway = RealtimeGateway(api, api.owner, StandardTestDispatcher(testScheduler))
        assertTrue(runCatching { gateway.exchange(OFFER) }.isFailure)
        assertTrue(api.calls.isEmpty())
        gateway.checkCapability()
        assertEquals(ANSWER, gateway.exchange(OFFER))
        assertTrue(runCatching { gateway.exchange(OFFER) }.isFailure)
        gateway.release()
        gateway.release()
        assertEquals(listOf(STATUS_PATH, SESSION_PATH, RELEASE_PATH), api.routes)
        assertEquals(listOf("GET", "POST", "POST"), api.calls.map { it.method })
        val post = requireNotNull(api.calls[1].body)
        assertEquals(setOf("engine", "sdp"), post.keys().asSequence().toSet())
        assertEquals("gpt-live", post.getString("engine"))
        assertEquals(OFFER, post.getString("sdp"))
        val release = requireNotNull(api.calls.last().body)
        assertEquals(setOf("engine", "release_id"), release.keys().asSequence().toSet())
        assertEquals("sample:one-2", release.getString("release_id"))
        assertEquals("gpt-live", release.getString("engine"))
        assertTrue(api.calls.all { it.profile == "ivy" })
    }

    @Test fun rejectsUnexpectedMediaAndKeepsValidDescriptionsUnchanged() {
        assertSame(OFFER, audioDescription(OFFER))
        assertEquals(ANSWER.replace("\r\n", "\n"), audioDescription(ANSWER.replace("\r\n", "\n")))
        val bad = listOf(
            null, 5, "v=0", "bad\r\n" + OFFER, OFFER + "\u0000", OFFER + "a=" + "x".repeat(131_072),
            OFFER.replace("m=audio", "m=video"), OFFER.replace("UDP/TLS/RTP/SAVPF", "RTP/AVP"),
            OFFER.replace("m=application", "m=text"), OFFER.replace("m=audio 9", "m=audio 0"),
            OFFER + "m=video 9 UDP/TLS/RTP/SAVPF 95\r\n", OFFER + "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n",
            OFFER.substringBefore("m=application")
        )
        for (value in bad) assertEquals(RealtimeIssue.Invalid,
            (runCatching { audioDescription(value) }.exceptionOrNull() as RealtimeFailure).issue)
    }

    @Test fun invalidOfferDoesNotCreateASession() = runTest {
        val api = SampleGateway()
        val gateway = RealtimeGateway(api, api.owner, StandardTestDispatcher(testScheduler))
        gateway.checkCapability()
        assertTrue(runCatching { gateway.exchange(OFFER.replace("audio", "video")) }.isFailure)
        gateway.release()
        assertEquals(listOf(STATUS_PATH), api.routes)
    }

    @Test fun unusableAnswersStillReleaseOnlyAVerifiedHandle() = runTest {
        for (bad in listOf(
            audioSession().put("ok", false),
            audioSession().put("success", "true"),
            audioSession().put("engine", "grok-live"),
            audioSession().put("transport", JSONObject().put("type", "websocket")),
            audioSession().apply { getJSONObject("transport").put("sdp", OFFER + "\u0000") }
        )) {
            val api = SampleGateway()
            api.session = { bad }
            api.release = { throw IOException("fictional error") }
            val gateway = RealtimeGateway(api, api.owner, StandardTestDispatcher(testScheduler))
            gateway.checkCapability()
            val failure = runCatching { gateway.exchange(OFFER) }.exceptionOrNull() as RealtimeFailure
            assertEquals(RealtimeIssue.Invalid, failure.issue)
            assertFalse(failure.toString().contains("unused-example"))
            gateway.release()
            gateway.release()
            assertEquals(listOf(STATUS_PATH, SESSION_PATH, RELEASE_PATH), api.routes)
        }
        for (bad in listOf("x\n", "/wrong", "a".repeat(257), 9)) {
            val api = SampleGateway()
            api.session = { audioSession().put("release_id", bad) }
            val gateway = RealtimeGateway(api, api.owner, StandardTestDispatcher(testScheduler))
            gateway.checkCapability()
            gateway.exchange(OFFER)
            gateway.release()
            assertEquals(listOf(STATUS_PATH, SESSION_PATH), api.routes)
        }
    }

    @Test fun releaseAndOffersNeverFollowAnAccountOrBotSwitch() = runTest {
        val io = StandardTestDispatcher(testScheduler)
        val api = SampleGateway()
        val gateway = RealtimeGateway(api, api.owner, io)
        gateway.checkCapability()
        api.profile = "jasper"
        assertTrue(runCatching { gateway.exchange(OFFER) }.isFailure)
        assertEquals(listOf(STATUS_PATH), api.routes)
        val second = RealtimeGateway(api, api.owner, io)
        second.checkCapability()
        second.exchange(OFFER)
        api.accountId = "another-gateway"
        second.release()
        assertEquals(listOf(STATUS_PATH, STATUS_PATH, SESSION_PATH), api.routes)
        val demo = SampleGateway(true)
        assertTrue(runCatching { RealtimeGateway(demo, demo.owner, io).checkCapability() }.isFailure)
        assertTrue(demo.calls.isEmpty())
    }
}
