package com.hqbot.android.services

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class EnvironmentReviewTest {
    private fun metadata(name: String = "STUDIO_PORT", vararg attributes: Pair<String, Any?>): EnvironmentKey {
        val row = obj("category" to "setting", "is_set" to true, "is_password" to false)
        for ((k, v) in attributes) row.put(k, v)
        return environment(obj(name to row)).single()
    }

    @Test fun onlyPlainNumericSettingsGetNumberEntry() {
        val port = metadata()
        assertTrue(port.number)
        assertTrue(port.validValue("31577"))
        for (bad in listOf("0", "65536", "23.7", "2e3", "100\n", "not a port")) assertFalse(port.validValue(bad))
        assertTrue(metadata("STUDIO_DELAY").validValue("0.25"))
        assertFalse(metadata("STUDIO_DELAY").validValue("NaN"))
        assertFalse(metadata("STUDIO_API_KEY_LIMIT").number)
        assertFalse(metadata("STUDIO_PORT", "is_password" to true).number)
        assertFalse(metadata("STUDIO_PORT", "category" to "provider").number)
        assertFalse(environment(obj("STUDIO_PORT" to obj("category" to "setting", "is_set" to true))).single().number)
    }

    @Test fun sharedInheritedHostAndChannelValuesDoNotOfferDisplay() {
        assertTrue(metadata().mayShow)
        for (flag in listOf("managed", "locked", "read_only", "channel_managed", "shared", "inherited"))
            assertFalse(metadata("STUDIO_PORT", flag to true).mayShow)
        assertFalse(metadata("STUDIO_PORT", "is_set" to false).mayShow)
        assertFalse(metadata("HERMES_GATEWAY_PORT").mayShow)
        assertFalse(metadata("JAVA_TOOL_OPTIONS").mayShow)
        assertFalse(metadata("COMPOSIO_API_KEY").mayShow)
    }

    @Test fun changesToMaskedMetadataInvalidateTheReviewWithoutShowingTheHint() {
        val first = metadata("STUDIO_PORT", "redacted_value" to "fiction-one")
        assertNotEquals(first, metadata("STUDIO_PORT", "redacted_value" to "fiction-two"))
        assertFalse(first.toString().contains("fiction"))
        assertNotEquals(first, metadata("STUDIO_PORT", "redacted_value" to "fiction-one", "revision" to "2"))
    }

    @Test fun approvedResponseIsTransientAndBoundToTheReviewedNameAndType() {
        val port = metadata()
        val response = obj("key" to port.key, "value" to "31577")
        val value = PrivateSetting.take(port, response)
        assertFalse(response.has("value"))
        assertFalse(value.toString().contains("31577"))
        value.clear()
        for (invalid in listOf(obj("key" to "OTHER", "value" to "123"),
            obj("ok" to false, "value" to "5432"), obj("value" to 1234), obj("value" to "abc"))) {
            refused { PrivateSetting.take(port, invalid) }
            assertFalse(invalid.has("value"))
        }
    }

    @Test fun generalServiceRequestsCannotOpenThePrivateDeviceReview() = runBlocking {
        val api = ServiceStub()
        val service = ServiceGateway({ api }, "default")
        refused { service.request("/api/env/reveal", "POST", obj("key" to "STUDIO_PORT")) }
        assertTrue(api.calls.isEmpty())
    }
}
