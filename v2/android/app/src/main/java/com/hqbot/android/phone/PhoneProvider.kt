package com.hqbot.android.phone

import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.Callback
import okhttp3.CookieJar
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okio.BufferedSink
import org.json.JSONArray
import org.json.JSONObject

// The public Apple pin has a placeholder host. These are the endpoints and payloads of
// electron/samplehost.ts. A phone request never uses an HQ gateway, RPC, proxy URL or chat token.
internal enum class PhoneMethod { GET, POST, PATCH }

internal class PhoneRequest(
    val parts: List<String>,
    val query: Map<String, String> = emptyMap(),
    val method: PhoneMethod = PhoneMethod.GET,
    val body: JSONObject? = null,
    val once: String? = null
) {
    init {
        require(parts.isNotEmpty())
        parts.forEach { phoneResource(it) }
        if (method == PhoneMethod.GET) require(once == null && body == null)
        else {
            require(body != null && query.isEmpty())
            phoneResource(requireNotNull(once))
        }
    }

    fun url() = "https://api.samplehost.invalid/v2/".toHttpUrl().newBuilder().apply {
        parts.forEach { addPathSegment(it) }
        this@PhoneRequest.query.forEach { (key, value) -> addQueryParameter(key, value) }
    }.build()

    override fun toString() = "PhoneRequest($method)"
}

internal fun interface PhoneWire {
    suspend fun exchange(request: PhoneRequest): JSONObject
}

internal class PhoneKey private constructor(val value: String) {
    override fun toString() = "PhoneKey"

    companion object {
        fun from(input: String): PhoneKey {
            val key = input.trim()
            phoneRequire(key.length in 12..1024 && key.all { it.code in 33..126 },
                "Enter a samplehost API key without spaces.")
            return PhoneKey(key)
        }
    }
}

private const val RESPONSE_LIMIT = 4L * 1024 * 1024
private const val BAD_RESPONSE = "Couldn’t verify the samplehost response. Check the provider before continuing."
private const val OFFLINE = "samplehost didn’t confirm the request. Check the provider before continuing."

// OkHttp can otherwise follow a Retry-After: 0 response even when connection retries are off.
private class OneAttemptBody(text: String) : RequestBody() {
    private val bytes = text.toByteArray(Charsets.UTF_8)
    override fun contentType() = "application/json; charset=utf-8".toMediaType()
    override fun contentLength() = bytes.size.toLong()
    override fun isOneShot() = true
    override fun writeTo(sink: BufferedSink) { sink.write(bytes) }
}

private fun echoes(value: Any?, key: String): Boolean = when (value) {
    is String -> value.contains(key)
    is JSONObject -> value.keys().asSequence().any { it.contains(key) || echoes(value.opt(it), key) }
    is JSONArray -> (0 until value.length()).any { echoes(value.opt(it), key) }
    else -> false
}

internal class samplehostWire(private val key: PhoneKey) : PhoneWire {
    private companion object {
        val client by lazy {
            OkHttpClient.Builder()
                .cookieJar(CookieJar.NO_COOKIES)
                .cache(null)
                .followRedirects(false)
                .followSslRedirects(false)
                .retryOnConnectionFailure(false)
                .connectTimeout(10, TimeUnit.SECONDS)
                .readTimeout(20, TimeUnit.SECONDS)
                .build()
        }
    }

    override suspend fun exchange(request: PhoneRequest): JSONObject = suspendCancellableCoroutine { continuation ->
        phoneRequire(request.parts.none { key.value in it } &&
            request.query.values.none { key.value in it } && !echoes(request.body, key.value),
            "Keep the API key out of call details.")
        val wire = Request.Builder().url(request.url())
            .header("Authorization", "Bearer " + key.value)
            .header("Accept", "application/json")
            .header("Cache-Control", "no-store")
            .apply { request.once?.let { header("Idempotency-Key", it) } }
            .method(request.method.name, request.body?.let { OneAttemptBody(it.toString()) })
            .build()
        val call = client.newCall(wire)
        call.timeout().timeout(if (request.method == PhoneMethod.GET) 12_500L else 25_000L, TimeUnit.MILLISECONDS)
        continuation.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (continuation.isActive) continuation.resumeWithException(PhoneProblem(OFFLINE))
            }

