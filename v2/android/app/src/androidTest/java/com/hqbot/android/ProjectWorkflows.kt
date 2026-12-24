package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import org.junit.Assert.*

/** Drive Home through visible Compose controls. Model reads check identity and draft isolation. */
internal class ProjectWorkflows(
    private val ui: ComposeTestRule,
    private val model: HqModel,
    private val wire: LoopbackProjects,
) {
    private val dialog = hasAnyAncestor(isDialog())
    private val popup = hasAnyAncestor(isPopup())
    private val composer = hasTestTag("composer") and isEnabled()
    private val settings = "Project settings"
    private val repository = "Repository and branches"
    private val review = "Branch and pull requests"
    private val search = hasContentDescription("Search this project") and hasSetTextAction()
    private val scrollable = SemanticsMatcher.keyIsDefined(SemanticsActions.ScrollBy)
    private val projectList = hasScrollToIndexAction() and !dialog and !popup and hasAnyDescendant(
        hasContentDescription("Refresh project") or hasContentDescription("Actions for Index cards") or
            hasContentDescription("Actions for Cover notes"))
    private val originalDraft = "Keep the gallery sketch on this phone."
    private val original = ui.runOnIdle { checkNotNull(model.selected).key }
    private val owner = ui.runOnIdle { checkNotNull(model.api).accountId }
    private val pins = ui.runOnIdle { model.savedPins.toList() }

    private fun pane(title: String) = hasAnyAncestor(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, title))
    private fun list(title: String) = hasScrollToIndexAction() and pane(title)
    private fun button(label: String) = hasText(label) and hasClickAction() and !hasSetTextAction()
    private fun field(label: String) = hasText(label) and hasSetTextAction()
    private fun present(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    private fun until(condition: () -> Boolean) {
        ui.waitUntil(15_000) {
            wire.checkRequests()
            condition()
        }
    }

    private fun visible(matcher: SemanticsMatcher, list: SemanticsMatcher? = null): SemanticsNodeInteraction {
        val target = if (list == null) matcher else matcher and hasAnyAncestor(list)
        try {
            until {
                if (present(target)) true
                else if (list == null || !present(list)) false
                else try {
                    ui.onNode(list).performScrollToNode(matcher)
                    present(target)
                } catch (e: AssertionError) {
                    if ("No node found that matches" !in e.message.orEmpty()) throw e
                    false // A response may still be replacing a loading item.
                }
            }
        } catch (e: ComposeTimeoutException) {
            wire.verify()
            throw AssertionError("Missing ${wire.scenario} control: ${matcher.description}", e)
        }
        val node = ui.onNode(target)
        if (present(target and hasAnyAncestor(scrollable))) node.performScrollTo()
        return node.assertIsDisplayed()
    }

    private fun absentFrom(list: SemanticsMatcher, matcher: SemanticsMatcher) {
        val directory = ui.onNode(list).assertExists()
        try {
            directory.performScrollToNode(matcher)
            fail("Unexpected project row: ${matcher.description}")
        } catch (e: AssertionError) {
            if ("No node found that matches" !in e.message.orEmpty()) throw e
        }
        wire.verify()
    }

    private fun tap(matcher: SemanticsMatcher, edit: ProjectEdit? = null, list: SemanticsMatcher? = null) {
        val control = visible(matcher and isEnabled() and hasClickAction(), list)
        if (edit != null) wire.expect(edit)
        control.performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun enter(target: SemanticsMatcher, value: String, list: SemanticsMatcher? = null) {
        visible(target and isEnabled(), list).performTextReplacement(value)
        Espresso.closeSoftKeyboard()
        ui.waitForIdle()
    }

    private fun page(matcher: SemanticsMatcher) = visible(matcher, projectList)
    private fun pageTap(matcher: SemanticsMatcher) = tap(matcher, list = projectList)
    private fun choice(label: String, edit: ProjectEdit? = null) = tap(popup and button(label), edit)
    private fun close(title: String) {
        val control = hasContentDescription("Close $title")
        tap(control)
        until { !present(control) }
    }

    private fun decision(title: String, text: String, action: String, edit: ProjectEdit? = null, open: String? = null) {
        // The editor behind this alert can have a button with the same label.
        val alert = hasAnyAncestor(isDialog() and hasAnyDescendant(hasText(title)))
        visible(alert and hasText(text, substring = true))
        wire.verify()
        val control = visible(alert and button(action) and isEnabled())
        if (open != null) wire.openChat(open)
        if (edit != null) wire.expect(edit)
        control.performSemanticsAction(SemanticsActions.OnClick)
        until { !present(dialog and hasText(title)) }
    }

    private fun failure(text: String) {
        visible(dialog and hasText("Couldn’t complete the change"))
        visible(dialog and hasText(text))
        wire.verify()
        tap(dialog and button("OK"))
        until { !present(dialog and hasText(text)) }
    }

    private fun readProject(id: String, open: () -> Unit) {
        val before = wire.count("chats $id")
        open()
        until { wire.count("chats $id") > before && !present(hasContentDescription("Loading project chats")) }
        page(hasContentDescription("Refresh project") and isEnabled())
        wire.verify()
    }

    private fun refresh() = readProject("folio") { pageTap(hasContentDescription("Refresh project")) }

    private fun openSettings(name: String = "Paper atlas") {
        pageTap(hasContentDescription("Actions for $name"))
        choice(settings)
        visible(pane(settings) and hasText(name))
    }

    private fun unchanged() = ui.runOnIdle {
        assertEquals(owner, model.api?.accountId)
        assertEquals(pins, model.savedPins.toList())
        assertEquals(originalDraft, model.drafts[original]?.text)
        assertTrue(model.sending.isEmpty() && model.unconfirmed.isEmpty())
    }

    fun exercise(find: (String, String) -> Unit) {
        enter(composer, originalDraft)
        visible(composer and hasText(originalDraft))
        if (wire.scenario == ProjectCase.OWNERS || wire.scenario == ProjectCase.DIRECTORY) {
            differentOwners(find)
            return
        }
        readProject("folio") {
            if (wire.scenario == ProjectCase.LOOK) {
                find("Paper atlas", "Paper atlas")
                Espresso.closeSoftKeyboard()
            } else {
                tap(hasTestTag("tab-sessions"))
                tap(button("Projects"))
                visible(hasContentDescription("New project"))
                val atlas = button("Paper atlas")
                if (wire.scenario == ProjectCase.PINS) visible(atlas and hasContentDescription("2 chats"))
                tap(atlas)
            }
        }
        visible(search)
        page(hasText("/studio/atlas"))
        if (wire.scenario.coding) {
            page(button("Index cards") and hasText("Ivy · index/tabs") and hasText("Open #42 · Checks passed · +1 −1"))
            page(button("Cover notes") and hasText("Maple · fix/cover") and hasText("Open #41 · Checks failing · +1 −1"))
        }
        when (wire.scenario) {
            ProjectCase.OWNERS, ProjectCase.DIRECTORY -> error("Expected multi-Bot route")
            ProjectCase.DEFAULTS -> defaults()
            ProjectCase.PINS -> pinsAndSearch()
            ProjectCase.LOOK -> look()
            ProjectCase.FOLDERS -> folders()
            ProjectCase.REPOSITORY -> linkRepository()
            ProjectCase.CHECKS -> failedChecks()
            ProjectCase.MERGE -> merge()
            ProjectCase.MARK -> mark()
        }
        unchanged()
        if (wire.scenario !in setOf(ProjectCase.DEFAULTS, ProjectCase.FOLDERS, ProjectCase.CHECKS, ProjectCase.MERGE)) {
            tap(hasTestTag("tab-bots"))
            visible(composer and hasText(originalDraft))
            visible(hasText("Saved studio note"))
            ui.runOnIdle { assertEquals(original, model.selected?.key) }
        }
        unchanged()
        wire.finish()
    }

    private fun differentOwners(find: (String, String) -> Unit) {
        val direct = wire.scenario == ProjectCase.OWNERS
        until { ui.runOnIdle {
            model.threads.any { it.profile == "ivy" && it.sid == "side" && it.cwd == "/nursery/atlas" }
        } }
        if (!direct) {
            tap(hasTestTag("tab-sessions"))
            tap(button("Projects"))
            visible(hasContentDescription("New project"))
        }
        fun verifyFolder(ivy: Boolean) {
            val title = if (ivy) "Orchard atlas" else "Paper atlas"
            val key = "projects.project_sessions " + if (ivy) "ivy" else "default"
            val before = wire.count(key)
            readProject("folio") {
                if (direct) {
                    find(title, "atlas")
                    Espresso.closeSoftKeyboard()
                } else tap(button(title))
            }
            visible(search)
            page(hasText(if (ivy) "/nursery/atlas" else "/studio/atlas"))
            page(button(if (ivy) "Index cards" else "Cover notes"))
            assertTrue(wire.count(key) > before)
            absentFrom(projectList, button(if (ivy) "Cover notes" else "Index cards"))
            unchanged()
        }
        verifyFolder(true)
        if (!direct) tap(hasContentDescription("Back"))
        verifyFolder(false)
        if (!direct) {
            tap(hasContentDescription("Back"))
            verifyFolder(true)
        }
        tap(hasTestTag("tab-bots"))
        visible(composer and hasText(originalDraft))
        ui.runOnIdle { assertEquals(original, model.selected?.key) }
        unchanged()
        wire.finish()
    }

    private fun startChat(bot: String, profile: String, project: String, id: String) {
        val before = wire.count("projects.list")
        tap(hasContentDescription("New chat with $bot"))
        until { wire.count("projects.list") > before && ui.runOnIdle { model.selected?.fresh == true } }
        visible(composer)
        ui.runOnIdle {
            val selected = checkNotNull(model.selected)
            assertEquals(profile, selected.profile)
            assertEquals(project, selected.project)
            assertEquals(id, selected.projectId)
            assertEquals("/studio/atlas", selected.cwd)
            assertTrue(model.draft().empty)
        }
    }

    private fun defaults() {
        openSettings()
        val sheet = pane(settings)
        tap(sheet and button("Default Bot") and hasText("Maple"))
        tap(button("Ivy") and hasText("@ivy"), ProjectEdit.BOT, list("Default Bot"))
        visible(sheet and button("Default Bot") and hasText("Ivy") and isEnabled())
        tap(sheet and button("Model"))
        visible(button("paper-draft") and hasText("Loom"), list("Model"))
        val filter = pane("Model") and field("Search models and providers")
        enter(filter, "hidden")
        visible(hasText("No matching models are available."), list("Model"))
        enter(filter, "")
        tap(button("paper-draft"), ProjectEdit.MODEL, list("Model"))
        visible(sheet and button("Model") and hasText("loom · paper-draft") and isEnabled())

        tap(sheet and button("Reasoning"))
        visible(popup and button("High"))
        wire.changeReasoningElsewhere()
        choice("High")
        failure("This setting changed on another device. Refresh projects and review it again.")
        close(settings)
        refresh()
        openSettings()
        tap(sheet and button("Reasoning") and hasText("Medium"))
        choice("High", ProjectEdit.REASONING)
        visible(sheet and button("Reasoning") and hasText("High") and isEnabled())
        close(settings)
        refresh()
        visible(hasContentDescription("New chat with Ivy") and isEnabled())
        readProject("annex") {
            pageTap(button("Paper atlas"))
            choice("Press annex")
        }
        page(hasText("/studio/atlas/annex"))
        visible(hasContentDescription("New chat with Maple") and isEnabled())
        openSettings("Press annex")
        visible(sheet and button("Model") and hasText("loft · paper-light"))
        visible(sheet and button("Reasoning") and hasText("Low"))
        close(settings)
        readProject("folio") {
            pageTap(button("Press annex"))
            choice("Paper atlas")
        }
        page(hasText("/studio/atlas"))
        ui.runOnIdle {
            val defaults = model.projectIndex.getValue("default").single { it.id == "folio" }
            assertEquals("loom", defaults.provider)
            assertEquals("paper-draft", defaults.model)
            assertEquals("high", defaults.reasoningEffort)
        }
        // Ivy receives the folder. Maple's saved project ID belongs to Maple alone.
        startChat("Ivy", "ivy", "Paper atlas", "")
    }

    private fun pinsAndSearch() {
        fun globalPinsUnchanged() = ui.runOnIdle {
            val twins = model.threads.filter { it.sid == "side" }
            assertEquals(setOf("default", "ivy"), twins.map { it.profile }.toSet())
            assertTrue(twins.none { model.isPinned(it) })
        }
        openSettings()
        val local = pane(settings) and hasText("Pins stay in project")
        tap(local and isOff(), ProjectEdit.LOCAL_PINS)
        visible(local and isOn() and isEnabled())
        close(settings)
        pageTap(hasContentDescription("Actions for Index cards"))
        choice("Pin in project", ProjectEdit.PIN)
        page(button("Index cards") and hasText("Ivy · Pinned here"))
        refresh()
        page(hasText("Pinned · 1"))
        page(button("Cover notes") and hasText("Maple"))
        page(button("Index cards") and hasText("Ivy · Pinned here"))
        globalPinsUnchanged()
        enter(search, "foil & ink")
        page(button("Index cards") and hasText("Ivy · Pinned here · Use foil & ink."))
        absentFrom(projectList, hasText("Annex receipt") or hasText("Annex proof") or hasText("Hidden proof") or
            hasText("Wrong owner") or hasText("Cover notes"))
        tap(hasContentDescription("Clear search"))
        pageTap(hasContentDescription("Actions for Index cards"))
        choice("Unpin from project", ProjectEdit.UNPIN)
        page(button("Index cards") and hasText("Ivy"))
        refresh()
        page(hasText("Active · 2"))
        globalPinsUnchanged()
    }

    private fun look() {
        val originalLook = hasContentDescription("Change icon and color, 🌱 · Blue")
        val tile = hasContentDescription("Change icon and color, Star · Teal · Tile")
        val color = hasTestTag("sessions.projectSettings.color.6") and hasContentDescription("Teal")
        val save = hasTestTag("project.look.save")
        pageTap(originalLook)
        visible(save).assertIsNotEnabled()
        tap(color)
        visible(color and isSelected())
        tap(hasContentDescription("Close icon and color"))
        decision("Discard icon changes?", "Discard icon changes?", "Discard")
        pageTap(originalLook)
        visible(hasTestTag("sessions.projectSettings.color.8")).assertIsSelected()
        tap(color)
        tap(hasTestTag("project.look.style.tile"))
        tap(hasTestTag("project.look.symbol.star.square.fill"))
        tap(hasTestTag("project.look.style.ring"))
        visible(hasContentDescription("Preview, Paper atlas, Star · Teal · Tile"))
        tap(save, ProjectEdit.LOOK)
        page(tile)
        refresh()
        pageTap(tile)
        visible(hasTestTag("project.look.style.tile")).assertIsSelected()
        visible(hasTestTag("project.look.symbol.star.square.fill")).assertIsSelected()
        tap(hasTestTag("project.look.reset"))
        visible(hasContentDescription("Preview, Paper atlas, Default Folder"))
        tap(save, ProjectEdit.RESET)
        val cleared = hasContentDescription("Change icon and color, Default Folder")
        page(cleared)
        refresh()
        page(cleared)
        tap(hasContentDescription("Back"))
        visible(hasTestTag("search-Search pages and settings") and hasText("Paper atlas"))
        Espresso.closeSoftKeyboard()
        if (present(hasContentDescription("Cancel search"))) tap(hasContentDescription("Cancel search"))
    }

    private fun discard(title: String) {
        tap(hasContentDescription("Close $title"))
        decision("Discard changes?", "Your unsaved edits will be lost.", "Discard")
        until { !present(pane(title)) }
    }

    private fun folders() {
        pageTap(hasContentDescription("Folder details"))
        val folders = pane("Folders")
        visible(folders and hasText("Primary folder"))
        tap(folders and button("Add folder"))
        val editor = pane("Add folder")
        val path = editor and field("Gateway folder")
        val link = editor and button("Link folder")
        enter(path, "/studio/../outside")
        visible(editor and hasText("Use an absolute folder path without . or .. segments."))
        visible(link).assertIsNotEnabled()
        enter(path, "/studio/atlas/")
        visible(editor and hasText("This folder is already linked."))
        visible(link).assertIsNotEnabled()
        tap(editor and button("Choose folder"))
        val picker = list("Choose folder")
        visible(button("Proof drawer"), picker)
        absentFrom(picker, button("Notes") or button("Other"))
        tap(button("Proof drawer"), list = picker)
        val chosen = "/studio/atlas/Proof drawer"
        visible(hasText(chosen), picker)
        tap(pane("Choose folder") and button("Use this folder"))
        visible(path and hasText(chosen))
        val label = editor and field("Folder label (optional)")
        enter(label, "Ink trays")
        tap(link)
        decision("Link folder to Paper atlas?", chosen, "Cancel")
        visible(label and hasText("Ink trays"))
        visible(path and hasText(chosen))
        val before = wire.count("chats folio")
        tap(link)
        decision("Link folder to Paper atlas?", chosen, "Link folder", ProjectEdit.FOLDER)
        until { wire.count("chats folio") > before }
        visible(folders and hasText("Ink trays"))
        visible(folders and hasText(chosen))
        tap(folders and button("Make primary"))
        visible(dialog and hasText("Make “Ink trays” primary?"))
        wire.renameElsewhere()
        decision("Make “Ink trays” primary?", "New chats will use $chosen.", "Make primary")
        failure("The project changed. Refresh projects and review the current version.")
        close("Folders")
        refresh()
        page(button("Revised atlas"))
        page(hasText("/studio/atlas"))
        startChat("Maple", "default", "Revised atlas", "folio")
    }

    private fun linkRepository() {
        pageTap(hasContentDescription(repository))
        val directory = list(repository)
        val sheet = pane(repository)
        val link = sheet and button("Link repository")
        visible(link)
        visible(hasText("fix/cover"), directory)
        visible(hasText("1 chat · /studio/atlas/worktrees/ivy"), directory)
        val publicName = field("GitHub repository (optional)")
        enter(publicName, "example//paper-atlas", directory)
        visible(hasText("Use owner/repo or a GitHub link."), directory)
        visible(link).assertIsNotEnabled()
        enter(publicName, "example/paper-atlas", directory)
        tap(link)
        val preview = "Use /studio/atlas for reviews in Paper atlas.\n\nUse example/paper-atlas as the public repository."
        decision("Link repository?", preview, "Cancel")
        visible(publicName and hasText("example/paper-atlas"), directory)
        tap(link)
        decision("Link repository?", preview, "Link", ProjectEdit.REPO)
        visible(hasText("Linked"), directory)
        val update = sheet and button("Update link")
        visible(update).assertIsNotEnabled()
        enter(publicName, "example/paper-proof", directory)
        tap(update)
        visible(dialog and hasText("Update repository link?"))
        wire.relinkElsewhere()
        decision("Update repository link?", "Use example/paper-proof as the public repository.", "Update link")
        failure("The repository link changed. Reopen it and check the current folder.")
        visible(publicName and hasText("example/paper-proof"), directory)
        discard(repository)
        refresh()
        page(button("Linked repository") and hasText("example/print-edition · main"))
    }

    private fun openReview(title: String) {
        pageTap(hasContentDescription("Review branches and pull requests for $title"))
        visible(hasContentDescription("Close $review"))
    }

    private fun reviewRow(matcher: SemanticsMatcher) = visible(matcher, list(review))
    private fun reviewTap(text: String) = tap(button(text), list = list(review))

    private fun acceptDraft(title: String, profile: String, words: String, history: String) {
        val bot = if (profile == "ivy") "Ivy" else "Maple"
        val chat = if (profile == "ivy") "Index cards" else "Cover notes"
        val exact = "Paper atlas · $bot\n$chat\n\n$words\n\n" +
            "Open this chat and put the request in its composer for review. Nothing will be sent."
        visible(dialog and hasText(exact))
        decision(title, words, "Add to chat draft", open = profile)
        visible(composer and hasText(words))
        visible(hasText(history))
        ui.runOnIdle {
            assertEquals(threadKey(profile, "side"), model.selected?.key)
            assertEquals(words, model.draft().text)
            val other = if (profile == "ivy") "default" else "ivy"
            assertTrue(model.drafts[threadKey(other, "side")]?.text.isNullOrEmpty())
        }
        unchanged()
        wire.verify()
    }

    private fun failedChecks() {
        val expanded = SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Expanded")
        page(hasText("Needs you · 1") and expanded)
        page(hasText("Ready for review · 1") and expanded)
        openReview("Cover notes")
        reviewRow(hasText("Darken the cover"))
        reviewRow(hasText("example/paper-atlas · fix/cover → main"))
        reviewTap("1 of 2 checks failing")
        reviewRow(hasText("Ink contrast"))
        reviewRow(hasText("Failed · Caption is too faint."))
        reviewRow(hasText("Maple · Try darker ink."))
        reviewTap("print/cover.txt")
        tap(button("-Pale caption"), list = list("cover.txt"))
        val comment = pane("Comment on line 7") and field("Comment for the Bot")
        enter(comment, "Use a darker ink.")
        tap(button("Review draft"))
        decision("Draft a comment for Maple?", "In `print/cover.txt` original line 7\n\nUse a darker ink.", "Cancel")
        visible(comment and hasText("Use a darker ink."))
        discard("Comment on line 7")
        close("cover.txt")
        reviewTap("Draft a merge request")
        decision("Ask Maple to merge?", "Checks are failing. Review them before requesting a merge.", "Cancel")
        unchanged()
        reviewTap("Draft a request to fix checks")
        acceptDraft("Ask Maple to fix checks?", "default",
            "The checks on pull request #41 are failing. Fix them.", "The cover uses blue ink.")
    }

    private fun merge() {
        openReview("Index cards")
        reviewRow(hasText("Open #42"))
        reviewRow(hasText("Number the tabs"))
        reviewRow(hasText("2 checks passed"))
        absentFrom(list(review), button("Draft a request to fix checks"))
        reviewTap("Draft a merge request")
        decision("Ask Ivy to merge?", "Merge pull request #42.", "Cancel")
        unchanged()
        reviewTap("Draft a merge request")
        acceptDraft("Ask Ivy to merge?", "ivy", "Merge pull request #42.", "The tabs are numbered.")
        tap(hasContentDescription("Back"))
        visible(search)
        page(button("Index cards") and hasText("Checks passed", substring = true))

        // Only a separate, later gateway response can move this chat to Done. Newest sorting
        // makes the project's +merged preference decisive, independently of the stage chips.
        repeat(3) { round ->
            if (round == 2) wire.mergeElsewhere()
            val summaries = wire.count("summary ivy")
            refresh()
            until { wire.count("summary ivy") > summaries }
            if (round < 2) page(button("Index cards") and hasText("Checks passed", substring = true))
        }
        val done = hasText("Done · 1") and SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Collapsed")
        page(done)
        absentFrom(projectList, button("Index cards"))
        pageTap(done)
        page(button("Index cards") and hasText("Merged #42", substring = true))
        page(button("Cover notes") and hasText("Checks failing", substring = true))
        ui.runOnIdle { assertEquals("Merge pull request #42.", model.drafts[threadKey("ivy", "side")]?.text) }
    }

    private fun mark() {
        openReview("Cover notes")
        reviewRow(hasText("Hermes didn’t return review status for this chat. Refresh to try again."))
        absentFrom(list(review), button("Draft a merge request") or button("Mark closed in HQ") or hasText("Open #42"))
        reviewTap("Try again")
        reviewRow(hasText("Open #41"))
        reviewTap("Mark closed in HQ")
        val warning = "It leaves GitHub and the branch unchanged."
        decision("Mark this chat closed?", warning, "Cancel")
        reviewTap("Mark closed in HQ")
        decision("Mark this chat closed?", warning, "Mark closed", ProjectEdit.CLOSE)
        reviewRow(hasText("Closed by you"))
        absentFrom(list(review), button("Draft a merge request") or button("Draft a request to fix checks"))
        reviewTap("Remove closed mark")
        decision("Remove your closed mark?", warning, "Remove mark", ProjectEdit.REOPEN)
        reviewRow(hasText("Open #41"))
        reviewRow(button("Draft a request to fix checks"))
        close(review)
        page(button("Cover notes") and hasText("Open #41", substring = true))
        page(button("Index cards") and hasText("Open #42", substring = true))
    }
}
