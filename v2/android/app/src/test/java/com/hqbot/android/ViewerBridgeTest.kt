package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class ViewerBridgeTest {
    private fun packet() = obj("running" to true, "path" to "/api/display/ws",
        "ticket" to "one time + & ?", "viewer_id" to "display-owner", "profile" to "ivy")

    @Test fun observationBindsOnlyDisplayTicketToSameGatewayAndLeaseToExactViewer() {
        val display = DisplayGrant.read(packet(), "ivy")
        assertTrue(display.hash.matches(Regex("[0-9a-f]{12}")))
        val http = GatewayHttp("https://test.example/hq", obj("token" to "fictional")) {}
        val request = http.displayRequest(display)
        assertEquals("/hq/api/display/ws", request.url.encodedPath)
        assertEquals(setOf("display_ticket"), request.url.queryParameterNames)
        assertEquals("one time + & ?", request.url.queryParameter("display_ticket"))
        assertNull(request.header("Authorization"))
        assertEquals(2, display.lease("ivy").length())
        assertEquals("display-owner", display.lease("ivy").text("viewer_id"))
        assertEquals("ivy", display.lease("ivy").text("profile"))
        http.retire()
        assertThrows(kotlinx.coroutines.CancellationException::class.java) { http.displayRequest(display) }
    }

    @Test fun invalidObservationDoesNotProduceAViewer() {
        for ((field, invalid) in listOf("viewer_id" to "", "ticket" to 1, "ticket" to " ", "ticket" to "x".repeat(8193),
            "path" to "/api/display/ws?wrong", "running" to "true", "running" to false, "profile" to "wren")) {
            assertThrows(GatewayError::class.java) { DisplayGrant.read(packet().put(field, invalid), "ivy") }
        }
    }

    @Test fun browserRouteIsRestrictedToDiscoveryAndViewing() {
        for (plugin in listOf("dispatch", "hermes-hq")) {
            val root = "/api/plugins/$plugin-browser"
            val screen = "$root/sessions/" + "b".repeat(24) + "/watch"
            assertTrue(browserStreamPath("$root/activity"))
            assertTrue(browserStreamPath(screen))
            for (wrong in listOf("$root", "$root/sessions/b/watch", "$screen?profile=ivy", "$screen/extra",
                "$root/activity#session", "$root/health", "/api/display/ws", "$root/terminal")) assertFalse(browserStreamPath(wrong))
        }
    }
}
