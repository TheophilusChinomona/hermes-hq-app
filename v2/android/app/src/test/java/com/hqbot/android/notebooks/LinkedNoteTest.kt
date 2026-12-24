package com.hqbot.android.notebooks

import org.junit.Assert.*
import org.junit.Test

class LinkedNoteTest {
    @Test fun workspacesResolveOnceFromTheCurrentFolder() {
        val source = "Design/Board.md#samples"
        assertEquals("Design/My Notes/C++.md#next-steps",
            workspaceNoteLink(source, "./My%20Notes/C++.md#Next%20steps"))
        assertEquals("Guide.md#overview", workspaceNoteLink(source, "../Guide.md#Overview"))
        assertEquals("Design/Board.md#café", workspaceNoteLink(source, "#Cafe%CC%81"))
        assertEquals("Design/日本語.mdx#資料", workspaceNoteLink(source, "日本語.mdx#資料"))
        assertEquals("Design/Read me.txt", workspaceNoteLink(source, "Read me.txt"))
        assertNull(workspaceNoteLink("Board.md", "../Guide.md"))
        assertNull(workspaceNoteLink("/folder/Board.md", "Guide.md"))
    }

    @Test fun rejectedTargetsCannotReachNavigation() {
        val invalid = listOf(
            "", "#", " ", "/elsewhere.md", "//example.invalid/a.md", "~/a.md", "file:///a.md",
            "https://example.invalid/plan.md", "www.example.invalid/a.md", "content://sample/a.md",
            "C:/a.md", "C:\\notes\\a.md", "data:text/markdown,Hi.md", "../../escape.md", "a//b.md",
            "a/..", "a/.", ".hidden/note.md", ".git/index.md", "credentials.md", "keys/sample.md",
            "aux.txt", "unsafe?.md", "a.md?b", "photo.png", "letter.pdf", "page.html", "old.xls",
            "a%2fb.md", "%2e%2e/out.md", "%252e%252e/out.md", "%5Cabsolute.md", "file%3Aname.md",
            "x%23y.md", "a%00.md", "%f0%80.md", "%2.md", "b%ZZ.md", "a\u202eb.md", "a\u200db.md",
            "a.md#../x", "a.md#", "a.md#x#y", "a.md#page?one", "a.md#x%00y", "a.md#%252F",
            "a.md#%2F", "a.md#bad:part", "a.md#<x>", "a.md#---", "a.md#" + "x".repeat(161),
            "x".repeat(181) + ".md", "step/".repeat(25) + "a.md"
        )
        invalid.forEach { assertNull("Rejected target $it", workspaceNoteLink("Folder/Index.md", it)) }
    }

    @Test fun linksInImagesCodeCommentsAndFrontMatterAreInert() {
        val text = """
            ---
            source: [Metadata](hidden.md)
            ---
            # Contents
            [Open the plan](<Team notes.md#My heading> "Go")
            [Color chart][swatch]
            [swatch]: ./Chart.md#colors
            [Other](https://example.invalid/unused.md)
            ![Picture](picture.md)
            ![Nested [caption](other.md)](sample.png)
            <span title="[Caption](attribute.md)">Label</span>
            `[Example](code.md)`
            \[Escaped](ignored.md)
            <!-- [Comment](comment.md) -->
            ~~~
            # Hidden heading
            [Skip](skip.md)
            ~~~
            [Local](#Contents)
        """.trimIndent()
        val document = readNote("Index.md", text)
        assertEquals(listOf("contents"), document.headings.map { document.blocks[it].id })
        assertEquals(listOf("Team notes.md#my-heading", "Chart.md#colors", "Index.md#contents"),
            document.blocks.flatMap { it.links }.map { it.route })
        assertFalse(document.blocks.any { it.source.contains("Metadata") })
    }

