package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso

/** Real navigation, editors and reviews. The only remote changes here belong to the fictional peer. */
internal class BoardWorkflows(
    private val ui: ComposeTestRule,
    private val wire: LoopbackBoard,
    private val findWorkspace: (String, String) -> Unit,
) {
    private val popup = hasAnyAncestor(isPopup()) and hasClickAction()
    private val dialog = hasAnyAncestor(isDialog())
    private val list = hasScrollToIndexAction()
    private val board = hasTestTag("kanban.board")
    private val newTitle = hasTestTag("kanban.new.title")
    private val saveCard = hasTestTag("kanban.new.add")
    private val capture = hasTestTag("kanban.capture")
    private val pin = hasTestTag("tab-kanban")

    private fun present(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    private fun await(matcher: SemanticsMatcher, inList: Boolean = false): SemanticsNodeInteraction {
        val target = if (inList) matcher and hasAnyAncestor(list) else matcher
        try {
            ui.waitUntil(15_000) {
                wire.checkRequests()
                if (present(target)) true
                else if (!inList || ui.onAllNodes(list).fetchSemanticsNodes().size != 1) false
                else try {
                    ui.onNode(list).performScrollToNode(matcher)
                    present(target)
                } catch (e: AssertionError) {
                    // A refresh can leave the previous list composed until its replacement arrives.
                    if ("No node found that matches" !in e.message.orEmpty()) throw e
                    false
                }
            }
        } catch (_: ComposeTimeoutException) {
            wire.checkRequests()
            val labels = ui.onAllNodes(SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsProperties.Text))
                .fetchSemanticsNodes().flatMap { it.config[androidx.compose.ui.semantics.SemanticsProperties.Text] }
                .take(25).joinToString { it.text.take(54) }
            throw AssertionError("Missing Kanban control ${matcher.description}. Visible fixture: $labels")
        }
        return ui.onNode(target).assertExists()
    }

    private fun item(matcher: SemanticsMatcher) = await(matcher, inList = true)
    private fun button(label: String) = hasText(label) and hasClickAction() and isEnabled()
    private fun field(label: String) = hasSetTextAction() and hasText(label)
    private fun SemanticsNodeInteraction.activate(requests: Int = 0) {
        if (requests > 0) wire.arm(requests)
        performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun tap(label: String) = await(button(label)).activate()
    private fun tag(name: String) = await(hasTestTag(name) and isEnabled()).activate()
    private fun icon(label: String) = await(hasContentDescription(label) and hasClickAction() and isEnabled()).activate()
    private fun enter(matcher: SemanticsMatcher, value: String) {
        await(matcher and isEnabled()).performTextReplacement(value)
        Espresso.closeSoftKeyboard()
        await(matcher and hasText(value))
    }

    private fun review(title: String, detail: String? = null) {
        await(dialog and hasText(title))
        if (detail != null) await(dialog and hasText(detail))
        wire.verify()
    }

    private fun decide(label: String, requests: Int = 0) {
        await(dialog and button(label)).activate(requests)
        ui.waitUntil(15_000) { !present(isDialog()) }
        if (requests == 0) wire.verify()
    }

    private fun notice(text: String, undoUnavailable: Boolean = false) {
        await(hasText(text))
        if (undoUnavailable) ui.onNodeWithText("Undo").assertDoesNotExist()
        wire.verify()
        icon("Dismiss notice")
    }

    private fun menu(label: String) {
        tag("kanban.board")
        await(popup and hasText(label) and isEnabled()).activate()
    }

    private fun selectBoard(from: String, to: String, slug: String) {
        tag("kanban.board")
        await(popup and hasText(from)).assertIsSelected()
        val target = await(popup and hasText(to) and isEnabled()).assertIsNotSelected()
        wire.select(slug)
        target.activate()
        await(board and hasText(to))
    }

    private fun choice(label: String, from: String, to: String) {
        val row = button(label) and hasText(from)
        if (label == "Assign to") await(row).performScrollTo().activate() else item(row).activate()
        await(popup and hasText(from)).assertIsSelected()
        if (label == "Move to") {
            for (locked in listOf("Running", "Scheduled", "Review", "Archived")) {
                ui.onNode(popup and hasText(locked)).assertDoesNotExist()
            }
        }
        await(popup and hasText(to) and isEnabled()).assertIsNotSelected().activate()
    }

    private fun card(id: String, title: String) = await(hasTestTag("kanban.card.$id") and button(title))
    private fun status(stage: String, owner: String) {
        item(hasText("Ink room · $stage · $owner"))
        await(hasContentDescription("Edit card") and isEnabled())
    }

    private fun directoryRow(): SemanticsNodeInteraction {
        tag("tab-more")
        val row = hasTestTag("more-row-kanban")
        await(hasTestTag("more.directory")).performScrollToNode(row)
        return await(row).performScrollTo()
    }

    fun exercise() {
        val draft = "Keep the paper samples together."
        val composer = hasTestTag("composer")
        enter(composer, draft)
        val pinAdded = wire.scenario == BoardCase.LINKS && !present(pin)
        when (wire.scenario) {
            BoardCase.BLOCKED -> {
                // The optional field starts hidden on a new account. Turn it on through Settings.
                findWorkspace("Show Quick Action Field", "Quick Actions by Page")
                await(hasTestTag("setting-pageQuickActions"))
                await(hasText("Show Quick Action Field")).performScrollTo().performClick()
                await(hasTestTag("page.settings.bots"))
                tag("tab-bots")
                await(composer and hasText(draft))
                findWorkspace("Kanban", "Kanban")
            }
            BoardCase.QUEUE -> findWorkspace("Kanban", "Kanban")
            BoardCase.LINKS -> {
                if (pinAdded) {
                    directoryRow().performTouchInput { longClick() }
                    tap("Pin to tab bar")
                }
                tag("tab-kanban")
            }
            else -> directoryRow().activate()
        }
        Espresso.closeSoftKeyboard()
        await(board and hasText("Paper bench"))
        card("proof", "Check paper weight")
        if (wire.scenario != BoardCase.BOARDS) selectBoard("Paper bench", "Ink room", "ink-room")
        when (wire.scenario) {
            BoardCase.BOARDS -> manageBoards()
            BoardCase.QUEUE -> queueCard()
            BoardCase.BLOCKED -> recoverBlockedCreate()
            BoardCase.RECOVER -> recoverAndRetire()
            BoardCase.LINKS -> followDependency()
            BoardCase.EVIDENCE -> evidence()
            BoardCase.ESTIMATE -> estimates()
        }
        wire.finish()
        if (pinAdded) {
            directoryRow().performTouchInput { longClick() }
            tap("Unpin from tab bar")
            ui.waitUntil(15_000) { !present(pin) }
        }
        tag("tab-bots")
        await(composer and hasText(draft) and isEnabled())
        await(hasText("Saved studio note"))
        wire.verify()
    }

    // W07. A shared board is created once, selected after readback and found again by ID.
    private fun manageBoards() {
        menu("New board")
        await(hasTestTag("work.save")).assertIsNotEnabled()
        enter(field("Board name"), "Ink room")
        await(field("Board ID") and hasText("ink-room"))
        tag("work.save")
        review("Create this shared board?")
        decide("Cancel")
        tag("work.save")
        review("Create this shared board?")
        decide("Create board", 1)
        notice("Board created.")
        await(board and hasText("Ink room"))
        selectBoard("Ink room", "Paper bench", "default")
        menu("All boards (2)")
        icon("Search boards")
        enter(hasTestTag("work.search"), "ink-room")
        val match = item(button("Ink room"))
        wire.select("ink-room")
        match.activate()
        await(board and hasText("Ink room"))
        card("proof", "Check the ink proof")
        menu("Manage board")
        await(hasTestTag("work.save")).assertIsNotEnabled()
        enter(field("Board name"), "  Ink proofs  ")
        tag("work.save")
        review("Rename this shared board?", "“Ink room” will appear as “Ink proofs” for everyone.")
        decide("Cancel")
        await(field("Board name") and hasText("  Ink proofs  "))
        tag("work.save")
        review("Rename this shared board?")
        decide("Rename", 1)
        notice("Board renamed.")
        await(board and hasText("Ink proofs"))
        menu("Manage board")
        await(hasText("The board ID stays ink-room."))
        tap("Archive board")
        review("Archive “Ink proofs”?")
        decide("Cancel")
        tap("Archive board")
        review("Archive “Ink proofs”?")
        decide("Archive board", 1)
        notice("Board archived on the gateway.")
        await(board and hasText("Paper bench"))
        card("proof", "Check paper weight")
        tag("kanban.board")
        await(popup and hasText("All boards (1)"))
        await(popup and hasText("Manage board")).activate()
        await(hasText("The default board can be renamed and always stays available."))
        ui.onNodeWithText("Archive board").assertDoesNotExist()
        icon("Back from Manage board")
    }

    // W08. Only explicit queue confirmation can create the card and notify the dispatcher.
    private fun queueCard() {
        tag("kanban.new")
        await(saveCard and hasText("Save task")).assertIsNotEnabled()
        await(hasText("The task stays blocked until you unblock it."))
        enter(newTitle, "Print the sample")
        enter(field("Details"), "Line up both edges.")
        choice("Assign to", "default", "ivy")
        enter(field("Priority"), "-1")
        await(hasText("Enter a whole priority number of zero or more."))
        ui.onNode(saveCard).assertIsNotEnabled()
        enter(field("Priority"), "4")
        enter(field("Skills, separated by commas"), "proofing, folding, proofing")
        await(hasText("Goal mode") and isOff()).performScrollTo().activate()
        await(hasText("Goal mode") and isOn())
        tap("Ready")
        await(hasText("Hermes can start work immediately. Model and tool charges may apply."))
        icon("Back from New card")
        review("Discard changes?")
        decide("Keep editing")
        await(newTitle and hasText("Print the sample"))
        await(saveCard and button("Queue task")).activate()
        review("Queue this task?", "Print the sample on Ink room may start immediately. Model and tool charges may apply.")
        decide("Cancel")
        await(button("Assign to") and hasText("ivy"))
        await(field("Priority") and hasText("4"))
        await(saveCard and button("Queue task")).activate()
        review("Queue this task?")
        decide("Queue task", 2)
        notice("Card saved. Check its status on the board.", undoUnavailable = true)
        card("edition", "Print the sample").activate()
        status("Ready", "ivy")
        item(hasText("edition · Priority 4"))
        item(hasText("Line up both edges."))
        icon("Back from Card")
    }

    // W08. A Triage receipt followed by a refused Blocked move is still one accepted card.
    private fun recoverBlockedCreate() {
        val note = "Check the fold @ivy high priority"
        enter(capture, note)
        await(hasTestTag("kanban.capture.chip.assignee") and hasText("ivy"))
        await(hasTestTag("kanban.capture.chip.priority") and hasText("High"))
        selectBoard("Ink room", "Paper bench", "default")
        await(capture and hasText(""))
        enter(capture, "Leave this on the paper bench")
        selectBoard("Paper bench", "Ink room", "ink-room")
        await(capture and hasText(note)).performClick().performImeAction()
        Espresso.closeSoftKeyboard()
        await(newTitle and hasText("Check the fold"))
        await(button("Assign to") and hasText("ivy"))
        await(field("Priority") and hasText("3"))
        await(saveCard and button("Save task")).activate(2)
        notice("HQ accepted the card but didn’t confirm Blocked. Check the board before continuing.", undoUnavailable = true)
        card("edition", "Check the fold").activate()
        status("Triage", "ivy")
        choice("Move to", "Triage", "Blocked")
        review("Move to Blocked?")
        decide("Move card", 1)
        notice("Moved to Blocked.")
        status("Blocked", "ivy")
        icon("Edit card")
        enter(newTitle, "Check the folded edge")
        wire.changePriorityElsewhere()
        tag("kanban.edit.save")
        notice("This card changed. Refresh to review the current details.")
        await(hasText("Someone changed other fields."))
        await(newTitle and hasText("Check the folded edge"))
        ui.onNodeWithTag("kanban.edit.save").assertIsNotEnabled()
        tap("Keep my edits")
        await(field("Priority") and hasText("5"))
        await(hasTestTag("kanban.edit.save") and isEnabled()).activate(1)
        notice("Card updated.")
        item(hasText("Check the folded edge"))
        item(hasText("edition · Priority 5"))
        icon("Back from Card")
        card("edition", "Check the folded edge")
        await(capture and hasText(""))
        selectBoard("Ink room", "Paper bench", "default")
        await(capture and hasText("Leave this on the paper bench"))
    }

    // W09. Clear the draft once feedback is accepted, even if the following reclaim fails.
    private fun recoverAndRetire() {
        card("proof", "Check the ink proof").activate()
        status("Running", "ivy")
        tap("Comments")
        await(hasText("No comments yet."))
        val comment = field("Comment")
        enter(comment, "Use the blue sample.")
        tap("Details")
        tap("Comments")
        await(comment and hasText("Use the blue sample."))
        await(button("Post comment")).activate(1)
        notice("The comment was declined. Try again.")
        await(comment and hasText("Use the blue sample."))
        tap("Post and Start Over")
        review("Post and start over?")
        decide("Cancel")
        await(comment and hasText("Use the blue sample."))
        tap("Post and Start Over")
        review("Post and start over?")
        decide("Post and Start Over", 2)
        notice("Comment posted. Restart unconfirmed. Check Details before reclaiming the task.")
        await(button("Comments 1"))
        await(comment and hasText(""))
        item(hasText("Use the blue sample.") and !hasSetTextAction())
        await(hasText("Post comment") and hasClickAction()).assertIsNotEnabled()
        tap("Details")
        item(button("Reclaim task")).activate()
        review("Reclaim this task?")
        decide("Reclaim", 1)
        notice("Reclaimed. Check the new status.")
        status("Ready", "ivy")
        choice("Assignee", "ivy", "default")
        review("Assign to default?")
        decide("Assign to default", 1)
        notice("Assignment updated.")
        status("Ready", "default")
        choice("Move to", "Ready", "Done")
        review("Move to Done?", "This can release dependent cards for work.")
        decide("Move card", 1)
        notice("Moved to Done.")
        status("Done", "default")
        item(button("Archive card")).activate()
        review("Archive this card?")
        decide("Archive", 1)
        notice("Card archived.")
        card("offcut", "Discard the offcut").activate()
        status("Done", "default")
        item(button("Delete card")).activate()
        review("Delete “Discard the offcut”?")
        decide("Cancel")
        item(button("Delete card")).activate()
        review("Delete “Discard the offcut”?")
        decide("Delete card", 1)
        notice("Card deleted.")
        await(hasText("No cards yet"))
    }

    private fun openParent() {
        item(button("Prepare the plate") and hasText("Depends on · Running")).activate()
        status("Running", "default")
        item(hasText("Prepare the plate"))
    }

    // W10. Use a pin, combine local filters, then follow the dependency and refresh both sides.
    private fun followDependency() {
        tag("kanban.layout")
        await(button("All 2"))
        await(button("Blocked 1"))
        await(button("Running 1"))
        tag("kanban.assignee")
        await(popup and hasText("All assignees")).assertIsSelected()
        await(popup and hasText("ivy")).activate()
        await(hasTestTag("kanban.assignee") and hasText("ivy"))
        await(button("All 1"))
        await(button("Running 0"))
        icon("Search this board")
        enter(hasTestTag("work.search"), "plate")
        await(hasText("No matching cards"))
        tap("Clear filters")
        await(hasTestTag("kanban.assignee") and hasText("All assignees"))
        await(button("All 2"))
        card("proof", "Check the ink proof").assertTextContains("Waiting on another task").activate()
        status("Blocked", "ivy")
        openParent()
        tap("Runs 1")
        item(hasText("Aligning the plate."))
        item(button("View worker log")).activate(1)
        item(hasText("Checking crop marks."))
        wire.completePlateElsewhere()
        icon("Refresh card")
        status("Done", "default")
        item(hasText("Registration checked."))
        item(hasText("Crop marks aligned.\nPlate released."))
        item(button("Refresh worker log")).activate(1)
        item(hasText("Crop marks aligned.\nPlate released."))
        tap("Activity 2")
        item(hasText("Released the proof."))
        tap("Details")
        item(hasText("Plate aligned."))
        item(button("Check the ink proof") and hasText("Child task · Ready"))
        icon("Back from Card")
        status("Ready", "ivy")
        item(button("Prepare the plate") and hasText("Depends on · Done"))
        icon("Back from Card")
        await(button("Blocked 0"))
        await(button("Running 0"))
        await(button("Ready 1"))
        await(button("Done 1"))
        tap("Blocked 0")
        await(hasText("No cards in Blocked"))
        tap("Show all")
        card("proof", "Check the ink proof")
    }

    // W11. Match the file's own group below the lazy list, never the first identically titled action.
    private fun fileAction(file: BoardDocuments.Sample, label: String, requests: Int = 0) {
        item(hasText(file.name))
        val group = hasAnyAncestor(list) and hasAnyDescendant(hasText(file.name))
        await(button(label) and hasAnyAncestor(group)).activate(requests)
    }

    private fun evidence() {
        val picker = checkNotNull(wire.documents)
        card("proof", "Check the ink proof").activate()
        status("Blocked", "ivy")
        tap("Files")
        item(hasText("No files attached."))

        fun pick(file: BoardDocuments.Sample) {
            val attach = item(button("Attach file"))
            ui.runOnIdle { picker.choose(file) }
            attach.activate()
            review("Attach “${file.name}”?", "This adds ${file.bytes.size} bytes to “Check the ink proof” on the shared gateway.")
        }

        pick(picker.swatch)
        decide("Cancel")
        item(hasText("No files attached."))
        for ((index, file) in listOf(picker.swatch, picker.guide).withIndex()) {
            pick(file)
            decide("Attach file", 1)
            notice("File attached.")
            await(button("Files ${index + 1}"))
            item(hasText(file.name))
        }

        // Reopen from the board. Both previews must use a new detail read and the selected file ID.
        icon("Back from Card")
        card("proof", "Check the ink proof").activate()
        status("Blocked", "ivy")
        tap("Files 2")
        for (file in listOf(picker.guide, picker.swatch)) {
            item(button("Attach file"))
            fileAction(file, "View file", 1)
            await(hasContentDescription("Back from Attachment"))
            await(hasText(file.name))
            await(hasText("${file.bytes.size} bytes"))
            await(button("Save a copy"))
            if (file === picker.guide) await(hasText("Fold along the blue line."))
            if (file === picker.swatch) {
                await(hasTestTag("work.image")).activate()
                await(hasTestTag("viewer.canvas"))
                tag("viewer.close")
                await(hasContentDescription("Back from Attachment"))
            }
            wire.verify()
            icon("Back from Attachment")
        }
        fileAction(picker.swatch, "Remove file")
        review("Remove “swatch.png”?")
        decide("Cancel")
        fileAction(picker.swatch, "Remove file")
        review("Remove “swatch.png”?")
        decide("Remove file", 1)
        notice("File removed.")
        await(button("Files 1"))
        item(hasText("guide.txt"))
        icon("Back from Card")
    }

    // W12. The page locks navigation until a request ends. A foreign receipt must never render.
    private fun estimates() {
        card("proof", "Check the ink proof").activate()
        status("Blocked", "ivy")
        fun request(cancel: Boolean = false) {
            item(button("Estimate effort")).activate()
            review("Request an estimate?", "Hermes will make a model call for this card. Charges may apply.")
            if (cancel) decide("Cancel") else decide("Estimate", 1)
        }
        request(cancel = true)
        request()
        notice("HQ couldn’t confirm the card change. Refresh and check its status before trying again.")
        item(button("Estimate effort"))
        ui.onNodeWithText("About 9900 tokens · Wrong card").assertDoesNotExist()
        request()
        item(hasText("About 2400 tokens · Medium"))
        openParent()
        item(button("Estimate effort"))
        ui.onNodeWithText("About 2400 tokens · Medium").assertDoesNotExist()
        request()
        item(hasText("About 600 tokens · Small"))
        icon("Back from Card")
        status("Blocked", "ivy")
        item(button("Estimate effort"))
        ui.onNodeWithText("About 600 tokens · Small").assertDoesNotExist()
        icon("Back from Card")
    }
}
