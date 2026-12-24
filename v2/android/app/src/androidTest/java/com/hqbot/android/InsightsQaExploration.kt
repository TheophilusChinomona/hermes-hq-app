package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import org.junit.Assert.*

// Android reads recorded runs on the current Bot's socket. A run path is opaque.
// Separate cases exercise the same handle on two Bots without faking a live tree.
internal fun InsightsQaFlows.spawnTree() {
    val retry = wire.scenario == InsightsQaCase.RUN_RETRY
    val page = InsightsQaPage.RUNS
    val label = if (retry) "Fold leaflets" else "Fold covers"
    val task = if (retry) "Count the leaflet panels." else "Measure the linen covers."
    val receipt = if (retry) "Six panels fit." else "The covers fit."
    val path = "run/booklet 4"
    var complete = false
    fun directory() = wire.call("spawn_tree.list", "cross_session" to true, "limit" to 100) {
        obj("entries" to JSONArray()
            .put(obj("path" to "run/shelves", "session_id" to "shelves", "label" to "Arrange shelves", "count" to 3))
            .put(obj("path" to path, "session_id" to wire.home, "label" to label, "count" to 2))
            .put(obj("label" to "Run without a handle")))
    }
    fun details(unavailable: Boolean = false) = wire.call("spawn_tree.load", "path" to path) {
        if (unavailable) null else obj("subagents" to JSONArray()
            .put(obj("name" to "Printer", "task" to "Prepare the labels.", "status" to "queued"))
            .put(obj("name" to "Bookbinder", "task" to task, "status" to if (complete) "completed" else "running",
                "result" to receipt.takeIf { complete })))
    }
    directory()
    if (retry) search(page) else more(page)
    tap("Saved runs")
    shown("Runs · " + wire.owner)
    item(action("Arrange shelves") and hasText("3 helpers"))
    item(action(label) and hasText("2 helpers"))
    absent(hasText("Run without a handle"))
    if (!retry) {
        pin(page)
        directory()
        openPin()
        if (ui.onAllNodes(hasText("Saved runs") and isSelected()).fetchSemanticsNodes().isEmpty())
            tap("Saved runs")
        shown("Runs · default")
    }
    enter("Missing run")
    shown("No runs")
    enter("fOLD")
    item(action(label))
    absent(hasText("Arrange shelves"))
    details(unavailable = retry)
    choose(label)
    if (retry) {
        shown("Couldn’t load this view")
        absent(hasText("Bookbinder"))
        details()
        tap("Retry")
    }
    item(action("Printer") and hasText("queued"))
    item(action("Bookbinder") and hasText("running"))
    choose("Bookbinder")
    row(task)
    absent(hasText("Prepare the labels."))
    absent(hasText(receipt, substring = true))
    choose("Bookbinder")
    wire.settled()
    complete = true
    details()
    item(hasContentDescription("Refresh run"))
    icon("Refresh run")
    await(action("Bookbinder") and hasText("completed"))
    choose("Bookbinder")
    item(hasText(task, substring = true) and hasText(receipt, substring = true))
    directory()
    choose("All runs")
    shown("Runs · " + wire.owner)
    await(hasSetTextAction() and hasText("fOLD")).assertIsDisplayed()
    details()
    choose(label)
    item(action("Bookbinder") and hasText("completed"))
    choose("Bookbinder")
    item(hasText(task, substring = true) and hasText(receipt, substring = true))
    inWorkspace()
}

internal fun InsightsQaFlows.liveHelpers() {
    more(InsightsQaPage.RUNS)
    shown("3 helpers · 3 active")
    val live = hasTestTag("spawn.live")
    for (label in listOf("Select the paper", "Review the booklet", "Print the covers"))
        item(hasText(label), live)
    val first = wire.reads()
    check(first.keys == setOf("default", "ivy"))
    wire.complete = true
    // Wait for a genuine automatic refresh after both initial reads.
    eventually { first.all { (owner, count) -> wire.reads().getOrDefault(owner, 0) > count } }
    shown("3 helpers · 0 active")
    enter("covers")
    item(hasText("Print the covers"), live)
    absent(hasText("Select the paper"))
    item(action("Paper models"), live)
    tap("Paper models")
    await(hasText("Saved folding instructions") and hasAnyAncestor(hasTestTag("transcript")))
    ui.runOnIdle {
        check(model().selected?.key == threadKey("ivy", "ivy-room"))
        check(model().draft().text.isEmpty())
    }
    androidx.test.espresso.Espresso.pressBack()
    shown("3 helpers · 0 active")
    await(hasSetTextAction() and hasText("covers"))
    inWorkspace()
}

