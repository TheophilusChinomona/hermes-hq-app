package com.hqbot.android.maintenance

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MaintenanceWireTest {
    @Test fun settingsVersionDoesNotRequireHealthOrDisplayArbitraryText() {
        fun version(value: Any) = GatewayHealth.versionOf(JSONObject().put("version", value))
        assertEquals("0.21.5", version("Hermes v0.21.5"))
        assertEquals("1.2.3-beta.2", version("1.2.3-beta.2"))
        assertNull(version("0.21.5 (person@example.org)"))
        assertNull(version(JSONObject()))
        assertNull(GatewayHealth.versionOf(JSONObject().put("ok", false).put("version", "1.2")))
    }

    private fun checkPayload() = JSONObject().put("current_version", "Hermes v0.22.5")
        .put("source_version", "0.23.0").put("behind", 3).put("can_apply", true)

    private fun updateReport(json: JSONObject): ActionReport =
        checkNotNull(ActionReport.parse(MaintenanceAction.Update, json))

    @Test fun onlyTheTwoFixedMutationRoutesAreAvailable() {
        val posts = MaintenanceRoute.entries.filter { it.method == "POST" }.map { it.requestPath() }
        assertEquals(listOf("/api/hermes/update", "/api/gateway/restart"), posts)
        assertEquals("/api/hermes/update/check?force=true", MaintenanceRoute.Check.requestPath())
        assertEquals("/api/hermes/update/active-work", MaintenanceRoute.ActiveWork.requestPath())
        assertEquals("/api/actions/hermes-update/status?lines=30&action_id=demo-1",
            MaintenanceRoute.UpdateStatus.requestPath("demo-1"))
        assertEquals("/api/actions/gateway-restart/status?lines=30", MaintenanceRoute.RestartStatus.requestPath())
        assertEquals("/api/logs?file=agent&lines=30", MaintenanceRoute.Logs.requestPath())
        assertTrue(runCatching { MaintenanceRoute.UpdateStatus.requestPath("demo&extra=true") }.isFailure)
        assertTrue(runCatching { MaintenanceRoute.Restart.requestPath("demo") }.isFailure)
        assertFalse(validProfile("../ivy"))
        assertFalse(validProfile("ivy?other"))
        assertFalse(MaintenanceTarget("sample", "ivy", listOf("juno"), false).valid)
    }

    @Test fun availabilityIsNotPermissionAndOnlyASpecificUpdateCanBeReviewed() {
        val check = checkNotNull(UpdateCheck.parse(checkPayload()))
        assertTrue(check.reviewable)
        assertEquals("0.22.5", check.current)
        assertTrue(checkNotNull(UpdateCheck.parse(checkPayload().put("behind", -1))).reviewable)
        val invalid = listOf(
            "update_available" to false,
            "update_available" to "true",
            "can_apply" to "true",
            "can_apply" to false,
            "behind" to 0,
            "behind" to -2,
            "held" to true,
            "rollback_to" to "0.20.0",
            "channel" to "fictional-private",
            "install_method" to "docker",
            "source_version" to "0.23.0 fictional-private",
            "current_version" to "fictional-private",
            "source_version" to JSONObject.NULL,
            "commits" to JSONArray().put(JSONObject().put("sha", "unusable")),
        )
        for ((field, value) in invalid) {
            val result = UpdateCheck.parse(checkPayload().put(field, value))
            assertFalse(field, result?.reviewable == true)
            assertFalse(field, result.toString().contains("fictional-private"))
        }
        assertNull(UpdateCheck.parse(JSONObject())?.available)
        assertNull(UpdateCheck.parse(checkPayload().put("behind", JSONObject.NULL).put("update_available", false))?.available)
        val available = checkPayload().put("source_version", JSONObject.NULL)
        fun commits(sha: String) = JSONArray().put(JSONObject().put("sha", sha).put("summary", "fictional-private"))
        val first = checkNotNull(UpdateCheck.parse(available.put("commits", commits("abc1234"))))
        val next = checkNotNull(UpdateCheck.parse(available.put("commits", commits("abc1235"))))
        assertTrue(first.reviewable)
        assertNotEquals(first, next)
        assertFalse(first.toString().contains("fictional-private"))
    }

    @Test fun idleWorkRequiresPositiveEvidenceAndAcceptsNeitherPendingNorMalformedItems() {
        assertEquals(true, idleReport(JSONObject().put("count", 0)))
        assertEquals(true, idleReport(JSONObject().put("active_work", JSONArray())))
        assertEquals(false, idleReport(JSONObject().put("count", 0).put("active_work", JSONArray().put(JSONObject()))))
        assertEquals(false, idleReport(JSONObject().put("count", 1).put("active_work", JSONArray())))
        assertNull(idleReport(JSONObject().put("count", "0")))
        assertNull(idleReport(JSONObject().put("count", -1)))
        assertNull(idleReport(JSONObject().put("count", 0).put("active_work", false)))
        assertNull(idleReport(JSONObject().put("ok", false).put("count", 0)))
        assertNull(idleReport(JSONObject()))
    }

    @Test fun summariesBoundBothTheTailAndIndividualHeadersWithoutStoringText() {
        val lines = JSONArray()
        repeat(120) { lines.put("ERROR fictional-private") }
        repeat(26) { lines.put("INFO fictional-private WARNING") }
        lines.put("2030-01-05 09:00:00,000 [CRITICAL] fictional-private")
        lines.put("WARN fictional-private")
        lines.put("x".repeat(8_000) + " ERROR fictional-private")
        lines.put(JSONObject().put("message", "fictional-private"))
        val report = checkNotNull(LogSummary.parse(JSONObject().put("lines", lines)))
        assertEquals(LogSummary(29, 1, 1), report)
        assertFalse(report.words().contains("fictional-private"))
        assertNull(LogSummary.parse(JSONObject().put("file", "other").put("lines", lines)))
        val receipt = checkNotNull(UpdateReceipt.latest(JSONObject().put("summary",
            JSONObject().put("outcome", "Partial").put("user_action", "fictional-private")
                .put("post_update", JSONObject().put("version", "v0.23.0")))))
        assertTrue(receipt.attention)
        assertEquals("0.23.0", receipt.version)
        assertFalse(receipt.toString().contains("fictional-private"))
        assertFalse(receipt.words().contains("fictional-private"))
    }

    @Test fun unknownResultsCannotBecomeSuccessfulOperations() {
        val action = MaintenanceAction.Update
        assertNull(StartResult.parse(action, JSONObject()))
        assertNull(StartResult.parse(action, JSONObject().put("name", "gateway-restart").put("ok", true)))
        assertNull(StartResult.parse(action, JSONObject().put("ok", false).put("name", "hermes-update")))
        assertNull(ActionReport.parse(action, JSONObject().put("running", false).put("name", "other")))
        assertNull(ActionReport.parse(action, JSONObject().put("running", "false").put("exit_code", 0)))
        assertNull(ActionReport.parse(action, JSONObject().put("running", false).put("exit_code", "0")))
        assertNull(ActionReport.parse(action, JSONObject().put("action_id", "demo-1").put("running", false)
            .put("receipt", JSONObject().put("action_id", "demo-2").put("outcome", "success"))))
        val idle = updateReport(JSONObject().put("running", false))
        val pending = MaintenanceProgress(action, RunPhase.Looking, baseline = idle)
        assertEquals(RunPhase.Matching, pending.observe(idle).phase)
        val wait = updateReport(JSONObject().put("running", false).put("waiting_for_idle", true))
        assertEquals(RunPhase.Waiting, pending.observe(wait).phase)
        val work = updateReport(JSONObject().put("running", false).put("active_work", JSONArray().put("fictional")))
        assertEquals(RunPhase.Waiting, pending.observe(work).phase)
        val cancelled = updateReport(JSONObject().put("running", false).put("cancelled", true))
        assertEquals(RunPhase.Cancelled, pending.observe(cancelled).phase)
        for ((word, phase) in listOf("partial" to RunPhase.FollowUp, "failed" to RunPhase.Failed,
                "refused" to RunPhase.Declined, "interrupted" to RunPhase.Failed)) {
            val result = updateReport(JSONObject().put("running", false).put("exit_code", 0)
                .put("receipt", JSONObject().put("outcome", word)))
            assertEquals(phase, pending.observe(result).phase)
        }
    }

    @Test fun priorOrUnrelatedResultsCannotCompleteANewRequest() {
        fun result(id: String) = updateReport(JSONObject().put("action_id", id).put("exit_code", 0))
        val old = result("demo-1")
        val pending = MaintenanceProgress(MaintenanceAction.Update, RunPhase.Sending, baseline = old)
        val lost = pending.accepted(null)
        assertEquals(RunPhase.Matching, lost.observe(old).phase)
        assertEquals(RunPhase.Matching, pending.accepted(StartResult(old.identity, false)).observe(old).phase)
        val tracked = pending.accepted(StartResult(RunIdentity("demo-2"), false))
        assertEquals(RunPhase.Matching, tracked.observe(result("demo-3")).phase)
        assertEquals(RunPhase.Matching, tracked.observe(old).phase)
        assertEquals(RunPhase.Verifying, tracked.observe(result("demo-2")).phase)
        val unnamed = updateReport(JSONObject().put("exit_code", 0))
        assertEquals(RunPhase.Matching, lost.copy(baseline = unnamed).observe(unnamed).phase)
        val active = updateReport(JSONObject().put("running", true))
        assertEquals(RunPhase.Verifying, lost.copy(baseline = unnamed).observe(active).observe(unnamed).phase)
    }

    @Test fun successNeedsAHealthyGatewayAndAConfirmedVersionChange() {
        val progress = MaintenanceProgress(MaintenanceAction.Update, RunPhase.Verifying,
            checked = UpdateCheck.parse(checkPayload()), verifying = true)
        val same = GatewayHealth(true, "0.22.5", true)
        assertEquals(RunPhase.Interrupted, progress.verify(null).phase)
        assertEquals(RunPhase.Interrupted, progress.verify(same.copy(running = false)).phase)
        assertEquals(RunPhase.Verifying, progress.verify(same).phase)
        assertEquals(RunPhase.Unchanged, progress.copy(missed = 3).verify(same).phase)
        assertEquals(RunPhase.Unverified, progress.verify(same.copy(version = null)).phase)
        assertEquals(RunPhase.Unverified, progress.verify(same.copy(version = "0.24.0")).phase)
        assertEquals(RunPhase.Updated, progress.verify(same.copy(version = "0.23.0")).phase)
        assertEquals(RunPhase.Restarted, progress.copy(action = MaintenanceAction.Restart).verify(same).phase)
    }
}
