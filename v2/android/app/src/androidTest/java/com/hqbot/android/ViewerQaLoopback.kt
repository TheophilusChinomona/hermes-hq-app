package com.hqbot.android

import java.io.IOException
import java.security.MessageDigest
import java.util.Locale
import okhttp3.HttpUrl
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import okio.Buffer
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject

internal enum class ViewerQaCase {
    TABS, PROFILE, CONSENT, FOCUS, ENTRY, HANDOFF, CONTEST, READ_ONLY, OFFLINE, HISTORY, EXPIRY
}

internal enum class ViewerQaOperation {
    FIRST, SECOND, IVY, TAB, FOLLOW, TAKE, CANCEL, GIVE, OBSERVE, ACQUIRE, RELEASE, DOWNLOAD, INSERT, ANSWER
}

/**
 * One fixture per opted-in GatewayDeviceTest. No client, new server, file access or real viewer.
 * The test arms one exact operation immediately before the corresponding UI action. Discovery,
 * display status polls, presentation acknowledgements and orderly close need no permission.
 */
internal class ViewerQaLoopback(val scenario: ViewerQaCase, private val port: Int) {
    private val browserRoot = "/api/plugins/hermes-hq-browser"
    private val screenPath = "/api/display/ws"
    private val browserIds = mapOf(
        "1".repeat(24) to ViewerQaOperation.FIRST,
        "2".repeat(24) to ViewerQaOperation.SECOND,
        "3".repeat(24) to ViewerQaOperation.IVY
    )
    private val first = ViewerQaPicture(96, 60, 0xff11688f.toInt())
    private val second = ViewerQaPicture(112, 64, 0xff96541e.toInt())
    private val ivy = ViewerQaPicture(104, 72, 0xff356433.toInt())
    private val detail = ViewerQaPicture(80, 48, 0xff774c91.toInt())
    private var failure: String? = null
    private var expected: ViewerQaOperation? = null
    private var openStreams = 0
    private var directories = 0
    private var watching: Browser? = null
    private var previousHello: String? = null
    private var browserHeld = false
    private var browserPending = false
    private var downloads = 0
    private var frames = 0
    private var acknowledgements = 0
    private var paintedScreens = 0
    private var resumes = 0

    @Synchronized fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    @Synchronized fun expect(action: ViewerQaOperation) {
        checkRequests()
        check(expected == null) { "An earlier viewer operation is still outstanding" }
        expected = action
    }

    @Synchronized fun settled() = expected == null
    @Synchronized fun acknowledged(count: Int) = acknowledgements == count && frames == count
    @Synchronized fun displayed(count: Int) = paintedScreens == count
    @Synchronized fun chatResumedAgain() = resumes >= 2
    @Synchronized fun closed() = openStreams == 0 && expected == null

    // Chat subscribes to activity metadata even when no screen is being viewed.
    @Synchronized fun backInChat() = openStreams == directories && directories in 0..1 &&
        expected == null && !browserHeld && !browserPending && !screenHeld && ticket == null

    @Synchronized fun verify() {
        checkRequests()
        check(backInChat()) {
            "A viewer left a stream, control request or grant outstanding"
        }
        check(frames == acknowledgements) { "The browser did not finish acknowledging its frames" }
        check(downloads == when (scenario) {
            ViewerQaCase.HISTORY -> 2 // transient error, then an explicit retry
            ViewerQaCase.EXPIRY -> 1
            else -> 0
        })
    }

    // Intercept the actual destination before I/O. HTTP/2 RecordedRequest may have no Host header.
    fun requireLoopback(url: HttpUrl) {
        if (!url.isHttps || url.host != "127.0.0.1" || url.port != port || url.username.isNotEmpty() ||
            url.password.isNotEmpty()) {
            synchronized(this) { failure = "A request tried to leave the viewer fixture" }
            throw IOException("Viewer fixture allows only its own loopback address")
        }
    }

    private fun consume(action: ViewerQaOperation) {
        if (expected != action) {
            failure = "Unexpected viewer operation $action while waiting for $expected"
            error("Unreviewed viewer operation")
        }
        expected = null
    }

