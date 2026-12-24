package com.hqbot.android

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SettingsOrganizationTests {
    @Test fun settingsStartsWithTheActiveGatewayAndTabControlsAndShowsEachAvailablePageOnce() {
        for (engine in Engine.entries) {
            val available = Directory.shown(engine, JSONObject())
            val sections = settingsSections(available, engine)
            assertEquals(listOf("", "App preferences", "Bots & Channels"), sections.keys.take(3))
            assertEquals(listOf("gateway", "edit-tabs"), sections.getValue("").map { it.id })
            assertEquals(listOf("appearance", "chat", "notifications", "sounds", "device-access"),
                sections.getValue("App preferences").map { it.id })
            val all = sections.values.flatten()
            assertEquals(available.filter { it.setting }.toSet(), all.toSet())
            assertEquals(all.distinctBy { it.id }.size, all.size)
            assertEquals("about", all.last().id)
            if (engine == Engine.OPENCLAW) {
                assertEquals("models", sections.getValue("Agent Settings").first().id)
                assertTrue("openclaw:config" in sections.getValue("Gateway").map { it.id })
                assertFalse("Hermes Agent" in sections)
            } else {
                assertEquals(listOf("models", "providers", "billing"),
                    sections.getValue("Models & Providers").map { it.id })
                assertFalse(all.any { it.id.startsWith("openclaw:") })
            }
        }
    }

    @Test fun settingsRespectsTheConnectedGatewayAndPreservesPreviouslySavedBotPins() {
        val subset = listOf("gateway", "profiles", "appearance", "capabilities").map { Directory[it]!! }
        val sections = settingsSections(subset + subset, Engine.HERMES)
        assertEquals(subset.toSet(), sections.values.flatten().toSet())
        assertEquals(listOf("profiles", "capabilities", "more"),
            Directory.visible(listOf("profiles", "capabilities"), subset))
        assertTrue(sections.values.none { it.isEmpty() })
        assertEquals("appearance", Directory.search("dark mode", subset, true).first().id)
    }

    @Test fun configurationStaysUnderSettings() {
        val registry = Directory.entries
        assertEquals(registry.size, registry.map { it.id }.distinct().size)
        for (page in registry.filter { it.setting }) {
            assertEquals(listOf("more", "settings", page.id), Directory.path(page))
            assertFalse(page.pinnable)
        }
        assertEquals(listOf("more", "tasks"), Directory.path(Directory["tasks"]!!))
        assertEquals(listOf("more", "settings", "workspace"), Directory.path(Directory["workspace"]!!))
    }
    @Test fun defaultLayoutAndLimits() {
        val pages = Directory.shown(Engine.HERMES, JSONObject())
        assertEquals(listOf("bots", "sessions", "jobs", "more"), Directory.visible(Directory.defaults, pages))
        val pins = listOf("tasks", "settings", "more", "tasks", "usage", "files", "jobs", "bots")
        assertEquals(listOf("tasks", "usage", "files", "jobs", "more"), Directory.visible(pins, pages))
        assertThrows(IllegalArgumentException::class.java) { Directory.layout(pins, pins, listOf("settings")) }
        assertThrows(IllegalArgumentException::class.java) { Directory.layout(pins, pins, emptyList()) }
    }
}

class MoreSearchTests {
    @Test fun favoritesAndAliasesKeepOneHomeAndOnePin() {
        val pages = Directory.shown(Engine.HERMES, obj())
        val pin = Directory.visible(listOf("favorites", "quick-actions", "bots"), pages)
        assertEquals(listOf("quick-actions", "bots", "more"), pin)
        for (term in listOf("Quick Actions", "Favorites")) {
            val page = Directory.search(term, pages).first()
            assertEquals("quick-actions", page.id)
            assertEquals(2, Directory.path(page).size)
        }
        val billing = Directory.search("allowance", pages, true).single()
        assertEquals(listOf("more", "settings", "billing"), Directory.path(billing))
        assertFalse(billing.pinnable)
        assertTrue(Directory.search("billing", Directory.shown(Engine.OPENCLAW, obj())).isEmpty())
    }

