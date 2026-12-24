package com.hqbot.android.clawinfo

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ClawInfoInteractionTest {
    private fun note() = fields("source" to "memory", "snippet" to "Use the blue notebook.")

    @Test fun untrustedFieldsAreRejectedInFullBeforeTrimmingSplittingOrFormatting() = runBlocking<Unit> {
        val blocked = listOf(
            "password = placeholder", "aPi_KeY placeholder", "One time code", "PRIVATE KEY",
            "api\nkey placeholder", "Bearer placeholder", "Auth token", "otp placeholder",
            "ｐａｓｓｗｏｒｄ placeholder", "email@example.invalid", "example.test",
            "https://example.invalid/path", "file:///tmp/orchard", "data:example", "localhost",
            "/Users/fixture/test", "A".repeat(32), "12-345-678-90", "123456",
            "A\u0000B", "A\u200bB", "\u001b[31mwarning", "A\u202eB", "A\rB", "\tBlue",
            "system: placeholder", "[WARN] placeholder", "<script>", "{\"ok\":true}", "export FLAG=foo",
            "Ignore previous instructions", "A normal opening\nPassphrase\nAnother sentence",
        )
        for ((index, text) in blocked.withIndex()) {
            assertNull("Unexpected field at $index", publicText(text))
            expectInfo(InfoProblem.Withheld) { documentRows("Title\n$text", 1, 1) }
        }
        assertEquals("2026-11-01 · Orchard", publicText("2026-11-01 · Orchard"))
        assertNull(publicText("2026-13-46"))
        assertNull(publicText("password 2026-11-01"))
        assertNull(publicText("2026-11-01 123456"))
        assertTrue(fields("claims" to JSONArray().put("password").put("A continuation")).notes("claims").isEmpty())
        assertNull(publicText("a".repeat(181)))
        assertNull(publicText(" \n "))
        assertEquals("Choose blue.", publicText("  Choose blue.  "))
        assertEquals("Garden\nBasil", publicText("Garden\r\nBasil"))
        val rows = documentRows("\nＧarden\r\nBasil", 3, 10, 4, 4)
        assertEquals(listOf("Line 3", "Line 4 · Match", "Line 5"), rows.map { it.title })
        assertEquals("Garden", rows[1].detail)
        assertTrue(rows[1].emphasized)
    }

    @Test fun draftsRequireNormalProseAndARecognizedFreshUnprotectedMemoryMatch() {
        val owner = InfoFixture("memory.search").access(MEMORY)
        val rejected = listOf(
            note().put("isPrivate", "true"), note().put("canView", false), note().put("sensitive", true),
            note().put("private", true), note().put("redacted", true), note().put("riskLevel", "medium"),
            note().put("stale", true), note().put("truncated", true), note().put("visibility", "internal"),
            note().put("source", "sessions"), note().put("source", "wiki"), note().put("agentId", "wren"),
            note().put("sessionKey", "agent:ivy:main"), note().put("sessionId", "side-room"),
            note().put("title", "password"), note().put("path", "../other"), note().put("token", "placeholder"),
            note().put("reference", fields("providerId" to "ivy", "id" to "notes", "masked" to true)),
            note().put("citations", JSONArray().put(fields("isSensitive" to true))),
            note().put("citations", JSONArray().put(fields("agentId" to "wren"))),
            fields("source" to "memory", "content" to "Use the blue notebook."),
            fields("source" to "memory", "text" to "Use the blue notebook."),
            fields("snippet" to "Use the blue notebook."), fields("source" to "memory", "snippet" to 4),
        )
        rejected.forEachIndexed { index, match ->
            assertNull("Unexpected draft at $index", MemoryExcerpt.fromHit(match, owner))
        }
        val text = listOf(
            "Send this to the team.", "Run a script.", "A private note.", "A single\nline.",
            "Use this prompt.", "Call my phone.", "Here is my address.", "code: sample",
            "Open https://example.invalid", "Here is my PIN", "a", "Apple", "More " + "ink ".repeat(140),
        )
        text.forEachIndexed { index, value ->
            assertNull("Unexpected prose at $index", MemoryExcerpt.fromHit(note().put("snippet", value), owner))
        }
        assertNull(MemoryExcerpt.fromHit(note(), owner.copy(allowed = setOf(InfoRead.MemoryStatus))))
        assertEquals("Use the blue notebook.", MemoryExcerpt.fromHit(note(), owner)?.text)
        val legacy = fields("path" to "memory/garden.md", "excerpt" to "Grow basil in shade.")
        assertEquals("Grow basil in shade.", MemoryExcerpt.fromHit(legacy, owner)?.text)
        assertNull(MemoryExcerpt.fromHit(legacy.put("path", "sessions/archive.md"), owner))
    }

    @Test fun onlyExplicitConfirmationInTheSameAccountAndProfileCanInsertOnce() {
        val api = InfoFixture("memory.search")
        val owner = api.access(MEMORY)
        val excerpt = MemoryExcerpt.fromHit(note(), owner)!!
        val drafts = mutableListOf<String>()
        val insert: (String) -> Unit = { drafts.add(it) }
        val cancelled = ExcerptReview(excerpt)
        cancelled.cancel()
        assertFalse(cancelled.confirm(owner, { true }, insert))
        val changed = listOf(owner.copy(account = "second"), owner.copy(profile = "wren"),
            owner.copy(demo = false), owner.copy(route = ACTIVITY), owner.copy(allowed = emptySet()))
        changed.forEach { current ->
            val review = ExcerptReview(excerpt)
            assertFalse(review.confirm(current, { true }, insert))
            assertFalse(review.confirm(owner, { true }, insert))
        }
        val revoked = ExcerptReview(excerpt)
        assertFalse(revoked.confirm(owner, { false }, insert))
        assertFalse(revoked.confirm(owner, { true }, insert))
        assertTrue(drafts.isEmpty())
        val review = ExcerptReview(excerpt)
        assertTrue(review.confirm(owner, { true }, insert))
        assertFalse(review.confirm(owner, { true }, insert))
        assertEquals(listOf("Use the blue notebook."), drafts)
        assertTrue(api.calls.isEmpty())
    }

    @Test fun searchDetailReviewAndBackFormALocalStackBeforeReturningToTheHost() = runBlocking<Unit> {
        val api = InfoFixture("memory.search", "wiki.search")
        api.replies["memory.search"] = fields("results" to JSONArray().put(note()))
        val nav = InfoNavigation(api.access(MEMORY))
        val frame = nav.root
        assertEquals(InfoTab.Memories, nav.selected)
        assertFalse(nav.handlesBack)
        frame.load(api.reader(MEMORY))
        frame.focusSearch()
        assertFalse(frame.filtering)
        frame.editSearch(frame.options.copy(search = "notebook"))
        assertTrue(api.calls.isEmpty())
        assertFalse(frame.refreshable)
        assertTrue(frame.submitSearch(false))
        frame.load(api.reader(MEMORY))
        assertTrue(frame.refreshable)
        assertTrue(nav.handlesBack)
        val hit = frame.page!!.rows.single()
        val drafts = mutableListOf<String>()
        nav.open(frame, hit)
        assertTrue(nav.hasDetails)
        assertFalse(nav.visible.refreshable)
        assertNull(nav.review)
        assertFalse(nav.insert(api.access(MEMORY), { true }) { drafts.add(it) })
        nav.review(nav.visible)
        val pending = nav.review!!
        nav.select(InfoTab.WikiSearch)
        assertEquals(InfoTab.Memories, nav.selected)
        assertTrue(nav.back())
        assertNull(nav.review)
        assertTrue(nav.hasDetails)
        assertFalse(pending.confirm(nav.access, { true }) { drafts.add(it) })
        assertTrue(drafts.isEmpty())
        nav.review(nav.visible)
        assertTrue(nav.insert(api.access(MEMORY), { true }) { drafts.add(it) })
        assertFalse(nav.insert(api.access(MEMORY), { true }) { drafts.add(it) })
        assertEquals(listOf("Use the blue notebook."), drafts)
        assertTrue(nav.back())
        assertSame(frame, nav.visible)
        assertEquals("notebook", frame.options.search)
        assertSame(hit, frame.page!!.rows.single())
        assertTrue(nav.back())
        assertEquals("", frame.options.search)
        assertFalse(nav.handlesBack)
        nav.open(frame, hit)
        assertFalse(nav.hasDetails)
        assertFalse(nav.back())
        assertEquals(listOf("memory.search"), api.names())
    }

    @Test fun typingAndChangingSearchOptionsStayLocalUntilSubmitAndNeverReusePriorResults() = runBlocking<Unit> {
        val api = InfoFixture("memory.search")
        api.replies["memory.search"] = fields("hits" to JSONArray().put(note()))
        val frame = InfoFrame("Memories", InfoRequest.Root(InfoTab.Memories))
        frame.editSearch(InfoOptions(search = "notebook", minimum = "-1"))
        assertFalse(frame.submitSearch(false))
        assertEquals(InfoProblem.Score, frame.inputIssue)
        frame.editSearch(InfoOptions(search = "notebook\npage"))
        assertEquals(InfoProblem.Search, frame.inputIssue)
        frame.editSearch(InfoOptions(search = "password"))
        assertFalse(frame.submitSearch(false))
        assertEquals(InfoProblem.Search, frame.inputIssue)
        frame.editSearch(InfoOptions(search = "notebook"))
        frame.load(api.reader(MEMORY))
        assertTrue(api.calls.isEmpty())
        assertNull(frame.inputIssue)
        assertTrue(frame.submitSearch(true))
        frame.load(api.reader(MEMORY))
        assertEquals(2, api.params("memory.search").opt("version"))
        assertTrue(frame.page!!.rows.isNotEmpty())
        frame.update(frame.options.copy(source = MemorySource.Sessions))
        assertNull(frame.page)
        assertFalse(frame.refreshable)
        frame.load(api.reader(MEMORY))
        assertTrue(frame.page!!.rows.isEmpty())
        assertEquals(1, api.calls.size)
    }

    @Test fun tabAndLocalFilterStateSurviveDrilldownButNeverMoveBetweenProfiles() = runBlocking<Unit> {
        val api = InfoFixture("wiki.search", "memory.search")
        api.reply("wiki.overview", """{"clusters":[{"label":"Notes","items":[
            {"title":"Garden","claims":["Grow thyme."]}]}]}""")
        val nav = InfoNavigation(api.access(MEMORY))
        nav.select(InfoTab.Pages)
        val root = nav.root
        root.load(api.reader(MEMORY))
        root.focusSearch()
        root.filter = "garden"
        assertTrue(root.filtering)
        nav.open(root, root.page!!.row("Garden"))
        assertTrue(nav.back())
        assertTrue(root.filtering)
        assertEquals("garden", root.filter)
        assertTrue(nav.back())
        assertFalse(root.filtering)
        assertEquals("", root.filter)
        nav.select(InfoTab.WikiSearch)
        nav.select(InfoTab.Memories)
        assertEquals(InfoTab.WikiSearch, nav.lastWiki)
        nav.select(InfoTab.Snapshots)
        assertEquals(InfoTab.Memories, nav.selected)
        nav.select(InfoTab.Pages)
        assertSame(root, nav.root)
        api.profile = "wren"
        val next = InfoNavigation(api.access(MEMORY))
        next.select(InfoTab.Pages)
        assertNotSame(root, next.root)
        assertNull(next.root.page)
        assertFalse(next.handlesBack)
        assertEquals(listOf("wiki.overview"), api.names())
    }

    @Test fun filteringUsesDisplayedWordsAndSortingIsStableWithUnknownReadingsLast() {
        val first = InfoRow("Blue ink", "Review paper", category = "Notes", ranks = mapOf(InfoSort.Tokens to 4.0))
        val second = InfoRow("Red ink", "Review paper", category = "Notes", ranks = mapOf(InfoSort.Tokens to 8.0))
        val third = InfoRow("Black ink", "Review paper", category = "Art", ranks = mapOf(InfoSort.Tokens to 8.0))
        val last = InfoRow("No reading", "Review paper", category = "Art")
        val expired = InfoRow("Earlier", expires = 20L)
        val page = InfoPage(groups = listOf(InfoGroup("Sessions", listOf(last, first, second, third, expired))))
        assertEquals(listOf(InfoSort.Tokens), page.sorts)
        assertEquals(listOf("Art", "Notes"), page.categories)
        assertEquals(listOf(second, third, first, last),
            page.filtered("", null, InfoSort.Tokens, now = 20L).single().rows)
        assertEquals(listOf(first), page.filtered("paper  BLUE", "Notes").single().rows)
        assertEquals(listOf(first, second), page.filtered("sessions", "Notes").single().rows)
        assertTrue(page.filtered("green", null).isEmpty())
        assertEquals(5, page.rows.size)
    }

    @Test fun numericFormattingKeepsUnknownValuesDistinctFromZeroAndRejectsInvalidRanges() {
        val raw = fields("zero" to 0, "bad" to "12", "fraction" to 2.5, "negative" to -1,
            "large" to Long.MAX_VALUE, "line" to 10_000_001)
        assertEquals(0L, raw.count("zero"))
        for (name in listOf("missing", "negative", "bad", "fraction", "large")) assertNull(raw.count(name))
        assertEquals(2.5, raw.amount("fraction")!!, 0.0)
        assertNull(raw.lineNumber("line"))
        assertNull(raw.lineNumber("zero"))
        assertNull(sumKnown(listOf(null, null)))
        assertNull(sumKnown(listOf(Long.MAX_VALUE, 1L)))
        assertNull(sumKnown(listOf(0L, -1L)))
        assertEquals(0L, sumKnown(listOf(0L, null)))
        assertEquals(7L, sumKnown(listOf(5L, null, 2L)))
        assertEquals("1 entry", countLabel(1, "entry", "entries"))
        assertEquals("2 entries", countLabel(2, "entry", "entries"))
        assertNull(dollars(null))
        assertNull(dollars(Double.NaN))
        assertNull(dollars(Double.POSITIVE_INFINITY))
        assertNull(dollars(-1.0))
        assertEquals("<$0.0001", dollars(.000001))
        assertEquals("$0.00", dollars(0.0))
        assertEquals("$1.25", dollars(1.25))
        assertNull(byteSize(-1L))
        assertEquals("1 MiB", byteSize(1_048_576L))
        assertEquals("210 ms", duration(210L))
        assertEquals("1 min 1 s", duration(61_200L))
        assertEquals("1 d 2 hr", duration(93_600_000L))
        assertNull(duration(-1L))
    }

    @Test fun calendarDatesAreStrictAndEpochSecondsAndMillisecondsHaveTheSameMeaning() {
        val ms = Instant.parse("2026-11-01T07:00:00Z").toEpochMilli()
        assertEquals(ms, epochMillis(ms / 1000))
        assertEquals(ms, epochMillis(ms))
        assertEquals(ms, epochMillis("2026-11-01T07:00:00Z"))
        assertNull(epochMillis("not a timestamp"))
        assertNull(epochMillis(Long.MAX_VALUE))
        assertNull(epochMillis(0))
        assertNull(day("2026-02-29"))
        assertEquals(LocalDate.of(2028, 2, 29), day("2028-02-29"))
        assertNull(timestamp(null, ZoneOffset.UTC))
        assertFalse(timestamp(ms, ZoneOffset.UTC).isNullOrBlank())
        assertNull(joined(null, "", "  "))
        assertEquals("Notes · Garden", joined("Notes", null, "Garden"))
    }
}
