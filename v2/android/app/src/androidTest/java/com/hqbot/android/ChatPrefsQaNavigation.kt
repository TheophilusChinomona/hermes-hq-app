package com.hqbot.android

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import org.junit.Assert.*

internal fun ChatPrefsQaFlows.startupChoices() {
    val before = write("Save the linen samples")
    val tip = hasTestTag("tips.tabs")
    root("more")
    tag("more.directory").performScrollToNode(tip)
    icon("Dismiss tab tip")
    absent(tip)
    assertTrue(state { prefs.optBoolean("dismissedPinTip") })

    settings()
    toggle(IN_APP_TIPS, "In-App Tips", false)
    toggle(RESUME_LAST, "Reopen Last Chat on Launch", true)
    assertTrue(state { sameJson(obj("bot" to "default", "chat" to "room"), prefs.child(LAST_CHAT)) })
    reload(offline = true)
    chat(draft = before, offline = true)
    val note = transcript and hasText("Saved studio note")
    node(note).assertIsDisplayed()
    tag("send").assertIsNotEnabled()
    val changed = write(before.text + " for Friday")
    assertEquals(before.copy(text = changed.text), changed)
    settings()
    toggle(IN_APP_TIPS, "In-App Tips", true)
    assertFalse(state { prefs.has("dismissedPinTip") })
    backToChat(changed, offline = true)
    reconnect(changed)
    ui.onAllNodes(note).assertCountEquals(1)

    root("more")
    tag("more.directory").performScrollToNode(tip)
    node(tip).assertIsDisplayed()
    settings()
    setting(MAIN_CHAT_BOT, "Main Bot")
    tapTag("main.choice.ivy")
    toggle(OPEN_NEW, "Open on a New Chat", true)
    state {
        assertEquals("ivy", prefs.text(MAIN_CHAT_BOT))
        assertFalse(prefs.optBoolean(RESUME_LAST))
        assertFalse(prefs.has(LAST_CHAT))
    }
    reload()
    chat("ivy", "")
    tag("chat.start.bot")
    assertTrue(state { draft().empty })
    val fresh = write("Ivy’s separate launch draft")
    reload()
    chat("ivy", "", fresh)
    assertFalse(state { prefs.has(LAST_CHAT) })
    settings()
    toggle(OPEN_NEW, "Open on a New Chat", false)
    reopenMaple(changed)
    assertTrue(wire.resumes.all { it == "default/room" })
}

