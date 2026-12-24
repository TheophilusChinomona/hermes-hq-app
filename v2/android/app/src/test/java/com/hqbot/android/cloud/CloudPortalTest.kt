package com.hqbot.android.cloud

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CloudPortalTest {
    @Test fun openingOnlyReadsTheVaultAndDiscoveryIsExplicitAndAccountBound() = runBlocking<Unit> {
        val sim = ScriptedPortal()
        sim.vault.seed()
        val desk = CloudDesk(sim.owner, sim.portal)
        assertEquals("first", desk.restore()?.id)
        assertTrue(sim.methods.isEmpty())
        sim.useText = true
        val first = desk.load("first")
        assertEquals("Juniper", first.directory.organization)
        assertEquals(listOf("initialize", "notifications/initialized", "tools/list", "tools/call"), sim.methods)
        assertEquals(listOf("agents/list"), sim.actions)
        val agent = desk.load("first", "atlas")
        assertEquals("$18.00", agent.selected?.spend?.monthly?.dollars())
        assertEquals("agents/cost_estimate", sim.actions.last())
        assertEquals(1, sim.methods.count { it == "initialize" })
        sim.sessionLost = true
        expectIssue(Issue.Offline) { desk.load("first") }
        assertEquals("tools/list", sim.methods.last())
        desk.load("first")
        assertEquals(2, sim.methods.count { it == "initialize" })
        assertTrue(sim.writes.isEmpty())
    }

    @Test fun mutationRequiresReviewAndOptInAndCannotBeReplayed() = runBlocking<Unit> {
        val sim = ScriptedPortal()
        sim.vault.seed()
        val desk = CloudDesk(sim.owner, sim.portal)
        val agent = desk.load("first", "atlas")
        val draft = mapOf("size" to "pro")
        val declined = desk.review(agent, Change.Resize, draft)
        expectIssue(Issue.Approval) { desk.confirm(declined, false, "") }
        expectIssue(Issue.Expired) { desk.confirm(declined, true, "") }
        val previewOnly = CloudDesk(sim.owner.copy(allowChanges = false), sim.portal)
        val preview = previewOnly.review(agent, Change.Resize, draft)
        expectIssue(Issue.ReadOnly) { previewOnly.confirm(preview, true, "") }
        assertTrue(sim.writes.isEmpty())
        val accepted = desk.review(agent, Change.Resize, draft)
        desk.confirm(accepted, true, "")
        val request = sim.writes.single()
        assertEquals(3, request.length())
        assertEquals("resize", request.getString("action"))
        assertEquals("pro", request.getString("size"))
        assertEquals("atlas", request.getString("agent_id"))
        expectIssue(Issue.Expired) { desk.confirm(accepted, true, "") }
        assertEquals(1, sim.writes.size)
    }

    @Test fun balanceSchemaAgentAndSpendChangesInvalidateLiveReviews() = runBlocking<Unit> {
        for (change in listOf("balance", "target", "schema", "spend", "scope", "state", "deletion")) {
            val sim = ScriptedPortal()
            sim.vault.seed()
            val desk = CloudDesk(sim.owner, sim.portal)
            val view = desk.load("first", "atlas")
            val ticket = desk.review(view, Change.Resize, mapOf("size" to "pro"))
            val target = sim.directory.getJSONArray("agents").getJSONObject(0)
            when (change) {
                "balance" -> sim.directory.put("balance_usd", "20.25")
                "target" -> target.put("name", "Another")
                "schema" -> sim.schema.getJSONArray("tools").getJSONObject(1).getJSONObject("inputSchema")
                    .getJSONObject("properties").getJSONObject("size").put("enum", JSONArray("""["standard","max"]"""))
                "spend" -> sim.spend.put("projected_monthly_usd", "20")
                "scope" -> sim.directory.put("account_id", "other")
                "state" -> target.put("status", "starting")
                "deletion" -> target.put("scheduledDeletionAt", "2026-12-28")
            }
            expectIssue(Issue.Changed) { desk.confirm(ticket, true, "") }
            assertTrue(sim.writes.isEmpty())
        }
    }

    @Test fun uncertainCreatesRemainBlockedAcrossPageReentryUntilTheNamedAgentIsFound() = runBlocking<Unit> {
        val sim = ScriptedPortal()
        sim.vault.seed()
        val desk = CloudDesk(sim.owner, sim.portal)
        val directory = desk.load("first")
        val ticket = desk.review(directory, Change.Create, mapOf("name" to "Lime"))
        sim.replyLost = true
        expectIssue(Issue.Uncertain) { desk.confirm(ticket, true, "") }
        assertEquals(1, sim.writes.size)
        val submitted = sim.writes.single()
        assertEquals("standard", submitted.getString("size"))
        assertFalse(submitted.has("agent_id"))
        val restored = CloudDesk(sim.owner, sim.portal)
        assertEquals("Lime", restored.restore()?.provision?.name)
        val next = restored.load("first")
        assertFalse(next.forms().any { it.change == Change.Create })
        assertEquals(1, sim.writes.size)
        sim.directory.getJSONArray("agents").put(JSONObject().put("id", "lime").put("name", "Lime").put("status", "provisioning"))
        val recovered = restored.load("first")
        assertEquals(MachineState.Building, recovered.directory.agent("lime")?.state)
        assertEquals("lime", recovered.provision?.id)
        sim.directory.getJSONArray("agents").getJSONObject(1)
            .put("status", "running").put("dashboardUrl", "https://lime.agents.nousresearch.com")
        val ready = restored.load("first")
        assertNull(ready.provision)
        assertNull(restored.restore()?.provision)
        expectIssue(Issue.Duplicate) { restored.review(ready, Change.Create, mapOf("name" to "Lime")) }
        assertEquals(1, sim.writes.size)
    }

    @Test fun declinedRequestsLostRepliesAndPostCommitReadFailuresAreNeverRepeated() = runBlocking<Unit> {
        for (mode in listOf("denied", "lost", "readback")) {
            val sim = ScriptedPortal()
            sim.vault.seed()
            val desk = CloudDesk(sim.owner, sim.portal)
            val agent = desk.load("first", "atlas")
            val ticket = desk.review(agent, Change.Stop, emptyMap())
            when (mode) {
                "denied" -> {
                    sim.replyDeclined = true
                    expectIssue(Issue.Denied) { desk.confirm(ticket, false, "") }
                }
                "lost" -> {
                    sim.replyLost = true
                    expectIssue(Issue.Uncertain) { desk.confirm(ticket, false, "") }
                }
                else -> {
                    sim.failOnReadback = true
                    val result = desk.confirm(ticket, false, "") as CloudResult.Sent
                    assertNull(result.view)
                }
            }
            assertEquals(1, sim.writes.size)
            expectIssue(Issue.Expired) { desk.confirm(ticket, false, "") }
        }
    }

    @Test fun noDashboardGrantIsSharedWithDesktopOrTheGatewayHandoff() = runBlocking<Unit> {
        val sim = ScriptedPortal()
        sim.vault.seed()
        val desk = CloudDesk(sim.owner.copy(savedGateways = setOf("$ATLAS/"), initialGateway = ATLAS), sim.portal)
        val initial = desk.load("first", initial = true)
        assertEquals("atlas", initial.selectedId)
        val gateway = (desk.open(initial, false) as CloudResult.Connect).gateway
        assertEquals("nous", gateway.provider)
        assertTrue(gateway.saved)
        assertEquals(ATLAS, gateway.baseUrl)
        assertFalse(gateway.wakeApproved)
        assertTrue(gateway.stillCurrent())
        assertEquals(0, sim.statusRequests)
        val link = (desk.open(initial, true) as CloudResult.Desktop).link
        assertEquals(CloudLink.Kind.Desktop, link.kind)
        assertEquals("$ATLAS/workspace", link.url)
        assertEquals(1, sim.statusRequests)
        assertFalse(link.toString().contains(ATLAS))
        sim.statusCode = 302
        expectIssue(Issue.DesktopUnavailable) { desk.open(initial, true) }
        sim.statusCode = 200
        sim.status.put("webapp_url", "https://other.agents.nousresearch.com/")
        expectIssue(Issue.DesktopUnavailable) { desk.open(initial, true) }
        val target = sim.directory.getJSONArray("agents").getJSONObject(0)
        target.put("dashboardUrl", "https://other.agents.nousresearch.com")
        expectIssue(Issue.Changed) { desk.open(initial, false) }
        desk.signOut("first")
        assertFalse(gateway.stillCurrent())
        assertTrue(sim.writes.isEmpty())
    }

    @Test fun sleepingMachineRequiresApprovalEvenWhenOpeningASavedDashboard() = runBlocking<Unit> {
        val sim = ScriptedPortal()
        sim.vault.seed()
        val target = sim.directory.getJSONArray("agents").getJSONObject(0)
        target.put("isSleeping", true).put("status", "suspended")
        val desk = CloudDesk(sim.owner.copy(savedGateways = setOf(ATLAS)), sim.portal)
        val asleep = desk.load("first", "atlas")
        expectIssue(Issue.Unready) { desk.open(asleep, false) }
        expectIssue(Issue.Unready) { desk.open(asleep, true) }
        assertEquals(0, sim.statusRequests)
        val wake = desk.review(asleep, Change.Wake, emptyMap())
        val grant = (desk.confirm(wake, true, "") as CloudResult.Connect).gateway
        assertTrue(grant.wakeApproved)
        assertTrue(sim.writes.isEmpty())
        assertEquals(0, sim.statusRequests)
    }

    @Test fun overlappingSubmissionsCannotBothStart() = runBlocking<Unit> {
        val sim = ScriptedPortal()
        sim.vault.seed()
        val desk = CloudDesk(sim.owner, sim.portal)
        val view = desk.load("first", "atlas")
        val ticket = desk.review(view, Change.Stop, emptyMap())
        val reading = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        sim.beforeList = {
            reading.complete(Unit)
            release.await()
        }
        val first = async { desk.confirm(ticket, false, "") }
        reading.await()
        try {
            expectIssue(Issue.Busy) { desk.confirm(ticket, false, "") }
        } finally {
            release.complete(Unit)
        }
        first.await()
        assertEquals(1, sim.writes.size)
    }

    @Test fun lateDisposalAndEchoedCredentialsNeverReachAReview() = runBlocking<Unit> {
        val sim = ScriptedPortal()
        sim.vault.seed()
        val desk = CloudDesk(sim.owner, sim.portal)
        val initial = desk.load("first", "atlas")
        val review = desk.review(initial, Change.Stop, emptyMap())
        sim.beforeList = { sim.current = false }
        expectIssue(Issue.Changed) { desk.confirm(review, false, "") }
        assertTrue(sim.writes.isEmpty())
        sim.current = true
        sim.beforeList = {}
        sim.directory.put("org_name", "fixture-access")
        expectIssue(Issue.Invalid) { desk.load("first") }
        assertTrue(sim.writes.isEmpty())
    }
}
