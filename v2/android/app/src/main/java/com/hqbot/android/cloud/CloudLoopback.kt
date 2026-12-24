package com.hqbot.android.cloud

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

/** A short-lived listener, never an exported activity or a shared URI scheme. */
suspend fun bindCloudCallback(): CloudCallback {
    var opened: ServerSocket? = null
    try {
        return withContext(Dispatchers.IO) {
            val server = ServerSocket().also { opened = it }
            server.reuseAddress = false
            server.soTimeout = 250
            val local = InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1))
            server.bind(InetSocketAddress(local, 0), 4)
            LocalCallback(server)
        }
    } catch (error: Exception) {
        try { opened?.close() } catch (_: IOException) { }
        if (error is CancellationException) throw error
        fail(Issue.Callback)
    }
}

internal fun callbackPath(head: String, port: Int): String? {
    if (head.length > 8192 || !head.endsWith("\r\n\r\n")) return null
    val lines = head.dropLast(4).split("\r\n")
    val first = lines.first().split(' ')
    if (first.size != 3 || first[0] != "GET" || first[2] !in listOf("HTTP/1.1", "HTTP/1.0")) return null
    val path = first[1]
    if (!path.startsWith("/callback?") || '#' in path || path.any { it.code !in 33..126 }) return null
    if (path.substringAfter('?').split('&').none { it.startsWith("code=") || it.startsWith("error=") }) return null
    var host: String? = null
    for (line in lines.drop(1)) {
        if (line.any { it.isISOControl() } || ':' !in line || line.firstOrNull()?.isWhitespace() == true) return null
        val name = line.substringBefore(':')
        if (name != name.trim()) return null
        when (name.lowercase()) {
            "host" -> {
                if (host != null) return null
                host = line.substringAfter(':').trim()
            }
            "content-length", "transfer-encoding" -> return null
        }
    }
    return path.takeIf { host == "127.0.0.1:$port" }
}

private class LocalCallback(private val server: ServerSocket) : CloudCallback {
    override val redirectUri = validateRedirect("http://127.0.0.1:${server.localPort}/callback")
    private val waiting = AtomicBoolean()
    @Volatile private var active: Socket? = null

    override suspend fun awaitRedirect(): String = withTimeout(600_000L) {
        checkCloud(waiting.compareAndSet(false, true), Issue.Callback)
        try {
            withContext(Dispatchers.IO) {
                var incoming: String? = null
                while (incoming == null) {
                    currentCoroutineContext().ensureActive()
                    val client = try { server.accept() } catch (_: SocketTimeoutException) { continue }
                    active = client
                    try {
                        client.use { socket ->
                            if (socket.inetAddress != server.inetAddress) return@use
                            socket.soTimeout = 500
                            val head = readHead(socket)
                            val path = head?.let { callbackPath(it, server.localPort) }
                            if (path != null) incoming = redirectUri + "?" + path.substringAfter('?')
                            val status = if (path == null) "404 Not Found" else "200 OK"
                            val body = if (path == null) "" else "Return to HQ to finish signing in. You can close this tab."
                            val response = "HTTP/1.1 $status\r\nContent-Type: text/plain; charset=utf-8\r\n" +
                                "Cache-Control: no-store\r\nContent-Security-Policy: default-src 'none'\r\n" +
                                "Referrer-Policy: no-referrer\r\nConnection: close\r\nContent-Length: ${body.length}\r\n\r\n$body"
                            socket.getOutputStream().write(response.toByteArray(Charsets.US_ASCII))
                        }
                    } catch (_: IOException) {
                        currentCoroutineContext().ensureActive()
                    } finally {
                        active = null
                    }
                }
                incoming ?: fail(Issue.Callback)
            }
        } catch (_: IOException) {
            currentCoroutineContext().ensureActive()
            fail(Issue.Callback)
        } finally {
            close()
        }
    }

    private suspend fun readHead(socket: Socket): String? {
        val deadline = System.nanoTime() + 10_000_000_000L
        val collected = ByteArrayOutputStream()
        val stream = socket.getInputStream().buffered()
        var suffix = 0
        while (collected.size() < 8192 && System.nanoTime() < deadline) {
            currentCoroutineContext().ensureActive()
            val value = stream.read()
            if (value < 0 || value > 127) return null
            collected.write(value)
            suffix = (suffix shl 8) or value
            if (suffix == 0x0d0a0d0a) return collected.toString("US-ASCII")
        }
        return null
    }

    override fun close() {
        try { server.close() } catch (_: IOException) { }
        try { active?.close() } catch (_: IOException) { }
    }
}
