package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class BrowserAutofillTest {
    private val page = FillPage("gateway", "studio", "tab", "load", "web-profile", "https://studio.example.test/sign-in")
    private val permit = DocumentFill()

    @Test fun noFormFillWithoutApprovalOrAfterAnExpiry() {
        assertFalse(permit.permits(page, page.address, 500L))
        assertTrue(permit.start(page, page, 500L))
        assertTrue(permit.permits(page, page.address, 60499L))
        assertFalse(permit.permits(page, page.address, 60500L))
        assertFalse(permit.permits(page, page.address, 501L))
    }

    @Test fun focusAndSessionSwitchesRetireTheGrantEvenIfTheAddressIsTheSame() {
        for (next in listOf(page.copy(account = "other"), page.copy(chat = "other"), page.copy(tab = "other"),
            page.copy(profile = "replaced"), page.copy(load = "reload"), page.copy(address = page.address + "/new"), null)) {
            assertTrue(permit.start(page, page, 10L))
            assertFalse(permit.permits(next, page.address, 11L))
            assertFalse(permit.permits(page, page.address, 12L))
            assertFalse(permit.start(page, next, 15L))
        }
    }

    @Test fun rejectsDocumentChangesEvenBeforePageCallbacksReachCompose() {
        assertTrue(permit.start(page, page, 100L))
        assertFalse(permit.permits(page, "https://elsewhere.example.test/", 103L))
        assertFalse(permit.permits(page, page.address, 104L))
        assertTrue(permit.start(page, page, 105L))
        permit.stop()
        assertFalse(permit.permits(page, page.address, 106L))
    }

    @Test fun onlyReviewedHttpsWebProfilesAreEligible() {
        for (invalid in listOf(page.copy(profile = ""), page.copy(address = "http://dev.example.test/"),
            page.copy(address = "https://name@other.example.test/"), page.copy(address = "file:///fixture"))) {
            assertFalse(permit.start(invalid, invalid, 100L))
        }
        assertEquals("https://studio.example.test", page.site)
        assertFalse(page.toString().contains("sign-in"))
    }
}