internal fun ChatPrefsQaFlows.projectChoice() {
    val draft = write("Do not move this to a project")
    settings()
    setting(MAIN_CHAT_BOT, "Main Bot")
    tap(hasAnyAncestor(hasTestTag("main.picker")) and hasText("Ask Every Time"))
    assertEquals("", state { prefs.opt(MAIN_CHAT_BOT) })
    toggle(ASK_PROJECT, "New Chat Asks for a Project", true)

    val list = hasAnyAncestor(hasTestTag("start.projects"))
    fun chooseBot(name: String) {
        node(hasText("Choose a Bot"))
        tap(hasText(name) and !hasAnyAncestor(hasTestTag("sessions.directory")))
        node(hasText("New chat with $name"))
    }
    fun start(name: String) {
        root("sessions")
        icon("New Chat")
        chooseBot(name)
    }
    val maple = list and hasText("Blue proofs")
    val ivy = list and hasText("Fern proofs")
    start("Maple")
    node(maple and hasText("/proofs/default") and hasClickAction())
    tapText("Change Bot")
    chooseBot("Ivy")
    node(ivy and hasText("/proofs/ivy") and hasClickAction())
    absent(maple)
    absent(list and hasText("Retired proofs"))
    Espresso.pressBack()
    waitState("cancelled project selection") { !composing }
    backToChat(draft)
    assertFalse(state { prefs.has(LAST_BOT) || prefs.child(LAST_PROJECTS).has("ivy") })

    wire.projectReadFails = true
    start("Ivy")
    val retry = list and hasText("Retry loading projects")
    node(retry)
    absent(ivy)
    assertEquals(draft, state { drafts[original] })
    wire.projectReadFails = false
    tap(retry)
    tap(ivy and hasText("/proofs/ivy"))
    chat("ivy", "")
    val projectKey = state {
        val thread = checkNotNull(selected)
        assertEquals("proofs", thread.projectId)
        assertEquals("/proofs/ivy", thread.cwd)
        assertEquals("proofs", prefs.child(LAST_PROJECTS).text("ivy"))
        assertFalse(prefs.child(LAST_PROJECTS).has("default"))
        assertEquals("ivy", prefs.text(LAST_BOT))
        thread.key
    }
    val projectDraft = write("Labels for the fern proofs")
    backToChat(draft)
    reopenMaple(draft)
    start("Ivy")
    tap(ivy and hasText("Last used · /proofs/ivy"))
    chat("ivy", "", projectDraft)
    assertEquals(projectKey, state { selected?.key })

    backToChat(draft)
    wire.ivyProject = false
    start("Ivy")
    node(list and hasText("New project") and hasClickAction())
    absent(ivy)
    tapText("No project")
    chat("ivy", "")
    state {
        val plain = checkNotNull(selected)
        assertTrue(plain.projectId.isEmpty() && plain.cwd.isEmpty() && this.draft().empty)
        assertFalse(prefs.child(LAST_PROJECTS).has("ivy"))
        assertEquals(projectDraft, drafts[projectKey])
    }
    backToChat(draft)
    assertTrue(wire.projects.containsAll(listOf("default/projects.list", "ivy/projects.list")))
}

// Launcher choices own a separate window, so send Back directly to the focused sheet.
private fun ChatPrefsQaFlows.dismissFocusedSheet() {
    ui.waitForIdle()
    androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
        .sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
}

internal fun ChatPrefsQaFlows.shortcutBot() {
    val draft = write("Keep this in Maple’s Bot Chat")
    search("Shortcut Bot", "side button", SHORTCUT_BOT)
    setting(SHORTCUT_BOT, "Shortcut Bot")
    tapTag("shortcut.bot.ivy")
    assertEquals("ivy", state { prefs.text(SHORTCUT_BOT) })
    setting(PIN_SHORTCUTS, "Home screen shortcuts")
    val add = hasAnyAncestor(hasTestTag("shortcut.pin.compose")) and hasText("Add") and hasClickAction()
    node(add)
    dismissFocusedSheet()
    until("dismissed launcher choices") { !exists(add) }
    reopenMaple(draft)
    assertEquals("default", state { mainBot(bots, prefs, engine)?.key })

    // Deliver exactly the local route from the launcher. Never request a system pin.
    fun launch(route: String) {
        state { entry = route }
        waitState("consumed $route shortcut") { entry.isEmpty() }
    }
    launch("compose")
    chat("ivy", "")
    assertTrue(state { draft().empty })
    val fresh = write("A new idea for Ivy")
    launch("bot-chat")
    chat("ivy", "room")
    node(transcript and hasText("Ivy fern plans"))
    assertTrue(state { draft().empty })
    val primary = write("Ivy’s existing work")
    assertEquals(draft, state { drafts[original] })

    settings()
    setting(SHORTCUT_BOT, "Shortcut Bot")
    tap(hasAnyAncestor(hasTestTag("shortcut.picker")) and hasText("Ask Every Time"))
    tab("bots")
    chat("ivy", "room", primary)
    launch("compose")
    tag("shortcut.picker")
    dismissFocusedSheet()
    waitState("cancelled shortcut") { shortcutChoice == null }
    chat("ivy", "room", primary)
    launch("compose")
    tapTag("shortcut.bot.ivy")
    chat("ivy", "", fresh)
    assertFalse(state { prefs.has(SHORTCUT_BOT) })
    launch("bot-chat")
    tapTag("shortcut.bot.default")
    chat(draft = draft)
    assertEquals(primary, state { drafts[threadKey("ivy", "room")] })

    settings()
    setting(SHORTCUT_BOT, "Shortcut Bot")
    tapTag("shortcut.bot.ivy")
    wire.ivyAvailable = false
    reopenMaple(draft)
    val prior = wire.resumes.toList()
    launch("compose")
    tag("shortcut.bot.default")
    absent(hasTestTag("shortcut.bot.ivy"))
    assertEquals(draft, state { this.draft() })
    tapTag("shortcut.bot.default")
    chat("default", "")
    assertTrue(state { draft().empty })
    assertEquals(draft, state { drafts[original] })
    assertEquals(prior, wire.resumes.toList())
}