            override fun onResponse(call: Call, response: Response) {
                val result = try {
                    response.use { decode(request, it) }
                } catch (problem: Exception) {
                    if (continuation.isActive) continuation.resumeWithException(problem as? PhoneProblem
                        ?: PhoneProblem(BAD_RESPONSE))
                    return
                }
                if (continuation.isActive) continuation.resume(result)
            }
        })
    }

    private fun decode(request: PhoneRequest, response: Response): JSONObject {
        fun json(limit: Long): JSONObject {
            val body = response.body ?: throw PhoneProblem(BAD_RESPONSE)
            phoneRequire(body.contentLength() <= limit, BAD_RESPONSE)
            val source = body.source()
            phoneRequire(!source.request(limit + 1L), BAD_RESPONSE)
            return JSONObject(source.readUtf8())
        }
        if (!response.isSuccessful) {
            val status = response.code
            if (status in 400..499 && status !in setOf(408, 409)) {
                val ended = request.parts.first() == "calls" && request.parts.size > 1 &&
                    status in setOf(400, 404, 422) && runCatching {
                        json(65_536).optJSONArray("errors")?.objects()?.any {
                            it.opt("code")?.toString() == "90018"
                        } == true
                    }.getOrDefault(false)
                throw PhoneRefused(status, ended)
            }
            throw PhoneProblem(OFFLINE)
        }
        val result = json(RESPONSE_LIMIT)
        phoneRequire(!echoes(result, key.value), BAD_RESPONSE)
        return result
    }
}

internal data class PhoneLine(val id: String, val number: String, val connection: String, val country: String)
internal data class VoiceApp(
    val id: String, val name: String, val active: Boolean, val outbound: String, val events: PhoneHook?,
    val revision: String, val canRepair: Boolean
)
internal data class VoiceProfile(
    val id: String, val name: String, val enabled: Boolean, val countries: List<String>, val revision: String
)
internal data class AssistantRef(val id: String, val name: String)
internal class AssistantInfo(
    val ref: AssistantRef,
    val features: List<String>,
    val telephony: JSONObject?,
    val model: String,
    val quality: List<String>,
    val revision: String
) {
    val compatible get() = !Regex("(?i)gpt[-_ ]?live|realtime").containsMatchIn(model)
    val enabled get() = "telephony" in features && telephony != null
    // samplehost defaults to recording when the flag is missing. Never infer "off".
    val recording get() = telephony?.optJSONObject("recording_settings")?.opt("enabled") != false
}

internal data class PhoneDirectory(
    val numbers: List<PhoneLine>,
    val connections: List<VoiceApp>,
    val profiles: List<VoiceProfile>,
    val assistants: List<AssistantRef>,
    val balance: String?
) {
    override fun toString() = "PhoneDirectory"
}

internal class PhoneApi(private val wire: PhoneWire) {
    private suspend fun read(vararg parts: String, query: Map<String, String> = emptyMap()) =
        wire.exchange(PhoneRequest(parts.toList(), query))

    private suspend fun readOne(vararg parts: String): JSONObject {
        val raw = read(*parts)
        val row = raw.optJSONObject("data") ?: raw
        if (parts.size > 1) phoneRequire(row.word("id") == parts.last(), BAD_RESPONSE)
        return row
    }

