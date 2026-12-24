package com.hqbot.android.realtime

import com.hqbot.android.GatewayError
import com.hqbot.android.HqApi
import java.util.Locale
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

internal data class RealtimeOwner(
    val account: String, val profile: String, val session: String, val demo: Boolean
) {
    val valid get() = listOf(account, profile, session).all { value ->
        value.isNotBlank() && value.length <= 1024 && value.none { it.isISOControl() }
    }

    fun matches(api: HqApi) = account == api.accountId && profile == api.profile && demo == api.demo
}

internal enum class RealtimeIssue(val explanation: String) {
    Chat("Open the original conversation to use GPT-Live."),
    Permission("Allow microphone access in Android settings, then start GPT-Live again."),
    Privacy("Android has muted the microphone. Check your privacy controls."),
    Busy("Audio is busy. Finish other calls or recordings and try again."),
    Audio("Check your microphone and audio output, then try again."),
    Route("Your audio output changed. Check your headset before starting again."),
    Focus("Another app needs audio. Start again when you’re ready."),
    Away("The call ended when you left this screen."),
    Unavailable("GPT-Live is unavailable for this Bot. Check the gateway’s voice settings."),
    SignIn("Check your gateway connection and access to this Bot."),
    Provider("The voice service couldn’t start. Check the provider settings on your gateway."),
    Gateway("HQ couldn’t reach the voice gateway. Check your connection."),
    Unsupported("This device couldn’t load WebRTC audio."),
    Invalid("The gateway didn’t return a supported GPT-Live audio session."),
    Connection("GPT-Live disconnected. Check your connection before starting again."),
    Timeout("GPT-Live took too long to connect. Start again when you’re ready."),
    Service("The voice service ended this call."),
    Idle("The call ended after two minutes without speech."),
    Limit("The call reached its one-hour limit."),
    Handoff("GPT-Live requested Bot help. The call ended without sending a message or starting work."),
    ReviewChat("Your Bot needs a decision. The microphone is off. Review the request in Chat."),
    Changed("The conversation changed. Check Chat before continuing."),
    Delivery("Delivery is unconfirmed. Check Chat before sending again."),
    NoReply("The Bot didn’t return a confirmed reply. Check Chat before trying again."),
    ReturnFailed("The reply couldn’t reach GPT-Live. Check Chat for the result."),
    Private("The call ended to keep private or unsupported text out of the draft."),
    Draft("Check Chat before adding this phrase again.")
}

internal class RealtimeFailure(val issue: RealtimeIssue) : Exception(issue.name)

internal enum class RealtimeDialect { Profile, Engines }

private const val ROOT = "/api/audio/voice-live/"
private const val ENGINE = "gpt-live"
private val releaseFormat = Regex("[A-Za-z0-9_.:-]{1,256}")

private fun JSONObject.succeeded() = (!has("ok") || opt("ok") == true) &&
    (!has("success") || opt("success") == true) && isNull("error")

/**
 * The original HermesKit LiveVoiceWire reports GPT availability separately from the
 * profile's default mode. Electron also understands the per-engine table. Never use
 * a different engine's availability or override an explicit denial in that table.
 */
internal fun gptCapability(reply: JSONObject): RealtimeDialect? {
    if (!reply.succeeded()) return null
    if (reply.has("engines")) {
        val entry = reply.optJSONObject("engines")?.optJSONObject(ENGINE) ?: return null
        return if (entry.succeeded() && entry.opt("available") == true) RealtimeDialect.Engines else null
    }
    if (reply.opt("available") != true) return null
    val mode = (reply.opt("mode") as? String)?.trim()?.lowercase(Locale.ROOT)?.replace('_', '-')
    return when {
        reply.opt("ok") == true && (mode in setOf("chained", "gpt-live", "gptlive", "live") ||
            !reply.has("mode")) -> RealtimeDialect.Profile
        mode == ENGINE -> RealtimeDialect.Engines
        else -> null
    }
}