internal fun ChatPrefsQaFlows.edgeAndFlash() {
    val draft = write("Return to the studio note")
    search("Remember Flash Setting", "camera photo auto", "rememberFlash")
    toggle("rememberFlash", "Remember Flash Setting", true)
    // Stand in for a previous camera selection without opening hardware or requesting access.
    state { set("cameraFlash", "on") }
    reopenMaple(draft)
    assertTrue(state { prefs.optBoolean("rememberFlash") && prefs.text("cameraFlash") == "on" })
    val drawer = hasAnyAncestor(hasTestTag("chat-drawer"))
    val side = hasTestTag("drawer-chat-side")
    node(hasTestTag("chat-edge") and hasContentDescription("Open Chats")).performTouchInput {
        swipe(center, Offset(-width * 2f, centerY))
    }
    node(hasTestTag("drawer.scope") and hasText("Maple"))
    tapTag("drawer.search")
    val search = node(hasTestTag("search-Search this Bot’s chats"))
    search.performTextReplacement("prints")
    search.performImeAction()
    node(drawer and hasText("Blue prints"))
    absent(drawer and hasText("Fern prints"))
    node(side).performClick()
    chat(sid = "side")
    val greeting = hasText("Write a message to get started.")
    node(greeting).assertIsDisplayed()
    settings()
    toggle(EMPTY_GREETING, "Greeting on Empty Chats", false)
    tab("bots")
    chat(sid = "side")
    absent(greeting)
    val blue = write("Blue only")

    tapTag("chat-edge")
    tapTag("drawer.scope")
    tapTag("drawer.scope.ivy")
    node(drawer and hasText("Fern prints"))
    absent(drawer and hasText("Blue prints"))
    node(side).performClick()
    chat("ivy", "side")
    node(transcript and hasText("Ivy fern sizes"))
    assertTrue(state { draft().empty })
    val fern = write("Fern only")
    tapTag("chat-edge")
    tapTag("drawer.scope")
    tapTag("drawer.scope.default")
    tap(hasAnyAncestor(hasTestTag("drawer.primary.default")) and hasText("Bot Chat"))
    chat(draft = draft)
    state {
        assertEquals(blue, drafts[threadKey("default", "side")])
        assertEquals(fern, drafts[threadKey("ivy", "side")])
    }

    val label = "Swipe Left in a Bot’s Chat"
    search(label, "right edge", "swipeLeft")
    choose("swipeLeft", label, "Threads")
    backToChat(draft)
    tap(hasTestTag("chat-edge") and hasContentDescription("Open Threads"))
    node(drawer and hasText("No threads yet"))
    tag("search-Search threads")
    androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
    until("closed Threads") { !exists(hasTestTag("chat-drawer")) }
    settings()
    choose("swipeLeft", label, "Off")
    toggle("rememberFlash", "Remember Flash Setting", false)
    reopenMaple(draft)
    absent(hasTestTag("chat-edge"))
    assertFalse(state { prefs.has("cameraFlash") || prefs.optBoolean("rememberFlash") })
    icon("Chat Actions")
    tapText("This Bot’s chats")
    node(hasTestTag("drawer.scope") and hasText("Maple"))
    node(drawer and hasText("Blue prints"))
    icon("Close chats")
    until("closed chat list") { !exists(hasTestTag("chat-drawer")) }
    chat(draft = draft)
}
