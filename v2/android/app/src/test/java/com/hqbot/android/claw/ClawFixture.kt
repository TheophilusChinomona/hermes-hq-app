package com.hqbot.android.claw

import kotlinx.coroutines.async
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import java.io.Closeable
import java.net.InetAddress
import java.util.concurrent.CopyOnWriteArrayList

/** Only this test factory remaps a fictional secure endpoint to MockWebServer's loopback port. */
internal class ClawFixture : Closeable {
    private val server = MockWebServer().apply { start(InetAddress.getByName("127.0.0.1"), 0) }
    private val http = OkHttpClient.Builder().followRedirects(false).retryOnConnectionFailure(false).build()
    private val clients = mutableListOf<ClawClient>()
    private val inbox = Channel<Call>(Channel.UNLIMITED)
    private val events = Channel<Pair<String, JSONObject>>(Channel.UNLIMITED)
    private val updates = Channel<ClawUpdate>(Channel.UNLIMITED)
    private val losses = Channel<String>(Channel.UNLIMITED)
    val saved = CopyOnWriteArrayList<JSONObject>()
    val methods = CopyOnWriteArrayList<String>()
    val urls = CopyOnWriteArrayList<String>()

    internal val factory = object : WebSocket.Factory {
        override fun newWebSocket(request: Request, listener: WebSocketListener): WebSocket {
            urls.add(request.url.toString())
            val target = server.url(request.url.encodedPath)
            return http.newWebSocket(request.newBuilder().url(target).build(), listener)
        }
    }

    class Call(val socket: WebSocket, val frame: JSONObject) {
        val method: String get() = frame.getString("method")
        val id: String get() = frame.getString("id")
        val params: JSONObject get() = frame.getJSONObject("params")
        fun ok(payload: Any = JSONObject()) {
            send(JSONObject().put("type", "res").put("id", id).put("ok", true).put("payload", payload))
        }
        fun reject(error: JSONObject) {
            send(JSONObject().put("type", "res").put("id", id).put("ok", false).put("error", error))
        }
        fun event(name: String, payload: JSONObject, seq: Long? = null) {
            send(JSONObject().put("type", "event").put("event", name).put("payload", payload).apply {
                if (seq != null) put("seq", seq)
            })
        }
        fun send(frame: JSONObject) { assertTrue(socket.send(frame.toString())) }
    }

    fun enqueue(challengePayload: JSONObject? = challenge()) {
        server.enqueue(MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (challengePayload != null) webSocket.send(JSONObject().put("type", "event")
                    .put("event", "connect.challenge").put("payload", challengePayload).toString())
            }
            override fun onMessage(webSocket: WebSocket, text: String) {
                val call = Call(webSocket, JSONObject(text))
                methods.add(call.method)
                inbox.trySend(call)
            }
        }))
    }

    fun client(
        credentials: JSONObject = json("""{"token":"fictional-token"}"""),
        timeoutMs: Long = 5000,
        save: (JSONObject) -> Unit = { saved.add(it) },
    ): ClawClient {
        val client = ClawClient(endpoint, credentials, save,
            { name, payload -> events.trySend(name to payload) }, { losses.trySend(it) }, factory, timeoutMs)
        client.chat.onUpdate = { updates.trySend(it) }
        clients.add(client)
        return client
    }

    suspend fun next(method: String? = null): Call = withTimeout(6000) {
        inbox.receive().also {
            assertEquals("req", it.frame.getString("type"))
            if (method != null) assertEquals(method, it.method)
        }
    }

    suspend fun event(): Pair<String, JSONObject> = withTimeout(5000) { events.receive() }
    suspend fun update(): ClawUpdate = withTimeout(5000) { updates.receive() }
    suspend fun loss(): String = withTimeout(5000) { losses.receive() }
    fun noLoss() = losses.tryReceive().isFailure
    fun noUpdates() = updates.tryReceive().isFailure

    suspend fun open(client: ClawClient, result: JSONObject = hello()): Call = coroutineScope {
        enqueue()
        val connection = async { client.connect() }
        val request = next("connect")
        request.ok(result)
        assertEquals("hello-ok", connection.await().getString("type"))
        request
    }

    suspend fun <T> answer(method: String, reply: Any, action: suspend () -> T): T = coroutineScope {
        val pending = async { action() }
        next(method).ok(reply)
        pending.await()
    }

    override fun close() {
        clients.forEach { it.close() }
        server.shutdown()
        http.connectionPool.evictAll()
        http.dispatcher.executorService.shutdown()
    }
}
