package com.hqbot.android

import com.hqbot.android.work.PlanSnapshot
import java.time.LocalDate
import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class WidgetContentTest {
    private val account = "fictional-gateway"
    private val today = LocalDate.of(2026, 12, 14)
    private val sample = obj("tasks" to JSONArray(listOf(
        obj("id" to "studio-plan", "title" to "Sketch the plan", "who" to "me", "due" to today.toString()),
        obj("id" to "studio-report", "title" to "Send the report", "who" to "me", "due" to today.plusDays(1).toString()),
        obj("id" to "studio-done", "title" to "Finished", "status" to "done", "due" to today.toString())
    )))
    private val selection = WidgetChoice(WidgetKind.Tasks, "today")
    private val prefs = obj(WidgetKind.Tasks.pref to selection.json())

    @Test fun openerContainsNoNamesPathsOrRecordIdsAndOpensTheRightTask() {
        val frame = PlanSnapshot(sample).taskFrame(account, selection, today)
        assertEquals("Sketch the plan", frame.lines.single().label)
        val address = frame.lines.single().link
        assertTrue(address.matches(Regex("[0-9a-f]{64}[.][0-9a-f]{64}")))
        val jump = requireNotNull(WidgetJump.resolve(address, account, prefs))
        assertTrue(jump.matches("studio-plan"))
        assertFalse(jump.matches("studio-report"))
        assertNull(WidgetJump.resolve(frame.link, account, prefs)?.task)
    }

    @Test fun staleOrHiddenTaskViewsCannotRoute() {
        val link = selection.link(account, "studio-plan")
        assertNull(WidgetJump.resolve(link, "other-gateway", prefs))
        assertNull(WidgetJump.resolve(link, account, prefs.copyObject().put("showTasks", false)))
        assertNull(WidgetJump.resolve(link, account, prefs.copyObject().put(GATEWAY_TASKS, false)))
        assertNull(WidgetJump.resolve(link, account, obj()))
        val replacement = WidgetChoice(WidgetKind.Tasks, "today")
        assertNull(WidgetJump.resolve(link, account, obj(WidgetKind.Tasks.pref to replacement.json())))
        assertNull(WidgetJump.resolve(link + ".suffix", account, prefs))
        assertNull(WidgetJump.resolve(selection.link(account) + ".secret", account, prefs))
    }

    @Test fun viewUsesThePlannerAndNeverShowsCompletedTasks() {
        val latest = PlanSnapshot(sample)
        val upcoming = selection.copy(selection = "upcoming")
        assertEquals("Send the report", latest.taskFrame(account, upcoming, today).lines.single().label)
        assertEquals(2, latest.taskFrame(account, selection.copy(selection = "all"), today).lines.size)
        assertTrue(latest.taskFrame(account, selection, today.minusDays(1)).lines.isEmpty())
        val disabled = PlanSnapshot(sample.put("enabled", false))
        assertTrue(runCatching { disabled.taskFrame(account, selection, today) }.isFailure)
    }

    @Test fun tileSelectionRequiresAnExactApprovedSourceAndRejectsTaskRoutes() = runTest {
        val demo = DemoGateway("default", SampleWorkspace(), this) {}
        val selected = homeTiles(demo, obj()).first { it.name == "New leads" }
        val choice = WidgetChoice(WidgetKind.Tile, selected.source)
        val frame = widgetFrame(demo, obj(), choice)
        val local = obj(WidgetKind.Tile.pref to choice.json())
        assertEquals(WidgetKind.Tile, WidgetJump.resolve(frame.link, demo.accountId, local)?.kind)
        assertNull(WidgetJump.resolve(frame.link, "elsewhere", local))
        assertNull(WidgetJump.resolve(choice.link(demo.accountId, "invalid"), demo.accountId, local))
        assertTrue(frame.lines.any { "148" in it.label })
        assertTrue(frame.chart.size > 1)
        assertFalse(frame.link.contains("/Studio"))
        assertTrue(runCatching { widgetFrame(demo, obj(), choice.copy(selection = "a".repeat(64))) }.isFailure)
    }

    @Test fun invalidWidgetPreferencesAndForeignSettingsCannotEnableAPreview() {
        assertNull(WidgetChoice.from(obj("homeTasks" to WidgetChoice(WidgetKind.Tasks, "unexpected").json()), WidgetKind.Tasks))
        assertNull(WidgetChoice.from(obj("homeTile" to WidgetChoice(WidgetKind.Tile, "/Studio/image.png").json()), WidgetKind.Tile))
        assertFalse(exportPreferences(prefs).child("settings").has("homeTasks"))
        val pages = Directory.shown(Engine.HERMES, prefs)
        assertEquals(WIDGET_SETTINGS, searchControls("launcher dashboard", pages, Engine.HERMES).single().key)
        assertTrue(searchControls("launcher dashboard", pages, Engine.OPENCLAW).isEmpty())
    }
}
