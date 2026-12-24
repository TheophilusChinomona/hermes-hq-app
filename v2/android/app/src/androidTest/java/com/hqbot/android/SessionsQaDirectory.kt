package com.hqbot.android

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import com.hqbot.android.SessionsQaData.FINISHED
import com.hqbot.android.SessionsQaData.FIRST
import com.hqbot.android.SessionsQaData.HOME_DRAFT
import com.hqbot.android.SessionsQaData.IVY_TITLE
import com.hqbot.android.SessionsQaData.PROOF
import com.hqbot.android.SessionsQaData.RENAMED
import com.hqbot.android.SessionsQaData.SIDE_DRAFT
import com.hqbot.android.SessionsQaData.TITLE
import org.junit.Assert.*

private fun SessionsQaUi.filter(name: String) {
    tap(inDrawer and hasContentDescription("Filter this Bot’s chats"))
    tap(hasAnyAncestor(isPopup()) and hasText(name))
    seen(inDrawer and hasTestTag("sessions.filter-strip") and hasText(name))
}

private fun SessionsQaUi.sessions() {
    tab("sessions")
    seen(hasTestTag("sessions.directory"))
}

internal fun SessionsQaUi.browse(rtl: Boolean) {
    fun drag(distance: Float) {
        seen(hasTestTag("chat-edge")).performTouchInput {
            val direction = if (rtl) 1 else -1
            swipe(center, Offset(center.x + direction * width * distance, center.y), durationMillis = 240)
        }
    }
    drag(.55f)
    ui.onNodeWithTag("chat-drawer").assertDoesNotExist()
    seen(composer and hasText(HOME_DRAFT))
    drag(2f)
    seen(hasTestTag("drawer.scope") and hasText("Maple"))
    tap(hasTestTag("drawer.search"))
    val search = seen(hasTestTag("search-Search this Bot’s chats"))
    search.performTextReplacement(TITLE)
    search.performImeAction()
    drawerItem(hasTestTag("drawer-chat-folio"))
    ui.onAllNodes(inDrawer and hasText(TITLE) and !hasSetTextAction()).assertCountEquals(1)
    pick("folio")
    rows(FIRST)
    type(SIDE_DRAFT)
    saved("default", "folio", SIDE_DRAFT)
    action("This Bot’s chats")
    scope("all")
    // Matching project IDs and chat IDs still belong to different Bots.
    val group = hasText("Green ledger") and hasText("Ivy · 1 chat") and hasClickAction()
    drawerItem(group).performSemanticsAction(SemanticsActions.OnClick)
    pick("folio", "ivy", all = true)
    chat("folio", "ivy", draft = "")
    rows("Ivy keeps the ivory sample.")
    read {
        assertEquals("ledger", selected?.projectId)
        assertEquals("/studio/ivy/ledger", selected?.cwd)
    }
    type("Only for Ivy")
    saved("ivy", "folio", "Only for Ivy")
    home()
    tab("more")
    seen(hasTestTag("more.directory"))
    val field = hasTestTag("search-Search pages and settings")
    if (ui.onAllNodes(field).fetchSemanticsNodes().isEmpty()) tap(hasContentDescription("Search pages and settings"))
    replace(field, TITLE)
    val result = hasText(TITLE) and hasClickAction()
    val maple = result and hasText("Maple · Blue ledger")
    val ivy = result and hasText("Ivy · Green ledger")
    seen(hasTestTag("more.directory")).performScrollToNode(ivy)
    seen(hasTestTag("more.directory")).performScrollToNode(maple)
    tap(maple)
    chat("folio", draft = SIDE_DRAFT)
    rows(FIRST)
    assertEquals("/studio/default/ledger", read { selected?.cwd })
    tab("bots")
    chat("room", draft = HOME_DRAFT)
    relaunch()
    drawer()
    scope("ivy")
    pick("folio", "ivy")
    chat("folio", "ivy", "Only for Ivy")
    home()
    folio()
    chat("folio", draft = SIDE_DRAFT)
    home()
}

