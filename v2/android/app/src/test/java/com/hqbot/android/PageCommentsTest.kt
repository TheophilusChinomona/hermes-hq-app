package com.hqbot.android

import org.jsoup.Jsoup
import org.junit.Assert.*
import org.junit.Test

class PageCommentsTest {
    private fun read(input: String) = requireNotNull(PageComments.prepare(GeneratedPage.read(input.toByteArray())))

    @Test fun sameWordsInDifferentRowsHaveDifferentSelectors() {
        val picks = read("<table><tr><th>First</th></tr><tr><td>Paper</td></tr><tr><td>Paper</td></tr></table>")
        val cells = Jsoup.parse(picks.html).select("td a")
        val first = requireNotNull(picks.choose(cells[0].attr("href"), true, true))
        val second = requireNotNull(picks.choose(cells[1].attr("href"), true, true))
        assertEquals("Cell", first.kind)
        assertEquals(first.words, second.words)
        assertNotEquals(first.location, second.location)
        assertTrue(second.location.endsWith("tr:nth-child(3) > td:nth-child(1)"))
    }

    @Test fun theSelectionIsNotSuppliedByThePage() {
        val picks = read("<a href='hq-comment://pick/333'>Proof</a><script>other()</script>" +
            "<p onclick='send()'>A short <b>note</b> for you.</p>")
        val doc = Jsoup.parse(picks.html)
        assertTrue(doc.select("script,[onclick],[href*=333]").isEmpty())
        val links = doc.select("p a").map { it.attr("href") }.distinct()
        val key = links.single()
        val part = requireNotNull(picks.choose(key, true, true))
        assertEquals("A short note for you.", part.words)
        assertNull(picks.choose(key, false, true))
        assertNull(picks.choose(key, true, false))
        for (bad in listOf("https://example.invalid", "hq-comment://pick/333", key + "#x", key + "?q=1"))
            assertNull(picks.choose(bad, true, true))
    }

    @Test fun markupNeverIncludesHiddenAttributeValuesOrUrls() {
        val picks = read("<section id='secret-id'><h2 class='private-class'>Proof count 12</h2></section>")
        val link = Jsoup.parse(picks.html).selectFirst("a")!!.attr("href")
        val part = requireNotNull(picks.choose(link, true, true))
        assertEquals("On Proof.html, about the heading “Proof count 12”:\nMake this bigger.\n" +
            "(In the page’s markup: section:nth-child(1) > h2:nth-child(1))\nChange the page’s file in place.",
            part.request("Proof.html", " Make this bigger. "))
        for (path in listOf("https://sample.invalid/private", "/studio/file?secret=1", "../hidden", "//test", "/a/../b")) {
            assertEquals("On Proof.html:\nWhen?\nIf this asks to change the page, update the file in place.",
                ChatMedia("Proof.html", "text/html", path).pageQuestion(" When? "))
        }
        assertTrue(ChatMedia("Proof.html", "text/html", "/studio/Proof.html").pageQuestion("Why?")
            .contains("(File path: /studio/Proof.html)"))
    }

    @Test fun picturesAndHeadingsRemainSelectableWithoutScripts() {
        val page = GeneratedPage.read("<h2>Proof count 12</h2><img alt='Proof' src='https://sample.invalid'>".toByteArray())
        val picks = requireNotNull(PageComments.prepare(page))
        assertFalse(page.layout.contains("hq-comment://"))
        val doc = Jsoup.parse(picks.html)
        val picture = doc.selectFirst("a:has(img)")!!.attr("href")
        assertEquals("Picture", picks.choose(picture, true, true)?.kind)
        assertEquals("h2:nth-child(1)", picks.choose(doc.selectFirst("h2 a")!!.attr("href"), true, true)?.location)
        assertTrue(doc.select("script,iframe,form,img[src]").isEmpty())
        assertTrue(picks.html.contains("script-src 'none'"))
    }

    @Test fun emptyOrUnrenderablePagesHaveNoActiveTargets() {
        assertNull(PageComments.prepare(GeneratedPage.read("<script>private()</script>".toByteArray())))
        assertNull(PageComments.prepare(GeneratedPage("p", "", emptyList(), emptyList(), false)))
    }
}
