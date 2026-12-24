package com.hqbot.android.devpreview

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class PreviewAddressTest {
    private val root = requireNotNull(PreviewAddress.parse("localhost:5173"))

    @Test fun explicitPortIsCanonicalAndNeverPartOfTheReadArgument() {
        assertEquals(5173, root.port)
        assertEquals("/", root.pathAndQuery)
        assertEquals(1024, PreviewAddress.parse("http://localhost:1024")?.port)
        assertEquals(65535, PreviewAddress.parse("localhost:65535/")?.port)
        val page = requireNotNull(PreviewAddress.parse(" HTTP://LOCALHOST:5173/site/index.html?a=1&b=2 "))
        assertEquals("localhost:5173/site/index.html?a=1&b=2", page.label)
        assertEquals("/site/index.html?a=1&b=2", page.pathAndQuery)
        assertEquals("/?view=grid", PreviewAddress.parse("localhost:5173?view=grid")?.pathAndQuery)
    }

    @Test fun rejectNonLocalAmbiguousOrUnreviewedAddresses() {
        val rejected = listOf(
            "", "localhost", "http://localhost", "localhost:0", "localhost:1023",
            "localhost:65536", "localhost:05173", "localhost:+5173", "localhost:123456789123456",
            "https://localhost:5173", "http://127.0.0.1:5173", "http://[::1]:5173",
            "http://0.0.0.0:5173", "http://localhost.:5173", "localhost.example.org:5173",
            "http://app.localhost:5173", "http://example.org:5173", "http://user@localhost:5173",
            "http://localhost:5173@example.org", "http://localhost:5173:5000",
            "http://localhosＴ:5173", "http://local\u0000host:5173", "localhost:5173\n",
            "content://localhost:5173/", "file:///sample.html", "//localhost:5173/",
            "localhost:5173/#section", "localhost:5173/path?" + "a".repeat(2048),
        )
        rejected.forEach { assertNull(it, PreviewAddress.parse(it)) }
    }

    @Test fun rejectPrivateRoutesAndEscapesForBothTypedUrlsAndLinks() {
        val rejected = listOf(
            "//example.org/next", "/../private", "/./page", "/page//next", "/%2e%2e/test",
            "/a%252fb", "/%5C%5Cexample.org", "/a\\b", "/a\u000db", "/a\tb",
            "/.env", "/.git/config", "/@fs/notes", "/v1", "/V1/models", "/api/items",
            "/account/login", "/auth/callback", "/sign-in", "/logout.html", "/secret",
            "/?access_token=fiction", "/?api_key=fiction", "/?Password=fiction", "/?sid=fiction",
            "/?next=https://example.org", "/?page=ok&auth=fiction", "/?co%64e=test",
            "/?mode=night#token", "/?q=ok;session=fiction", "/?q=ok&&x=y", "/?=empty",
            "/?" + (1..17).joinToString("&") { "p$it=demo" }, "/" + "x".repeat(161),
        )
        rejected.forEach {
            assertNull(it, root.resolve(it))
            assertNull(it, PreviewAddress.parse("localhost:5173$it"))
        }
    }

    @Test fun linksKeepTheSameBindingAndResolveAgainstThePageDirectory() {
        val page = requireNotNull(root.resolve("/catalog/index.html?sort=price"))
        val cases = mapOf(
            "/more/" to "/more/", "next.html" to "/catalog/next.html",
            "./detail?id=7" to "/catalog/detail?id=7", "?sort=date" to "/catalog/index.html?sort=date",
            "./" to "/catalog/", "/styles/site.css?v=4.2" to "/styles/site.css?v=4.2",
        )
        for ((link, path) in cases) {
            val target = requireNotNull(page.resolve(link))
            assertEquals(root.port, target.port)
            assertEquals(path, target.pathAndQuery)
        }
        listOf(
            "", " ", "//example.org", "//localhost:5173", "http://localhost:5173/local",
            "localhost:7000", "https://example.org", "data:text/html,x", "file:///sample.html",
            "javascript:void(0)", "intent:demo", "content:demo", "../next", "#more", "?page=1#extra",
        ).forEach { assertNull(it, page.resolve(it)) }
    }

    @Test fun historyStaysInOneOriginAndRetriesDoNotCreateEntries() {
        val original = PreviewHistory(root)
        val one = requireNotNull(original.visit(requireNotNull(root.resolve("?view=one"))))
        val two = requireNotNull(one.visit(requireNotNull(root.resolve("?view=two"))))
        assertSame(two, two.visit(requireNotNull(root.resolve("?view=two"))))
        assertFalse(original.canGoBack)
        assertFalse(two.canGoForward)
        val back = requireNotNull(two.back())
        assertTrue(back.canGoForward)
        assertEquals("/?view=one", back.address.pathAndQuery)
        assertEquals("/?view=two", back.forward()?.address?.pathAndQuery)
        val branch = requireNotNull(back.visit(requireNotNull(root.resolve("/another"))))
        assertNull(branch.forward())
        assertNull(branch.visit(PreviewAddress.sample))
        assertNull(PreviewHistory(PreviewAddress.sample).visit(root))
        assertNull(branch.visit(requireNotNull(PreviewAddress.parse("localhost:5174"))))
    }

    @Test fun historyDropsOnlyTheOldestPagesAtCapacity() {
        var history = PreviewHistory(root)
        repeat(60) { history = requireNotNull(history.visit(requireNotNull(root.resolve("/item$it")))) }
        repeat(31) { history = requireNotNull(history.back()) }
        assertEquals("/item28", history.address.pathAndQuery)
        assertNull(history.back())
        assertTrue(history.canGoForward)
    }
}
