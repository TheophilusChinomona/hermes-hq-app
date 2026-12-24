package com.hqbot.android

import android.text.Spanned
import android.text.style.URLSpan
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import androidx.test.espresso.matcher.ViewMatchers
import org.junit.Assert.*
import java.util.concurrent.atomic.AtomicInteger

/** Tap an actual glyph in the native Markdown view, including on a narrow or wrapped line. */
private fun ChatPrefsQaFlows.tapProofLink(url: String) {
    var glyph = Offset.Unspecified
    Espresso.onView(ViewMatchers.withText("See the proof today.")).check { view, missing ->
        if (missing != null) throw missing
        val reply = view as ReplyTextView
        val text = reply.text as Spanned
        val span = text.getSpans(0, text.length, URLSpan::class.java).single { it.url == url }
        val at = text.getSpanStart(span) + 1
        val layout = checkNotNull(reply.layout)
        val line = layout.getLineForOffset(at)
        val location = IntArray(2)
        reply.getLocationInWindow(location)
        glyph = Offset(location[0] + reply.totalPaddingLeft - reply.scrollX + layout.getPrimaryHorizontal(at),
            location[1] + reply.totalPaddingTop - reply.scrollY + (layout.getLineTop(line) + layout.getLineBottom(line)) / 2f)
    }
    // Send a single down/up pair through Compose and the embedded TextView. Espresso's
    // wall-clock click may become a long press when the emulator is under load.
    val bubble = ui.onNode(hasTestTag("bubble-assistant") and transcript)
    val bounds = bubble.fetchSemanticsNode().boundsInWindow
    assertTrue("The glyph must be visible inside its reply", bounds.contains(glyph))
    bubble.performTouchInput { click(glyph - bounds.topLeft) }
}

internal fun ChatPrefsQaFlows.composerAndLinks() {
    val words = write("Compare  both\nbefore choosing")
    val url = wire.proofUrl
    val message = "See [the proof]($url) today."
    wire.history += obj("row_id" to 2, "role" to "assistant", "content" to message)
    wire.event("message.complete", "run_id" to "guide", "row_id" to 2, "text" to message)
    node(hasTestTag("bubble-assistant") and transcript)
    tapProofLink(url)
    node(dialog and hasText("Open this link?"))
    node(dialog and hasText(url))
    node(dialog and hasText("Open in browser") and hasClickAction())
    tap(dialog and hasText("Cancel"))
    chat(draft = words)
    assertTrue(state { browserTabs.isEmpty() })

    settings()
    toggle("links", "Open links after review", false)
    segment(COMPOSER_LAYOUT, "Classic")
    backToChat(words)
    val toolbar = hasAnyAncestor(hasTestTag("composer.tools"))
    node(toolbar and hasContentDescription("Commands"))
    node(toolbar and hasText("Test model"))
    tapProofLink(url)
    node(hasText("Use in draft") and hasClickAction())
    absent(hasText("Open this link?"))
    tapText("Reply")
    val quoted = words.copy(quote = message)
    chat(draft = quoted)
    tap(toolbar and hasContentDescription("Add link"))
    val guide = url.removeSuffix("/proof").removePrefix("https://") + "/guide"
    type(hasTestTag("link-url"), "ftp://$guide")
    tag("link-attach").assertIsNotEnabled()
    type(hasTestTag("link-url"), guide)
    tapTag("link-attach")
    tag("draft-link-0")
    val attached = quoted.copy(links = listOf("https://$guide"))
    chat(draft = attached)
    reopenMaple(attached)
    node(toolbar and hasContentDescription("Add link"))
    tag("draft-link-0")
    search("Composer layout", "classic compact message toolbar", COMPOSER_LAYOUT)
    node(hasText("Classic") and isSelected())
    segment(COMPOSER_LAYOUT, "Compact")
    toggle("links", "Open links after review", true)
    backToChat(attached)
    absent(hasTestTag("composer.tools"))
    tapTag("remove-link-0")
    chat(draft = quoted)
    icon("Remove reply")
    chat(draft = words)
    tapProofLink(url)
    node(dialog and hasText(url))
    tap(dialog and hasText("Cancel"))
    assertTrue(state { browserTabs.isEmpty() })
}

