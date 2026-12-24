package com.hqbot.android.quick

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class QuickLayoutTest {
    @Test fun layoutsMatchNativeSizeConstraintsAndLegacyFlags() {
        val action = action("search")
        val live = makeTile("tasks", studioScope)
        val section = makeTile("section", studioScope)
        assertEquals("small", action.size)
        assertEquals("wide", live.size)
        assertEquals("banner", section.size)
        assertSame(section, section.resize("mini"))
        assertSame(action, action.resize("large"))
        assertSame(live, live.resize("mini"))
        assertEquals("small", live.change("size" to "mini").size)
        assertEquals("wide", action.change("size" to "large").size)
        assertTrue(action.change("short" to true).short)
        assertFalse(action.change("short" to true).resize("mini").short)
        assertFalse(live.change("short" to true).short)
        assertFalse(action.resize("wide").data.has("size"))
        assertTrue(live.resize("extra-large").data.getBoolean("wide"))
        for (kind in quickTypes.keys) {
            val tile = makeTile(kind, studioScope)
            for (size in quickTypes.getValue(kind).sizes) {
                val changed = tile.resize(size)
                val restored = readBoard(boardOf(changed).state(), studioScope).tiles.single()
                assertEquals(size, restored.size)
                assertEquals(changed.title, restored.title)
            }
        }
    }

    @Test fun gridUsesSingleColumnForNarrowOrAccessibleLayouts() {
        assertEquals(1, gridColumns(280f, 1f))
        assertEquals(2, gridColumns(350f, 1f))
        assertEquals(3, gridColumns(740f, 1f))
        assertEquals(5, gridColumns(1600f, 1f))
        assertEquals(1, gridColumns(720f, 1.8f))
        assertEquals(1, gridColumns(360f, 1.4f))
    }

    @Test fun miniStripsAndTallWidgetsPackWithoutReordering() {
        val strip = (0..4).map { action("search", "s-$it").resize("mini") }
        val tall = action("tasks").resize("tall-card")
        val items = strip + listOf(tall, action("memo"), action("talk"), action("section"))
        val bands = gridBands(items, 2)
        assertEquals(listOf(4, 1, 3, 1), bands.map { it.slots.size })
        assertEquals(4, bands.first().columns)
        assertEquals(listOf(0, 1, 1), bands[2].slots.map { it.column })
        assertEquals(listOf(0, 0, 1), bands[2].slots.map { it.row })
        assertEquals(2, bands[2].slots.first().height)
        assertEquals(items.map { it.id }, bands.flatMap { it.slots }.map { it.tile.id })
        assertEquals(items.size, gridBands(items, 1).size)
    }

    @Test fun mixedGridPreservesEveryItemAndNeverOverlaps() {
        val sequence = (0 until 180).map { index ->
            val type = quickTypes.values.elementAt(index % quickTypes.size)
            makeTile(type.id, studioScope, id = "grid-$index").resize(type.sizes[index % type.sizes.size])
        }
        for (columns in 1..5) {
            val bands = gridBands(sequence, columns)
            assertEquals(sequence, bands.flatMap { it.slots }.map { it.tile })
            for (band in bands) {
                val occupied = mutableSetOf<Pair<Int, Int>>()
                val anchors = band.slots.map { it.row * band.columns + it.column }
                assertEquals(anchors.sorted(), anchors)
                for (cell in band.slots) {
                    assertTrue(cell.column >= 0 && cell.column + cell.width <= band.columns)
                    assertTrue(cell.row >= 0 && cell.row + cell.height <= 2)
                    for (x in cell.column until cell.column + cell.width) for (y in cell.row until cell.row + cell.height) {
                        assertTrue(occupied.add(x to y))
                    }
                }
            }
        }
    }

    @Test fun allFourLayoutsAreValidAndTargetTheSelectedPage() {
        val scope = studioScope.copy(demo = true)
        val feed = demoFeed(scope, emptySet())
        assertEquals(4, StarterLayout.entries.size)
        for (layout in StarterLayout.entries) {
            val tiles = layout.tiles(scope, "desk", feed)
            assertTrue(tiles.isNotEmpty())
            assertTrue(tiles.all { it.pageId == "desk" })
            assertEquals(tiles.size, tiles.distinctBy { it.id }.size)
            for (tile in tiles) assertNull(issue(tile, scope, emptyList(), feed))
        }
        val limited = scope.copy(routes = setOf("jobs", "usage"))
        assertEquals(listOf("usage", "job-card"), StarterLayout.Builder.tiles(limited, HOME, feed).map { it.kind })
        assertTrue(StarterLayout.Builder.tiles(scope.copy(routes = emptySet()), HOME, feed).isEmpty())
    }

    @Test fun demoHasAnIsolatedRosterUsableTargetsAndInteractiveChecklists() {
        val api = FictionalApi(profile = "default", profiles = emptyList(), demo = true)
        val scope = QuickScope.from(api)
        assertEquals(listOf("Otto", "Ivy", "Herald", "Wren", "Juno"), scope.choices.map(scope::label))
        val board = readBoard(JSONObject(), scope)
        assertEquals(listOf(HOME, "studio", "team"), board.pages.map { it.id })
        assertTrue(board.tiles.any { it.kind == "routine" })
        assertEquals(board.tiles.size, board.tiles.distinctBy { it.id }.size)
        val first = demoFeed(scope, emptySet())
        for (tile in board.tiles) {
            assertNull(tile.title, issue(tile, scope, board.prompts, first))
        }
        val today = board.tiles.first { it.kind == "tasks" }
        val goal = board.tiles.first { it.kind == "goal" }
        val done = demoFeed(scope, sampleTasks.toSet())
        assertEquals(3, first.summary(today, scope)!!.count)
        assertEquals(0, done.summary(today, scope)!!.count)
        assertEquals(1f, done.summary(goal, scope)!!.progress!!, .001f)
        val ask = board.tiles.first { it.kind == "inline-ask" }
        val answer = sampleReply(ask, "Any cover ideas?")
        assertEquals("default", answer.profile)
        assertEquals(ask.id, answer.tileId)
        assertTrue(answer.text.contains("leaf"))
        val ticked = board.checkSample(sampleTasks[1], true)
        val roundTrip = readBoard(JSONObject(ticked.state().toString()), scope)
        assertTrue(sampleTasks[1] in roundTrip.demoDone())
        assertFalse(sampleTasks[1] in board.demoDone())
        assertNull(quickFavoritesDocument(ticked.state()))
        assertTrue(readBoard(ticked.state(), studioScope).locked)
        assertFalse(board.state().has("replies"))
    }

    @Test fun aTaskRefreshKeepsAnUnchangedJobReviewButNeverAuthorizesANewRevision() {
        val tile = action("job-card", "opening", "job" to "ivy|gallery")
        val job = FavoriteEntry.Job("ivy", "gallery", "Doors open", "a", "0 8 * * *", "local", true)
        val row = QuickCardSummary("job-card", "ivy|gallery", "ivy", entries = listOf(job))
        val shown = QuickFeed("studio", listOf(row), completeKinds = setOf("job-card"))
        val tasks = QuickCardSummary("tasks", "inbox", count = 1)
        val refreshed = shown.copy(cards = listOf(tasks, row), completeKinds = setOf("job-card", "tasks"))
        assertTrue(refreshed.sameCard(shown, tile, studioScope))
        for (changed in listOf(
            row.copy(entries = listOf(job.copy(stamp = "b"))),
            row.copy(entries = listOf(job.copy(runnable = false))),
            row.copy(profile = "wren"),
            row.copy(available = false)
        )) assertFalse(shown.copy(cards = listOf(changed)).sameCard(shown, tile, studioScope))
        assertFalse(shown.copy(cards = listOf(row, row)).sameCard(shown, tile, studioScope))
        assertFalse(shown.copy(accountId = "other").sameCard(shown, tile, studioScope))
        assertFalse(shown.copy(completeKinds = emptySet()).sameCard(shown, tile, studioScope))
        assertFalse(shown.copy(routes = emptySet()).sameCard(shown, tile, studioScope))
        assertFalse(emptyFeed.sameCard(emptyFeed, tile, studioScope))
    }

    @Test fun projectionsDoNotCrossAccountBotOrCardBoundaries() {
        val item = action("chat-session", "thread", "bot" to "ivy", "sessionId" to "guide")
        val row = QuickCardSummary("chat-session", "guide", "ivy", "Field guide")
        val feed = QuickFeed("studio", listOf(row))
        assertEquals(row, feed.summary(item, studioScope))
        assertNull(feed.summary(item.change("bot" to "wren"), studioScope))
        assertNull(feed.summary(item.change("sessionId" to "other"), studioScope))
        assertNull(feed.copy(accountId = "elsewhere").summary(item, studioScope))
        assertNull(feed.copy(cards = listOf(row, row)).summary(item, studioScope))
        val ask = action("inline-ask", "desk")
        val answer = QuickReply("desk", "ivy", "A question", "An answer")
        val saved = answer.copy(state = QuickReplyState.Saved, messageId = "saved-1")
        assertTrue(answer.canDisplay(emptyMap()))
        assertTrue(saved.canDisplay(mapOf("saved-1" to "An answer")))
        assertFalse(saved.canDisplay(mapOf("saved-1" to "A question")))
        assertFalse(saved.canDisplay(mapOf("saved-2" to "An answer")))
        assertFalse(saved.canDisplay(emptyMap()))
        val incoming = feed.copy(replies = listOf(answer))
        assertEquals(answer, incoming.reply(ask, studioScope))
        assertNull(incoming.reply(ask.duplicate(), studioScope))
        assertNull(incoming.reply(ask.change("bot" to "wren"), studioScope))
        assertNull(incoming.reply(ask.change("gatewayId" to "other"), studioScope))
        assertNull(incoming.copy(accountId = "other").reply(ask, studioScope))
        assertNull(incoming.copy(replies = listOf(answer, answer)).reply(ask, studioScope))
    }
}
