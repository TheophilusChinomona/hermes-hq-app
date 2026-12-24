package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import org.junit.Assert.*

/** Source handles, stored chat IDs and live runtime IDs are deliberately different. */
internal enum class InsightsQaSource(
    val key: String, val label: String, val handle: String, val sid: String, val title: String, val folder: String,
    val question: String, val answer: String, val last: String,
) {
    CLAUDE("claude", "Claude Code", "foreign:c7", "binding-review", "Lay out the jacket", "covers",
        "Where should the title go?", "Align it with the spine.", "The jacket proof is ready."),
    CODEX("codex", "Codex", "foreign:x4", "folio-review", "Repair the index", "folios",
        "Where are the missing pages?", "They follow the insert.", "The repaired index has six pages.");

    fun record() = obj("id" to handle, "source" to key, "title" to title, "cwd" to "/paper/" + folder,
        "turn_count" to 4, "excerpt" to question)
    fun thread(owner: String) = obj("id" to sid, "profile" to owner, "title" to title,
        "cwd" to "/paper/" + folder, "preview" to last, "message_count" to 4)
    fun history() = JSONArray()
        .put(obj("row_id" to 41, "role" to "user", "content" to question))
        .put(obj("row_id" to 42, "role" to "assistant", "content" to answer))
        .put(obj("row_id" to 43, "role" to "user", "content" to "Check the revised proof."))
        .put(obj("row_id" to 44, "role" to "assistant", "content" to last))
}

private class InsightsForeignLibrary(private val wire: InsightsQaGateway, val source: InsightsQaSource) {
    private val paged = source == InsightsQaSource.CODEX
    private var listed = false
    private var previewed = false
    @Volatile var writes = 0
        private set

    fun directory() = wire.call("session.foreign.list", "limit" to 50) {
        listed = false
        previewed = false
        obj("sessions" to JSONArray(InsightsQaSource.entries.map { it.record() }),
            "host" to "Book room", "unreadable" to 2)
    }

    fun filtered() = wire.call("session.foreign.list", "limit" to 50, "source" to source.key) {
        listed = !paged
        val first = if (paged) obj("id" to "foreign:other", "source" to source.key, "title" to "Set margins",
            "cwd" to "/paper/margins", "turn_count" to 2) else source.record()
        obj("sessions" to JSONArray().put(first), "host" to "Book room", "next_offset" to 1.takeIf { paged })
    }

    fun more() = wire.call("session.foreign.list", "limit" to 50, "source" to source.key, "offset" to 1) {
        check(paged && !listed)
        listed = true
        obj("sessions" to JSONArray().put(source.record()))
    }

    fun preview() = wire.call("session.foreign.preview", "id" to source.handle) {
        check(listed)
        previewed = true
        val transcript = source.history()
        obj("cwd" to "/paper/" + source.folder, "total" to 4, "truncated" to true,
            "messages" to JSONArray().put(transcript.getJSONObject(0)).put(transcript.getJSONObject(1)),
            "already_imported" to source.sid.takeIf { writes == 1 })
    }

    fun copyOnce(loseReceipt: Boolean) = wire.call("session.foreign.import", "id" to source.handle) {
        check(listed && previewed && writes == 0)
        wire.save(source)
        writes++
        // The copy is durable before the receipt. A second import would be a duplicate.
        obj("already_imported" to false, "session_id" to source.sid.takeUnless { loseReceipt })
    }
}

private fun InsightsQaFlows.browse(library: InsightsForeignLibrary, again: Boolean) {
    val source = library.source
    library.directory()
    if (again || wire.scenario == InsightsQaCase.IMPORT_RECOVERY) search(InsightsQaPage.IMPORT)
    else more(InsightsQaPage.IMPORT)
    row("Couldn’t read 2 conversations")
    absent(hasContentDescription("Pin Import Sessions"))
    library.filtered()
    tap(source.label)
    if (source == InsightsQaSource.CODEX) {
        item(action("Set margins"))
        enter("FOLIOS")
        row("No matches")
        library.more()
        choose("Load more")
    } else {
        enter("COVERS")
    }
    item(action(source.title) and hasText(source.label + " · " + source.folder + " · 4 messages\n" + source.question))
    absent(hasText("Set margins"))
    absent(action("Load more"))
    library.preview()
    choose(source.title)
    row("Showing part of this conversation")
    row(source.question)
    row(source.answer)
    absent(hasText(source.last))
    wire.settled()
    inWorkspace()
}

