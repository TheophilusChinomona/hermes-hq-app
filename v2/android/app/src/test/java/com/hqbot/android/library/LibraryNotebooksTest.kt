package com.hqbot.android.library

import com.hqbot.android.notebooks.NotebookFixtures
import com.hqbot.android.notebooks.NotebookIntegration
import com.hqbot.android.notebooks.workspaceNoteLink
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class LibraryNotebooksTest {
    @Test fun demoFollowsVerifiedNoteLinksAndReadsTwoSheetsWithoutNetwork() = runBlocking {
        val api = LibraryFixture(true)
        val client = LibraryClient(api)
        val guide = LibraryFile(api.profile, "/Studio/Field guide.md", "studio-main")
        val base = requireNotNull(NotebookRoute.start(guide, "/Studio"))
        val copy = requireNotNull(client.notebook(guide, null, guide.name, base))
        val target = requireNotNull(workspaceNoteLink(base.name, "Materials/Finish%20notes.md#Soft%20matte"))
        val next = client.linkedFile(guide, base, copy, target)
        assertEquals("/Studio/Materials/Finish notes.md", next.path)
        assertEquals(guide.session, next.session)
        assertEquals(guide.profile, next.profile)
        val note = client.notebook(next, null, next.name, base.copy(name = target))!!
        assertTrue(note.preview.text!!.contains("Oak needs two light coats"))
        val inventory = LibraryFile(api.profile, "/Studio/Inventory.xlsx", "studio-main")
        val sheet = client.notebook(inventory, null, inventory.name, null)!!
        assertEquals(NotebookIntegration.WORKBOOK, sheet.kind)
        assertNull(sheet.preview.text)
        assertTrue(sheet.bytes.size > 200)
        assertTrue(api.calls.isEmpty())
    }

    @Test fun singleGrantNeverResolvesAWorkspaceAndLargeInputsStayOutOfPreview() = runBlocking {
        val api = LibraryFixture()
        val client = LibraryClient(api)
        val book = LocalSelection("Pick.xlsx", NotebookFixtures.workbook())
        assertSame(book.bytes, client.notebook(null, book, book.name, null)?.bytes)
        val large = LocalSelection("Too big.csv", ByteArray(NotebookIntegration.DELIMITED.byteLimit + 1))
        assertTrue(runCatching { client.notebook(null, large, large.name, null) }.isFailure)
        val nested = LibraryFile("Studio", "/work-two/Guide.md", "room")
        assertNull(NotebookRoute.start(nested, "/work"))
        assertNull(NotebookRoute.start(nested, null))
        assertTrue(api.calls.isEmpty())
    }

    @Test fun followingALinkRejectsMissingSymlinkedAndChangedFiles() = runBlocking {
        val api = LibraryFixture()
        val client = LibraryClient(api, "room", "/work")
        val source = LibraryFile("Studio", "/work/Guide.md", "room")
        val scope = NotebookRoute("/work", "Guide.md")
        val content = "# Guide".toByteArray()
        var stamp = "saved"
        var symbolic = false
        var redirected = false
        api.fetch = { _, _ -> content }
        api.get = { path, bot ->
            assertEquals("Studio", bot)
            when {
                path.startsWith("/api/fs/list?path=%2Fwork%2FNotes") ->
                    json("entries" to jsonArray(listOf(json("name" to "Finish.md"))))
                path.startsWith("/api/fs/list") ->
                    json("entries" to jsonArray(listOf(json("name" to "Notes", "isDirectory" to true, "isSymlink" to symbolic))))
                path.startsWith("/api/fs/stat") -> {
                    assertTrue(path.endsWith("&session_id=room"))
                    val name = if ("Guide" in path) source.path else if (redirected) "/elsewhere/Finish.md" else "/work/Notes/Finish.md"
                    json("path" to name, "size" to content.size, "stamp" to stamp)
                }
                else -> error("Unexpected request")
            }
        }
        val snapshot = client.notebook(source, null, source.name, scope)!!
        val target = "Notes/Finish.md"
        suspend fun follow(link: String) = client.linkedFile(source, scope, snapshot, link)
        assertEquals("/work/Notes/Finish.md", follow(target).path)
        for (bad in listOf("Old/Finish.md", "../Finish.md", "notes/Finish.md", "Notes/Finish.exe"))
            assertTrue(runCatching { follow(bad) }.isFailure)
        symbolic = true
        assertTrue(runCatching { follow(target) }.isFailure)
        symbolic = false
        redirected = true
        assertTrue(runCatching { follow(target) }.isFailure)
        redirected = false
        stamp = "updated"
        assertTrue(runCatching { follow(target) }.isFailure)
        api.accountId = "different"
        assertTrue(runCatching { follow(target) }.isFailure)
        assertEquals(1, api.calls.count { "/download?" in it })
    }
}
