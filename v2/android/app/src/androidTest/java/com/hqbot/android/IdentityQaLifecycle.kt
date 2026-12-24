package com.hqbot.android

import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import org.junit.Assert.*

private fun IdentityQaFlows.printChat(handle: String) {
    val key = threadKey(handle, "room")
    val before = wire.resumed(handle)
    search("Ivy", handle)
    page("conversation")
    await(hasTestTag("chat.title") and hasText("Ivy")).assertExists()
    until("fresh history in @$handle's own socket and cache") {
        wire.resumed(handle) > before && state { chat?.runtime == "print-runtime" && loading[key] != true } &&
            disk.read("$accountKey/history/$key") != null
    }
    val proof = "The proof has a blue edge."
    state { assertEquals(listOf(proof), chat?.rows?.map { it.text }) }
    ui.assertVisibleReply(proof)
    state {
        assertEquals(accountKey, api?.accountId)
        assertEquals(handle, api?.profile)
        assertEquals(key, selected?.key)
        assertTrue(draft().empty)
        assertEquals(note, drafts[threadKey("default", "room")]?.text)
    }
    icon("Back")
    page("more")
    tab("bots")
    chat()
}

private fun IdentityQaFlows.printJob(handle: String) {
    val before = wire.runsRead()
    tab("jobs")
    activate(item(hasTestTag("jobs.list"), button("Print checklist")))
    see("$handle · Paused")
    see("Count the numbered prints.")
    until("job history scoped to @$handle") { wire.runsRead() == before + handle }
    Espresso.pressBack()
    await(hasTestTag("jobs.list")).assertExists()
    returnFromTab()
}

private fun IdentityQaFlows.checkPins(handle: String) {
    val other = if (handle == "ivy") "fern" else "ivy"
    state {
        assertEquals(listOf(handle, "wren"), prefs.namesOf("botPins"))
        assertEquals(listOf("default", handle, "wren", "juno", "herald"), prefs.namesOf("rowOrder"))
        val chats = prefs.child("chatPins")
        assertTrue(chats.optBoolean(threadKey(handle, "room")))
        assertFalse(chats.has(threadKey(other, "room")))
        assertFalse(chats.getBoolean(threadKey("default", "room")))
        assertTrue(threads.single { it.profile == handle && it.sid == "room" }.pinned)
        assertTrue(bots.single { it.key == handle }.pinned)
        assertFalse(bots.any { it.key == other })
    }
}

internal fun IdentityQaFlows.renameAfterVerifiedHistory() {
    printChat("ivy")
    printJob("ivy")
    // Represent existing local Bot and chat pins, including a different value for the same SID.
    state {
        saveBotOrder(listOf("ivy", "wren"), listOf("default", "ivy", "wren", "juno", "herald"))
        setScoped("chatPins", threadKey("ivy", "room"), true)
        setScoped("chatPins", threadKey("default", "room"), false)
    }
    checkPins("ivy")
    manage(IdentityQaEntry.PIN)
    profile("ivy", "Ivy", query = "leaf")
    form("Change handle")
    fill("New handle", "wren")
    see("This handle is already in use.")
    disabled("Review changes")
    fill("New handle", "fern")
    form("Review changes")
    see("Change the handle for Ivy · @ivy")
    fact("New handle", "@fern")
    typed("Ivy @ivy", "Change handle")
    wire.assertWrites()
    form("Change handle") { wire.directory(identityQaRename()) }
    // Same title and path, wrong canonical chat. Neither a PATCH receipt nor the new
    // directory name should be sufficient evidence to retire the original local identity.
    see("Check result")
    fact("@ivy", "Not listed")
    fact("@fern", "Ivy")
    checkPins("ivy")
    val former = "$accountKey/history/" + threadKey("ivy", "room")
    val renamed = "$accountKey/history/" + threadKey("fern", "room")
    assertNotNull(disk.read(former))
    wire.assertWrites("PATCH ivy")
    wire.inspect { mismatchedChat = null }
    form("Check directory again") { wire.directory() }
    see("Changed @ivy to @fern.")
    fact("Previous handles", "@leaf, @ivy-2, @ivy")
    until("the new roster and retired old history") {
        state { !refreshing && threads.any { it.profile == "fern" && it.sid == "room" } } &&
            disk.read(former) == null && disk.read("$accountKey/prefs")?.namesOf("botPins") == listOf("fern", "wren")
    }
    assertNull(disk.read(renamed))
    checkPins("fern")
    toDirectory()
    leaveDirectory()
    restart()
    checkPins("fern")
    manage(IdentityQaEntry.PIN)
    profile("fern", "Ivy", query = "@ivy")
    fact("Default model", "ink-pro")
    toDirectory()
    leaveDirectory()
    printChat("fern")
    printJob("fern")
    assertNull(disk.read(former))
    assertEquals(listOf("ivy", "fern"), wire.runsRead())
    wire.assertWrites("PATCH ivy")
}

