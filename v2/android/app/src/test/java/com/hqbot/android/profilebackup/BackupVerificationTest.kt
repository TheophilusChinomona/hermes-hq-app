package com.hqbot.android.profilebackup

import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class BackupVerificationTest {
    @Test fun onlyAnExplicitPositiveReplyCanProceedToReadback() = runTest {
        val cases = listOf(
            """{"ok":false,"error":"omitted-demo"}""" to Problem.Rejected,
            """{}""" to Problem.Unconfirmed,
            """{"ok":"true"}""" to Problem.Unconfirmed,
            """{"ok":1}""" to Problem.Unconfirmed,
            """{"ok":true,"error":"omitted-demo"}""" to Problem.Unconfirmed,
            """{"ok":true,"errors":["omitted-demo"]}""" to Problem.Unconfirmed,
            """{"ok":true,"partial":true}""" to Problem.Unconfirmed,
            """{"ok":true,"profile":"wren"}""" to Problem.Unconfirmed,
        )
        for ((reply, reason) in cases) {
            val gateway = FictionalGateway()
            gateway.onWrite = { JSONObject(reply) }
            val store = storeFor(gateway)
            val plan = store.prepare(Operation.Import, changeTwo)
            expectFailure(reason) { store.apply(plan, plan.fields, allApprovals) }
            expectFailure(Problem.Stale) { store.apply(plan, plan.fields, allApprovals) }
            assertEquals(1, gateway.writes.size)
            assertEquals(listOf("GET $CONFIG", "GET $CONFIG", "PUT $CONFIG"), gateway.calls)
        }
    }

    @Test fun aPositiveReplyAloneCannotConcealPartialOrIgnoredWrites() = runTest {
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        gateway.onWrite = { patch ->
            mergeForFixture(gateway.current, JSONObject().put("display", patch.getJSONObject("display")))
            JSONObject().put("ok", true)
        }
        val plan = store.prepare(Operation.Import, changeTwo)
        val report = store.apply(plan, plan.fields, allApprovals)
        assertFalse(report.complete)
        assertEquals(listOf(Setting.Theme), report.confirmed)
        assertEquals(listOf(Setting.Tools), report.unconfirmed)
        assertEquals(1, gateway.writes.size)
        expectFailure(Problem.Stale) { store.apply(plan, plan.fields, allApprovals) }
        val fresh = store.prepare(Operation.Import, changeTwo)
        assertEquals(setOf(Setting.Tools), fresh.fields)
        gateway.onWrite = { JSONObject().put("ok", true) }
        val ignored = store.apply(fresh, fresh.fields, allApprovals)
        assertTrue(ignored.confirmed.isEmpty())
        assertEquals(listOf(Setting.Tools), ignored.unconfirmed)
        assertFalse(ignored.complete)
        assertEquals(2, gateway.writes.size)
    }

    @Test fun verifiesWholeListsAndReportsUnrelatedDriftWithoutSendingARollback() = runTest {
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        gateway.onWrite = { patch ->
            mergeForFixture(gateway.current, patch)
            gateway.current.getJSONObject("display").put("custom", "another-fictional-change")
            JSONObject().put("ok", true)
        }
        val plan = store.prepare(Operation.Reset)
        val report = store.apply(plan, plan.fields, allApprovals)
        assertTrue(report.unexpectedChanges)
        assertEquals(plan.fields, report.confirmed.toSet())
        assertTrue(report.unconfirmed.isEmpty())
        assertFalse(report.complete)
        assertFalse(report.toString().contains("fictional"))
        assertEquals(1, gateway.writes.size)
    }

    @Test fun disconnectedWriteAndLostReadbackAreNeverRetried() = runTest {
        for (phase in listOf("write", "readback", "owner", "readOnly")) {
            val gateway = FictionalGateway()
            val store = storeFor(gateway)
            val plan = store.prepare(Operation.Import, changeTwo)
            gateway.onWrite = { patch ->
                mergeForFixture(gateway.current, patch)
                when (phase) {
                    "write" -> throw IOException("omitted-demo")
                    "readback" -> gateway.onRead = { throw IOException("omitted-demo") }
                    "owner" -> gateway.active = false
                    "readOnly" -> gateway.readOnly = true
                }
                JSONObject().put("ok", true)
            }
            expectFailure(Problem.Unconfirmed) { store.apply(plan, plan.fields, allApprovals) }
            assertEquals(1, gateway.writes.size)
            assertEquals(if (phase == "readback") 4 else 3, gateway.calls.size)
            assertEquals("dark", gateway.current.getJSONObject("display").getString("theme"))
        }
    }

    @Test fun failedPreflightDoesNotWriteAndRequiresAFreshReview() = runTest {
        val gateway = FictionalGateway()
        val store = storeFor(gateway)
        val review = store.prepare(Operation.Import, changeTwo)
        gateway.onRead = { throw IOException("omitted-demo") }
        expectFailure(Problem.GatewayRead) { store.apply(review, review.fields, allApprovals) }
        assertEquals(listOf("GET $CONFIG", "GET $CONFIG"), gateway.calls)
        gateway.onRead = { gateway.current }
        expectFailure(Problem.Stale) { store.apply(review, review.fields, allApprovals) }
        assertTrue(gateway.writes.isEmpty())
        val fresh = store.prepare(Operation.Import, changeTwo)
        assertTrue(store.apply(fresh, fresh.fields, allApprovals).complete)
        assertEquals(1, gateway.writes.size)
    }
}
