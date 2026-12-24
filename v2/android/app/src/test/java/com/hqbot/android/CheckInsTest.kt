package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CheckInsTest {
    @Test fun pluginVersionAndValidationMatchDesktop() {
        assertFalse(supportsChecks("0.6.0-beta.5"))
        assertTrue(supportsChecks("0.6.0"))
        assertTrue(supportsChecks("v0.8.0-beta.10+build.2", "0.8.0-beta.3"))
        assertFalse(supportsChecks("0.8.0-beta.1", "0.8.0"))
        assertFalse(supportsChecks("dev"))
        assertFalse(supportsChecks("0.8"))
        val profiles = listOf("default", "ivy", "wren")
        assertTrue(checkOptions.getValue("watch_bots").valid(listOf("ivy"), profiles))
        assertFalse(checkOptions.getValue("watch_bots").valid(listOf("default"), profiles))
        assertFalse(checkOptions.getValue("watch_bots").valid(listOf("ivy", "ivy"), profiles))
        assertFalse(checkOptions.getValue("watch_bots").valid(listOf("other"), profiles))
        assertTrue(checkOptions.getValue("checkin_time").valid("08:45", profiles))
        assertFalse(checkOptions.getValue("checkin_time").valid("23:68", profiles))
        assertFalse(checkOptions.getValue("checkin_time").valid("8:45", profiles))
        assertFalse(checkOptions.getValue("daily_message_budget").valid(11, profiles))
        assertFalse(checkOptions.getValue("enabled").valid("false", profiles))
        assertFalse(checkOptions.getValue("watch_all_bots").available("0.8.0", "ivy"))
    }

    @Test fun explicitTeamsOverrideAllBotsAndExcludeTheOwner() {
        val members = listOf("default", "ivy")
        val option = checkOptions.getValue("watch_bots")
        assertTrue(option.available("0.8.0", "ivy"))
        assertTrue(option.valid(listOf("default"), members, "ivy"))
        assertFalse(option.valid(listOf("ivy"), members, "ivy"))
        val many = (1..13).map { "member-$it" }
        assertFalse(option.valid(many, many))
        assertTrue(option.valid(many.take(12), many))
        assertFalse(option.valid(listOf("a".repeat(61)), listOf("a".repeat(61))))
        assertEquals(checkInTeamNote("default", true, listOf("ivy")), checkInTeamNote("default", false, listOf("ivy")))
        assertTrue("All other Bots" in checkInTeamNote("default", true, emptyList()))
        assertTrue("Only this Bot" in checkInTeamNote("ivy", true, emptyList()))
    }

    @Test fun concurrentTeamChangesAndWrongOwnerReportsRequireFreshReview() = runTest {
        val demo = DemoGateway("default", SampleWorkspace(), this) {}
        var echoed = "default"
        var all = true
        var submissions = 0
        val api = object : HqApi by demo {
            override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
                if (method != "GET") submissions++
                return obj("version" to "0.8.0", "profile" to echoed, "settings" to obj("watch_all_bots" to all))
            }
        }
        val service = CheckIns(api)
        val original = service.read()
        all = false
        assertTrue(runCatching { service.change(original, mapOf("watch_bots" to listOf("ivy"))) }.isFailure)
        echoed = "ivy"
        assertTrue(runCatching { service.read() }.isFailure)
        assertEquals(0, submissions)
    }

    @Test fun statusFallbackAndSuggestionsAreFiltered() {
        val report = CheckReport.parse(obj("version" to "0.6.0", "settings" to obj("brief_hour" to 7, "daily_brief_enabled" to false),
            "brief_job" to "degraded", "pending_offers" to JSONArray(listOf(
                obj("id" to "one", "title" to "Hidden", "delivered_to" to "ideas"),
                obj("id" to "bad/path", "title" to "Not a handle"),
                obj("id" to "three", "title" to "Offered"),
                obj("id" to "three", "title" to "Duplicate")
            )), "loops" to JSONArray(listOf(obj("id" to "two", "title" to "Overdue", "tier" to 2)))))
        assertEquals(listOf("Overdue", "Offered"), report.items.map(CheckItem::title))
        assertEquals("07:00", report.settings["checkin_time"])
        assertEquals(false, report.settings["morning_checkin"])
        assertEquals("checkin_time", report.retry)
    }

    @Test fun staleSettingsOrOffersDoNotOverwriteChanges() = runTest {
        val service = CheckIns(DemoGateway("default", SampleWorkspace(), this) {})
        val first = service.read()
        val second = service.change(first, mapOf("checkin_time" to "09:30", "watch_bots" to listOf("ivy")))
        assertEquals("09:30", second.settings["checkin_time"])
        assertEquals(listOf("ivy"), second.settings["watch_bots"])
        assertEquals(409, (runCatching { service.change(first, mapOf("checkin_time" to "08:30")) }.exceptionOrNull() as GatewayError).code)
        val sensitive = first.items.single { it.draft }
        assertTrue(runCatching { service.respond(sensitive, true) }.isFailure)
        assertEquals(3, service.read().items.size)
        assertEquals(2, service.respond(sensitive, false).items.size)
        assertEquals(409, (runCatching { service.respond(sensitive, false) }.exceptionOrNull() as GatewayError).code)
        val paused = service.change(second, mapOf("paused_until" to "tomorrow"))
        assertTrue(paused.paused)
        assertFalse(service.change(paused, mapOf("paused_until" to "")).paused)
        assertEquals(2, service.runNow().history.size)
    }

    @Test fun unsupportedVersionAndForbiddenOptionsProduceNoSubmission() = runTest {
        val demo = DemoGateway("ivy", SampleWorkspace(), this) {}
        var writes = 0
        val api = object : HqApi by demo {
            override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
                if (method != "GET") writes++
                if (path.endsWith("overview")) throw statusError(404)
                return obj("version" to "0.7.0", "settings" to obj("enabled" to true))
            }
        }
        val service = CheckIns(api)
        val page = service.read()
        for ((key, value) in listOf("watch_all_bots" to true, "paused_until" to "tomorrow", "finds_go_to" to "page",
            "gbrain_enabled" to true, "checkin_time" to "99:00", "extra" to false)) {
            assertTrue(runCatching { service.change(page, mapOf(key to value)) }.isFailure)
        }
        assertEquals(0, writes)
    }
}
