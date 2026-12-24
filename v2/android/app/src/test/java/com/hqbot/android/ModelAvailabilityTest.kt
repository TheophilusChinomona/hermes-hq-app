package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ModelAvailabilityTest {
    private val maple = """{"slug":"maple","models":["cedar","elm","fern",
        {"id":"sycamore","available":false}],"unavailable_models":["elm","extra"],
        "capabilities":{"cedar":{"reasoning":true,"reasoning_efforts":[" high ","low","low","invented"],"fast":true},
        "fern":{"reasoning":false}}}"""
    private val ivy = """{"slug":"ivy","models":["cedar","elm"]}"""
    private fun decode(vararg rows: String) = ModelAvailability.parse(
        JSONObject("""{"profile":"default","providers":[${rows.joinToString(",")}]}"""), "default")
    private val cedar = ModelChoice("cedar", "maple")
    private val elm = ModelChoice("elm", "maple")

    @Test fun blockedModelsStayUnavailableEvenAsMenuAliasesOrExtras() {
        val catalog = decode(maple, ivy)
        for (id in listOf("elm", "extra", "sycamore"))
            assertFalse(catalog.options(ModelChoice(id, "maple")).available)
        assertTrue(catalog.options(elm.copy(provider = "ivy")).available)
        assertFalse(catalog.options(elm).accepts(elm))
        assertEquals(6, catalog.choices.size)
    }
    @Test fun choicesHonorEffortAndSpeedOnlyWhenSupported() {
        val catalog = decode(maple, ivy)
        val limits = catalog.options(cedar)
        assertEquals(listOf("low", "high"), limits.efforts)
        assertTrue(limits.fast)
        assertFalse(limits.accepts(cedar.copy(reasoning = "medium")))
        assertTrue(limits.accepts(cedar.copy(reasoning = "high")))
        assertTrue(catalog.options(ModelChoice("fern", "maple")).efforts.isEmpty())
        assertFalse(catalog.options(cedar.copy(provider = "ivy")).fast)
        assertEquals(listOf("low", "medium", "high"), catalog.options(cedar.copy(provider = "ivy")).efforts)
    }
    @Test fun malformedAndConflictingListsCannotEnableABlockedModel() {
        val malformed = JSONObject(maple).put("unavailable_models", JSONArray().put(JSONObject()))
        val disabled = JSONObject(ivy).put("disabled", true)
        assertFalse(decode(malformed.toString()).options(cedar).available)
        assertFalse(decode(disabled.toString()).options(cedar.copy(provider = "ivy")).available)
        val extra = """{"slug":"maple","models":["elm"]}"""
        assertFalse(decode(extra, maple).options(elm).available)
        assertFalse(decode(maple, extra).options(elm).available)
    }
    @Test fun aDifferentBotCannotPopulateTheOpenPicker() {
        assertThrows(GatewayError::class.java) {
            ModelAvailability.parse(obj("profile" to "ivy", "providers" to JSONArray()), "default")
        }
    }
    @Test fun speedRemembersBothChoicesAndNeverRestoresAnUnsupportedSetting() {
        val value = obj("reasoning" to "low", "fast" to true)
        val prefs = obj("modelPresets" to obj(cedar.presetKey("north") to value))
        val capable = PickOptions(fast = true)
        assertEquals(true, savedModelSpeed(prefs, "north", cedar, capable))
        assertNull(savedModelSpeed(prefs, "south", cedar, capable))
        assertNull(savedModelSpeed(prefs, "north", cedar.copy(provider = "other"), capable))
        assertNull(savedModelSpeed(prefs, "north", cedar.copy(model = "elm"), capable))
        assertNull(savedModelSpeed(prefs, "north", cedar, PickOptions()))
        assertNull(savedModelSpeed(prefs, "north", cedar, capable.copy(available = false)))
        value.put("fast", false)
        assertEquals(false, savedModelSpeed(prefs, "north", cedar, capable))
        value.put("fast", "true")
        assertNull(savedModelSpeed(prefs, "north", cedar, capable))
    }
    @Test fun effortPresetsStayWithTheExactBotProviderAndModel() {
        val limits = decode(maple).options(cedar)
        val prefs = obj("modelPresets" to obj(cedar.presetKey("north") to obj("reasoning" to "high")))
        assertEquals("high", modelPreset(prefs, "north", cedar, limits).reasoning)
        assertEquals("", modelPreset(prefs, "south", cedar, limits).reasoning)
        assertEquals("", modelPreset(prefs, "north", cedar.copy(provider = "ivy"), limits).reasoning)
        assertEquals("", modelPreset(prefs, "north", cedar.copy(model = "elm"), limits).reasoning)
        assertEquals("", modelPreset(prefs, "north", cedar, PickOptions(efforts = listOf("low"))).reasoning)
        assertNotEquals(cedar.copy(model = "a/b", provider = "c").presetKey("north"),
            cedar.copy(model = "b", provider = "c/a").presetKey("north"))
    }
    @Test fun defaultReadbackRequiresOneBotAndMatchesBothIds() {
        val bot = Bot("north", "Maple", model = "cedar", provider = "maple")
        assertTrue(verifiedBotModel(listOf(bot), "north", cedar))
        assertFalse(verifiedBotModel(listOf(bot, bot), "north", cedar))
        assertFalse(verifiedBotModel(listOf(bot), "ivy", cedar))
        assertFalse(verifiedBotModel(listOf(bot), "north", elm))
        assertFalse(verifiedBotModel(listOf(bot), "north", cedar.copy(provider = "ivy")))
    }
}