    @Test fun normalizedDuplicateHeadingsKeepTheirOwnDestinations() {
        val text = """
            # Usage
            ```
            # Usage
            ```
            ## Usage
            ### `Code` and **bold** [link](x.md) ##
            #nospace
            ## Usage-1
            ## 日本語 の 見出し
        """.trimIndent()
        val note = readNote("Index.md", text)
        assertEquals(listOf("usage", "usage-1", "code-and-bold-link", "usage-1-1", "日本語-の-見出し"),
            note.headings.map { note.blocks[it].id })
        assertEquals(note.headings[1], note.findHeading("Usage-1"))
        assertEquals(note.headings[4], note.findHeading("日本語%20の%20見出し"))
        assertEquals("whats-new-in-24", headingSlug(" What's new in 2.4? "))
        assertEquals("a-b", headingSlug("a  --  b"))
        assertNull(note.findHeading("absent"))
        assertNull(note.findHeading("../Usage"))
    }

    @Test fun demoTraversesToTheExactHeadingAndBackInsideOneRoot() {
        val files = NotebookFixtures.files()
        fun open(route: String) = readNote(route, files.getValue(route.substringBefore('#')).decodeToString())
        val start = open(NotebookFixtures.GUIDE)
        val link = start.blocks.flatMap { it.links }.first()
        assertEquals("Materials/Finish notes.md#soft-matte", link.route)
        val next = open(link.route)
        val index = requireNotNull(next.findHeading(link.route.substringAfter('#')))
        assertEquals("Soft matte", next.blocks[index].text)
        val excerpt = requireNotNull(next.excerpt(link.route, index))
        assertTrue(excerpt.contains("Oak needs two light coats"))
        assertFalse(excerpt.contains("Materials/"))
        assertFalse(excerpt.contains("Natural wax"))
        assertFalse(excerpt.contains("../"))
        assertEquals("Field guide.md#packing-list", next.blocks.flatMap { it.links }.last().route)
        assertNotNull(start.findHeading("packing-list"))
    }

    @Test fun sanitizedTextCannotCreateAnActionAndLimitsAreVisible() {
        val damaged = readNote("Home.md", "[Bad](a\u0001.md)\n[Fine](ok.md)")
        assertEquals(listOf("ok.md"), damaged.blocks.flatMap { it.links }.map { it.route })
        val many = readNote("Home.md", "[Oak](oak.md)\n".repeat(530))
        assertTrue(many.limited)
        assertEquals(512, many.blocks.sumOf { it.links.size })
        val tooLarge = runCatching { readNote("Home.md", "色".repeat(NOTE_BYTE_LIMIT / 3 + 1)) }
        assertTrue(tooLarge.exceptionOrNull() is TooLarge)
        assertTrue(runCatching { readNote("Home.md", "bad\u0000text") }.isFailure)
    }

    @Test fun reviewIsOneShotBoundedAndContainsOnlyTheVisibleSection() {
        val document = readNote("Notes.md", "# First\nOak\npassword: fictional marker\n```\nSkip this\n```\n## Second\nMaple")
        val proposed = requireNotNull(document.excerpt("Design/Notes.md", 0))
        assertTrue(proposed.startsWith("Notes.md\n\nFirst"))
        assertTrue(proposed.contains(REDACTED))
        assertFalse(proposed.contains("fictional marker"))
        assertFalse(proposed.contains("Skip this"))
        assertFalse(proposed.contains("Maple"))
        val drafts = mutableListOf<String>()
        val canceled = requireNotNull(ExcerptReview.create(proposed))
        canceled.dismiss()
        canceled.confirm { drafts.add(it) }
        assertTrue(drafts.isEmpty())
        val review = requireNotNull(ExcerptReview.create(proposed))
        assertTrue(drafts.isEmpty())
        repeat(2) { review.confirm { drafts.add(it) } }
        assertEquals(listOf(review.text), drafts)
        val long = requireNotNull(draftExcerpt("Cell B4", "🌳".repeat(2_500)))
        assertTrue(long.length <= EXCERPT_LIMIT)
        assertTrue(long.endsWith("…"))
        assertFalse(long[long.lastIndex - 1].isHighSurrogate())
        assertNull(ExcerptReview.create("x".repeat(EXCERPT_LIMIT + 1)))
        assertNull(ExcerptReview.create("  "))
        assertNull(draftExcerpt("Samples", " \n "))
    }
}
