package com.hqbot.android

import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.advanceUntilIdle
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

@OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
class PreferenceSyncTest {
    private fun envelope(data: Any, stamp: Long = 4000) = obj("v" to 1, "at" to stamp, "by" to "iPhone", "data" to data)
    private fun values(vararg strings: String) = JSONArray(strings.toList())
    private val settings = SharedDoc.SETTINGS

    @Test fun explicitlySelectedFieldsRoundTripWithIosBoxesAndNoDrafts() {
        val prefs = obj("theme" to "dark", "contrast" to true, "keepSteps" to false, "returnSends" to true,
            "pins" to values("never"), "draft" to "never", "cookie" to "never", "previews" to true,
            "library" to obj("preview.secret" to true), "reactions" to obj("local" to "never"))
        val here = settings.project(prefs)
        val raw = settings.reconcile(null, here, null, 2222).update!!
        assertTrue(raw.toString().contains("HQ Bot on Android"))
        assertFalse(raw.toString().contains("never"))
        val data = raw.child("data")
        assertEquals(3, data.length())
        assertEquals("dark", data.child("hqn.appearance").child("v").text("s"))
        assertEquals(true, data.child("hqn.theme.highContrast").child("v").opt("b"))
        assertEquals("hide", data.child("hq.chat.toolCallsAfterReply").child("v").text("s"))
        val restored = JSONObject()
        settings.adopt(restored, settings.reconcile(null, JSONObject(), raw, 3333).value)
        assertEquals("dark", restored.text("theme"))
        assertTrue(restored.getBoolean("contrast"))
        assertFalse(restored.getBoolean("keepSteps"))
        assertNull(settings.reconcile(here, here, raw, 5000).update)
        for (doc in SharedDoc.entries) assertFalse(doc.enabled(prefs))
    }

    @Test fun firstContactHonorsAnotherDeviceIncludingItsExplicitResets() {
        val data = obj("hqn.appearance" to obj("at" to 8, "v" to obj("s" to "light")),
            "hqn.theme.highContrast" to obj("at" to 9, "v" to JSONObject.NULL))
        val merged = settings.reconcile(null, settings.project(obj("theme" to "dark", "contrast" to true)), envelope(data), 100)
        assertNull(merged.update)
        assertEquals("light", merged.value.text("hqn.appearance"))
        assertFalse(merged.value.has("hqn.theme.highContrast"))
    }

    @Test fun rebasePreservesOtherToolsAndUsesRisingTimestamps() {
        val previous = obj("hqn.appearance" to "system")
        val native = obj("at" to 9000, "v" to obj("s" to "light"))
        val extra = obj("at" to 8, "v" to obj("d" to "untouched"))
        val result = settings.reconcile(previous, obj("hqn.appearance" to "dark"),
            envelope(obj("hqn.appearance" to native, "other" to extra)), 1)
        assertEquals(4001L, result.update!!.getLong("at"))
        val output = result.update.child("data")
        assertEquals(9001L, output.child("hqn.appearance").getLong("at"))
        assertTrue(sameJson(extra, output.child("other")))
        assertEquals("light", native.child("v").text("s"))
        assertTrue(settings.reconcile(previous, previous, null, 1).value.length() == 0)
    }

    @Test fun listReorderingRetainsNewRemoteRowsAndRemovalsFromEitherSide() {
        fun bots(vararg ids: String) = obj("pinOrder" to values(*ids))
        val combined = mergeShared(bots("a", "b", "c", "d"), bots("c", "a", "b", "e"), bots("a", "c", "d", "f"))
        assertEquals(listOf("c", "a", "e", "f"), combined.namesOf("pinOrder"))
        val local = SharedDoc.BOTS.project(obj("botPins" to values("q", "y")))
        val result = SharedDoc.BOTS.reconcile(null, local, envelope(bots("bot:y", "bot:z")), 40)
        assertEquals(listOf("y", "z", "q"), result.value.namesOf("pinOrder"))
    }

    @Test fun threadLinksKeepLocalAnchorsOffTheWireAndPreserveProjectFields() {
        val row = SideThread("child", "ivy", ThreadAnchor("parent", "only-local", 42), 1_740_000_000_000)
        val local = obj("botThreads" to JSONArray().put(row.json(true)))
        val external = obj("projectLooks" to obj("project-a" to obj("color" to 22)))
        val result = SharedDoc.SESSIONS.reconcile(null, SharedDoc.SESSIONS.project(local), envelope(external), 500)
        assertFalse(result.update!!.toString().contains("only-local"))
        assertTrue(sameJson(external.child("projectLooks"), result.update.child("data").child("projectLooks")))
        SharedDoc.SESSIONS.adopt(local, result.value)
        assertEquals(row, SideThread.parse(local.rows("botThreads").single()))
    }