    private suspend fun all(vararg parts: String, size: Int = 100): List<JSONObject> {
        val rows = mutableListOf<JSONObject>()
        var bytes = 0L
        for (page in 1..25) {
            val raw = read(*parts, query = mapOf("page[size]" to "$size", "page[number]" to "$page"))
            val items = raw.optJSONArray("data") ?: throw PhoneProblem(BAD_RESPONSE)
            phoneRequire(items.length() <= size, BAD_RESPONSE)
            bytes += withContext(Dispatchers.Default) { items.toString().toByteArray().size.toLong() }
            phoneRequire(bytes <= 2 * RESPONSE_LIMIT, "The phone list is too large to review.")
            rows.addAll(items.objects())
            val meta = raw.optJSONObject("meta")
            val total = if (meta == null || meta.isNull("total_pages")) 1
                else meta.opt("total_pages")?.toString()?.toIntOrNull() ?: throw PhoneProblem(BAD_RESPONSE)
            phoneRequire(total >= 0 && (total > 0 || rows.isEmpty()), BAD_RESPONSE)
            if (page >= total) return rows
            phoneRequire(items.length() > 0, BAD_RESPONSE)
        }
        throw PhoneProblem("There are too many phone service items to review.")
    }

    private suspend fun write(method: PhoneMethod, vararg parts: String, body: JSONObject, command: String): JSONObject {
        val raw = wire.exchange(PhoneRequest(parts.toList(), method = method, body = body, once = command))
        phoneRequire(raw.isNull("errors") || raw.optJSONArray("errors")?.length() == 0, BAD_RESPONSE)
        return raw.optJSONObject("data") ?: raw
    }

    private fun line(row: JSONObject): PhoneLine {
        val number = row.word("phone_number")
        phoneRequire(number.isNotBlank() && phoneDestination(number) == number &&
            (row.isNull("status") || row.word("status") == "active"), "Choose an active caller number.")
        return PhoneLine(phoneResource(row.word("id")), number, row.word("connection_id"),
            row.word("country_iso_alpha2").ifEmpty { row.word("country_code") }
                .uppercase().takeIf { it.matches(Regex("[A-Z]{2}")) }.orEmpty())
    }

    private fun ref(row: JSONObject): AssistantRef {
        val id = phoneResource(row.word("id"))
        return AssistantRef(id, displayWords(row.word("name"), 128).ifBlank { id })
    }

    private fun app(row: JSONObject): VoiceApp {
        val id = phoneResource(row.word("id"))
        val name = row.word("application_name")
        // A display fallback is safe in a picker. Never PATCH it back over the provider's name.
        val canRepair = name.isNotBlank() && name == name.trim() && cleanPhoneWords(name, 256)
        return VoiceApp(id, if (canRepair) name else id,
            row.opt("active") == true, row.optJSONObject("outbound")?.word("outbound_voice_profile_id").orEmpty(),
            runCatching { PhoneHook.parse(row.word("webhook_event_url")) }.getOrNull(), phoneRevision(row), canRepair)
    }

    private fun profile(row: JSONObject): VoiceProfile {
        val id = phoneResource(row.word("id"))
        val countries = row.optJSONArray("whitelisted_destinations")?.words().orEmpty().map { it.uppercase() }
        phoneRequire(countries.size <= 250 && countries.all { it.matches(Regex("[A-Z]{2}")) },
            "Check the outbound destinations in samplehost.")
        return VoiceProfile(id, displayWords(row.word("name"), 128).ifBlank { id },
            row.opt("enabled") == true, countries, phoneRevision(row))
    }

    suspend fun balance(): String? = phoneReadOrNull {
        val result = readOne("balance")
        val amount = result.word("balance")
        val currency = result.word("currency")
        if (amount.matches(Regex("""-?[0-9]{1,18}(?:\.[0-9]{1,10})?""")) &&
            currency.matches(Regex("[A-Z]{3}"))) "$currency $amount" else null
    }

    // Never turn an unreadable directory into an offer to create replacement resources.
    suspend fun directory(): PhoneDirectory = coroutineScope {
        val lines = all("phone_numbers", size = 250).filter {
            it.isNull("status") || it.word("status") == "active"
        }.map(::line)
        val connections = async { all("call_control_applications").map(::app) }
        val profiles = async { all("outbound_voice_profiles").map(::profile) }
        val assistants = async { all("ai", "assistants").map(::ref) }
        val balanceRead = async { balance() }
        val directory = PhoneDirectory(lines, connections.await(), profiles.await(), assistants.await(), balanceRead.await())
        fun unique(list: List<String>) = phoneRequire(list.distinct().size == list.size, BAD_RESPONSE)
        unique(lines.map { it.id })
        unique(lines.map { it.number })
        unique(directory.connections.map { it.id })
        unique(directory.assistants.map { it.id })
        unique(directory.profiles.map { it.id })
        directory
    }

