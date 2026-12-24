package com.hqbot.android.botsections

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SectionEditsTest {
    private val work = UserSection("sec-work", "Work")
    private val lab = UserSection("sec-lab", "Lab")
    private val inbox = UserSection("sec-inbox", "Inbox")
    private val book = SectionBook("example", records = listOf(inbox, work, lab))

    /** Fictional in-memory gateway. Any call outside the two permitted RPCs fails the test. */
    private class Fixture {
        val rows = linkedMapOf<String, JSONObject>()
        val calls = mutableListOf<String>()
        val writes = mutableListOf<JSONObject>()
        var active = true
        var intercept: (JSONObject) -> JSONObject? = { null }

        fun add(key: String, section: UserSection?, pinned: Boolean = false, hidden: Boolean = false) {
            val meta = JSONObject().put("title", "Scout").put("pinned", pinned).put("hidden", hidden)
                .put("color", "#223355").put("shape", "circle").put("custom", true)
                .put("extra", JSONObject().put("keep", true))
            if (pinned) {
                meta.put("sectionId", PINNED_SECTION).put("sectionName", "Pinned")
                    .put("pinnedFrom", section?.let { JSONObject().put("id", it.id).put("name", it.name) } ?: JSONObject.NULL)
            } else if (section != null) {
                meta.put("sectionId", section.id).put("sectionName", section.name)
            }
            rows[key] = JSONObject().put("name", key)
                .put("ui_meta", JSONObject().put("hermes-bots", meta).put("dispatch-head", JSONObject()))
                .put("ui_meta_revisions", JSONObject().put("hermes-bots", 7).put("dispatch-head", 4))
        }

        fun meta(key: String) = rows.getValue(key).getJSONObject("ui_meta").getJSONObject("hermes-bots")
        fun revisions(key: String) = rows.getValue(key).getJSONObject("ui_meta_revisions")
        fun change(key: String, item: UserSection) {
            meta(key).put("sectionId", item.id).put("sectionName", item.name)
            revisions(key).put("hermes-bots", revisions(key).getLong("hermes-bots") + 1)
        }

        fun bots() = rows.keys.map { key ->
            val value = meta(key)
            SectionBot(key, "Scout", value.stringField("sectionId"), value.stringField("sectionName"),
                value.optBoolean("pinned", false))
        }

        val gateway = SectionGateway(false, { active }) { method, body ->
            calls.add(method)
            when (method) {
                "profiles.list" -> {
                    assertEquals(false, body.get("include_sessions"))
                    assertEquals(1, body.length())
                    val profiles = JSONArray()
                    rows.values.forEach { profiles.put(JSONObject(it.toString())) }
                    JSONObject().put("profiles", profiles)
                }
                "profiles.configure" -> {
                    writes.add(JSONObject(body.toString()))
                    intercept(body) ?: configure(body)
                }
                else -> throw AssertionError("Unexpected operation")
            }
        }

        fun configure(body: JSONObject): JSONObject {
            val key = body.getString("name")
            val rev = revisions(key)
            val actual = rev.optLong("hermes-bots", 0)
            val expected = body.getJSONObject("ui_meta_expected_revisions").getLong("hermes-bots")
            val applied = JSONObject()
            if (expected != actual) {
                applied.put("ui_meta", false).put("ui_meta_conflicts",
                    JSONObject().put("hermes-bots", JSONObject().put("actual", actual)))
            } else {
                val next = body.getJSONObject("ui_meta").getJSONObject("hermes-bots")
                rows.getValue(key).getJSONObject("ui_meta").put("hermes-bots", JSONObject(next.toString()))
                rev.put("hermes-bots", actual + 1)
                applied.put("ui_meta", true).put("ui_meta_revisions", JSONObject().put("hermes-bots", actual + 1))
            }
            return JSONObject().put("ok", true).put("applied", applied)
        }
    }

    private suspend fun expectProblem(block: suspend () -> Unit) {
        try {
            block()
            throw AssertionError("Expected an unavailable or stale operation")
        } catch (_: SectionProblem) {
            // A refused operation must not send a fallback write.
        }
    }

    @Test fun moveUsesExactReviewedProfileAndOnlyItsCurrentNamespace() = runBlocking<Unit> {
        val f = Fixture()
        f.add("ivy", work)
        f.add("ivy-two", work, hidden = true)
        val plan = f.gateway.review(book, f.bots(), SectionEdit.FileBot("ivy-two", lab))
        assertEquals(listOf("profiles.list"), f.calls)
        assertTrue(plan.writes.single().profile.hidden)
        assertEquals(work, plan.writes.single().from)
        assertEquals(1, f.gateway.commit(plan).saved)
        val body = f.writes.single()
        assertEquals(setOf("name", "ui_meta", "ui_meta_expected_revisions"), body.keys().asSequence().toSet())
        assertEquals("ivy-two", body.getString("name"))
        assertEquals(1, body.getJSONObject("ui_meta").length())
        assertEquals(1, body.getJSONObject("ui_meta_expected_revisions").length())
        assertEquals(7, body.getJSONObject("ui_meta_expected_revisions").getInt("hermes-bots"))
        val updated = f.meta("ivy-two")
        assertEquals(lab.id, updated.getString("sectionId"))
        assertEquals(lab.name, updated.getString("sectionName"))
        assertEquals("Scout", updated.getString("title"))
        assertEquals("circle", updated.getString("shape"))
        assertEquals("#223355", updated.getString("color"))
        assertTrue(updated.getJSONObject("extra").getBoolean("keep"))
        assertTrue(updated.getBoolean("hidden"))
        assertFalse(updated.getBoolean("pinned"))
        assertEquals(work.id, f.meta("ivy").getString("sectionId"))
        assertFalse(plan.writes.single().profile.metadata!!.has("pinnedFrom"))
        assertEquals(work.id, plan.writes.single().profile.metadata!!.getString("sectionId"))
    }

    @Test fun aPinChangesOnlyItsHomeAndUnfilingWritesExplicitNulls() = runBlocking<Unit> {
        val f = Fixture()
        f.add("otto", work, pinned = true, hidden = true)
        f.add("juno", work)
        val move = f.gateway.review(book, f.bots(), SectionEdit.FileBot("otto", lab))
        assertEquals(work, move.writes.single().from)
        f.gateway.commit(move)
        val pin = f.meta("otto")
        assertEquals(PINNED_SECTION, pin.getString("sectionId"))
        assertEquals("Pinned", pin.getString("sectionName"))
        assertTrue(pin.getBoolean("hidden") && pin.getBoolean("pinned"))
        assertEquals(lab.id, pin.getJSONObject("pinnedFrom").getString("id"))
        assertEquals(lab.name, pin.getJSONObject("pinnedFrom").getString("name"))
        for (key in listOf("otto", "juno")) {
            f.gateway.commit(f.gateway.review(book, f.bots(), SectionEdit.FileBot(key, null)))
        }
        assertTrue(f.meta("otto").has("pinnedFrom") && f.meta("otto").isNull("pinnedFrom"))
        assertTrue(f.meta("otto").getBoolean("pinned"))
        for (field in listOf("sectionId", "sectionName")) {
            assertTrue(f.meta("juno").has(field) && f.meta("juno").isNull(field))
        }
    }

    @Test fun conflictRequiresAnotherReviewAndPreservesAnInterveningEdit() = runBlocking<Unit> {
        val f = Fixture()
        f.add("ivy", work)
        val first = f.gateway.review(book, f.bots(), SectionEdit.FileBot("ivy", lab))
        f.meta("ivy").put("title", "Beacon")
        f.revisions("ivy").put("hermes-bots", 8)
        val conflict = f.gateway.commit(first)
        assertEquals(0, conflict.saved)
        assertTrue(conflict.failure.orEmpty().contains("Another device"))
        assertEquals(1, f.writes.size)
        assertEquals(work.id, f.meta("ivy").getString("sectionId"))
        val second = f.gateway.review(conflict.book, f.bots(), requireNotNull(conflict.retry))
        assertEquals("Beacon", second.writes.single().profile.bot.name)
        assertEquals(1, f.writes.size)
        f.gateway.commit(second)
        assertEquals(8, f.writes.last().getJSONObject("ui_meta_expected_revisions").getInt("hermes-bots"))
        assertEquals("Beacon", f.meta("ivy").getString("title"))
    }

    @Test fun legacyDesktopAndImplicitPinsKeepTheirPinAndHiddenState() = runBlocking<Unit> {
        val f = Fixture()
        f.add("ivy", work, hidden = true)
        f.meta("ivy").put("pinned", true).remove("sectionId")
        f.add("wren", null)
        f.meta("wren").put("sectionId", PINNED_SECTION).put("sectionName", "Pinned")
        for (key in listOf("ivy", "wren")) {
            val plan = f.gateway.review(book, f.bots(), SectionEdit.FileBot(key, lab))
            assertTrue(plan.writes.single().profile.bot.pinned)
            assertEquals(1, f.gateway.commit(plan).saved)
            assertTrue(f.meta(key).getBoolean("pinned"))
            assertEquals(PINNED_SECTION, f.meta(key).getString("sectionId"))
            assertEquals(lab.id, f.meta(key).getJSONObject("pinnedFrom").getString("id"))
        }
        assertTrue(f.meta("ivy").getBoolean("hidden"))
        assertFalse(f.meta("wren").getBoolean("hidden"))
    }

    @Test fun conflictedOrNonAdvancingAcknowledgementsNeverCountAsSaved() = runBlocking<Unit> {
        val f = Fixture()
        f.add("ivy", work)
        val replies = listOf(
            JSONObject().put("ui_meta", true).put("ui_meta_conflicts", JSONObject().put("hermes-bots", 8)),
            JSONObject().put("ui_meta", true).put("ui_meta_revisions", JSONObject().put("hermes-bots", 7)),
            JSONObject().put("ui_meta", "true"),
        )
        for (applied in replies) {
            f.intercept = { JSONObject().put("ok", true).put("applied", applied) }
            val plan = f.gateway.review(book, f.bots(), SectionEdit.Delete(work, 1))
            val result = f.gateway.commit(plan)
            assertEquals(0, result.saved)
            assertEquals(book, result.book)
            assertNull(result.undo)
            assertTrue(result.failure != null)
        }
    }

    @Test fun failedFilingCreatesOneSectionAndRetryOnlyFilesTheBot() = runBlocking<Unit> {
        val f = Fixture()
        f.add("ivy", null)
        val new = UserSection("sec-archive", "Archive")
        f.intercept = { JSONObject().put("ok", true).put("applied", JSONObject().put("ui_meta", false)) }
        val result = f.gateway.commit(f.gateway.review(book, f.bots(), SectionEdit.FileBot("ivy", new, create = true)))
        assertEquals(0, result.saved)
        assertEquals(new, result.book.records.last())
        assertEquals(SectionEdit.FileBot("ivy", new), result.retry)
        f.intercept = { null }
        val retry = f.gateway.review(result.book, f.bots(), requireNotNull(result.retry))
        val done = f.gateway.commit(retry)
        assertEquals(1, done.book.records.count { it.id == new.id })
        assertEquals(new.id, f.meta("ivy").getString("sectionId"))
        assertEquals(2, f.writes.size)
    }

    @Test fun partialRenameKeepsTheNewNameAndRetriesOnlyOutstandingMembers() = runBlocking<Unit> {
        val f = Fixture()
        f.add("ivy", work)
        f.add("wren", work, hidden = true)
        f.add("otto", work, pinned = true)
        f.add("juno", lab)
        val rename = SectionEdit.Rename(work, "Studio")
        f.intercept = { JSONObject() }
        val none = f.gateway.commit(f.gateway.review(book, f.bots(), rename))
        assertEquals(work, none.book.records[1])
        assertEquals(0, none.saved)
        f.intercept = { if (it.getString("name") == "wren") JSONObject() else null }
        val partial = f.gateway.commit(f.gateway.review(book, f.bots(), rename))
        assertEquals(1, partial.saved)
        assertEquals("Studio", partial.book.records[1].name)
        f.intercept = { null }
        val retry = f.gateway.review(partial.book, f.bots(), requireNotNull(partial.retry))
        assertEquals(listOf("wren", "otto"), retry.writes.map { it.profile.bot.key })
        assertNull(f.gateway.commit(retry).failure)
        assertTrue(f.meta("wren").getBoolean("hidden"))
        assertEquals("Studio", f.meta("otto").getJSONObject("pinnedFrom").getString("name"))
        assertEquals("Lab", f.meta("juno").getString("sectionName"))
    }

    @Test fun partialDeletePreservesRecordAndUndoSkipsBotsMovedElsewhere() = runBlocking<Unit> {
        val f = Fixture()
        f.add("ivy", work)
        f.add("wren", work, hidden = true)
        f.add("otto", work, pinned = true)
        f.intercept = { if (it.getString("name") == "wren") JSONObject() else null }
        val partial = f.gateway.commit(f.gateway.review(book, f.bots(), SectionEdit.Delete(work, 1)))
        assertEquals(1, partial.saved)
        assertEquals(book.records, partial.book.records)
        assertFalse(work.id in partial.book.tombstones)
        assertEquals(setOf("ivy"), requireNotNull(partial.undo).deletion.moved.keys)
        f.intercept = { null }
        val retry = f.gateway.review(partial.book, f.bots(), requireNotNull(partial.retry))
        assertEquals(listOf("wren", "otto"), retry.writes.map { it.profile.bot.key })
        val deleted = f.gateway.commit(retry)
        assertTrue(work.id in deleted.book.tombstones)
        f.change("wren", lab)
        val restore = f.gateway.review(deleted.book, f.bots(), requireNotNull(deleted.undo))
        assertEquals(listOf("ivy", "otto"), restore.writes.map { it.profile.bot.key })
        val result = f.gateway.commit(restore)
        assertEquals(1, result.skipped)
        assertEquals(book.records, result.book.records)
        assertFalse(work.id in result.book.tombstones)
        assertEquals(work.id, f.meta("ivy").getString("sectionId"))
        assertEquals(work.id, f.meta("otto").getJSONObject("pinnedFrom").getString("id"))
        assertEquals(lab.id, f.meta("wren").getString("sectionId"))
    }

    @Test fun mixedLegacyRenameKeepsTheOutstandingNameOnlyBotInTheSameSection() = runBlocking<Unit> {
        val f = Fixture()
        f.add("ivy", work)
        f.add("wren", work)
        f.meta("wren").remove("sectionId")
        f.intercept = { if (it.getString("name") == "wren") JSONObject() else null }
        val review = f.gateway.review(book, f.bots(), SectionEdit.Rename(work, "Studio"))
        val partial = f.gateway.commit(review)
        val reopened = SectionBook.read(partial.book.json())
        assertEquals(SectionRow(work.id, "Studio", listOf("ivy", "wren")), reopened.layout(f.bots()).rows[1])
        f.intercept = { null }
        val retry = f.gateway.review(reopened, f.bots(), requireNotNull(partial.retry))
        assertEquals("wren", retry.writes.single().profile.bot.key)
        val result = f.gateway.commit(retry)
        assertTrue(result.book.legacyAliases.isEmpty())
        assertEquals(work.id, f.meta("wren").getString("sectionId"))
        assertEquals("Studio", f.meta("wren").getString("sectionName"))
    }

    @Test fun emptyCreationAndUndoNeverNeedAGatewayWrite() = runBlocking<Unit> {
        val f = Fixture()
        val created = UserSection("sec-studio", "Studio")
        val create = f.gateway.review(book, emptyList(), SectionEdit.FileBot("", created, create = true))
        val result = f.gateway.commit(create)
        assertEquals(created, result.book.records.last())
        assertTrue(f.calls.isEmpty())
        val deletion = f.gateway.review(result.book, emptyList(), SectionEdit.Delete(created, 3))
        val deleted = f.gateway.commit(deletion)
        val calls = f.calls.toList()
        val undo = f.gateway.review(deleted.book, emptyList(), requireNotNull(deleted.undo))
        val restored = f.gateway.commit(undo)
        assertEquals(result.book, restored.book)
        assertEquals(calls, f.calls)
        assertTrue(f.writes.isEmpty())
    }

    @Test fun undoSkipsChangedUnassignedRevisionsAndUnknownIds() = runBlocking<Unit> {
        val f = Fixture()
        f.add("ivy", work)
        f.add("wren", work)
        val deleted = f.gateway.commit(f.gateway.review(book, f.bots(), SectionEdit.Delete(work, 1)))
        f.revisions("ivy").put("hermes-bots", 12)
        f.meta("wren").put("sectionId", "unrecognized")
        val undo = f.gateway.review(deleted.book, f.bots(), requireNotNull(deleted.undo))
        assertTrue(undo.writes.isEmpty())
        assertEquals(2, undo.skipped)
        assertEquals(book.records, f.gateway.commit(undo).book.records)
        assertEquals(2, f.writes.size)
    }

    @Test fun earlyUndoStopsBeforeTheNextProfileAndRestoresOnlyAcknowledgedMoves() = runBlocking<Unit> {
        val f = Fixture()
        f.add("ivy", work)
        f.add("wren", work)
        var stop = false
        val plan = f.gateway.review(book, f.bots(), SectionEdit.Delete(work, 1))
        val interrupted = f.gateway.commit(plan, { stop }, { stop = true })
        assertTrue(interrupted.stopped)
        assertEquals(listOf("ivy"), f.writes.map { it.getString("name") })
        val undo = f.gateway.review(interrupted.book, f.bots(), requireNotNull(interrupted.undo))
        f.gateway.commit(undo)
        assertEquals(listOf("ivy", "ivy"), f.writes.map { it.getString("name") })
        assertEquals(work.id, f.meta("wren").getString("sectionId"))
    }

    @Test fun missingOrDuplicateIdentitiesAndInvalidRevisionsFailClosed() = runBlocking<Unit> {
        val f = Fixture()
        f.add("ivy", work)
        val initial = f.bots()
        val move = SectionEdit.FileBot("ivy", lab)
        expectProblem { f.gateway.review(book, initial, SectionEdit.FileBot("Ivy", lab)) }
        expectProblem { f.gateway.review(book, initial + initial, move) }
        f.rows.getValue("ivy").put("name", "ivy-copy")
        expectProblem { f.gateway.review(book, initial, move) }
        f.rows.getValue("ivy").put("name", "ivy")
        f.revisions("ivy").put("hermes-bots", -1)
        expectProblem { f.gateway.review(book, initial, move) }
        f.rows.getValue("ivy").remove("ui_meta_revisions")
        expectProblem { f.gateway.review(book, initial, move) }
        f.rows.getValue("ivy").put("ui_meta_revisions", JSONObject())
        val absent = f.gateway.review(book, initial, move)
        assertEquals(0L, absent.writes.single().profile.revision)
        f.active = false
        expectProblem { f.gateway.commit(absent) }
        assertTrue(f.writes.isEmpty())
    }

    @Test fun cancellationAndSessionChangesNeverContinueTheBatch() = runBlocking<Unit> {
        val f = Fixture()
        f.add("ivy", work)
        f.add("otto", work)
        val review = f.gateway.review(book, f.bots(), SectionEdit.Rename(work, "Studio"))
        f.intercept = { throw CancellationException() }
        var cancelled = false
        try {
            f.gateway.commit(review)
        } catch (_: CancellationException) {
            cancelled = true
        }
        assertTrue(cancelled)
        f.intercept = { body -> f.configure(body).also { f.active = false } }
        expectProblem { f.gateway.commit(review) }
        assertEquals(listOf("ivy", "ivy"), f.writes.map { it.getString("name") })
    }

    @Test fun lostReplyIsNotBlindlyWrittenAgain() = runBlocking<Unit> {
        val f = Fixture()
        f.add("ivy", work)
        f.intercept = { body ->
            f.configure(body)
            throw IllegalStateException("fixture failure")
        }
        val result = f.gateway.commit(f.gateway.review(book, f.bots(), SectionEdit.FileBot("ivy", lab)))
        assertFalse(result.failure.orEmpty().contains("fixture failure"))
        val next = f.gateway.review(result.book, f.bots(), requireNotNull(result.retry))
        assertTrue(next.writes.isEmpty())
        assertNull(f.gateway.commit(next).failure)
        assertEquals(1, f.writes.size)
    }
}
