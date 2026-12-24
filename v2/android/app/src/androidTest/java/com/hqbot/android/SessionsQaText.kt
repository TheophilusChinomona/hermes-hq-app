@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package com.hqbot.android

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.MonitoringInstrumentation
import androidx.test.runner.intent.IntentStubberRegistry
import com.hqbot.android.SessionsQaData.ANSWER
import com.hqbot.android.SessionsQaData.BOOKLET
import com.hqbot.android.SessionsQaData.EARLIEST
import com.hqbot.android.SessionsQaData.FIRST
import com.hqbot.android.SessionsQaData.HOME_DRAFT
import com.hqbot.android.SessionsQaData.MATCHES
import com.hqbot.android.SessionsQaData.MIDDLE
import com.hqbot.android.SessionsQaData.OLD
import com.hqbot.android.SessionsQaData.OLDEST
import com.hqbot.android.SessionsQaData.PASSAGE
import com.hqbot.android.SessionsQaData.PRIVATE
import com.hqbot.android.SessionsQaData.PROMPT
import com.hqbot.android.SessionsQaData.QUESTION
import com.hqbot.android.SessionsQaData.QUOTED
import com.hqbot.android.SessionsQaData.SIDE_DRAFT
import com.hqbot.android.SessionsQaData.SOURCE
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import java.util.concurrent.CopyOnWriteArrayList

/** Cancel at the instrumentation boundary. No chooser, provider, real file or clipboard is used.
 * Capture the file while the ticket still owns it, before Android delivers RESULT_CANCELED. */
internal class SessionsQaDestinations {
    data class Launch(val intent: Intent, val file: TranscriptFile?)
    val launches = CopyOnWriteArrayList<Launch>()
    private var installed = false

    fun intercept(current: () -> HqModel) {
        check(InstrumentationRegistry.getInstrumentation() is MonitoringInstrumentation)
        check(!installed && !IntentStubberRegistry.isLoaded())
        IntentStubberRegistry.load { intent ->
            launches += Launch(Intent(intent), current().exportFile)
            Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null)
        }
        installed = true
    }

    fun close() {
        if (installed) IntentStubberRegistry.reset()
        installed = false
    }
}

@Suppress("DEPRECATION")
private fun SessionsQaUi.checkShare(expected: String) {
    val deliveries = wire.destinations.launches
    until("intercepted share") { deliveries.isNotEmpty() }
    val capture = deliveries.single()
    assertNull(capture.file)
    assertEquals(Intent.ACTION_CHOOSER, capture.intent.action)
    val send = checkNotNull(capture.intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT))
    assertEquals(Intent.ACTION_SEND, send.action)
    assertEquals("text/plain", send.type)
    assertEquals(expected, send.getStringExtra(Intent.EXTRA_TEXT))
    assertFalse(send.hasExtra(Intent.EXTRA_STREAM))
    assertNull(send.data)
    send.clipData?.let { clip ->
        for (index in 0 until clip.itemCount) {
            val item = clip.getItemAt(index)
            assertNull(item.uri)
            assertNull(item.intent)
            assertEquals(expected, item.text?.toString())
        }
    }
}

internal fun SessionsQaUi.excerpt() {
    wire.destinations.intercept(current)
    folio()
    type(QUESTION)
    rows(FIRST, SOURCE)
    replyMenu(SOURCE)
    messageAction("Share")
    checkShare(SOURCE)
    assertTrue(read { draft().quote.isEmpty() && draft().text == QUESTION })
    gone(hasText("Select text") and hasClickAction())
    replyMenu(SOURCE)
    messageAction("Select text")
    val field = hasTestTag("excerpt")
    val selection = hasText("Quote selection") and hasClickAction()
    seen(selection).assertIsNotEnabled()
    val start = SOURCE.indexOf(PASSAGE)
    val end = start + PASSAGE.length
    // A selection beginning halfway through the preceding surrogate pair is not a valid quote.
    val split = SOURCE.indexOf("🪶") + 1
    seen(field).performTextInputSelection(TextRange(split, end))
    seen(hasText((end - split).toString() + " characters selected"))
    seen(selection).assertIsNotEnabled()
    seen(field).performTextInputSelection(TextRange(start, end))
    seen(hasText(PASSAGE.length.toString() + " characters selected"))
    tap(selection)
    seen(hasContentDescription("Remove reply"))
    seen(composer and hasText(QUESTION))
    assertEquals(PASSAGE, read { draft().quote })
    saved("default", "folio", QUESTION, PASSAGE)
    relaunch()
    folio()
    chat("folio", draft = QUESTION)
    seen(hasText(PASSAGE))
    assertEquals(PASSAGE, read { draft().quote })
    val input = read { draft().input }
    wire.expect("send folio")
    tap(hasTestTag("send"))
    state("quoted prompt admitted") { chat?.running == true && sending.isEmpty() && draft().empty }
    read {
        val sent = chat!!.rows.last()
        assertEquals(PASSAGE, sent.quote)
        assertEquals(QUESTION, sent.text)
    }
    val prompt = wire.prompts.single()
    assertEquals(QUOTED, prompt.getString("text"))
    assertEquals("hq-$input", prompt.getString("submission_id"))
    wire.finishPrompt()
    state("reply complete") { chat?.running == false && chat?.rows?.lastOrNull()?.text == ANSWER }
    until("sent quote cleared from disk") { disk.read("$account/draft/" + threadKey("default", "folio")) == null }
    relaunch()
    folio()
    chat("folio", draft = "")
    assertTrue(read { draft().quote.isEmpty() })
    rows(FIRST, SOURCE, QUOTED, ANSWER)
    assertEquals(1, wire.destinations.launches.size)
    home()
}