    suspend fun number(id: String) = line(readOne("phone_numbers", id))
    suspend fun application(id: String) = app(readOne("call_control_applications", id))
    suspend fun outbound(id: String) = profile(readOne("outbound_voice_profiles", id))

    suspend fun assistant(id: String): AssistantInfo {
        val row = readOne("ai", "assistants", id)
        val tel = row.optJSONObject("telephony_settings")
        phoneRequire((row.isNull("telephony_settings") || tel != null) &&
            (row.isNull("enabled_features") || row.optJSONArray("enabled_features") != null) &&
            (tel == null || tel.isNull("recording_settings") || tel.optJSONObject("recording_settings") != null),
            "Check the assistant’s telephony settings in the portal.")
        val model = row.optJSONObject("transcription")?.word("model")
        val quality = buildList {
            if (!model.isNullOrBlank() && model != "deepgram/flux") add("speech recognition")
            if (row.optJSONObject("interruption_settings")?.opt("enable") == false) add("interruptions")
            if (tel != null) {
                if (tel.optInt("user_idle_timeout_secs", 180) < 60) add("silence timeout")
                if (tel.optInt("user_idle_reply_secs", 5) > 6) add("answer delay")
                if (tel.optInt("greeting_delay_ms", 400) > 1000) add("greeting delay")
                if (tel.word("noise_suppression").let { it.isNotBlank() && it != "aicoustics" }) add("noise suppression")
            }
        }
        return AssistantInfo(ref(row), row.optJSONArray("enabled_features")?.words().orEmpty(), tel,
            row.word("model"), quality, phoneRevision(row))
    }

    suspend fun createOutbound(country: String): String {
        val body = jsonOf("name" to "HQ Bot calls", "traffic_type" to "conversational",
            "enabled" to true, "whitelisted_destinations" to JSONArray(listOf(country)))
        return phoneResource(write(PhoneMethod.POST, "outbound_voice_profiles", body = body, command = phoneId()).word("id"))
    }

    suspend fun configureApp(existing: VoiceApp?, outbound: String, webhook: PhoneHook): String {
        val body = jsonOf("application_name" to (existing?.name ?: "HQ Bot Voice"), "active" to true,
            "webhook_api_version" to "2", "webhook_event_url" to webhook.url,
            "outbound" to jsonOf("outbound_voice_profile_id" to phoneResource(outbound)))
        return if (existing == null) {
            phoneResource(write(PhoneMethod.POST, "call_control_applications", body = body, command = phoneId()).word("id"))
        } else {
            write(PhoneMethod.PATCH, "call_control_applications", existing.id, body = body, command = phoneId())
            existing.id
        }
    }

    suspend fun configureAssistant(existing: AssistantInfo?, recording: Boolean, optimize: Boolean): String {
        // Copy the complete telephony object, including any default TeXML app and recording channels.
        val tel = existing?.telephony?.let { JSONObject(it.toString()) } ?: JSONObject()
        val capture = tel.optJSONObject("recording_settings") ?: JSONObject()
        tel.put("recording_settings", capture.put("enabled", recording))
        val body = jsonOf("telephony_settings" to tel)
        if (existing == null || optimize) {
            tel.put("noise_suppression", "aicoustics").put("greeting_delay_ms", 400)
                .put("time_limit_secs", CALL_SECONDS).put("user_idle_timeout_secs", 180).put("user_idle_reply_secs", 5)
            body.put("enabled_features", JSONArray((existing?.features.orEmpty() + "telephony").distinct()))
                .put("transcription", jsonOf("model" to "deepgram/flux", "language" to "auto",
                    "settings" to jsonOf("eot_threshold" to 0.55, "eager_eot_threshold" to 0.35, "eot_timeout_ms" to 3000)))
                .put("interruption_settings", jsonOf("enable" to true, "disable_greeting_interruption" to false,
                    "interrupt_prediction_threshold" to 0.4))
        }
        return if (existing == null) {
            body.put("name", "HQ Bot Caller").put("greeting", "")
                .put("instructions", "Identify yourself as an AI assistant and follow the purpose provided for each call.")
            phoneResource(write(PhoneMethod.POST, "ai", "assistants", body = body, command = phoneId()).word("id"))
        } else {
            write(PhoneMethod.POST, "ai", "assistants", existing.ref.id, body = body, command = phoneId())
            existing.ref.id
        }
    }

