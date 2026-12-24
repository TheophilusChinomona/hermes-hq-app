package com.hqbot.android

import android.view.View
import android.widget.DatePicker
import android.widget.TimePicker
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import androidx.test.espresso.UiController
import androidx.test.espresso.ViewAction
import androidx.test.espresso.action.ViewActions
import androidx.test.espresso.matcher.ViewMatchers
import org.junit.Assert.*
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.time.format.TextStyle
import java.util.Locale

/** Drive the signed-in UI. The only other writer is the fictional second client in LoopbackTasks. */
internal class TaskWorkflows(
    private val ui: ComposeTestRule,
    private val wire: LoopbackTasks,
    private val model: HqModel,
) {
    private val today = wire.today
    private val list = hasTestTag("tasks.list")
    private val dialog = hasAnyAncestor(isDialog())
    private val popup = hasAnyAncestor(isPopup())
    private val clickable = hasClickAction() and isEnabled()
    private val save = hasTestTag("work.save")

    private fun present(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    private fun waitFor(label: String, condition: () -> Boolean) {
        try {
            ui.waitUntil(15_000) {
                wire.checkRequests()
                condition()
            }
        } catch (_: ComposeTimeoutException) {
            wire.checkRequests()
            val labels = ui.onAllNodes(SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsProperties.Text))
                .fetchSemanticsNodes().flatMap { it.config[androidx.compose.ui.semantics.SemanticsProperties.Text] }
                .take(22).joinToString { it.text.take(60) }
            val activity = ui.onAllNodes(hasContentDescription("Working") or hasContentDescription("Loading ", substring = true))
                .fetchSemanticsNodes().flatMap { it.config[androidx.compose.ui.semantics.SemanticsProperties.ContentDescription] }
            throw AssertionError("Planner did not reach $label (${wire.progress()}, activity=$activity). Visible fixture: $labels")
        }
    }

    private fun await(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        waitFor(matcher.description) { present(matcher) }
        return ui.onNode(matcher).assertExists()
    }

    private fun SemanticsNodeInteraction.activate() = performSemanticsAction(SemanticsActions.OnClick)
    private fun see(text: String) = await(hasText(text))
    private fun tap(text: String) { await(hasText(text) and clickable).activate() }
    private fun icon(label: String) { await(hasContentDescription(label) and clickable).activate() }
    private fun tag(name: String) { await(hasTestTag(name) and clickable).activate() }
    private fun form(text: String) { await(hasText(text) and clickable).performScrollTo().activate() }
    private fun back(title: String) = icon("Back from $title")

    private fun enter(target: SemanticsMatcher, text: String) {
        await(target and hasSetTextAction() and isEnabled()).performTextReplacement(text)
        Espresso.closeSoftKeyboard()
        await(target and hasSetTextAction() and hasText(text))
    }

    private fun fill(label: String, text: String) {
        await(hasText(label) and hasSetTextAction()).performScrollTo()
        enter(hasText(label), text)
    }

    private fun choose(label: String) {
        await(popup and hasText(label) and clickable).activate()
        waitFor("closed menu") { !present(isPopup()) }
    }

    private fun choice(name: String, value: String) {
        form(name)
        choose(value)
        await(hasText(name) and hasText(value) and hasClickAction())
    }

    private fun view(name: String) {
        tag("tasks.view")
        choose(name)
        await(hasTestTag("tasks.view") and hasText(name))
    }

    private fun review(title: String) {
        await(dialog and hasText(title))
        wire.verify()
    }

    private fun confirm(label: String) {
        await(dialog and hasText(label) and clickable).activate()
        waitFor("closed review") { !present(isDialog()) }
    }

    private fun notice(text: String, keep: Boolean = false) {
        see(text)
        waitFor("readback after $text") {
            // Synchronize the UI thread before testing a condition that depends on LaunchedEffect.
            !present(hasContentDescription("Working") or hasContentDescription("Loading ", substring = true)) &&
                wire.settled()
        }
        if (!keep) icon("Dismiss notice")
    }

    // Goal details use an untagged WorkList. A single lazy item may contain several groups.
    private fun item(matcher: SemanticsMatcher, parent: SemanticsMatcher = list): SemanticsNodeInteraction {
        val target = hasAnyAncestor(parent) and matcher
        waitFor(matcher.description) {
            if (present(target)) true
            else if (!present(parent)) false
            else try {
                ui.onNode(parent).performScrollToNode(matcher)
                present(target)
            } catch (error: AssertionError) {
                if ("No node found that matches" !in error.message.orEmpty()) throw error
                false
            }
        }
        return ui.onNode(target).assertExists()
    }

    private fun absent(id: String) {
        val tag = hasTestTag("task-row-$id")
        // Reaching the end of the list is essential. An off-screen lazy row isn't proof of absence.
        val directory = await(list)
        try {
            directory.performScrollToNode(tag)
            fail("Unexpected task $id")
        } catch (error: AssertionError) {
            if ("No node found that matches" !in error.message.orEmpty()) throw error
        }
        ui.onNode(tag).assertDoesNotExist()
    }

    private fun open(id: String, title: String) {
        val row = hasTestTag("task-row-$id")
        item(row)
        await((row or hasAnyAncestor(row)) and hasText(title) and clickable).activate()
        await(hasContentDescription("Back from Task"))
        see(title)
    }

    private fun goalItem(text: String) = item(hasText(text), hasScrollToIndexAction())
    private fun goalTap(text: String) { item(hasText(text) and clickable, hasScrollToIndexAction()).activate() }

    private fun select(vararg titles: String) {
        for (title in titles) {
            val box = hasContentDescription("Select $title")
            item(box and isOff()).activate()
            item(box and isOn())
        }
        see("${titles.size} selected")
        tap("Change")
    }

    private fun <T : View> pick(label: String, type: Class<T>, update: (T) -> Unit) {
        await(hasText(label) and clickable).performScrollTo().activate()
        val picker = ViewMatchers.isAssignableFrom(type)
        ui.waitForIdle()
        val dialog = androidx.test.espresso.matcher.RootMatchers.isDialog()
        Espresso.onView(picker).inRoot(dialog).perform(object : ViewAction {
            override fun getConstraints() = picker
            override fun getDescription() = "Choose a planner date or time"
            override fun perform(controller: UiController, view: View) {
                update(checkNotNull(type.cast(view)))
            }
        })
        Espresso.onView(ViewMatchers.withId(android.R.id.button1)).inRoot(dialog).perform(ViewActions.click())
        ui.waitForIdle()
    }

    private fun date(label: String, day: LocalDate) = pick(label, DatePicker::class.java) {
        it.updateDate(day.year, day.monthValue - 1, day.dayOfMonth)
    }

    private fun time(from: String, to: String) {
        val value = LocalTime.parse(to)
        pick(clock(from), TimePicker::class.java) {
            it.hour = value.hour
            it.minute = value.minute
        }
        see(clock(to))
    }

    private fun clock(value: String) = LocalTime.parse(value).format(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT))
    private fun dayLabel(day: LocalDate) = day.format(
        DateTimeFormatter.ofPattern(if (day.year == today.year) "EEE, MMM d" else "MMM d, uuuu"))

    fun captureAndAssign() {
        tag("tasks.new")
        await(save).assertIsNotEnabled()
        fill("Task title", "Review the proof")
        fill("Notes", "Keep a clean margin.")
        wire.createTask("proof", "Review the proof", obj("notes" to "Keep a clean margin.", "due" to today.toString()))
        tag("work.save")
        notice("Added “Review the proof”")
        open("proof", "Review the proof")
        see("Open · Me")
        icon("Edit task")
        choice("Owner", "Me and a Bot")
        choice("Bot", "ivy")
        form("Add step")
        await(save).assertIsNotEnabled()
        fill("Step 1", "Check the fold")
        choice("Who", "ivy")
        wire.assignStep()
        tag("work.save")
        notice("Task saved with ivy.")
        see("Open · With ivy")
        val step = hasContentDescription("Check the fold")
        val check = await(step and isOff()).performScrollTo()
        wire.completeStep()
        check.activate()
        notice("Step updated.")
        await(step and isOn())
        wire.patch("proof", 3, obj("status" to "done"))
        form("Mark done")
        notice("Task completed.")
        see("Done · With ivy")
        see("Activity")
        see("Completed")
        back("Task")
        view("Logbook")
        item(hasText("Today") and !hasClickAction())
        open("proof", "Review the proof")
        wire.patch("proof", 4, obj("status" to "open"))
        form("Reopen")
        notice("Task reopened.")
        see("Reopened")
        back("Task")
        item(hasText("No completed tasks"))
        view("Today")
        tag("tasks.view")
        icon("Pin Tasks")
        await(hasTestTag("tab-tasks"))
        tag("tab-bots")
        await(hasTestTag("composer"))
        tag("tab-tasks")
        open("proof", "Review the proof")
        see("Open · With ivy")
        see("Keep a clean margin.")
        await(step and isOn())
        back("Task")
        await(hasTestTag("tab-tasks")).performTouchInput { longClick() }
        tap("Unpin from tab bar")
        waitFor("original pins") { !present(hasTestTag("tab-tasks")) }
    }

    fun conflictAndCopy() {
        open("folio", "Bind the sample book")
        icon("Edit task")
        fill("Task title", "Bind four books")
        fill("Step 2", "Sew the spine")
        wire.reviseBookElsewhere()
        wire.editBook(stale = true)
        tag("work.save")
        notice("This task changed elsewhere. Check the latest version before saving.")
        see("A newer version is available")
        see("Saved · Bind six books")
        see("Yours · Bind four books")
        await(save).assertIsNotEnabled()
        form("Use latest")
        review("Replace your draft?")
        confirm("Keep editing")
        await(hasTestTag("tasks.new.title") and hasText("Bind four books"))
        form("Keep my edits")
        review("Keep your edits to these fields?")
        confirm("Review draft")
        await(hasText("Notes") and hasText("Use blue thread."))
        await(hasText("Step 1") and hasText("Round corners"))
        await(hasContentDescription("Step 2 complete") and isOn())
        await(hasText("Step 3") and hasText("Sew the spine"))
        wire.verify()
        wire.editBook(stale = false)
        tag("work.save")
        notice("Task saved.")
        see("Bind four books")
        await(hasContentDescription("Trim pages") and isOn())
        form("Duplicate")
        fill("Task title", "Spare book")
        await(hasContentDescription("Step 2 complete") and isOff())
        wire.createTask("copy", "Spare book", obj("notes" to "Use blue thread.", "due" to today.toString()))
        tag("work.save")
        notice("Added “Spare book”")
        back("Task")
        open("copy", "Spare book")
        form("Delete task")
        review("Delete “Spare book”?")
        confirm("Cancel")
        see("Spare book")
        ui.onNodeWithText("Activity").assertDoesNotExist()
        form("Delete task")
        review("Delete “Spare book”?")
        wire.deleteCopy()
        confirm("Delete task")
        notice("Task deleted.")
        absent("copy")
        open("folio", "Bind four books")
        see("Use blue thread.")
        see("Activity")
        see("Checked the page trim")
        see("ivy · Yesterday · " + clock("11:45"))
        await(hasContentDescription("Trim pages") and isOn())
        await(hasContentDescription("Sew the spine") and isOff())
    }

    fun listsAndTriage() {
        view("All lists")
        item(hasContentDescription("Edit Drying rack") and clickable).activate()
        fill("List name", "Exhibit")
        choice("Color", "Teal")
        wire.renameList()
        tag("work.save")
        notice("List saved.")
        item(hasContentDescription("Edit Exhibit") and clickable).activate()
        await(hasText("Color") and hasText("Teal"))
        back("Edit list")
        view("Shelf")
        icon("Filters and options")
        choice("Tag", "ink")
        choice("Priority", "High")
        choice("Sort by", "Manual")
        form("Select tasks")
        absent("sand")
        absent("clay")
        select("Proof red", "Proof gold", "Proof teal")
        choice("Change", "Move to list")
        choice("List", "Exhibit")
        tag("work.save")
        review("Move to list · 3 tasks?")
        for (id in listOf("red", "gold", "teal")) wire.patch(id, 4, obj("section" to "rack"))
        confirm("Apply")
        notice("Changed 3 tasks.")
        item(hasText("No matching tasks"))
        icon("Filters and options")
        form("Clear filters and sort")
        choice("Sort by", "Manual")
        tap("Done")
        item(hasTestTag("task-row-sand"))
        item(hasTestTag("task-row-clay"))
        view("Exhibit")
        val move = item(hasContentDescription("Move Proof teal up") and clickable)
        wire.patch("teal", 5, obj("position" to 15))
        move.activate()
        notice("Task moved.")
        view("All lists")
        item(hasText("Exhibit") and hasText("3 open · 0 done") and clickable).activate()
        // Boundary actions identify the order even when only one large row fits on screen.
        item(hasContentDescription("Move Proof red up")).assertIsNotEnabled()
        item(hasContentDescription("Move Proof teal up")).assertIsEnabled()
        item(hasContentDescription("Move Proof teal down")).assertIsEnabled()
        item(hasContentDescription("Move Proof gold down")).assertIsNotEnabled()
    }

    private fun previewTiming(words: String) {
        enter(hasTestTag("tasks.capture"), words)
        await(hasTestTag("tasks.capture.chip.due") and hasText("Tomorrow · " + clock("15:20")))
        await(hasTestTag("tasks.capture.chip.repeat") and hasText("Weekly") and clickable)
        wire.verify()
    }

    fun timingAndRepeat() {
        view("Inbox")
        previewTiming("Press the covers tomorrow at 3:20pm every week")
        tap("Task details")
        await(hasTestTag("tasks.new.title") and hasText("Press the covers"))
        date("Choose date", today)
        choice("Reminder", "30 minutes before")
        choice("Priority", "High")
        fill("Tags, separated by commas", "print")
        wire.expectTimedTask()
        tag("work.save")
        notice("Added “Press the covers”")
        open("weekly", "Press the covers")
        see("Due Tomorrow · " + clock("15:20"))
        see("Starts Today · Weekly · Reminder 30 min before")
        see("High priority · #print")
        val next = today.plusWeeks(1)
        wire.reschedule("weekly", 1, next, "15:20")
        form("Next week")
        notice("Rescheduled for ${dayLabel(next)}.")
        see("Due ${dayLabel(next)} · ${clock("15:20")}")
        see("Starts Today · Weekly · Reminder 30 min before")
        form("Mark done")
        review("Complete “Press the covers”?")
        confirm("Cancel")
        form("Mark done")
        review("Complete “Press the covers”?")
        wire.patch("weekly", 2, obj("status" to "done"))
        confirm("Mark done")
        notice("Task completed.")
        see("Due ${dayLabel(next.plusWeeks(1))} · ${clock("15:20")}")
        see("Starts ${dayLabel(next)} · Weekly · Reminder 30 min before")
        see("Open · Me")
        back("Task")
        view("Upcoming")
        item(hasTestTag("task-row-weekly"))
    }

    fun stepsBecomeTasks() {
        open("labels", "Exhibition labels")
        fun options() {
            await(hasTestTag("task.step.menu.font") and clickable).performScrollTo().activate()
        }
        options()
        wire.reorderSteps()
        choose("Move up")
        notice("Step moved.")
        options()
        choose("Turn into task")
        review("Turn this step into a task?")
        confirm("Cancel")
        options()
        choose("Turn into task")
        review("Turn this step into a task?")
        wire.promoteStep()
        confirm("Create task")
        notice("Turned step into a task.", keep = true)
        ui.onNodeWithTag("task.step.menu.font").assertDoesNotExist()
        see("Review layout")
        tap("Open task")
        see("Select type")
        see("Open · ivy")
        see("Preparation off for @ivy")
    }

    fun suggestionsAndCapture() {
        icon("Filters and options")
        form("Task settings")
        choice("Tasks from chat", "Ask first")
        choice("Hours between checks", "4")
        time("22:00", "21:15")
        tag("work.save")
        review("Save shared task settings?")
        confirm("Cancel")
        await(hasText("Tasks from chat") and hasText("Ask first"))
        tag("work.save")
        review("Save shared task settings?")
        wire.askFirst()
        confirm("Save to HQ")
        notice("Shared settings saved.")
        icon("Filters and options")
        form("Task settings")
        await(hasText("Tasks from chat") and hasText("Ask first"))
        await(hasText("Hours between checks") and hasText("4"))
        see(clock("21:15"))
        see(clock("08:30"))
        back("Task settings")

        view("Suggestions")
        val mat = "Replace the cutting mat"
        val rail = "Label the drying rail"
        fun dismissMat() {
            item(hasText(mat))
            item(hasText(rail))
            val dismiss = item(hasText("Dismiss") and hasAnySibling(hasText(mat)) and clickable)
            wire.idea("mat", "dismiss")
            dismiss.activate()
            notice("Suggestion dismissed.", keep = true)
            item(hasText(rail))
            ui.onNodeWithText(mat).assertDoesNotExist()
        }
        dismissMat()
        wire.idea("mat", "restore")
        tap("Undo")
        notice("Suggestion restored.")
        dismissMat()
        icon("Dismiss notice")
        val add = item(hasText("Add task") and clickable)
        wire.idea("rail", "add")
        add.activate()
        notice("Task added.")
        item(hasText("Prepare the press"))
        fun reviewStart() {
            item(hasText("Add and let @ivy start") and clickable).activate()
            review("Start this task with @ivy?")
            await(hasText("even during quiet hours", substring = true))
        }
        reviewStart()
        confirm("Cancel")
        reviewStart()
        wire.idea("press", "add", start = true)
        confirm("Add and start")
        notice("Task added. The Bot’s preparation is starting.")
        item(hasText("No suggestions"))
        view("All tasks")
        absent("mat")
        open("rail", rail)
        see("Open · With ivy")
        see("The inks need separate racks.")
        see("Preparation off for @ivy")
        form("Allow preparation")
        review("Allow preparation?")
        await(hasText("21:15–08:30", substring = true) and dialog)
        confirm("Cancel")
        form("Allow preparation")
        review("Allow preparation?")
        wire.allowPreparation(true)
        confirm("Allow preparation")
        notice("Preparation allowed.")
        see("Preparation allowed for @ivy")
        form("Stop preparation")
        review("Stop preparation?")
        wire.allowPreparation(false)
        confirm("Stop preparation")
        notice("Preparation stopped.")
        see("Preparation off for @ivy")
    }

    private fun insertInThread(itemId: String, message: String, previous: String) {
        wire.expectChatReview()
        tag("plan.chat.insert")
        await(hasTestTag("composer") and isEnabled() and hasText(message))
        waitFor("existing Ivy conversation") {
            ui.runOnIdle { model.chat?.rows?.lastOrNull()?.let { it.role == "assistant" && it.text == previous } == true }
        }
        ui.runOnIdle {
            assertEquals("ivy", model.selected?.profile)
            assertEquals(wire.session, model.selected?.sid)
            assertEquals(itemId, model.selected?.planChat?.item)
            assertEquals(message, model.draft().text)
            assertTrue(model.sending.isEmpty())
        }
        wire.verify()
    }

    private fun sendAndReturn(message: String, answer: String) {
        val send = await(hasTestTag("send") and clickable)
        wire.submit(message)
        send.activate()
        waitFor("reply in the item chat") {
            ui.runOnIdle {
                model.chat?.rows?.lastOrNull()?.let { it.role == "assistant" && it.text == answer && !it.partial } == true &&
                    model.chat?.running == false && model.sending.isEmpty() && model.draft().text.isEmpty()
            }
        }
        Espresso.closeSoftKeyboard()
        ui.runOnIdle {
            assertEquals("ivy", model.selected?.profile)
            assertEquals(wire.session, model.selected?.sid)
            model.back()
        }
    }

    fun replyAndReviewFile() {
        val capture = "Save this idea for later"
        enter(hasTestTag("tasks.capture"), capture)
        tap("1 waiting")
        await(hasTestTag("tasks.today.progress") and hasText("0 of 2 done"))
        absent("stamp")
        await(hasTestTag("tasks.capture") and hasText(capture))
        open("wrap", "Wrap the prints")
        see("Linen or cotton?")
        form("Linen")
        val choice = "For “Wrap the prints”, my choice is Linen."
        await(hasTestTag("work.draft") and hasText(choice))
        see("Wrap the prints · @ivy")
        insertInThread("wrap", choice, "Which wrap should I use?")
        val reply = "I will use linen for the prints."
        sendAndReturn(choice, reply)
        see("Open task chat")
        ui.runOnIdle {
            assertEquals("default", model.api?.profile)
            assertEquals("room", model.selected?.sid)
        }
        back("Task")
        await(hasTestTag("tasks.capture") and hasText(capture))
        open("wrap", "Wrap the prints")
        see("wrapping.md")
        ui.onNodeWithText("retired.md").assertDoesNotExist()
        form("View file")
        review("Open file from @ivy?")
        confirm("Cancel")
        form("View file")
        review("Open file from @ivy?")
        wire.openFile()
        confirm("View file")
        await(hasTestTag("viewer"))
        await(hasText("Interleave sheets with tissue.", substring = true))
        tap("Ask for changes")
        await(hasTestTag("work.draft") and hasText("Changes to “Packing guide”: "))
        val request = "Add a diagram of the corners."
        enter(hasTestTag("work.draft"), request)
        insertInThread("wrap", request, reply)
        Espresso.closeSoftKeyboard()
    }

    fun parsedAndLiteral() {
        view("Inbox")
        val words = "Fold cards tomorrow at 3:20pm every week #ink p1"
        // Android currently extracts timing alone. Don't lose the unrecognized words.
        val title = "Fold cards #ink p1"
        previewTiming(words)
        wire.parsed(title)
        await(hasTestTag("tasks.capture")).performImeAction()
        Espresso.closeSoftKeyboard()
        notice("Added “$title”")
        await(hasTestTag("tasks.capture") and hasText(""))
        previewTiming(words)
        tag("tasks.capture.chip.due")
        choose("Keep words in title")
        await(hasTestTag("tasks.capture.chip.due") and hasText("Due date"))
        await(hasTestTag("tasks.capture.chip.repeat") and hasText("Repeat") and clickable)
        await(hasTestTag("tasks.capture") and hasText(words))
        wire.createTask("literal", words)
        tag("tasks.capture.action")
        Espresso.closeSoftKeyboard()
        notice("Added “$words”")
        open("literal", words)
        see("No due date")
        back("Task")
        open("parsed", title)
        see("Due Tomorrow · " + clock("15:20"))
        see("Weekly")
    }

    fun weekAndOverdue() {
        view("Upcoming")
        item(hasContentDescription("Next week") and clickable).activate()
        val day = hasTestTag("tasks.week.${today.plusDays(8)}")
        item(day and hasContentDescription(", 2 tasks", substring = true)).activate()
        item(day and isSelected())
        item(hasTestTag("task-row-silk"))
        item(hasTestTag("task-row-cotton"))
        absent("wool")
        icon("Filters and options")
        choice("Owner", "ivy")
        tap("Done")
        item(day and isSelected() and hasContentDescription(", 1 task", substring = true))
        item(hasTestTag("task-row-silk"))
        absent("cotton")
        absent("wool")
        item(hasContentDescription("Clear owner") and clickable).activate()
        view("Today")
        item(hasText("Overdue"))
        icon("Filters and options")
        form("Select tasks")
        select("Test matte", "Test gloss")
        see("Each task keeps its local time and reminder.")
        val tomorrow = today.plusDays(1)
        date("Today", tomorrow)
        see("Tomorrow")
        tag("work.save")
        review("Reschedule · 2 tasks?")
        wire.reschedule("matte", 4, tomorrow, "10:15")
        wire.reschedule("gloss", 4, tomorrow, "16:45")
        confirm("Apply")
        notice("Changed 2 tasks.")
        item(hasTestTag("task-row-glue"))
        absent("matte")
        absent("gloss")
        view("Upcoming")
        open("matte", "Test matte")
        see("Due Tomorrow · " + clock("10:15"))
        see("Reminder 10 min before")
        back("Task")
        open("gloss", "Test gloss")
        see("Due Tomorrow · " + clock("16:45"))
        see("Reminder 60 min before")
    }

    fun measuredGoal(reopen: () -> Unit) {
        val goal = "Print a pocket atlas"
        view("Goals")
        tag("tasks.new")
        fill("Goal title", goal)
        fill("Why it matters", "Give every visitor a map.")
        form("Track a number")
        await(save).assertIsNotEnabled()
        fill("Unit", "copies")
        fill("Target", "20")
        form("Add milestone")
        fill("Milestone 1", "Proof the paper")
        form("Add milestone")
        fill("Milestone 2", "Bind the copies")
        wire.createGoal()
        tag("work.save")
        notice("Goal added.")
        goalTap(goal)
        goalItem("0% · 0 of 20 copies")
        goalItem("Proof the paper")
        goalTap("Link task")
        enter(hasTestTag("work.search"), "Trim the cover")
        tap("Milestone")
        choose("Bind the copies")
        wire.patch("cover", 4, obj("goal" to "atlas", "milestone" to "stone-1"))
        goalTap("Trim the cover")
        notice("Linked to $goal.")
        tap("Tasks")
        goalItem("Bind the copies")
        goalTap("Trim the cover")
        await(hasText(goal) and hasText("Goal · Bind the copies") and hasClickAction())
        back("Task")
        tap("Details")
        goalTap("Update number")
        fill("Current number", "5")
        wire.updateMeasure()
        tag("work.save")
        notice("Progress saved.")
        goalItem("25% · 5 of 20 copies")
        back("Goal")
        reopen()
        icon("Search goals")
        enter(hasTestTag("work.search"), "no such atlas")
        goalItem("No matching goals")
        enter(hasTestTag("work.search"), "Trim the cover")
        goalTap(goal)
        goalItem("25% · 5 of 20 copies")
        tap("Tasks")
        goalItem("Bind the copies")
        goalItem("Trim the cover")
    }

    fun teamAndPlan(reopenTasks: () -> Unit) {
        val goal = "Bind a field guide"
        val thursday = DayOfWeek.THURSDAY.getDisplayName(TextStyle.FULL, Locale.getDefault())
        view("Goals")
        goalTap(goal)
        goalTap("Choose a lead")
        choice("Lead", "ivy")
        await(hasText("default") and isOff()).performScrollTo().activate()
        await(hasText("default") and isOn())
        form("Weekly check-in")
        choice("Day", thursday)
        time("08:00", "16:45")
        tag("work.save")
        review("Save these goal changes?")
        await(dialog and hasText("ivy can perform weekly check-ins. Model charges may apply."))
        wire.assignTeam()
        confirm("Save goal")
        notice("Goal updated.")
        goalItem("Lead · ivy")
        goalItem("Helpers · default")
        goalItem("Weekly check-in · $thursday at 16:45 on the gateway")
        goalTap("Draft a planning request")
        val message = "Please suggest the next steps for “$goal”. Let me review them before adding tasks.\n\n" +
            "Goal: “$goal”\n(Goal id guide)\nAsk me about any missing context. Propose a plan for review before adding tasks."
        await(hasTestTag("work.draft") and hasText(message))
        see("$goal · @ivy")
        insertInThread("guide", message, "The binding samples are ready.")
        sendAndReturn(message, "The binding plan is ready to review.")
        await(hasContentDescription("Refresh goal") and clickable).activate()
        goalItem("Binding plan")
        goalItem("Milestone · Prepare the binding")
        goalItem("Compare threads · ivy")
        goalTap("Accept")
        review("Accept · Binding plan")
        wire.revisePlanElsewhere()
        confirm("Accept")
        notice("This proposal changed. Refresh before deciding.")
        goalItem("Include a spare length of thread.")
        goalTap("Accept")
        review("Accept · Binding plan")
        wire.plan(accept = true)
        confirm("Accept")
        notice("Proposal updated.")
        tap("Tasks")
        goalItem("Prepare the binding")
        goalItem("Cut the cloth")
        goalTap("Compare threads")
        see("Open · ivy")
        back("Task")
        back("Goal")
        reopenTasks()
        await(hasTestTag("tasks.view"))
        view("Suggestions")
        item(hasText("ivy · Accepted"))
        item(hasText("Undo proposal") and clickable).activate()
        review("Undo proposal · Binding plan")
        wire.plan(accept = false)
        confirm("Undo proposal")
        notice("Proposal updated.")
        item(hasText("No suggestions"))
        view("Goals")
        goalTap(goal)
        goalItem("No plan yet")
        tap("Tasks")
        goalItem("No linked tasks")
        back("Goal")
        view("All tasks")
        item(hasTestTag("task-row-keep"))
        absent("binding-0")
        absent("binding-1")
    }
}