internal fun ChatPrefsQaFlows.attachmentCeiling() {
    val originalDraft = write("Keep my print instructions")
    val shared = state { SharedDoc.SETTINGS.project(prefs) }
    fun localOnly() {
        val projection = state { SharedDoc.SETTINGS.project(prefs) }
        assertTrue(sameJson(shared, projection))
        // Apply the projected settings to a second device's independent local value.
        val peer = obj("attachmentMB" to 7)
        SharedDoc.SETTINGS.adopt(peer, projection)
        assertEquals(7, peer.fileLimit())
    }
    fun limit(mb: Int) {
        val slider = hasAnyAncestor(hasTestTag("setting-attachmentMB")) and
            SemanticsMatcher.keyIsDefined(SemanticsActions.SetProgress)
        node(slider).performScrollTo().performSemanticsAction(SemanticsActions.SetProgress) { it(mb.toFloat()) }
        node(hasText("$mb MB · Up to 16 files per message"))
        waitState("committed attachment size") { prefs.optInt("attachmentMB") == mb }
        localOnly()
    }

    fun finishTransfer(job: kotlinx.coroutines.Job) {
        until("attachment transfer finished") { job.isCompleted }
        assertFalse(job.isCancelled)
        assertTrue(state { transfers.isEmpty() })
    }

    // Check both entry points without touching the system clipboard or file picker.
    fun inMemory(name: String, bytes: ByteArray) {
        val file = FileContent(Picked(id(), name, "text/plain", bytes.size), bytes)
        finishTransfer(state { checkNotNull(attach(listOf(file))) })
    }

    fun stage(vararg files: Pair<String, ByteArray>) {
        val opens = files.map { AtomicInteger() }
        val sources = files.mapIndexed { index, (name, bytes) ->
            AttachmentSource(name, "text/plain", imported = true) {
                check(opens[index].incrementAndGet() == 1)
                bytes.inputStream()
            }
        }
        finishTransfer(state { checkNotNull(attachSources(sources)) })
        opens.forEach { assertEquals(1, it.get()) }
    }

    search("Largest Attachment", "upload size megabytes", "attachmentMB")
    limit(1)
    backToChat(originalDraft)
    val below = ByteArray(FILE_MB - 1) { 'a'.code.toByte() }
    val exact = ByteArray(FILE_MB) { ('A'.code + it % 23).toByte() }
    val over = exact + 'Z'.code.toByte()
    stage("under.txt" to below)
    inMemory("exact.txt", exact)
    val kept = state { draft() }
    assertEquals(listOf("under.txt", "exact.txt"), kept.files.map { it.name })
    assertEquals(listOf(FILE_MB - 1, FILE_MB), kept.files.map { it.bytes })
    assertEquals(originalDraft.copy(files = kept.files), kept)
    tag("draft-attachments")
    stage("discard.txt" to "Not retained".toByteArray(), "over.txt" to over)
    node(hasText("This file exceeds the available attachment limit. Choose a smaller file."))
    chat(draft = kept)
    absent(hasContentDescription("Remove discard.txt"))
    absent(hasContentDescription("Remove over.txt"))
    reopenMaple(kept)
    assertEquals(1, state { prefs.fileLimit() })
    inMemory("over.txt", over)
    node(hasText("This file exceeds the available attachment limit. Choose a smaller file."))
    chat(draft = kept)
    val vault = AttachmentStore(disk, accountId)
    assertArrayEquals(below, vault.read(kept.files.first()))
    assertArrayEquals(exact, vault.read(kept.files.last()))
    icon("Remove under.txt")
    val remaining = kept.copy(files = kept.files.drop(1))
    chat(draft = remaining)
    until("only the removed file was discarded") { !vault.present(kept.files.first()) }
    assertTrue(vault.present(kept.files.last()))
    settings()
    limit(2)
    backToChat(remaining)
    stage("over.txt" to over)
    val accepted = state { draft() }
    assertEquals(listOf("exact.txt", "over.txt"), accepted.files.map { it.name })
    assertEquals(kept.files.last(), accepted.files.first())
    assertArrayEquals(over, vault.read(accepted.files.last()))
    reopenMaple(accepted)
    assertEquals(2, state { prefs.fileLimit() })
    localOnly()
}