internal fun IdentityQaFlows.deleteAfterDirectorySettles() {
    state {
        saveBotOrder(listOf("wren", "ivy"), listOf("wren", "ivy", "default"))
        setScoped("chatPins", threadKey("wren", "nest"), true)
        setScoped("chatPins", threadKey("ivy", "room"), true)
    }
    manage()
    profile("wren", "Wren")
    form("Delete Bot")
    see("Delete Wren · @wren?")
    typed("Wren @wren", "Delete Bot permanently")
    form("Cancel")
    see("Profile details")
    wire.assertWrites()
    form("Delete Bot")
    typed("Wren @wren", "Delete Bot permanently")
    form("Delete Bot permanently") { wire.directory(identityQaDelete()) }
    see("Check result")
    fact("@wren", "Not listed")
    see("The gateway reports an unfinished deletion.")
    absent("Delete Bot permanently")
    state {
        assertTrue(bots.any { it.key == "wren" })
        assertEquals(listOf("wren", "ivy"), prefs.namesOf("botPins"))
    }
    wire.assertWrites("DELETE wren")
    wire.inspect { unfinished = null }
    form("Check directory again") { wire.directory() }
    see("Deleted @wren.")
    see("No Bots match this search. Try a different name, handle or model.")
    until("the refreshed roster without Wren") {
        state { !refreshing && bots.none { it.key == "wren" } && threads.none { it.profile == "wren" } }
    }
    leaveDirectory()
    restart()
    state {
        assertEquals(listOf("ivy"), prefs.namesOf("botPins"))
        assertEquals(listOf("ivy", "default"), prefs.namesOf("rowOrder"))
        assertFalse(prefs.child("chatPins").has(threadKey("wren", "nest")))
        assertTrue(prefs.child("chatPins").optBoolean(threadKey("ivy", "room")))
        assertFalse(bots.any { it.key == "wren" })
    }
    wire.assertWrites("DELETE wren")
}

internal fun IdentityQaFlows.staleCostApproval() {
    manage()
    profile("ivy", "Ivy")
    form("Copy to another Bot")
    tap("Wren · @wren")
    form("Review changes")
    typed("Wren @wren", "Replace default model")
    form("Replace default model") { wire.directory(identityQaTransfer(acceptCost = false)) }
    see("Review model cost")
    typed("Wren @wren", "Accept cost and replace model")
    wire.inspect {
        bots["ivy"] = bots.getValue("ivy").copy(model = "ink-next", revision = 8)
    }
    form("Accept cost and replace model") { wire.directory() }
    see("This Bot changed since you opened it. Refresh the directory and review the latest details.")
    absent("Accept cost and replace model")
    fact("Receiving Bot", "Wren · @wren")
    wire.assertWrites("profiles.configure")
    form("Cancel")
    confirm("Discard changes")
    see("Profile details")
    toDirectory()
    refreshDirectory("ink-next · paper · 3 skills")
    profile("wren", "Wren")
    fact("Default model", "frame-lite")
    fact("Provider", "birch")
    toDirectory()
    leaveDirectory()
    wire.assertWrites("profiles.configure")
}
