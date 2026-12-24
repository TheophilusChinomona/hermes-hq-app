package com.hqbot.android.about

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AboutContentTest {
    @Test
    fun hostRoutesAreExactAndUnknownDestinationsDoNotFallThrough() {
        assertEquals(AboutSection.WhatsNew, AboutSection.fromRoute("whats-new"))
        assertEquals(AboutSection.Privacy, AboutSection.fromRoute("privacy"))
        assertEquals(AboutSection.Licenses, AboutSection.fromRoute("licenses"))
        for (unknown in listOf("", "about", "Privacy", "licenses/text", "privacy?demo=false")) {
            assertNull(AboutSection.fromRoute(unknown))
        }
    }

    @Test
    fun buildLabelsUseOnlyTheSuppliedValues() {
        assertEquals("Version lab.3 · Build local-7", buildDetails(" lab.3 ", "local-7 "))
        assertEquals("Version lab.3", buildDetails("lab.3", " "))
        assertEquals("Build local-7", buildDetails("", "local-7"))
        assertEquals("", buildDetails(" ", ""))
        assertEquals("Unpublished development build", DEVELOPMENT_LABEL)
    }

    @Test
    fun initialHighlightsCoverTheAndroidWorkflows() {
        val highlights = Highlight.entries.joinToString(" ") { it.title + " " + it.detail }
        for (term in listOf("gateway", "sample workspace", "chat", "tasks", "groups",
            "Files", "Tiles", "calls", "search", "pins")) {
            assertTrue(term, highlights.contains(term, ignoreCase = true))
        }
    }

    @Test
    fun localSearchMatchesLiteralWordsAcrossFieldsInEitherOrder() {
        assertFalse(AboutQuery("  \n  ").active)
        assertTrue(AboutQuery("").matches("Aster"))
        val query = AboutQuery("  PRoJeCT\t [abc]   ")
        assertTrue(query.matches("Sample [abc]", "Side project"))
        assertFalse(query.matches("Sample a", "Side project"))
        assertFalse(query.matches("Sample [abc]"))
        assertTrue(connectedPrivacy.any { AboutQuery("connect attachments").matches(it, "When you connect") })
        assertTrue(devicePrivacy.any { AboutQuery("permissions").matches(it, "On this device") })
    }

    @Test
    fun onlyAnExactLicenseAndOfficialAddressCanOfferAReview() {
        val official = OfficialPage.Apache.url
        assertEquals(OfficialPage.Apache, OfficialPage.forLicense("Apache-2.0", official))
        assertEquals(OfficialPage.Mit, OfficialPage.forLicense("MIT", OfficialPage.Mit.url))
        assertNull(OfficialPage.forLicense("MIT", official))
        assertNull(OfficialPage.forLicense("", OfficialPage.Privacy.url))
        for (address in listOf(null, "", " $official", "$official#other", "$official?project=sample",
            "http://www.apache.org/licenses/LICENSE-2.0", "https://www.apache.org.example.com/licenses/LICENSE-2.0",
            "https://example.org/library", "file:///example.txt", "content://example/sample")) {
            assertNull(OfficialPage.forLicense("Apache-2.0", address))
        }
    }

    @Test
    fun externalHandoffRequiresTheSameReviewedPageOutsideTheDemo() {
        for (page in OfficialPage.entries) {
            val other = OfficialPage.entries.first { it != page }
            assertNull(page.confirmedUrl(null, demo = false))
            assertNull(page.confirmedUrl(other, demo = false))
            assertNull(page.confirmedUrl(page, demo = true))
            assertEquals(page.url, page.confirmedUrl(page, demo = false))
        }
    }
}
