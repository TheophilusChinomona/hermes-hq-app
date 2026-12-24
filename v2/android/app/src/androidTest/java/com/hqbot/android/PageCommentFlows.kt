package com.hqbot.android

import android.webkit.WebView
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.*
import androidx.compose.ui.unit.dp
import androidx.test.espresso.Espresso
import androidx.test.espresso.matcher.ViewMatchers
import org.junit.Assert.*

/** No evaluateJavascript or fake navigation. Tap the first heading in the printed fixture. */
private fun DashboardDeviceFlows.tapPageHeading() {
    val page = await(hasTestTag("chat.page.targets")).assertIsDisplayed()
    Espresso.onView(ViewMatchers.isAssignableFrom(WebView::class.java)).check { view, missing ->
        if (missing != null) throw missing
        val web = view as WebView
        assertFalse(web.settings.javaScriptEnabled)
        assertTrue(web.settings.blockNetworkLoads)
        assertFalse(web.settings.allowContentAccess)
    }
    // Dispatch a single down/up sequence to the AndroidView in its own coordinates.
    // The page can move on screen as the previous dialog's keyboard goes away.
    page.performTouchInput { click(Offset(65.dp.toPx(), 55.dp.toPx())) }
}

internal fun DashboardDeviceFlows.pageComment() {
    val history = ui.runOnIdle { model().chat!!.rows.filter { it.role == "user" }.map { it.text } }
    assertEquals(listOf("Saved studio note"), history)
    wire.live.attachment(true)
    await(hasTestTag("chat-media")).performClick()
    await(hasTestTag("chat.page.layout"))
    val send = hasTestTag("chat.page.send")
    val whole = wire.scenario == DashboardQaCase.QUESTION
    val changed = wire.scenario == DashboardQaCase.STALE_PAGE
    if (whole) {
        input(hasTestTag("chat.page.ask.full"), QA_PAGE_QUESTION)
        icon("Review page question")
        await(dialog and hasText(QA_WHOLE_REQUEST))
    } else {
        tapTag("chat.page.comment")
        await(hasTestTag("chat.page.targets"))
        tapPageHeading()
        await(dialog and hasText("Heading · Proof count 12"))
        await(send).assertIsNotEnabled()
        input(hasTestTag("chat.page.note"), "Abandoned request")
        tap(dialog and hasText("Cancel"))
        gone(hasTestTag("chat.page.note"))
        scope()
        wire.gate.verify()
        tapPageHeading()
        input(hasTestTag("chat.page.note"), QA_PAGE_NOTE)
        await(dialog and hasText(QA_HEADING_REQUEST))
    }
    if (changed) wire.live.peerRevision() else wire.gate.allow("send reviewed note")
    tap(send)
    if (changed) {
        await(hasTestTag("chat.page.status") and hasText("The page changed.", substring = true))
        wire.gate.verify()
        scope()
        icon("Reload page")
        await(hasTestTag("chat.page.layout"))
        tapTag("chat.page.ask")
        await(hasText("Proof count 44"))
        Espresso.pressBack()
    } else {
        await(hasTestTag("chat.page.status") and hasText("Page updated."))
        await(hasTestTag("chat.page.layout"))
        tapTag("chat.page.ask")
        await(hasText("Proof count 27"))
        Espresso.pressBack()
    }
    await(hasTestTag("chat.page.layout"))
    wire.live.attachment(false)
    Espresso.pressBack()
    chat()
    ui.runOnIdle {
        val m = model()
        assertTrue(m.unconfirmed.isEmpty())
        assertEquals(history + listOfNotNull(wire.expectedChat), m.chat!!.rows.filter { it.role == "user" }.map { it.text })
        assertEquals(expectedDraft, m.draft().text)
    }
}
