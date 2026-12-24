package com.hqbot.android

import android.view.View
import android.widget.TimePicker
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import androidx.test.espresso.UiController
import androidx.test.espresso.ViewAction
import androidx.test.espresso.matcher.RootMatchers
import androidx.test.espresso.matcher.ViewMatchers
import java.time.DayOfWeek
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.time.format.TextStyle
import java.util.Locale
import org.junit.Assert.*

/** W01–W06. Every entry runs in its own signed-in app, with the ordinary Maple conversation underneath. */
internal class HermesJobWorkflows(
    private val ui: ComposeTestRule,
    private val wire: HermesJobGateway,
    private val model: () -> HqModel,
    private val searchPages: (String, String) -> Unit,
    private val restart: () -> Unit,
    private val notifySchedule: () -> Unit,
) {
    private val dialog = hasAnyAncestor(isDialog())
    private val popup = hasAnyAncestor(isPopup())
    private val jobs = hasTestTag("jobs.list")
    private val save = hasTestTag("work.save")
    private val draft = "Keep my gallery measurements here."
    private lateinit var checkChat: () -> Unit

    fun exercise(workflow: HermesJobWorkflows.() -> Unit) {
        val account = ui.runOnIdle { checkNotNull(model().api).accountId }
        val selected = ui.runOnIdle { checkNotNull(model().selected).key }
        val pins = ui.runOnIdle { model().savedPins.toList() }
        replace(hasTestTag("composer"), draft)
        checkChat = {
            ui.runOnIdle {
                val m = model()
                assertEquals(account, m.api?.accountId)
                assertEquals("default", m.api?.profile)
                assertEquals("default", m.selected?.profile)
                assertEquals("room", m.selected?.sid)
                assertEquals(selected, m.selected?.key)
                assertEquals(pins, m.savedPins.toList())
                assertEquals(draft, m.draft().text)
                assertTrue(m.sending.isEmpty())
            }
        }
        conversation()
        workflow()
        returnToChat()
        wire.finish()
    }

    private fun conversation() {
        await(hasText("Saved studio note"))
        await(hasTestTag("composer") and hasText(draft) and isEnabled())
        until { ui.runOnIdle { model().online && model().api?.profiles?.contains("ivy") == true } }
        checkChat()
    }

    private fun returnToChat() {
        wire.verify()
        checkChat()
        Espresso.closeSoftKeyboard()
        tap(hasTestTag("tab-bots"))
        conversation()
    }

    private fun relaunch() {
        returnToChat()
        restart() // GatewayDeviceTest replaces its ViewModelStore, preserving only the account and local storage.
        conversation()
    }

    private fun present(m: SemanticsMatcher) = ui.onAllNodes(m).fetchSemanticsNodes().isNotEmpty()

    private fun until(condition: () -> Boolean) {
        ui.waitUntil(15_000) {
            wire.checkRequests()
            condition()
        }
    }

    private fun await(m: SemanticsMatcher, list: SemanticsMatcher? = null): SemanticsNodeInteraction {
        val target = if (list == null) m else m and hasAnyAncestor(list)
        try {
            until {
                if (present(target)) true
                else if (list == null || !present(list)) false
                else try {
                    ui.onNode(list).performScrollToNode(m)
                    present(target)
                } catch (_: AssertionError) {
                    false // The lazy list can still be showing the previous read or a loading row.
                }
            }
        } catch (e: ComposeTimeoutException) {
            wire.verify()
            throw AssertionError("Missing Hermes Jobs control ${target.description}", e)
        }
        return ui.onNode(target).assertExists()
    }

    private fun row(m: SemanticsMatcher, list: SemanticsMatcher = hasScrollToIndexAction()) = await(m, list)
    private fun row(text: String) = row(hasText(text))
    private fun button(text: String) = hasText(text) and hasClickAction()
    private fun field(label: String) = hasText(label) and hasSetTextAction()
    private fun contains(text: String) = hasText(text, substring = true)
    private fun SemanticsNodeInteraction.activate() = performSemanticsAction(SemanticsActions.OnClick)
    private fun tap(m: SemanticsMatcher) { await(m and hasClickAction() and isEnabled()).activate() }
    private fun tapRow(label: String) { row(button(label) and isEnabled()).performScrollTo().activate() }
    private fun icon(label: String) = tap(hasContentDescription(label))
    private fun back(title: String) = icon("Back from $title")
    private fun choice(label: String) = tap(popup and button(label))

    // A negative assertion in a lazy list must search to its end. Absence from the viewport isn't enough.
    private fun absentInList(m: SemanticsMatcher) {
        val list = ui.onNode(hasScrollToIndexAction()).assertExists()
        try {
            list.performScrollToNode(m)
        } catch (e: AssertionError) {
            if ("No node found that matches" !in e.message.orEmpty()) throw e
            wire.verify()
            return
        }
        fail("Unexpected Hermes Jobs row ${m.description}")
    }

    private fun replace(m: SemanticsMatcher, text: String) {
        await(m and hasSetTextAction() and isEnabled()).performTextReplacement(text)
        Espresso.closeSoftKeyboard()
        if (text.isNotEmpty()) await(m and hasText(text))
    }

    private fun enter(label: String, text: String) {
        await(field(label)).performScrollTo()
        replace(field(label), text)
    }

    private fun formTap(m: SemanticsMatcher) {
        await(m and isEnabled() and hasClickAction()).performScrollTo().activate()
    }

    private fun reviewed(title: String, vararg details: String) {
        await(dialog and hasText(title))
        for (detail in details) await(dialog and contains(detail))
        wire.verify()
        checkChat()
    }

    private fun confirm(label: String, change: String? = null) {
        val control = await(dialog and button(label) and isEnabled())
        if (change != null) wire.expect(change)
        control.activate()
        until { !present(isDialog()) }
        if (change != null) readBack()
    }

    private fun readBack() {
        try {
            until { !present(hasContentDescription("Working")) && wire.readBack() }
        } catch (e: ComposeTimeoutException) {
            wire.verify()
            throw e
        }
        wire.verify()
    }

    private fun notice(text: String) {
        await(hasText(text))
        wire.verify()
        icon("Dismiss notice")
    }

    private fun more(page: String) {
        tap(hasTestTag("tab-more"))
        val directory = hasTestTag("more.directory")
        row(hasTestTag("more-row-$page") and isEnabled(), directory).performScrollTo().activate()
    }

    private fun searchPage(label: String) {
        searchPages(label, label)
        Espresso.closeSoftKeyboard()
    }

    private fun pinnedJobs() {
        tap(hasTestTag("tab-jobs"))
        await(jobs)
        await(hasTestTag("jobs.states") and hasText("All jobs"))
    }

    private fun jobScope(from: String, to: String) {
        tap(hasTestTag("jobs.states"))
        choice("Bots · $from")
        await(hasContentDescription("Back from Bots"))
        tapRow(to)
        val label = if (to == "All Bots") "All jobs" else "All jobs · $to"
        await(hasTestTag("jobs.states") and hasText(label))
        await(jobs)
    }

    private fun jobSearch(text: String) {
        tap(hasTestTag("jobs.search"))
        replace(hasTestTag("work.search"), text)
    }

    private fun filter(label: String, n: Int) {
        tap(hasTestTag("jobs.states"))
        choice("$label ($n)")
        await(hasTestTag("jobs.states") and contains(label))
    }

    private fun refreshJobs(scope: String = "all") {
        val previous = wire.count("jobs:$scope")
        tap(hasTestTag("jobs.states"))
        choice("Refresh Jobs")
        until { wire.count("jobs:$scope") > previous && !present(hasContentDescription("Loading jobs")) }
        wire.verify()
    }

    private fun openJob(name: String, state: String) {
        row(button(name), jobs).performScrollTo().activate()
        await(hasContentDescription("Back from Job"))
        row(state)
        checkChat()
    }

    private fun pauseOrResume(pause: Boolean) {
        val label = if (pause) "Pause" else "Resume"
        tapRow(label)
        if (pause) reviewed("Pause this job?", "Future runs for ivy will pause.")
        else reviewed("Resume this schedule?", "ivy may run", "Charges may apply.")
        confirm(label, if (pause) "pause" else "resume")
        notice(if (pause) "Schedule paused." else "Schedule resumed.")
        row(if (pause) "ivy · Paused" else "ivy · Scheduled")
        assertEquals(!pause, wire.job("ivy", "proof")!!.getBoolean("enabled"))
    }

    private fun runIvy(cancelFirst: Boolean = false) {
        fun review() {
            tapRow("Run now")
            reviewed("Run “Ivy register” now?", "ivy will run this job once.", "Delivery · Run history only",
                "Model and tool charges may apply.")
        }
        review()
        if (cancelFirst) {
            confirm("Cancel")
            wire.verify()
            review()
        }
        confirm("Run now", "trigger")
        notice("Run requested. Check run history for results.")
    }

    /** W01. Identically named schedules share an ID. The choice of Bot must survive each review. */
    fun lifecycle() {
        more("jobs")
        await(jobs)
        jobSearch("not in this catalog")
        row("No matching jobs")
        replace(hasTestTag("work.search"), "PrOoF ReGiStEr")
        filter("All jobs", 2)
        jobScope("All Bots", "ivy")
        openJob("Proof register", "ivy · Scheduled")
        row("Check the copper proofs.")
        pauseOrResume(true)
        back("Job")
        Espresso.closeSoftKeyboard()
        filter("Paused", 1)
        openJob("Proof register", "ivy · Paused")
        pauseOrResume(false)
        row("No runs yet")
        fun deleteReview() {
            tapRow("Delete job")
            reviewed("Delete “Proof register”?", "permanently removes the schedule for ivy", "won’t stop any work")
        }
        deleteReview()
        confirm("Cancel")
        assertNotNull(wire.job("ivy", "proof"))
        deleteReview()
        confirm("Delete job", "delete")
        notice("Job deleted.")
        assertNull(wire.job("ivy", "proof"))
        row("No matching jobs")
        returnToChat()
        searchPage("Jobs")
        await(jobs)
        filter("All jobs", 1)
        row(button("Proof register"), jobs)
        jobScope("All Bots", "ivy")
        row("No scheduled jobs")
        assertEquals("Count the folded paper.", wire.job("default", "proof")!!.getString("prompt"))
    }

    /** W01. A gateway without the combined endpoint still reports its individual read-only Bot. */
    fun restricted() {
        pinnedJobs()
        row(button("Maple register"), jobs)
        row(button("Ivy register"), jobs)
        assertTrue(wire.count("jobs:all") > 0 && wire.count("jobs:ivy") > 0 && wire.count("jobs:default") > 0)
        filter("All jobs", 2)
        jobScope("All Bots", "ivy")
        row("Read-only · ivy")
        filter("All jobs", 1)
        ui.onNodeWithTag("jobs.new").assertDoesNotExist()
        openJob("Ivy register", "ivy · Scheduled")
        row("No runs yet")
        ui.onNodeWithContentDescription("Edit job").assertDoesNotExist()
        absentInList(button("Run now") or button("Pause") or button("Delete job"))
        back("Job")
        jobScope("ivy", "default")
        await(hasTestTag("jobs.new") and isEnabled())
        row(button("Maple register"), jobs)
        absentInList(button("Ivy register"))
    }

    private fun clock(time: LocalTime) = time.format(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT))
    private fun weekday(day: DayOfWeek, style: TextStyle) = day.getDisplayName(style, Locale.getDefault())
    private fun weeklyWords(day: DayOfWeek, time: LocalTime) = "Every ${weekday(day, TextStyle.FULL)} at ${clock(time)}"

    /** Exercise the platform picker itself. No device zone, locale or 12/24-hour setting is modified. */
    private fun changeClock(before: LocalTime, after: LocalTime) {
        formTap(button(clock(before)))
        Espresso.onView(ViewMatchers.isAssignableFrom(TimePicker::class.java)).inRoot(RootMatchers.isDialog())
            .perform(object : ViewAction {
                override fun getConstraints() = ViewMatchers.isAssignableFrom(TimePicker::class.java)
                override fun getDescription() = "Change the reviewed gateway wall time"
                override fun perform(controller: UiController, view: View) {
                    val picker = view as TimePicker
                    assertEquals(before, LocalTime.of(picker.hour, picker.minute))
                    picker.hour = after.hour
                    picker.minute = after.minute
                    controller.loopMainThreadUntilIdle()
                    assertEquals(after, LocalTime.of(picker.hour, picker.minute))
                }
            })
        Espresso.onView(ViewMatchers.withId(android.R.id.button1)).inRoot(RootMatchers.isDialog())
            .perform(object : ViewAction {
                override fun getConstraints() = ViewMatchers.isDisplayed()
                override fun getDescription() = "Confirm the gateway time with the native picker button"
                override fun perform(controller: UiController, view: View) {
                    assertTrue(view.isEnabled && view.isClickable)
                    assertTrue(view.performAccessibilityAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK, null))
                    controller.loopMainThreadUntilIdle()
                }
            })
        await(button(clock(after)))
    }

    private fun weeklyDetails(expected: String) {
        val stored = checkNotNull(wire.job("ivy", "weekly"))
        assertEquals("weekly", stored.getString("id"))
        assertEquals("ivy", stored.getString("profile"))
        assertEquals("Pacific/Kiritimati", stored.getString("timezone"))
        assertEquals("2025-01-01T08:00:00Z", stored.getString("created_at"))
        assertEquals(expected, stored.getJSONObject("schedule").getString("expr"))
        assertTrue(stored.getJSONObject("gateway_options").getBoolean("keep_history"))
        assertEquals("inbox,bot-chat:default", stored.getString("deliver"))
        assertEquals("paper-2", stored.getString("model"))
        assertEquals("studio", stored.getString("provider"))
        assertEquals(listOf("proofs", "lighting"), stored.namesOf("skills"))
        val local = OffsetDateTime.parse(stored.getString("next_run_at")).atZoneSameInstant(ZoneId.systemDefault())
        row(weeklyWords(local.dayOfWeek, local.toLocalTime()))
        row("Gateway zone · Pacific/Kiritimati · Inbox, Bot Chat · default")
        row("Review the copper samples.")
        row("studio · paper-2")
        row("Skills · proofs, lighting")
        row(button("First weekly proof") and contains("Saved before editing"))
    }

    /** W02. Review uses the gateway clock. The list and detail can cross midnight on the phone. */
    fun weekly() {
        pinnedJobs()
        jobScope("All Bots", "ivy")
        await(hasTestTag("jobs.inbox"))
        tap(hasTestTag("jobs.new"))
        await(hasText("Bot · ivy"))
        await(save).assertIsNotEnabled()
        await(hasText("Describe what the job should do."))
        replace(hasTestTag("jobs.name"), "Proof timetable")
        replace(hasTestTag("jobs.prompt"), "Review the copper samples.")
        formTap(button("Repeat"))
        choice("Custom")
        await(hasTestTag("jobs.schedule")).performScrollTo().performTextClearance()
        Espresso.closeSoftKeyboard()
        await(hasText("Enter a schedule of up to 256 characters."))
        await(save).assertIsNotEnabled()
        formTap(button("Repeat"))
        choice("Weekly")
        val monday = button(weekday(DayOfWeek.MONDAY, TextStyle.SHORT))
        val wednesday = button(weekday(DayOfWeek.WEDNESDAY, TextStyle.SHORT))
        await(monday and isSelected()).assertIsNotEnabled()
        formTap(wednesday)
        formTap(monday)
        await(wednesday and isSelected()).assertIsNotEnabled()
        val first = LocalTime.of(23, 45)
        val second = LocalTime.of(6, 35)
        changeClock(LocalTime.of(9, 0), first)
        await(hasText("Unlinked desk") and isOff()).assertIsNotEnabled()
        await(hasText("Set a home channel first."))
        await(hasText("Run history only") and isOn())
        formTap(hasText("Inbox") and isOff())
        formTap(hasText("Maple desk") and isOff())
        await(hasText("Run history only") and isOff())
        formTap(button("Model and skills"))
        enter("Provider", "studio")
        await(hasText("Enter a model or clear the provider."))
        await(save).assertIsNotEnabled()
        formTap(button("Choose model"))
        replace(hasTestTag("jobs.models.search"), "paper-2")
        tap(hasAnyAncestor(hasTestTag("jobs.models.list")) and button("paper-2"))
        await(field("Model") and hasText("paper-2"))
        await(contains("First run · "))
        enter("Skills, separated by commas", "proofs, lighting, proofs")
        back("New job")
        reviewed("Discard changes?")
        confirm("Keep editing")
        await(field("Model") and hasText("paper-2"))
        tap(save)
        reviewed("Schedule this job?", "ivy · Proof timetable",
            weeklyWords(DayOfWeek.WEDNESDAY, first) + " · Gateway time", "Delivery · Inbox, Bot Chat · default")
        assertNull(wire.job("ivy", "weekly"))
        confirm("Schedule", "create")
        notice("Job scheduled for ivy.")
        row(button("Proof timetable"), jobs)
        wire.completeWeeklyRun()
        relaunch()
        pinnedJobs()
        jobScope("All Bots", "ivy")
        openJob("Proof timetable", "ivy · Scheduled")
        weeklyDetails("45 23 * * 3")
        val original = checkNotNull(wire.job("ivy", "weekly"))
        icon("Edit job")
        await(save).assertIsNotEnabled()
        await(button("Repeat") and hasText("Weekly"))
        await(wednesday and isSelected())
        await(field("Model") and hasText("paper-2"))
        await(field("Provider") and hasText("studio"))
        await(hasText("Inbox") and isOn())
        await(hasText("Maple desk") and isOn())
        changeClock(first, second)
        tap(save)
        reviewed("Save this schedule?", "ivy · Proof timetable",
            weeklyWords(DayOfWeek.WEDNESDAY, second) + " · Pacific/Kiritimati", "Delivery · Inbox, Bot Chat · default")
        confirm("Save", "time")
        notice("Job saved.")
        weeklyDetails("35 6 * * 3")
        back("Job")
        refreshJobs("ivy")
        openJob("Proof timetable", "ivy · Scheduled")
        weeklyDetails("35 6 * * 3")
        val edited = checkNotNull(wire.job("ivy", "weekly"))
        assertEquals(original.getString("last_run_at"), edited.getString("last_run_at"))
        assertEquals(original.getInt("revision") + 1, edited.getInt("revision"))
        tapRow("First weekly proof")
        row(hasText("The original copper proof is intact."), hasTestTag("work.result"))
        assertEquals(1, wire.count("messages:ivy:weekly-sample"))
        back("Run result")
        back("Job")
    }

    /** W02. A second client's overlapping rename cannot silently replace a script or its newer interval. */
    fun scriptConflict() {
        pinnedJobs()
        openJob("Ivy register", "ivy · Paused")
        row("Script-only job")
        icon("Edit job")
        await(hasText("This job runs a saved script. Only the name, schedule and delivery can be edited here."))
        ui.onNodeWithTag("jobs.prompt").assertDoesNotExist()
        ui.onNode(button("Model and skills")).assertDoesNotExist()
        await(hasText("Paper archive") and isOn())
        await(hasTestTag("jobs.schedule") and hasText("every 3h"))
        replace(hasTestTag("jobs.name"), "Reviewed register")
        tap(save)
        reviewed("Save this schedule?", "The job will stay paused.", "The saved script will be retained.")
        wire.changeScriptElsewhere()
        confirm("Save") // The fresh per-owner read must stop this write.
        await(hasText("A newer version is available"))
        await(hasText("Saved · Remote register"))
        await(hasText("Yours · Reviewed register"))
        await(save).assertIsNotEnabled()
        formTap(button("Keep my edits"))
        reviewed("Keep your edits to these fields?", "will replace the newer values")
        confirm("Review draft")
        await(hasTestTag("jobs.schedule") and hasText("every 5h"))
        await(hasTestTag("jobs.name") and hasText("Reviewed register"))
        tap(save)
        reviewed("Save this schedule?", "Every 5 hours", "The saved script will be retained.")
        confirm("Save", "rename")
        notice("Job saved.")
        row("Reviewed register")
        row("Every 5 hours")
        back("Job")
        refreshJobs()
        openJob("Reviewed register", "ivy · Paused")
        row("Script-only job")
        val edited = checkNotNull(wire.job("ivy", "proof"))
        assertEquals("fixture-count", edited.getString("script"))
        assertEquals("every 5h", edited.getString("schedule"))
        assertEquals("paper_archive", edited.getString("deliver"))
        assertTrue(edited.getBoolean("no_agent"))
        assertFalse(edited.has("prompt"))
        back("Job")
    }

    /** W02. Both paths pass through Quick Add, its review and the real editor. */
    fun quickCapture(uncertain: Boolean, immediate: Boolean = false) {
        ui.runOnIdle { model().savePageActions(PageActions(true, mapOf(ActionPage.JOBS to PageAction.CREATE))) }
        pinnedJobs()
        val capture = hasTestTag("jobs.capture")
        val words = "Sort the paper weekdays at 8:05"
        replace(capture, words)
        jobSearch("Maple")
        row(button("Maple register"), jobs)
        icon("Cancel search")
        Espresso.closeSoftKeyboard()
        await(capture and hasText(words))
        tap(hasTestTag("jobs.capture.action"))
        await(hasTestTag("jobs.prompt") and hasText("Sort the paper"))
        await(button("Repeat") and hasText("Weekdays"))
        await(button(clock(LocalTime.of(8, 5))))
        if (immediate) {
            formTap(hasText("Run once now") and isOff())
            tap(save)
            reviewed("Schedule and run this job?", "The Bot will run once now")
            confirm("Cancel")
            assertNull(wire.job("default", "capture"))
            tap(save)
            reviewed("Schedule and run this job?", "Delivery · Run history only")
            confirm("Schedule and run", "quick")
            notice("Schedule saved. First run requested.")
            row(button("Sort the paper"), jobs)
            assertEquals("first-run", wire.job("default", "capture")?.getString("last_run_id"))
            return
        }
        tap(save)
        reviewed("Schedule this job?", "default", "Weekdays at", "Delivery · Run history only")
        confirm("Cancel")
        assertNull(wire.job("default", "capture"))
        tap(save)
        reviewed("Schedule this job?", "Delivery · Run history only")
        confirm("Schedule", if (uncertain) "uncertain" else "quick")
        if (uncertain) {
            await(hasText("Check the saved jobs before retrying"))
            await(contains("A second request could create a duplicate."))
            await(hasText("Sort the paper · 5 8 * * 1-5 · Scheduled"))
            await(save).assertIsNotEnabled()
            await(hasTestTag("jobs.prompt") and hasText("Sort the paper"))
            back("New job")
            refreshJobs()
            row(button("Sort the paper"), jobs)
            filter("All jobs", 3)
            assertNotNull(wire.job("default", "capture"))
        } else {
            await(hasText("Job scheduled for default."))
            row(button("Sort the paper"), jobs)
            tap(button("Undo"))
            reviewed("Remove this schedule?", "Undo removes “Sort the paper” only if it hasn’t changed or run.")
            confirm("Undo schedule", "undo")
            notice("Schedule removed.")
            await(capture and hasText(words))
            assertNull(wire.job("default", "capture"))
            refreshJobs()
            filter("All jobs", 2)
            absentInList(button("Sort the paper"))
        }
    }

    /** W03. A blank optional field must be omitted and an example default must not satisfy a required slot. */
    fun template(stale: Boolean) {
        searchPage("Jobs")
        await(jobs)
        await(hasTestTag("jobs.inbox"))
        tap(hasTestTag("jobs.new"))
        formTap(button("Start from a template"))
        choice("Stock digest")
        await(hasContentDescription("Back from Job template"))
        await(hasText("Check Material."))
        await(hasText("Name one material."))
        await(save).assertIsNotEnabled()
        await(field("Notes (optional)"))
        await(button(clock(LocalTime.of(7, 15))))
        await(hasText("Run history only") and isOn())
        await(hasText("Unlinked desk") and isOff()).assertIsNotEnabled()
        enter("Material", "   ")
        await(hasText("Check Material."))
        await(save).assertIsNotEnabled()
        enter("Material", "vellum")
        await(hasText("Check Calendar."))
        await(save).assertIsNotEnabled()
        formTap(button("Calendar") and hasText("Choose…"))
        choice("Weekdays")
        formTap(hasText("Inbox") and isOff())
        tap(save)
        reviewed("Schedule “Stock digest”?", "Bot · default", "Material · vellum", "Calendar · weekdays",
            "Digest time · 07:15", "Destination · inbox")
        ui.onNode(dialog and contains("Notes ·")).assertDoesNotExist()
        val reads = wire.count("templates:default")
        if (stale) {
            wire.reviseTemplate()
            confirm("Schedule")
            await(hasText("This template changed. Reopen the template and review the new choices."))
            assertTrue(wire.count("templates:default") > reads)
            await(save).assertIsNotEnabled()
            await(field("Material") and hasText("vellum"))
            assertNull(wire.job("default", "digest"))
            back("Job template")
            reviewed("Discard changes?")
            confirm("Discard changes")
            back("New job")
            refreshJobs()
            filter("All jobs", 2)
        } else {
            confirm("Schedule", "instantiate")
            notice("Job scheduled for default.")
            assertTrue(wire.count("templates:default") > reads)
            returnToChat()
            pinnedJobs()
            openJob("Stock digest", "default · Scheduled")
            row("Count vellum for the studio.")
            row("Weekdays at " + clock(LocalTime.of(7, 15)))
            row("Gateway zone · UTC · Inbox")
            val saved = checkNotNull(wire.job("default", "digest"))
            assertEquals("15 7 * * 1-5", saved.getJSONObject("schedule").getString("expr"))
            assertEquals("inbox", saved.getString("deliver"))
            back("Job")
        }
    }

    /** W04. A one-off run restores the original pause without a separate resume. */
    fun runPaused() {
        pinnedJobs()
        openJob("Ivy register", "ivy · Paused")
        fun review() {
            tapRow("Run once")
            reviewed("Run “Ivy register” once?", "briefly enable this schedule", "Model and tool charges may apply.")
        }
        review()
        confirm("Cancel")
        wire.verify()
        review()
        confirm("Run once", "trigger")
        notice("Run requested. The schedule is paused or finished.")
        row("ivy · Paused")
        back("Job")
        refreshJobs()
        openJob("Ivy register", "ivy · Paused")
    }

    /** W04. Explicit resume, live transcript, history and explicit pause. */
    fun history() {
        pinnedJobs()
        openJob("Ivy register", "ivy · Paused")
        row(button("Filed proof") and contains("Earlier preview"))
        pauseOrResume(false)
        runIvy(cancelFirst = true)
        row(button("Running")).assertIsNotEnabled()
        row(button("Delete job")).assertIsNotEnabled()
        row(button("Live proof") and contains("Running"))
        absentInList(button("Foreign session") or button("Foreign document"))
        tapRow("Live proof")
        val result = hasTestTag("work.result")
        row(hasText("This job is still running. Refresh for new output."), result)
        row(hasText("Pending proof"), result)
        until { wire.count("messages:ivy:new-proof") > 0 && !present(hasContentDescription("Loading result")) }
        absentInList(button("Draft a follow-up"))
        val before = wire.count("messages:ivy:new-proof")
        wire.finishManualRun()
        icon("Refresh result")
        val transcript = "New result.\n\nSix copper sheets."
        row(hasText(transcript), result)
        assertTrue(wire.count("messages:ivy:new-proof") > before)
        tapRow("Draft a follow-up")
        await(hasTestTag("work.draft") and contains("Ivy register") and contains(transcript))
        checkChat()
        back("Chat draft")
        row(hasText(transcript), result)
        back("Run result")
        icon("Refresh job and runs")
        row("ivy · Scheduled")
        pauseOrResume(true)
        back("Job")
        refreshJobs()
        openJob("Ivy register", "ivy · Paused")
        tapRow("Filed proof")
        row(hasText("Filed result. Four silver sheets."), result)
        assertEquals(1, wire.count("file:ivy"))
        back("Run result")
        val sessions = wire.count("messages:ivy:new-proof")
        tapRow("Live proof")
        row(hasText(transcript), result)
        assertTrue(wire.count("messages:ivy:new-proof") > sessions)
        assertEquals(1, wire.count("file:ivy"))
        back("Run result")
        row("ivy · Paused")
        back("Job")
    }

    private fun badge(count: Int) {
        val description = SemanticsMatcher("$count Jobs requiring attention") { node ->
            val key = SemanticsProperties.StateDescription
            val state = if (key in node.config) node.config[key] else ""
            if (count == 0) !state.contains("attention", ignoreCase = true)
            else state.startsWith("$count ") && state.contains("attention", ignoreCase = true)
        }
        await(hasTestTag("tab-jobs") and description)
    }

    private fun dismissal(visible: Boolean) {
        val tag = hasTestTag("jobs.dismiss.failure")
        val label = if (visible) "Dismiss failure alert" else "Restore failure alert"
        row(tag and button(label) and isEnabled()).performScrollTo().activate()
        row(tag and hasText(if (visible) "Restore failure alert" else "Dismiss failure alert"))
        wire.verify()
    }

    /** W05. Dismissing a run cannot clear the independent overdue condition on the same job. */
    fun overdue() {
        pinnedJobs()
        jobScope("All Bots", "ivy")
        row(button("Ivy register"), jobs)
        badge(0)
        val before = wire.count("jobs:ivy")
        wire.moveIvyDeadline(overdue = true)
        // No chat session or timer. The roster must come from a new owner-scoped read.
        notifySchedule()
        until { wire.count("jobs:ivy") > before && !present(hasContentDescription("Loading jobs")) }
        row(button("Ivy register") and contains("Overdue"), jobs)
        jobScope("ivy", "All Bots")
        row(button("Maple register"), jobs)
        row(button("Ivy register") and contains("Overdue"), jobs)
        filter("Needs attention", 1)
        badge(1)
        openJob("Ivy register", "ivy · Needs attention")
        runIvy()
        row("The first proof failed.")
        row(button("Failed copper proof"))
        dismissal(visible = true)
        row("ivy · Needs attention")
        row("The first proof failed.")
        badge(1)
        back("Job")
        refreshJobs()
        row(button("Ivy register") and contains("Overdue"), jobs)
        badge(1)
        wire.moveIvyDeadline(overdue = false)
        refreshJobs()
        row("No matching jobs")
        badge(0)
        relaunch()
        pinnedJobs()
        row(button("Ivy register"), jobs)
        badge(0)
        openJob("Ivy register", "ivy · Scheduled")
        row("The first proof failed.")
        row(button("Failed copper proof"))
        dismissal(visible = false)
        badge(1)
        dismissal(visible = true)
        badge(0)
        back("Job")
        wire.failAgain()
        refreshJobs()
        row(button("Ivy register") and contains("Last run failed"), jobs)
        badge(1)
        openJob("Ivy register", "ivy · Needs attention")
        row("The second proof failed.")
        row(button("Dismiss failure alert"))
        back("Job")
    }

    /** W05. Same ID and same failed instant. Filtered review, undo and bulk dismissal stay local. */
    fun combinedFailures() {
        pinnedJobs()
        row("Needs attention  2")
        badge(2)
        jobSearch("Ivy register")
        val dismiss = hasTestTag("jobs.dismiss.visible")
        fun review(detail: String) {
            row(dismiss, jobs).performScrollTo().activate()
            reviewed("Dismiss failure alerts?", detail, "Job schedules, history and overdue alerts stay the same.")
        }
        review("this failed run")
        confirm("Cancel")
        badge(2)
        review("this failed run")
        confirm("Dismiss")
        await(hasText("Failure alerts dismissed."))
        badge(1)
        row("Scheduled  1")
        tap(button("Undo"))
        row("Needs attention  1")
        badge(2)
        icon("Cancel search")
        Espresso.closeSoftKeyboard()
        row("Needs attention  2")
        row(button("Quiet register") and contains("Paused"), jobs)
        review("these 2 failed runs")
        confirm("Dismiss")
        notice("Failure alerts dismissed.")
        refreshJobs()
        row("Scheduled  2")
        row("Paused  1")
        badge(0)
        val marks = ui.runOnIdle { model().prefs.namesOf("jobAlertsDismissed") }
        assertEquals(2, marks.distinct().size)
        assertTrue(marks.all { it.matches(Regex("[0-9a-f]{64}")) })
        wire.verify()
    }

    private fun inbox(owner: String, all: Int, unread: Int) {
        await(hasTestTag("inbox.owner") and hasText("Bot · $owner"))
        await(button("All ($all)"))
        await(button("Unread ($unread)"))
        await(hasContentDescription("Refresh Inbox") and isEnabled())
    }

    private fun refreshInbox(owner: String) {
        val previous = wire.count("inbox:$owner")
        icon("Refresh Inbox")
        until { wire.count("inbox:$owner") > previous && present(hasContentDescription("Refresh Inbox") and isEnabled()) }
        wire.verify()
    }

    private fun mark(control: SemanticsMatcher, change: String, message: String) {
        val mark = row(control and hasClickAction() and isEnabled()).performScrollTo()
        wire.expect(change)
        mark.activate()
        readBack()
        notice(message)
    }

    /** W06. Only opening the unread delivery can mark it read. Loading a list or preview cannot. */
    fun inboxReadback() {
        more("inbox")
        inbox("default", 2, 1)
        row(button("Archive register"))
        tap(button("Unread (1)"))
        row(button("Maple register") and contains("Fresh envelope"))
        absentInList(button("Archive register"))
        wire.expect("read")
        tapRow("Maple register")
        row(hasText("Maple filed nine prints."), hasTestTag("work.result"))
        checkChat()
        readBack()
        row(button("Mark as unread"))
        assertFalse(wire.unread("default"))
        assertTrue(wire.unread("ivy"))
        back("Result")
        inbox("default", 2, 0)
        row("You’re caught up")
        tap(button("All (2)"))
        row(hasContentDescription("Mark Maple register as unread"))
        tapRow("Maple register")
        row(hasText("Maple filed nine prints."), hasTestTag("work.result"))
        tapRow("Continue in chat")
        await(hasTestTag("composer") and isEnabled())
        await(hasTestTag("bubble-assistant")).assertIsDisplayed()
        ui.runOnIdle {
            assertEquals("Maple filed nine prints.", model().chat?.rows?.lastOrNull()?.text)
            assertEquals("paper-letter", model().selected?.sid)
            assertEquals("default", model().api?.profile)
            assertTrue(model().draft().empty)
            model().back()
        }
        row(hasText("Maple filed nine prints."), hasTestTag("work.result"))
        checkChat()
        back("Result")
        inbox("default", 2, 0)
        assertEquals(1, wire.count("resume:default"))
        // A new repository cannot render the previous repository's short-lived receipt cache.
        relaunch()
        pinnedJobs()
        tap(hasTestTag("jobs.inbox") and hasText("Inbox"))
        inbox("default", 2, 0)
        mark(hasContentDescription("Mark Maple register as unread"), "unread", "Marked as unread.")
        assertTrue(wire.unread("default"))
        refreshInbox("default")
        inbox("default", 2, 1)
        row(hasContentDescription("Mark Maple register as read"))
        back("Inbox")
        await(hasTestTag("jobs.inbox") and hasText("Inbox (1)"))
        relaunch()
        val reads = wire.count("inbox:default")
        searchPage("Inbox")
        inbox("default", 2, 1)
        assertTrue(wire.count("inbox:default") > reads)
        tap(button("Unread (1)"))
        row(button("Maple register") and contains("Unread"))
        row(hasContentDescription("Mark Maple register as read"))
    }

    /** W06. A mismatched receipt cannot change either owner or hide the result. A later external read can. */
    fun inboxReceipt() {
        searchPage("Inbox")
        inbox("default", 2, 1)
        tap(hasTestTag("inbox.owner"))
        choice("ivy")
        inbox("ivy", 1, 1)
        tap(hasTestTag("inbox.search"))
        replace(hasTestTag("work.search"), "not in this delivery")
        row("No matching results")
        replace(hasTestTag("work.search"), "fresh envelope")
        wire.expect("wrong receipt")
        tapRow("Ivy register")
        val result = hasTestTag("work.result")
        row(hasText("Ivy filed three prints."), result)
        readBack()
        notice("HQ couldn’t confirm the Inbox change. Refresh and check its status before trying again.")
        row(hasText("Ivy filed three prints."), result)
        row(button("Mark as read"))
        assertTrue(wire.unread("ivy") && wire.unread("default"))
        wire.readOnAnotherDevice()
        icon("Refresh delivery")
        row(button("Mark as unread"))
        row(hasText("Ivy filed three prints."), result)
        tapRow("View job")
        row("ivy · Scheduled")
        row("Check the copper proofs.")
        row(button("Envelope run"))
        checkChat()
        back("Job")
        row(hasText("Ivy filed three prints."), result)
        back("Result")
        Espresso.closeSoftKeyboard()
        inbox("ivy", 1, 0)
        await(hasTestTag("work.search") and hasText("fresh envelope"))
        icon("Close search")
        Espresso.closeSoftKeyboard()
        refreshInbox("ivy")
        row(hasContentDescription("Mark Ivy register as unread"))
        tap(hasTestTag("inbox.owner"))
        choice("default")
        inbox("default", 2, 1)
        row(hasContentDescription("Mark Maple register as read"))
        assertTrue(wire.unread("default"))
        assertFalse(wire.unread("ivy"))
    }
}
