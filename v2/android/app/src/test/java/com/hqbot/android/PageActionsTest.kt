package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PageActionsTest {
    private val ivy = Bot("ivy", "Ivy")
    private val main = Bot("default", "Otto")

    @Test fun freshInstallKeepsComposerButHidesAllNineOptionalPageFields() {
        val initial = PageActions.read(null)
        assertEquals(9, ActionPage.entries.map { it.id }.distinct().size)
        for (page in ActionPage.entries) {
            assertEquals(PageAction.HIDDEN, initial.resting(page, true, true))
            assertEquals(page.original, initial.copy(enabled = true).resting(page, true, true))
        }
    }

    @Test fun turningOffDoesNotForgetChoicesOrUseAnUnavailableAction() {
        val pages = PageActions(enabled = true, mapOf(ActionPage.TASKS to PageAction.CHAT,
            ActionPage.SESSIONS to PageAction.HIDDEN, ActionPage.KANBAN to PageAction.SEARCH))
        val saved = PageActions.read(pages.copy(enabled = false).json()).copy(enabled = true)
        assertEquals(pages, saved)
        assertEquals(PageAction.CHAT, saved.resting(ActionPage.TASKS, false, true))
        assertEquals(PageAction.SEARCH, saved.resting(ActionPage.TASKS, true, false))
        assertEquals(PageAction.SEARCH, saved.resting(ActionPage.JOBS, false, false))
        assertEquals(PageAction.HIDDEN, saved.resting(ActionPage.SESSIONS, true, true))
    }

    @Test fun staleOptionsAndUnexpectedTypesAreIgnored() {
        val corrupt = PageActions.read(obj("enabled" to "true", "more" to "create", "bots" to 3, "jobs" to "delete"))
        assertEquals(PageActions(), corrupt)
        assertEquals(PageAction.SEARCH, corrupt.preference(ActionPage.MORE))
    }

    @Test fun preferencesAreForThatGatewayAndUseOnlyUnambiguousVisibleKeys() {
        val prefs = obj(MAIN_CHAT_BOT to "ivy")
        assertEquals(ivy, mainBot(listOf(main, ivy), prefs, Engine.HERMES))
        assertEquals(main, mainBot(listOf(ivy, main), JSONObject(), Engine.HERMES))
        assertNull(mainBot(listOf(main), prefs, Engine.HERMES))
        assertNull(mainBot(listOf(main, ivy, ivy.copy(name = "Other")), prefs, Engine.HERMES))
        assertNull(mainBot(listOf(main, ivy), prefs.put("hiddenBots", JSONArray(listOf("ivy"))), Engine.HERMES))
        assertNull(mainBot(listOf(ivy), obj(MAIN_CHAT_BOT to ""), Engine.HERMES))
        assertNull(mainBot(listOf(ivy), obj(MAIN_CHAT_BOT to JSONObject.NULL), Engine.HERMES))
    }

    @Test fun defaultGatewayAgentAndOpenClawMainWorkWithoutPickingTheFirstBot() {
        val designated = ivy.copy(isDefault = true)
        assertEquals(designated, mainBot(listOf(main, designated), JSONObject(), Engine.HERMES))
        val claw = Bot("main", "Herald")
        assertEquals(claw, mainBot(listOf(ivy, claw), JSONObject(), Engine.OPENCLAW))
        assertNull(mainBot(listOf(ivy, claw), JSONObject(), Engine.HERMES))
        assertEquals(ivy, mainBot(listOf(ivy), JSONObject(), Engine.HERMES))
    }
}
