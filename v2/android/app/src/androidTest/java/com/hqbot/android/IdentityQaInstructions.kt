package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import org.junit.Assert.*

private val identityQaService = hasTestTag("service-instructions")
private val identityQaList = hasScrollToIndexAction() and hasAnyAncestor(identityQaService)

private fun IdentityQaFlows.instructionItem(text: String) = item(identityQaList, hasText(text))

private fun IdentityQaFlows.instructionAction(label: String, before: () -> Unit = {}) {
    val node = item(identityQaList, button(label) and isEnabled())
    before()
    activate(node)
}

private fun IdentityQaFlows.target(handle: String) {
    page("instructions")
    await(hasAnyAncestor(identityQaService) and hasContentDescription("Choose Bot") and hasText("@$handle")).assertExists()
    instructionItem("Instructions for @$handle").assertExists()
    wire.settled()
    checkOwner()
}

private fun IdentityQaFlows.choose(handle: String) {
    icon("Choose Bot")
    val choice = await(hasAnyAncestor(isPopup()) and button("@$handle"))
    wire.document(handle)
    activate(choice)
    target(handle)
}

private fun IdentityQaFlows.editor(value: String) =
    item(identityQaList, field("Instructions") and hasText(value) and isEnabled())

private fun IdentityQaFlows.recovery(owner: String) = disk.read("$accountKey/instructions/$owner")

private fun IdentityQaFlows.writeLocal(owner: String, original: String, mine: String) {
    replace(editor(original), mine)
    until("durable recovery copy for @$owner") { recovery(owner)?.opt("text") == mine }
    instructionItem("Saved privately on this device. You can restore the draft when you return.").assertExists()
    val saved = checkNotNull(recovery(owner))
    assertEquals(setOf("text", "original"), saved.keys().asSequence().toSet())
    assertFalse(saved.getString("original").contains(original))
    wire.assertWrites()
}

private fun IdentityQaFlows.notice(text: String) {
    await(hasAnyAncestor(identityQaService) and hasText(text)).assertExists()
    wire.settled()
    icon("Dismiss message")
}

private fun IdentityQaFlows.reviewAgainst(owner: String, latest: String) {
    instructionItem("Latest gateway copy").assertExists()
    instructionItem(latest).assertExists()
    instructionItem("Review and save").assertIsNotEnabled()
    instructionAction("Continue with my draft")
    await(dialog and hasText("Keep your draft?")).assertExists()
    wire.assertWrites()
    confirm("Keep draft") { wire.document(owner) }
    item(identityQaList, button("Review and save") and isEnabled()).assertExists()
    wire.assertWrites()
}

private fun IdentityQaFlows.reviewSave(owner: String, before: String, after: String) {
    instructionAction("Review and save")
    await(dialog and hasText("Save instructions for @$owner?")).assertExists()
    await(dialog and hasText("Replace ${before.length} characters with ${after.length} characters on the gateway. " +
        "New conversations will use this version.")).assertExists()
    wire.assertWrites()
}

internal fun IdentityQaFlows.recoverTwoBots() {
    val maple = "Keep the gallery checklist short."
    val ivy = "Keep  both proofs.\nNumber the prints."
    val newer = "Group prints by paper weight."
    wire.document("default")
    settings("instructions")
    target("default")
    writeLocal("default", "List the studio exhibits.", maple)
    choose("ivy")
    writeLocal("ivy", "Group prints by color.", ivy)
    val firstBase = checkNotNull(recovery("ivy")).getString("original")
    wire.inspect { documents["ivy"] = IdentityQaDocument(newer, revision = 2) }
    // Drop the entire model while the unsaved Instructions editor is still mounted.
    restart()
    manage()
    profile("ivy", "Ivy")
    see("This Bot is protected on this device. Check open chats, drafts and pending requests.")
    absent("Change handle")
    absent("Delete Bot")
    toDirectory()
    leaveDirectory()

    wire.document("default")
    search("Instructions", "personality")
    target("default")
    instructionItem("Unsaved instructions for @default").assertExists()
    instructionItem("This device has a draft. Restoring it leaves the gateway copy unchanged.").assertExists()
    choose("ivy")
    instructionItem("Unsaved instructions for @ivy").assertExists()
    instructionItem("The gateway copy has changed since you started this draft. Restore to compare both versions.").assertExists()
    instructionAction("Restore draft")
    editor(ivy).assertExists()
    reviewAgainst("ivy", newer)
    until("Ivy's draft explicitly rebased") {
        val copy = recovery("ivy")
        copy?.opt("text") == ivy && copy.getString("original") != firstBase
    }
    reviewSave("ivy", newer, ivy)
    confirm("Cancel")
    editor(ivy).assertExists()
    wire.inspect { assertEquals(newer, documents.getValue("ivy").content) }
    reviewSave("ivy", newer, ivy)
    confirm("Save") { wire.document("ivy", save = ivy) }
    notice("Instructions saved.")
    until("only Ivy's recovery cleared") { recovery("ivy") == null }
    assertEquals(maple, recovery("default")?.opt("text"))
    wire.inspect {
        assertEquals(ivy, documents.getValue("ivy").content)
        assertEquals("List the studio exhibits.", documents.getValue("default").content)
    }
    choose("default")
    instructionAction("Restore draft")
    editor(maple).assertExists()
    choose("ivy")
    editor(ivy).assertExists()
    returnFromTab()
    wire.assertWrites("PUT ivy")
}

