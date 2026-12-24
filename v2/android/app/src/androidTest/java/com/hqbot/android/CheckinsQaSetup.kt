package com.hqbot.android

import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import com.hqbot.android.CheckinsQaRequest as Call
import org.json.JSONObject
import org.junit.Assert.*

private fun CheckinsQaUi.acceptChange(
    label: String, action: String, body: JSONObject, profile: String = "default", readback: Int = 200,
) {
    wire.expect(profile, Call("GET overview"), Call(action, body), Call("GET overview", code = readback))
    confirm(label)
    await(panel and hasText("Refresh") and isEnabled())
}

private fun CheckinsQaUi.stage(bot: String, vararg changes: String) {
    tap(panel and hasText("Review changes"))
    review("Save changes for $bot?", *changes)
}

private fun CheckinsQaUi.save(patch: JSONObject, profile: String = "default") {
    acceptChange("Save", "PATCH settings", patch, profile)
    gone(panel and hasText("Review changes"))
    ui.onNode(panel and hasText("Check the result")).assertDoesNotExist()
}

private fun CheckinsQaUi.runReview() {
    row("Check now")
    review("Check now?", "Ask Maple to check now using the current settings.", "model allowance")
}

private fun CheckinsQaUi.history() {
    section("History")
    await(panel and hasText("Manual"))
    await(panel and hasText("09:20 UTC · One set of labels", substring = true) and
        hasText("1 suggestion", substring = true))
    ui.onAllNodes(panel and hasText("Manual")).assertCountEquals(1)
}

private fun CheckinsQaUi.runAndFindResult() {
    runReview()
    acceptChange("Check now", "POST checkin", obj("slot" to "manual"))
    await(panel and hasText("The frame labels need review."))
    await(panel and hasText(CheckinsQaTask.LABELS.title))
    history()
}

/** Called inside the same offline publisher-cache scope as the existing Marketplace tests.
 * The repository label is inert. Inspect and Install go only to the fictional Bot socket. */
internal fun CheckinsQaUi.install() {
    wire.missingPlugin()
    wire.expect("default", Call("GET overview"), Call("GET status"))
    settings()
    await(hasText("Couldn’t load this view"))
    await(hasText("This gateway doesn’t offer that feature."))
    wire.verify()

    more()
    chooseFrom(hasTestTag("more.directory"), hasText("Skills & Plugins"))
    val page = hasAnyAncestor(hasTestTag("service-marketplace"))
    val list = page and hasScrollToIndexAction()
    await(page and hasContentDescription("Choose Bot") and hasText("@default"))
    chooseFrom(list, hasText("Install from GitHub"))
    val source = "studio-fixture/hermes-hq-proactive"
    listItem(list, hasText("Owner/repository") and hasSetTextAction()).performTextReplacement(source)
    Espresso.closeSoftKeyboard()
    val inspect = Call("plugins.manage inspect",
        obj("action" to "inspect", "profile" to "default", "identifier" to source))
    wire.expect("default", inspect)
    chooseFrom(list, hasText("Inspect plugin"))
    val sha = "a".repeat(40)
    listItem(list, hasText("Reviewed commit") and hasText(sha))
    listItem(list, hasText("Requested permissions") and hasText("Read sample notes", substring = true))
    chooseFrom(list, hasText("Install and enable"))
    review("Install this plugin?", "Run code from $source for @default.", "Commit $sha", "Read sample notes")
    confirm("Cancel")
    assertFalse(wire.read { installed })
    chooseFrom(list, hasText("Install and enable"))
    review("Install this plugin?", "Commit $sha", "read_notes")
    wire.expect("default", inspect, Call("plugins.manage install", obj("action" to "install",
        "identifier" to source, "profile" to "default", "enable" to true, "inspected_sha" to sha,
        "capability_consent" to obj("sha" to sha, "hash" to "scope-one"))))
    confirm("Install and enable")
    await(page and hasText("Hermes confirmed the change."))
    tap(page and hasText("Installed"))
    listItem(list, hasText("hermes-hq-proactive") and hasText("Enabled", substring = true))
    wire.verify()
    tab("bots")
    chat()
    search()
    await(panel and hasText("Automatic check-ins · Off"))
    ui.onNode(panel and hasText("Check now")).assertDoesNotExist()
    section("Schedule")
    row("Enable check-ins")
    stage("Maple", "Enable check-ins · On")
    confirm("Cancel")
    assertFalse(wire.read { settings.getBoolean("enabled") })
    stage("Maple", "Enable check-ins · On")
    save(obj("enabled" to true))
    section("Check-ins")
    await(panel and hasText("Automatic check-ins · On"))
    assertFalse(wire.read { manual })
    runAndFindResult()
    tab("bots")
}

