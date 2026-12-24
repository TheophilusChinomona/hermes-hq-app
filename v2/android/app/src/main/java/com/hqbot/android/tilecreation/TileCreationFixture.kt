package com.hqbot.android.tilecreation

import com.hqbot.android.library.BoardEdit
import com.hqbot.android.library.LibraryFile
import com.hqbot.android.library.PINS_KEY
import com.hqbot.android.library.TileBoard
import com.hqbot.android.library.TilePin
import com.hqbot.android.library.TileSize
import com.hqbot.android.library.changed
import com.hqbot.android.library.cloneObject
import com.hqbot.android.library.json
import com.hqbot.android.library.jsonArray
import com.hqbot.android.library.text
import java.net.URLDecoder
import org.json.JSONArray
import org.json.JSONObject

internal class MemoryTileStore : TileCreationStore {
    private val entries = mutableMapOf<String, String>()
    override suspend fun read(key: String): String? = synchronized(entries) { entries[key] }
    override suspend fun compareAndSet(key: String, expected: String?, replacement: String?): Boolean =
        synchronized(entries) {
            if (entries[key] != expected) return@synchronized false
            if (replacement == null) entries.remove(key) else entries[key] = replacement
            true
        }
}

internal enum class SampleReply(val label: String) {
    Normal("One tile"), PairOfTiles("Two tiles for Automatic"), Clarify("A question"),
    Delay("Lost send confirmation"), LostSave("Lost save confirmation"), Unsafe("Blocked active file"), Failed("Failed request")
}

/** Deterministic local gateway, backed exclusively by invented data. A new UI can reattach to this room. */
internal class TileCreationFixture(private val library: com.hqbot.android.library.LibraryDemo? = null) {
    val store = MemoryTileStore()
    val bots = library?.profiles ?: listOf("default", "Ivy")
    private val connections = bots.associateWith { FixtureApi(it) }
    fun api(bot: String = "default"): FictionalTileApi = connections.getValue(bot)
    @Volatile var next = SampleReply.Normal
    private var revision = 1L
    private val documents = linkedMapOf<Pair<String, String>, String>()
    private val chats = linkedMapOf<String, SampleTurn>()
    private var loseSave = false
    private var envelope = json("v" to 1, "at" to 1, "by" to "HQ Bot", "data" to json(
        "pages" to JSONArray().put(json("id" to "main", "name" to "Main"))
            .put(json("id" to "studio", "name" to "Studio", "symbol" to "star.fill")),
        "pins" to JSONArray()
    ))

    private class SampleTurn(val owner: String, val number: Int, val input: String, val scenario: SampleReply) {
        val current = "making-$number"
        val stored = "sample-chat-$number"
        val admission = "sample-admission-$number"
        var prompt = ""
        var answer: String? = null
        fun receipt() = json("admission_id" to admission, "ref" to json("session_id" to current,
            "profile_id" to "sample-$owner"), "status" to if (answer == null) "started" else "terminal",
            "sequence" to 1, "execution_generation" to 1, "authority_epoch" to 1,
            "outcome" to when {
                answer == null -> null
                scenario == SampleReply.Failed -> "failed"
                else -> "completed"
            })
    }

    init {
        val seed = LibraryFile("default", "/Studio/Launch.tile.json", "sample-launch", "Studio launch")
        val other = LibraryFile("Ivy", "/Studio/Notes.html", "sample-notes", "Studio notes")
        documents[seed.profile to seed.path] = sampleDocument("progress", 0, false)
        documents[other.profile to other.path] = "<h2>Studio notes</h2><p>Two prints ready for review.</p>"
        envelope = board().changed(BoardEdit.Add(listOf(other), "main", TileSize.Small), 1_790_000_000_000L)
        envelope = board().changed(BoardEdit.Add(listOf(seed), "main", TileSize.Medium), 1_790_000_001_000L)
    }

    @Synchronized fun board(): TileBoard = TileBoard.decode("default", bots.toSet(), revision, false, envelope.cloneObject())
    @Synchronized fun preview(pin: TilePin): CheckedTile? {
        val file = pin.file ?: return null
        val body = documents[pin.profile to pin.value] ?: return null
        return inspectTile(file, body.toByteArray(), pin.value, digest(body))
    }

    @Synchronized fun chat(stored: String): Pair<String, String?>? =
        chats.values.singleOrNull { it.stored == stored }?.let { it.prompt to it.answer }

