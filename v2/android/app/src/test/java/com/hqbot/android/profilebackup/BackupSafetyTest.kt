package com.hqbot.android.profilebackup

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class BackupSafetyTest {
    @Test fun refusesInvalidTargetsAndWrongOwnerBeforeAnyRequest() = runTest {
        for (profile in listOf("all", "ALL", "", " ", "*", "@ivy", "ivy/wren", "ivy?x", "..", "ivy\n", "a".repeat(129))) {
            assertFalse(validProfile(profile))
            val gateway = FictionalGateway(profile).apply { profiles = listOf(profile) }
            expectFailure(Problem.WrongBot) { storeFor(gateway).prepare(Operation.Export) }
            assertTrue(gateway.calls.isEmpty())
        }
        assertTrue(validProfile("default"))
        assertTrue(validProfile("ivy-2.demo_3"))
        val blank = BackupOwner("", "default", false)
        assertFalse(blank.matches("", "default", false, listOf("default")))
        val owner = BackupOwner("fictional-workspace", "wren", false)
        assertFalse(owner.matches("other", "wren", false, listOf("wren")))
        assertFalse(owner.matches("fictional-workspace", "wren", false, emptyList()))
        assertFalse(owner.matches("fictional-workspace", "ivy", false, listOf("wren", "ivy")))
        assertFalse(owner.matches("fictional-workspace", "wren", true, listOf("wren")))
    }

    @Test fun scopeAndPermissionAreRecheckedAfterEverySuspension() = runTest {
        val changes: List<FictionalGateway.() -> Unit> = listOf(
            { active = false },
            { account = "other-fictional-account" },
            { profile = "wren" },
            { profiles = listOf("wren") },
            { demo = true },
        )
        for (change in changes) {
            val gateway = FictionalGateway()
            val store = storeFor(gateway)
            val plan = store.prepare(Operation.Import, changeTwo)
            gateway.onRead = { gateway.change(); gateway.current }
            expectFailure(Problem.WrongBot) { store.apply(plan, plan.fields, allApprovals) }
            assertTrue(gateway.writes.isEmpty())
        }
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        val plan = store.prepare(Operation.Reset)
        gateway.onRead = { gateway.readOnly = true; gateway.defaults }
        expectFailure(Problem.ReadOnly) { store.apply(plan, plan.fields, allApprovals) }
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun expiredReplacedCrossBotAndForgedReviewsAreInert() = runTest {
        val ivy = FictionalGateway()
        val store = storeFor(ivy)
        val old = store.prepare(Operation.Import, changeTwo)
        val current = store.prepare(Operation.Import, changeTwo)
        expectFailure(Problem.Stale) { store.apply(old, old.fields, allApprovals) }
        val other = storeFor(FictionalGateway("wren"))
        other.prepare(Operation.Import, changeTwo)
        expectFailure(Problem.Stale) { other.apply(current, current.fields, allApprovals) }
        val forged = Review(Operation.Import, current.rows, current.skipped, current.unchanged, current.unavailable)
        expectFailure(Problem.Stale) { store.apply(forged, forged.fields, allApprovals) }
        ivy.clock += REVIEW_LIFETIME_MS
        expectFailure(Problem.Stale) { store.apply(current, current.fields, allApprovals) }
        val late = store.prepare(Operation.Import, changeTwo)
        ivy.onRead = { ivy.clock += REVIEW_LIFETIME_MS; ivy.current }
        expectFailure(Problem.Stale) { store.apply(late, late.fields, allApprovals) }
        assertTrue(ivy.writes.isEmpty())
    }

    @Test fun evenAnUnrelatedOrProtectedChangeInvalidatesThePlan() = runTest {
        val mutations: List<(JSONObject) -> Unit> = listOf(
            { it.getJSONObject("display").put("theme", "system") },
            { it.getJSONObject("agent").put("max_turns", 45) },
            { it.getJSONObject("providers").getJSONObject("fictional").put("api_key", "replaced-demo-marker") },
            { it.put("toolsets", JSONArray("""["terminal","memory","web"]""")) },
            { it.put("unknown", JSONObject.NULL) },
        )
        for (mutation in mutations) {
            val gateway = FictionalGateway()
            val store = storeFor(gateway)
            val plan = store.prepare(Operation.Import, changeTwo)
            mutation(gateway.current)
            expectFailure(Problem.Stale) { store.apply(plan, setOf(Setting.Theme), Consent()) }
            assertTrue(gateway.writes.isEmpty())
            expectFailure(Problem.Stale) { store.apply(plan, plan.fields, allApprovals) }
        }
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        val reset = store.prepare(Operation.Reset)
        gateway.defaults.getJSONObject("display").put("theme", "dark")
        expectFailure(Problem.Stale) { store.apply(reset, reset.fields, allApprovals) }
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun revisionIgnoresObjectOrderButNotArrayOrderOrType() {
        fun hash(text: String) = snapshot(JSONObject(text), "ivy", false, false).revision
        val baseline = hash("""{"display":{"theme":"dark"},"n":1.0,"list":[1,2]}""")
        assertTrue(baseline.contentEquals(hash("""{"list":[1,2],"n":1,"display":{"theme":"dark"}}""")))
        assertFalse(baseline.contentEquals(hash("""{"list":[2,1],"n":1,"display":{"theme":"dark"}}""")))
        assertFalse(baseline.contentEquals(hash("""{"list":[1,2],"n":"1","display":{"theme":"dark"}}""")))
        assertFalse(hash("""{"a":"bc"}""").contentEquals(hash("""{"ab":"c"}""")))
    }

    @Test fun malformedRefusedOrMismatchedGatewayResponsesFailClosed() = runTest {
        for (result in listOf(
            "{}", """{"ok":false,"toolsets":[]}""", """{"error":"omitted-demo","toolsets":[]}""",
            """{"ok":true}""", """{"partial":true,"toolsets":[]}""",
            """{"detail":"omitted-demo","toolsets":[]}""", """{"config":{"toolsets":[]}}""",
            """{"toolsets":[],"nested":{"constructor":"x"}}""",
        )) {
            val gateway = FictionalGateway().apply { onRead = { JSONObject(result) } }
            expectFailure(Problem.GatewayRead) { storeFor(gateway).prepare(Operation.Export) }
            assertTrue(gateway.writes.isEmpty())
        }
        val other = FictionalGateway().apply { current.put("profile", "herald") }
        expectFailure(Problem.WrongBot) { storeFor(other).prepare(Operation.Import, changeTwo) }
        val managed = FictionalGateway().apply { current.put("read_only", true) }
        expectFailure(Problem.ReadOnly) { storeFor(managed).prepare(Operation.Import, changeTwo) }
        val older = FictionalGateway().apply { onRead = { throw IOException("omitted-demo") } }
        expectFailure(Problem.DefaultsRead) { storeFor(older).prepare(Operation.Reset) }
        assertEquals(listOf("GET $DEFAULTS"), older.calls)
        assertTrue(older.writes.isEmpty())
    }

    @Test fun finalOwnershipGateRunsImmediatelyBeforePut() = runTest {
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        val plan = store.prepare(Operation.Import, changeTwo)
        expectFailure(Problem.WrongBot) {
            store.apply(plan, plan.fields, allApprovals) { gateway.profile = "wren" }
        }
        assertEquals(listOf("GET $CONFIG", "GET $CONFIG"), gateway.calls)
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun activeRequestAndCancellationCannotRaceIntoAWrite() = runTest {
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        val plan = store.prepare(Operation.Import, changeTwo)
        val entered = CompletableDeferred<Unit>()
        val finish = CompletableDeferred<Unit>()
        gateway.onRead = {
            entered.complete(Unit)
            finish.await()
            gateway.current
        }
        val first = async {
            expectFailure(Problem.Stale) { store.apply(plan, plan.fields, allApprovals) }
        }
        entered.await()
        expectFailure(Problem.Busy) { store.apply(plan, plan.fields, allApprovals) }
        expectFailure(Problem.Busy) { store.prepare(Operation.Reset) }
        store.cancel()
        finish.complete(Unit)
        first.await()
        assertTrue(gateway.writes.isEmpty())
        expectFailure(Problem.Stale) { store.apply(plan, plan.fields, allApprovals) }
    }

    @Test fun cancellationDuringTheFinalReadPropagatesAndConsumesThePlan() = runTest {
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        val plan = store.prepare(Operation.Import, changeTwo)
        val entered = CompletableDeferred<Unit>()
        gateway.onRead = {
            entered.complete(Unit)
            CompletableDeferred<Unit>().await()
            gateway.current
        }
        val task = launch { store.apply(plan, plan.fields, allApprovals) }
        entered.await()
        task.cancelAndJoin()
        assertTrue(task.isCancelled)
        assertTrue(gateway.writes.isEmpty())
        expectFailure(Problem.Stale) { store.apply(plan, plan.fields, allApprovals) }
    }

    @Test fun exportRechecksAfterThePickerAndBeforeTheStreamWrite() = runTest {
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        var writes = 0
        val first = store.prepare(Operation.Export)
        gateway.current.getJSONObject("agent").put("max_turns", 75)
        expectFailure(Problem.Stale) { store.export(first, first.fields) { _, _ -> writes++ } }
        val other = store.prepare(Operation.Export)
        gateway.profile = "juno"
        expectFailure(Problem.WrongBot) { store.export(other, other.fields) { _, _ -> writes++ } }
        gateway.profile = "ivy"
        val latest = store.prepare(Operation.Export)
        expectFailure(Problem.DocumentWrite) {
            store.export(latest, latest.fields) { _, guard ->
                gateway.active = false
                guard()
                writes++
            }
        }
        assertEquals(0, writes)
        assertTrue(gateway.writes.isEmpty())
    }
}
