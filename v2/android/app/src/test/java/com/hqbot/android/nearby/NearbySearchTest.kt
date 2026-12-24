package com.hqbot.android.nearby

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NearbySearchTest {
    private class FakeNsd(override val supportsUpdates: Boolean = true) : NearbyNsd<String> {
        var starts = 0
        var stops = 0
        var startError: RuntimeException? = null
        var resolveError: RuntimeException? = null
        val listeners = linkedMapOf<String, (NearbyGateway?) -> Unit>()
        val cancellations = mutableListOf<String>()

        override fun start(search: NearbySearch<String>) {
            starts++
            startError?.let { throw it }
        }

        override fun stop() {
            stops++
        }

        override fun resolve(service: String, publish: (NearbyGateway?) -> Unit): () -> Unit {
            resolveError?.let { throw it }
            listeners[service] = publish
            // Retain a callback deliberately to simulate a late Android delivery.
            return { cancellations.add(service) }
        }
    }

    private class Fixture(updates: Boolean = true) {
        val nsd = FakeNsd(updates)
        val states = mutableListOf<NearbyState>()
        var current = true
        val search = NearbySearch(nsd, { current }) { states.add(it) }
        fun found(service: String, id: NearbyId = NearbyId(service)) = search.found(OPENCLAW_SERVICE, id, service)
        fun lost(id: NearbyId) = search.lost(OPENCLAW_SERVICE, id)
        fun publish(service: String, gateway: NearbyGateway?) = nsd.listeners.getValue(service)(gateway)
    }

    private fun gateway(name: String, host: String = "studio.local") = NearbyGateway.parse(
        OPENCLAW_SERVICE, name, mapOf("lanHost" to host.encodeToByteArray(), "gatewayTls" to byteArrayOf(49)),
    )!!

    @Test fun browseStartsOnlyOnceAndNeverResolvesAnotherServiceType() {
        val f = Fixture()
        f.found("early")
        assertTrue(f.nsd.listeners.isEmpty())
        assertEquals(0, f.nsd.starts)
        f.search.start()
        f.search.start()
        f.search.found("_other._tcp", NearbyId("other"), "other")
        f.found("one")
        f.found("duplicate", NearbyId("one"))
        f.found("invalid", NearbyId(""))
        assertEquals(1, f.nsd.starts)
        assertEquals(listOf("one"), f.nsd.listeners.keys.toList())
        f.search.close()
        f.search.start()
        assertEquals(1, f.nsd.starts)
    }

    @Test fun keepsDistinctNetworksAndDeduplicatesCanonicalDestinations() {
        val f = Fixture()
        val first = NearbyId("Shared", 1L)
        val second = NearbyId("Shared", 2L)
        f.search.start()
        f.found("one", first)
        f.found("two", second)
        f.found("three")
        f.publish("one", gateway("Willow"))
        f.publish("two", gateway("Maple", "STUDIO.local."))
        f.publish("three", gateway("ash", "ash.local"))
        assertEquals(listOf("ash", "Maple"), f.states.last().gateways.map { it.name })
        f.lost(second)
        assertEquals(listOf("ash", "Willow"), f.states.last().gateways.map { it.name })
        f.publish("two", gateway("late"))
        f.publish("one", null)
        assertEquals(listOf("ash"), f.states.last().gateways.map { it.name })
        f.search.close()
        assertEquals(listOf("one", "three", "two"), f.nsd.cancellations.sorted())
    }

    @Test fun lossAndRediscoveryCannotReviveAnOldResolution() {
        val f = Fixture()
        val id = NearbyId("same")
        f.search.start()
        f.found("first", id)
        f.lost(id)
        f.found("second", id)
        f.publish("second", gateway("Current"))
        f.publish("first", gateway("Stale"))
        assertEquals("Current", f.states.single().gateways.single().name)
        f.search.close()
        f.search.close()
        assertEquals(listOf("first", "second"), f.nsd.cancellations)
        assertEquals(1, f.nsd.stops)
    }

    @Test fun olderAndroidSerializesAndSkipsLostQueuedServices() {
        val f = Fixture(updates = false)
        f.search.start()
        f.found("first")
        f.found("lost")
        f.found("third")
        f.found("fourth")
        f.lost(NearbyId("lost"))
        f.lost(NearbyId("first"))
        assertEquals(listOf("first"), f.nsd.listeners.keys.toList())
        f.publish("first", gateway("Old"))
        assertTrue(f.states.isEmpty())
        assertEquals(listOf("first", "third"), f.nsd.listeners.keys.toList())
        f.publish("third", null)
        f.publish("fourth", gateway("Last"))
        assertEquals("Last", f.states.last().gateways.single().name)
        f.search.finish()
        assertEquals(NearbyStatus.Finished, f.states.last().status)
        assertEquals(1, f.nsd.stops)
    }

    @Test fun disposingALostLegacyResolveDetachesAndDoesNotStartQueuedWork() {
        val f = Fixture(updates = false)
        f.search.start()
        f.found("first")
        f.found("second")
        f.lost(NearbyId("first"))
        f.search.close()
        f.publish("first", gateway("Stale"))
        assertEquals(listOf("first"), f.nsd.cancellations)
        assertEquals(listOf("first"), f.nsd.listeners.keys.toList())
        assertTrue(f.states.isEmpty())
    }

    @Test fun deadlineStopsOnceRetainsOnlyReviewedCandidatesAndIgnoresLateEvents() {
        val f = Fixture()
        assertTrue(NEARBY_TIMEOUT_MS in 1L..15_000L)
        f.search.start()
        f.found("known")
        f.found("pending")
        f.publish("known", gateway("Known"))
        f.search.finish()
        f.publish("pending", gateway("Late"))
        f.lost(NearbyId("known"))
        f.search.finish(NearbyStatus.Unavailable)
        f.search.close()
        assertEquals(1, f.nsd.stops)
        assertEquals(listOf("known", "pending"), f.nsd.cancellations)
        assertEquals(listOf(NearbyStatus.Searching, NearbyStatus.Finished), f.states.map { it.status })
        assertEquals("Known", f.states.last().gateways.single().name)
    }

    @Test fun anInvalidOpeningCannotRestartWhenAnAccountReturns() {
        val f = Fixture()
        f.current = false
        f.search.start()
        f.current = true
        f.search.start()
        assertEquals(0, f.nsd.starts)
        assertTrue(f.states.isEmpty())
    }

    @Test fun accountChangesPreventAllFurtherDeliveryAndSelection() {
        val f = Fixture()
        f.search.start()
        f.found("one")
        f.publish("one", gateway("Original"))
        val snapshot = f.states.single()
        f.current = false
        f.publish("one", gateway("Late"))
        f.found("other")
        assertEquals(1, f.nsd.stops)
        assertEquals(listOf("one"), f.nsd.cancellations)
        assertEquals(1, f.states.size)
        assertFalse(snapshot.review(snapshot.gateways.single(), { f.current }) { error("stale") })
    }

    @Test fun failuresDisposeAndReportOnlySafeStatus() {
        for (denied in listOf(true, false)) {
            for (duringStart in listOf(true, false)) {
                val f = Fixture()
                val error = if (denied) SecurityException("redacted") else IllegalStateException("redacted")
                if (duringStart) f.nsd.startError = error else f.nsd.resolveError = error
                f.search.start()
                f.found("one")
                assertEquals(if (denied) NearbyStatus.Denied else NearbyStatus.Unavailable, f.states.single().status)
                assertTrue(f.states.single().gateways.isEmpty())
                assertEquals(1, f.nsd.stops)
            }
        }
    }

    @Test fun resolutionFailureIsReportedUnlessAnotherGatewayIsAvailable() {
        for (hasAlternative in listOf(false, true)) {
            val f = Fixture()
            f.search.start()
            f.found("unresolved")
            f.search.noteResolutionFailure()
            f.publish("unresolved", null)
            if (hasAlternative) {
                f.found("alternative")
                f.publish("alternative", gateway("Alternative"))
            }
            f.search.finish()
            val end = f.states.last()
            assertEquals(if (hasAlternative) NearbyStatus.Finished else NearbyStatus.Unavailable, end.status)
            assertEquals(hasAlternative, end.gateways.isNotEmpty())
            assertEquals(1, f.nsd.stops)
        }
    }

    @Test fun resourceUseIsBoundedEvenWithChurn() {
        val f = Fixture()
        f.search.start()
        repeat(100) { f.found("service$it") }
        assertEquals(MAX_NEARBY_SERVICES, f.nsd.listeners.size)
        repeat(MAX_NEARBY_SERVICES) { f.lost(NearbyId("service$it")) }
        repeat(100) {
            f.found("new$it")
            f.lost(NearbyId("new$it"))
        }
        assertEquals(MAX_NEARBY_SERVICES * 2, f.nsd.listeners.size)
        f.search.close()
        assertEquals(f.nsd.listeners.size, f.nsd.cancellations.size)
    }

    @Test fun demoIsOfflineAndOnlyItsCurrentTlsRowCanBeReviewed() {
        val demo = nearbyDemo()
        val secure = demo.gateways.first()
        val unencrypted = demo.gateways.last()
        assertEquals(NearbyStatus.Demo, demo.status)
        assertNull(unencrypted.reviewAddress)
        val selections = mutableListOf<String>()
        assertFalse(demo.review(unencrypted, { true }, selections::add))
        assertFalse(demo.review(nearbyDemo().gateways.first(), { true }, selections::add))
        assertFalse(demo.review(secure, { false }, selections::add))
        assertTrue(selections.isEmpty())
        assertTrue(demo.review(secure, { true }, selections::add))
        assertEquals(listOf("wss://maple-demo.local:18789"), selections)
        assertFalse(demo.review(secure, { true }) { false })
    }
}