internal fun SessionsQaUi.triage() {
    folio()
    type(SIDE_DRAFT)
    home()
    val proofBefore = read { threads.single { it.sid == "press" }.updated }
    assertTrue(read { proofBefore < threads.single { it.sid == "folio" && it.profile == "default" }.updated })
    drawer()
    filter("Drafts")
    drawerItem(hasTestTag("drawer-chat-folio"))
    ui.onNodeWithTag("drawer-chat-press").assertDoesNotExist()
    filter("Needs You")
    drawerItem(hasTestTag("drawer-chat-press"))
    ui.onNodeWithTag("drawer-chat-folio").assertDoesNotExist()
    pick("press")
    seen(hasText("Approval requested"))
    seen(hasText("Inspect the paper proof"))
    read {
        assertTrue(chat!!.running)
        assertEquals("review-proof", chat!!.questions.single().id)
    }
    drawer()
    tap(hasTestTag("drawer.working"))
    seen(hasTestTag("drawer.working")).assertIsSelected()
    drawerItem(hasTestTag("drawer-chat-press"))
    filter("Needs You")
    tap(hasTestTag("drawer.search"))
    replace(hasTestTag("search-Search this Bot’s chats"), PROOF)
    drawerItem(hasTestTag("drawer-chat-press"))
    wire.finishProof()
    state("proof finished without answering") {
        chat?.running == false && chat?.questions?.isEmpty() == true && chat?.rows?.lastOrNull()?.text == FINISHED
    }
    read {
        val refreshed = threads.single { it.sid == "press" }
        assertEquals(FINISHED, refreshed.preview)
        assertTrue(refreshed.updated > proofBefore && !refreshed.unread)
        assertTrue(threads.indexOf(refreshed) < threads.indexOfFirst { it.key == threadKey("default", "folio") })
    }
    seen(inDrawer and hasText("No matches"))
    ui.onNodeWithTag("drawer-chat-press").assertDoesNotExist()
    tap(inDrawer and hasTestTag("sessions.filter-strip"))
    drawerItem(hasTestTag("drawer-chat-press"))
    tap(inDrawer and hasContentDescription("Clear search"))
    filter("Drafts")
    pick("folio")
    chat("folio", draft = SIDE_DRAFT)
    home()
    sessions()
    // The oldest fixture remains in Pinned despite a more recent completed reply.
    val group = hasTestTag("sessions.group.Pinned")
    sessionRow("Atlas index")
    tap(group)
    seen(group).assert(hasStateDescription("Collapsed"))
    ui.onNodeWithText("Atlas index").assertDoesNotExist()
    tap(group)
    sessionRow("Atlas index")
    tab("bots")
}

internal fun SessionsQaUi.flags() {
    sessions()
    wire.expect("unread true ivy/folio")
    rowAction(IVY_TITLE, "Mark as unread")
    val ivy = threadKey("ivy", "folio")
    val maple = threadKey("default", "folio")
    state("Ivy read marker acknowledged") {
        threads.single { it.key == ivy }.unread && !prefs.child("read").has(ivy)
    }
    tab("bots")
    chat("room", draft = HOME_DRAFT)
    wire.verify()
    wire.disconnect()
    state("transport offline") { link == LinkState.OFFLINE }
    seen(hasTestTag("send")).assertIsNotEnabled()
    seen(composer and hasText(HOME_DRAFT))
    // Stage a local pin using the same offline path as the gateway suite. Reconnect must
    // read the live revision before sending just this flag, never the other Bot's read marker.
    read {
        val own = threads.single { it.key == maple }
        pinChat(own, true)
        assertTrue(isPinned(own))
        assertFalse(isPinned(threads.single { it.key == ivy }))
        assertEquals(1, prefs.child(OFFLINE_FLAGS).length())
    }
    wire.expect("pinned true default/folio")
    seen(hasText("Retry") and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick) { retry ->
        wire.reconnect()
        retry()
    }
    state("pin reconciled") {
        online && prefs.child(OFFLINE_FLAGS).length() == 0 && threads.single { it.key == maple }.pinned
    }
    chat("room", draft = HOME_DRAFT)
    relaunch()
    read {
        assertTrue(threads.single { it.key == ivy }.unread)
        assertFalse(threads.single { it.key == maple }.unread)
        assertFalse(isPinned(threads.single { it.key == ivy }))
        assertTrue(isPinned(threads.single { it.key == maple }))
    }
    sessions()
    tap(hasContentDescription("Filter and Sort"))
    wire.expect("unread false ivy/folio")
    seen(hasText("Mark all as read") and hasClickAction()).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
    state("read markers saved") { threads.none { it.unread } && !prefs.child("read").has(ivy) }
    tab("bots")
    drawer()
    filter("Pinned")
    pick("folio")
    rows(FIRST)
    home()
    relaunch()
    read {
        assertTrue(threads.none { it.unread })
        assertTrue(isPinned(threads.single { it.key == maple }))
        assertFalse(isPinned(threads.single { it.key == ivy }))
    }
}

internal fun SessionsQaUi.rename() {
    drawer()
    scope("ivy")
    pick("folio", "ivy")
    val command = "/title $RENAMED"
    val confirm = hasTestTag("commands.run")
    fun review() {
        type(command)
        tap(hasTestTag("send"))
        seen(confirm)
        seen(inDialog and hasText(RENAMED, substring = true))
    }
    review()
    dialog("Cancel")
    gone(confirm)
    chat("folio", "ivy", command)
    assertFalse(wire.calls.any { it.startsWith("snapshot ") })
    review()
    wire.expect("rename ivy/folio")
    tap(confirm)
    seen(hasText("This item changed. Refresh and review before saving."))
    state("rename conflict") { !changing && selected?.title == TITLE && prefs.child("pendingWrites").length() == 0 }
    assertEquals(1, wire.calls.count { it == "rename ivy/folio" })
    chat("folio", "ivy", command)
    review()
    wire.expect("rename ivy/folio")
    tap(confirm)
    state("new name accepted") { !changing && selected?.title == RENAMED && draft().empty }
    assertEquals(2, wire.calls.count { it == "snapshot ivy/folio" })
    seen(hasTestTag("chat.title") and hasText(RENAMED))
    home()
    relaunch()
    drawer()
    scope("ivy")
    tap(hasTestTag("drawer.search"))
    replace(hasTestTag("search-Search this Bot’s chats"), "Revised linen")
    drawerItem(hasText(RENAMED) and hasClickAction())
    pick("folio", "ivy")
    seen(hasTestTag("chat.title") and hasText(RENAMED))
    assertEquals("Ivy", read { bot?.name })
    rows("Ivy keeps the ivory sample.")
    home()
    findWorkspace(RENAMED, "Revised linen")
    chat("folio", "ivy", draft = "")
    rows("Ivy keeps the ivory sample.")
    tab("bots")
    chat("room", draft = HOME_DRAFT)
    folio()
    rows(FIRST)
    home()
}

