package com.hqbot.android.tilecreation

import com.hqbot.android.library.LibraryFile
import com.hqbot.android.library.PINS_KEY
import com.hqbot.android.library.TileBoard
import com.hqbot.android.library.TileSize
import com.hqbot.android.library.cloneObject
import com.hqbot.android.library.json
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class TileBoundaryTest {
    @Test fun quickChangesPreserveHandwrittenSentencesAndInputLimit() {
        val note = "Keep my totals. Show more detail if there is room."
        val change = "Show more detail"
        val appended = toggleTileIdea(note, change)
        assertEquals(note + "\n" + change, appended)
        assertEquals(note, toggleTileIdea(appended, change))
        assertEquals(change, toggleTileIdea("", change))
        assertEquals("", toggleTileIdea(change, change))
        val full = "x".repeat(2_000)
        assertEquals(full, toggleTileIdea(full, change))
    }

    @Test fun onlyStandaloneFinalMediaLinesAreEligible() = runBlocking<Unit> {
        val files = listOf("/Studio/Study one.html", "~/Studio/Study-2.tile.json")
        assertEquals(files, mediaFiles("Done.\nMEDIA:\"${files.first()}\"\nMEDIA:${files.last()}\n"))
        assertTrue(mediaFiles("Which month should I use?").isEmpty())
        for (answer in listOf(
            "Try MEDIA:/Studio/Study.html", "MEDIA:/Studio/Study.html\nmore words",
            "~~~\nMEDIA:/Studio/Study.html", "[sample](file:///Studio/Study.html)",
            "MEDIA:/Studio/Study.html\nMEDIA:/studio/study.HTML",
            "MEDIA:~/Studio/Study.html\nMEDIA:/home/sample/Studio/Study.html",
            "MEDIA:/Studio/Study.html\nMEDIA:/Studio/Other.pdf",
            "MEDIA:/Studio/Study.html\n::preview{}", "MEDIA:https://example.com/Study.html",
            "MEDIA:/Studio/Study.html?query=1", "MEDIA:/Studio/Study.html#one",
            (1..13).joinToString("\n") { "MEDIA:/Studio/$it.html" }
        )) tileFailure { mediaFiles(answer) }
    }

    @Test fun pathsAndUserDescriptionsCannotInjectAttachmentOrControlSyntax() = runBlocking<Unit> {
        assertTrue(tilePath("~/.hermes/tiles/Weekly.tile.json"))
        assertTrue(tilePath("/Studio/Desk.HTM"))
        assertTrue(sameFile("/Studio/Café.html", "/studio/Cafe\u0301.html"))
        for (path in listOf(
            "./one.html", "../one.html", "/Studio/../one.html", "//remote/one.html", "/Studio//one.html",
            "/Studio/./one.html", "/Studio\\one.html", "/Studio/one.html/", "/Studio/one.html%2fmore.html",
            "content://studio/one.html", "sandbox:/Studio/one.html", "file:///Studio/one.html",
            "/Studio/Report.versions/v1.html", "/Studio/.hidden.html", "/Studio/.git/one.html",
            "/Studio/one.json", "/Studio/a\u202E.html", "/Studio/a\nb.html", "/Studio/a\tb.html", "/proc/map.html"
        )) assertFalse(path, tilePath(path))
        assertEquals("First\nSecond", requestWords("  First\r\nSecond  "))
        for (words in listOf(
            "", "x".repeat(2_001), "/start", "Chart\n  /reset", "Chart\n[system: sample]",
            "Chart\nTile request synthetic", "Chart MEDIA:/Studio/one.html", "@file:sample",
            "Chart ::preview{sample}", "Use <script>sample</script>", "window.hermes.send('sample')", "a\u2066b",
            "Note\n--- attached context"
        )) tileFailure { requestWords(words) }
        val original = "tiles_create or tiles_update for an existing managed tile"
        val prompt = TileExample().target().prompt(original, null, "sample")
        assertTrue(prompt.startsWith("Create a dashboard tile for $original. "))
        assertTrue(prompt.contains("tiles_create for a new managed tile"))
    }

    @Test fun acceptsPinnedManagedHtmlAndBoundedNativeJsonWithoutRenderingThePage() = runBlocking<Unit> {
        val raw = """{"cards":[{"kind":"metric","title":"Prints","value":12}],"seconds":30,"source":"Studio"}"""
        val html = """<!doctype html><meta charset="utf-8"><title>Prints</title><script type="application/json" id="hq-tile">$raw</script><h2>Prints</h2><p>12</p>"""
        val native = inspect("/Studio/Prints.tile.json", raw)
        val managed = inspect("/Studio/Prints.html", html)
        assertEquals(TileFileType.NativeHtml, managed.proof.type)
        assertEquals(TileFileType.NativeJson, native.proof.type)
        assertEquals(native.document, managed.document)
        assertEquals("12", managed.document?.cards?.first()?.value)
        val plain = inspect("/Studio/Summary.html", "<h2>Prints &amp; cards</h2><p>12</p>")
        assertEquals(TileFileType.StaticHtml, plain.proof.type)
        assertTrue(plain.fallback.contains("Prints & cards"))
        assertNull(plain.document)
        tileFailure { TileExample().target(format = "chart").accepts(native, null) }
        tileFailure { TileExample().target(format = "html").accepts(managed, null) }
    }

    @Test fun rejectsActiveAmbiguousTruncatedAndOverlargeDocumentsAsData() = runBlocking<Unit> {
        val path = "/Studio/Sample.html"
        val native = """{"kind":"metric","title":"Draft","value":12}"""
        val data = """<script type="application/json" id="hq-tile">$native</script>"""
        for (html in listOf(
            "<script>sample</script>", "<iframe></iframe>", "<button>Review</button>",
            "<p onclick='sample'>Read</p>", "<p data-hermes-send='sample'>Read</p>",
            "<style>p{color:red}</style><p>Sample</p>", "<form><p>Text</p></form>",
            "<p>https://example.com</p>", "<p>&#x61;</p>", "<p>Open", "<p>A</div>",
            "$data$data", "$data<script>sample</script>", "<title>Title only</title>",
            "<img src='sample'>", "<svg></svg>", "<p>sample\u0000</p>"
        )) assertEquals(BAD_FILE, tileFailure { inspect(path, html) })
        for (raw in listOf(
            """{"kind":"metric","title":"Test","value":3,"url":"example"}""",
            """{"kind":"metric","title":"Test","title":"Two","value":3}""",
            """{"kind":"metric","title":"Test","tit\u006ce":"Other","value":3}""",
            """{"kind":"metric","title":"\u003cscript\u003e","value":3}""",
            """{"kind":"text","title":"Test","text":"https:\/\/example.com"}""",
            """{"kind":"metric","title":"Test","value":3,"seconds":1}""",
            """{"kind":"chart","title":"Test","points":[1]}""",
            """{"kind":"progress","title":"Test","value":10,"max":0}""",
            """{"cards":[],"live":"usage"}""", """{"cards":[null]}""", "$native trailing"
        )) assertEquals(BAD_FILE, tileFailure { inspect("/Studio/Sample.tile.json", raw) })
        val file = LibraryFile("default", path)
        tileFailure { inspectTile(file, byteArrayOf(0xc3.toByte(), 0x28), path, "v1") }
        tileFailure { inspectTile(file, ByteArray(TILE_BYTE_LIMIT + 1), path, "v1") }
        tileFailure { inspectTile(file, ByteArray(0), path, "v1") }
    }

    private fun inspect(path: String, body: String) =
        inspectTile(LibraryFile("default", path), body.toByteArray(), path, "v1")

    @Test fun wrongOwnerStaleSessionAndUnavailableCapabilitiesNeverSubmit() = runBlocking<Unit> {
        fun mutate(name: String, change: (JSONObject) -> Unit) = name to change
        val changes = listOf(
            mutate("runtime.describe") { row -> row.remove("session_create") },
            mutate("session.create") { row -> row.getJSONObject("info").put("profile_name", "Ivy") },
            mutate("session.create") { row -> row.getJSONObject("info").put("yolo", true) },
            mutate("session.create") { row -> row.getJSONObject("info").put("hidden", true) },
            mutate("session.create") { row -> row.put("pending", JSONArray().put(json("active" to true))) },
            mutate("session.create") { row -> row.put("message_count", 1) },
            mutate("session.create") { row -> row.put("running", true) },
            mutate("session.create") { row -> row.put("stored_session_id", "../wrong") }
        )
        for ((method, change) in changes) {
            val example = TileExample()
            val engine = example.engine()
            val review = engine.prepare(example.target(), "Print report")
            example.connection.transform = { name, row -> if (name == method) change(row); row }
            tileFailure { engine.send(review) }
            assertEquals(0, example.count("prompt.submit"))
            assertTrue(engine.inbox().requests.isEmpty())
        }
    }

    @Test fun accountBotForegroundAndTimeChangesInvalidateApprovals() = runBlocking<Unit> {
        for (kind in 0..5) {
            val example = TileExample()
            val engine = example.engine()
            val review = engine.prepare(example.target(), "Print report")
            when (kind) {
                0 -> example.connection.accountId = "other-studio"
                1 -> example.connection.profile = "Ivy"
                2 -> example.active = false
                3 -> { engine.suspendReviews(); engine.resumeReviews() }
                4 -> example.time += REVIEW_LIFETIME
                5 -> example.time -= 30_000L
            }
            tileFailure { engine.send(review) }
            assertEquals(0, example.count("session.create"))
            assertEquals(0, example.count("prompt.submit"))
        }
        val example = TileExample()
        val engine = example.engine()
        val review = engine.prepare(example.target(bot = "Ivy"), "Studio")
        example.connection.profiles = listOf("default")
        tileFailure { engine.send(review) }
        assertFalse("prompt.submit" in example.other.calls)
        val another = TileExample()
        another.other.accountId = "another-workspace"
        tileFailure { another.engine().prepare(another.target(bot = "Ivy"), "Studio") }
        assertTrue(another.other.calls.isEmpty())
    }

    @Test fun rejectsChangedPlacementHiddenOrReadOnlyBotAndMissingRevision() = runBlocking<Unit> {
        for (kind in 0..4) {
            val example = TileExample()
            val engine = example.engine()
            val review = engine.prepare(example.target(), "Print report")
            example.connection.transform = { method, data ->
                if (method == "profiles.list") {
                    val owner = data.getJSONArray("profiles").getJSONObject(0)
                    val pages = owner.getJSONObject("ui_meta").getJSONObject(PINS_KEY).getJSONObject("data").getJSONArray("pages")
                    when (kind) {
                        0 -> pages.getJSONObject(1).put("name", "Something else")
                        1 -> pages.remove(1)
                        2 -> owner.remove("ui_meta_revisions")
                        3 -> owner.put("read_only", true)
                        4 -> data.put("can_write", false)
                    }
                }
                data
            }
            tileFailure { engine.send(review) }
            assertEquals(0, example.count("prompt.submit"))
        }
        val example = TileExample()
        example.other.transform = { method, data ->
            if (method == "profiles.list") data.getJSONArray("profiles").getJSONObject(1)
                .put("ui_meta", json("hermes-bots" to json("hidden" to true)))
            data
        }
        tileFailure { example.engine().prepare(example.target(bot = "Ivy"), "Studio report") }
    }

    @Test fun aliasesMovedSourcesAndDanglingPagesCannotBecomeWriteTargets() = runBlocking<Unit> {
        val board = TileCreationFixture().board()
        val pin = board.pins.first()
        val target = TileTarget.existing(board, pin, TileOperation.Change)
        for (kind in 0..3) {
            val raw = board.envelope.cloneObject()
            val pins = raw.getJSONObject("data").getJSONArray("pins")
            val first = pins.getJSONObject(0)
            when (kind) {
                0 -> first.put("page", "missing")
                1 -> first.put("size", "large")
                2 -> first.put("sessionId", "replacement-chat")
                3 -> pins.put(first.cloneObject().put("id", "alias").put("value", pin.value.lowercase()))
            }
            val changed = TileBoard.decode(board.owner, board.owners, board.revision, false, raw)
            tileFailure { target.resolve(changed) }
        }
        tileFailure { TileTarget.new(board, "unavailable", "main", TileSize.Small, "auto") }
    }

    @Test fun wrongFileMetadataAndChangedBytesStopBeforePinning() = runBlocking<Unit> {
        for (kind in 0..7) {
            val example = TileExample()
            val engine = example.engine()
            val reply = example.ready(engine)
            var reads = 0
            example.connection.fileInfo = { stat ->
                reads++
                when (kind) {
                    0 -> stat.put("isSymlink", true)
                    1 -> stat.put("profile", "Ivy")
                    2 -> stat.put("session_id", "other")
                    3 -> stat.put("path", "/Studio/Elsewhere.tile.json")
                    4 -> stat.put("size", TILE_BYTE_LIMIT + 1)
                    5 -> stat.put("stamp", "")
                    6 -> stat.put("stamp", "stamp-$reads")
                    else -> stat.put("size", stat.getLong("size") + 1)
                }
            }
            tileFailure { engine.reviewFiles(reply, reply.paths) }
            assertEquals(if (kind >= 6) 1 else 0, example.connection.downloaded)
            assertEquals(0, example.count("profiles.configure"))
        }
        val example = TileExample()
        val engine = example.engine()
        val reply = example.ready(engine)
        val preview = engine.reviewFiles(reply, reply.paths)
        example.connection.bytes = { bytes -> bytes.decodeToString().replace("Studio", "School").toByteArray() }
        assertEquals(FILE_CHANGED, tileFailure { engine.finish(preview) })
        assertEquals(0, example.count("profiles.configure"))
        assertTrue(engine.inbox().requests.single().saving.isEmpty())
    }

    @Test fun variationRefusesChangedOriginalEvenWhenReturnedCopyIsValid() = runBlocking<Unit> {
        val example = TileExample()
        val engine = example.engine()
        val board = example.room.board()
        val pin = board.pins.first()
        val reply = example.ready(engine, TileTarget.existing(board, pin, TileOperation.Duplicate))
        example.connection.fileInfo = { info ->
            if (info.getString("path") == pin.value) info.put("stamp", "replacement") else info
        }
        tileFailure { engine.reviewFiles(reply, reply.paths) }
        assertEquals(0, example.count("profiles.configure"))
        val clean = TileExample()
        val other = clean.engine()
        val current = clean.room.board()
        val target = TileTarget.existing(current, current.pins.first(), TileOperation.Change)
        val prompt = other.prepare(target, "Update the numbers")
        clean.connection.fileInfo = { it.put("stamp", "new") }
        assertEquals(FILE_CHANGED, tileFailure { other.send(prompt) })
        assertEquals(0, clean.count("prompt.submit"))
    }
}
