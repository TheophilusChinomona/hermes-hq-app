package com.hqbot.android.work

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class WorkDomainTest {
    private val today = LocalDate.parse("2026-03-07")
    private val now = LocalDateTime.of(today, LocalTime.of(13, 0))

    @Test fun quickTasksKeepLiteralNumbersAndUseEditableDates() {
        assertEquals(TaskInput("Call Alex", today.plusDays(1), LocalTime.of(15, 0)),
            parseTaskInput("Call Alex tomorrow at 3", now))
        assertEquals(TaskInput("Water the plants", today.plusDays(1), LocalTime.of(9, 0), "daily"),
            parseTaskInput("Water the plants every day at 9am", now))
        assertEquals(TaskInput("Bring 1/2 gallon of paint"), parseTaskInput("Bring 1/2 gallon of paint", now))
        assertEquals(TaskInput("Review #234 p1"), parseTaskInput("Review #234 p1", now))
        assertEquals(TaskInput("Launch", today.plusWeeks(2)), parseTaskInput("Launch in two weeks", now, goal = true))
        assertEquals(TaskInput("Launch", today.plusDays(1)), parseTaskInput("Launch by tomorrow", now, goal = true))
        assertEquals(TaskInput("tomorrow"), parseTaskInput("tomorrow", now))
    }

    @Test fun allDayDatesAndLocalTimesRespectTheNewDaysOffset() {
        val chicago = ZoneId.of("America/Chicago")
        assertEquals("2026-03-07", dueWire(today, null, chicago))
        assertNull(timeOf("2026-03-07", chicago))
        val local = timeOf("2026-03-07T15:30:00Z", chicago)
        assertEquals(LocalTime.of(9, 30), local)
        assertEquals("2026-03-08T09:30:00-05:00", dueWire(today.plusDays(1), local, chicago))
        assertEquals(today, dayOf("2026-03-08T01:00:00Z", chicago))
        assertEquals(parseMoment("1798000000"), parseMoment("1798000000000"))
    }

    @Test fun todayKeepsOverdueAndWaitingDistinctAndHidesFutureBotWork() {
        fun task(id: String, who: String, status: String, date: LocalDate?) =
            obj("id" to id, "title" to id, "who" to who, "status" to status, "due" to date?.toString())
        val plan = PlanSnapshot(obj("tasks" to array(listOf(
            task("late", "bot", "ready", today.minusDays(1)),
            task("later", "bot", "ready", today.plusDays(2)),
            task("now", "me", "open", today),
            task("answer", "bot", "needs_you", null),
            task("starting", "me", "open", today.plusDays(10)).put("starts", today.plusDays(1).toString()),
            task("work", "bot", "working", today),
            task("finished", "me", "done", null).put("done_at", today.toString())
        ))))
        val groups = plan.groups("today", today = today)
        assertEquals(listOf("Overdue", "Today", "Waiting on you", "Done today"), groups.map { it.name })
        assertEquals(listOf("late", "now", "answer", "finished"), groups.flatMap { it.tasks }.map { it.id })
        assertEquals("starting", plan.groups("upcoming", today = today, selected = today.plusDays(1)).single().tasks.single().id)
    }

    @Test fun nextFromEachListIsBoundedAndSkipsPausedGoals() {
        val tasks = (0..5).map { i -> obj("id" to "t$i", "title" to "Prep $i", "status" to "open", "who" to "me",
            "section" to "studio", "position" to i + 1, "goal" to if (i == 0) "hold" else "go",
            "tags" to array(listOf("studio")), "priority" to i % 2 + 1) }
        val plan = PlanSnapshot(obj("tasks" to array(tasks),
            "goals" to array(listOf(obj("id" to "hold", "status" to "paused", "title" to "Later"))),
            "sections" to array(listOf(obj("id" to "studio", "name" to "Studio", "today" to true)))))
        val next = plan.groups("today", today = today).single()
        assertEquals(listOf("t1", "t2", "t3"), next.tasks.map { it.id })
        assertEquals(2, next.more)
        assertEquals(3, plan.groups("all", filter = TaskFilter("@me", "studio", 1)).single().tasks.size)
        assertEquals("t0", plan.groups("today", query = "later").single().tasks.single().id)
    }

    @Test fun taskChangesRespectCapabilitiesAndClearLinksExplicitly() {
        val old = PlanSnapshot(obj("tasks" to array(emptyList<Any>())))
        val current = PlanSnapshot(old.raw.copyJson().put("fields", true).put("files", true)
            .put("sections", array(listOf<Any>())).put("goals", array(listOf<Any>())))
        val draft = TaskForm("Prepare room", goal = "g", section = "studio", milestone = "m", tags = "one, two, one",
            priority = 1, day = today, alert = 0, steps = listOf(PlanStep("step", "Open blinds")))
        val legacy = draft.wire(old)
        listOf("goal", "section", "starts", "alert", "tags", "priority").forEach { assertFalse(legacy.has(it)) }
        val edited = draft.copy(goal = "").wire(current)
        assertTrue(edited.isNull("milestone") && edited.isNull("goal"))
        assertEquals(listOf("one", "two"), edited.strings("tags"))
        assertEquals(0, edited.getInt("alert"))
        assertNotNull(draft.copy(day = null).validate())
        assertNotNull(draft.copy(steps = listOf(PlanStep(title = " "))).validate())
        assertEquals(setOf("goal", "milestone"), edited.delta(draft.wire(current)).namesList().toSet())
    }

    @Test fun legacyStepNamesDontBlockUnrelatedEditsAndJustMeReassignsSteps() {
        val long = PlanStep("kept", "A".repeat(170), who = "bot")
        val before = TaskForm("Prepare", who = "together", bot = "ivy", steps = listOf(long))
        val edited = before.copy(notes = "Call first")
        assertNull(edited.validate(before))
        assertNotNull(edited.validate())
        assertNotNull(edited.copy(steps = listOf(long.copy(title = "B".repeat(140)))).validate(before))
        val plan = PlanSnapshot(obj("tasks" to array(listOf<Any>())))
        assertEquals(listOf("notes"), edited.wire(plan).delta(before.wire(plan)).namesList())
        val me = edited.withOwner("me", "default")
        assertEquals("me", me.steps.single().who)
        assertTrue(me.wire(plan).isNull("bot"))
    }

    @Test fun simultaneousStepEditsMergeByIdWithoutLosingProgressOrAdditions() {
        val one = PlanStep("1", "Paint", who = "bot")
        val shared = listOf(one)
        val saved = listOf(PlanStep("2", "New"), one.copy(done = true))
        val mine = listOf(one.copy(title = "Paint walls"), PlanStep("3", "Clean"))
        val result = mergeSteps(shared, saved, mine)!!
        assertEquals(listOf("2", "1", "3"), result.map { it.id })
        assertTrue(result[1].done)
        assertEquals("Paint walls", result[1].title)
        val conflict = listOf(one.copy(title = "Paint door", done = true))
        assertNull(mergeSteps(shared, conflict, mine))
        assertEquals(one.copy(title = "Paint walls", done = true), mergeSteps(shared, conflict, mine, true)!!.first())
        assertNull(mergeSteps(shared, saved, emptyList()))
        assertNull(mergeSteps(shared, emptyList(), mine))
        assertEquals(listOf("2"), mergeSteps(shared, saved, emptyList(), true)!!.map { it.id })
    }

    @Test fun measuredProgressWinsOverMilestonesThenTasksAndCanCountDown() {
        val goal = obj("id" to "g", "status" to "active", "due" to today.minusDays(2).toString(),
            "created_at" to today.minusDays(12).toString(),
            "measure" to obj("start" to 12, "now" to 9, "target" to 0, "unit" to "boxes"),
            "milestones" to array(listOf(obj("done" to true), obj("done" to false))))
        val tasks = listOf(obj("status" to "done"))
        val progress = goalProgress(goal, tasks, today)
        assertEquals(0.25, progress.fraction!!, 0.00001)
        assertEquals("2 days late", progress.pace)
        goal.remove("measure")
        assertEquals(0.5, goalProgress(goal, tasks).fraction!!, 0.00001)
        goal.remove("milestones")
        assertEquals(1.0, goalProgress(goal, tasks).fraction!!, 0.00001)
        assertNull(goalProgress(goal, emptyList()).fraction)
        assertNotNull(GoalForm("Goal", measured = true, target = "0").validate())
        assertNotNull(GoalForm("Goal", measured = true, target = "NaN").validate())
    }

    @Test fun goalAndTaskPayloadsPreserveIdentityAndRespectTeamCapability() {
        val draft = GoalForm("Open workshop", lead = "ivy", helpers = listOf("ops"), review = true, reviewDay = 2,
            milestones = listOf(Milestone("keep", "Order paint"), Milestone(title = "Paint walls")))
        assertFalse(draft.wire(teams = false, creating = false).has("lead"))
        val wire = draft.wire(teams = true, creating = true)
        assertEquals("keep", wire.rows("milestones")[0].id)
        assertFalse(wire.rows("milestones")[1].has("id"))
        assertFalse(wire.has("known_to_all"))
        assertEquals(2, wire.getJSONObject("review").getInt("day"))
        assertEquals("08:00", wire.getJSONObject("review").str("time"))
        assertTrue(draft.copy(review = false).wire(true, false).isNull("review"))
        assertNotNull(draft.copy(helpers = listOf("ivy")).validate())
    }

    @Test fun kanbanRecognitionRequiresAnUnambiguousKnownProfile() {
        val people = listOf("ivy" to "Ivy", "ops" to "Research Desk")
        assertEquals(CardInput("Fix login bug", "ivy", 3), parseCardInput("Fix login bug, assign to Ivy, high priority", people))
        assertEquals(CardInput("Build 💻", "ops", 10), parseCardInput("Build 💻, priority 10, assign to Research Desk.", people))
        assertEquals(CardInput("Review", "ivy", 1), parseCardInput("Review assigned to IVY low priority.", people))
        assertEquals(CardInput("Write notes", "ops", 2), parseCardInput("Write notes @ops medium priority", people))
        assertEquals(CardInput("Ship", null, 5), parseCardInput("Ship urgent priority", people))
        listOf("Never queue this, ready", "Message ops@ivy", "Fix login, assign to Unknown", "Review high priority workflows")
            .forEach { assertEquals(CardInput(it), parseCardInput(it, people)) }
        assertEquals(CardInput("Check @ivy"), parseCardInput("Check @ivy", people + ("other" to "Ivy")))
    }

    @Test fun kanbanUndoRefusesActiveChangedLinkedAndAnnotatedCards() {
        val card = obj("id" to "k", "title" to "Studio", "status" to "blocked")
        val detail = obj("task" to card.copyJson())
        assertTrue(canUndoCard(card, detail))
        assertFalse(canUndoCard(card, detail.withChanges(obj("links" to obj("parents" to array(listOf("p")))))))
        for (key in listOf("comments", "runs", "attachments", "link_tasks")) {
            assertFalse(canUndoCard(card, detail.withChanges(obj(key to array(listOf(obj()))))))
        }
        detail.getJSONObject("task").put("title", "Revised")
        assertFalse(canUndoCard(card, detail))
        val active = card.copyJson().put("status", "running")
        assertFalse(canUndoCard(active, obj("task" to active)))
    }

    @Test fun recurrenceIsAnEditableSuggestionAndRejectsAmbiguousTimes() {
        val examples = mapOf("every morning at 8" to "0 8 * * *", "weekdays at 10:20pm" to "20 22 * * 1-5",
            "every weekend at 9" to "0 9 * * 0,6", "EVERY SUNDAY AT 8:30 AM" to "30 8 * * 0",
            "every Thursday at 5 P.M." to "0 17 * * 4", "daily at 12 am" to "0 0 * * *",
            "every evening at 6" to "0 18 * * *", "monthly" to "0 9 1 * *", "every hour" to "0 * * * *",
            "every 15 minutes!" to "*/15 * * * *")
        examples.forEach { (suffix, expression) ->
            assertEquals(JobInput("Summarize 🍀", expression), parseJobInput("Summarize 🍀, $suffix"))
            assertEquals(expression, readSchedule(expression).expression())
        }
        listOf("Send daily at 24:00", "Send weekdays at 8:99", "Send weekly at 18 pm", "every morning",
            "Send every hour at 8", "Send everyday notes", "Schedule every other day").forEach {
            assertEquals(JobInput(it), parseJobInput(it))
        }
        assertEquals(Frequency.CUSTOM, readSchedule("0 12 1 2 *").frequency)
    }

    @Test fun quickDraftsKeepManualChoicesUntilTheRelevantWordsChange() {
        val selected = TaskCapture("Prepare", chosen = TaskInput("Prepare", today, LocalTime.NOON))
        assertEquals(TaskInput("Prepare signs", today, LocalTime.NOON), selected.update("Prepare signs").parsed)
        assertNull(selected.update("Prepare tomorrow").chosen)
        val people = listOf("ivy" to "Ivy", "ops" to "Research")
        val parsed = CardCapture("Check studio drawings, assign to Research, high priority").recognized(people)
        assertEquals(CardCapture("Check studio drawings", owner = "ops", priority = 3), parsed)
        val updated = parsed.copy(priority = 2).update("Check studio plans").recognized(people)
        assertEquals("Medium", cardPriorityName(updated.priority!!))
        assertEquals("ops", updated.owner)
        assertEquals(CardCapture(), updated.update(""))
        val job = JobCapture("Summarize mail every morning at 8", chosen = "0 8 * * 1-5")
        val revised = job.update("Summarize tasks every morning at 8")
        assertEquals("0 8 * * 1-5", revised.schedule)
        assertEquals("0 9 * * *", revised.update("Summarize tasks every morning at 9").schedule)
        assertEquals(JobCapture(), revised.update(""))
        assertNull(revised.copy(literal = true).schedule)
    }

    @Test fun deliveryIsExclusiveWithRunHistoryOnly() {
        assertEquals("inbox", pickDelivery("local", "inbox"))
        assertEquals("inbox,bot-chat:ivy", pickDelivery("inbox", "bot-chat:ivy"))
        assertEquals("local", pickDelivery("bot-chat:ivy,inbox", "local"))
        assertEquals("local", pickDelivery("inbox", "inbox"))
    }

    @Test fun jobEditsDontResetToolsScriptOrModelSettings() {
        val base = obj("id" to "weekly", "no_agent" to true, "name" to "Old", "script" to "studio.py",
            "schedule" to obj("expr" to "0 9 * * 1"), "timezone" to "Europe/Paris", "enabled_toolsets" to array(listOf<Any>()))
        val edit = JobForm.read(base).copy(name = "Changed", prompt = "Ignore", model = "Ignore", provider = "Ignore")
        assertEquals(listOf("name"), edit.fields(base).namesList())
        val active = base.copyJson().put("no_agent", false).put("prompt", "Brief").put("provider", "lab").put("model", "spring")
        val changes = JobForm.read(active).copy(model = "", provider = "").fields(active)
        assertEquals(setOf("model", "provider"), changes.namesList().toSet())
        assertTrue(changes.isNull("model") && changes.isNull("provider"))
        assertFalse(JobForm(prompt = "List plants").fields(null).has("model"))
        assertNotNull(JobForm(prompt = "Authorization: example-value").validate(null))
    }

    @Test fun jobSectionsRespectPauseCompletionAndClaimFreshness() {
        val now = Instant.parse("2026-01-01T12:00:00Z")
        val job = obj("next_run_at" to now.minusSeconds(901).toString())
        assertEquals("Needs attention", job.jobSection(now))
        job.put("latest_execution", obj("status" to "claimed", "claimed_at" to now.minusSeconds(600).toString()))
        assertEquals("Running", job.jobSection(now))
        job.put("last_run_at", now.toString())
        assertFalse(job.isRunning)
        job.put("enabled", false)
        assertEquals("Paused", job.jobSection(now))
        job.put("state", "completed")
        assertEquals("Completed", job.jobSection(now))
    }

    @Test fun templateFieldsHonorPrefillTimeOptionalAndStrictChoices() {
        val template = obj("key" to "brief", "title" to "Brief", "prefill" to obj("city" to "York"),
            "fields" to array(listOf(
                obj("name" to "city", "label" to "City", "default" to "London"),
                obj("name" to "when", "label" to "Time", "type" to "time", "default" to "8:05"),
                obj("name" to "mode", "label" to "Mode", "options" to array(listOf("short", "long")), "strict" to true),
                obj("name" to "note", "label" to "Note", "optional" to true)
            )))
        val initial = templateDefaults(template)
        assertEquals("York", initial["city"])
        assertEquals("08:05", initial["when"])
        assertTrue(runCatching { templateFields(template, initial + ("mode" to "other")) }.isFailure)
        val fields = templateFields(template, initial + ("mode" to "long")).getJSONObject("values")
        assertFalse(fields.has("note"))
        assertEquals("long", fields.str("mode"))
        assertFalse(templateValid(template.copyJson().put("fields", array(template.rows("fields") + template.rows("fields").first()))))
    }

    @Test fun scopeAndIdentifierBoundariesArePreserved() {
        assertEquals("https://example.org/studio", checkedLink("example.org/studio"))
        assertNull(checkedLink("https://name@example.org"))
        assertNull(checkedLink("file:///data"))
        assertFalse(validOwner("all"))
        assertFalse(validOwner("ALL"))
        assertFalse(validJobId("../studio"))
        assertEquals("open%20house%26show", segment("open house&show"))
        assertTrue(runCatching { segment("a/b") }.isFailure)
        assertTrue(sameValue(JSONObject("""{"a":1,"b":true}"""), JSONObject("""{"b":true,"a":1.0}""")))
        assertFalse(masked("Success\nAuthorization: example").contains("example"))
    }
}
