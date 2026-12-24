package com.hqbot.android.tilecreation

import com.hqbot.android.HqApi
import com.hqbot.android.library.PINS_KEY
import com.hqbot.android.library.TileSize
import com.hqbot.android.library.tileFormats
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Every test terminates at an in-process fixture. There is no account, Android context or network client. */
internal class RecordingTileApi(
    private val delegate: HqApi
) : HqApi by delegate {
    override val demo = false
    override var accountId = delegate.accountId
    override var profile = delegate.profile
    override var profiles = delegate.profiles
    val calls = mutableListOf<String>()
    var query: (String, JSONObject) -> Unit = { _, _ -> }
    var shortCircuit: (String) -> JSONObject? = { null }
    var transform: (String, JSONObject) -> JSONObject = { _, result -> result }
    var fileInfo: (JSONObject) -> JSONObject = { it }
    var bytes: (ByteArray) -> ByteArray = { it }
    var beforeCall: suspend (String, JSONObject) -> Unit = { _, _ -> }
    var downloaded = 0

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        calls.add(method)
        query(method, params)
        beforeCall(method, params)
        shortCircuit(method)?.let { return it }
        return transform(method, delegate.rpc(method, params))
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        check(method == "GET" && body == null && path.startsWith("/api/fs/stat?"))
        return fileInfo(delegate.request(path, method, body, profile))
    }

    override suspend fun download(path: String, profile: String): ByteArray {
        check(path.startsWith("/api/fs/download?"))
        downloaded++
        return bytes(delegate.download(path, profile))
    }

    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        throw AssertionError("No upload is allowed.")
}

internal suspend fun tileFailure(block: suspend () -> Any?): String {
    try {
        block()
    } catch (failure: TileProblem) {
        return failure.message.orEmpty()
    }
    throw AssertionError("Expected a checked refusal.")
}

internal class TileExample {
    val room = TileCreationFixture()
    val connection = RecordingTileApi(room.api())
    val other = RecordingTileApi(room.api("Ivy"))
    var time = 1_800_000_000_100L
    var active = true
    fun engine(store: TileCreationStore = room.store, sender: TilePromptSender? = null) =
        TileCreation(connection, store, { other.takeIf { api -> api.profile == it } }, sender, { active }, { time })

    fun target(bot: String = "default", format: String = "auto", size: TileSize = TileSize.Medium) =
        TileTarget.new(room.board(), bot, "studio", size, format)

    suspend fun submitted(engine: TileCreation, target: TileTarget = target(), description: String = "Show print volume") =
        engine.send(engine.prepare(target, description))

    suspend fun ready(engine: TileCreation, target: TileTarget = target()): TileReply.Files {
        val work = submitted(engine, target)
        room.complete(work.session.stored)
        return engine.check(work) as TileReply.Files
    }

    fun count(method: String) = connection.calls.count { it == method }
}

class TileCreationTest {
    @Test fun reviewedMessageIsSingleUseAndRelaunchNeedsFreshFileReview() = runBlocking<Unit> {
        val example = TileExample()
        val first = example.engine()
        val draft = first.prepare(example.target(), "Show print volume")
        assertEquals(0, example.count("session.create"))
        assertEquals(0, example.count("prompt.submit"))
        assertEquals(0, example.connection.downloaded)
        assertTrue(draft.prompt.endsWith("\n\nTile request ${draft.id}"))
        example.connection.beforeCall = { method, params ->
            if (method == "prompt.submit") {
                val pending = first.inbox().requests.single()
                assertNull(pending.admission)
                assertEquals(pending.id, params.getString("input_id"))
                assertEquals(draft.prompt, params.getString("text"))
                assertEquals(pending.session.id, params.getString("session_id"))
                assertFalse(params.has("api_text"))
                assertFalse(params.has("display_kind"))
            }
        }
        val work = first.send(draft)
        tileFailure { first.send(draft) }
        tileFailure { first.prepare(example.target(), "Show print volume") }
        assertEquals(1, example.count("prompt.submit"))
        val second = example.engine()
        assertEquals(work, second.inbox().requests.single())
        assertTrue((second.check(work) as TileReply.Status).waiting)
        val chat = second.openChat(work)
        assertEquals(work.session.stored, chat.sessionId)
        assertEquals(work.target.bot, chat.profile)
        assertEquals(example.connection.accountId, chat.accountId)
        example.room.complete(work.session.stored)
        val reply = second.check(work) as TileReply.Files
        assertEquals(0, example.connection.downloaded)
        assertEquals(0, example.count("profiles.configure"))
        val preview = second.reviewFiles(reply, reply.paths)
        assertEquals(1, example.connection.downloaded)
        assertEquals(0, example.count("profiles.configure"))
        val third = example.engine()
        tileFailure { third.finish(preview) }
        val again = third.reviewFiles(reply, reply.paths)
        third.finish(again)
        tileFailure { third.finish(again) }
        assertTrue(third.inbox().requests.isEmpty())
        assertEquals(1, example.count("profiles.configure"))
        val added = example.room.board().pins.first()
        assertEquals("studio", added.page)
        assertEquals(TileSize.Medium, added.size)
        assertEquals(work.session.stored, added.session)
        assertEquals(reply.paths.single(), added.value)
        assertEquals(3, example.room.board().pins.size)
    }

