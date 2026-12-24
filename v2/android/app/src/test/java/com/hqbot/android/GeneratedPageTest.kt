package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test
import com.hqbot.android.library.pinFile

class GeneratedPageTest {
    private val chat = ThreadRef("Studio", "march", "Weekly report")

    @Test fun rebuildsAnOfflinePageWithoutActiveContentOrExternalAssets() {
        val input = """<head><style>h1{color:teal}</style><style>@import 'https://example.org/evil';</style>
            <meta http-equiv="refresh" content="0;url=https://example.org/send"><script>secret()</script></head>
            <body><h1 onclick="open()">Studio</h1><p><b>One</b> new project</p>
            <a href="https://example.org">Link text</a><img alt="Map" src="https://example.org/world">
            <iframe src="file:///example">private</iframe><span style="background:url(https://example.org)">Note</span>
            <form action="https://example.org"><input value="sensitive"></form></body>"""
        val page = GeneratedPage.read(input.toByteArray())
        assertTrue(page.layout.contains("Content-Security-Policy"))
        assertTrue(page.layout.contains("h1{color:teal}"))
        assertTrue(page.layout.contains("Link text"))
        for (item in listOf("script>", "secret()", "onclick", "example.org", "refresh", "private", "sensitive", "file:"))
            assertFalse(item, page.layout.contains(item))
        assertEquals(listOf("Studio", "One new project", "Link text", "Map", "Note"), page.passages.map { it.words })
        assertTrue(page.source.joinToString("").contains("secret()"))
    }

    @Test fun repeatedItemsHaveDistinctReferencesAndReviewOnlyOnePassage() {
        val page = GeneratedPage.read("<h1>Launch</h1><p>Next steps</p><ul><li>Paris</li><li>Paris</li></ul>".toByteArray())
        assertEquals(listOf(1, 2, 3, 4), page.passages.map { it.number })
        assertEquals("About Plan.html, list item #4:\n> Paris\n\nWhen?", page.passages.last().question("Plan.html", "When?"))
        assertTrue(page.passages.first().question("Plan.html", "").endsWith("Can you explain this part?"))
    }

    @Test fun uniqueIdentityAndBoundedLayoutLeaveOriginalBytesAlone() {
        val data = "<p>Sample</p>".repeat(70000).toByteArray()
        val page = GeneratedPage.read(data)
        assertTrue(page.shortened)
        assertTrue(page.passages.size <= 2000)
        assertEquals("<p>Sample</p>", data.decodeToString(0, 13))
        data[data.lastIndex] = 32
        assertNotEquals(page.identity, GeneratedPage.read(data).identity)
    }

    @Test fun onlyStableRemoteReferencesAreEligibleForSharedPins() {
        val item = ChatMedia("Card.html", "text/html", path = "/work/Card.html")
        assertEquals(chat.sid, item.pinFile(chat)?.session)
        assertTrue(item.isPage)
        assertNull(item.pinFile(chat.copy(sid = "")))
        assertNull(item.pinFile(chat.copy(archived = true)))
        assertNull(item.copy(folder = true).pinFile(chat))
        assertNull(item.copy(inline = "abcd").pinFile(chat))
        assertNull(item.copy(path = "/work/../other").pinFile(chat))
        assertEquals("https://example.org/report",
            item.copy(path = "", website = "https://example.org/report?share=xyz#location").pinFile(chat)?.path)
    }
}
