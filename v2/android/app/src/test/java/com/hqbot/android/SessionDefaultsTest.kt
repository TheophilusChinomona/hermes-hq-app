package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SessionDefaultsTest {
    private val fresh = ThreadRef("ivy", "", "New chat")
    private val preferences = obj(FOLDER_DEFAULTS to obj("default" to "/studio", "ivy" to "/studio/notes"))
    private val policy = ArchivePolicy(true, 30)

    @Test fun explicitLocationsAndExistingThreadsAlwaysWin() {
        assertEquals("/studio/notes", fresh.defaultFolder(preferences))
        assertEquals("/studio", fresh.copy(profile = "default").defaultFolder(preferences))
        assertNull(fresh.copy(profile = "wren").defaultFolder(preferences))
        assertNull(fresh.copy(projectId = "project1").defaultFolder(preferences))
        assertNull(fresh.copy(project = "Gallery").defaultFolder(preferences))
        assertNull(fresh.copy(sid = "123").defaultFolder(preferences))
        assertNull(fresh.copy(cwd = "/other").defaultFolder(preferences))
        val explicit = newChatParams(fresh.copy(cwd = "/other"), Draft(), null, true)
        assertEquals("/other", explicit.getString("cwd"))
        assertTrue(explicit.getBoolean("cwd_explicit"))
        preferences.child(FOLDER_DEFAULTS).remove("ivy")
        assertNull(fresh.defaultFolder(preferences))
        val fallback = newChatParams(fresh, Draft(), null, false)
        assertFalse(fallback.has("cwd"))
        assertFalse(fallback.has("cwd_explicit"))
    }

    @Test fun profileRenameMovesOnlyItsFolderAndRemovalRetiresIt() {
        val now = preferences.rebindProfile("ivy", "ivy-2")
        assertNull(fresh.defaultFolder(now))
        assertEquals("/studio/notes", fresh.copy(profile = "ivy-2").defaultFolder(now))
        assertEquals("/studio", fresh.copy(profile = "default").defaultFolder(now))
        assertNull(fresh.copy(profile = "ivy-2").defaultFolder(now.rebindProfile("ivy-2", null)))
    }

    @Test fun onlyInactiveUnpinnedChatsCanBeArchivedByTheSample() {
        val now = 100 * DAY_MILLIS
        val old = fresh.copy(sid = "one", updated = now - 30 * DAY_MILLIS)
        assertTrue(policy.eligible(old, now))
        assertFalse(policy.eligible(old.copy(updated = old.updated + 1), now))
        assertFalse(policy.eligible(old.copy(pinned = true), now))
        assertFalse(policy.eligible(old.copy(hidden = true), now))
        assertFalse(policy.eligible(old.copy(protected = true), now))
        assertFalse(policy.eligible(old.copy(updated = 0), now))
        assertFalse(policy.copy(enabled = false).eligible(old, now))
    }

    @Test fun folderCheckIsAnEncodedReadBoundToTheCorrectBot() = runTest {
        val demo = DemoGateway("ivy", SampleWorkspace(), this) {}
        var answer = obj("entries" to org.json.JSONArray())
        val api = object : HqApi by demo {
            override val demo = false
            override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
                assertEquals("GET", method)
                assertEquals("ivy", profile)
                assertEquals("/api/fs/list?path=%2FStudio%2Fa%20%26%20b", path)
                assertNull(body)
                return answer
            }
        }
        assertTrue(api.projectFolderExists("/Studio/a & b"))
        answer.put("error", "Missing")
        assertFalse(api.projectFolderExists("/Studio/a & b"))
        answer = JSONObject()
        assertFalse(api.projectFolderExists("/Studio/a & b"))
        assertThrows(GatewayError::class.java) { folderPath("https://example.invalid") }
    }

    @Test fun savingIsSparseReviewedAndVerified() = runTest {
        val demo = DemoGateway("ivy", SampleWorkspace(), this) {}
        var record = policy
        var writes = 0
        var reads = 0
        val api = object : HqApi by demo {
            override val demo = false
            override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
                assertEquals("/api/config", path)
                assertEquals("ivy", profile)
                if (method == "GET") {
                    reads++
                    return obj("sessions" to record.json(), "terminal" to obj("cwd" to "/do-not-change"))
                }
                assertEquals("PUT", method)
                val patch = body!!.getJSONObject("config")
                assertEquals(setOf("sessions"), patch.keys().asSequence().toSet())
                assertEquals(setOf("auto_archive", "auto_archive_days"), patch.child("sessions").keys().asSequence().toSet())
                record = ArchivePolicy.parse(patch)
                writes++
                return obj("ok" to true)
            }
        }
        val next = ArchivePolicy(false, 30)
        api.changeArchivePolicy(policy, next) { true }
        assertEquals(2, reads)
        assertEquals(1, writes)
        assertEquals(next, record)
        assertTrue(runCatching { api.changeArchivePolicy(policy, next) { true } }.isFailure)
        assertTrue(runCatching { api.changeArchivePolicy(next, policy) { false } }.isFailure)
        assertEquals(1, writes)
    }

    @Test fun malformedPoliciesNeverAuthorizeAWrite() {
        assertEquals(ArchivePolicy(false, 30), ArchivePolicy.parse(JSONObject()))
        for (raw in listOf(0, 1.5, -1, "thirty")) assertThrows(GatewayError::class.java) {
            ArchivePolicy.parse(obj("sessions" to obj("auto_archive_days" to raw)))
        }
    }

    @Test fun sessionPreferencesAreConfigurationOnly() {
        val page = Directory[SESSION_SETTINGS]!!
        assertEquals(listOf("more", "settings", SESSION_SETTINGS), Directory.path(page))
        assertFalse(page.pinnable)
        assertFalse(page.supports(Engine.OPENCLAW))
        val pages = Directory.shown(Engine.HERMES, JSONObject())
        for (term in listOf("default project folder", "auto-archive stale chats")) {
            assertEquals(SESSION_SETTINGS, searchControls(term, pages, Engine.HERMES).single().page)
        }
    }
}