    private fun json(body: JSONObject) = MockResponse().setHeader("Content-Type", "application/json")
        .setBody(body.toString())

    @Synchronized fun http(request: RecordedRequest, route: String, signedIn: Boolean): MockResponse? {
        if (!route.startsWith("$browserRoot/") && !route.startsWith("/api/display/") &&
            route != "/api/fs/download" && !route.startsWith("/api/plugins/dispatch-browser/")) return null
        try {
            val url = checkNotNull(request.requestUrl)
            require(request.method == "GET")
            if (route == "$browserRoot/health") {
                require(signedIn && url.querySize == 1 && url.queryParameter("profile") == "default")
                return json(obj("installed" to true, "protocol" to 3, "features" to obj("control" to true)))
            }
            if (route == "/api/fs/download") {
                require(signedIn && url.querySize == 3 && url.queryParameter("profile") == "default" &&
                    url.queryParameter("session_id") == "room" && url.queryParameter("path") == VIEWER_QA_STEP_PATH)
                consume(ViewerQaOperation.DOWNLOAD)
                downloads++
                if (scenario == ViewerQaCase.EXPIRY) return MockResponse().setResponseCode(410)
                require(scenario == ViewerQaCase.HISTORY)
                if (downloads == 1) return MockResponse().setResponseCode(503)
                return MockResponse().setHeader("Content-Type", "image/jpeg").setBody(Buffer().write(detail.jpeg))
            }
            require(request.getHeader("Cookie") == null && request.getHeader("Authorization") == null &&
                request.getHeader("Upgrade").equals("websocket", ignoreCase = true) && url.querySize == 1)
            val peer = if (route == screenPath) {
                require(ticket != null && url.queryParameter("display_ticket") == ticket)
                ticket = null
                Screen()
            } else {
                require(url.queryParameter("ticket") == "single-use")
                if (route == "$browserRoot/activity") BrowserDirectory() else {
                    val id = browserIds.keys.single { route == "$browserRoot/sessions/$it/watch" }
                    val choice = browserIds.getValue(id)
                    consume(choice)
                    Browser(when (choice) {
                        ViewerQaOperation.FIRST -> first
                        ViewerQaOperation.SECOND -> second
                        ViewerQaOperation.IVY -> ivy
                        else -> error("Unexpected selection")
                    }).also { watching = it }
                }
            }
            openStreams++
            if (peer is BrowserDirectory) directories++
            return MockResponse().withWebSocketUpgrade(peer)
        } catch (_: Exception) {
            failure = failure ?: "Invalid viewer route, profile, ticket or step download"
            return MockResponse().setResponseCode(400)
        }
    }