internal fun SessionsQaUi.archive() {
    drawer()
    scope("ivy")
    pick("folio", "ivy")
    type(SIDE_DRAFT)
    saved("ivy", "folio", SIDE_DRAFT)
    home()
    sessions()
    fun archiveIvy() {
        wire.expect("archived true ivy/folio")
        rowAction(IVY_TITLE, "Archive")
        seen(hasText("Chat archived"))
        read {
            assertEquals(threadKey("ivy", "folio"), sessionUndo!!.items.single().thread.key)
            assertFalse(threads.single { it.key == threadKey("default", "folio") }.archived)
        }
    }
    archiveIvy()
    wire.expect("archived false ivy/folio")
    tap("Undo")
    state("archive undone") { sessionUndo == null && !changing && threads.any { it.title == IVY_TITLE && !it.archived } }
    sessionRow(IVY_TITLE)
    archiveIvy()
    relaunch()
    assertTrue(read { threads.none { it.title == IVY_TITLE } })
    drawer()
    scope("ivy")
    drawerItem(hasTestTag("drawer.archive")).performClick()
    seen(hasTestTag("drawer.archive.list"))
    seen(inDrawer and hasText(IVY_TITLE) and hasClickAction())
    gone(inDrawer and hasText(TITLE))
    tap(inDrawer and hasContentDescription("Back"))
    seen(hasTestTag("drawer.scope") and hasText("Ivy"))
    tap(hasContentDescription("Close chats"))
    chat("room", draft = HOME_DRAFT)
    sessions()
    tap(hasContentDescription("Filter and Sort"))
    tap("Archived")
    seen(hasText(IVY_TITLE) and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
    wire.expect("archived false ivy/folio")
    tap("Restore")
    state("archive restored") { !changing && threads.any { it.title == IVY_TITLE && !it.archived } }
    relaunch()
    drawer()
    scope("ivy")
    pick("folio", "ivy")
    chat("folio", "ivy", SIDE_DRAFT)
    rows("Ivy keeps the ivory sample.")
    home()
}

internal fun SessionsQaUi.deleteBatch() {
    val maple = threadKey("default", "folio")
    val ivy = threadKey("ivy", "folio")
    fun stage() {
        rowAction(TITLE, "Delete Chat")
        seen(hasText("Deleting chat…"))
        rowAction(IVY_TITLE, "Delete Chat")
        seen(hasText("Deleting 2 chats…"))
        read {
            assertEquals(setOf(maple, ivy), deletingKeys)
            assertTrue(threads.map { it.key }.containsAll(deletingKeys))
            assertTrue(sessionUndo!!.items.all { it.revision != null })
        }
        assertFalse(wire.calls.any { it.startsWith("delete ") })
    }
    sessions()
    stage()
    tap("Undo")
    state("batch undone") { deletingKeys.isEmpty() && sessionUndo == null }
    sessionRow(TITLE)
    sessionRow(IVY_TITLE)
    rowAction(IVY_TITLE, "Delete Chat")
    seen(hasText("Deleting chat…"))
    relaunch()
    sessions()
    stage()
    wire.changeRemoteRevision("ivy/folio")
    wire.expect("delete default/folio", "delete ivy/folio")
    // Deliver the snackbar timeout to the very batch displayed above, without sleeping.
    read { finishUndo(checkNotNull(sessionUndo), undoPressed = false) }
    seen(hasText("Couldn’t confirm one deletion. Check the chat in Sessions."))
    state("only the unchanged chat removed") {
        !changing && deletingKeys.isEmpty() && threads.none { it.key == maple } && threads.any { it.key == ivy }
    }
    relaunch()
    read {
        assertTrue(threads.none { it.key == maple })
        assertEquals(IVY_TITLE, threads.single { it.key == ivy }.title)
        assertTrue(isMain(threads.single { it.sid == "room" }))
        assertTrue(prefs.child("pendingWrites").length() == 0)
    }
    assertEquals(2, wire.calls.count { it.startsWith("delete ") })
    sessions()
    sessionRow(IVY_TITLE)
    tab("bots")
}
