package com.hqbot.android

import android.content.ClipboardManager
import android.os.Build
import androidx.compose.ui.test.*
import androidx.test.platform.app.InstrumentationRegistry
import okhttp3.HttpUrl
import okhttp3.mockwebserver.MockResponse
import org.junit.Assert.*
import java.util.concurrent.CopyOnWriteArrayList

/** Page boundaries are server-selected character offsets. The first page ends in a surrogate pair. */
internal class AssistQaPages {
    private val chunks by lazy {
        linkedMapOf(
            0 to "Leaf proof number 1\n".repeat(950) + "🎨",
            19001 to "Leaf proof number 2\n".repeat(981),
            38621 to "Leaf proof number 3\n".repeat(120) + "End of the paper chart.",
        )
    }
    val full by lazy { chunks.values.joinToString("") }
    val total by lazy { full.codePointCount(0, full.length) }
    val reads = CopyOnWriteArrayList<String>()
    @Volatile var open = false
    @Volatile var available = false
    @Volatile var allowCopy = false

    fun read(url: HttpUrl): MockResponse {
        val path = "/api/plugins/hermes-hq-performance/sessions/room/messages/53/content"
        check(open && url.queryParameter("profile") == "default")
        val result = obj("profile" to "default", "session_id" to "room", "row_id" to 53)
        if (url.encodedPath == path) {
            check(allowCopy && url.queryParameterNames == setOf("profile"))
            allowCopy = false
            reads += "full"
            result.put("content", full)
        } else {
            check(url.encodedPath == "$path/preview" && url.queryParameter("max_chars") == "20000")
            val offset = checkNotNull(url.queryParameter("offset")?.toIntOrNull())
            val chunk = chunks.getValue(offset)
            reads += offset.toString()
            if (!available) return MockResponse().setResponseCode(503)
            result.put("schema", "tool.preview.v1").put("offset", offset).put("content", chunk)
                .put("total_chars", total).put("next_offset", chunks.keys.firstOrNull { it > offset })
        }
        return MockResponse().setHeader("Content-Type", "application/json").setBody(result.toString())
    }
}

private fun AssistQa.copyFromLastPage() {
    val clipboard = checkNotNull(InstrumentationRegistry.getInstrumentation().targetContext
        .getSystemService(ClipboardManager::class.java))
    fun expect(label: String, text: String) {
        app.until("clipboard for $label") {
            app.ui.runOnIdle { clipboard.primaryClipDescription?.label?.toString() == label }
        }
        val clip = app.ui.runOnIdle { checkNotNull(clipboard.primaryClip) }
        assertEquals(label, clip.description.label.toString())
        assertEquals(text, clip.getItemAt(0).text.toString())
    }
    try {
        gate.pages.allowCopy = true
        app.tap(dialog and hasTestTag("step.copy"))
        app.node(dialog and hasText("Copied."))
        expect("Tool output", gate.pages.full)
        val summary = dialog and hasText("Copy step summaries") and hasClickAction()
        app.node(summary).performScrollTo().assertIsDisplayed()
        app.tap(summary)
        expect("Step summaries", "Measure stock · Completed — Four leaves\nChart proof · Completed — Deckle chart")
    } finally {
        if (Build.VERSION.SDK_INT >= 28) app.ui.runOnIdle {
            if (clipboard.primaryClipDescription?.label?.toString() in listOf("Tool output", "Step summaries")) {
                clipboard.clearPrimaryClip()
            }
        }
    }
}

internal fun AssistQa.fullOutputAndTurnSummaries() {
    val output = gate.pages
    savedRow(49, "tool", "Earlier turn", "name" to "Arrange type")
    savedRow(50, "user", "Prepare the paper proof.")
    savedRow(51, "tool", "Four leaves\nSecond line", "name" to "Measure stock")
    savedRow(53, "tool", "Deckle chart", "name" to "Chart proof",
        "display_payload_ref" to obj("schema" to "tool.content.v1", "profile" to "default",
            "session_id" to "room", "row_id" to 53, "bytes" to output.full.toByteArray().size))
    savedRow(54, "user", "Set the ribbon aside.")
    savedRow(55, "tool", "Later turn", "name" to "Sort ribbon")
    reopen()
    action("Tool Calls")
    app.node(hasText("4 loaded steps"))
    app.type(hasTestTag("search-Search tool calls"), "Deckle")
    app.node(hasText("1 loaded step") and hasText("Copy step summaries"))
    assertTrue(output.reads.isEmpty())
    output.open = true
    app.tap(hasText("Chart proof") and hasText("Completed · Deckle chart"))
    app.node(dialog and hasText("Full tool results are unavailable on this gateway."))
    app.node(dialog and hasTestTag("step.copy")).assertIsNotEnabled()
    output.available = true
    app.tap(dialog and hasText("Try again"))
    fun page(start: Int, end: Int) {
        app.node(dialog and hasTestTag("step.range") and hasText("Characters $start–$end of ${output.total}"))
        app.node(dialog and hasTestTag("step.output")).assertIsDisplayed()
    }
    page(1, 19001)
    icon("Next output page")
    page(19002, 38621)
    icon("Next output page")
    page(38622, output.total)
    app.node(dialog and hasContentDescription("Next output page")).assertIsNotEnabled()
    app.node(dialog and hasTestTag("step.copy") and isEnabled())
    app.node(dialog and hasText("Copy step summaries") and isEnabled())
    val reads = listOf("0", "0", "19001", "38621")
    assertEquals(reads, output.reads.toList())
    // Match GatewayDeviceTest's opt-in for an isolated device clipboard.
    if (InstrumentationRegistry.getArguments().getString("fixtureClipboard") == "true") {
        copyFromLastPage()
        assertEquals(reads + "full", output.reads.toList())
    }
    icon("Back")
    app.node(hasTestTag("search-Search tool calls") and hasText("Deckle"))
    backToChat()
}
