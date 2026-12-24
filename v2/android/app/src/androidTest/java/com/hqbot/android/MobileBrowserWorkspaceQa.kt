package com.hqbot.android

import androidx.compose.ui.test.*
import org.junit.Assert.*

private const val GALLERY = "https://studio.example.test/gallery"
private const val MATERIALS = "https://studio.example.test/materials"
private const val FINISHES = "https://studio.example.test/finishes"

private fun MobileBrowserQa.reviewLink(title: String, url: String) {
    tap(hasTestTag("browser.ask"), scroll = true)
    await(hasText("Add this page to your draft?")).assertIsDisplayed()
    await(hasAnyAncestor(isDialog()) and hasText("What should I know about “$title”?\n\n$url")).assertExists()
}

internal fun MobileBrowserQa.switchedTabAsk() {
    val otto = sample()
    chatBrowser()
    visit("Gallery guide", GALLERY)
    newTab(1)
    visit("Material library", MATERIALS)
    reviewLink("Material library", MATERIALS)
    answer("Cancel")
    checkChat(otto)

    selectTab(2, "Gallery guide", GALLERY)
    reviewLink("Gallery guide", GALLERY)
    checkChat(otto)
    answer("Add to draft")
    await(hasTestTag("draft-link-0")).assertExists()
    atComposer(otto, otto.draft.copy(
        text = otto.draft.text + "\n\nWhat should I know about “Gallery guide”?",
        links = listOf(GALLERY),
    ))
    assertEquals(listOf(GALLERY, MATERIALS), tabs(otto).tabs.map { it.address })
}

internal fun MobileBrowserQa.pinFollowsChat() {
    val original = sample()
    search("Browser", "web links")
    val otto = pinBrowser(original)
    visit("Gallery guide", GALLERY)
    pinPage()
    val originalTabs = tabs(otto)

    dock("bots")
    atComposer(otto)
    dock("bots")
    val ivy = compose("Ivy", "ivy", "Set aside the glaze samples.")
    dock("browser")
    await(hasText("Studio notes")).assertExists()
    val blank = tabs(ivy)
    assertTrue(blank.active.address.isEmpty() && blank.pins.isEmpty())
    typeAddress("$FINISHES?palette=blue#glaze")
    reviewLink("studio.example.test", FINISHES)
    answer("Add to draft")
    val reviewed = ivy.draft.copy(
        text = ivy.draft.text + "\n\nWhat should I know about “studio.example.test”?",
        links = listOf(FINISHES),
    )
    atComposer(ivy, reviewed)
    tap(hasContentDescription("Back"))
    loaded("$FINISHES?palette=blue#glaze")
    dock("bots")
    atComposer(ivy, reviewed)
    dock("bots")
    tap(hasText("Otto"))
    atComposer(otto)
    dock("browser")
    loaded(GALLERY)
    assertEquals(originalTabs, tabs(otto))
    checkChat(otto)
    ui.runOnIdle { assertEquals(reviewed, model().drafts[ivy.owner]) }
}

internal fun MobileBrowserQa.restartSelectedTab() {
    val original = sample()
    moreBrowser()
    val otto = pinBrowser(original)
    visit("Gallery guide", GALLERY)
    pinPage()
    newTab(1, enableRemember = true)
    newTab(2) // Leave a blank slot before the selected page.
    visit("Material library", MATERIALS)
    newTab(3)
    typeAddress("$FINISHES?palette=blue#glaze")
    selectTab(4, "Material library", MATERIALS)
    assertEquals(2, tabs(otto).index)

    reopenAtPin(otto)
    await(hasText("Reopen page")).assertIsDisplayed()
    val record = savedWorkspace(otto)
    assertEquals(1, record.getInt("index"))
    assertEquals(listOf(GALLERY, MATERIALS, FINISHES), record.rows("tabs").map { it.getString("url") })
    assertEquals("studio.example.test", record.rows("tabs").last().getString("name"))
    val restored = tabs(otto)
    assertTrue(restored.rememberTabs && restored.tabs.all { it.resume })
    assertEquals(MATERIALS, restored.active.address)
    assertEquals(listOf(GALLERY), restored.pins.map { it.address })
    await(hasTestTag("browser.url") and hasText(MATERIALS)).assertIsDisplayed()
    await(hasTestTag("browser.tools")).assertIsNotEnabled()
    await(hasTestTag("browser.ask")).assertIsNotEnabled()
    tap(hasText("Reopen page"))
    loaded(MATERIALS)
    assertEquals(listOf(true, false, true), tabs(otto).tabs.map { it.resume })
    showTabs(3)
    await(hasAnyAncestor(isDialog()) and hasText("Material library") and hasText("Current tab")).assertExists()
    answer("Done")
    dock("bots")
    atComposer(otto)
    val cold = restoreAfterRestart(otto)
    assertEquals(listOf(GALLERY, MATERIALS, FINISHES), cold.tabs.map { it.address })
    assertEquals(MATERIALS, cold.active.address)
    assertTrue(cold.rememberTabs && cold.tabs.all { it.resume })
    assertEquals(listOf(GALLERY), cold.pins.map { it.address })
}

