package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import org.junit.Assert.*

/** Real Home → More search → Group Chats, using the same sign-in and model as GatewayDeviceTest. */
internal class GroupDeviceWorkflows(
    private val ui: ComposeTestRule,
    private val gateway: LoopbackGroups,
    private val waitFor: (SemanticsMatcher) -> Unit,
    private val click: (SemanticsMatcher) -> Unit,
    private val directory: () -> Unit,
    private val reopen: () -> Unit,
) {
    private val inDialog = hasAnyAncestor(isDialog())
    private val composer = hasTestTag("groups.composer")
    private val review = hasTestTag("groups.review")
    private val saveMembers = hasTestTag("groups.members.save")
    private val details = hasTestTag("groups.details")
    private val hostedRow get() = hasTestTag("groups.room.gw:default/" + gateway.roomId)
    private val refreshList = hasContentDescription("Refresh groups") and isEnabled()
    private val refreshInfo = hasContentDescription("Refresh group info") and isEnabled()
    private val changed = hasText("This group changed. Refresh and review it again.")
    private val directDraft = "Leave this pencil sketch in Maple's chat"
    private val unsent = "Keep this margin note on my phone"
    private var explicitMemberReads = 0
    private val directReads get() = gateway.calls("session.resume").count { it.text("session_id") == "room" }
    private var reopened = false

    fun exercise(workflow: GroupDeviceWorkflows.() -> Unit) {
        val before = directReads
        replace(hasTestTag("composer"), directDraft)
        try {
            openDirectory()
            workflow()
        } catch (failed: AssertionError) {
            if (gateway.errors.isEmpty()) throw failed
            throw AssertionError("Group fixture rejected ${gateway.errors}", failed)
        }
        assertTrue(gateway.errors.toString(), gateway.errors.isEmpty())
        assertEquals("A group reopened the ordinary chat", before + explicitMemberReads, directReads)
        for (privateText in listOf(directDraft, "Saved studio note", unsent, LoopbackAppRoom.PRIVATE,
                "Read index.txt", "Read cover.txt")) {
            assertFalse("Private text escaped into a group request", gateway.sent(privateText))
        }
        if (gateway.seed != GroupSeed.Legacy) {
            assertEquals("Hosted room touched a private member session", before + explicitMemberReads, gateway.calls("session.resume").size)
            assertTrue(gateway.calls("session.list").isEmpty())
        }
        if (!reopened) returnToChat()
    }

    private fun openDirectory() {
        val before = gateway.calls("groups.list").size
        directory()
        waitFor(refreshList)
        val owners = gateway.calls("groups.list").drop(before).map { it.text("profile") }.toSet()
        assertEquals(setOf("default", "ivy"), owners)
    }

    private fun reopenDirectory() {
        returnToChat()
        reopen()
        reopened = true
        openDirectory()
    }

    private fun returnToChat() {
        Espresso.closeSoftKeyboard()
        // A banner opens within the current tab. Reselecting Bots intentionally
        // returns to the roster, so use Back when the group covers Maple's chat.
        val bots = hasTestTag("tab-bots")
        if (ui.onAllNodes(bots and isSelected()).fetchSemanticsNodes().isNotEmpty()) {
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
                .sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
        } else click(bots)
        if (reopened) {
            // Recreating the model returns to the roster, with no active chat.
            click(hasText("Maple") and hasClickAction())
            explicitMemberReads++
        }
        waitFor(hasTestTag("composer") and hasText(directDraft))
        waitFor(hasText("Saved studio note"))
        ui.onNodeWithTag("groups.composer").assertDoesNotExist()
    }

    private fun replace(matcher: SemanticsMatcher, value: String) {
        waitFor(matcher and isEnabled())
        ui.onNode(matcher).performTextReplacement(value)
        Espresso.closeSoftKeyboard()
        ui.waitForIdle()
    }

    private fun field(label: String) = inDialog and hasSetTextAction() and hasText(label)
    private fun button(label: String) = inDialog and hasClickAction() and hasText(label)
    private fun confirm(label: String) = click(button(label) and isEnabled())
    private fun showInfo() {
        click(hasTestTag("groups.info") and isEnabled())
        waitFor(refreshInfo)
    }

    private fun detail(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        ui.onNode(details).performScrollToNode(matcher)
        return ui.onNode(matcher and hasAnyAncestor(details))
    }

    private fun choose(label: String) {
        detail(hasText(label) and hasClickAction()).assertIsEnabled().performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun backToRoom() {
        click(hasContentDescription("Back to group") and isEnabled())
        waitFor(composer and isEnabled())
    }

    private fun backToList() {
        click(hasContentDescription("Back to groups") and isEnabled())
        waitFor(refreshList)
    }

    private fun openHosted(marker: String = "The paper samples arrived.") {
        click(hostedRow and isEnabled())
        waitFor(composer and isEnabled())
        waitFor(hasText(marker))
        ui.onNode(hasText("Saved studio note")).assertDoesNotExist()
        ui.onNode(hasText(directDraft)).assertDoesNotExist()
    }

    private fun reviewFor(who: String) {
        click(review and isEnabled())
        waitFor(hasTestTag("groups.send") and isEnabled())
        waitFor(inDialog and hasText(who))
        waitFor(inDialog and hasText("Everyone in the group can read this message. Mentions guide who replies."))
    }

    private fun send() = click(hasTestTag("groups.send") and isEnabled())

    // C24. Create with the selected Bot and one colleague, then find the renamed room by handle.
    fun createAndRename() {
        click(hasTestTag("groups.new") and isEnabled())
        replace(hasTestTag("groups.name"), "Proof table")
        ui.onNodeWithTag("groups.member.default").assertIsOn()
        ui.onNode(saveMembers).assertIsNotEnabled()
        click(hasTestTag("groups.member.ivy"))
        waitFor(saveMembers and hasText("Create group") and isEnabled())
        assertTrue(gateway.writes.isEmpty())
        click(saveMembers)
        waitFor(hasText("Start the conversation"))
        val made = gateway.calls("groups.create").single()
        assertEquals("Proof table", made.getString("name"))
        assertEquals(listOf("default", "ivy"), made.rows("members").map { it.text("profile") })
        assertEquals(listOf("hermes", "ivy"), made.rows("members").map { it.text("handle") })
        showInfo()
        detail(hasContentDescription("Edit group name and photo")).assertIsEnabled().performSemanticsAction(SemanticsActions.OnClick)
        replace(field("Group name"), "Blue editions")
        confirm("Save")
        waitFor(hasText("Group updated."))
        assertEquals(made.getString("room_id"), gateway.calls("groups.rename").single().getString("room_id"))
        backToRoom()
        backToList()
        replace(hasTestTag("groups.search"), "@ivy")
        waitFor(hostedRow and hasText("Blue editions") and hasText("Maple, Ivy"))
        openHosted("Start the conversation")
        waitFor(hasText("Blue editions") and hasText("2 Bots · Hosted · @default"))
        assertEquals(listOf(1, 2), gateway.stateRevisions.distinct())
        assertEquals(listOf("groups.create", "groups.rename"), gateway.writes)
    }

    // C25. Replace Ivy's obsolete local seat. A revision-only race must stop before the RPC.
    fun reviewMembership() {
        openHosted()
        showInfo()
        choose("Activity")
        waitFor(hasText("Maple · @hermes · Replied"))
        click(hasContentDescription("Back to group info"))
        fun stageReplacement() {
            waitFor(refreshInfo)
            choose("Edit members")
            confirm("@ivy-old")
            ui.onNode(saveMembers).assertIsNotEnabled()
            click(hasTestTag("groups.member.ivy") and isEnabled())
            waitFor(saveMembers and isEnabled())
        }
        stageReplacement()
        gateway.advanceRevision()
        click(saveMembers)
        waitFor(changed and inDialog)
        assertTrue(gateway.writes.isEmpty())
        confirm("Cancel")
        confirm("Discard changes")
        click(refreshInfo)
        stageReplacement()
        click(saveMembers)
        waitFor(hasText("Group updated."))
        assertEquals(listOf(7, 8, 9), gateway.stateRevisions.distinct())
        val saved = gateway.calls("groups.members.update").single()
        assertEquals(8, saved.getInt("expected_revision"))
        val seats = saved.rows("members")
        assertEquals(listOf("default", "ivy"), seats.map { it.text("profile") })
        assertEquals("seat-maple", seats.first().text("member_id"))
        assertNotEquals("seat-ivy", seats.last().text("member_id"))
        assertEquals("ivy-2", seats.last().text("handle"))
        backToRoom()
        backToList()
        openHosted()
        showInfo()
        detail(hasText("Activity") and hasText("Members updated")).assertExists()
        choose("Ivy")
        waitFor(inDialog and hasText("Profile · ivy"))
        confirm("Mention @ivy-2")
        waitFor(composer and hasText("@ivy-2 "))
        assertEquals(listOf("groups.members.update"), gateway.writes)
    }

    fun memberChatAndBack() {
        openHosted()
        replace(composer, unsent)
        Espresso.closeSoftKeyboard()
        showInfo()
        choose("Maple")
        val before = directReads
        confirm("Chat with Maple")
        waitFor(hasTestTag("composer") and hasText(directDraft))
        waitFor(hasText("Saved studio note"))
        ui.waitUntil(10_000) { directReads == before + 1 }
        explicitMemberReads++
        Espresso.pressBack()
        waitFor(composer and hasText(unsent))
        waitFor(hasText("The paper samples arrived."))
        assertTrue(gateway.writes.isEmpty())
    }

    fun memberApprovals() {
        openHosted()
        showInfo()
        val ivy = hasContentDescription("Approvals for Ivy · @ivy")
        fun openModes() = detail(ivy).assertIsEnabled().performSemanticsAction(SemanticsActions.OnClick)
        openModes()
        waitFor(inDialog and hasText("Manual") and isSelected())
        confirm("Off")
        confirm("Apply to @ivy")
        waitFor(button("Turn off approvals"))
        confirm("Cancel")
        waitFor(button("Apply to @ivy"))
        assertTrue(gateway.writes.isEmpty())
        confirm("Smart")
        confirm("Apply to @ivy")
        waitFor(refreshInfo)
        val write = gateway.calls("config.set").single()
        assertEquals("ivy", write.text("profile"))
        assertEquals("smart", write.text("value"))
        assertEquals(listOf("config.set"), gateway.writes)
        assertTrue(gateway.calls("config.get").size >= 3)
        assertTrue(gateway.calls("config.get").all { it.text("profile") == "ivy" })
        openModes()
        waitFor(inDialog and hasText("Smart") and isSelected())
        confirm("Cancel")
        backToRoom()
    }

    fun checkRoomAlerts(muted: Boolean, broadcast: (String) -> Unit, verify: () -> Unit) {
        openHosted()
        if (muted) {
            showInfo()
            choose("Mute group replies")
            confirm("Always")
            confirm("Save")
            waitFor(hasText("Group replies muted on this device."))
            backToRoom()
        }
        backToList()
        returnToChat()
        val log = gateway.calls("groups.log").size
        gateway.addLateReply()
        broadcast(gateway.roomId)
        ui.waitUntil(7000) { gateway.calls("groups.log").size > log }
        if (!muted) waitFor(hasTestTag("reply-banner"))
        verify()
        if (muted) {
            ui.onNodeWithTag("reply-banner").assertDoesNotExist()
            openDirectory()
            openHosted("One more proof is ready.")
        } else {
            val banner = hasAnyAncestor(hasTestTag("reply-banner"))
            click(banner and hasText("Print table") and hasClickAction())
            waitFor(composer and isEnabled())
            waitFor(hasText("One more proof is ready."))
            ui.onNodeWithTag("reply-banner").assertDoesNotExist()
        }
        assertEquals(2, gateway.calls("groups.log")[log].getInt("since_seq"))
        backToList()
    }

    fun timedMute(advanceHour: () -> Unit) {
        val muted = hostedRow and hasText("Muted", substring = true)
        fun apply(choice: String, off: Boolean) {
            openHosted()
            showInfo()
            choose("Mute group replies")
            confirm(choice)
            confirm("Save")
            waitFor(hasText(if (off) "Group replies unmuted." else "Group replies muted on this device."))
            backToRoom()
            backToList()
            if (off) waitFor(hostedRow and !hasText("Muted", substring = true)) else waitFor(muted)
        }
        apply("For 1 hour", false)
        reopenDirectory()
        waitFor(muted)
        advanceHour()
        waitFor(hostedRow and !hasText("Muted", substring = true))
        apply("Always", false)
        advanceHour()
        waitFor(muted)
        apply("Off", true)
        returnToChat()
    }

    // C26. Organization is local. A pending draft and a new message each block disbanding.
    fun organizeAndDisband() {
        val options = hasContentDescription("Group options for Print table")
        val pinned = hasContentDescription("Pinned group options for Print table")
        click(options)
        confirm("Pinned")
        confirm("Mark as unread")
        replace(field("Section"), "Print work")
        confirm("Save")
        waitFor(pinned)
        waitFor(hostedRow and hasText("Unread", substring = true))
        openHosted()
        showInfo()
        choose("Mute group replies")
        confirm("Always")
        confirm("Save")
        waitFor(hasText("Group replies muted on this device."))
        backToRoom()
        backToList()
        waitFor(hostedRow and hasText("Muted", substring = true))
        ui.onNode(hostedRow and hasText("Unread", substring = true)).assertDoesNotExist()
        click(pinned)
        confirm("Hidden")
        confirm("Save")
        waitFor(hasText("Hidden (1)"))
        ui.onNode(hostedRow).assertDoesNotExist()
        click(hasText("Hidden (1)"))
        click(options)
        confirm("Hidden")
        confirm("Save")
        waitFor(hasText("Print work") and !hasSetTextAction())
        openHosted()
        replace(composer, unsent)
        showInfo()
        val close = hasText("Disband group")
        detail(close).assertIsNotEnabled().assertTextContains("Clear this group’s draft first.")
        backToRoom()
        replace(composer, "")
        showInfo()
        fun reviewDisband() {
            choose("Disband group")
            val name = field("Type the group name to confirm")
            waitFor(name)
            ui.onNode(button("Disband group")).assertIsNotEnabled()
            replace(name, "Print")
            ui.onNode(button("Disband group")).assertIsNotEnabled()
            replace(name, "Print table")
        }
        reviewDisband()
        gateway.addLateReply()
        confirm("Disband group")
        waitFor(changed and inDialog)
        assertTrue(gateway.writes.isEmpty())
        confirm("Cancel")
        click(refreshInfo)
        waitFor(refreshInfo)
        backToRoom()
        waitFor(hasText("One more proof is ready."))
        showInfo()
        reviewDisband()
        confirm("Disband group")
        waitFor(hasText("Group disbanded."))
        waitFor(hasText("No group chats"))
        // Rebuild the model so filtering the current screen alone cannot satisfy this assertion.
        reopenDirectory()
        waitFor(hasText("No group chats"))
        ui.onNode(hostedRow).assertDoesNotExist()
        ui.onNode(pinned).assertDoesNotExist()
        assertEquals(listOf("groups.disband"), gateway.writes)
    }

    // C27. The server accepted a private member prompt and lost its receipt. Only Check reply
    // may resume it after a cold model restart, and recovery must never submit another prompt.
    fun recoverAppRoom() {
        fun enter() {
            click(hasText(LoopbackAppRoom.NAME) and hasText("App-run", substring = true) and hasClickAction())
            waitFor(composer and isEnabled())
        }
        enter()
        waitFor(hasText(LoopbackAppRoom.PREVIOUS))
        val ask = "@ivy Which sheet should we use?"
        replace(composer, ask)
        reviewFor("Ivy · @ivy")
        assertEquals(directReads, gateway.calls("session.resume").size)
        assertTrue(gateway.writes.isEmpty())
        send()
        waitFor(hasContentDescription("Refresh group") and isEnabled())
        val before = listOf("profiles.configure", "session.create", "prompt.submit")
        assertEquals(before, gateway.writes)
        val created = gateway.calls("session.create").single()
        val memberReads = gateway.calls("session.resume").filter { it.text("profile") == "ivy" }
        assertTrue("Expected a title lookup and a stored session read", memberReads.size >= 2)
        assertEquals(created.getString("title"), memberReads.first().getString("session_id"))
        assertTrue(memberReads.drop(1).all { it.text("session_id") == LoopbackAppRoom.STORED })
        val submission = gateway.calls("prompt.submit").single()
        assertEquals("ivy", submission.getString("profile"))
        assertEquals(LoopbackAppRoom.RUNTIME, submission.getString("session_id"))
        assertTrue(LoopbackAppRoom.PREVIOUS in submission.getString("text"))
        assertTrue(ask in submission.getString("text"))
        val reads = gateway.calls("session.resume").size
        reopenDirectory()
        enter()
        val checkReply = hasTestTag("groups.check") and isEnabled()
        waitFor(checkReply)
        waitFor(hasText(ask))
        ui.onNodeWithText(LoopbackAppRoom.ANSWER).assertDoesNotExist()
        click(checkReply)
        waitFor(hasTestTag("groups.check.confirm") and isEnabled())
        assertEquals(reads, gateway.calls("session.resume").size)
        assertEquals(before, gateway.writes)
        click(hasTestTag("groups.check.confirm"))
        waitFor(hasText(LoopbackAppRoom.ANSWER))
        waitFor(composer and isEnabled())
        val checked = gateway.calls("session.resume").drop(reads).single()
        assertEquals("ivy", checked.text("profile"))
        assertEquals(LoopbackAppRoom.STORED, checked.text("session_id"))
        assertEquals(before + "profiles.configure", gateway.writes)
        val updates = gateway.calls("profiles.configure")
        val key = LoopbackAppRoom.META
        assertEquals(listOf(4, 5), updates.map { it.child("ui_meta_expected_revisions").getInt(key) })
        val mirror = updates.last().child("ui_meta").child(key)
        assertEquals(3, mirror.getInt("version"))
        assertEquals("spring", mirror.text("edition"))
        assertEquals(2, mirror.child("deleted").getInt("name:Old proofs"))
        assertEquals(1, mirror.child("rooms").length())
        val room = mirror.child("rooms").getJSONObject("name:Paper archive")
        assertEquals("mm", room.child("margin").text("unit"))
        assertEquals(listOf("default", "ivy"), room.rows("members").map { it.text("name") })
        assertEquals("teal", room.rows("members").first().text("color"))
        val log = room.rows("log")
        assertEquals(listOf(LoopbackAppRoom.PREVIOUS, ask, LoopbackAppRoom.ANSWER), log.map { it.text("text") })
        assertEquals("ivy", log.last().child("from").text("name"))
        assertEquals(log[1].getString("thread"), log.last().getString("thread"))
        assertFalse(mirror.toString().contains("Rules for this room:"))
        assertFalse(mirror.toString().contains(LoopbackAppRoom.STORED))
        assertFalse(mirror.toString().contains(LoopbackAppRoom.RUNTIME))
        ui.onNodeWithText(LoopbackAppRoom.PRIVATE, substring = true).assertDoesNotExist()
        ui.onNodeWithTag("groups.check").assertDoesNotExist()
    }

    // C28. A display alias must never silently turn into a broadcast. Complete a handle in
    // the actual composer, read its attributed reply, and double-activate Stop on the next turn.
    fun mentionAndStop() {
        openHosted()
        replace(composer, "@Maple Review the print.")
        waitFor(hasText("Use the exact @handle shown in this group."))
        ui.onNode(review).assertIsNotEnabled()
        replace(composer, "")
        ui.onNode(composer).performTextInput("@iv")
        Espresso.closeSoftKeyboard()
        click(hasText("Ivy · @ivy") and hasClickAction())
        waitFor(composer and hasText("@ivy "))
        ui.onNode(composer).performTextInput("Check the blue proof.")
        Espresso.closeSoftKeyboard()
        reviewFor("Ivy · @ivy")
        assertTrue(gateway.writes.isEmpty())
        send()
        waitFor(hasText("Ivy checked the blue proof."))
        waitFor(hasText("Ivy · @ivy"))
        waitFor(composer and isEnabled())
        assertEquals("@ivy Check the blue proof.", gateway.calls("groups.send").single().child("payload").getString("text"))
        assertTrue(gateway.calls("groups.log").any { it.getInt("since_seq") > 0 })
        replace(composer, "@hermes Compare the next sheet.")
        reviewFor("Maple · @hermes")
        send()
        waitFor(hasText("Maple · @hermes Replying"))
        val stop = hasTestTag("groups.stop") and isEnabled()
        waitFor(stop)
        ui.onNode(stop).performSemanticsAction(SemanticsActions.OnClick) { press ->
            press()
            press()
        }
        waitFor(hasText("Stopped."))
        ui.onNodeWithTag("groups.stop").assertDoesNotExist()
        showInfo()
        choose("Activity")
        waitFor(hasText("Maple · @hermes · Stopped"))
        assertEquals(listOf("groups.send", "groups.send", "groups.stop"), gateway.writes)
        assertEquals("@hermes Compare the next sheet.", gateway.calls("groups.send").last().child("payload").getString("text"))
        assertEquals(gateway.roomId, gateway.calls("groups.stop").single().getString("room_id"))
    }

    // C29. Pick the second of two approvals, then let another device settle the remaining one
    // while its review is open. Only the newly loaded bounded discussion can be continued.
    fun approvalAndContinue() {
        openHosted()
        replace(composer, unsent)
        val requests = hasTestTag("groups.requests")
        val decision = hasTestTag("groups.decision")
        ui.onNodeWithText("Read index.txt").assertDoesNotExist()
        click(requests and isEnabled())
        waitFor(inDialog and hasText("Read cover.txt"))
        confirm("Next")
        waitFor(inDialog and hasText("Read index.txt"))
        waitFor(inDialog and hasText("Ivy · @ivy"))
        ui.onNode(decision).assertIsNotEnabled()
        confirm("Allow once")
        waitFor(decision and hasText("Allow once") and isEnabled())
        assertTrue(gateway.writes.isEmpty())
        click(decision)
        waitFor(hasText("Maple · @hermes · Approval required"))
        val approved = gateway.calls("groups.approve").single()
        assertEquals("check-index", approved.getString("task_id"))
        assertEquals("seat-ivy", approved.getString("member_id"))
        assertEquals(8, approved.getInt("execution_generation"))
        assertEquals("permit-index", approved.getString("request_id"))
        assertEquals("once", approved.getString("choice"))
        assertEquals(7, approved.length())
        click(requests and isEnabled())
        waitFor(inDialog and hasText("Read cover.txt"))
        confirm("Deny")
        waitFor(decision and isEnabled())
        gateway.settleElsewhere()
        click(decision)
        waitFor(changed)
        assertEquals(listOf("groups.approve"), gateway.writes)
        click(hasContentDescription("Refresh group") and isEnabled())
        val resume = hasTestTag("groups.continue")
        click(resume and hasText("Continue") and isEnabled())
        waitFor(inDialog and hasText("Continue discussion?"))
        assertEquals(listOf("groups.approve"), gateway.writes)
        confirm("Continue")
        waitFor(hasText("One more proof is ready."))
        waitFor(composer and isEnabled() and hasText(unsent))
        ui.onNode(requests).assertDoesNotExist()
        ui.onNode(resume).assertDoesNotExist()
        ui.onNodeWithText("Read cover.txt").assertDoesNotExist()
        assertEquals(listOf("groups.approve", "groups.continue"), gateway.writes)
        assertEquals("paper-limit", gateway.calls("groups.continue").single().text("discussion_event_id"))
    }

    // C30. Use a four-byte character so a character-count limit cannot pass for a UTF-8 limit.
    fun contextAndLead() {
        openHosted()
        showInfo()
        choose("Edit context")
        val notes = field("Shared notes")
        val save = button("Save context")
        replace(field("Purpose"), "  Review   paper proofs  ")
        replace(notes, "🎨".repeat(1025))
        waitFor(inDialog and hasText("Use up to 4,096 UTF-8 bytes for shared notes."))
        ui.onNode(save).assertIsNotEnabled()
        replace(notes, "🎨".repeat(1024))
        waitFor(save and isEnabled())
        replace(notes, "Use the blue sample.")
        waitFor(button("Automatic"))
        confirm("Lead Bot")
        ui.onNode(save).assertIsNotEnabled()
        confirm("Ivy · @ivy")
        assertTrue(gateway.writes.isEmpty())
        confirm("Save context")
        waitFor(hasText("Group updated."))
        val saved = gateway.calls("groups.context").single()
        assertEquals("Review paper proofs", saved.getString("purpose"))
        assertEquals("Use the blue sample.", saved.getString("notes"))
        assertEquals("lead", saved.getString("routing"))
        assertEquals("seat-ivy", saved.getString("lead_member_id"))
        backToRoom()
        backToList()
        gateway.removeAutomaticRouting()
        openHosted()
        showInfo()
        detail(hasText("Who replies · Lead Bot · Ivy · @ivy")).assertExists()
        choose("Edit context")
        waitFor(field("Purpose") and hasText("Review paper proofs"))
        ui.onNode(notes).assertTextContains("Use the blue sample.")
        ui.onNode(button("Ivy · @ivy")).assertIsSelected()
        ui.onNode(button("Automatic")).assertDoesNotExist()
        ui.onNode(save).assertIsNotEnabled()
        confirm("Cancel")
        assertEquals(listOf("groups.context"), gateway.writes)
    }
}