    @Test fun pinAndSearchReachSameTasksDestination() {
        val available = Directory.shown(Engine.HERMES, JSONObject())
        val pins = Directory.layout(Directory.defaults, Directory.defaults, listOf("bots", "tasks", "sessions", "files"))
        val direct = Navigation().select("tasks")
        val found = Directory.search("todos", available).single()
        assertEquals(found.id, direct.page)
        assertTrue(found.id in Directory.visible(pins, available))
        val searched = Navigation().select("more").direct(found.id)
        assertEquals(direct.page, searched.page)
        assertEquals("more", searched.back().page)
        assertEquals("bots", searched.back().back().page)
    }
    @Test fun unavailablePinsSurviveUntilRestored() {
        val saved = listOf("tasks", "bots", "jobs")
        val hidden = Directory.shown(Engine.HERMES, obj("showTasks" to false))
        assertFalse(Directory.search("todos", hidden).any { it.id == "tasks" })
        val shown = Directory.visible(saved, hidden)
        assertEquals(listOf("bots", "jobs", "more"), shown)
        val edit = Directory.layout(saved, shown, listOf("jobs", "bots"))
        assertEquals(listOf("tasks", "jobs", "bots"), edit)
        assertEquals(edit + "more", Directory.visible(edit, Directory.shown(Engine.HERMES, JSONObject())))
    }
}

class OpenClawSearchTests {
    @Test fun nativeSearchVocabularyStaysOnTheSelectedGateway() {
        val claw = Directory.shown(Engine.OPENCLAW, JSONObject())
        val hermes = Directory.shown(Engine.HERMES, JSONObject())
        val terms = mapOf("OpenClaw firecrawl" to "search", "OpenClaw WhatsApp" to "channels",
            "OpenClaw bootstrap" to "files", "OpenClaw tail" to "status", "OpenClaw setup code" to "devices",
            "OpenClaw localhost" to "portals", "OpenClaw runtime" to "about", "Search memory" to "memory",
            "Memory settings and search" to "memory", "Provider usage" to "activity", "Model Providers" to "models",
            "Terminal, Browser & Desktop" to "live", "Exec Approvals & Grants" to "approvals",
            "Profile, GitHub & Artifacts" to "profile", "Meetings & Logbook" to "meetings",
            "Status, Updates & Logs" to "status", "Skills, Workshop & Tools" to "skills")
        for ((term, id) in terms) {
            val page = Directory.search(term, claw).firstOrNull()
            assertEquals(term, Directory.canonical("openclaw:$id"), page?.id)
            if (term.startsWith("OpenClaw")) assertTrue(term, Directory.search(term, hermes).isEmpty())
        }
        assertSame(Directory["models"], Directory["openclaw:models"])
    }

    @Test fun grantedMethodsAndSavedPinsReferToTheSamePages() {
        val active = setOf("memory.search", "usage.status", "models.list", "agents.files.list", "board.get")
        val pages = Directory.shown(Engine.OPENCLAW, obj())
        val pins = listOf("openclaw:memory", "openclaw:activity", "openclaw:files", "openclaw:dashboards")
        val granted = pages.filter { clawAvailable(it.id, active::contains) }
        assertEquals(pins.take(3) + "more", Directory.visible(pins, granted))
        assertFalse(clawAvailable("openclaw:dashboards", active::contains))
        val restored = pages.filter { clawAvailable(it.id, (active + "sessions.list")::contains) }
        assertEquals(pins + "more", Directory.visible(pins, restored))
        for (pin in pins) {
            val page = Directory[pin]!!
            assertEquals(2, Directory.path(page).size)
            assertEquals(pin, Navigation().select(pin).page)
            assertEquals(pin, Directory.search(page.label, restored).first().id)
        }
        assertEquals(listOf("bots", "more"), Directory.visible(pins, pages.filter { clawAvailable(it.id) { false } }))
    }

