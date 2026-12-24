package com.hqbot.android.cloud

import java.util.TimeZone
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CloudDirectoryTest {
    @Test fun regionSuggestionStaysInsideProviderChoicesAndUsesOnlyTheLocalTimeZone() {
        val offered = listOf("iad", "sjc", "gru", "syd", "nrt", "lhr")
        fun prefer(id: String) = nearbyRegion(offered, TimeZone.getTimeZone(id))
        assertEquals("sjc", prefer("America/Los_Angeles"))
        assertEquals("iad", prefer("America/Chicago"))
        assertEquals("gru", prefer("America/Sao_Paulo"))
        assertEquals("syd", prefer("Australia/Perth"))
        assertEquals("nrt", prefer("Asia/Tokyo"))
        assertEquals("lhr", prefer("Europe/Berlin"))
        assertNull(nearbyRegion(listOf("fra"), TimeZone.getTimeZone("America/New_York")))
        assertEquals("$2.00", referenceMinimumCredit.dollars())
    }

    @Test fun aliasesAndScopedProjectionPreserveOnlyUsefulFields() {
        val list = directoryOf(JSONObject("""
            {"account_id":"sample","organization":{"name":"Studio","balanceUsd":21.25},"data":{"agents":[{
               "agent_id":"atlas","name":"Atlas","state":"RUNNING","health":"HEALTHY",
               "dashboard_url":"$ATLAS/","size":{"key":"pro","cpus":4,"memoryMb":4096,"diskGb":25},
               "volumeGb":50,"disk_options":[75,{"gb":100},{"sizeGb":150}],
               "env":{"SAMPLE":"fixture-never-copy","9BAD":"hidden"},"features":["relay"],
               "changeSizeAvailable":false,"diskExpansionAvailable":true,"capabilities":{"canUpdateImage":false},
               "last_error":"fixture-never-copy","health_detail":"fixture-never-copy",
               "version":"0.23.5","model":"Hermes","region":"iad","scheduledDeletionAt":"2026-11-08"
            }]}}
        """))
        val agent = list.agents.single()
        assertEquals("Studio", list.organization)
        assertEquals("$21.25", list.balance?.dollars())
        assertEquals(listOf("SAMPLE"), agent.envNames)
        assertFalse(agent.toString().contains("fixture-never-copy"))
        assertEquals(ATLAS, agent.address)
        assertEquals(4, agent.cpu)
        assertEquals(4096, agent.memory)
        assertEquals(50, agent.disk)
        assertEquals(listOf(75, 100, 150), agent.diskOffers)
        assertTrue(agent.ready)
        assertEquals(true, agent.team?.enabled)
        assertEquals(false, agent.canUpdate)
        assertEquals(false, agent.canResize)
        assertEquals(true, agent.canGrow)
        assertEquals("2026-11-08", agent.deletion)
        assertEquals(agent, list.at("$ATLAS:443/"))
        val detail = detailOf(JSONObject("""{"agent":{"id":"atlas","status":"starting"}}"""), agent)
        assertEquals(agent.address, detail.address)
        assertFalse(detail.ready)
        assertTrue(detail.pending)
        assertEquals("Atlas", detail.name)
        assertEquals(listOf("Slack", "Telegram"), teamOf(JSONObject("""
            {"team_gateway":{"enabled":true,"identities":[{"platform":"slack","id":"hidden"},"telegram","SLACK"]}}
        """))?.platforms)
    }

    @Test fun stoppedAndRelaySleepAreDifferentEvenWithAnAddress() {
        val item = JSONObject().put("id", "agent").put("status", "suspended")
            .put("gatewayState", "down").put("url", ATLAS)
        val stopped = directoryOf(item).agents.single()
        assertEquals(MachineState.Stopped, stopped.state)
        assertFalse(stopped.ready)
        item.put("is_sleeping", true)
        assertTrue(directoryOf(item).agents.single().ready)
        item.put("status", "failed")
        assertFalse(directoryOf(item).agents.single().ready)
        item.put("status", "running").put("is_sleeping", false).put("gatewayState", "degraded")
        assertFalse(directoryOf(item).agents.single().ready)
        item.put("status", "unknown").put("gatewayState", "active")
        assertFalse(directoryOf(item).agents.single().ready)
        item.put("status", "running").put("url", "https://wrong.example")
        assertNull(directoryOf(item).agents.single().address)
    }

    @Test fun gatewayMachinesAreIndependentStaleOrSignedOutAndMustKeepTheSameScope() = runBlocking<Unit> {
        val row = JSONObject().put("agent_id", "a").put("label", "Example").put("state", "running").put("account_id", "a1")
        val raw = JSONObject().put("accountId", "a1").put("loggedIn", true).put("machines", JSONArray().put(row)).put("stale", true)
        val stale = gatewayDirectory(raw)
        assertTrue(stale.stale)
        assertTrue(stale.signedIn)
        assertEquals("Example", stale.agents.single().name)
        raw.put("logged_in", false)
        val off = gatewayDirectory(raw)
        assertFalse(off.signedIn)
        assertTrue(off.agents.isEmpty())
        raw.remove("logged_in")
        row.put("account_id", "a2")
        expectIssue(Issue.Changed) { directoryOf(raw) }
        raw.put("accountId", "a2")
        expectIssue(Issue.Machine) { gatewayDirectory(raw, stale) }
        val duplicates = JSONArray().put(row).put(row)
        expectIssue(Issue.Invalid) { directoryOf(duplicates) }
        expectIssue(Issue.Invalid) { directoryOf(JSONObject().put("unexpected", "value")) }
        expectIssue(Issue.Changed) { detailOf(JSONObject("""{"id":"wrong"}"""), stale.agents.single()) }
        val agent = stale.agents.single().copy(address = ATLAS)
        expectIssue(Issue.Changed) {
            detailOf(JSONObject().put("id", "a").put("dashboardUrl", "https://other.agents.nousresearch.com"), agent)
        }
        expectIssue(Issue.Changed) { directoryOf(JSONObject("""{"id":"a","agent_id":"b"}""")) }
    }

    @Test fun pricePeriodsUseOnlyConfirmedUnitsAndNeverPretendToQuoteAChangedSize() {
        val spend = spendOf(JSONObject("""
            {"estimate":{"spent":"$1,204.50","per_month":"$40.00","daily":0.60},
             "balance":500,"hourly_rate":1.5,"monthly_cents":212,"agent_id":"3","elapsed_days":22}
        """))
        assertEquals("$1204.50", spend.spent?.dollars())
        assertEquals("$40.00", spend.monthly?.dollars())
        assertEquals("$0.60", spend.daily?.dollars())
        assertEquals("$18.00", referenceSize("standard")?.month)
        assertEquals("$0.50", referenceSize("MAX")?.stopped?.dollars())
        assertNull(referenceSize("unknown"))
        assertNull(usd("NaN"))
        assertNull(usd("1e200"))
        assertNull(usd("$9,5"))
        assertEquals("-2.75", usd("-2.75")?.toPlainString())
        assertNull(spendOf(JSONObject("""{"balance":4,"cost_monthly_cents":15,"hourly_rate":1}""")).line)
        assertNull(spendOf(JSONObject("""{"cpu_monthly":5,"time_per_day":3}""")).line)
        assertNull(spendOf(JSONObject("""{"monthly":5,"projected_monthly_usd":8}""")).monthly)
    }

    @Test fun desktopAndDashboardRejectCrossAgentAddressesAndUntrustedRedirects() = runBlocking<Unit> {
        assertEquals(ATLAS, dashboard("$ATLAS:443/"))
        assertEquals("$ATLAS/base", dashboard("$ATLAS/base/"))
        for (bad in listOf(
            "http://hq-fictional-atlas.agents.nousresearch.com", "https://portal.nousresearch.com",
            "https://user@hq-fictional-atlas.agents.nousresearch.com", "$ATLAS:8443", "$ATLAS?code=x", "$ATLAS/#x",
            "$ATLAS.evil.invalid", "$ATLAS/..", "$ATLAS///", "$ATLAS/%2f", "$ATLAS/./a", "$ATLAS/%2e%2e",
            "$ATLAS\\path", "$ATLAS/auth/native/token", "https://.agents.nousresearch.com",
            "https://agents.nousresearch.com", "https://hq-fictional-atlas.agents.nousresearch.com./",
        )) assertNull(dashboard(bad))
        assertEquals("$ATLAS/", desktopAddress("$ATLAS/base", JSONObject()))
        val moved = JSONObject().put("webapp_state", "ready").put("webapp_url", "$ATLAS/workspace")
        assertEquals("$ATLAS/workspace", desktopAddress(ATLAS, moved))
        moved.put("webapp_url", "https://other.agents.nousresearch.com")
        expectIssue(Issue.DesktopUnavailable) { desktopAddress(ATLAS, moved) }
        moved.put("webapp_state", "down")
        expectIssue(Issue.DesktopDown) { desktopAddress(ATLAS, moved) }
        moved.put("webapp_state", "starting")
        expectIssue(Issue.DesktopStarting) { desktopAddress(ATLAS, moved) }
        moved.put("webapp_state", "not_available")
        expectIssue(Issue.DesktopUnavailable) { desktopAddress(ATLAS, moved) }
    }

    @Test fun flatAndBranchedSchemasOnlyExposeVerifiedActionsAndArguments() = runBlocking<Unit> {
        val cat = parseCatalog(JSONObject("""
            {"tools":[
                {"name":"agents","inputSchema":{"properties":{"operation":{"enum":["list","get"]},"agentId":{"type":"string"}}}},
                {"name":"agent","inputSchema":{"oneOf":[
                  {"properties":{"op":{"const":"create"},"name":{"type":"string","maxLength":24},
                    "size":{"type":"string","description":"e.g. 'standard' (default, 2 GB) or 'pro' (4 GB)"},
                    "region":{"enum":["iad","sjc"],"description":"Defaults to iad."},"compute_provider":{"type":"string"}},
                   "required":["name"]},
                  {"properties":{"op":{"const":"stop"},"agent_id":{"type":"string"}}},
                  {"properties":{"op":{"const":"destroy"},"agent_id":{"type":"string"},"extra":{"type":"string"}},"required":["extra"]},
                  {"properties":{"op":{"const":"restart"}}},
                  {"properties":{"op":{"const":"shell"},"id":{"type":"string"}}}
                ]}}
            ]}
        """))
        assertEquals("operation", cat.list.key)
        assertEquals("agentId", cat.detail?.idKey)
        assertEquals(listOf(Change.Create, Change.Stop), cat.forms.map { it.change })
        val create = cat.forms.first()
        assertEquals(listOf("name", "size", "region"), create.fields.map { it.key })
        assertEquals(listOf("standard", "pro"), create.fields[1].options)
        assertEquals("standard", create.fields[1].initial)
        assertEquals("iad", create.fields[2].initial)
        assertEquals(24, create.fields[0].max)
        assertEquals("agent_id", cat.forms.last().tool?.idKey)
        expectIssue(Issue.Missing) { parseCatalog(JSONObject("""{"tools":[{"name":"other"}]}""")) }
    }

    @Test fun malformedRequiredFieldsAndActionsOutsideTheAdvertisedBranchAreUnavailable() {
        val tools = JSONObject("""
          {"tools":[
            {"name":"agents","inputSchema":{"properties":{"action":{"enum":["list"]}}}},
            {"name":"agent","inputSchema":{"oneOf":[
              {"properties":{"action":{"const":"stop"},"id":{"type":"string"}},"required":"id"},
              {"properties":{"action":{"const":"destroy"},"id":{"type":"string"}},"required":["id",null]},
              {"properties":{"action":{"const":"create"},"name":{"type":"string"},
                "size":{"type":"string","enum":["pro"],"description":"Only for action='resize'"}}},
              {"properties":{"action":{"const":"restart"},"id":{"type":"string","const":"other"}}}
            ]}}
          ]}
        """)
        val forms = parseCatalog(tools).forms
        assertEquals(Change.Create, forms.single().change)
        assertEquals(listOf("name"), forms.single().fields.map { it.key })
    }
}