// The SDP is passed through byte for byte. libwebrtc checks the negotiated codecs,
// ICE credentials and DTLS fingerprints. No video, additional media or clear RTP.
internal fun audioDescription(raw: Any?): String {
    val invalid = RealtimeFailure(RealtimeIssue.Invalid)
    val sdp = raw as? String ?: throw invalid
    if (sdp.length !in 1..131_072 || sdp.any { it.isISOControl() && it !in "\r\n\t" } ||
        !sdp.startsWith("v=0\r\n") && !sdp.startsWith("v=0\n")) throw invalid
    val media = sdp.lineSequence().filter { it.startsWith("m=") }.take(3).toList()
    if (media.size != 2 || media.any { it.length > 1024 } ||
        !audioLine.matches(media[0]) || !dataLine.matches(media[1])) throw invalid
    return sdp
}

private val audioLine = Regex("""m=audio [1-9][0-9]{0,4} UDP/TLS/RTP/SAVPF [0-9]+(?: [0-9]+)*""")
private val dataLine = Regex("""m=application [1-9][0-9]{0,4} (?:UDP/|TCP/)?DTLS/SCTP (?:webrtc-datachannel|[0-9]+)""")

/**
 * One instance per explicit start. All requests use HqApi's selected origin and an
 * explicit profile. No chat ID, transcript, history, provider key or URL is needed.
 * Only the optional, single-use cleanup handle outlives the response.
 */
internal class RealtimeGateway(
    private val api: HqApi,
    private val owner: RealtimeOwner,
    private val io: CoroutineDispatcher = Dispatchers.IO
) {
    private val releaseId = AtomicReference<String?>()
    private var capability: RealtimeDialect? = null
    private var attempted = false

    private suspend fun checkOwner() {
        currentCoroutineContext().ensureActive()
        if (owner.demo || !owner.valid || !owner.matches(api)) throw RealtimeFailure(RealtimeIssue.Chat)
    }

    private suspend fun request(
        endpoint: String, timeout: Long, body: JSONObject? = null, receive: (JSONObject) -> Unit
    ) = withContext(io) {
        withTimeout(timeout) {
            checkOwner()
            try {
                val reply = api.request(ROOT + endpoint, if (body == null) "GET" else "POST", body, owner.profile)
                // Do this on the request dispatcher before a cancelled return to the UI
                // can discard a late response containing a billable session handle.
                if (endpoint == "session") {
                    val handle = reply.opt("release_id") as? String
                    if (handle != null && releaseFormat.matches(handle)) releaseId.set(handle)
                }
                checkOwner()
                receive(reply)
            } catch (error: GatewayError) {
                throw RealtimeFailure(when (error.code) {
                    401, 403 -> RealtimeIssue.SignIn
                    404, 405, 503 -> RealtimeIssue.Unavailable
                    429, 502 -> RealtimeIssue.Provider
                    else -> RealtimeIssue.Gateway
                })
            }
        }
    }

    suspend fun checkCapability() {
        check(!attempted && capability == null)
        request("status", 10_000) {
            capability = gptCapability(it) ?: throw RealtimeFailure(RealtimeIssue.Unavailable)
        }
    }

    suspend fun exchange(offer: String): String {
        val dialect = capability ?: throw RealtimeFailure(RealtimeIssue.Unavailable)
        check(!attempted)
        attempted = true
        val body = JSONObject().put("sdp", audioDescription(offer))
        if (dialect == RealtimeDialect.Engines) body.put("engine", ENGINE)
        var answer: String? = null
        request("session", 45_000, body) { reply ->
            val transport = reply.optJSONObject("transport") ?: throw RealtimeFailure(RealtimeIssue.Invalid)
            if (!reply.succeeded() || transport.opt("type") != "webrtc" ||
                !reply.isNull("engine") && reply.opt("engine") != ENGINE) {
                throw RealtimeFailure(RealtimeIssue.Invalid)
            }
            answer = audioDescription(transport.opt("sdp"))
        }
        return answer ?: throw RealtimeFailure(RealtimeIssue.Invalid)
    }

    // Called in the attempt's finally block, including failed negotiation and cancellation.
    // A missing handle is normal on the original iOS-compatible gateway.
    suspend fun release() {
        val handle = releaseId.getAndSet(null) ?: return
        withContext(NonCancellable + io) {
            try {
                withTimeout(10_000) {
                    checkOwner()
                    val body = JSONObject().put("engine", ENGINE).put("release_id", handle)
                    api.request(ROOT + "release", "POST", body, owner.profile)
                }
            } catch (_: Exception) {
                // Best effort. Never replay against a replacement account or store the handle.
            }
        }
    }
}