    @Test fun localOpenClawSettingsRemainSearchableOffline() {
        val offline = Directory.shown(Engine.OPENCLAW, obj()).filter { clawAvailable(it.id) { false } }
        for ((term, key) in listOf("progress pill" to "showTaskProgress", "OpenClaw task progress" to "showTaskProgress",
            "Contour Lines" to "clawLines", "OpenClaw plain background" to "clawLines")) {
            assertEquals(key, searchControls(term, offline, Engine.OPENCLAW).single().key)
            assertTrue(searchControls(term, Directory.shown(Engine.HERMES, obj()), Engine.HERMES).isEmpty())
        }
    }

    @Test fun engineOnlyToolsStayWithOwner() {
        val claw = Directory.shown(Engine.OPENCLAW, JSONObject())
        val hermes = Directory.shown(Engine.HERMES, JSONObject())
        assertFalse(hermes.any { it.id.startsWith("openclaw:") })
        assertFalse(claw.any { it.scope == Scope.HERMES })
        assertEquals("openclaw:workboard", Directory.search("kanban", claw).single().id)
        assertFalse(Directory["openclaw:channels"]!!.pinnable)
        assertEquals("Workspace", Directory["openclaw:workboard"]!!.section)
    }
}

class SidebarGroupingTests {
    @Test fun eachTabRetainsItsOwnDepth() {
        val here = Navigation().push("conversation").push("inspector")
        val more = here.select("more").push("usage")
        assertEquals("inspector", more.select("bots").page)
        assertEquals("conversation", more.select("bots").back().page)
        assertEquals("bots", more.select("bots").select("bots").page)
        assertEquals("usage", more.select("bots").select("more").page)
    }
}

class MoreSearchSettingsTests {
    @Test fun telegramAndPairingOpenTheMatchingControlInMessaging() {
        val place = Directory["messaging"]!!
        assertEquals(listOf("more", "settings", "messaging"), Directory.path(place))
        assertFalse(place.pinnable)
        for (engine in Engine.entries) {
            val pages = Directory.shown(engine, JSONObject())
            val telegram = searchControls("telegram qr", pages, engine)
            val pairing = searchControls("paired users", pages, engine)
            if (engine == Engine.HERMES) assertEquals("telegramChannel", telegram.single().key)
            else assertTrue(telegram.isEmpty())
            if (engine != Engine.OPENCLAW) assertEquals("channelPairing", pairing.single().key)
            else assertTrue(pairing.isEmpty())
        }
    }

    @Test fun browserViewerRemainsPinnableAndBotSettingsHaveTheirOwnSearchTargets() {
        val viewer = Directory["browser"]!!
        val setup = Directory["browser-settings"]!!
        assertTrue(viewer.pinnable)
        assertFalse(setup.pinnable)
        assertEquals(listOf("more", "browser"), Directory.path(viewer))
        assertEquals(listOf("more", "settings", "browser-settings"), Directory.path(setup))
        for ((term, key) in listOf("browser profile" to "PROFILE", "localhost network" to "NETWORK",
                "browser opens private addresses" to "NETWORK", "browser use cloud" to "CLOUD")) {
            for (engine in Engine.entries) {
                val pages = Directory.shown(engine, JSONObject())
                val matches = searchControls(term, pages, engine).filter { it.page == setup.id }
                if (engine == Engine.OPENCLAW) assertTrue(matches.isEmpty())
                else assertEquals(key, matches.single().key)
            }
        }
    }

    @Test fun directlyOpenSettingAndReturnToParent() {
        val pages = Directory.shown(Engine.HERMES, JSONObject())
        for ((term, id) in listOf("dark mode" to "appearance", "edit pins" to "edit-tabs",
                "microphone" to "device-access", "restore" to "backup-reset", "mcp" to "connectors")) {
            val results = Directory.search(term, pages, true)
            val hit = results.single { it.id == id }
            assertTrue(results.all { it.setting })
            val open = Navigation().select("more").direct(hit.id)
            assertEquals(id, open.page)
            assertEquals("settings", open.back().page)
            assertEquals("more", open.back().back().page)
        }
    }
}