internal fun CheckinsQaUi.manualPauseResume() {
    settings()
    await(panel and hasText("Automatic check-ins · On"))
    runReview()
    confirm("Cancel")
    assertFalse(wire.read { manual })
    runAndFindResult()

    section("Schedule")
    row("Pause until tomorrow")
    stage("Maple", "Pause · Pause until tomorrow")
    save(obj("paused_until" to "tomorrow"))
    section("Check-ins")
    await(panel and hasText("Automatic check-ins · Paused"))
    reopen()
    ready()
    search()
    await(panel and hasText("Automatic check-ins · Paused"))
    history()
    section("Schedule")
    await(panel and hasText("Currently paused until ", substring = true))
    row("Pause until tomorrow")
    stage("Maple", "Pause · Resume")
    save(obj("paused_until" to ""))
    section("Check-ins")
    await(panel and hasText("Automatic check-ins · On"))
    row("Review in chat")
    chat()
    selectedCard(CheckinsQaTask.LABELS)
}

internal fun CheckinsQaUi.sourcesAndTeammates() {
    settings()
    await(panel and hasText("Automatic check-ins · On"))
    section("Schedule")
    fun enter(key: String, text: String) {
        val target = panel and hasTestTag("check-$key")
        await(target).performScrollTo().performTextReplacement(text)
        Espresso.closeSoftKeyboard()
        await(target and hasText(text))
    }
    enter("quiet_start", "21:15")
    enter("quiet_end", "08:45")
    row("Read connected apps")
    await(panel and hasText("No teammates selected. All other Bots are included."))
    row("Ivy")
    await(panel and hasText("Check-ins include only @ivy."))
    enter("skip_note", "Leave the party plans alone")
    stage("Maple", "Quiet hours start · 21:15", "Quiet hours end · 08:45",
        "Read connected apps · Off", "Teammate Bots · ivy", "Check-ins include only @ivy.",
        "Leave alone · Leave the party plans alone")
    confirm("Cancel")
    assertFalse(wire.read { settings.has("watch_bots") })
    stage("Maple", "Check-ins include only @ivy.")
    save(obj("quiet_start" to "21:15", "quiet_end" to "08:45", "scout_tools_enabled" to false,
        "watch_bots" to org.json.JSONArray(listOf("ivy")), "skip_note" to "Leave the party plans alone"))
    assertFalse(wire.read("ivy") { settings.has("skip_note") })
    reopen()
    search()
    section("Schedule")
    await(panel and hasTestTag("check-quiet_start") and hasText("21:15"))
    await(panel and hasTestTag("check-quiet_end") and hasText("08:45"))
    await(panel and hasTestTag("check-skip_note") and hasText("Leave the party plans alone"))
    await(panel and hasText("Check-ins include only @ivy."))
    row("Read connected apps")
    stage("Maple", "Read connected apps · On")
    confirm("Cancel")
    tap(panel and hasText("Discard"))
    row("Ivy")
    stage("Maple", "No teammates selected. All other Bots are included.")
    confirm("Cancel")
    row("Read other Bots’ reports")
    stage("Maple", "Only this Bot’s own activity is included.")
    save(obj("watch_bots" to org.json.JSONArray(), "watch_all_bots" to false))
    await(panel and hasText("No teammates selected. Only this Bot’s own activity is included."))
    section("Check-ins")
    runAndFindResult()
    tab("bots")
}

