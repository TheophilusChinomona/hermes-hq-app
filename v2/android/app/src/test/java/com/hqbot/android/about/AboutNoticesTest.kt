package com.hqbot.android.about

import java.io.FileNotFoundException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AboutNoticesTest {
    private val short = "abcdef0123456789.txt"
    private val full = "0123456789abcdef".repeat(4) + ".txt"

    private fun catalog(vararg rows: String): NoticeIndex = checkNotNull(readNoticeIndex { asset ->
        assertEquals("notices/index.json", asset)
        """{"libraries":[${rows.joinToString(",")}]}"""
    })

    private fun entry(
        group: String = "org.example",
        name: String = "paper-lantern",
        version: String = "1.2",
        title: String = "Paper Lantern",
        license: String = "Apache-2.0",
        source: String = OfficialPage.Apache.url,
        files: List<String> = listOf(short),
    ): String = """{
        "group":"$group", "name":"$name", "version":"$version", "title":"$title",
        "license":"$license", "source":"$source", "files":[${files.joinToString(",") { "\"$it\"" }}]
    }"""

    @Test
    fun onlyCompleteLowercaseFilenamesBecomeAssetPaths() {
        assertEquals("notices/$short", NoticeFile.parse(short)?.path)
        assertEquals("notices/$full", NoticeFile.parse(full)?.path)
        val invalid = listOf(
            null, 123, "", short.uppercase(), "ABCDEF0123456789.txt", "0".repeat(15) + ".txt",
            "0".repeat(17) + ".txt", "a".repeat(63) + ".txt", "a".repeat(65) + ".txt",
            "g".repeat(16) + ".txt", short.removeSuffix(".txt"), " $short", "$short\n",
            "notices/$short", "../$short", "folder\\$short", "/$short", "$short.extra",
            "$short?preview", "https://example.org/$short", short.replace('.', '/'),
        )
        for (value in invalid) assertNull(value.toString(), NoticeFile.parse(value))
    }

    @Test
    fun missingOrMalformedCatalogDiffersFromAnEmptyCatalog() {
        assertNull(readNoticeIndex { throw FileNotFoundException() })
        for (bad in listOf("", "[", "[]", "{}", """{"libraries":null}""", """{"libraries":{}}""",
            """{"libraries":[]} trailing""")) {
            assertNull(bad, readNoticeIndex { bad })
        }
        assertEquals(NoticeIndex(emptyList(), skippedRows = false), catalog())
    }

    @Test
    fun sortsByDisplayTitleAndRetainsDifferentCoordinatesAndVersions() {
        val index = catalog(
            entry(name = "zephyr", title = "Zephyr"),
            entry(title = "aster", version = "1.3"),
            entry(title = "aster", version = "1.2"),
            entry(title = "aster", group = "com.example"),
        )
        assertFalse(index.skippedRows)
        assertEquals(listOf("com.example:paper-lantern:1.2", "org.example:paper-lantern:1.2",
            "org.example:paper-lantern:1.3", "org.example:zephyr:1.2"), index.libraries.map { it.id })
        val first = index.libraries.first()
        assertEquals("1.2 · Apache-2.0", first.meta)
        assertEquals(OfficialPage.Apache, first.source)
        assertTrue(first.matches(AboutQuery("aster COM.EXAMPLE apache lantern 1.2")))
        assertFalse(first.matches(AboutQuery("aster org.example")))
    }

    @Test
    fun badRowsDoNotHideValidNeighborsOrInventMetadata() {
        val index = catalog("null", "42", "{}", entry(name = " "), entry(title = " ", license = ""),
            """{"name":"aster","version":42,"license":"Sample","files":["$full"],"source":true}""",
            """{"name":"breeze","title":null,"files":[]}""")
        assertTrue(index.skippedRows)
        assertEquals(listOf("aster", "breeze", "paper-lantern"), index.libraries.map { it.title })
        assertEquals(listOf("Sample", "", "1.2"), index.libraries.map { it.meta })
        assertTrue(index.libraries[1].incomplete)
        assertTrue(index.libraries.all { it.source == null })
    }

    @Test
    fun manifestSourcesAndUnrecognizedFilesCannotControlReads() {
        val row = catalog(entry(source = "https://example.org/license", files = listOf(
            "../$short", "https://example.org/$short", "notices/index.json", "$short.html", full,
        ))).libraries.single()
        assertNull(row.source)
        assertTrue(row.incomplete)
        val reads = mutableListOf<String>()
        val text = readNoticeText(row) { path ->
            reads.add(path)
            "Illustrative notice."
        }
        assertEquals(listOf("notices/$full"), reads)
        assertEquals(listOf("Illustrative notice."), text.single().paragraphs)
    }

    @Test
    fun duplicateEntriesContributeEachFileOnceInManifestOrder() {
        val row = catalog(entry(files = listOf(full, full)), entry(files = listOf(short, full))).libraries.single()
        assertFalse(row.incomplete)
        assertEquals(listOf("notices/$full", "notices/$short"), row.files.map { it.path })
        val parts = readNoticeText(row) { if (it.endsWith(full)) "First" else "Second" }
        assertEquals(listOf(listOf("First"), listOf("Second")), parts.map { it.paragraphs })
    }

    @Test
    fun oneArtifactCanCarryMultipleLicenseLabelsWithoutOneMisleadingLink() {
        val row = catalog(entry(), entry(license = "MIT", source = OfficialPage.Mit.url,
            files = listOf(full)), entry()).libraries.single()
        assertEquals("1.2 · Apache-2.0 · MIT", row.meta)
        assertTrue(row.matches(AboutQuery("mit paper")))
        assertEquals(2, row.files.size)
        assertNull(row.source)
    }

    @Test
    fun colonsAndPercentSignsInFieldsDoNotCollideOrChangeSearchTerms() {
        val rows = catalog(entry(group = "org.example:work", name = "paper"),
            entry(group = "org.example", name = "work:paper"),
            entry(group = "org.example", name = "work%3Apaper")).libraries
        assertEquals(3, rows.map { it.id }.distinct().size)
        assertTrue(rows.first { it.name == "work:paper" }.matches(AboutQuery("work:paper")))
    }

    @Test
    fun missingAndBlankFilesKeepTheirPlaceBesideReadableNotices() {
        val empty = "1111111111111111.txt"
        val row = catalog(entry(files = listOf(short, empty, full))).libraries.single()
        val parts = readNoticeText(row) { path ->
            when (path) {
                "notices/$short" -> throw FileNotFoundException()
                "notices/$empty" -> "  \r\n\t"
                else -> "Aster\r\n\r\nLine one\nline two."
            }
        }
        assertEquals(listOf(true, true, false), parts.map { it.unavailable })
        assertEquals(listOf("Aster", "Line one line two."), parts.last().paragraphs)
        val match = parts.last().matching(AboutQuery("TWO one"))
        assertEquals(3, match.number)
        assertEquals(listOf("Line one line two."), match.paragraphs)
        val omitted = parts.last().matching(AboutQuery("hidden"))
        assertTrue(omitted.paragraphs.isEmpty())
        assertFalse(omitted.unavailable)
        assertTrue(parts.first().matching(AboutQuery("hidden")).unavailable)
        assertEquals(parts.last(), parts.last().matching(AboutQuery("")))
    }

    @Test
    fun reflowPreservesParagraphsUnicodeAndTheEndOfLongText() {
        val tail = "sample ".repeat(5000) + "end."
        val raw = "\uFEFF  North star  \r\n  and moon. \r  \r\n  \n© 星\n\n$tail"
        assertEquals(listOf("North star and moon.", "© 星", tail), noticeParagraphs(raw))
    }
}
