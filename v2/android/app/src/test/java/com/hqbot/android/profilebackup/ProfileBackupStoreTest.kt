package com.hqbot.android.profilebackup

import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ProfileBackupStoreTest {
    @Test fun exportIsReviewedSparseOwnerBoundAndSingleUseEvenOnReadOnly() = runTest {
        val gateway = FictionalGateway("default").apply { readOnly = true }
        val store = storeFor(gateway)
        val review = store.prepare(Operation.Export)
        assertEquals(listOf("GET /api/config"), gateway.calls)
        assertTrue(review.rows.all { it.before == null })
        assertFalse(review.rows.toString().contains("omitted-demo"))
        var saved: ByteArray? = null
        store.export(review, setOf(Setting.Theme, Setting.Tools)) { bytes, guard ->
            guard()
            saved = bytes
        }
        val payload = checkNotNull(saved)
        val decoded = decodeSettings(payload)
        assertEquals(setOf(Setting.Theme, Setting.Tools), decoded.values.keys)
        val json = JSONObject(payload.decodeToString())
        assertEquals(2, json.length())
        assertEquals(1, json.getJSONObject("display").length())
        assertEquals("light", json.getJSONObject("display").getString("theme"))
        assertFalse(payload.decodeToString().contains("default"))
        assertEquals(listOf("GET /api/config", "GET /api/config"), gateway.calls)
        expectFailure(Problem.Stale) { store.export(review, review.fields) { _, _ -> error("replay") } }
        expectFailure(Problem.ReadOnly) { store.prepare(Operation.Import, changeTwo) }
        expectFailure(Problem.ReadOnly) { store.prepare(Operation.Reset) }
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun onlyChangedAndSelectedLeavesReachOneDeepMerge() = runTest {
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        val source = """
            {
              "display":{"theme":"dark","personality":"concise","custom":"omitted-demo"},
              "agent":{"max_turns":45,"image_input_mode":"text","service_tier":"fast"},
              "memory":{"memory_enabled":false},"toolsets":[],
              "approvals":{"mode":"manual"},"model":{"api_key":"omitted-demo"},
              "new_group":{"new_setting":1},"chats":[],"bots":[],"sessions":[]
            }
        """.trimIndent().encodeToByteArray()
        val review = store.prepare(Operation.Import, source)
        assertEquals(2, review.unchanged)
        assertTrue(review.skipped >= 5)
        assertEquals(setOf(Setting.Theme, Setting.Steps, Setting.Images, Setting.Memories, Setting.Tools), review.fields)
        assertTrue(gateway.writes.isEmpty())
        source.fill(0)
        val result = store.apply(review, setOf(Setting.Theme, Setting.Steps), Consent())
        assertTrue(result.complete)
        assertEquals(setOf(Setting.Theme, Setting.Steps), result.confirmed.toSet())
        assertEquals(listOf("GET /api/config", "GET /api/config", "PUT /api/config", "GET /api/config"), gateway.calls)
        val patch = gateway.writes.single()
        assertEquals(2, patch.length())
        assertEquals(1, patch.getJSONObject("display").length())
        assertEquals("dark", patch.getJSONObject("display").getString("theme"))
        assertEquals(1, patch.getJSONObject("agent").length())
        assertEquals(45, patch.getJSONObject("agent").getInt("max_turns"))
        assertFalse(patch.toString().contains("omitted-demo"))
        assertEquals("auto", gateway.current.getJSONObject("agent").getString("image_input_mode"))
        assertEquals("normal", gateway.current.getJSONObject("agent").getString("service_tier"))
        assertTrue(gateway.current.getJSONObject("memory").getBoolean("memory_enabled"))
        assertEquals(3, gateway.current.getJSONArray("toolsets").length())
        assertEquals("omitted-demo", gateway.current.getJSONObject("model").getString("api_key"))
        expectFailure(Problem.Stale) { store.apply(review, review.fields, allApprovals) }
        assertEquals(1, gateway.writes.size)
    }

    @Test fun resetUsesReviewedDefaultsAndProtectsKeysBotsChatsAndUnrelatedSiblings() = runTest {
        val gateway = FictionalGateway("wren")
        val store = storeFor(gateway)
        val before = listOf("model", "providers", "bots", "sessions", "chats", "mcp_servers", "ui_meta", "agent")
            .associateWith { gateway.current.get(it).toString() }
        val review = store.prepare(Operation.Reset)
        assertEquals(setOf(Setting.Theme, Setting.Personality, Setting.Tools), review.fields)
        assertTrue(review.skipped > 0)
        assertEquals(listOf("terminal", "memory"), review.rows.single { it.setting == Setting.Tools }.removed)
        assertTrue(gateway.writes.isEmpty())
        val report = store.apply(review, review.fields, allApprovals)
        assertTrue(report.complete)
        assertEquals(
            listOf("GET $DEFAULTS", "GET $CONFIG", "GET $DEFAULTS", "GET $CONFIG", "PUT $CONFIG", "GET $CONFIG"),
            gateway.calls,
        )
        val patch = gateway.writes.single()
        assertEquals(2, patch.length())
        assertEquals("system", patch.getJSONObject("display").getString("theme"))
        assertEquals("", patch.getJSONObject("display").getString("personality"))
        assertFalse(patch.getJSONObject("display").has("show_reasoning"))
        assertEquals("""["web"]""", patch.getJSONArray("toolsets").toString())
        for ((key, original) in before) {
            assertFalse(patch.has(key))
            assertEquals(original, gateway.current.get(key).toString())
        }
        assertEquals("omitted-demo", gateway.current.getJSONObject("display").getString("custom"))
        assertTrue(store.prepare(Operation.Reset).rows.isEmpty())
        assertEquals(1, gateway.writes.size)
    }

    @Test fun partialRemovalAndEmptyListsHaveIndependentAccessAndRemovalGates() = runTest {
        val gateway = FictionalGateway("juno")
        val store = storeFor(gateway)
        val input = """{"toolsets":["web","files"],"platform_toolsets":{"gui":[],"cli":["terminal"]}}"""
            .encodeToByteArray()
        val first = store.prepare(Operation.Import, input)
        val main = first.rows.single { it.setting == Setting.Tools }
        assertEquals(listOf("terminal", "memory"), main.removed)
        assertEquals(listOf("files"), main.added)
        assertFalse(main.clearsList)
        assertTrue(first.rows.single { it.setting == Setting.GuiTools }.clearsList)
        assertEquals(listOf("web"), first.rows.single { it.setting == Setting.CliTools }.removed)
        expectFailure(Problem.AccessConsent) { store.apply(first, first.fields, Consent(remove = true)) }
        val second = store.prepare(Operation.Import, input)
        expectFailure(Problem.RemovalConsent) { store.apply(second, second.fields, Consent(access = true)) }
        val third = store.prepare(Operation.Reset)
        expectFailure(Problem.ResetConsent) { store.apply(third, third.fields, Consent(access = true, remove = true)) }
        assertTrue(gateway.writes.isEmpty())
        val approved = store.prepare(Operation.Import, input)
        assertTrue(store.apply(approved, approved.fields, Consent(access = true, remove = true)).complete)
        assertEquals(0, gateway.current.getJSONObject("platform_toolsets").getJSONArray("gui").length())
        assertEquals("""["terminal"]""", gateway.current.getJSONObject("platform_toolsets").getJSONArray("cli").toString())
        assertEquals("""["web","files"]""", gateway.current.getJSONArray("toolsets").toString())
        assertEquals(1, gateway.writes.size)
    }

    @Test fun emptyToolListIsAnExplicitReplacementAndNeverAMissingKey() = runTest {
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        val review = store.prepare(Operation.Import, changeTwo)
        assertTrue(review.rows.single { it.setting == Setting.Tools }.clearsList)
        store.cancel()
        expectFailure(Problem.Stale) { store.apply(review, review.fields, allApprovals) }
        assertEquals(3, gateway.current.getJSONArray("toolsets").length())
        assertTrue(gateway.writes.isEmpty())
        val approved = store.prepare(Operation.Import, changeTwo)
        assertTrue(store.apply(approved, setOf(Setting.Tools), allApprovals).complete)
        assertEquals(1, gateway.writes.single().length())
        assertEquals(0, gateway.writes.single().getJSONArray("toolsets").length())
        val next = store.prepare(Operation.Import, changeTwo)
        assertEquals(setOf(Setting.Theme), next.fields)
        assertEquals(1, next.unchanged)
        assertTrue(store.apply(next, next.fields, Consent()).complete)
        assertFalse(gateway.writes.last().has("toolsets"))
    }

    @Test fun unmatchedProtectedAndUnchangedValuesCannotCreateAnEmptyPut() = runTest {
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        val same = store.prepare(
            Operation.Import,
            """{"display":{"theme":"light"},"tool_output":{"max_lines":50},"secret":"omitted-demo"}""".encodeToByteArray(),
        )
        assertTrue(same.rows.isEmpty())
        assertEquals(1, same.unchanged)
        assertTrue(Setting.Lines in same.unavailable)
        expectFailure(Problem.Stale) { store.apply(same, emptySet(), allApprovals) }
        val review = store.prepare(Operation.Import, changeTwo)
        expectFailure(Problem.EmptySelection) { store.apply(review, emptySet(), allApprovals) }
        val other = store.prepare(Operation.Import, changeTwo)
        expectFailure(Problem.EmptySelection) { store.apply(other, setOf(Setting.Lines), allApprovals) }
        val export = store.prepare(Operation.Export)
        expectFailure(Problem.Stale) { store.apply(export, export.fields, allApprovals) }
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun approvalBypassRequiresItsOwnDecisionAtTheWriteBoundary() = runTest {
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        val data = """{"approvals":{"mode":"off"}}""".encodeToByteArray()
        val plan = store.prepare(Operation.Import, data)
        expectFailure(Problem.ApprovalConsent) {
            store.apply(plan, plan.fields, Consent(access = true, remove = true, reset = true))
        }
        assertTrue(gateway.writes.isEmpty())
        assertEquals("manual", gateway.current.getJSONObject("approvals").getString("mode"))
    }

    @Test fun orderOnlyChangesAreReviewedWithoutInventingRemovals() = runTest {
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        val file = """{"toolsets":["memory","web","terminal"]}""".encodeToByteArray()
        val plan = store.prepare(Operation.Import, file)
        val change = plan.rows.single()
        assertTrue(change.removed.isEmpty())
        assertTrue(change.added.isEmpty())
        assertTrue(store.apply(plan, plan.fields, Consent(access = true)).complete)
        val order = gateway.current.getJSONArray("toolsets")
        assertEquals("memory", order.getString(0))
        assertEquals("terminal", order.getString(2))
    }

    @Test fun olderSparseBackupMergesIntoAFreshBotWithoutEnablingUnknownSettings() = runTest {
        val gateway = FictionalGateway("herald")
        gateway.current.put("toolsets", JSONArray())
        gateway.current.getJSONObject("display").put("theme", "system")
        val store = storeFor(gateway)
        val data = """{"display":{"theme":"dark"},"toolsets":["web"],"legacy_switch":true}""".encodeToByteArray()
        val review = store.prepare(Operation.Import, data)
        assertEquals(1, review.skipped)
        assertTrue(store.apply(review, review.fields, Consent(access = true)).complete)
        assertFalse(gateway.writes.single().has("legacy_switch"))
        assertEquals("concise", gateway.current.getJSONObject("display").getString("personality"))
    }
}