    // MockWebServer callbacks run off the test thread. Report fixed diagnostics on the test thread.
    private abstract inner class Peer : WebSocketListener() {
        lateinit var socket: WebSocket
        open fun start() {}
        open fun packet(packet: JSONObject) { error("Unexpected text on viewer stream") }
        open fun binary(bytes: ByteString) { error("Unexpected data on viewer stream") }

        fun send(packet: JSONObject) = check(socket.send(packet.toString()))
        private fun receive(block: () -> Unit) = synchronized(this@ViewerQaLoopback) {
            try {
                block()
            } catch (_: Exception) {
                failure = failure ?: "Unexpected viewer input or malformed stream message"
            }
        }

        override fun onOpen(webSocket: WebSocket, response: Response) = receive {
            socket = webSocket
            start()
        }
        override fun onMessage(webSocket: WebSocket, text: String) = receive { packet(JSONObject(text)) }
        override fun onMessage(webSocket: WebSocket, bytes: ByteString) = receive { binary(bytes) }
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
        }
        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = receive {
            openStreams--
            if (this is BrowserDirectory) directories--
            if (this === watching) watching = null
        }
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = receive {
            failure = failure ?: "Fixture viewer socket failed to close cleanly"
        }
    }

    private inner class BrowserDirectory : Peer() {
        override fun start() {
            fun row(number: Int, owner: String, room: String, site: String) = obj(
                "id" to number.toString().repeat(24), "profile" to owner, "session_id" to room,
                "url" to "https://$site.example.test/unshown-sheet?section=sample#omitted",
                "active" to true, "agent_at" to number
            )
            // Deliberately not in UI order. The first two Maple browsers have the same site.
            send(obj("schema" to "dispatch-browser.list.v3", "browsers" to JSONArray()
                .put(row(3, "ivy", "room", "garden"))
                .put(row(2, "default", "side", "loft"))
                .put(row(1, "default", "room", "loft"))))
        }
    }

    private inner class Browser(private val home: ViewerQaPicture) : Peer() {
        private var hello = false
        private var tab = "map"
        private var epoch = 4
        private var protectedField = scenario == ViewerQaCase.CONSENT
        private var question = false
        private var answered = false
        private val outstanding = mutableSetOf<Int>()

        private fun state() {
            send(obj("type" to "state", "tab" to tab, "follow" to (tab == "map"),
                "tabs" to JSONArray().put(obj("id" to "map", "title" to "Plan"))
                    .put(obj("id" to "swatch", "title" to "Ink")),
                "field" to when {
                    protectedField -> obj("focus" to "password")
                    scenario == ViewerQaCase.ENTRY && !question -> obj("focus" to "search")
                    else -> null
                },
                "dialog" to if (question) obj("id" to 16, "kind" to "prompt", "message" to "Name this proof",
                    "site" to "loft.example.test", "defaultText" to "Untitled") else null,
                "control" to obj("state" to if (browserHeld) "person" else "bot",
                    "mine" to browserHeld, "epoch" to epoch)))
        }

        private fun frame(image: ViewerQaPicture, page: String = tab, revision: Int = epoch) {
            val seq = ++frames
            outstanding.add(seq)
            send(obj("type" to "frame", "seq" to seq, "tab" to page, "epoch" to revision,
                "width" to image.width, "height" to image.height, "image" to image.inline))
        }

        fun deliverSelection() {
            check(tab == "swatch" && outstanding.isEmpty())
            frame(detail)
        }

        fun unprotect() {
            check(protectedField)
            protectedField = false
            state()
        }

        fun grant(requested: Boolean) {
            check(browserPending == requested && !browserHeld)
            browserPending = false
            browserHeld = true
            epoch++
            state()
            if (requested) frame(home)
        }

        override fun packet(packet: JSONObject) {
            val type = packet.getString("type")
            require(hello || type == "hello")
            when (type) {
                "hello" -> {
                    val viewer = packet.getString("viewer")
                    require(!hello && viewer.isNotEmpty() && viewer != previousHello && packet.length() == 2)
                    previousHello = viewer
                    hello = true
                    state()
                    frame(home)
                }
                "view" -> require(packet.length() == 4 && packet.getInt("width") > 0 &&
                    packet.getInt("height") > 0 && packet.getDouble("scale") > 0)
                "ack" -> {
                    require(packet.length() == 2 && outstanding.remove(packet.getInt("seq")))
                    acknowledgements++
                }
                "tab" -> {
                    require(packet.length() == 2 && packet.getString("id") == "swatch")
                    consume(ViewerQaOperation.TAB)
                    tab = "swatch"
                    state()
                    // Advance the UI to Ink, but withhold its picture until BOTH obsolete frames drain.
                    frame(home, page = "map")
                    frame(ivy, revision = epoch - 1)
                }
                "follow" -> {
                    require(packet.length() == 1 && tab == "swatch")
                    consume(ViewerQaOperation.FOLLOW)
                    tab = "map"
                    state()
                    frame(home)
                }
                "take" -> {
                    require(!browserPending && !browserHeld && !protectedField && packet.length() == 1)
                    consume(ViewerQaOperation.TAKE)
                    browserPending = true // No grant until the test has observed the waiting UI.
                }
                "give" -> {
                    require(packet.length() == 1)
                    if (browserPending) {
                        consume(ViewerQaOperation.CANCEL)
                        browserPending = false
                        epoch++
                        state()
                        frame(home)
                    } else {
                        require(browserHeld)
                        consume(ViewerQaOperation.GIVE)
                        browserHeld = false // During disposal no further packets may be sent to the app.
                    }
                }
                "text" -> {
                    require(scenario == ViewerQaCase.ENTRY && browserHeld && !question && !answered && !protectedField)
                    require(packet.length() == 3 && packet.getInt("epoch") == epoch &&
                        packet.getString("text") == "Willow print")
                    consume(ViewerQaOperation.INSERT)
                    question = true
                    state()
                }
                "answer" -> {
                    require(scenario == ViewerQaCase.ENTRY && browserHeld && question && !answered)
                    require(packet.length() == 5 && packet.getInt("epoch") == epoch && packet.getInt("id") == 16 &&
                        packet.getString("text") == "Willow proof" && packet.opt("accept") == true)
                    consume(ViewerQaOperation.ANSWER)
                    question = false
                    answered = true
                    state()
                }
                else -> error("Browser input is forbidden")
            }
        }
    }

    @Synchronized fun deliverSelection() = checkNotNull(watching).deliverSelection()
    @Synchronized fun unprotect() = checkNotNull(watching).unprotect()
    @Synchronized fun grant(requested: Boolean) = checkNotNull(watching).grant(requested)

    private val viewer = "fictional-easel-viewer"
    private val viewerHash = MessageDigest.getInstance("SHA-256").digest(viewer.toByteArray())
        .take(6).joinToString("") { "%02x".format(Locale.ROOT, it.toInt() and 255) }
    private var ticket: String? = null
    private var observations = 0
    private var epoch = 9
    private var screenHeld = false
    private var otherViewer = false
    private var retiredGrant = false

    @Synchronized fun transferToOtherViewer() {
        check(screenHeld)
        screenHeld = false
        otherViewer = true
        retiredGrant = true
        epoch++
    }

    private fun lease() = obj("epoch" to epoch, "holder" to if (screenHeld || otherViewer) "human" else "agent",
        "viewer_hash" to when {
            screenHeld -> viewerHash
            otherViewer -> "123456789abc"
            else -> null
        })

    @Synchronized fun rpc(method: String, input: JSONObject): JSONObject? {
        if (method == "session.resume") {
            if (input.opt("session_id") != "room" || !input.isNull("profile") && input.opt("profile") != "default")
                failure = "The viewer changed the selected chat"
            resumes++
        }
        if (!method.startsWith("display.")) return null
        try {
            require(input.opt("profile") == "default")
            return when (method) {
                "display.status" -> {
                    require(input.length() == 1)
                    obj("profile" to "default", "profile_key" to "studio", "supported" to true,
                        "installed" to true, "running" to true, "geometry" to "128x80", "lease" to lease())
                }
                "display.observe" -> {
                    require(ticket == null && (input.length() == 1 || input.length() == 2 &&
                        observations > 0 && input.opt("viewer_id") == viewer))
                    consume(ViewerQaOperation.OBSERVE)
                    observations++
                    ticket = "easel-observation-$observations"
                    obj("running" to true, "profile" to "default", "path" to screenPath,
                        "viewer_id" to viewer, "ticket" to ticket)
                }
                "display.lease.acquire", "display.lease.release" -> {
                    // No force flag, borrowed viewer or command arguments, even after a lost lease.
                    require(input.length() == 2 && input.opt("viewer_id") == viewer)
                    if (method.endsWith("acquire")) {
                        require(!otherViewer && !screenHeld)
                        consume(ViewerQaOperation.ACQUIRE)
                        screenHeld = true
                        epoch++
                    } else if (otherViewer) {
                        require(retiredGrant)
                        retiredGrant = false // An old owner's cleanup cannot revoke the new owner's lease.
                    } else {
                        require(screenHeld)
                        consume(ViewerQaOperation.RELEASE)
                        screenHeld = false
                        epoch++
                    }
                    obj("lease" to lease())
                }
                else -> error("Unexpected display operation")
            }
        } catch (_: Exception) {
            failure = failure ?: "Unexpected display request or viewer identity"
            return obj("supported" to false)
        }
    }

    private inner class Screen : Peer() {
        private val display = ViewerQaDisplay()
        override fun start() = check(socket.send(display.greeting))
        override fun binary(bytes: ByteString) {
            display.receive(bytes)?.let { check(socket.send(it)) }
            if (display.painted) paintedScreens++
        }
    }
}
