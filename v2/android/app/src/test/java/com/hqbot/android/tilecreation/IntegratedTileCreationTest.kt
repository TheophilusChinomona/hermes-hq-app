package com.hqbot.android.tilecreation

import com.hqbot.android.library.LibraryDemo
import com.hqbot.android.library.TileBoard
import com.hqbot.android.library.TileSize
import com.hqbot.android.library.json
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class IntegratedTileCreationTest {
    @Test fun oneFictionalBoardSurvivesReopeningAndAnotherBotsReviewedChanges() = runBlocking<Unit> {
        val account = UUID.randomUUID().toString()
        val library = LibraryDemo.forAccount(account, "default", listOf("default", "ivy", "herald"))
        val room = library.requests()
        fun engine() = TileCreation(room.api(), room.store, room::api)
        fun board() = TileBoard.parse(library.boardRequest("profiles.list", json()), library.profiles)

        val before = board()
        val first = engine()
        val target = TileTarget.new(before, "ivy", "main", TileSize.Medium, "auto")
        val review = first.prepare(target, "Compare print sales")
        assertEquals(before.revision, board().revision)
        val sent = first.send(review)
        assertSame(room, LibraryDemo.forAccount(account, "ivy", library.profiles).requests())
        val second = engine()
        assertEquals(sent, second.inbox().requests.single())
        room.complete(sent.session.stored)
        suspend fun apply(request: TileWork): String {
            val files = second.check(request) as TileReply.Files
            val reviewed = second.reviewFiles(files, files.paths)
            second.finish(reviewed)
            return files.paths.single()
        }
        val path = apply(sent)
        val saved = board()
        assertEquals(before.pins.size + 1, saved.pins.size)
        val made = saved.pins.single { it.value == path }
        assertEquals("ivy", made.profile)
        assertEquals(TileSize.Medium, made.size)
        val initial = library.tileDocument(path)!!
        val change = TileTarget.existing(saved, made, TileOperation.Change)
        val edit = second.send(second.prepare(change, "Show a trend instead"))
        room.complete(edit.session.stored)
        assertEquals(path, apply(edit))
        assertNotEquals(initial, library.tileDocument(path))
        assertEquals(saved.revision, board().revision)
        val copy = TileTarget.existing(saved, made, TileOperation.Duplicate)
        val another = second.send(second.prepare(copy, "Show a bar chart"))
        room.complete(another.session.stored)
        val separate = apply(another)
        assertNotEquals(path, separate)
        assertEquals(saved.pins.size + 1, board().pins.size)
        assertTrue(second.inbox().requests.isEmpty())
        assertNull(LibraryDemo.forAccount(UUID.randomUUID().toString(), "default", library.profiles).tileDocument(path))
    }
}
