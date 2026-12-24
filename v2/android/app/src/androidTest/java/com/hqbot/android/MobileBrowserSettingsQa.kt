package com.hqbot.android

import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import org.junit.Assert.*

private fun MobileBrowserQa.row(label: String, value: String? = null): SemanticsNodeInteraction {
    val text = hasText(label)
    return await(if (value == null) text else text and hasText(value)).performScrollTo().assertIsDisplayed()
}

private fun MobileBrowserQa.chooseBot(name: String) {
    // A narrow page puts the roster in a picker. A wide page keeps it beside the report.
    val picker = hasText("Browser settings") and hasClickAction()
    if (ui.onAllNodes(picker).fetchSemanticsNodes().isNotEmpty()) tap(picker)
    val option = hasText(name) and hasClickAction()
    await(hasScrollToIndexAction()).performScrollToNode(option)
    tap(option)
    await(hasText("Demo · $name")).assertIsDisplayed()
    await(hasTestTag("browser.PROFILE")).assertExists()
}

private fun MobileBrowserQa.leaveBrowserSettings(chat: MobileBrowserQa.Chat) {
    tap(hasContentDescription("Back"))
    await(hasTestTag("settings.directory")).assertIsDisplayed()
    dock("bots")
    atComposer(chat)
}

internal fun MobileBrowserQa.profileShortcut() {
    val original = sample()
    tap(hasContentDescription("Bot Info"))
    tap(hasText("Profile and Window"), scroll = true)
    await(hasText("Demo · Otto"))
    await(hasTestTag("browser.PROFILE")).assertIsDisplayed()
    row("Its own profile")
    tap(hasText("Show as normal Chrome"), scroll = true)
    answer("Cancel")
    tap(hasContentDescription("Back"))
    await(hasTestTag("bot.tab.ABOUT")).assertIsDisplayed()
    tap(hasContentDescription("Back"))
    atComposer(original)
    search("Browser profile", "profile and window")
    Espresso.closeSoftKeyboard()
    await(hasTestTag("browser.PROFILE")).assertIsDisplayed()
    dock("bots")
    atComposer(original)
}

internal fun MobileBrowserQa.resolveManagedProfile() {
    val original = sample()
    chatBrowser()
    val otto = pinBrowser(original)
    val gallery = STUDIO + "gallery"
    visit("Gallery guide", gallery)
    pinPage()
    val local = tabs(otto)
    tap(hasContentDescription("Back"))
    atComposer(otto)

    dock("more")
    tap(hasContentDescription("Settings"))
    val browser = hasTestTag("settings.row.browser-settings")
    await(hasTestTag("settings.directory")).performScrollToNode(browser)
    tap(browser)
    await(hasText("Demo · Otto")).assertIsDisplayed()
    row("Its own profile")
    row("HQ’s managed browser takes priority")
    row("Use my real browser profile", "On")

    tap(hasText("Preview using the default browser"), scroll = true)
    await(hasText("Use the default browser?")).assertIsDisplayed()
    answer("Cancel")
    row("HQ’s managed browser takes priority")
    tap(hasText("Preview using the default browser"), scroll = true)
    answer("Preview resolution")
    row("Real browser profile")
    row("Use my real browser profile", "On")

    tap(hasContentDescription("Search browser settings"))
    await(hasSetTextAction() and isFocused()).performTextReplacement("profile snapshot")
    Espresso.closeSoftKeyboard()
    await(hasText("Demo · Otto · 1 result")).assertIsDisplayed()
    tap(hasText("Use my real browser profile") and hasText("On"), scroll = true)
    await(hasText("Stop using the real profile?")).assertIsDisplayed()
    await(hasText("for Otto.", substring = true) and hasAnyAncestor(isDialog())).assertExists()
    answer("Turn off")
    row("Use my real browser profile", "Off")
    tap(hasContentDescription("Clear search"))
    tap(hasContentDescription("Close search"))
    row("Management released")
    row("Browser opens private addresses", "On")
    row("Use the local browser for private addresses", "On")
    leaveBrowserSettings(otto)

    // Changing the Bot's profile must leave this chat's embedded browser alone.
    dock("browser")
    loaded(gallery)
    assertEquals(local, tabs(otto))
    dock("bots")
    atComposer(otto)
}

internal fun MobileBrowserQa.cloudExceptions() {
    val otto = sample()
    search("Browser Use Cloud", "hosted exceptions")
    Espresso.closeSoftKeyboard()
    await(hasText("Demo · Otto")).assertIsDisplayed()
    ui.waitUntil(15_000) { ui.runOnIdle { model().nav.page == "browser-settings" && model().settingTarget == null } }
    // Check the actual arrival before scrolling to any row.
    await(hasTestTag("browser.CLOUD")).assertIsDisplayed()
    row("For this Bot", "Not selected")
    tap(hasText("Use for all Bots") and hasText("Off"), scroll = true)
    await(hasText("Use cloud for all Bots?")).assertIsDisplayed()
    answer("Preview for all")
    row("Use for all Bots", "On")
    row("Skipped Bots", "Herald, Juno")
    row("For this Bot", "Selected")

    chooseBot("Ivy")
    row("For this Bot", "Selected")
    tap(hasText("Use its own profile"), scroll = true)
    await(hasAnyAncestor(isDialog()) and hasText("Ivy will return", substring = true)).assertExists()
    answer("Use own profile")
    row("For this Bot", "Separate choice")
    row("Use for all Bots", "On")
    chooseBot("Herald")
    row("Browser tools off")
    row("For this Bot", "Unavailable")
    chooseBot("Otto")
    row("For this Bot", "Selected")
    tap(hasText("Use for all Bots") and hasText("On"), scroll = true)
    await(hasText("Return cloud Bots to their own browsers?")).assertIsDisplayed()
    answer("Return Bots")
    row("Use for all Bots", "Off")
    row("Its own profile")
    chooseBot("Ivy")
    row("Its own profile")
    row("For this Bot", "Not selected")
    checkChat(otto)
    leaveBrowserSettings(otto)
}
