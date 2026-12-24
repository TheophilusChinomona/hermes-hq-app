package com.hqbot.android

import com.hqbot.android.work.PlanSnapshot
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.LocalDate

class MoreDirectoryTest {
    @Test fun phoneUsesMobileOrderWithoutDuplicatingSavedPinsOrMovingSetup() {
        val entries = Directory.shown(Engine.HERMES, JSONObject()).filterNot {
            it.id in setOf("unconfirmed", "bots", "sessions")
        }
        val groups = moreSections(entries, true)
        assertEquals(listOf("Marketplace", "Workspace"), groups.keys.take(2))
        assertEquals(listOf("connect-apps", "marketplace"), groups.getValue("Marketplace").map(Place::id))
        assertEquals(listOf("tasks", "kanban", "jobs", "terminal", "files", "artifacts", "pinned", "quick-actions", "review"),
            groups.getValue("Workspace").take(9).map(Place::id))
        val shown = groups.values.flatten()
        assertEquals(entries.filterNot { it.setting || it.id == "settings" }.toSet(), shown.toSet())
        assertEquals(1, shown.count { it.id == "jobs" })
        assertEquals("settings", Directory.search("settings", entries).first().id)
        assertEquals("quick-actions", Directory.search("quick actions", entries).first().id)
        assertEquals("Files & tools", Directory["files"]?.section)
        assertTrue(moreSections(entries, false).getValue("Files & tools").any { it.id == "files" })
    }

    @Test fun unconfirmedComesBeforeTheCatalogAndReadOnlyStillHidesTerminal() {
        val groups = moreSections(Directory.shown(Engine.HERMES, JSONObject().put("showTasks", false))
            .filter { GatewayReads.available(it.id, true) }, true)
        assertEquals("Needs attention", groups.keys.first())
        assertTrue(groups.values.flatten().none { it.id in setOf("tasks", "terminal", "settings") })
    }

    @Test fun openClawCatalogCannotResurrectUnavailablePages() {
        val pages = Directory.shown(Engine.OPENCLAW, JSONObject()).filterNot { it.id == "openclaw:plugins" }
        val sections = moreSections(pages, true)
        assertEquals("openclaw:skills", sections.getValue("Marketplace").single().id)
        assertFalse(sections.values.flatten().any { it.id == "tasks" || it.setting })
        assertTrue(sections.getValue("Workspace").any { it.id == "openclaw:jobs" })
    }

    @Test fun countsOnlyOpenTasksDueOnThisCalendarDayAndHidesEmptyOrDisabledLists() {
        val today = LocalDate.parse("2026-12-21")
        val source = JSONObject("""{"tasks":[
            {"id":"a","due":"2026-12-21"},{"id":"b","due":"2026-12-20"},
            {"id":"c","due":"2026-12-21","status":"done"},{"id":"d","who":"bot","due":"2026-12-21"}
        ]}""")
        assertEquals("2 due today", PlanSnapshot(source).moreCount(today))
        assertEquals("3 open", PlanSnapshot(source).moreCount(today.plusDays(1)))
        assertEquals("", PlanSnapshot(source.put("enabled", false)).moreCount(today))
        assertEquals("", PlanSnapshot(JSONObject("""{"tasks":[]}""")).moreCount(today))
    }
}
