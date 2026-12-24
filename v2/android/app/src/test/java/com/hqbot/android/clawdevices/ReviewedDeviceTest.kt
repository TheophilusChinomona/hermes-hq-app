package com.hqbot.android.clawdevices

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ReviewedDeviceTest {
    private class Fixture(
        val sample: DeviceDemo = DeviceDemo(1_800_000_000_000L),
        configure: (DeviceOwner) -> DeviceOwner = { it },
    ) {
        val owner = configure(sample.owner)
        var clock = 500L
        var active = true
        val reads = mutableListOf<DeviceRead>()
        val writes = mutableListOf<ReviewedDevice>()
        var filter: suspend (DeviceRead, JSONObject) -> JSONObject = { _, response -> response }
        var send: suspend (ReviewedDevice) -> JSONObject = sample.link.submit
        val session = ReviewedDevice.Session(DeviceLink(
            owner, { active },
            read = { read, params ->
                reads.add(read)
                filter(read, sample.link.read(read, params))
            },
            submit = { operation ->
                writes.add(operation)
                send(operation)
            },
        )) { clock }

        val state get() = session.state.value
        suspend fun load(id: String = DeviceDemo.LAPTOP) {
            session.resume()
            session.refresh()
            session.open(DeviceDetail.Machine(id))
        }

        fun start(checked: Boolean = true): DeviceReview {
            session.review(checkNotNull(state.machine), checkNotNull(state.action(owner)))
            val review = checkNotNull(state.review)
            if (checked) session.acknowledge(review, true)
            return review
        }

        fun changeDevice(change: (JSONObject) -> Unit) {
            filter = { read, raw ->
                if (read == DeviceRead.Devices) change(raw.getJSONArray("paired").getJSONObject(1))
                raw
            }
        }
    }

    @Test fun exactlyOneTypedCallBetweenFreshReadAndSuccessfulReadback() = runBlocking {
        val f = Fixture()
        f.load()
        val review = f.start(checked = false)
        f.session.confirm(review)
        assertTrue(f.writes.isEmpty())
        f.session.acknowledge(review, true)
        var readsAtWrite = 0
        f.send = { request ->
            readsAtWrite = f.reads.count { it == DeviceRead.Devices }
            f.sample.link.submit(request)
        }
        f.session.confirm(review)
        f.session.confirm(review)
        val operation = f.writes.single()
        assertEquals("device.pair.remove", operation.method)
        assertEquals(2, readsAtWrite)
        assertEquals(3, f.reads.count { it == DeviceRead.Devices })
        assertThrows(IllegalStateException::class.java) { operation.consume() }
        assertEquals(DeviceNotice.DeviceRemoved, f.state.notice)
        assertNull(f.state.detail)
        assertNull(f.state.review)
        assertFalse(f.state.inventory!!.entries.containsKey(DeviceDemo.LAPTOP))
        assertTrue(f.state.inventory!!.entries.containsKey(DeviceDemo.PHONE))
        assertTrue(f.state.inventory!!.entries.containsKey(DeviceDemo.EARLIER))
    }

    @Test fun mixedPairingsRequireSeparateReviewsAndNeverChain() = runBlocking {
        val f = Fixture()
        f.load(DeviceDemo.MINI)
        f.session.inspectNode()
        assertEquals("Mini 4", f.state.report?.identity?.model)
        assertEquals(1, f.reads.count { it == DeviceRead.Describe })
        f.session.review(f.state.machine!!, Unpair.Device)
        assertNull(f.state.review)
        val review = f.start()
        assertEquals(Unpair.Node, review.kind)
        f.session.confirm(review)
        assertEquals("node.pair.remove", f.writes.single().method)
        assertEquals(DeviceNotice.NodeRemoved, f.state.notice)
        val remaining = f.state.inventory!!.entries.getValue(DeviceDemo.MINI)
        assertNotNull(remaining.device)
        assertNull(remaining.node)
        f.session.open(DeviceDetail.Machine(DeviceDemo.MINI))
        assertEquals(Unpair.Device, f.state.action(f.owner))
        f.session.confirm(review)
        assertEquals(1, f.writes.size)
    }

    @Test fun thisDeviceAndUnverifiedConnectionsAreAlwaysProtected() = runBlocking {
        val own = Fixture()
        own.load(DeviceDemo.PHONE)
        assertNull(own.state.action(own.owner))
        for (kind in Unpair.entries) own.session.review(own.state.machine!!, kind)
        assertNull(own.state.review)
        assertTrue(own.writes.isEmpty())
        for (configure in listOf<(DeviceOwner) -> DeviceOwner>(
            { it.copy(self = "") }, { it.copy(self = "missing") },
            { it.copy(self = "e".repeat(64)) }, { it.copy(self = DeviceDemo.PHONE.uppercase()) },
            { it.copy(readOnly = true) }, { it.copy(profiles = emptySet()) },
            { it.copy(grants = it.grants - deviceWriteScopes.keys) },
        )) {
            val f = Fixture(configure = configure)
            f.load()
            assertNotNull(f.state.machine)
            assertNull(f.state.action(f.owner))
            f.session.review(f.state.machine!!, Unpair.Device)
            assertNull(f.state.review)
            assertTrue(f.writes.isEmpty())
        }
    }

    @Test fun aliasesAndSelfClaimsCannotAuthorizeRemoval() = runBlocking {
        for (index in listOf(0, 1)) {
            val f = Fixture()
            f.filter = { read, raw ->
                if (read == DeviceRead.Devices) {
                    val row = raw.getJSONArray("paired").getJSONObject(index)
                    row.put("id", row.remove("deviceId"))
                }
                raw
            }
            f.load()
            assertNotNull(f.state.machine)
            assertNull(f.state.action(f.owner))
        }
        val self = Fixture()
        self.changeDevice { it.put("isSelf", true) }
        self.load()
        assertNull(self.state.action(self.owner))
        val pending = Fixture()
        pending.filter = { read, raw ->
            if (read == DeviceRead.Devices) raw.getJSONArray("pending").getJSONObject(0).put("deviceId", DeviceDemo.LAPTOP)
            raw
        }
        pending.load()
        assertNull(pending.state.action(pending.owner))
    }

    @Test fun scopeBoundNodeOnlyBrowsingNeverFetchesPrivilegedLists() = runBlocking {
        val f = Fixture { it.copy(grants = setOf("node.list", "node.describe", "system-presence")) }
        f.load(DeviceDemo.MINI)
        assertNull(f.state.action(f.owner))
        assertTrue(f.state.inventory!!.requests.isEmpty())
        assertEquals(setOf(DeviceRead.Nodes, DeviceRead.Presence), f.reads.toSet())
        f.session.inspectNode()
        assertNotNull(f.state.report)
        assertEquals(DeviceRead.Describe, f.reads.last())
        assertTrue(f.writes.isEmpty())
        val otherProfile = Fixture { it.copy(profile = "unlisted") }
        otherProfile.load()
        assertTrue(otherProfile.reads.isEmpty())
    }

    @Test fun nodePairAloneNeverEstablishesADifferentAuthenticatedDevice() = runBlocking {
        val f = Fixture()
        f.filter = { method, raw ->
            if (method == DeviceRead.Devices) raw.getJSONArray("paired").remove(3)
            raw
        }
        f.load(DeviceDemo.MINI)
        assertNotNull(f.state.machine?.node)
        assertNotNull(f.state.machine?.nodePair)
        assertNull(f.state.machine?.device)
        assertNull(f.state.action(f.owner))
        f.session.review(f.state.machine!!, Unpair.Node)
        assertNull(f.state.review)
    }

    @Test fun refreshedNodeDescriptionMustStillMatchTheSelectedNode() = runBlocking {
        val f = Fixture()
        f.load(DeviceDemo.MINI)
        f.filter = { method, raw ->
            if (method == DeviceRead.Describe) raw.put("nodeId", DeviceDemo.PHONE)
            raw
        }
        f.session.inspectNode()
        assertTrue(f.state.diagnosticsFailed)
        assertNull(f.state.report)
        assertEquals(DeviceDemo.MINI, f.state.machine?.id)
        assertTrue(f.writes.isEmpty())
    }

    @Test fun optionalFailureDoesNotLeakDetailsOrGrantAccessToMissingRecords() = runBlocking {
        val f = Fixture()
        f.filter = { method, raw ->
            if (method == DeviceRead.Devices) error("excluded-marker")
            raw
        }
        f.load(DeviceDemo.MINI)
        assertEquals(DeviceNotice.Partial, f.state.notice)
        assertNull(f.state.action(f.owner))
        assertNull(f.state.inventory?.devices)
        assertFalse(f.state.toString().contains("excluded-marker"))
        f.filter = { _, _ -> error("excluded-marker") }
        f.session.refresh()
        assertEquals(DeviceNotice.Offline, f.state.notice)
        assertTrue(f.state.stale)
        assertNotNull(f.state.machine)
        assertFalse(f.state.toString().contains("excluded-marker"))
    }

    @Test fun changedReviewFieldsOrAFailedFreshListAbortBeforeSubmission() = runBlocking {
        for (change in listOf<(JSONObject) -> Unit>(
            { it.put("operatorLabel", "Other tablet") }, { it.put("platform", "linux") },
            { it.put("connected", false) }, { it.put("roles", JSONArray().put("node")) },
            { it.put("scopes", JSONArray().put("operator.admin")) }, { it.put("approvedAtMs", 42) },
            { it.put("deviceId", "e".repeat(64)) }, { it.put("displayName", "Bearer hidden") },
            { it.put("profileId", "another") }, { it.put("isSelf", true) },
        )) {
            val f = Fixture()
            f.load()
            val review = f.start()
            f.changeDevice(change)
            f.session.confirm(review)
            assertTrue(f.writes.isEmpty())
            assertEquals(DeviceNotice.Changed, f.state.notice)
            assertNull(f.state.action(f.owner))
            assertNull(f.state.review)
        }
        val failed = Fixture()
        failed.load()
        val review = failed.start()
        failed.filter = { op, raw ->
            if (op == DeviceRead.Nodes) error("private failure details")
            raw
        }
        failed.session.confirm(review)
        assertTrue(failed.writes.isEmpty())
        assertEquals(DeviceNotice.Changed, failed.state.notice)
        assertFalse(failed.state.toString().contains("private failure details"))
    }

    @Test fun replacingTheSelfRecordOrPairingNodeBetweenReadsPreventsSubmission() = runBlocking {
        for (method in listOf(DeviceRead.Devices, DeviceRead.NodePairs, DeviceRead.Nodes)) {
            val f = Fixture()
            f.load(DeviceDemo.MINI)
            val review = f.start()
            f.filter = { read, raw ->
                if (read == method) {
                    val key = if (read == DeviceRead.Nodes) "nodes" else "paired"
                    raw.getJSONArray(key).getJSONObject(0).put("approvedAtMs", 600L)
                }
                raw
            }
            f.session.confirm(review)
            assertTrue(f.writes.isEmpty())
            assertEquals(DeviceNotice.Changed, f.state.notice)
        }
    }

    @Test fun reviewRequiresCurrentRowAndNestedBackExitsOneLayerAtATime() = runBlocking {
        val f = Fixture()
        f.load()
        val previous = f.state.machine!!
        f.session.refresh()
        f.session.review(previous, Unpair.Device)
        assertNull(f.state.review)
        val review = f.start()
        assertTrue(f.session.back())
        assertNull(f.state.review)
        assertNotNull(f.state.machine)
        val second = f.start(checked = false)
        assertFalse(f.state.acknowledged)
        f.session.acknowledge(review, true)
        f.session.confirm(second)
        assertTrue(f.writes.isEmpty())
        assertTrue(f.session.back())
        assertTrue(f.session.back())
        assertFalse(f.session.back())
        val pending = f.state.inventory!!.requests.first()
        f.session.open(DeviceDetail.Pending(pending.key))
        assertNotNull(f.state.request)
        assertNull(f.state.action(f.owner))
        assertTrue(f.session.back())
        f.session.open(DeviceDetail.Gateway)
        assertNull(f.state.action(f.owner))
    }

    @Test fun pauseExpiryAndClosureInvalidateOutstandingReviews() = runBlocking {
        val f = Fixture()
        f.load()
        val old = f.start()
        f.clock += ReviewedDevice.Session.REVIEW_MS + 1L
        f.session.confirm(old)
        assertEquals(DeviceNotice.Expired, f.state.notice)
        val review = f.start()
        f.session.pause()
        f.session.resume()
        f.session.confirm(review)
        assertNull(f.state.review)
        assertTrue(f.writes.isEmpty())
        f.session.refresh()
        val next = f.start()
        f.session.close()
        f.session.resume()
        f.session.confirm(next)
        assertNull(f.state.inventory)
        assertTrue(f.writes.isEmpty())
    }

    @Test fun staleSessionBeforeOrDuringTheFreshReadNeverWrites() = runBlocking {
        for (during in listOf(false, true)) {
            val f = Fixture()
            f.load()
            val review = f.start()
            if (!during) f.active = false
            f.filter = { op, raw ->
                if (op == DeviceRead.Devices) f.active = false
                raw
            }
            f.session.confirm(review)
            assertNull(f.state.inventory)
            assertEquals(DeviceNotice.Access, f.state.notice)
            assertTrue(f.writes.isEmpty())
        }
    }

    @Test fun backDuringPreflightAndLateCompletionsCannotApply() = runBlocking {
        val f = Fixture()
        f.load()
        val review = f.start()
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        f.filter = { read, raw ->
            if (read == DeviceRead.Devices) {
                started.complete(Unit)
                release.await()
            }
            raw
        }
        val confirming = launch { f.session.confirm(review) }
        withTimeout(5_000L) { started.await() }
        f.session.confirm(review)
        assertTrue(f.session.back())
        release.complete(Unit)
        confirming.join()
        assertTrue(f.writes.isEmpty())
        assertNull(f.state.review)
        assertTrue(f.state.stale)
    }

    @Test fun consumptionChecksTheLiveSessionAndCannotEscapeSubmit() = runBlocking {
        for (action in listOf("pause", "switch", "expire", "unused", "close", "back")) {
            val f = Fixture()
            f.load()
            f.send = { request ->
                when (action) {
                    "pause" -> f.session.pause()
                    "switch" -> f.active = false
                    "expire" -> f.clock += 11_000L
                    "close" -> f.session.close()
                    "back" -> f.session.back()
                }
                if (action != "unused") assertThrows(IllegalStateException::class.java) { request.consume() }
                JSONObject().put("ok", true)
            }
            f.session.confirm(f.start())
            assertThrows(IllegalStateException::class.java) { f.writes.single().consume() }
            assertNotEquals(DeviceNotice.DeviceRemoved, f.state.notice)
        }
    }

    @Test fun ambiguousRepliesAndMissingReadbacksNeverSucceedOrReplay() = runBlocking {
        for (reply in listOf(
            JSONObject(), JSONObject().put("ok", false), JSONObject().put("ok", "true"),
            JSONObject().put("deviceId", DeviceDemo.EARLIER).put("ok", true),
            JSONObject().put("removed", false).put("success", true),
            JSONObject().put("ok", true).put("error", "unshown"),
            JSONObject().put("ok", true).put("deliveryUncertain", true),
            JSONObject().put("ok", true), // Even a positive receipt needs a matching fresh list.
        )) {
            val f = Fixture()
            f.load()
            val review = f.start()
            f.send = { operation ->
                val body = operation.consume()
                assertEquals(1, body.length())
                assertEquals(DeviceDemo.LAPTOP, body.getString("deviceId"))
                assertThrows(IllegalStateException::class.java) { operation.consume() }
                reply
            }
            f.session.confirm(review)
            assertEquals(DeviceNotice.Uncertain, f.state.notice)
            assertTrue(f.state.stale)
            f.session.refresh()
            assertNull(f.state.action(f.owner))
            f.session.confirm(review)
            assertEquals(1, f.writes.size)
        }
        val f = Fixture()
        f.load()
        f.filter = { op, raw ->
            if (f.writes.isNotEmpty() && op == DeviceRead.Devices) raw.put("truncated", true)
            raw
        }
        f.session.confirm(f.start())
        assertEquals(DeviceNotice.Uncertain, f.state.notice)
        assertEquals(1, f.writes.size)
    }

    @Test fun evenAnAbsentTargetNeedsAClearReceiptAndAnIntactSelfRecord() = runBlocking {
        for (scenario in listOf("no reply", "conflict", "wrong id", "missing self", "late reply")) {
            val f = Fixture()
            f.load()
            val review = f.start()
            f.send = { request ->
                val positive = f.sample.link.submit(request)
                when (scenario) {
                    "no reply" -> error("connection interrupted")
                    "conflict" -> positive.put("result", JSONObject().put("success", false))
                    "wrong id" -> positive.put("deviceId", DeviceDemo.MINI)
                    "late reply" -> {
                        f.session.pause()
                        positive
                    }
                    else -> positive
                }
            }
            f.filter = { method, raw ->
                if (scenario == "missing self" && method == DeviceRead.Devices && f.writes.isNotEmpty()) {
                    raw.getJSONArray("paired").remove(0)
                }
                raw
            }
            f.session.confirm(review)
            assertEquals(scenario, DeviceNotice.Uncertain, f.state.notice)
            assertNull(f.state.review)
            f.session.resume()
            f.session.confirm(review)
            assertEquals(1, f.writes.size)
        }
    }

    @Test fun slowFreshReadAndChangedAccountCancelBeforeDispatch() = runBlocking {
        val f = Fixture()
        f.load()
        val review = f.start()
        f.filter = { method, raw ->
            if (method == DeviceRead.Devices) f.clock += 15_001L
            raw
        }
        f.session.confirm(review)
        assertEquals(DeviceNotice.Changed, f.state.notice)
        assertTrue(f.writes.isEmpty())
        f.filter = { method, raw ->
            if (method == DeviceRead.Presence) raw.put("accountId", "other")
            raw
        }
        f.session.refresh()
        assertNull(f.state.inventory)
        assertEquals(DeviceNotice.Access, f.state.notice)
        assertTrue(f.writes.isEmpty())
    }

    @Test fun interruptedSubmitCountsAsUncertainEvenIfTheHostConsumedTheRequest() = runBlocking {
        val f = Fixture()
        f.load()
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        f.send = {
            it.consume()
            started.complete(Unit)
            release.await()
            JSONObject().put("ok", true)
        }
        val review = f.start()
        val job = launch { f.session.confirm(review) }
        withTimeout(5_000L) { started.await() }
        f.session.confirm(review)
        job.cancelAndJoin()
        assertEquals(DeviceNotice.Uncertain, f.state.notice)
        assertEquals(1, f.writes.size)
        assertNull(f.state.review)
        assertNull(f.state.action(f.owner))
    }
}