internal fun CheckinsQaUi.scheduleConflict() {
    settings("config")
    val service = hasAnyAncestor(hasTestTag("service-config"))
    tap(service and hasContentDescription("Choose Bot"))
    tap(hasAnyAncestor(isPopup()) and hasText("@ivy"))
    await(service and hasContentDescription("Choose Bot") and hasText("@ivy"))
    wire.change("ivy") { scheduleIssue = true }
    wire.expect("ivy", Call("GET overview"))
    chooseFrom(service and hasScrollToIndexAction(), hasText("Check-ins"))
    await(panel and hasText("Ivy"))
    wire.verify()
    assertEquals("default", current { selected?.profile })
    section("Schedule")
    ui.onNode(panel and hasText("Read other Bots’ reports")).assertDoesNotExist()
    val time = hasTestTag("check-checkin_time")
    fun enter(value: String) {
        await(time).performScrollTo().performTextReplacement(value)
        Espresso.closeSoftKeyboard()
        await(time and hasText(value))
    }
    enter("25:61")
    await(panel and hasText("Use a time such as 08:30."))
    await(panel and hasText("Review changes")).assertIsNotEnabled()
    enter("09:25")
    row("Send suggestions to")
    tap(hasAnyAncestor(isPopup()) and hasText("Check-ins only"))
    section("Check-ins")
    await(panel and hasText("Check now")).assertIsNotEnabled()
    await(panel and hasText("Retry schedule")).assertIsNotEnabled()
    section("Schedule")
    await(time and hasText("09:25"))
    stage("Ivy", "Morning time · 09:25", "Send suggestions to · Check-ins only")
    wire.change("ivy") { settings.put("checkin_time", "10:45") }
    wire.expect("ivy", Call("GET overview"))
    confirm("Save")
    await(panel and hasText("This item changed. Refresh and review before saving."))
    await(time and hasText("09:25"))
    tap(panel and hasText("Refresh"))
    review("Discard these changes?", "Reload the current settings for Ivy.")
    confirm("Cancel")
    await(time and hasText("09:25"))
    tap(panel and hasText("Refresh"))
    review("Discard these changes?", "Ivy")
    wire.expect("ivy", Call("GET overview"))
    confirm("Discard")
    await(panel and hasText("Automatic check-ins · On"))
    section("Schedule")
    await(time and hasText("10:45"))
    await(panel and hasText("Send suggestions to") and hasText("Bot chat"))
    enter("11:15")
    stage("Ivy", "Morning time · 11:15")
    // A different field changed after review. A minimal patch must preserve it.
    wire.change("ivy") { settings.put("finds_go_to", "ideas") }
    save(obj("checkin_time" to "11:15"), profile = "ivy")
    await(panel and hasText("Send suggestions to") and hasText("Tasks · Ideas"))
    wire.expect("ivy", Call("GET overview"))
    tap(panel and hasText("Refresh"))
    await(panel and hasText("Automatic check-ins · On"))
    section("Schedule")
    await(time and hasText("11:15"))
    await(panel and hasText("Send suggestions to") and hasText("Tasks · Ideas"))
    wire.verify()
    assertEquals("08:10", wire.read { settings.getString("checkin_time") })
    tab("bots")
}

internal fun CheckinsQaUi.lostReadback() {
    search()
    runReview()
    acceptChange("Check now", "POST checkin", obj("slot" to "manual"), readback = 503)
    await(panel and hasText("The request was accepted. Refresh to check the result before trying again."))
    ui.onNode(panel and hasText(CheckinsQaTask.LABELS.title)).assertDoesNotExist()
    wire.expect("default", Call("GET overview"))
    tap(panel and hasText("Refresh"))
    await(panel and hasText(CheckinsQaTask.LABELS.title))
    history()
    wire.verify()
    tab("bots")
    reopen()
    ready()
    selectedCard(CheckinsQaTask.LABELS)
    search()
    history()
    tab("bots")
}

