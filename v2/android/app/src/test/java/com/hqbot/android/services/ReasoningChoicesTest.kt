package com.hqbot.android.services

import com.hqbot.android.DefaultEffort
import com.hqbot.android.brainSummary
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ReasoningChoicesTest {
    private val key = "agent.reasoning_effort"
    private val setting = SettingField(key, "Reasoning effort", "string", "medium")

    @Test fun allBotLevelsUseTheSameLabelsAsBrain() {
        val choices = setting.effortChoices()
        assertEquals(listOf("none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"), choices.map { it.value })
        assertEquals(listOf("Off", "Minimal", "Low", "Medium", "High", "Extra High", "Max", "Ultra"), choices.map { it.title })
        for (row in choices) {
            val config = JSONObject().put("agent", JSONObject().put("reasoning_effort", row.value))
            assertEquals(row.title, brainSummary(config, "ivy")?.effort)
            assertEquals(row.value, setting.parse(row.value))
        }
    }

    @Test fun restrictedGatewaysRetainWireSpellingAndOrdering() {
        for (kind in listOf("select", "string", "enum")) {
            val allowed = listOf("high", "medium", "extra-high", "disabled")
            val offered = setting.copy(kind = kind, options = allowed).effortChoices()
            assertEquals(allowed, offered.map { it.value })
            assertEquals(listOf("High", "Medium", "Extra High", "Off"), offered.map { it.title })
        }
    }

    @Test fun clearIsOnlyPresentWhenTheSchemaAllowsIt() {
        val optional = setting.copy(kind = "select", options = listOf("", "medium", "low"))
        assertNull(optional.effortChoices().first().level)
        assertEquals(listOf("medium", "low"), optional.copy(required = true).effortChoices().map { it.value })
        assertEquals(DefaultEffort.MEDIUM, DefaultEffort.read(""))
    }

    @Test fun unfamiliarValuesAndAmbiguousMenusKeepTheOrdinaryEditor() {
        for (options in listOf(emptyList(), listOf("high"), listOf("medium", "vendor"),
            listOf("medium", "none", "off"))) {
            assertTrue(setting.copy(kind = "select", options = options).effortChoices().isEmpty())
        }
        assertTrue(setting.copy(value = "custom").effortChoices().isEmpty())
        assertTrue(setting.copy(kind = "boolean", value = "false").effortChoices().isEmpty())
        assertTrue(setting.copy(key = "delegation.reasoning_effort").effortChoices().isEmpty())
    }

    @Test fun selectingALevelChangesOnlyAgentReasoning() {
        val original = JSONObject("""{"agent":{"max_turns":8,"reasoning_effort":"medium"}}""")
        val book = settingsBook(original, null, null, null)
        val choice = book.item(key)!!.field.effortChoices().last()
        val patch = settingsPatch(book, mapOf(key to choice.value))
        assertEquals(setOf("agent"), patch.keys().asSequence().toSet())
        val changed = patch.getJSONObject("agent")
        assertEquals(1, changed.length())
        assertEquals("ultra", changed.getString("reasoning_effort"))
        assertEquals("medium", original.getJSONObject("agent").getString("reasoning_effort"))
    }

    @Test fun stringMenusCannotSaveAnUnlistedLevel() {
        val field = setting.copy(options = listOf("low", "medium"))
        assertNull(field.parse("ultra"))
        assertEquals("low", field.parse("low"))
    }

    @Test fun changesAreBlockedIfTheOwnerOrWriteAccessChangesDuringReview() = runBlocking {
        val api = ServiceStub()
        val service = ServiceGateway({ api }, "garden")
        fun data(owner: String) = obj("profile_id" to owner, "agent" to obj("reasoning_effort" to "medium"))
        val book = settingsBook(data("garden"), obj(), obj(), obj())
        val edits = mapOf(key to "high")
        api.reply = { if (it.operation == CONFIG) data("default") else obj() }
        refused { service.settings() }
        refused { service.saveSettings(book, edits) }
        api.reply = {
            if (it.operation == CONFIG) data("garden") else {
                api.readOnly = true
                obj()
            }
        }
        refused { service.saveSettings(book, edits) }
        assertTrue(api.calls.all { it.method == "GET" && it.target == "garden" })
    }

    @Test fun aMatchingLevelOnAnotherBotCannotConfirmTheChange() = runBlocking {
        val api = ServiceStub()
        val service = ServiceGateway({ api }, "garden")
        var sent = false
        api.reply = {
            when {
                it.operation != CONFIG -> obj()
                it.method == "PUT" -> { sent = true; obj("ok" to true) }
                sent -> obj("profile" to "default", "agent" to obj("reasoning_effort" to "high"))
                else -> obj("profile" to "garden", "agent" to obj("reasoning_effort" to "medium"))
            }
        }
        val book = service.settings()
        refused { service.saveSettings(book, mapOf(key to "high")) }
        assertEquals(1, api.calls.count { it.method == "PUT" })
    }
}
