package com.hqbot.android

import com.hqbot.android.modelpolicies.ModelMenus
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BrainModelsTest {
    private val oak = ModelChoice("studio/oak-4", "field")
    private val fir = ModelChoice("fir", "lake")
    private val rows = listOf(oak, fir, ModelChoice("elm", "field"))
    private val menus = ModelMenus(providers = mapOf("lake" to "Spring Water"),
        models = mapOf("field::studio/oak-4" to "Blue Leaf"))

    @Test fun emptyQueriesStayInTheBrowsedProviderInCatalogOrder() {
        assertEquals(mapOf("field" to listOf(oak, rows.last())), menus.brainGroups(rows, "field", "  "))
        assertTrue(menus.brainGroups(rows, "gone", "").isEmpty())
    }

    @Test fun termsAcrossWireIdsAndLabelsDoNotReplaceTheRequestedIdentity() {
        assertEquals(mapOf("field" to listOf(oak)), menus.brainGroups(rows, "lake", "  leaF   studio FIeld "))
        assertEquals(mapOf("lake" to listOf(fir)), menus.brainGroups(rows, "field", "Water FIR"))
        assertEquals(listOf("field", "lake"), menus.brainGroups(rows, "lake", "e").keys.toList())
        assertTrue(menus.brainGroups(rows, "field", "leaf lake").isEmpty())
    }

    @Test fun customIdIsExplicitAndRequiresAnOfferedProvider() {
        assertTrue(menus.allowCustomDefault(ModelChoice("cultivar/fir-3.1:preview", "lake"), rows, ModelAvailability.empty))
        assertFalse(menus.allowCustomDefault(ModelChoice("fir-3", "park"), rows, ModelAvailability.empty))
        assertFalse(menus.allowCustomDefault(fir.copy(reasoning = "high"), rows, ModelAvailability.empty))
        val hidden = ModelMenus(hidden = setOf("field::*", "lake::custom"))
        assertFalse(hidden.allowCustomDefault(oak, rows, ModelAvailability.empty))
        assertFalse(hidden.allowCustomDefault(ModelChoice("custom", "lake"), rows, ModelAvailability.empty))
    }

    @Test fun customIdCannotOverrideGatewayExclusionsEvenOutsideTheMenu() {
        val catalog = ModelAvailability.parse(JSONObject("""{"providers":[
            {"slug":"field","disabled":true,"models":["studio/oak-4","elm"]},
            {"slug":"lake","models":["fir"],"unavailable_models":["old"]}]}"""), "maple")
        assertFalse(menus.allowCustomDefault(ModelChoice("maple", "field"), rows, catalog))
        assertFalse(menus.allowCustomDefault(ModelChoice("old", "lake"), rows, catalog))
        assertTrue(menus.allowCustomDefault(ModelChoice("new", "lake"), rows, catalog))
    }

    @Test fun onlyPlainModelIdsAreAllowed() {
        for (id in listOf("", "other id", "https://example.invalid", "/fir", "fir/../oak", "fir//oak",
            "fir\n", "reset", "studio/fir?x=y", "*", "fir@owner.test", "sk-sample", "a".repeat(513))) {
            assertFalse(id, menus.allowCustomDefault(ModelChoice(id, "field"), rows, ModelAvailability.empty))
        }
    }
}
