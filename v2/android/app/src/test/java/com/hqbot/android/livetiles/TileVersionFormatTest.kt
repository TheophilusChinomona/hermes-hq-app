package com.hqbot.android.livetiles

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class TileVersionFormatTest {
    private fun row(number: Int) = JSONObject().put("number", number).put("file", "v$number.html")
        .put("at", 123.75).put("kind", "made").put("design", "0123456789abcdefabcd")

    private fun index(count: Int): JSONObject {
        val versions = JSONArray()
        repeat(count) { versions.put(row(it + 1)) }
        return JSONObject().put("current", count).put("versions", versions)
    }

    @Test fun onlySupportedGatewayHtmlCanReachVersions() {
        val pin = DemoTileGateway().pin
        for (path in listOf("/Studio/Board.html", "~/Studio/Board.htm", "C:\\Studio\\Visit plan.HTML", "C:/Studio/Board.html")) {
            assertTrue(path, pin.copy(path = path).valid())
        }
        for (path in listOf("a.html", "file:///Studio/a.html", "https://example.com/a.html", "content://studio/a.html",
            "/Studio/../a.html", "/Studio//a.html", "/Studio/./a.html", "//Studio/a.html", "/Studio/a.html?outside",
            "/Studio/../Board.html", "/Studio/.versions/a.html", "/Studio/a.versions/v1.html", "/.ssh/a.html",
            "/.git/a.html", "/Studio/%2e%2e/a.html", "\\\\storage\\Studio\\a.html", "C:\\Studio\\NUL.html",
            "/Studio/\u202ea.html", "/Studio/Item.html:copy.html", "/Studio/.html", "/Studio/a.txt")) {
            assertFalse(path, pin.copy(path = path).valid())
        }
        assertFalse(pin.copy(profile = "all").valid())
        assertFalse(pin.copy(sessionId = "draft-new").valid())
        assertFalse(pin.copy(sessionId = "chat/next").valid())
        assertFalse(pin.copy(pinnedAt = Double.NaN).valid())
        assertFalse(pin.copy(version = -1).valid())
    }

    @Test fun exactMarkupHashStripsOnlyJsonAndNormalizesWhitespace() {
        val page = """<p>Visits</p>    <SCRIPT type='application/json'>{"value":1}</SCRIPT>"""
        val normalized = """<p>Visits</p> <script type="application/json"></script>"""
        assertEquals(digest(normalized).take(20), markupDesign(page))
        assertEquals(markupDesign(page), markupDesign(page.replace("1", "91")))
        assertNotEquals(markupDesign(page), markupDesign(page.replace("Visits", "New visits")))
        assertNotEquals(markupDesign(page), markupDesign(page.replace("application/json", "text/plain")))
        assertEquals(markupDesign("<div>One two</div>"), markupDesign("  <div>One\n   two</div>  "))
    }

    @Test fun structureHashAppliesOnlyToTheWholeGeneratedDesktopTemplate() {
        fun page(n: Int) = """<!doctype html><meta charset="utf-8"><title>Visits</title><script type="application/json" id="hq-tile">{"cards":[{"title":"Visits","kind":"metric","value":"$n"}],"seconds":30}</script><h2>Visits</h2><p>$n</p>"""
        val design = tileDesign(page(5))
        assertEquals(digest("""[["metric","Visits",false,false]]""").take(20), design.native)
        assertTrue(design.matches(markupDesign(page(5))))
        assertTrue(design.matches(tileDesign(page(20)).preferred))
        assertNull(tileDesign(page(5) + " ").native)
        assertNull(tileDesign(page(5).replace("<p>5", "<p>9")).native)
        assertNull(tileDesign(page(5).replace(""""kind":"metric"""", """"kind":"metric","command":"ignored"""")).native)
        assertNull(tileDesign(page(5).replace(""""seconds":30""", """"seconds":15""")).native)
        assertNotEquals(design.preferred, tileDesign(page(5).replace("Visits", "Samples")).preferred)
    }

    @Test fun generatedChartsAndProgressUseTheDesktopShapeOrder() {
        val page = """<!doctype html><meta charset="utf-8"><title>Goal</title><script type="application/json" id="hq-tile">{"cards":[{"title":"Goal","kind":"progress","value":2,"max":3,"shape":"ring"},{"title":"Visits","kind":"chart","points":[2,3],"labels":["Mon","Tue"],"style":"bar"}],"seconds":0}</script><h2>Goal</h2><p>2 / 3</p><h2>Visits</h2><p>Mon 2, Tue 3</p>"""
        val structure = """[["progress","Goal","ring",false],["chart","Visits",false,"bar"]]"""
        assertEquals(digest(structure).take(20), tileDesign(page).preferred)
        assertEquals(listOf("Goal\n2 / 3", "Visits\nMon 2, Tue 3"), staticVersionPreview(page).blocks)
    }

    @Test fun revisionIncludesOriginalProfileResolvedPathFullHtmlAndRawIndex() {
        val html = "<p>One</p>\n"
        val page = CheckedFile("/Studio/One.html", "stamp-1", true, html)
        val state = VersionState(page, null, false, true, "Ivy")
        assertEquals(digest("""["Ivy","/Studio/One.html","<p>One</p>\n",""]"""), state.revision)
        assertFalse(state.sameFiles(VersionState(page.copy(stamp = "stamp-2"), null, false, true, "Ivy")))
        assertFalse(state.sameFiles(VersionState(page, null, false, true, "Otto")))
        assertFalse(state.sameFiles(VersionState(page, null, true, true, "Ivy")))
    }

    @Test fun malformedHistoryNeverBecomesAnEmptyWritableList() = runBlocking {
        val valid = index(1).toString()
        val invalid = mutableListOf("", " ", "{}", "[]", valid + "x", valid.dropLast(1) + ",}",
            """{"current":0,"current":0,"versions":[]}""",
            """{"current":0,"\u0063urrent":0,"versions":[]}""",
            """{"current":0,"versions":[], "ignored":"\ud800"}""",
            """{"current":0.00000000000000000000001,"versions":[]}""",
            """{"current":0,"versions":[], "ignored":1e900}""",
            "{current:0,versions:[]}", """{"current":0,/* comment */"versions":[]}""",
            index(61).toString(), index(1).put("current", 2).toString(),
            index(2).put("versions", JSONArray().put(row(1)).put(row(1))).put("current", 1).toString(),
            " ".repeat(INDEX_LIMIT) + valid)
        for ((field, value) in listOf("file" to "../v1.html", "file" to "v01.html", "design" to "A".repeat(20),
            "at" to "yesterday", "kind" to 3, "number" to 1.25, "what" to false, "number" to 100_000_000)) {
            invalid += index(1).put("versions", JSONArray().put(row(1).put(field, value))).toString()
        }
        for (raw in invalid) blocked(INVALID) { VersionIndex.parse(raw) }
        assertTrue(VersionIndex.parse(null).rows.isEmpty())
        assertEquals(1, VersionIndex.parse(valid).current)
    }

    @Test fun retentionKeepsFirstAndRollbackTargetWithoutDeletingCopies() {
        val list = VersionIndex.parse(index(60).toString())
        val next = VersionIndex.parse(list.updated(61, "a".repeat(20), 250.5, 2))
        assertEquals(2, next.current)
        assertEquals(60, next.rows.size)
        assertEquals(listOf(1, 2, 4), next.rows.take(3).map { it.number })
        assertEquals(61, next.rows.last().number)
        assertEquals(64, next.nextNumber(setOf("v62.html", "v63.html")))
    }

    @Test fun staticPreviewCannotExposeScriptsFormsOrActiveRemoteElements() {
        val html = """<script type="application/json">{"count":7}</script>
            <h2>Visits</h2><span data-hq-field="count"></span>
            <script>ignoredText()</script><iframe>Remote</iframe><form>Private form</form>
            <img src="https://example.com/image"><button data-hermes-send="Hidden prompt">Visible label</button>"""
        val text = staticVersionPreview(html).blocks.joinToString(" ")
        assertTrue("Visits" in text && "7" in text && "Visible label" in text)
        assertFalse("ignoredText" in text || "Remote" in text || "Hidden prompt" in text ||
            "Private form" in text || "example.com" in text)
    }

    @Test fun aDataRefreshCanInvalidateAReviewWithoutCreatingANewDesign() = runBlocking {
        val api = RecordingTiles()
        val html = """<h2>Visits</h2><script type="application/json">{"count":1}</script>"""
        api.pages[api.pin.path] = html.replace("1", "2")
        api.pages["${api.folder}/v2.html"] = html
        val data = JSONObject(api.pages.getValue(api.index))
        data.getJSONArray("versions").getJSONObject(1).put("design", markupDesign(html))
        api.pages[api.index] = data.toString()
        val versions = api.session().versions
        val list = versions.load()
        assertFalse(list.changed)
        blocked(STALE) { versions.review(list) }
        val restore = versions.review(list, versions.preview(list, 1))
        api.pages[api.pin.path] = html.replace("1", "3")
        blocked(STALE) { versions.confirm(restore) }
        assertTrue(api.writes.isEmpty())
    }
}
