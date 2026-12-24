package com.hqbot.android.livetiles

import com.hqbot.android.HqApi
import java.net.URLDecoder
import org.json.JSONArray
import org.json.JSONObject

/** In-memory, fictional fixture. It has no delegate, URL, context or persistent store. */
internal open class DemoTileGateway : HqApi {
    override val accountId = "demo-studio"
    override val profile = "default"
    override val profiles = listOf(profile, "Ivy")
    override val demo = true
    val pin = LiveTilePin(accountId, "Ivy", "studio-main", "visit-board", "/Studio/Visits.html", 100.0, 2)
    val access = LiveTileAccess.Approved(pin, "Studio visits", "Demo studio", readOnly = false)
    val folder = "/Studio/Visits.versions"
    val index = "$folder/versions.json"
    val first = "<h2>Studio visits</h2><p>Choose the first sample.</p>"
    val second = "<h2>Studio visits</h2><p>Two samples are ready for review.</p>"
    val latest = """
        <h2>Studio visits</h2>
        <p>Three samples are ready. The next review is Friday.</p>
        <button data-hermes-send="Plan the next studio visit and list the samples to bring.">Plan a visit</button>
        <button onclick="window.hermes.send('Summarize the open questions.')">Open questions</button>
        <button onclick="hermes.refresh()">Read latest</button>
    """.trimIndent()

    private fun record(number: Int, page: String, kind: String) = JSONObject()
        .put("number", number).put("kind", kind).put("at", 1_790_000_000 + 3600 * number)
        .put("file", "v$number.html").put("design", markupDesign(page))

    val pages = linkedMapOf(
        pin.path to latest,
        "$folder/v1.html" to first,
        "$folder/v2.html" to second,
        index to JSONObject().put("current", 2).put("versions", JSONArray()
            .put(record(1, first, "made")).put(record(2, second, "changed").put("what", "Show samples for review"))).toString()
    )
    var hasFolder = true
    override var readOnly = false
    private val stamps = mutableMapOf<String, Int>()

    fun originalBytes(): ByteArray = synchronized(this) { pages.getValue(pin.path).toByteArray() }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        check(method == "profiles.list" && params.opt("include_sessions") == false)
        val entry = JSONObject().put("id", pin.pinId).put("kind", "file").put("label", access.title)
            .put("profile", pin.profile).put("value", pin.path).put("sessionId", pin.sessionId)
            .put("sessionTitle", "Visits").put("pinnedAt", pin.pinnedAt).put("version", pin.version)
        val envelope = JSONObject().put("v", 1).put("at", 120)
            .put("data", JSONObject().put("pins", JSONArray().put(entry)).put("pages", JSONArray()))
        val board = JSONObject().put("name", "default").put("is_default", true)
            .put("ui_meta", JSONObject().put(PIN_KEY, envelope))
        return JSONObject().put("read_only", readOnly).put("profiles",
            JSONArray().put(board).put(JSONObject().put("name", pin.profile)))
    }

    private fun file(route: String, requireChat: Boolean): String {
        val args = route.substringAfter('?').split('&').associate {
            it.substringBefore('=') to URLDecoder.decode(it.substringAfter('='), "UTF-8")
        }
        if (requireChat) check(args["session_id"] == pin.sessionId)
        return args.getValue("path")
    }

    override suspend fun download(path: String, profile: String): ByteArray = synchronized(this) {
        check(profile == pin.profile && path.substringBefore('?') == "/api/fs/download")
        pages.getValue(file(path, true)).toByteArray()
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
        synchronized(this) {
            check(profile == pin.profile)
            if (method == "GET") {
                check(body == null)
                when (path.substringBefore('?')) {
                    "/api/fs/list" -> {
                        val dir = file(path, false)
                        check(dir == "/Studio" || dir == folder && hasFolder)
                        val entries = JSONArray()
                        val paths = pages.keys.toList() + if (hasFolder) listOf(folder) else emptyList()
                        paths.filter { it.substringBeforeLast('/') == dir }.forEach { item ->
                            entries.put(JSONObject().put("path", item).put("name", item.substringAfterLast('/'))
                                .put("isDirectory", item == folder))
                        }
                        JSONObject().put("entries", entries)
                    }
                    "/api/fs/stat" -> {
                        val item = file(path, true)
                        val bytes = pages.getValue(item).toByteArray()
                        JSONObject().put("path", item).put("size", bytes.size).put("mtimeMs", 200)
                            .put("stamp", "demo-" + (stamps[item] ?: 1))
                    }
                    else -> error("Unsupported demo read")
                }
            } else {
                check(method == "POST" && body != null && !readOnly)
                val item = body.getString("path")
                val reply = JSONObject().put("ok", true).put("path", item)
                when (path) {
                    "/api/files/mkdir" -> {
                        check(item == folder && !hasFolder)
                        hasFolder = true
                    }
                    "/api/fs/write-text" -> {
                        check(hasFolder && body.getString("session_id") == pin.sessionId)
                        check(item == pin.path || item == index ||
                            item.startsWith("$folder/") && item.removePrefix("$folder/").matches(Regex("""v[1-9]\d{0,7}\.html""")) &&
                            item !in pages)
                        val text = body.getString("content")
                        pages[item] = text
                        stamps[item] = (stamps[item] ?: 1) + 1
                        reply.put("byteSize", text.toByteArray().size)
                    }
                    else -> error("Unsupported demo change")
                }
                reply
            }
        }

    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        error("Demo tiles never upload files.")
}