    @Synchronized fun complete(stored: String) {
        val turn = chats.values.single { it.stored == stored }
        check(turn.prompt.isNotBlank() && turn.answer == null)
        turn.answer = when (turn.scenario) {
            SampleReply.Clarify -> "Which collection should I show?"
            SampleReply.Failed -> "This sample could not be made."
            SampleReply.Unsafe -> {
                val path = "/Studio/Blocked-${turn.number}.html"
                documents[turn.owner to path] = "<h2>Sample</h2><button>Unavailable</button>"
                "MEDIA:$path"
            }
            else -> {
                val change = turn.prompt.startsWith("Revise the existing dashboard tile")
                val copy = turn.prompt.startsWith("Make a new, separate dashboard tile")
                val original = if (change || copy) turn.prompt.substringAfter('"').substringBefore('"') else null
                if (original != null) check(library?.tileDocument(original) != null || documents.containsKey(turn.owner to original))
                val html = original?.endsWith(".html") ?: turn.prompt.contains("Use self-contained responsive HTML")
                val auto = original == null && turn.prompt.contains("Choose the best card type.")
                val count = if (auto && turn.scenario == SampleReply.PairOfTiles) 2 else 1
                val requested = Regex("""Use one (\w+) card\.""").find(turn.prompt)?.groupValues?.get(1)
                val format = when {
                    turn.prompt.contains("one report with up to 12") -> "report"
                    turn.prompt.contains("Use one selectable email list.") -> "email"
                    requested != null -> requested
                    turn.prompt.contains("bar chart", ignoreCase = true) -> "chart"
                    turn.prompt.contains("trend", ignoreCase = true) && original != null -> "trend"
                    original != null -> "progress"
                    else -> "metric"
                }
                if (turn.scenario == SampleReply.LostSave) loseSave = true
                val lines = (1..count).map { index ->
                    val extension = if (html) "html" else "tile.json"
                    val path = if (change) requireNotNull(original) else "/Studio/Study-${turn.number}-$index.$extension"
                    val serial = turn.number + index
                    documents[turn.owner to path] = if (html)
                        "<h2>Studio notes · $serial</h2><p>${serial + 2} prints ready for review.</p>"
                    else sampleDocument(if (index == 1) format else "chart", serial, copy)
                    library?.includeDocument(path, documents.getValue(turn.owner to path))
                    "MEDIA:$path"
                }
                "Here is the studio update.\n" + lines.joinToString("\n")
            }
        }
    }

    private fun sampleDocument(format: String, serial: Int, copy: Boolean): String {
        val number = 6 + serial
        val title = when {
            copy -> "Launch variation $serial"
            serial == 0 -> "Launch checklist"
            else -> "Studio update $serial"
        }
        val card = json("kind" to format, "title" to title)
        when (format) {
            "email" -> card.put("kind", "list").put("selection", "email").put("mailbox", "studio@example.test")
                .put("items", JSONArray().put(json("id" to "gallery-21", "label" to "Ivy", "value" to "Paint sample delivery"))
                    .put(json("id" to "gallery-22", "label" to "Juno", "value" to "Studio hours")))
            "metrics", "list", "status" -> card.put("items", JSONArray()
                .put(json("label" to "Ready", "value" to number, "tone" to "good"))
                .put(json("label" to "In review", "value" to 3)))
            "progress" -> card.put("value", number).put("max", number + 4).put("shape", "ring")
            "chart" -> card.put("points", jsonArray(listOf(3, 4, number)))
                .put("labels", jsonArray(listOf("Mon", "Tue", "Wed"))).put("style", "bar")
            "trend" -> card.put("value", number).put("points", jsonArray(listOf(2, 4, number)))
            else -> card.put("kind", "metric").put("value", number).put("change", "+2").put("tone", "good")
        }
        val cards = JSONArray().put(card)
        if (format == "report") cards.put(json("kind" to "text", "title" to "Next step",
            "text" to "Review the last three prints on Friday."))
        return json("source" to "Fictional print studio", "seconds" to 0, "cards" to cards).toString()
    }