/** Hermes produces the artifact. Independently render each fake protocol response from the
 * complete gateway transcript, including rows the device has never paged in. */
internal fun SessionsQaChat.exportFixture(format: String, redact: Boolean): String {
    val entries = rows.map { row ->
        val raw = row.getString("content")
        val text = if (redact) raw.replace(PRIVATE, "[redacted]") else raw
        val names = row.rows("attachments").map { it.getString("name") }
        obj("role" to row.getString("role"), "content" to text, "files" to JSONArray(names))
    }
    fun words(row: JSONObject) = (listOf(row.getString("content")) + row.namesOf("files")).joinToString(" ")
    return when (format) {
        "json" -> obj("messages" to JSONArray(entries)).toString()
        "md" -> "# $title\n\n" + entries.joinToString("\n\n") { "## " + it.getString("role") + "\n" + words(it) }
        "html" -> "<!doctype html><title>$title</title>" + entries.joinToString("") { "<p>" + words(it) + "</p>" }
        else -> error("Unknown format")
    }
}

internal fun SessionsQaUi.export() {
    wire.destinations.intercept(current)
    folio()
    type(SIDE_DRAFT)
    val launches = wire.destinations.launches
    val choose = hasText("Choose location") and inDialog
    fun review() {
        action("Save transcript")
        seen(choose)
        seen(inDialog and hasText("Save the full transcript returned by the gateway.", substring = true))
        read {
            assertEquals("folio", exportRequest!!.chat.thread.sid)
            assertTrue(exportRequest!!.options.redact)
            assertEquals(TranscriptFormat.JSON, exportRequest!!.options.format)
        }
    }
    fun deliver(format: String, redact: Boolean) {
        wire.expect("export $format $redact")
        tap(choose)
    }
    fun file(ext: String, type: String, name: String, scrubbed: Boolean) {
        val count = launches.size
        deliver(ext, scrubbed)
        state("document request cancelled by instrumentation") {
            launches.size == count + 1 && exportFile == null && exportRequest == null
        }
        val launch = launches.last()
        val document = checkNotNull(launch.file)
        assertEquals(Intent.ACTION_CREATE_DOCUMENT, launch.intent.action)
        assertTrue(launch.intent.hasCategory(Intent.CATEGORY_OPENABLE))
        assertEquals(type, launch.intent.type)
        assertEquals(name, launch.intent.getStringExtra(Intent.EXTRA_TITLE))
        assertFalse(launch.intent.hasExtra(Intent.EXTRA_TEXT) || launch.intent.hasExtra(Intent.EXTRA_STREAM))
        assertNull(launch.intent.data)
        assertNull(launch.intent.clipData)
        assertEquals(account, document.owner)
        assertEquals(threadKey("default", "folio"), document.chatKey)
        assertEquals(name, document.name)
        assertEquals(ext, document.format.ext)
        assertEquals(wire.exports.last(), document.content)
        val text = document.content
        assertTrue(EARLIEST in text && BOOKLET in text && OLD in text && "Folios in drawer 102" in text)
        assertEquals(scrubbed, "[redacted]" in text)
        assertEquals(!scrubbed, PRIVATE in text)
        assertFalse(HOME_DRAFT in text || SIDE_DRAFT in text)
        when (ext) {
            "json" -> assertEquals(106, JSONObject(text).getJSONArray("messages").length())
            "md" -> assertEquals(106, text.lineSequence().count { it.startsWith("## ") })
            "html" -> assertEquals(106, Regex("<p>").findAll(text).count())
        }
        chat("folio", draft = SIDE_DRAFT)
    }
    state("only the latest page loaded") { chat?.older == 100 && chat?.rows?.size == 100 }
    assertTrue(read { chat!!.rows.none { it.text == EARLIEST } })
    review()
    dialog("Cancel")
    gone(choose)
    assertTrue(launches.isEmpty() && wire.exports.isEmpty())
    review()
    deliver("json", true)
    seen(inDialog and hasText("This gateway doesn’t offer that feature."))
    assertTrue(launches.isEmpty() && read { exportFile == null })
    deliver("json", true)
    seen(inDialog and hasText("This item changed. Refresh and review before saving."))
    assertTrue(launches.isEmpty() && read { exportFile == null })
    file("json", "application/json", "Proofcopy.json", true)
    review()
    dialog("Markdown")
    replace(inDialog and hasText("Filename") and hasSetTextAction(), "Folder/Review?.draft")
    dialog("Redact sensitive values")
    file("md", "text/markdown", "Review.md", false)
    review()
    dialog("HTML")
    file("html", "text/html", "Proofcopy.html", true)
    assertEquals(listOf(0), wire.offsets.toList())
    assertEquals(3, launches.size)
    assertEquals(3, wire.exports.size)

    // Share must fetch older pages without changing Find, the loaded page, or the draft.
    val expected = buildList {
        add(SessionsQaData.TITLE)
        add("You:\n$EARLIEST")
        add("Maple:\ntoken=$PRIVATE")
        for (n in 1..102) add("You:\nFolios in drawer $n")
        add("You:\n$PROMPT")
        add("Maple:\n$OLD")
    }.joinToString("\n\n", postfix = "\n")
    launches.clear()
    action("Find")
    val search = hasTestTag("search-Find in chat")
    replace(search, "drawer 100")
    seen(hasTestTag("match-count") and hasText("1 of 1"))
    action("Share")
    checkShare(expected)
    seen(search and hasText("drawer 100"))
    state("Find and original page preserved") { chat?.older == 100 && chat?.rows?.size == 100 }
    assertEquals(listOf(0, 100), wire.offsets.toList())
    seen(search).performKeyInput { pressKey(Key.Escape) }
    gone(search)
    seen(hasTestTag("transcript")).performScrollToNode(hasText("Load earlier messages"))
    tap("Load earlier messages")
    state("complete timeline") { loading.isEmpty() && chat?.older == null && chat?.rows?.size == 106 }
    assertEquals(BOOKLET, read { chat!!.rows.first().media.single().name })
    launches.clear()
    action("Share")
    checkShare(expected)
    assertEquals(listOf(0, 100, 100), wire.offsets.toList())
    chat("folio", draft = SIDE_DRAFT)
    home()
}