    @Test fun hiddenFilesAndNamedPromptLibraryStaySeparate() {
        val all = obj("library" to obj("hidden" to values("fingerprint", "ivy\u001f/Studio/Note.md"), "preview" to "never"),
            "snippets" to JSONArray().put(obj("id" to "sample", "text" to "Write a review", "title" to "Review")),
            "saved" to obj("private" to "never"))
        val hidden = SharedDoc.HIDDEN.reconcile(null, SharedDoc.HIDDEN.project(all), null, 10)
        assertEquals("ivy\u001f/Studio/Note.md", hidden.update!!.getJSONArray("data").getString(0))
        assertEquals(1, hidden.update.getJSONArray("data").length())
        val doc = SharedDoc.LIBRARY
        val sent = doc.reconcile(null, doc.project(all), null, 11).update!!
        val read = doc.reconcile(null, doc.project(JSONObject()), sent, 12)
        assertNull(read.update)
        assertEquals("Write a review", read.value.rows("hq.prompts.library").single().text("text"))
        assertFalse(read.value.toString().contains("never"))
    }

    @Test fun incompatibleOrExcessiveDocumentsAreNeverOverwritten() {
        val mine = settings.project(obj("theme" to "dark"))
        for (raw in listOf(obj("v" to 2, "at" to 100, "data" to obj()), envelope(JSONArray()), obj("v" to 1), "bad")) {
            assertThrows(GatewayError::class.java) { settings.reconcile(null, mine, raw, 1) }
        }
        assertThrows(GatewayError::class.java) { metaRevision(obj("name" to "default"), settings.key) }
        assertThrows(GatewayError::class.java) { metaRevision(obj("ui_meta_revisions" to obj(settings.key to 2.5)), settings.key) }
        val large = obj("snippets" to JSONArray().put(obj("id" to "studio", "text" to "x".repeat(50000))))
        assertThrows(GatewayError::class.java) {
            SharedDoc.LIBRARY.reconcile(null, SharedDoc.LIBRARY.project(large), null, 1)
        }
    }

    @Test fun concurrentWriteRequiresNewRosterAndNeverSendsStaleRevision() = runTest {
        val workspace = SampleWorkspace()
        val raw = DemoGateway("default", workspace, this) {}
        var reads = 0
        var writes = 0
        val api = object : HqApi by raw {
            override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                if (method == "profiles.list") reads++ else {
                    assertEquals("profiles.configure", method)
                    assertEquals(writes, params.child("ui_meta_expected_revisions").getInt(settings.key))
                    if (++writes == 1) {
                        val other = params.copyObject()
                        other.child("ui_meta").put(settings.key, envelope(obj("other" to "from desktop")))
                        workspace.metadata.write(other)
                    }
                }
                return raw.rpc(method, params)
            }
        }
        val mine = settings.project(obj("theme" to "light"))
        api.syncPreferences(settings, null, mine) { true }
        assertEquals(2, reads)
        assertEquals(2, writes)
        val doc = workspace.metadata.read(workspace.bots).rows("profiles").first().child("ui_meta").child(settings.key)
        assertEquals("from desktop", doc.child("data").text("other"))
        assertEquals("light", doc.child("data").child("hqn.appearance").child("v").text("s"))
        assertTrue(runCatching { api.syncPreferences(settings, null, mine) { false } }.isFailure)
        assertEquals(2, reads)
    }

    @Test fun offlineStateWaitsForConnectionAndLateEditsSurviveResponse() = runTest {
        val raw = DemoGateway("default", SampleWorkspace(), this) {}
        var prefs = obj("theme" to "light", "synced" to values("settings"))
        var online = false
        var sent = 0
        val api = object : HqApi by raw {
            override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                if (method == "profiles.configure" && ++sent == 1) prefs = prefs.copyObject().put("theme", "dark")
                return raw.rpc(method, params)
            }
        }
        val controller = PreferenceSync(this, { api.takeIf { online } }, { online }, { prefs }) { prefs = it }
        controller.schedule()
        advanceUntilIdle()
        assertEquals(0, sent)
        online = true
        controller.schedule()
        advanceUntilIdle()
        assertEquals("Up to date", controller.status)
        assertEquals(2, sent)
        assertEquals("dark", prefs.text("theme"))
        assertEquals("dark", prefs.child("syncBase").child("settings").text("hqn.appearance"))
    }
}
