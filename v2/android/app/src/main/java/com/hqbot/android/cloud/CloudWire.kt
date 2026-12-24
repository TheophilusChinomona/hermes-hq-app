package com.hqbot.android.cloud

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.CookieJar
import okhttp3.Headers
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.BufferedSink
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

internal const val SMALL_REPLY = 256 * 1024
internal const val RPC_REPLY = 4 * 1024 * 1024

internal class CloudReply(
    val status: Int,
    val body: String,
    val headers: Headers = Headers.Builder().build(),
) {
    val ok get() = status in 200..299
    val wall get() = headers["cf-mitigated"] != null ||
        body.trimStart().startsWith('<') || body.contains("\"cloudflare_error\"")
    override fun toString() = "CloudReply($status)"
}

/** No ambient HTTP client, auth interceptors or disk cache. Tests replace this boundary entirely. */
internal fun interface CloudWire {
    suspend fun send(request: Request, timeoutSeconds: Int, limit: Int, replyId: Int?): CloudReply
}

internal fun JSONObject.asBody(): RequestBody =
    toString().toRequestBody("application/json; charset=utf-8".toMediaType())

/** OkHttp can follow up on a 503 with Retry-After 0 even when connection retry is disabled. */
internal fun RequestBody.sendOnce(): RequestBody = object : RequestBody() {
    override fun contentType() = this@sendOnce.contentType()
    override fun contentLength() = this@sendOnce.contentLength()
    override fun isOneShot() = true
    override fun writeTo(sink: BufferedSink) = this@sendOnce.writeTo(sink)
}

internal object CloudHttp : CloudWire {
    private val client by lazy {
        OkHttpClient.Builder()
            .followRedirects(false)
            .followSslRedirects(false)
            .retryOnConnectionFailure(false)
            .cookieJar(CookieJar.NO_COOKIES)
            .connectTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .readTimeout(330, TimeUnit.SECONDS)
            .build()
    }

    override suspend fun send(request: Request, timeoutSeconds: Int, limit: Int, replyId: Int?): CloudReply =
        suspendCancellableCoroutine { continuation ->
            val call = client.newCall(request)
            call.timeout().timeout(timeoutSeconds.toLong(), TimeUnit.SECONDS)
            continuation.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    if (continuation.isActive) continuation.resumeWithException(CloudFailure(Issue.Offline))
                }

                override fun onResponse(call: Call, response: Response) {
                    val reply = try {
                        response.use {
                            val body = it.body
                            val stream = it.header("Content-Type").orEmpty().substringBefore(';')
                                .trim().equals("text/event-stream", true)
                            val eventId = if (stream && it.isSuccessful) replyId else null
                            val raw = when {
                                body == null || it.code == 202 && replyId == null -> ""
                                body.contentLength() > limit -> fail(Issue.Invalid)
                                else -> readCloudBody(body.byteStream(), limit, eventId)
                            }
                            CloudReply(it.code, raw, it.headers)
                        }
                    } catch (e: Exception) {
                        val issue = if (e is IOException) Issue.Offline else Issue.Invalid
                        if (continuation.isActive) continuation.resumeWithException(CloudFailure(issue))
                        return
                    }
                    if (continuation.isActive) continuation.resume(reply)
                }
            })
        }
}

/** Reject excessively deep or trailing data before decoding any provider-controlled strings. */
internal fun cloudJson(raw: String): Any? {
    if (raw.length > RPC_REPLY) return null
    var quoted = false
    var escaped = false
    var depth = 0
    for (c in raw) {
        if (quoted) {
            if (escaped) escaped = false
            else if (c == '\\') escaped = true
            else if (c == '"') quoted = false
        } else when (c) {
            '"' -> quoted = true
            '[', '{' -> if (++depth > 40) return null
            ']', '}' -> if (--depth < 0) return null
            '\'', '/', '#' -> return null
        }
    }
    if (quoted || depth != 0) return null
    return try {
        val reader = JSONTokener(raw)
        val value = reader.nextValue()
        if ((value is JSONObject || value is JSONArray) && reader.nextClean() == '\u0000') value else null
    } catch (_: Exception) { null }
}

internal fun JSONObject.rpcIdMatches(expected: Int): Boolean {
    val number = opt("id") as? Number ?: return false
    return number.toDouble() == expected.toDouble() && opt("jsonrpc") == "2.0"
}

/** Stop at the matching event. A stream may stay open after sending its result. */
internal fun readCloudBody(input: InputStream, limit: Int, eventId: Int?): String {
    if (eventId == null) {
        val collected = ByteArrayOutputStream()
        val bytes = ByteArray(8192)
        while (true) {
            val count = input.read(bytes)
            if (count < 0) break
            checkCloud(collected.size() + count <= limit)
            collected.write(bytes, 0, count)
        }
        return collected.toString("UTF-8")
    }

    val stream = input.buffered()
    val line = ByteArrayOutputStream()
    val data = StringBuilder()
    var count = 0
    while (true) {
        val byte = stream.read()
        if (byte >= 0) checkCloud(++count <= limit)
        if (byte >= 0 && byte != 10) {
            line.write(byte)
            continue
        }
        val text = line.toString("UTF-8").removeSuffix("\r")
        line.reset()
        if (text.startsWith("data:")) {
            if (data.isNotEmpty()) data.append('\n')
            data.append(text.substring(5).trimStart())
        }
        if ((text.isEmpty() || byte < 0) && data.isNotEmpty()) {
            val candidate = data.toString()
            val obj = cloudJson(candidate) as? JSONObject
            if (obj?.rpcIdMatches(eventId) == true && (obj.has("result") || obj.has("error"))) return candidate
            data.setLength(0)
        }
        if (byte < 0) fail(Issue.Invalid)
    }
}