internal fun SessionsQaUi.find() {
    folio()
    type(SIDE_DRAFT)
    state("first page") { chat?.older == 7 && chat?.rows?.size == 2 }
    action("Find")
    val input = hasTestTag("search-Find in chat")
    replace(input, "copper")
    fun highlight(count: String, words: String): List<AnnotatedString.Range<SpanStyle>> {
        seen(hasTestTag("match-count") and hasText(count))
        val selected = seen(hasTestTag("current-match") and hasText(words), unmerged = true)
        selected.assertIsDisplayed()
        val annotated = selected.fetchSemanticsNode().config[SemanticsProperties.Text].single()
        assertEquals(words, annotated.text)
        if (words == OLDEST) {
            val layouts = mutableListOf<TextLayoutResult>()
            selected.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
            val glyph = layouts.single().getBoundingBox(words.indexOf("Copper")).center
            until("oldest occurrence scrolled into view") {
                val view = ui.onNodeWithTag("transcript").fetchSemanticsNode().boundsInRoot
                view.contains(selected.fetchSemanticsNode().positionInRoot + glyph)
            }
        }
        return annotated.spanStyles
    }
    val first = highlight("1 of 2", MATCHES)
    assertEquals(listOf(0, MATCHES.indexOf("COPPER")), first.map { it.start })
    assertTrue(first.all { it.end - it.start == 6 })
    assertNotEquals(first.first().item.background, first.last().item.background)
    seen(input).performKeyInput { pressKey(Key.Enter) }
    val second = highlight("2 of 2", MATCHES)
    assertEquals(first.map { it.item.background }.reversed(), second.map { it.item.background })

    tap("Load older")
    seen(hasText("This chat changed. Reopen it from Sessions."))
    state("rejected foreign page without moving the cursor") { loading.isEmpty() && chat?.older == 7 }
    rows("Look for metal samples.", MATCHES)
    assertEquals(second, highlight("2 of 2", MATCHES))
    tap("Load older")
    state("overlap de-duplicated") { loading.isEmpty() && chat?.older == 19 && chat?.rows?.size == 3 }
    assertEquals(second, highlight("2 of 3", MATCHES))
    tap(hasContentDescription("Next match"))
    highlight("3 of 3", MIDDLE)
    tap("Load older")
    state("all occurrences indexed") { loading.isEmpty() && chat?.older == null && chat?.rows?.size == 16 }
    highlight("3 of 4", MIDDLE)
    ui.onNodeWithText("Load older").assertDoesNotExist()
    seen(input).performKeyInput { pressKey(Key.F3) }
    highlight("4 of 4", OLDEST)
    tap(hasContentDescription("Next match"))
    assertEquals(first, highlight("1 of 4", MATCHES))
    seen(input).performKeyInput {
        keyDown(Key.ShiftLeft)
        pressKey(Key.Enter)
        keyUp(Key.ShiftLeft)
    }
    highlight("4 of 4", OLDEST)
    tap(hasContentDescription("Previous match"))
    highlight("3 of 4", MIDDLE)
    assertEquals(listOf(0, 7, 7, 19), wire.offsets.toList())
    seen(input).performKeyInput { pressKey(Key.Escape) }
    gone(input)
    chat("folio", draft = SIDE_DRAFT)
    home()
}