internal fun CheckinsQaUi.changedOffer() {
    wire.change { offer = "Use a narrow mat."; loop = true }
    settings()
    row("Accept")
    review("Accept?", "Review the mount", "Use a narrow mat.")
    wire.change { offer = "Use a wide mat." }
    wire.expect("default", Call("GET overview"))
    confirm("Accept")
    await(panel and hasText("This item changed. Refresh and review before saving."))
    tap(panel and hasText("Refresh"))
    await(panel and hasText("Use a wide mat."))
    row("Accept")
    review("Accept?", "Review the mount", "Use a wide mat.")
    acceptChange("Accept", "POST offers/mount/respond", obj("action" to "accept"))
    gone(panel and hasText("Review the mount"))
    await(panel and hasText("Choose the paper"))
    row("Dismiss")
    review("Dismiss suggestion?", "Choose the paper")
    confirm("Cancel")
    row("Mark resolved")
    review("Mark resolved?", "Choose the paper", "Two weights are available.")
    acceptChange("Mark resolved", "PATCH loops/paper", obj("status" to "resolved"))
    await(panel and hasText("No open check-ins for Maple."))
    tab("bots")
}

/** The optional dashboard is a read-only, pinnable destination distinct from Proactivity settings. */
internal fun CheckinsQaUi.dashboard() {
    wire.change { dashboard = true; offer = "Maple has two prints." }
    wire.change("ivy") { dashboard = true; offer = "Ivy has three seeds." }
    more()
    until("Discover both Check-ins dashboards") { current { pluginIndex?.pages?.size == 2 } }
    val pages = current { checkNotNull(pluginIndex).pages }
    val maple = pages.single { it.profile == "default" }.destination
    val ivy = pages.single { it.profile == "ivy" }.destination
    fun checkPage(owner: String, route: String, detail: String) {
        await(hasContentDescription("Reload Proactivity for @$owner"))
        listItem(hasScrollToIndexAction(), hasText(detail))
        assertEquals(route, current { nav.page })
        assertEquals("default", current { selected?.profile })
        ui.onNode(hasTestTag("checkins")).assertDoesNotExist()
    }
    chooseFrom(hasTestTag("more.directory"), hasText("Check-ins"))
    checkPage("default", maple, "Maple has two prints.")
    tap(hasContentDescription("Choose Bot"))
    tap(hasAnyAncestor(isPopup()) and hasText("@ivy"))
    checkPage("ivy", ivy, "Ivy has three seeds.")
    ui.onNodeWithText("Maple has two prints.").assertDoesNotExist()
    val reads = wire.read("ivy") { overviews }
    wire.change("ivy") { offer = "Ivy has four seeds." }
    tap(hasContentDescription("Reload Proactivity for @ivy"))
    checkPage("ivy", ivy, "Ivy has four seeds.")
    assertTrue(wire.read("ivy") { overviews > reads })
    ui.onNodeWithText("Ivy has three seeds.").assertDoesNotExist()
    tap(hasContentDescription("Pin Check-ins"))
    recordPin(ivy)
    tap(hasContentDescription("Back"))
    val query = hasTestTag("search-Search pages and settings")
    if (!present(query)) tap(hasContentDescription("Search pages and settings"))
    await(query).performTextReplacement("check-ins")
    Espresso.closeSoftKeyboard()
    await(hasText("Check-ins") and hasText("Ivy") and hasClickAction())
    tap(hasText("Check-ins") and hasText("Maple"))
    checkPage("default", maple, "Maple has two prints.")
    tab("bots")
    chat()
    wire.change("ivy") { offer = "Ivy has five seeds." }
    reopen()
    tab(ivy)
    checkPage("ivy", ivy, "Ivy has five seeds.")
    assertFalse(current { maple in savedPins })
    tab("bots")
}
