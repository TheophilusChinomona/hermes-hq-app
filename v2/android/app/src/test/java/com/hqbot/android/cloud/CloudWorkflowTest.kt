package com.hqbot.android.cloud

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CloudWorkflowTest {
    private val owner = CloudOwner("sample", demo = true)

    @Test fun gatewayMachineRefreshChecksOwnershipBeforeAndAfterTheParentCallback() = runBlocking<Unit> {
        var current = true
        var reads = 0
        var refreshes = 0
        val machines = object : CloudMachineSource {
            override suspend fun machines(owner: String): JSONObject {
                assertEquals("profile-one", owner)
                reads++
                return JSONObject("""{"accountId":"studio","loggedIn":true,"stale":true,"machines":[]}""")
            }
            override suspend fun refreshMachines(owner: String, accountId: String): JSONObject {
                assertEquals("profile-one", owner)
                assertEquals("studio", accountId)
                refreshes++
                current = false
                return JSONObject("""{"accountId":"studio","loggedIn":true,"machines":[{"id":"example"}]}""")
            }
        }
        val flow = CloudFlow(CloudOwner("profile-one"), CoroutineScope(coroutineContext + Dispatchers.Unconfined),
            desk = null, machines = machines, launch = { false }, open = { false }, close = {}, validOwner = { current })
        flow.showMachines()
        assertTrue(flow.bridge!!.stale)
        flow.showMachines(refresh = true)
        assertNull(flow.bridge)
        assertEquals(Issue.Machine, flow.issue)
        flow.showMachines()
        assertEquals(1, reads)
        assertEquals(1, refreshes)
        assertNull(flow.bridge)
        flow.dispose()
    }

    @Test fun existingAndSleepingAgentsOpenOnlyTheirOwnFictionalWorkspace() = runBlocking<Unit> {
        val source = SampleCloud()
        val desk = CloudDesk(owner, source)
        val login = desk.restore()!!.id
        val running = desk.load(login, "atlas")
        val opened = desk.open(running, desktop = false) as CloudResult.Sample
        assertFalse(opened.desktop)
        assertEquals("Atlas", opened.agent.name)
        val desktop = desk.open(running, desktop = true) as CloudResult.Sample
        assertTrue(desktop.desktop)
        assertEquals(opened.agent.address, desktop.agent.address)

        val asleep = desk.load(login, "moss")
        assertTrue(asleep.selected!!.sleeping)
        assertFalse(asleep.forms().any { it.change == Change.Start })
        expectIssue(Issue.Unready) { desk.open(asleep, false) }
        val first = desk.review(asleep, Change.Wake, emptyMap())
        expectIssue(Issue.Approval) { desk.confirm(first, false, "") }
        expectIssue(Issue.Expired) { desk.confirm(first, true, "") }
        val second = desk.review(asleep, Change.WakeDesktop, emptyMap())
        val awake = desk.confirm(second, true, "") as CloudResult.Sample
        assertEquals("Moss", awake.agent.name)
        assertEquals(MachineState.Running, awake.agent.state)
        assertTrue(awake.desktop)
        assertEquals(0, source.submissions)
        assertFalse(desk.load(login, "moss").selected!!.sleeping)
    }

    @Test fun startAndFailureUseManualProgressChecksWithoutRepeatingAnAction() = runBlocking<Unit> {
        val source = SampleCloud()
        val desk = CloudDesk(owner, source)
        val id = desk.restore()!!.id
        for (agentId in listOf("birch", "ember")) {
            val stopped = desk.load(id, agentId)
            assertEquals(MachineState.Stopped, stopped.selected?.state)
            expectIssue(Issue.Unready) { desk.open(stopped, false) }
            val start = desk.review(stopped, Change.Start, emptyMap())
            val result = desk.confirm(start, true, "") as CloudResult.Sent
            val pending = result.view!!
            assertEquals(MachineState.Starting, pending.selected?.state)
            assertTrue(pending.forms().isEmpty())
            val next = desk.load(id, agentId)
            if (agentId == "birch") {
                assertTrue(next.selected!!.ready)
                assertEquals("Birch", (desk.open(next, false) as CloudResult.Sample).agent.name)
            } else {
                assertEquals(MachineState.Failed, next.selected?.state)
                assertFalse(next.selected!!.ready)
                expectIssue(Issue.Unready) { desk.open(next, true) }
            }
        }
        assertEquals(2, source.submissions)
    }

    @Test fun creatingAndRecoveringRequiresExplicitReviewAndSeparateConnect() = runBlocking<Unit> {
        val source = SampleCloud()
        val desk = CloudDesk(owner, source)
        val first = desk.restore()!!
        val switched = desk.signIn(first.id, true)
        val empty = desk.load(switched.id)
        assertTrue(empty.directory.agents.isEmpty())
        expectIssue(Issue.Changed) { desk.load(first.id) }
        val values = mapOf("name" to "Plum", "size" to "pro", "region" to "lhr")
        val cancelled = desk.review(empty, Change.Create, values)
        desk.discard()
        expectIssue(Issue.Expired) { desk.confirm(cancelled, true, "") }
        assertEquals(0, source.submissions)
        val create = desk.review(empty, Change.Create, values)
        assertEquals("pro", create.preview.proposedSize)
        assertEquals("$1.00", create.preview.balance?.dollars())
        val made = (desk.confirm(create, true, "") as CloudResult.Sent).view!!
        assertEquals(MachineState.Building, made.selected?.state)
        assertNull(made.selected?.address)
        val ready = desk.load(switched.id, made.selectedId)
        assertTrue(ready.selected!!.ready)
        assertEquals("London", regionName(ready.selected!!.region!!))
        assertEquals("Plum", (desk.open(ready, false) as CloudResult.Sample).agent.name)
        val duplicate = desk.load(switched.id)
        expectIssue(Issue.Duplicate) { desk.review(duplicate, Change.Create, values + ("name" to " plum ")) }
        assertEquals(1, source.submissions)
        val switchedBack = desk.signIn(switched.id, true)
        assertTrue(desk.load(switchedBack.id).directory.agents.none { it.name == "Plum" })
        desk.signOut(switchedBack.id)
        assertNull(desk.restore())
    }

    @Test fun explicitPortalDefaultIsNotReplacedByTheSuggestedRegionAtSubmit() = runBlocking<Unit> {
        val source = SampleCloud()
        val desk = CloudDesk(owner, source)
        val view = desk.load(desk.restore()!!.id)
        val ticket = desk.review(view, Change.Create, mapOf("name" to "Orchid", "region" to ""))
        assertFalse(ticket.preview.arguments("").has("region"))
        val reply = desk.confirm(ticket, true, "") as CloudResult.Sent
        assertEquals("Orchid", reply.view?.selected?.name)
        assertEquals(1, source.submissions)
    }

    @Test fun destructiveReviewsHaveASafeExitAndRequireExactSpelling() = runBlocking<Unit> {
        val source = SampleCloud()
        val desk = CloudDesk(owner, source)
        val login = desk.restore()!!.id
        val view = desk.load(login, "atlas")
        val ticket = desk.review(view, Change.Destroy, emptyMap())
        desk.discard()
        expectIssue(Issue.Expired) { desk.confirm(ticket, false, "Atlas") }
        val wrong = desk.review(view, Change.Destroy, emptyMap())
        expectIssue(Issue.Approval) { desk.confirm(wrong, false, "atlas") }
        assertEquals(0, source.submissions)
        val exact = desk.review(view, Change.Destroy, emptyMap())
        desk.confirm(exact, false, "Atlas")
        assertNull(desk.load(login, "atlas").selected)
        assertEquals(1, source.submissions)
    }

    @Test fun accountSwitchExpiryAndReadOnlyStateInvalidateApprovals() = runBlocking<Unit> {
        var time = 100L
        val source = SampleCloud()
        val desk = CloudDesk(owner, source, clock = { time })
        val login = desk.restore()!!.id
        val view = desk.load(login, "atlas")
        val first = desk.review(view, Change.Stop, emptyMap())
        time += 120_000
        expectIssue(Issue.Expired) { desk.confirm(first, false, "") }
        val next = desk.review(view, Change.Stop, emptyMap())
        val otherDesk = CloudDesk(owner, source)
        expectIssue(Issue.Expired) { otherDesk.confirm(next, false, "") }
        desk.signIn(login, other = true)
        expectIssue(Issue.Expired) { desk.confirm(next, false, "") }
        val readOnly = CloudDesk(owner.copy(readOnly = true), source)
        expectIssue(Issue.ReadOnly) { readOnly.review(view, Change.Stop, emptyMap()) }
        assertEquals(0, source.submissions)
    }

    @Test fun machineChangesStayWithinOptionsAndVariablesStayOutOfDraftsAndPreviews() = runBlocking<Unit> {
        val source = SampleCloud()
        val desk = CloudDesk(owner, source)
        val login = desk.restore()!!.id
        var current = desk.load(login, "atlas")
        for (size in listOf("75", "100", "101", "200.0", "1000000")) {
            expectIssue(Issue.InvalidField) { current.preview(Change.Grow, mapOf("disk_gb" to size)) }
        }
        expectIssue(Issue.InvalidField) { current.preview(Change.Resize, mapOf("size" to "max")) }
        expectIssue(Issue.InvalidField) { current.preview(Change.Resize, mapOf("size" to "hidden")) }
        expectIssue(Issue.InvalidField) { current.preview(Change.Rename, mapOf("name" to "moss", "id" to "birch")) }
        expectIssue(Issue.Duplicate) { current.preview(Change.Rename, mapOf("name" to "MOSS")) }
        for (bad in listOf("TOKEN", "MY_API_KEY", "PASSWORD", "9NAME", "A B", "SSH_SECRET")) {
            expectIssue(Issue.InvalidField) { current.preview(Change.SetVariable, mapOf("variable" to bad)) }
        }
        expectIssue(Issue.InvalidField) { current.preview(Change.SetVariable, mapOf("variable" to "TZ", "value" to "demo")) }
        expectIssue(Issue.InvalidField) { current.preview(Change.RemoveVariable, mapOf("variable" to "ABSENT")) }
        val set = current.preview(Change.SetVariable, mapOf("variable" to "REGION"))
        assertFalse(set.approved(true, "", ""))
        assertFalse(set.approved(true, "", "Bearer sample"))
        assertTrue(set.approved(true, "", "West"))
        assertFalse(set.toString().contains("West"))
        assertEquals("West", set.arguments("West").getJSONObject("env").getString("REGION"))

        suspend fun apply(change: Change, inputs: Map<String, String>, value: String = ""): Agent {
            val review = desk.review(current, change, inputs)
            desk.confirm(review, true, "", value)
            current = desk.load(login, "atlas")
            return current.selected!!
        }
        assertEquals(150, apply(Change.Grow, mapOf("disk_gb" to "150")).disk)
        val resized = apply(Change.Resize, mapOf("size" to "pro"))
        assertEquals("pro", resized.size)
        assertEquals(150, resized.disk)
        assertTrue(apply(Change.SetVariable, mapOf("variable" to "REGION"), "West").envNames.contains("REGION"))
        assertFalse(apply(Change.RemoveVariable, mapOf("variable" to "REGION")).envNames.contains("REGION"))
        assertEquals(true, apply(Change.Relay, mapOf("enabled" to "true")).team?.enabled)
        assertEquals("Pear", apply(Change.Rename, mapOf("name" to "Pear")).name)
        assertEquals(false, apply(Change.Update, emptyMap()).updateAvailable)
        assertFalse(current.forms().any { it.change == Change.Update })
        assertEquals(MachineState.Running, apply(Change.Restart, emptyMap()).state)
        assertEquals(MachineState.Stopped, apply(Change.Stop, emptyMap()).state)
    }

    @Test fun expiredConfirmationRestoresOnlyTheLocalFieldsAndNeverConsent() = runBlocking<Unit> {
        var clock = 1L
        val source = SampleCloud()
        val desk = CloudDesk(owner, source, clock = { clock })
        val flow = CloudFlow(owner, CoroutineScope(coroutineContext + Dispatchers.Unconfined), desk, null,
            launch = { throw AssertionError("No browser") },
            open = { throw AssertionError("No gateway") }, close = {})
        flow.restore()
        flow.load("atlas")
        flow.edit(flow.view!!.forms().single { it.change == Change.SetVariable })
        flow.input("variable", "LANG")
        flow.reviewChange()
        val ticket = flow.review!!
        clock += 120_001L
        flow.confirm(ticket, true, "", "en_US.UTF-8")
        assertEquals(Issue.Expired, flow.issue)
        assertNull(flow.review)
        assertEquals(Change.SetVariable, flow.editor?.change)
        assertEquals(mapOf("variable" to "LANG"), flow.inputs)
        flow.reviewChange()
        val second = flow.review!!
        assertNotSame(ticket, second)
        assertFalse(second.preview.approved(false, "", "en_US.UTF-8"))
        assertFalse(second.preview.approved(true, "", ""))
        flow.back()
        flow.back()
        assertTrue(flow.inputs.isEmpty())
        assertEquals(0, source.submissions)
        flow.dispose()
    }

    @Test fun nestedBackInTheSampleNeverOpensARealDashboardOrBrowser() = runBlocking<Unit> {
        val source = SampleCloud()
        val desk = CloudDesk(owner, source)
        var closed = 0
        val flow = CloudFlow(owner, CoroutineScope(coroutineContext + Dispatchers.Unconfined), desk, null,
            launch = { throw AssertionError("No browser in sample") },
            open = { throw AssertionError("No gateway in sample") }, close = { closed++ })
        flow.restore()
        flow.load("atlas")
        flow.connect(true)
        assertEquals("Atlas", flow.sample?.agent?.name)
        flow.back()
        assertNull(flow.sample)
        assertEquals("atlas", flow.view?.selectedId)
        flow.edit(flow.view!!.forms().single { it.change == Change.Destroy })
        assertNotNull(flow.review)
        flow.back()
        assertNull(flow.review)
        assertEquals("atlas", flow.view?.selectedId)
        flow.back()
        assertNull(flow.view?.selectedId)
        flow.back()
        assertEquals(1, closed)
        assertEquals(0, source.submissions)
        flow.dispose()
    }
}