private const val SKILL_ID = "skill:paper/press"
private const val MEMORY_ID = "memory:binding 3"
private const val SKILL = "Press a booklet"
private const val MEMORY = "Linen sample"
private const val CARD = "Binding notes"
private const val CARD_WORDS = "Choose linen.\nCrease the cover.\nFold the leaves.\nCheck the spine.\nTrim the edge.\nFit the sleeve."

private fun InsightsQaGateway.graph(uses: Int, malformed: Boolean = false) = get("/api/learning/graph") {
    if (malformed) obj("nodes" to "unavailable") else obj("profile" to owner,
        "nodes" to JSONArray()
            .put(obj("id" to SKILL_ID, "kind" to "skill", "label" to SKILL, "category" to "Binding",
                "createdBy" to "agent", "pinned" to true, "useCount" to uses))
            .put(obj("id" to MEMORY_ID, "kind" to "memory", "label" to MEMORY, "memorySource" to "profile"))
            .put(obj("id" to "skill:unrelated", "kind" to "skill", "label" to "Size a frame", "createdBy" to "user"))
            .put(obj("id" to SKILL_ID, "label" to "Obsolete entry"))
            .put(obj("label" to "No identifier")),
        "edges" to JSONArray()
            .put(obj("source" to MEMORY_ID, "target" to SKILL_ID))
            .put(obj("source" to SKILL_ID, "target" to MEMORY_ID))
            .put(obj("source" to SKILL_ID, "target" to "missing")),
        "memory" to JSONArray().put(obj("source" to "profile", "title" to CARD, "body" to CARD_WORDS)))
}

private fun InsightsQaGateway.detail(id: String, content: String?) = get("/api/learning/node", owner, "id" to id) {
    if (content == null) null else obj("ok" to true, "profile" to owner, "id" to id,
        "label" to if (id == SKILL_ID) SKILL else MEMORY, "kind" to if (id == SKILL_ID) "skill" else "memory",
        "content" to content)
}

internal fun InsightsQaFlows.starMap() {
    val page = InsightsQaPage.LEARNING
    val retry = wire.scenario == InsightsQaCase.STAR_RETRY
    val list = hasTestTag("learning.list")
    val skillBody = if (retry) "Use the small press for this fold." else "Use the tall press for this fold."
    val note = "The linen sleeve belongs on the last page."
    val uses = if (retry) 7 else 13
    val chart = hasContentDescription("Star Map with 3 entries. Choose an entry from the list below.")
    wire.graph(uses, malformed = retry)
    if (retry) {
        search(page)
        shown("This gateway didn’t return a learning graph.")
        wire.graph(uses)
        tap("Retry")
    } else more(page)
    item(chart, list)
    item(hasContentDescription("Show list"), list)
    icon("Show list")
    await(hasContentDescription("Show map"))
    absent(chart)
    if (!retry) {
        pin(page)
        wire.graph(uses)
        openPin()
        await(hasContentDescription("Show map"))
        absent(chart)
    }
    shown("Skills & memory · @" + wire.owner)
    tap("Learned")
    enter("bOOKlet")
    item(action(SKILL) and hasText("Pinned · Used " + uses + " times · Learned"), list)
    absent(hasText("Size a frame"))
    absent(hasText(MEMORY))
    wire.detail(SKILL_ID, skillBody.takeUnless { retry })
    choose(SKILL)
    if (retry) {
        shown("Couldn’t load this view")
        absent(hasText(skillBody))
        wire.detail(SKILL_ID, skillBody)
        tap("Retry")
    }
    val metadata = "@" + wire.owner + " · Skill · Binding · Learned by Hermes · Used " + uses + " times · Pinned"
    shown(metadata)
    shown(skillBody)
    await(action(MEMORY) and hasText("Profile memory")).performScrollTo().assertIsDisplayed()
    wire.detail(MEMORY_ID, note)
    tap(MEMORY)
    shown(note)
    shown("@" + wire.owner + " · Profile memory · Memory")
    absent(hasText("Edit note"))
    absent(hasText("Remove note"))
    wire.detail(SKILL_ID, skillBody)
    icon("Back to list")
    shown(metadata)
    shown(skillBody)
    icon("Back to list")
    await(hasSetTextAction() and hasText("bOOKlet"))
    enter("")
    item(action("Memories"), list).performClick()
    item(hasText(CARD), list)
    choose("Show more")
    item(action("Show less"), list)
    row(CARD_WORDS)
    choose("Show less")
    item(action("Show more"), list)
    ui.onNode(list).performScrollToIndex(0)
    item(action("All"), list).performClick()
    wire.graph(uses + 1)
    item(hasContentDescription("Refresh learning history"), list)
    icon("Refresh learning history")
    item(action(SKILL) and hasText("Pinned · Used " + (uses + 1) + " times · Learned"), list)
    item(hasContentDescription("Show map"), list)
    icon("Show map")
    item(chart, list)
    assertFalse(ui.runOnIdle { model().prefs.optBoolean("starList") })
}