internal fun MobileBrowserQa.restartPinsOnly() {
    val original = sample()
    moreBrowser()
    val otto = pinBrowser(original)
    visit("Gallery guide", GALLERY)
    pinPage()
    newTab(1, enableRemember = true)
    visit("Material library", MATERIALS)
    pinPage()
    visit("Finishes", FINISHES)
    showTabs(2)
    changeRemember(false)
    answer("Done")
    loaded(FINISHES)

    reopenAtPin(otto)
    val record = savedWorkspace(otto)
    assertFalse(record.getBoolean("remember"))
    assertEquals(0, record.getJSONArray("tabs").length())
    assertEquals(listOf(MATERIALS, GALLERY), record.rows("pins").map { it.getString("url") })
    assertTrue(tabs(otto).tabs.single().address.isEmpty())
    showTabs(1)
    await(hasTestTag("browser.remember")).assertIsOff()
    tap(hasContentDescription("Unpin Material library"), scroll = true)
    answer("Done")
    reopenAtPin(otto)
    assertEquals(listOf(GALLERY), tabs(otto).pins.map { it.address })
    showTabs(1)
    tap(hasAnyAncestor(isDialog()) and hasText("Gallery guide") and hasText(GALLERY), scroll = true)
    loaded(GALLERY)
    assertTrue(tabs(otto).pinned)
    checkChat(otto)
    val cold = restoreAfterRestart(otto)
    assertTrue(!cold.rememberTabs && cold.tabs.single().address.isEmpty())
    assertEquals(listOf(GALLERY), cold.pins.map { it.address })
}

private fun MobileBrowserQa.requestReading() {
    tap(hasTestTag("browser.tools"), scroll = true)
    await(hasText("Read this page?")).assertIsDisplayed()
}

private fun MobileBrowserQa.readPage(url: String, passage: String) {
    requestReading()
    answer("Review page")
    await(hasText(url) and !hasSetTextAction()).assertExists()
    await(hasTestTag("browser.excerpt") and hasText(passage, substring = true)).assertExists()
}

internal fun MobileBrowserQa.freshTabReading() {
    val otto = sample()
    dock("bots")
    val ivy = compose("Ivy", "ivy", "Hold the fabric samples.")
    chatBrowser()
    visit("Material library", MATERIALS)
    val ivyTabs = tabs(ivy)
    tap(hasContentDescription("Back"))
    atComposer(ivy)
    dock("bots")
    tap(hasText("Otto"))
    atComposer(otto)
    chatBrowser()
    visit("Gallery guide", GALLERY)
    requestReading()
    answer("Cancel")
    checkChat(otto)
    readPage(GALLERY, "Start by the tall windows.")
    tap(hasTestTag("browser.mark.0") and hasText("Material library"), scroll = true)
    await(hasText("Highlighted") and hasText("Material library")).assertExists()
    assertEquals(GALLERY, tabs(otto).active.address)

    newTab(1)
    visit("Finishes", FINISHES)
    readPage(FINISHES, "a satin finish on the shelves")
    tap(hasTestTag("browser.mark.0") and hasText("Gallery guide"), scroll = true)
    await(hasText("Highlighted") and hasText("Gallery guide")).assertExists()
    assertEquals(FINISHES, tabs(otto).active.address)
    selectTab(2, "Gallery guide", GALLERY)
    readPage(GALLERY, "Start by the tall windows.")
    val ottoTabs = tabs(otto)
    tap(hasTestTag("browser.excerpt.review"), scroll = true)
    await(hasText("Add this excerpt to your draft?")).assertIsDisplayed()
    // Simulate a new chat route arriving while the review owns the screen.
    ui.runOnIdle {
        val m = model()
        m.openBot(m.bots.single { it.key == ivy.profile })
    }
    atComposer(ivy)
    assertEquals(ivyTabs, tabs(ivy))
    tap(hasContentDescription("Back"))
    loaded(GALLERY)
    assertEquals(ottoTabs, tabs(otto))
    requestReading()
    answer("Cancel")
    checkChat(otto)
}

internal fun MobileBrowserQa.backgroundEndsReview() {
    val otto = sample()
    moreBrowser()
    visit("Material library", MATERIALS)
    val text = "Find timber, fabric and glaze samples on the ground floor. Borrow up to three samples at a time."
    readPage(MATERIALS, text)
    tap(hasTestTag("browser.excerpt.review"), scroll = true)
    await(hasText("Add this excerpt to your draft?")).assertIsDisplayed()
    ui.runOnIdle { model().foreground(false) }
    try {
        await(hasTestTag("browser.tools") and !isEnabled()).assertIsNotEnabled()
        checkChat(otto)
    } finally {
        ui.runOnIdle { model().foreground(true) }
    }

    readPage(MATERIALS, text)
    tap(hasTestTag("browser.excerpt.review"), scroll = true)
    await(hasAnyAncestor(isDialog()) and hasText("$MATERIALS\n\n$text")).assertExists()
    answer("Cancel")
    checkChat(otto)
    tap(hasTestTag("browser.excerpt.review"), scroll = true)
    answer("Add to draft")
    atComposer(otto, otto.draft.copy(text = otto.draft.text + "\n\n$MATERIALS\n\n$text"))
}