private fun InsightsQaFlows.readChat(source: InsightsQaSource, ordinal: Int, previousReads: Int) {
    val transcript = hasTestTag("transcript")
    await(hasTestTag("composer") and isEnabled())
    // A finished Markdown reply is an Android TextView embedded in the Compose transcript.
    eventually { ui.runOnIdle { model().chat?.rows?.lastOrNull()?.text == source.last } }
    await(hasTestTag("bubble-assistant") and hasAnyAncestor(transcript))
    androidx.test.espresso.Espresso.onView(androidx.test.espresso.matcher.ViewMatchers.withText(source.last))
        .check(androidx.test.espresso.assertion.ViewAssertions.matches(androidx.test.espresso.matcher.ViewMatchers.isDisplayed()))
    item(hasText(source.question), transcript)
    eventually {
        wire.archiveReads > previousReads && ui.runOnIdle {
            model().threads.any { it.profile == wire.owner && it.sid == source.sid && it.preview == source.last }
        }
    }
    importedChat(source.sid)
    ui.runOnIdle {
        val m = model()
        assertEquals(threadKey(wire.owner, source.sid), m.chat?.thread?.key)
        assertEquals("Earlier paper study", m.threads.single { it.profile != wire.owner && it.sid == source.sid }.title)
        assertEquals(1, m.threads.count { it.profile == wire.owner && it.sid == source.sid })
        assertEquals("/paper/" + source.folder, m.threads.single { it.profile == wire.owner && it.sid == source.sid }.cwd)
        assertEquals(listOf(source.question, source.answer, "Check the revised proof.", source.last),
            m.chat?.rows?.map { it.text })
        assertTrue(m.draft().empty)
    }
    assertEquals(ordinal, wire.archiveOpens)
    wire.settled()
}

internal fun InsightsQaFlows.sessions() {
    val lost = wire.scenario == InsightsQaCase.IMPORT_RECOVERY
    val source = checkNotNull(wire.source)
    val library = InsightsForeignLibrary(wire, source)
    val copy = "Import to " + wire.name
    browse(library, again = false)
    tap(copy)
    await(dialog and hasText("Import this conversation?")).assertIsDisplayed()
    await(dialog and hasText("Copy the full conversation to " + wire.name +
        ". The original stays on the gateway computer.")).assertIsDisplayed()
    click(dialog and action("Cancel"))
    tap("Close")
    item(action(source.title))
    assertEquals(0, library.writes)
    assertEquals(0, wire.archiveOpens)
    wire.settled()
    library.preview()
    choose(source.title)
    row(source.answer)
    tap(copy)
    await(dialog and action("Import"))
    val beforeCopy = wire.archiveReads
    library.copyOnce(lost)
    click(dialog and action("Import"))
    if (lost) {
        shown("Import not confirmed")
        absent(action(copy))
        assertEquals(1, library.writes)
        assertEquals(0, wire.archiveOpens)
        inWorkspace()
        library.preview()
        tap("Check again")
        tap("Open chat")
    }
    readChat(source, 1, beforeCopy)
    // Reselecting More clears only that tab's stack. The original Bot tab owns its draft.
    click(hasTestTag("tab-more"))
    await(hasTestTag("more.directory"))
    if (lost) {
        await(hasTestTag("search-Search pages and settings") and hasText(InsightsQaPage.IMPORT.search))
            .assertIsNotFocused()
        absent(hasText("Couldn’t confirm the import.", substring = true))
    }
    returnToChat()
    browse(library, again = true)
    absent(action(copy))
    val beforeReopen = wire.archiveReads
    tap("Open chat")
    readChat(source, 2, beforeReopen)
    assertEquals(1, library.writes)
}
