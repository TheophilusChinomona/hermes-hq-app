package com.hqbot.android

import android.graphics.Bitmap
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicInteger

/** A fictional JPEG and a single RFB fill rectangle exercise both real observer decoders. */
internal class LiveLoopback(private val errors: MutableList<String>) {
    val methods = listOf("terminal.list", "terminal.attach", "browser.request", "desktop.observe", "desktop.release")
    val observed = AtomicInteger()
    val released = AtomicInteger()
    val feedback = AtomicInteger()
    private val terminal = "studio-output"
    private val starting = "Sample report\r\n"
    private val desktopPath = "/desktop/observe?token=fixture-display"
    private val browserPath = "/browser/screencast?token=fixture-browser"

    fun answer(method: String, params: JSONObject): JSONObject {
        return when (method) {
            "terminal.list" -> obj("sessions" to JSONArray()
                .put(obj("sessionId" to terminal, "agentId" to "juniper", "attached" to false,
                    "cols" to 80, "rows" to 24, "createdAtMs" to 900))
                .put(obj("sessionId" to "other", "agentId" to "juniper", "attached" to true)))
            "terminal.attach" -> {
                if (params.length() != 1 || params.text("sessionId") != terminal) errors.add("Wrong terminal")
                obj("buffer" to starting, "seq" to starting.length, "sessionId" to terminal, "cols" to 80, "rows" to 24)
            }
            "browser.request" -> {
                val path = params.text("path")
                if (path != "/screencast" && params.text("method") != "GET") errors.add("Wrong browser read")
                when (path) {
                    "/profiles" -> obj("profiles" to JSONArray().put("Studio").put("Garden"))
                    "/" -> obj("profile" to params.text("profile").ifBlank { "Studio" }, "running" to true)
                    "/tabs" -> obj("tabs" to JSONArray().put(obj("targetId" to "plan", "title" to "Studio plan",
                        "url" to "https://example.org/fixture", "profile" to params.text("profile"))))
                    "/screencast" -> {
                        if (params.text("method") != "POST" || params.child("body").text("targetId") != "plan" ||
                            params.text("profile") != "Studio") errors.add("Wrong tab")
                        obj("wsPath" to browserPath, "targetId" to "plan")
                    }
                    else -> obj("ok" to false).also { errors.add("Unexpected browser method") }
                }
            }
            "desktop.observe" -> {
                if (params.opt("control") != false || params.child("source").text("kind") != "host")
                    errors.add("Wrong observer")
                observed.incrementAndGet()
                obj("wsPath" to desktopPath, "control" to false, "transport" to "rfb")
            }
            "desktop.release" -> {
                if (params.text("wsPath") != desktopPath || params.length() != 1) errors.add("Wrong release")
                released.incrementAndGet()
                obj("ok" to true)
            }
            else -> error("Unexpected live method")
        }
    }

    fun sample(): JSONObject {
        val update = "All samples ready."
        return obj("sessionId" to terminal, "agentId" to "juniper", "data" to update,
            "seq" to starting.length + update.length)
    }

    private fun jpeg(): ByteArray {
        val sheet = Bitmap.createBitmap(320, 180, Bitmap.Config.ARGB_8888)
        sheet.eraseColor(0xff647aca.toInt())
        val data = ByteArrayOutputStream()
        check(sheet.compress(Bitmap.CompressFormat.JPEG, 85, data))
        sheet.recycle()
        return byteArrayOf(0, 0, 0, 2, 123, 125) + data.toByteArray()
    }

    private fun pixels(): ByteArray {
        fun short(n: Int) = ByteBuffer.allocate(2).putShort(n.toShort()).array()
        val size = short(320) + short(180)
        return "RFB 003.008\n".toByteArray() + byteArrayOf(1, 1) + ByteArray(4) +
            size + ByteArray(20) + byteArrayOf(0, 0, 0, 1) + ByteArray(4) + size +
            byteArrayOf(0, 0, 0, 7, -128, 60, 100, -66)
    }

    fun stream(request: RecordedRequest): MockResponse {
        val browser = request.path == "/claw$browserPath"
        if (!browser && request.path != "/claw$desktopPath" ||
            request.getHeader("Cookie") != null || request.getHeader("Authorization") != null) {
            errors.add("Unexpected stream request")
            return MockResponse().setResponseCode(400)
        }
        return MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send((if (browser) jpeg() else pixels()).toByteString())
            }
            override fun onMessage(webSocket: WebSocket, text: String) { errors.add("Unexpected observer message") }
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                if (browser || bytes.size == 0 || bytes[0].toInt() !in 0..3 && !bytes.utf8().startsWith("RFB "))
                    errors.add("Unexpected observer input")
                if (bytes.size == 10 && bytes[0].toInt() == 3) feedback.incrementAndGet()
            }
        })
    }
}
