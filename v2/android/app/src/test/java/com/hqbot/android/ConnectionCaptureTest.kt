package com.hqbot.android

import java.util.Base64
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ConnectionCaptureTest {
    @Test fun replacingALongerSelectionStillReviewsPairingDataAndCredentials() {
        val old = "https://studio.example.test/" + "path".repeat(80)
        assertTrue(reviewAddressEdit(old, "https://example.test?access_token=fiction"))
        assertTrue(reviewAddressEdit(old, "wss://user:pass@example.test"))
        assertTrue(reviewAddressEdit(old, code()))
        assertTrue(reviewAddressEdit(old, "Gateway on https://studio.example.test"))
        assertFalse(reviewAddressEdit(old, "studio.example.test"))
        assertFalse(reviewAddressEdit("test", "tests"))
        assertFalse(reviewAddressEdit("test", ""))
    }
    private val first = "wss://studio.example.com/gateway/"
    private val secret = "fictional-setup-secret"
    private fun code(address: String = first, expire: Long? = null): String {
        val json = obj("url" to address, "bootstrapToken" to secret, "expiresAtMs" to expire)
        return Base64.getUrlEncoder().withoutPadding().encodeToString(json.toString().toByteArray())
    }
    private fun reject(value: String) {
        val error = assertThrows(GatewayError::class.java) { captureGateway(value, false) }
        assertFalse(error.notice().contains(secret))
    }

    @Test fun pasteExtractsOnlyTheGatewayFromAWholeMessage() {
        assertEquals("https://gallery.example.com:9320",
            pastedAddress("Sign in at <https://gallery.example.com:9320/api/status>. Check your phone.", false))
        assertEquals("https://gallery.studio.ts.net:8010",
            pastedAddress("Use gallery.studio.ts.net:8010 on your private network.", false))
        assertEquals("https://gallery.example.com",
            pastedAddress("Open hermes://connect?url=https%3A%2F%2Fgallery.example.com.", false))
        assertEquals("wss://studio.example.com/gateway/", pastedAddress("https://studio.example.com/gateway/", true))
    }

    @Test fun plainAddressesDoNotConnectOrProvideACredential() {
        val input = captureGateway("https://example.com:443/", false)
        assertEquals("https://example.com", input.address)
        assertFalse(input.openClaw)
        assertNull(input.review)
        val other = captureGateway("wss://[::1]:18789", false)
        assertTrue(other.openClaw)
        assertEquals("wss://[::1]:18789", other.address)
        assertNull(other.review)
    }

    @Test fun noTokenOrPrivateKeyIsUsedAsAnAddress() {
        listOf("", "mytoken", "eyJtest.sample.signature", "https://alice:$secret@example.com",
            "opaque-token-$secret", "https://example.com?token=$secret", "http://example.com",
            "https://example.com/#$secret", "x".repeat(16_385),
            """{"url":"$first","privateKey":"$secret","token":"example"}""").forEach(::reject)
    }

    @Test fun reviewHasOneGatewayAndNeverEchoesTheCredential() {
        val input = captureGateway("Gateway setup\nSetup code: oc-pair://" + code() + "\nSee https://example.org", false)
        val review = checkNotNull(input.review)
        assertTrue(input.openClaw && review.temporary)
        assertEquals(first, review.address)
        assertEquals(first, input.address)
        assertFalse(review.toString().contains(secret))
        assertFalse(input.toString().contains(secret))
        val original = review.credentials()
        assertEquals(secret, original.remove("bootstrapToken"))
        assertEquals(secret, review.credentials().getString("bootstrapToken"))
    }

    @Test fun twoDifferentCodesOrAnExpiredCodeCannotFallBackToTheNearbyLink() {
        reject("Setup code: " + code() + " or " + code("wss://other.example.com") + " https://example.com")
        reject("Setup code: " + code(expire = 2L) + " https://example.com")
        reject("Setup code: not-valid https://example.com")
        reject("""{"setupCode":"${code()}","token":"$secret"}""")
        reject("""{"url":"$first","token":"$secret","password":"other"}""")
    }

    @Test fun expiryIsRecheckedAtConfirmationUsingTheEarlierOfTheTwoValues() {
        val deadline = timeNow() + 30_000L
        for (outerFirst in listOf(true, false)) {
            val payload = code(expire = if (outerFirst) deadline + 2_000L else deadline)
            val envelope = JSONObject().put("setupCode", payload).put("access", "limited")
                .put("expiresAtMs", if (outerFirst) deadline else deadline + 2_000L)
            val review = parseSetupCode(envelope.toString())
            assertTrue(review.limited)
            assertEquals(secret, review.credentials(deadline - 1).getString("bootstrapToken"))
            assertThrows(GatewayError::class.java) { review.credentials(deadline) }
        }
    }

    @Test fun encodedSecretsAreDecodedOnceAndKeptOutOfTheReviewAddress() {
        val input = captureGateway("openclaw://gateway?host=studio.example.com&port=18789&tls=true&token=demo+%252B%3D", false)
        assertEquals("wss://studio.example.com:18789", input.address)
        assertEquals("demo+%2B=", input.review!!.credentials().getString("token"))
        assertFalse(input.review.temporary)
        val password = parseSetupCode("""{"host":"[::1]","tls":true,"password":" sample "}""")
        assertEquals("wss://[::1]:18789", password.address)
        assertEquals(" sample ", password.credentials().getString("password"))
    }

    @Test fun malformedDeepLinksCannotSwitchGatewaysOrGrantOtherAccess() {
        val prefix = "openclaw://gateway?host=example.com&tls=1&token=$secret"
        listOf("&host=other.example.com", "&deviceToken=$secret", "&port=65536", "&port=0",
            "&tls=1", "&token=another", "&redirectUri=other", "&password=secret").forEach { reject(prefix + it) }
        reject("openclaw://gateway?host=example.com&tls=false&password=$secret")
        reject("openclaw://gateway?host=example.com%40other.net&tls=1&token=$secret")
        reject("""{"url":"http://example.com","bootstrapToken":"$secret"}""")
        reject("""{"url":"$first","host":"other.example.com","token":"$secret"}""")
        reject("""{"host":"example.com","tls":true,"password":"$secret","expiresAtMs":"1"}""")
    }
}
