package com.hqbot.android.library

import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class LibraryDashboardTest {
    private val doc = """{"seconds":60,"source":"Studio","asOf":"2026-12-18T12:00:00Z","cards":[
        {"kind":"metric","title":"Revenue","value":"$42","change":"+3","tone":"good","caption":"Today"},
        {"kind":"trend","title":"Volume","value":21,"points":[1,2,21]},
        {"kind":"chart","title":"Visitors","points":[1,-3.5,1],"labels":["Mon","Tue","Wed"],"style":"line"},
        {"kind":"progress","title":"Shipped","value":11,"max":10,"shape":"ring"},
        {"kind":"metrics","title":"Stock","items":[{"label":"Oak","value":3}]},
        {"kind":"list","title":"Orders","items":[{"label":"One","value":"Lime"}]},
        {"kind":"status","title":"Service","items":[{"label":"API","value":"Online","tone":"good"}]},
        {"kind":"text","title":"Memo","text":"A & B <script>trap()</script>"}
    ]}"""

    @Test fun nativeAndEmbeddedReportsReadAllEightCards() {
        val parsed = Dashboards.parse(doc)
        assertEquals(8, parsed.cards.size)
        assertEquals(60, parsed.seconds)
        assertEquals("Studio", parsed.source)
        assertEquals("2026-12-18T12:00:00Z", parsed.asOf)
        assertEquals("Today", parsed.cards.first().caption)
        assertEquals(listOf(1.0, 2.0, 21.0), parsed.cards[1].points)
        assertEquals("Tue", parsed.cards[2].labels[1])
        assertEquals(1f, parsed.cards[3].progress, 0f)
        assertEquals("11 of 10", parsed.cards[3].summary)
        assertEquals("3", parsed.cards[4].items.single().value)
        assertEquals("good", parsed.cards[6].items.single().tone)
        val escaped = doc.replace("</script>", "<\\/script>")
        val html = """<html><p>Hi</p><script>ignored()</script><script id='hq-tile' type="application/json">$escaped</script></html>"""
        assertEquals(parsed, Dashboards.fromHtml(html, "File"))
        val legacy = """<script type="application/json">{"Orders":12,"Done":4}</script>"""
        assertEquals("metrics", Dashboards.fromHtml(legacy, "Weekly")!!.cards.single().kind)
        assertNull(Dashboards.fromHtml("<table></table>$legacy", "Custom page"))
        assertNull(Dashboards.fromHtml("<script>window.open('x')</script>", "Page"))
        assertEquals(0, Dashboards.seconds("""<meta name="hq-tile-refresh" content="0">"""))
        assertEquals(30, Dashboards.seconds("""<meta name="hq-tile-refresh" content="15">"""))
    }

    @Test fun documentValidationRejectsLiveQueriesAndUnsafeOrInvalidShapes() {
        val trend = json("kind" to "trend", "title" to "Output", "value" to 1, "points" to jsonArray(listOf(1, 3)))
        val invalid = listOf(
            "{kind:'metric',title:'Bad',value:1}", doc + " another", "null", "[]", "{/* no */}",
            """{"kind":"metric","title":"Bad","value":01}""",
            """{"kind":"progress","title":"Range","value":1,"max":0}""",
            """{"kind":"progress","title":"Range","value":1,"max":1,"shape":"square"}""",
            """{"kind":"status","title":"Health","items":[{"label":"One","value":false}]}""",
            """{"kind":"chart","title":"Years","points":[1,2],"labels":["Mon"]}""",
            """{"kind":"chart","title":"Years","points":[1,2],"style":"pie"}""",
            """{"kind":"text","title":"Notes","text":" "}""",
            trend.cloneObject().put("points", jsonArray(listOf(1))).toString(),
            trend.cloneObject().put("points", jsonArray(1..121)).toString(),
            trend.cloneObject().put("points", jsonArray(listOf(1, "two"))).toString(),
            trend.cloneObject().put("tone", "green").toString(),
            trend.cloneObject().put("value", 2e16).toString(),
            trend.cloneObject().put("asOf", "yesterday").toString(),
            trend.cloneObject().put("seconds", 29).toString(),
            trend.cloneObject().put("seconds", 30.01).toString(),
            trend.cloneObject().put("seconds", 86401).toString(),
            trend.cloneObject().put("live", "usage").toString(),
            json("cards" to jsonArray(List(13) { trend })).toString(),
            json("cards" to jsonArray(emptyList<String>())).toString(),
            "[".repeat(10_000) + "]".repeat(10_000),
            "x".repeat(64_001)
        )
        invalid.forEach { raw ->
            assertTrue("Expected to reject " + raw.take(100), runCatching { Dashboards.parse(raw) }.isFailure)
        }
        assertEquals(30, Dashboards.parse(trend.toString()).seconds)
        assertEquals(0, Dashboards.parse(trend.put("seconds", 0).toString()).seconds)
        assertEquals(12, Dashboards.parse(json("cards" to jsonArray(List(12) { trend })).toString()).cards.size)
        assertTrue(runCatching {
            Dashboards.fromHtml("""<script type="application/json" id="hq-tile">{"live":"jobs"}</script>""", "Bad")
        }.isFailure)
    }

    @Test fun staticPageBindsEscapedValuesAndDropsActiveContentAndAttributes() {
        val html = """<head><title>Head</title></head><script type="application/json">{"title":"A <b>value</b> & B"}</script>
            <h2 class="foo"><span data-hq-field="title"></span></h2>
            <style>body{background:url("/bad")}</style><script>untrusted()</script>
            <div onclick="bad()"><img src="https://example.org/bad"><a href="https://example.org/">Read more</a></div>
            <iframe src="/bad">Hidden</iframe><svg><text>Hidden</text></svg>"""
        val readable = OfflinePage.readable(html)
        assertTrue(readable.contains("<h2>A &lt;b&gt;value&lt;/b&gt; &amp; B</h2>"))
        assertTrue(readable.contains("<div>Read more</div>"))
        for (term in listOf("script", "untrusted", "onclick", "Hidden", "https://", "background", "Head", "img")) {
            assertFalse(term, term in readable)
        }
        assertEquals("Summary", OfflinePage.readable("Summary<script>unclosed"))
        assertNull(webLink("javascript:alert(1)"))
        assertNull(webLink("https://fiction:password@studio.example.org/"))
        assertNull(webLink("https://studio.example.org/?token%3Dfiction"))
        assertNotNull(webLink("https://studio.example.org/plan"))
        val secret = json("kind" to "text", "title" to "Notes", "text" to "password=fiction")
        assertEquals("[redacted]", Dashboards.parse(secret.toString()).cards.single().text)
    }

    @Test fun onlySyntheticPinsUseScopedLiveEndpoints() = runBlocking {
        val api = LibraryFixture()
        val client = LibraryClient(api)
        val board = TileBoard.parse(json("profiles" to jsonArray(listOf(json("name" to "default"), json("name" to "Fern")))), api.profiles)
        fun pin(source: String): TilePin {
            val raw = board.changed(BoardEdit.Live("Fern", source, "main", TileSize.Medium))
            return TileBoard.decode("default", board.owners, null, false, raw).pins.single()
        }
        api.get = { path, owner ->
            assertEquals("Fern", owner)
            when (path) {
                "/api/analytics/usage?days=7" -> json("totals" to json("total_input" to 20, "total_output" to 2, "total_sessions" to 1),
                    "daily" to jsonArray(listOf(json("total_tokens" to 12), json("total_tokens" to 10))))
                "/api/cron/jobs" -> json("items" to jsonArray(listOf(
                    json("name" to "Render", "owner" to "Fern", "state" to "paused"),
                    json("name" to "Briefing", "profile" to "Fern", "last_status" to "failed"),
                    json("name" to "Private", "owner" to "Studio"), json("profile" to "Studio")
                )))
                else -> error(path)
            }
        }
        val usage = client.readTile(pin("usage")).document!!.cards.first()
        assertEquals(numberLabel(22), usage.value)
        assertEquals(listOf(12.0, 10.0), usage.points)
        val jobs = client.readTile(pin("jobs")).document!!.cards
        assertEquals(listOf("2", "1", "1"), jobs.first().items.map { it.value })
        assertEquals(3, jobs.size)
        assertEquals(listOf("Fern /api/analytics/usage?days=7", "Fern /api/cron/jobs"), api.calls)
        assertTrue(runCatching { client.readTile(pin("jobs").copy(value = "hq-live://custom/foo.tile.json")) }.isFailure)
        assertEquals(2, api.calls.size)
        val words = commentDraft(pin("usage"), jobs, mapOf(2 to "  Check this ", 0 to "  ", 1 to "Resume?"))
        assertTrue(words.endsWith("On Render — Resume?\nOn Briefing — Check this"))
    }

    @Test fun protectedExportIsAnInteroperableOfflineReportWithNoUnescapedText() {
        val data = Dashboards.parse(doc)
        val plain = LibraryReport.html(data)
        assertTrue(plain.contains("A &amp; B &lt;script&gt;trap()&lt;/script&gt;"))
        assertFalse(plain.contains("<script>"))
        assertTrue(plain.contains("Chart values"))
        assertTrue(plain.contains("default-src 'none'"))
        assertTrue(runCatching { LibraryReport.seal(data, "short".toCharArray()) }.isFailure)
        val password = "demo report 21".toCharArray()
        val wrapper = LibraryReport.seal(data, password).readUtf8()
        assertFalse(wrapper.contains("trap()"))
        assertFalse(wrapper.contains("Revenue"))
        assertFalse(wrapper.contains(String(password)))
        assertTrue(wrapper.contains("frame.setAttribute('sandbox','')"))
        fun field(name: String) = Base64.getDecoder().decode(wrapper.substringAfter("data-$name=\"").substringBefore('"'))
        val salt = field("salt")
        val iv = field("iv")
        assertEquals(16, salt.size)
        assertEquals(12, iv.size)
        val key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            .generateSecret(PBEKeySpec(password, salt, 600_000, 256)).encoded
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        assertEquals(plain, cipher.doFinal(field("report")).readUtf8())
    }
}