    private inner class FixtureApi(override val profile: String) : FictionalTileApi {
        override val demo = true
        override val accountId = library?.accountId ?: "offline-print-studio"
        override val profiles get() = bots

        private fun document(route: String, endpoint: String, bot: String): Pair<String, String> {
            check(route.substringBefore('?') == endpoint && profile == bot)
            val query = route.substringAfter('?').split('&').associate {
                it.substringBefore('=') to URLDecoder.decode(it.substringAfter('='), "UTF-8")
            }
            val path = query.getValue("path")
            val session = query["session_id"].orEmpty()
            check(session in setOf("sample-launch", "sample-notes") ||
                library != null && session in setOf("", "studio-main", "weekly") ||
                chats.values.any { it.stored == session && it.owner == bot })
            return path to (library?.tileDocument(path) ?: documents.getValue(bot to path))
        }

        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
            synchronized(this@TileCreationFixture) {
                check(method == "GET" && body == null)
                val (name, text) = document(path, "/api/fs/stat", profile)
                json("profile" to profile, "path" to name, "isFile" to true, "size" to text.toByteArray().size,
                    "stamp" to digest(text))
            }

        override suspend fun download(path: String, profile: String): ByteArray = synchronized(this@TileCreationFixture) {
            document(path, "/api/fs/download", profile).second.toByteArray()
        }

        override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
            error("The tile fixture has no upload operation.")

        override suspend fun rpc(method: String, params: JSONObject): JSONObject = synchronized(this@TileCreationFixture) {
            val sid = params.text("session_id")
            fun turn() = chats.getValue(sid).also { check(it.owner == profile) }
            check(params.isNull("profile") || params.opt("profile") == profile)
            if (library != null && method in setOf("profiles.list", "profiles.configure")) {
                val reply = library.boardRequest(method, params)
                if (method == "profiles.configure" && loseSave) {
                    loseSave = false
                    error("Sample save confirmation lost.")
                }
                return@synchronized reply
            }
            when (method) {
                "profiles.list" -> json("profiles" to JSONArray().put(json("name" to "default", "is_default" to true,
                    "ui_meta" to json(PINS_KEY to envelope.cloneObject()), "ui_meta_revisions" to json(PINS_KEY to revision)))
                    .put(json("name" to "Ivy")))
                "profiles.configure" -> {
                    check(params.opt("name") == "default")
                    check(params.getJSONObject("ui_meta_expected_revisions").getLong(PINS_KEY) == revision)
                    val update = params.getJSONObject("ui_meta").getJSONObject(PINS_KEY)
                    TileBoard.decode("default", bots.toSet(), revision, false, update)
                    envelope = update.cloneObject()
                    revision++
                    if (loseSave) {
                        loseSave = false
                        error("Sample save confirmation lost.")
                    }
                    json("ok" to true, "applied" to json("ui_meta" to true, "ui_meta_revisions" to json(PINS_KEY to revision)))
                }
                "runtime.describe" -> json("profile_id" to "sample-$profile", "session_create" to json(
                    "sources" to JSONArray().put("gui"), "parameters" to jsonArray(listOf("source", "request_id"))))
                "session.create" -> {
                    check(params.text("source") == "gui")
                    val fresh = SampleTurn(profile, chats.size + 1, params.getString("request_id"), next)
                    chats[fresh.current] = fresh
                    json("session_id" to fresh.current, "stored_session_id" to fresh.stored,
                        "info" to json("profile_name" to profile, "profile_id" to "sample-$profile", "source" to "gui",
                            "desktop_protocol" to "hermes-gateway-v1"),
                        "message_count" to 0, "running" to false, "messages" to JSONArray(), "pending" to JSONArray(),
                        "prompts" to JSONArray())
                }
                "prompt.submit" -> {
                    val item = turn()
                    check(item.prompt.isEmpty() && item.input == params.getString("input_id") && params.length() == 4)
                    item.prompt = params.getString("text")
                    if (item.scenario == SampleReply.Delay) error("Sample send confirmation lost.")
                    item.receipt()
                }
                "prompt.receipt" -> turn().also { check(it.admission == params.opt("admission_id")) }.receipt()
                "session.transcript" -> {
                    val item = chats.values.single { it.stored == sid && it.owner == profile }
                    val rows = JSONArray()
                    if (item.prompt.isNotEmpty()) rows.put(json("row_id" to 1, "row_kind" to "message",
                        "role" to "user", "text" to item.prompt, "admission_id" to item.admission))
                    item.answer?.let { rows.put(json("row_id" to 2, "row_kind" to "message",
                        "role" to "assistant", "text" to it, "admission_id" to item.admission)) }
                    json("session_id" to sid, "rows" to rows, "next_cursor" to null, "reset" to false)
                }
                else -> error("Unsupported sample operation.")
            }
        }
    }
}
