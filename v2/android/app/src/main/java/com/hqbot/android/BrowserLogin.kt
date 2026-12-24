package com.hqbot.android

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketTimeoutException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

private fun opaque(bytes: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
private fun randomValue(size: Int) = opaque(ByteArray(size).also(SecureRandom()::nextBytes))

internal fun verifiedCode(lines: List<String>, host: String, state: String): String? {
    val first = lines.firstOrNull()?.split(' ') ?: return null
    if (first.size != 3 || first[0] != "GET" || !first[1].startsWith("/callback?") ||
        lines.filter { it.startsWith("Host:", true) }.singleOrNull()?.substringAfter(':')?.trim() != host) return null
    val uri = ("http://" + host + first[1]).toHttpUrlOrNull() ?: return null
    val got = uri.queryParameterValues("state").singleOrNull() ?: return null
    if (!MessageDigest.isEqual(state.toByteArray(), got.toByteArray()) || "error" in uri.queryParameterNames) return null
    return uri.queryParameterValues("code").singleOrNull()?.takeIf { it.isNotBlank() && it.length < 8192 }
}

/** The gateway's native flow requires an ephemeral loopback callback. No fixed port or shared scheme. */
internal suspend fun browserCode(base: String, provider: String, launch: (String) -> Unit): Pair<String, String> =
    withTimeout(600_000) {
        withContext(Dispatchers.IO) {
            val verifier = randomValue(64)
            val state = randomValue(32)
            val challenge = opaque(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
            ServerSocket(0, 4, InetAddress.getByName("127.0.0.1")).use { server ->
                val host = "127.0.0.1:" + server.localPort
                server.soTimeout = 500
                val url = endpoint(base, "/auth/native/authorize").newBuilder()
                    .addQueryParameter("provider", provider)
                    .addQueryParameter("code_challenge", challenge)
                    .addQueryParameter("code_challenge_method", "S256")
                    .addQueryParameter("redirect_uri", "http://$host/callback")
                    .addQueryParameter("state", state).build()
                withContext(Dispatchers.Main.immediate) { launch(url.toString()) }
                var code: String? = null
                while (code == null) {
                    currentCoroutineContext().ensureActive()
                    val socket = try { server.accept() } catch (_: SocketTimeoutException) { continue }
                    socket.use {
                        it.soTimeout = 2_000
                        try {
                            val input = it.getInputStream().buffered()
                            val bytes = StringBuilder()
                            while (bytes.length < 16_384 && !bytes.endsWith("\r\n\r\n")) {
                                val byte = input.read()
                                if (byte < 0) break
                                bytes.append(byte.toChar())
                            }
                            if (bytes.endsWith("\r\n\r\n")) code = verifiedCode(bytes.lines(), host, state)
                            val status = if (code != null) "200 OK" else "400 Bad Request"
                            val message = if (code != null) "Return to HQ to finish connecting." else "Return to HQ and try again."
                            it.getOutputStream().write(("HTTP/1.1 $status\r\nCache-Control: no-store\r\n" +
                                "Content-Type: text/plain\r\nReferrer-Policy: no-referrer\r\n" +
                                "Content-Security-Policy: default-src 'none'\r\nConnection: close\r\n\r\n$message").toByteArray())
                        } catch (_: java.io.IOException) { /* Ignore abandoned browser preconnects. */ }
                    }
                }
                checkNotNull(code) to verifier
            }
        }
    }
