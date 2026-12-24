package com.hqbot.android.livetiles

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class TileVersionsTest {
    @Test fun listPreviewAndCancelledReviewsAreReadOnly() = runBlocking {
        val api = RecordingTiles()
        val versions = api.session().versions
        val list = versions.load()
        assertEquals(listOf(2, 1), list.rows.map { it.number })
        assertEquals(2, list.current)
        assertTrue(list.changed)
        val save = versions.review(list)
        versions.cancel(save)
        blocked(STALE) { versions.confirm(save) }
        val first = versions.preview(list, 1)
        assertEquals(digest(api.first), first.sha256)
        assertTrue(first.page.blocks.joinToString().contains("Choose the first sample"))
        val restore = versions.review(list, first)
        versions.cancel(restore)
        blocked(STALE) { versions.confirm(restore) }
        assertTrue(api.writes.isEmpty())
        assertEquals(api.latest, api.pages[api.pin.path])
    }

    @Test fun confirmedRollbackSavesOutsideChangesBeforeTheIndexAndLiveFile() = runBlocking {
        val api = RecordingTiles()
        val versions = api.session().versions
        val before = versions.load()
        val first = versions.preview(before, 1)
        val ticket = versions.review(before, first)
        val after = versions.confirm(ticket)
        assertEquals(1, after.current)
        assertFalse(after.changed)
        assertEquals(listOf(3, 2, 1), after.rows.map { it.number })
        assertEquals("outside", after.rows.first().kind)
        assertEquals(api.latest, api.pages["${api.folder}/v3.html"])
        assertEquals(api.first, api.pages[api.pin.path])
        assertEquals(api.second, api.pages["${api.folder}/v2.html"])
        assertEquals(listOf("${api.folder}/v3.html", api.index, api.pin.path), api.writes.map { it.getString("path") })
        assertTrue(api.writes.all { it.getString("session_id") == api.pin.sessionId })
        blocked(STALE) { versions.confirm(ticket) }
        assertEquals(3, api.writes.size)
        val back = versions.preview(after, 3)
        val forward = versions.confirm(versions.review(after, back))
        assertEquals(3, forward.current)
        assertEquals(3, forward.rows.size)
        assertEquals(api.latest, api.pages[api.pin.path])
        assertEquals(listOf(api.index, api.pin.path), api.writes.takeLast(2).map { it.getString("path") })
        blocked(STALE) { versions.preview(before, 1) }
    }

    @Test fun saveDoesNotOverwriteOrphansOrMutateTheTile() = runBlocking {
        val api = RecordingTiles()
        api.pages["${api.folder}/v3.html"] = "<p>Unindexed copy</p>"
        val before = JSONObject(api.pages.getValue(api.index)).put("future", true)
        before.getJSONArray("versions").getJSONObject(0).put("futureField", "keep")
        api.pages[api.index] = before.toString()
        val versions = api.session().versions
        val list = versions.load()
        val saved = versions.confirm(versions.review(list))
        assertEquals(4, saved.current)
        assertEquals(api.latest, api.pages["${api.folder}/v4.html"])
        assertEquals("<p>Unindexed copy</p>", api.pages["${api.folder}/v3.html"])
        assertEquals(listOf("${api.folder}/v4.html", api.index), api.writes.map { it.getString("path") })
        val result = JSONObject(api.pages.getValue(api.index))
        assertTrue(result.getBoolean("future"))
        assertEquals("keep", result.getJSONArray("versions").getJSONObject(0).getString("futureField"))
        blocked(STALE) { versions.review(saved) }
        val identical = versions.preview(saved, 4)
        assertTrue(identical.identical)
        blocked(STALE) { versions.review(saved, identical) }
        assertEquals(2, api.writes.size)
    }

    @Test fun firstSaveCreatesOnlyTheSiblingFolderOnHostStorage() = runBlocking {
        val api = RecordingTiles()
        api.hasFolder = false
        api.pages.keys.removeAll { it != api.pin.path }
        val versions = api.session().versions
        val empty = versions.load()
        assertTrue(empty.rows.isEmpty())
        assertTrue(api.writes.isEmpty())
        val saved = versions.confirm(versions.review(empty))
        assertEquals(1, saved.current)
        assertEquals("first", saved.rows.single().kind)
        assertEquals(listOf(api.folder, "${api.folder}/v1.html", api.index), api.writes.map { it.getString("path") })
        assertEquals(1, api.writes.first().length())
        assertEquals(api.latest, api.pages[api.pin.path])
    }

    @Test fun separateFilesystemCannotUseTheHostMkdirRoute() = runBlocking {
        val api = RecordingTiles()
        api.hasFolder = false
        api.pages.keys.removeAll { it != api.pin.path }
        api.afterRead = { _, reply -> reply.remove("mtimeMs") }
        val versions = api.session().versions
        val empty = versions.load()
        assertTrue(empty.needsFolder)
        blocked { versions.review(empty) }
        assertTrue(api.writes.isEmpty())
    }

    @Test fun changedPageIndexOrSelectedCopyVoidsTheTicket() = runBlocking {
        for (change in listOf("live", "index", "copy", "data")) {
            val api = RecordingTiles()
            val copy = "${api.folder}/v1.html"
            if (change == "data") {
                val html = api.first + """<script type="application/json">{"n":4}</script>"""
                api.pages[copy] = html
                val index = JSONObject(api.pages.getValue(api.index))
                index.getJSONArray("versions").getJSONObject(0).put("design", markupDesign(html))
                api.pages[api.index] = index.toString()
            }
            val versions = api.session().versions
            val list = versions.load()
            val review = versions.review(list, versions.preview(list, 1))
            when (change) {
                "live" -> api.pages[api.pin.path] = api.latest.replace("Friday", "Sunday")
                "index" -> api.pages[api.index] = api.pages.getValue(api.index) + " "
                "copy" -> api.pages[copy] = "<p>Unverified replacement</p>"
                "data" -> api.pages[copy] = api.pages.getValue(copy).replace("4", "5")
            }
            blocked { versions.confirm(review) }
            blocked(STALE) { versions.confirm(review) }
            assertTrue(change, api.writes.isEmpty())
        }
    }

    @Test fun hiddenRelinkedOrReadOnlyOwnerCannotCommit() = runBlocking {
        val mutations = listOf<(JSONObject) -> Unit>(
            { it.pinRow().put("id", "other") },
            { it.pinRow().put("sessionId", "another-chat") },
            { it.pinRow().put("profile", "default") },
            { it.pinRow().put("value", "/Studio/Other.html") },
            { it.pinRow().put("kind", "image") },
            { it.pinRow().put("pinnedAt", 500) },
            { it.pinRow().put("version", 4) },
            { it.getJSONArray("profiles").getJSONObject(1).put("ui_meta",
                JSONObject().put("hermes-bots", JSONObject().put("hidden", true))) },
            { it.getJSONArray("profiles").getJSONObject(1).put("can_write", false) },
            { it.put("read_only", true) }
        )
        for (mutate in mutations) {
            val api = RecordingTiles()
            val versions = api.session().versions
            val ticket = versions.review(versions.load())
            api.boardReply = mutate
            blocked { versions.confirm(ticket) }
            assertTrue(api.writes.isEmpty())
        }
        val api = RecordingTiles()
        api.readOnly = true
        val versions = api.session().versions
        val list = versions.load()
        assertFalse(list.writable)
        val preview = versions.preview(list, 1)
        blocked(READ_ONLY) { versions.review(list, preview) }
        assertTrue(api.writes.isEmpty())
    }

    @Test fun onlyTheCreatingSessionAndItsCurrentSelectionCanApprove() = runBlocking {
        val api = RecordingTiles()
        val a = api.session()
        val b = api.session()
        val list = a.versions.load()
        val first = a.versions.preview(list, 1)
        val ticket = a.versions.review(list, first)
        blocked(STALE) { b.versions.confirm(ticket) }
        a.versions.preview(list, 2)
        blocked(STALE) { a.versions.confirm(ticket) }
        blocked(STALE) { a.versions.review(list, first) }
        a.versions.clearSelection()
        val saving = a.versions.review(list)
        a.close()
        blocked(OWNER_CHANGED) { a.versions.confirm(saving) }
        assertTrue(api.writes.isEmpty())
    }

    @Test fun inaccessibleDirectoriesAliasesAndStatDriftNeverMeanMissing() = runBlocking {
        for (cause in listOf("link", "folder", "partial", "error", "directory", "wrong path", "profile", "stamp", "size", "duplicate")) {
            val api = RecordingTiles()
            var counter = 0
            api.afterRead = { route, result ->
                val listing = result.optJSONArray("entries")
                if (listing != null) {
                    when (cause) {
                        "link" -> listing.getJSONObject(0).put("isSymlink", true)
                        "folder" -> listing.getJSONObject(1).put("path", "/Studio/Unrelated.versions")
                        "partial" -> result.put("truncated", true)
                        "error" -> result.put("error", "Not available")
                        "duplicate" -> listing.put(listing.getJSONObject(0))
                        else -> Unit
                    }
                }
                if (route.startsWith("/api/fs/stat")) when (cause) {
                    "directory" -> result.put("isDirectory", true)
                    "wrong path" -> result.put("path", "/Studio/Other.html")
                    "profile" -> result.put("profile", "default")
                    "stamp" -> result.put("stamp", "rev-${++counter}")
                    "size" -> result.put("size", PAGE_LIMIT)
                    else -> Unit
                }
            }
            blocked { api.session().versions.load() }
            assertTrue(cause, api.writes.isEmpty())
        }
    }

    @Test fun incompleteAcknowledgementsAndLostRepliesStopWithoutReplay() = runBlocking {
        for (cause in listOf("ok", "size", "path", "readback", "lost")) {
            val api = RecordingTiles()
            val versions = api.session().versions
            val list = versions.load()
            val ticket = versions.review(list, versions.preview(list, 1))
            api.afterWrite = { body, reply ->
                when (cause) {
                    "ok" -> reply.remove("ok")
                    "size" -> reply.put("byteSize", 1)
                    "path" -> reply.put("path", "/Studio/Different.html")
                    "readback" -> api.pages[body.getString("path")] = "<p>Changed</p>"
                    "lost" -> error("Unconfirmed response")
                    else -> Unit
                }
            }
            blocked(UNCERTAIN) { versions.confirm(ticket) }
            blocked(STALE) { versions.confirm(ticket) }
            assertEquals(cause, 1, api.writes.size)
            assertEquals(api.latest, api.pages[api.pin.path])
        }
    }

    @Test fun timeoutAfterAnAcceptedWriteIsAmbiguousAndNeverRetried() = runBlocking {
        val api = object : RecordingTiles() {
            override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
                val reply = super.request(path, method, body, profile)
                if (method == "POST") withTimeout(0L) { error("The request timed out") }
                return reply
            }
        }
        val versions = api.session().versions
        val ticket = versions.review(versions.load())
        blocked(UNCERTAIN) { versions.confirm(ticket) }
        blocked(STALE) { versions.confirm(ticket) }
        assertEquals(1, api.writes.size)
        assertEquals(api.latest, api.pages[api.pin.path])
    }

    @Test fun truncatedBinaryAndInvalidUtf8DownloadsFailClosed() = runBlocking {
        for (mode in listOf("short", "binary", "utf8")) {
            val api = RecordingTiles()
            api.downloaded = { _, bytes ->
                when (mode) {
                    "short" -> bytes.copyOf(bytes.size - 1)
                    "binary" -> bytes.also { it[0] = 0 }
                    else -> bytes.also { it[0] = 0xff.toByte() }
                }
            }
            blocked { api.session().versions.load() }
            assertTrue(api.writes.isEmpty())
        }
    }

    @Test fun noAlternateConnectionCanUseAnApprovedSession() = runBlocking {
        val original = RecordingTiles()
        val other = RecordingTiles()
        blocked(OWNER_CHANGED) { VersionFiles(original.session(), other).load() }
        assertEquals(0, original.reads + original.boards + other.reads + other.boards)
    }

    @Test fun anUnexpectedCopyBeforePublicationKeepsTheLiveFileIntact() = runBlocking {
        val api = RecordingTiles()
        val versions = api.session().versions
        val list = versions.load()
        val ticket = versions.review(list, versions.preview(list, 1))
        api.afterWrite = { body, _ ->
            if (body.getString("path") == api.index) api.pages["${api.folder}/v1.html"] = "<p>Different file</p>"
        }
        blocked(UNCERTAIN) { versions.confirm(ticket) }
        assertEquals(2, api.writes.size)
        assertEquals(api.latest, api.pages[api.pin.path])
        assertEquals(api.latest, api.pages["${api.folder}/v3.html"])
    }

    @Test fun ifTheLiveFileChangesAfterBackupNeverOverwriteIt() = runBlocking {
        val api = RecordingTiles()
        val versions = api.session().versions
        val list = versions.load()
        val review = versions.review(list, versions.preview(list, 1))
        api.afterWrite = { _, _ -> api.pages[api.pin.path] = "<p>Concurrent edit</p>" }
        blocked(UNCERTAIN) { versions.confirm(review) }
        assertEquals(1, api.writes.size)
        assertEquals("<p>Concurrent edit</p>", api.pages[api.pin.path])
        assertEquals(api.latest, api.pages["${api.folder}/v3.html"])
    }

    @Test fun aLostFinalReplyNeverTriggersASecondRestoreOrAnIndexRewind() = runBlocking {
        val api = RecordingTiles()
        val versions = api.session().versions
        val list = versions.load()
        val ticket = versions.review(list, versions.preview(list, 1))
        api.afterWrite = { body, _ -> if (body.getString("path") == api.pin.path) error("Reply lost") }
        blocked(UNCERTAIN) { versions.confirm(ticket) }
        blocked(STALE) { versions.confirm(ticket) }
        assertEquals(3, api.writes.size)
        assertEquals(api.first, api.pages[api.pin.path])
        assertEquals(1, versions.load().current)
        assertEquals(3, api.writes.size)
    }

    @Test fun publishingAnIndexIsInsufficientToConfirmASave() = runBlocking {
        val api = RecordingTiles()
        val versions = api.session().versions
        val ticket = versions.review(versions.load())
        api.afterWrite = { body, _ ->
            if (body.getString("path") == api.index) api.pages.remove("${api.folder}/v3.html")
        }
        blocked(UNCERTAIN) { versions.confirm(ticket) }
        blocked(STALE) { versions.confirm(ticket) }
        assertEquals(listOf("${api.folder}/v3.html", api.index), api.writes.map { it.getString("path") })
        assertEquals(api.latest, api.pages[api.pin.path])
    }

    @Test fun losingTheRecoveryCopyAfterTheIndexWriteCannotEraseTheLivePage() = runBlocking {
        val api = RecordingTiles()
        val versions = api.session().versions
        val list = versions.load()
        val review = versions.review(list, versions.preview(list, 1))
        api.afterWrite = { body, _ ->
            if (body.getString("path") == api.index) api.pages.remove("${api.folder}/v3.html")
        }
        blocked(UNCERTAIN) { versions.confirm(review) }
        assertEquals(2, api.writes.size)
        assertEquals(api.latest, api.pages[api.pin.path])
    }

    @Test fun cancellationConsumesTheReviewWithoutRetrying() = runBlocking {
        val api = RecordingTiles()
        val versions = api.session().versions
        val ticket = versions.review(versions.load())
        api.afterWrite = { _, _ -> throw CancellationException("Surface closed") }
        try {
            versions.confirm(ticket)
            fail("Cancellation must propagate")
        } catch (_: CancellationException) { }
        blocked(STALE) { versions.confirm(ticket) }
        assertEquals(1, api.writes.size)
    }

    @Test fun neverTrustASavedPathFromAnIndex() = runBlocking {
        val api = RecordingTiles()
        val index = JSONObject(api.pages.getValue(api.index))
        index.getJSONArray("versions").getJSONObject(0).put("file", "../other.html")
        api.pages[api.index] = index.toString()
        blocked(INVALID) { api.session().versions.load() }
        assertTrue(api.writes.isEmpty())
    }
}
