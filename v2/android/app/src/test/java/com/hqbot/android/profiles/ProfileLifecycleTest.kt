package com.hqbot.android.profiles

import com.hqbot.android.HqApi
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class ProfileLifecycleTest {
    private data class Write(val method: String, val body: JSONObject?, val path: String? = null, val owner: String? = null)

    private class FakeApi(override var demo: Boolean = false) : HqApi {
        override var readOnly = false
        override var accountId = "fictional"
        override var profile = "default"
        override val profiles get() = bots.keys.toList()
        var installation = "test-installation"
        val bots = linkedMapOf(
            "default" to row("default", "Otto", "planner"),
            "ivy" to row("ivy", "Ivy", "writer"),
            "wren" to row("wren", "Wren", "reviewer"),
        )
        var unfinished = JSONArray()
        var reads = 0
        var beforeRoster: () -> Unit = {}
        val writes = mutableListOf<Write>()
        var onWrite: (Write) -> JSONObject = { throw AssertionError("Unexpected mutation") }

        fun row(id: String, title: String, model: String) = JSONObject().apply {
            put("name", id)
            put("path", "/demo/$id")
            put("display_name", title)
            put("is_default", id == "default")
            put("provider", "studio")
            put("model", model)
            put("description", "Fictional role for $title")
            put("canonical_session", JSONObject().put("id", "chat-$id").put("preview", "private preview"))
            put("ui_meta", JSONObject().put(BOT_META, JSONObject().put("title", title).put("pinned", true))
                .put("dispatch-head", JSONObject().put("theme", "untouched")))
            put("ui_meta_revisions", JSONObject().put(BOT_META, 7).put("dispatch-head", 11))
        }

        private fun listing(): JSONObject {
            val rows = JSONArray()
            for (row in bots.values) rows.put(JSONObject(row.toString()))
            return JSONObject().put("profiles", rows).put("install_id", installation).put("unfinished_deletes", unfinished)
        }

        private fun record(write: Write): JSONObject {
            writes.add(write)
            return onWrite(write)
        }

        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
            if (demo) throw AssertionError("Demo called HTTP")
            if (method == "GET") {
                assertEquals("/api/profiles", path)
                assertEquals(this.profile, profile)
                assertNull(body)
                reads++
                return listing()
            }
            return record(Write(method, body, path, profile))
        }

        override suspend fun rpc(method: String, params: JSONObject): JSONObject {
            if (demo) throw AssertionError("Demo called RPC")
            assertFalse(params.has("profile"))
            if (method == "profiles.list") {
                assertEquals(1, params.length())
                assertTrue(params.getBoolean("include_sessions"))
                beforeRoster()
                reads++
                return listing()
            }
            return record(Write(method, params))
        }

        override suspend fun download(path: String, profile: String): ByteArray = throw AssertionError("Unexpected download")
        override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
            throw AssertionError("Unexpected upload")
    }

    private suspend fun rejected(block: suspend () -> Any?) {
        try {
            block()
            fail("Expected the profile manager to refuse this operation")
        } catch (expected: ProfileIssue) {
            assertTrue(expected.explanation.isNotBlank())
        }
    }

    @Test fun profileChangesStopWhenConnectionBecomesReadOnlyDuringReview() = runBlocking<Unit> {
        val api = FakeApi()
        val session = ProfileSession(api, { emptySet() })
        val directory = session.read()
        val request = session.review(directory, ProfileChange.Create("alder", ProfileTemplate.Planner, directory.find("ivy")!!))
        api.readOnly = true
        val visible = session.read()
        assertEquals(directory.rows, visible.rows)
        assertEquals("This connection is read-only.", visible.readOnlyReason)
        rejected { session.submit(request, "") }
        assertTrue(api.writes.isEmpty())
    }

    @Test fun creationUsesAFreshProfileWithOnlyTheReviewedTemplateAndModel() = runBlocking<Unit> {
        val api = FakeApi()
        val session = ProfileSession(api, { emptySet() })
        val initial = session.read()
        val source = initial.find("ivy")!!
        val change = ProfileChange.Create("alder", ProfileTemplate.Planner, source)
        api.onWrite = { call ->
            assertEquals("profiles.create", call.method)
            val body = requireNotNull(call.body)
            assertEquals("alder", body.getString("name"))
            assertEquals("writer", body.getString("model"))
            assertEquals("studio", body.getString("provider"))
            assertEquals(ProfileTemplate.Planner.instructions, body.getString("soul"))
            assertEquals(ProfileTemplate.Planner.about, body.getString("description"))
            for (field in listOf("share_auth", "mirror_credentials", "clone_config", "clone_channels", "clone_all", "sync_imports")) {
                assertEquals(false, body.get(field))
            }
            assertTrue(body.getBoolean("no_alias"))
            assertTrue(body.getBoolean("no_skills"))
            for (field in listOf("clone_from", "ui_meta", "path", "enabled_toolsets", "canonical_session", "profile")) {
                assertFalse(field, body.has(field))
            }
            assertFalse(body.toString().contains("Ivy"))
            assertFalse(body.toString().contains("private preview"))
            api.bots["alder"] = api.row("alder", "Alder", "writer").put("description", change.about)
            JSONObject("""{"name":"alder","path":"/demo/alder","ok":true,"soul_written":true,"model_set":true,
                "mirrored":{"env":false,"auth":false}}""")
        }
        val result = session.submit(session.review(initial, change), "") as ProfileResult.Saved
        assertEquals("Alder", result.directory.find("alder")?.title)
        assertNull(result.demoChange)
        assertEquals(1, api.writes.size)
        assertEquals(6, api.reads)
    }

    @Test fun duplicateNeedsExactSourceConfirmationAndAVerifiedReceipt() = runBlocking<Unit> {
        for (scenario in listOf("matched", "wrong source", "unreported", "shared channel", "different access", "changed path", "malformed")) {
            val api = FakeApi()
            val session = ProfileSession(api, { emptySet() })
            val directory = session.read()
            val change = ProfileChange.Create("fern", ProfileTemplate.Blank, directory.find("ivy")!!, duplicate = true)
            val approval = session.review(directory, change)
            rejected { session.submit(approval, "") }
            rejected { session.submit(approval, "Otto @default") }
            assertTrue(api.writes.isEmpty())
            api.onWrite = { call ->
                assertEquals("profiles.create", call.method)
                val body = requireNotNull(call.body)
                assertTrue(body.getBoolean("clone_config"))
                assertEquals("ivy", body.getString("clone_from"))
                assertEquals("fern", body.getString("name"))
                assertTrue(body.getBoolean("no_alias"))
                for (key in listOf("no_skills", "clone_all", "clone_channels", "sync_imports", "share_auth", "mirror_credentials"))
                    assertFalse(key, body.getBoolean(key))
                for (key in listOf("model", "provider", "soul", "env", "auth")) assertFalse(body.has(key))
                api.bots["fern"] = api.row("fern", "Fern", "writer").put("description", "")
                val report = JSONObject().put("auth", "shared").put("env", false).put("voice", false)
                val receipt = JSONObject().put("path", if (scenario == "changed path") "/demo/different" else "/demo/fern")
                    .put("source_label", if (scenario == "wrong source") "wren" else "ivy")
                    .put("shared_channels", if (scenario == "shared channel") JSONArray().put("studio") else JSONArray())
                    .put("mirrored", JSONObject(report.toString()).apply {
                        if (scenario == "different access") put("env", true)
                        if (scenario == "malformed") put("voice", "false")
                    })
                JSONObject().put("name", "fern").put("ok", true).put("path", "/demo/fern")
                    .put("model_set", false).put("mirrored", report)
                    .apply { if (scenario != "unreported") put("receipt", receipt) }
            }
            val result = session.submit(approval, "Ivy @ivy")
            if (scenario == "matched") assertTrue(result is ProfileResult.Saved)
            else assertTrue(scenario, result is ProfileResult.Unconfirmed)
            rejected { session.submit(approval, "Ivy @ivy") }
            assertEquals(1, api.writes.size)
        }
    }

    @Test fun duplicateCopiesReviewedPublicStyleToAnUntouchedProfileOnly() = runBlocking<Unit> {
        for (scenario in listOf("complete", "busy", "taken", "unknown", "declined", "timeout", "stale", "paused")) {
            val api = FakeApi()
            val source = api.bots.getValue("ivy")
            val meta = source.getJSONObject("ui_meta")
            meta.getJSONObject(BOT_META).put("sectionName", "Prints").put("sectionId", "print-room")
                .put("chat", "private-room").put("image", "private-image").put("pet", "private-pet")
            meta.put("dispatch-head", JSONObject().put("form", "cat").put("color", "teal")
                .put("seed", 512).put("accentDot", true).put("unknown", "private-extension"))
            val session = ProfileSession(api, { emptySet() })
            val directory = session.read()
            val change = ProfileChange.Create("fern", ProfileTemplate.Blank, directory.find("ivy")!!, duplicate = true)
            val approval = session.review(directory, change)
            api.onWrite = { call ->
                val body = requireNotNull(call.body)
                if (call.method == "profiles.create") {
                    val target = api.row("fern", "Fern", "writer").put("description", "")
                        .put("ui_meta", JSONObject()).put("ui_meta_revisions", JSONObject())
                    if (scenario == "busy") target.put("is_active", true)
                    if (scenario == "taken") target.getJSONObject("ui_meta_revisions").put(BOT_META, 1)
                    if (scenario == "unknown") target.getJSONObject("ui_meta").put("dispatch-head", JSONObject().put("v", 7))
                    api.bots["fern"] = target
                    val report = JSONObject().put("auth", false).put("voice", false).put("env", false)
                    JSONObject().put("name", "fern").put("ok", true).put("path", "/demo/fern").put("mirrored", report)
                        .put("receipt", JSONObject().put("source_label", "ivy").put("path", "/demo/fern")
                            .put("shared_channels", JSONArray()).put("mirrored", report))
                } else {
                    assertEquals("profiles.configure", call.method)
                    assertEquals("fern", body.getString("name"))
                    assertFalse(body.toString().contains("private-"))
                    val identity = body.getJSONObject("ui_meta").getJSONObject(BOT_META)
                    assertEquals("Ivy (copy)", identity.getString("title"))
                    assertEquals("print-room", identity.getString("sectionId"))
                    assertFalse(identity.has("pinned"))
                    val head = body.getJSONObject("ui_meta").getJSONObject("dispatch-head")
                    assertEquals("cat", head.getString("form"))
                    assertEquals("teal", head.getString("color"))
                    for (key in listOf(BOT_META, "dispatch-head"))
                        assertEquals(0, body.getJSONObject("ui_meta_expected_revisions").getInt(key))
                    if (scenario == "timeout") throw IOException("Lost the reply")
                    if (scenario == "complete") api.bots.getValue("fern").put("ui_meta", body.get("ui_meta"))
                        .put("ui_meta_revisions", JSONObject().put(BOT_META, 1).put("dispatch-head", 1))
                    JSONObject().put("name", "fern").put("applied", JSONObject().put("ui_meta", scenario != "declined"))
                }
            }
            val result = session.submit(approval, "Ivy @ivy") { scenario != "paused" || api.writes.isEmpty() }
            assertTrue(scenario, result is ProfileResult.Saved)
            assertEquals(scenario, scenario != "complete", (result as ProfileResult.Saved).stylePending)
            val expected = if (scenario in setOf("complete", "stale", "timeout", "declined")) 2 else 1
            assertEquals(scenario, expected, api.writes.size)
            rejected { session.submit(approval, "Ivy @ivy") }
            assertEquals(1, api.writes.count { it.method == "profiles.create" })
        }
    }

    @Test fun duplicateRefusesReplacementDuringReviewAndMissingSource() = runBlocking<Unit> {
        val api = FakeApi()
        val session = ProfileSession(api, { emptySet() })
        val before = session.read()
        val change = ProfileChange.Create("fern", ProfileTemplate.Blank, before.find("ivy")!!, duplicate = true)
        assertEquals(STALE_BOT, change.copy(source = null).problem(before, session.policy()))
        val approval = session.review(before, change)
        api.bots.getValue("ivy").put("path", "/demo/replaced")
        rejected { session.submit(approval, "Ivy @ivy") }
        assertTrue(api.writes.isEmpty())
    }

    @Test fun createReceiptsWithoutOkNeedIdentityAndAnUnsharedProfile() = runBlocking<Unit> {
        for (shared in listOf(false, true)) {
            val api = FakeApi()
            val session = ProfileSession(api, { emptySet() })
            val directory = session.read()
            val change = ProfileChange.Create("fern", ProfileTemplate.Blank, directory.find("ivy")!!)
            api.onWrite = { call ->
                assertFalse(requireNotNull(call.body).has("soul"))
                api.bots["fern"] = api.row("fern", "Fern", "writer").put("description", "")
                JSONObject().put("name", "fern").put("path", "/demo/fern")
                    .put("mirrored", JSONObject().put("auth", if (shared) "shared" else false))
            }
            val result = session.submit(session.review(directory, change), "")
            if (shared) assertTrue(result is ProfileResult.Unconfirmed)
            else assertTrue(result is ProfileResult.Saved)
            assertEquals(1, api.writes.size)
        }
    }

    @Test fun displayEditsUseOneRevisionGuardAndPreserveOnlyTheRightNamespace() = runBlocking<Unit> {
        val api = FakeApi()
        val session = ProfileSession(api, { emptySet() })
        val directory = session.read()
        val change = ProfileChange.Edit(directory.find("ivy")!!, "  Ivy Green  ", "  New role  ")
        api.onWrite = { call ->
            assertEquals("profiles.configure", call.method)
            val body = requireNotNull(call.body)
            assertEquals("ivy", body.getString("name"))
            assertEquals("New role", body.getString("description"))
            assertEquals(7, body.getJSONObject("ui_meta_expected_revisions").getInt(BOT_META))
            val namespaces = body.getJSONObject("ui_meta")
            assertEquals(1, namespaces.length())
            val meta = namespaces.getJSONObject(BOT_META)
            assertTrue(meta.getBoolean("pinned"))
            assertEquals("Ivy Green", meta.getString("title"))
            assertEquals("New role", meta.getString("description"))
            assertFalse(body.toString().contains("untouched"))
            api.bots.getValue("ivy").apply {
                put("description", "New role")
                getJSONObject("ui_meta").put(BOT_META, meta)
                getJSONObject("ui_meta_revisions").put(BOT_META, 8)
            }
            JSONObject("""{"ok":true,"applied":{"ui_meta":true,"description":true,"ui_meta_revisions":{"hermes-bots":8}}}""")
        }
        val saved = session.submit(session.review(directory, change), "") as ProfileResult.Saved
        assertEquals("Ivy Green", saved.directory.find("ivy")?.title)
        assertEquals(1, api.writes.size)
    }

    @Test fun conflictsAndPartialEditsNeverRollbackOrRetry() = runBlocking<Unit> {
        val api = FakeApi()
        val session = ProfileSession(api, { emptySet() })
        val directory = session.read()
        val change = ProfileChange.Edit(directory.find("ivy")!!, "Ivy Green", "New role")
        api.onWrite = { JSONObject("""{"ok":false,"applied":{"ui_meta_conflicts":{"hermes-bots":{"actual":8}}}}""") }
        rejected { session.submit(session.review(directory, change), "") }
        assertEquals(1, api.writes.size)
        api.onWrite = { JSONObject("""{"ok":true,"applied":{"ui_meta":true,"description":false}}""") }
        val partial = session.submit(session.review(directory, change), "")
        assertTrue(partial is ProfileResult.Unconfirmed)
        assertEquals(2, api.writes.size)
    }

    @Test fun explicitRefreshPreservesTypedFieldsAndRequiresTheOriginalBot() = runBlocking<Unit> {
        val api = FakeApi()
        val session = ProfileSession(api, { emptySet() })
        val opened = session.read()
        val draft = ProfileChange.Edit(opened.find("ivy")!!, description = "My local text")
        val ivy = api.bots.getValue("ivy")
        ivy.getJSONObject("ui_meta").getJSONObject(BOT_META).put("title", "New saved name")
        ivy.getJSONObject("ui_meta_revisions").put(BOT_META, 9)
        val latest = session.read()
        val refreshed = draft.refreshFrom(opened, latest, session.policy())
        assertEquals("My local text", refreshed.description)
        assertEquals("New saved name", refreshed.title)
        assertEquals(9L, refreshed.target.revision)
        assertFalse(refreshed.titleChanged)
        assertTrue(refreshed.descriptionChanged)
        ivy.getJSONObject("canonical_session").put("id", "replacement")
        rejected { draft.refreshFrom(opened, session.read(), session.policy()) }
        assertTrue(api.writes.isEmpty())
    }

    @Test fun copyingModelRechecksBothBotsAndRequiresFreshCostApproval() = runBlocking<Unit> {
        val api = FakeApi()
        val session = ProfileSession(api, { emptySet() })
        val directory = session.read()
        val change = ProfileChange.Transfer(directory.find("ivy")!!, directory.find("wren")!!)
        val review = session.review(directory, change)
        api.onWrite = { call ->
            val body = requireNotNull(call.body)
            assertEquals("profiles.configure", call.method)
            assertEquals(setOf("name", "model", "provider", "confirm_expensive_model"), body.keys().asSequence().toSet())
            assertEquals("wren", body.getString("name"))
            assertEquals("writer", body.getString("model"))
            assertEquals("studio", body.getString("provider"))
            if (body.getBoolean("confirm_expensive_model")) {
                api.bots.getValue("wren").put("model", "writer")
                JSONObject("""{"ok":true,"applied":{"model":true}}""")
            } else {
                JSONObject("""{"ok":false,"confirm_required":true,"confirm_message":"This model costs more."}""")
            }
        }
        val confirm = session.submit(review, "Wren @wren") as ProfileResult.CostReview
        assertEquals("This model costs more.", confirm.warning)
        assertEquals(1, api.writes.size)
        rejected { session.submit(review, "Wren @wren") }
        rejected { session.submit(confirm.review, "Ivy @ivy") }
        assertEquals(1, api.writes.size)
        val applied = session.submit(confirm.review, "Wren @wren") as ProfileResult.Saved
        assertEquals("writer", applied.directory.find("wren")?.model)
        assertEquals(2, api.writes.size)
        api.bots.getValue("ivy").put("model", "new-model")
        rejected { session.submit(session.review(directory, change), "Wren @wren") }
        assertEquals(2, api.writes.size)
    }

    @Test fun renameRequiresAnExactReceiptAndRechecksTheOriginalChatInTheNewDirectory() = runBlocking<Unit> {
        val api = FakeApi()
        val session = ProfileSession(api, { emptySet() })
        val directory = session.read()
        val change = ProfileChange.Rename(directory.find("ivy")!!, "alder")
        val review = session.review(directory, change)
        api.onWrite = { call ->
            assertEquals("PATCH", call.method)
            assertEquals("/api/profiles/ivy", call.path)
            assertEquals("ivy", call.owner)
            val body = requireNotNull(call.body)
            assertEquals(1, body.length())
            assertEquals("alder", body.getString("new_name"))
            api.bots["alder"] = api.row("alder", "Ivy", "writer")
            JSONObject("""{"ok":true,"name":"alder","path":"/demo/alder"}""")
        }
        val delayed = session.submit(review, "Ivy @ivy") as ProfileResult.Unconfirmed
        val receipt = requireNotNull(delayed.receipt)
        api.bots.remove("ivy")
        assertTrue(session.checkResult(receipt) is ProfileResult.Unconfirmed)
        api.bots.getValue("alder").getJSONObject("canonical_session").put("id", "chat-ivy")
        assertTrue(session.checkResult(receipt) is ProfileResult.Saved)
        rejected { session.submit(review, "Ivy @ivy") }
        assertEquals(1, api.writes.size)
    }

    @Test fun mismatchedReceiptsAndLostRepliesAreNeverReplayed() = runBlocking<Unit> {
        val api = FakeApi()
        val session = ProfileSession(api, { emptySet() })
        val directory = session.read()
        val change = ProfileChange.Rename(directory.find("ivy")!!, "alder")
        for (response in listOf("{}", """{"ok":true,"name":"wren"}""", """{"ok":false,"name":"alder"}""", null)) {
            val review = session.review(directory, change)
            api.onWrite = { if (response == null) throw IOException("untrusted detail") else JSONObject(response) }
            val unconfirmed = session.submit(review, "Ivy @ivy") as ProfileResult.Unconfirmed
            assertNull(unconfirmed.receipt)
            assertFalse(unconfirmed.message.contains("untrusted detail"))
            rejected { session.submit(review, "Ivy @ivy") }
        }
        assertEquals(4, api.writes.size)
    }

    @Test fun deletingIsBoundToTheExactHandleAndUnfinishedDeletionIsNotSuccess() = runBlocking<Unit> {
        val api = FakeApi()
        val session = ProfileSession(api, { emptySet() })
        val directory = session.read()
        val review = session.review(directory, ProfileChange.Delete(directory.find("ivy")!!))
        for (wrong in listOf("", "Ivy", "ivy", "ivy @ivy", "Ivy @wren", "Ivy @ivy ")) rejected { session.submit(review, wrong) }
        assertTrue(api.writes.isEmpty())
        api.onWrite = { call ->
            assertEquals(Write("DELETE", null, "/api/profiles/ivy", "ivy"), call)
            api.bots.remove("ivy")
            api.unfinished = JSONArray().put(JSONObject().put("name", "ivy"))
            JSONObject("""{"ok":true,"path":"/demo/ivy"}""")
        }
        val pending = session.submit(review, "Ivy @ivy") as ProfileResult.Unconfirmed
        api.unfinished = JSONArray()
        val done = session.checkResult(requireNotNull(pending.receipt)) as ProfileResult.Saved
        assertNull(done.directory.find("ivy"))
        assertEquals(1, api.writes.size)
    }

    @Test fun everyLateIdentityOrProtectionChangeStopsTheWrite() = runBlocking<Unit> {
        val updates: List<(FakeApi) -> Unit> = listOf(
            { it.bots.remove("ivy") },
            { it.bots.getValue("ivy").put("is_default", true) },
            { it.bots.getValue("ivy").put("is_active", true) },
            { it.bots.getValue("ivy").put("path", "/replacement") },
            { it.bots.getValue("ivy").getJSONObject("canonical_session").put("running", true) },
            { it.bots.getValue("ivy").getJSONObject("canonical_session").put("id", "different") },
            { it.bots.getValue("ivy").getJSONObject("ui_meta_revisions").put(BOT_META, 8) },
            { it.bots.getValue("ivy").getJSONObject("ui_meta").getJSONObject(BOT_META).put("title", "Other") },
            { it.installation = "elsewhere" },
            { it.accountId = "another" },
            { it.profile = "ivy" },
            { it.demo = true },
            { it.bots["alder"] = it.row("alder", "Other", "writer") },
        )
        for (update in updates) {
            val api = FakeApi()
            val session = ProfileSession(api, { emptySet() })
            val directory = session.read()
            val review = session.review(directory, ProfileChange.Rename(directory.find("ivy")!!, "alder"))
            update(api)
            rejected { session.submit(review, "Ivy @ivy") }
            assertTrue(api.writes.isEmpty())
        }
    }

    @Test fun cancellationBackgroundingAndNewLocalDraftsBlockTheCommit() = runBlocking<Unit> {
        val api = FakeApi()
        var protectedIds = emptySet<String>()
        val session = ProfileSession(api, { protectedIds })
        val directory = session.read()
        val change = ProfileChange.Delete(directory.find("ivy")!!)
        api.beforeRoster = { protectedIds = setOf("ivy") }
        rejected { session.submit(session.review(directory, change), "Ivy @ivy") }
        protectedIds = emptySet()
        api.beforeRoster = {}
        rejected { session.submit(session.review(directory, change), "Ivy @ivy") { false } }
        api.beforeRoster = { throw CancellationException("cancel") }
        try {
            session.submit(session.review(directory, change), "Ivy @ivy")
            fail("Cancellation must propagate")
        } catch (_: CancellationException) {
            assertTrue(api.writes.isEmpty())
        }
    }

    @Test fun reviewAndReceiptCannotCrossSessionsEvenWhenNamesAndInstallationMatch() = runBlocking<Unit> {
        val api = FakeApi()
        val original = ProfileSession(api, { emptySet() })
        val other = ProfileSession(api, { emptySet() })
        val directory = original.read()
        val review = original.review(directory, ProfileChange.Delete(directory.find("ivy")!!))
        rejected { other.submit(review, "Ivy @ivy") }
        assertTrue(api.writes.isEmpty())
        api.onWrite = { JSONObject("""{"ok":true,"path":"/demo/ivy"}""") }
        val pending = original.submit(review, "Ivy @ivy") as ProfileResult.Unconfirmed
        val reads = api.reads
        rejected { other.checkResult(requireNotNull(pending.receipt)) }
        assertEquals(reads, api.reads)
        assertEquals(1, api.writes.size)
    }

    @Test fun demoLifecycleIsInteractiveAndNeverUsesAnyTransport() = runBlocking<Unit> {
        val api = FakeApi(demo = true)
        val memory = ProfileDemoState()
        val session = ProfileSession(api, { emptySet() }, memory)
        val directory = session.read()
        assertEquals(listOf("Otto", "Ivy", "Wren", "Herald", "Juno"), directory.rows.map { it.title })
        val ivy = directory.find("ivy")!!
        val create = ProfileChange.Create("ivy-2", ProfileTemplate.Editor, ivy)
        val saved = session.submit(session.review(directory, create), "") as ProfileResult.Saved
        val event = requireNotNull(saved.demoChange)
        assertNull(event.previousHandle)
        assertEquals("ivy-2", event.handle)
        assertEquals(ProfileTemplate.Editor.instructions, event.starterInstructions)
        assertEquals(ivy.model, event.model)
        val made = saved.directory.find("ivy-2")!!
        val edit = ProfileChange.Edit(made, "Fern", "Garden editor")
        val edited = session.submit(session.review(saved.directory, edit), "") as ProfileResult.Saved
        assertEquals("Fern", edited.demoChange?.displayName)
        val transfer = ProfileChange.Transfer(edited.directory.find("wren")!!, edited.directory.find("ivy-2")!!)
        val copied = session.submit(session.review(edited.directory, transfer), "Fern @ivy-2") as ProfileResult.Saved
        assertEquals(transfer.source.model, copied.demoChange?.model)
        val rename = ProfileChange.Rename(copied.directory.find("ivy-2")!!, "fern")
        val renamed = session.submit(session.review(copied.directory, rename), "Fern @ivy-2") as ProfileResult.Saved
        assertEquals("ivy-2", renamed.demoChange?.previousHandle)
        assertEquals("fern", renamed.demoChange?.handle)
        val reopened = ProfileSession(api, { emptySet() }, memory)
        val fern = reopened.read().find("fern")!!
        val deleted = reopened.submit(reopened.review(renamed.directory, ProfileChange.Delete(fern)), "Fern @fern") as ProfileResult.Saved
        assertNotNull(deleted.demoChange)
        assertNull(deleted.demoChange?.handle)
        assertEquals("fern", deleted.demoChange?.previousHandle)
        assertEquals(5, memory.directory.rows.size)
        assertTrue(api.writes.isEmpty())
        assertEquals(0, api.reads)
    }
}