    suspend fun link(line: PhoneLine, appId: String) {
        write(PhoneMethod.PATCH, "phone_numbers", line.id, body = jsonOf("connection_id" to phoneResource(appId)),
            command = phoneId())
    }

    suspend fun dial(intent: DialIntent, command: String): DialReceipt {
        val data = write(PhoneMethod.POST, "calls", body = intent.body(command), command = command)
        // A missing optional leg only disables event lookup. Preserve a valid stop control.
        return DialReceipt(phoneResource(data.word("call_control_id")),
            runCatching { phoneResource(data.word("call_leg_id")) }.getOrNull())
    }

    suspend fun guide(control: String, command: String, messages: JSONArray) {
        action(control, "ai_assistant_add_messages", command,
            jsonOf("messages" to messages, "trigger_response" to true))
    }

    suspend fun hangup(control: String, command: String) {
        action(control, "hangup", command, JSONObject())
    }

    private suspend fun action(control: String, verb: String, command: String, body: JSONObject) {
        val result = write(PhoneMethod.POST, "calls", control, "actions", verb,
            body = body.put("command_id", command), command = command)
        phoneRequire(result.word("result") == "ok", BAD_RESPONSE)
    }

    suspend fun status(control: String): JSONObject {
        val raw = read("calls", control)
        val row = raw.optJSONObject("data") ?: raw
        phoneRequire(row.isNull("call_control_id") || row.word("call_control_id") == control, BAD_RESPONSE)
        return row
    }

    suspend fun events(leg: String): List<JSONObject> =
        read("call_events", query = mapOf("filter[leg_id]" to phoneResource(leg),
            "filter[type]" to "webhook", "page[size]" to "50"))
            .optJSONArray("data")?.objects() ?: throw PhoneProblem(BAD_RESPONSE)

    suspend fun conversation(control: String): String? {
        val rows = read("ai", "conversations", query = mapOf(
            "metadata->call_control_id" to "eq.${phoneResource(control)}", "limit" to "1"))
            .optJSONArray("data")?.objects() ?: throw PhoneProblem(BAD_RESPONSE)
        if (rows.isEmpty()) return null
        val row = rows.singleOrNull() ?: throw PhoneProblem(BAD_RESPONSE)
        val meta = row.optJSONObject("metadata")
        phoneRequire(meta == null || meta.isNull("call_control_id") || meta.word("call_control_id") == control,
            "The transcript belongs to another phone call.")
        return phoneResource(row.word("id"))
    }

    suspend fun messages(id: String) = all("ai", "conversations", id, "messages")

    suspend fun summary(id: String): String? {
        val raw = read("ai", "conversations", id, "conversations-insights")
        val rows = (raw.optJSONArray("data") ?: raw.optJSONArray("items"))?.objects().orEmpty()
        for (item in rows) {
            if (item.word("status") != "completed") continue
            for (entry in item.optJSONArray("conversation_insights")?.objects().orEmpty() + item) {
                val text = entry.word("result").ifBlank { entry.word("summary") }
                    .ifBlank { entry.optJSONObject("result")?.word("summary").orEmpty() }.trim()
                if (text.isNotEmpty() && text.first() !in "[{") return displayWords(text, 4000)
            }
        }
        return null
    }
}