    @Test fun allNativeFormatsAndSizesUseRealSharedParsersAndFictionalGatewayOnly() = runBlocking<Unit> {
        for ((index, format) in tileFormats.keys.withIndex()) {
            val room = TileCreationFixture()
            val first = TileCreation(room.api(), room.store, room::api)
            val size = TileSize.entries[index % TileSize.entries.size]
            val target = TileTarget.new(room.board(), "Ivy", "main", size, format)
            val work = first.send(first.prepare(target, "Studio prints"))
            val restored = TileCreation(room.api(), room.store, room::api)
            room.complete(work.session.stored)
            val reply = restored.check(restored.inbox().requests.single()) as TileReply.Files
            val review = restored.reviewFiles(reply, reply.paths)
            val file = review.files.single()
            when (format) {
                "html" -> assertEquals(TileFileType.StaticHtml, file.proof.type)
                "report" -> assertEquals(2, file.document?.cards?.size)
                "auto" -> assertNotNull(file.document)
                "email" -> {
                    val mail = requireNotNull(file.document).cards.single()
                    assertEquals("list", mail.kind)
                    assertEquals("studio@example.test", mail.mailbox)
                    assertEquals(listOf("gallery-21", "gallery-22"), mail.items.map { it.messageId })
                    val plain = TileTarget.new(room.board(), "Ivy", "main", size, "list")
                    assertThrows(TileProblem::class.java) { plain.accepts(file, null) }
                }
                "list" -> {
                    assertEquals("list", file.document?.cards?.single()?.kind)
                    val email = TileTarget.new(room.board(), "Ivy", "main", size, "email")
                    assertThrows(TileProblem::class.java) { email.accepts(file, null) }
                }
                else -> assertEquals(format, file.document?.cards?.single()?.kind)
            }
            restored.finish(review)
            val pin = room.board().pins.first()
            assertEquals(size, pin.size)
            assertEquals("Ivy", pin.profile)
            assertEquals("main", pin.page)
        }
    }

    @Test fun changeChecksTheSameFileAndLeavesBoardAndSourceChatIntact() = runBlocking<Unit> {
        val example = TileExample()
        val engine = example.engine()
        val board = example.room.board()
        val pin = board.pins.first()
        val review = engine.prepare(TileTarget.existing(board, pin, TileOperation.Change), "Make it a bar chart")
        assertTrue(review.prompt.contains("in place"))
        assertEquals(pin.value, review.preview?.file?.path)
        val work = engine.send(review)
        example.room.complete(work.session.stored)
        val reply = engine.check(work) as TileReply.Files
        val result = engine.reviewFiles(reply, reply.paths)
        assertNotEquals(review.before?.content, result.files.single().proof.content)
        assertEquals("chart", result.files.single().document?.cards?.first()?.kind)
        engine.finish(result)
        assertEquals(pin, example.room.board().find(pin.id))
        assertEquals(board.revision, example.room.board().revision)
        assertEquals(0, example.count("profiles.configure"))
        assertTrue(engine.inbox().requests.isEmpty())
    }

    @Test fun variationKeepsOriginalAndUsesItsBotPageAndSize() = runBlocking<Unit> {
        val example = TileExample()
        val engine = example.engine()
        val board = example.room.board()
        val original = board.pins.last()
        val before = example.room.preview(original)?.proof
        val target = TileTarget.existing(board, original, TileOperation.Duplicate)
        val request = engine.prepare(target, "Use a short weekly summary")
        assertTrue(request.prompt.contains("original untouched"))
        val work = engine.send(request)
        tileFailure { engine.prepare(TileTarget.existing(board, original, TileOperation.Change), "Change the title") }
        example.room.complete(work.session.stored)
        val reply = engine.check(work) as TileReply.Files
        engine.finish(engine.reviewFiles(reply, reply.paths))
        val latest = example.room.board()
        val copy = latest.pins.first()
        assertEquals(original, latest.find(original.id))
        assertEquals(before, example.room.preview(original)?.proof)
        assertNotEquals(original.value, copy.value)
        assertEquals(original.size, copy.size)
        assertEquals(original.page, copy.page)
        assertEquals(original.profile, copy.profile)
        assertEquals(work.session.stored, copy.session)
        assertTrue(example.connection.calls.isEmpty())
        assertEquals(1, example.other.calls.count { it == "prompt.submit" })
        assertEquals(1, example.other.calls.count { it == "profiles.configure" })
    }