internal fun IdentityQaFlows.revisionAndUncertainSave() {
    val original = "List the studio exhibits."
    val proposed = "Number the entries in pencil."
    tap(hasTestTag("chat.title"))
    page("bot-info")
    tap(hasTestTag("bot.tab.BRAIN"))
    form("Instructions") { wire.document("default") }
    target("default")
    writeLocal("default", original, proposed)
    reviewSave("default", original, proposed)
    // The text is identical, but the version changed after review. A content-only
    // preflight would incorrectly overwrite a new policy revision.
    wire.inspect { documents["default"] = IdentityQaDocument(original, revision = 2) }
    confirm("Save") { wire.document("default") }
    notice("The instructions changed elsewhere. Check the gateway copy before saving.")
    editor(proposed).assertExists()
    wire.assertWrites()
    instructionAction("Check gateway copy") { wire.document("default") }
    notice("The gateway copy changed. Review both versions.")
    reviewAgainst("default", original)
    reviewSave("default", original, proposed)
    // Commit on the disposable server but return an error instead of a usable receipt.
    confirm("Save") { wire.document("default", save = proposed, lostReply = true) }
    notice("Hermes didn’t confirm the change. Refresh to check before retrying.")
    assertEquals(proposed, recovery("default")?.opt("text"))
    wire.assertWrites("PUT default")
    instructionAction("Check gateway copy") { wire.document("default") }
    notice("The gateway already has these instructions.")
    until("cleared recovery after a matching GET") { recovery("default") == null }
    editor(proposed).assertExists()
    icon("Back")
    page("bot-info")
    icon("Back")
    chat()
    restart()
    wire.document("default")
    search("Instructions", "personality")
    target("default")
    editor(proposed).assertExists()
    returnFromTab()
    wire.assertWrites("PUT default")
}

internal fun IdentityQaFlows.offlineManagedDraft() {
    val mine = "Sort the proof sheets by number."
    val managed = "The gallery now supplies the print order."
    wire.document("default")
    search("Instructions", "personality")
    target("default")
    choose("ivy")
    writeLocal("ivy", "Group prints by color.", mine)
    returnFromTab()
    state {
        set(RESUME_LAST, true)
        storeLastChat(selected)
    }
    until("persisted last chat and transcript") {
        disk.read("$accountKey/prefs")?.child(LAST_CHAT)?.text("chat") == "room" &&
            disk.read("$accountKey/history/" + threadKey("default", "room")) != null
    }
    val reads = wire.reads("ivy")
    wire.inspect { documents["ivy"] = IdentityQaDocument(managed, revision = 2, managed = true) }
    wire.offline = true
    reopenAccount()
    until("offline account") { state { link == LinkState.OFFLINE } }
    transcript("Saved studio note")
    await(hasTestTag("composer") and hasText(note)).assertExists()
    settings("instructions")
    see("Waiting for a connection")
    ui.onNode(identityQaService).assertDoesNotExist()
    assertEquals(mine, recovery("ivy")?.opt("text"))
    assertEquals(reads, wire.reads("ivy"))
    tab("bots")
    page("conversation")
    // The offline banner and an offline destination both have Retry. Use the banner
    // from the conversation and release the outage in the same UI action.
    await(button("Retry") and isEnabled()).performSemanticsAction(SemanticsActions.OnClick) { retry ->
        wire.offline = false
        retry()
    }
    chat()
    wire.document("default")
    tab("more")
    target("default")
    choose("ivy")
    instructionItem("This file is managed on the gateway.").assertExists()
    instructionAction("Restore draft")
    instructionItem(mine).assertExists()
    instructionItem(managed).assertExists()
    instructionItem("Review and save").assertIsNotEnabled()
    instructionAction("Discard draft")
    await(dialog and hasText("Reload the saved instructions for @ivy.")).assertExists()
    confirm("Cancel")
    assertEquals(mine, recovery("ivy")?.opt("text"))
    instructionAction("Discard draft")
    confirm("Discard") { wire.document("ivy") }
    notice("Loaded the gateway copy.")
    until("reviewed local discard") { recovery("ivy") == null }
    instructionItem(managed).assertExists()
    wire.inspect { assertEquals(managed, documents.getValue("ivy").content) }
    returnFromTab()
    wire.assertWrites()
}