    @Test fun explicitBatchAndSingleSelectionPreserveOrderAndUseOneRevisionGuard() = runBlocking<Unit> {
        for (all in listOf(false, true)) {
            val example = TileExample()
            example.room.next = SampleReply.PairOfTiles
            val engine = example.engine()
            val reply = example.ready(engine)
            assertEquals(2, reply.paths.size)
            tileFailure { engine.reviewFiles(reply, emptyList()) }
            tileFailure { engine.reviewFiles(reply, listOf("/Studio/Extra.tile.json")) }
            tileFailure { engine.reviewFiles(reply, reply.paths.reversed()) }
            tileFailure { engine.reviewFiles(reply, listOf(reply.paths.first(), reply.paths.first())) }
            assertEquals(0, example.connection.downloaded)
            val paths = if (all) reply.paths else reply.paths.takeLast(1)
            val result = engine.reviewFiles(reply, paths)
            assertEquals(paths.size, example.connection.downloaded)
            example.connection.beforeCall = { method, params ->
                if (method == "profiles.configure") {
                    assertEquals(1, params.getJSONObject("ui_meta").length())
                    assertEquals(1L, params.getJSONObject("ui_meta_expected_revisions").getLong(PINS_KEY))
                    assertEquals(paths.size, engine.inbox().requests.single().saving.size)
                }
            }
            engine.finish(result)
            assertEquals(paths, example.room.board().pins.take(paths.size).map { it.value })
            assertEquals(1, example.count("profiles.configure"))
        }
    }

    @Test fun optionalTypedCallbackCannotReuseOrRedirectReviewedText() = runBlocking<Unit> {
        val example = TileExample()
        var retained: ReviewedTilePrompt? = null
        val engine = example.engine(sender = TilePromptSender { api, ticket ->
            retained = ticket
            tileFailure { ticket.takeParams(example.other) }
            val params = ticket.takeParams(api)
            tileFailure { ticket.takeParams(api) }
            assertEquals(ticket.inputId, params.get("input_id"))
            api.rpc("prompt.submit", params)
        })
        val work = example.submitted(engine)
        assertNotNull(work.admission)
        tileFailure { checkNotNull(retained).takeParams(example.connection) }
        assertEquals(1, example.count("prompt.submit"))
    }

    @Test fun lostSubmitUsesOnlyEchoAndReceiptEvenAcrossRestart() = runBlocking<Unit> {
        val example = TileExample()
        example.room.next = SampleReply.Delay
        val engine = example.engine()
        val work = example.submitted(engine)
        assertNull(work.admission)
        val restored = example.engine()
        assertTrue((restored.check(work) as TileReply.Status).waiting)
        example.room.complete(work.session.stored)
        val reply = restored.check(work) as TileReply.Files
        restored.finish(restored.reviewFiles(reply, reply.paths))
        assertEquals(1, example.count("session.create"))
        assertEquals(1, example.count("prompt.submit"))
        assertEquals(1, example.count("profiles.configure"))
    }

    @Test fun lostWriteCanOnlyBeReconciledByReadingExactSavedPins() = runBlocking<Unit> {
        for (applied in listOf(true, false)) {
            val example = TileExample()
            if (applied) example.room.next = SampleReply.LostSave
            val engine = example.engine()
            val reply = example.ready(engine)
            val review = engine.reviewFiles(reply, reply.paths)
            if (!applied) example.connection.query = { method, _ ->
                if (method == "profiles.configure") error("A fictional connection closed.")
            }
            assertEquals(SAVE_UNKNOWN, tileFailure { engine.finish(review) })
            val restored = example.engine()
            val pending = restored.inbox().requests.single()
            assertEquals(1, pending.saving.size)
            repeat(2) {
                val result = restored.check(pending)
                if (applied) assertEquals(TileReply.Saved, result)
                else assertEquals(SAVE_UNKNOWN, (result as TileReply.Status).message)
            }
            tileFailure { restored.reviewFiles(reply, reply.paths) }
            tileFailure { engine.finish(review) }
            assertEquals(1, example.count("profiles.configure"))
            assertEquals(1, example.count("prompt.submit"))
            restored.dismiss(pending)
            assertTrue(restored.inbox().requests.isEmpty())
        }
    }

    @Test fun canceledSubmitRetainsReferenceAndNeverRetriesIt() = runBlocking<Unit> {
        val example = TileExample()
        example.connection.transform = { method, reply ->
            if (method == "prompt.submit") throw CancellationException("Sample interruption")
            reply
        }
        val engine = example.engine()
        val review = engine.prepare(example.target(), "Studio report")
        try {
            engine.send(review)
            fail("Cancellation was swallowed.")
        } catch (_: CancellationException) {
            // The fixture accepted the request before the transport lost the acknowledgement.
        }
        val restored = example.engine()
        val work = restored.inbox().requests.single()
        assertNull(work.admission)
        example.room.complete(work.session.stored)
        assertTrue(restored.check(work) is TileReply.Files)
        tileFailure { engine.send(review) }
        assertEquals(1, example.count("prompt.submit"))
    }
}
