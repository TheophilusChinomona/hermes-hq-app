package com.hqbot.android

import com.hqbot.android.modelpolicies.*
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ModelPolicyHostTest {
    @Test fun allEditorsAreDirectHitsUnderModelsAndOnlyForHermes() {
        val pages = Directory.shown(Engine.HERMES, JSONObject())
        assertEquals(listOf("more", "settings", "models"), Directory.path(Directory["models"]!!))
        for (area in Area.entries) {
            assertEquals("modelPolicies." + area.name, searchControls(area.title, pages, Engine.HERMES)
                .single { it.title == area.title }.key)
            assertTrue(searchControls(area.title, pages, Engine.OPENCLAW).none { it.page == "models" })
        }
        assertEquals(Area.WINDOW.title, searchControls("context length", pages, Engine.DEMO).single().title)
    }

    @Test fun activeChoiceSurvivesHidingAndAliasesNeverReplaceIds() {
        val menus = ModelMenus(
            models = mapOf("studio::m" to "Fast"), hidden = setOf("private::*", "studio::b"),
            extra = mapOf("studio" to listOf("m", "vision", "b"), "other" to listOf("missing")))
        val active = ModelChoice("live", "Private")
        val options = listOf(ModelChoice("m", "Studio"), ModelChoice("b", "Studio"),
            active, ModelChoice("old", "Private"))
        val result = menus.catalog(options, active)
        assertEquals(listOf("m", "vision", "live"), result.map { it.model })
        assertEquals("Fast", menus.modelName(result.first().provider, result.first().model))
        assertEquals("Studio", result.first().provider)
        assertEquals(options, ModelMenus().catalog(options, active))
    }

    @Test fun sharedMenuNamesFollowTheAccountButWindowLimitsFollowTheBot() = runBlocking {
        val workspace = SampleWorkspace()
        val primary = workspace.modelsFor("default")
        val ivy = workspace.modelsFor("ivy")
        val repository = PolicyRepository(primary)
        val window = repository.load(Area.WINDOW)
        repository.save(prepare(window, (window.policy as WindowPolicy).copy(input = "240K")))
        assertEquals(240000L, workspace.modelsFor("default").config["model_context_length"])
        assertEquals(0L, ivy.config["model_context_length"])
        val saved = repository.load(Area.MENUS)
        val menus = (saved.policy as MenuPolicy).rename("orchard", "sprout", "Notes plus")
        repository.save(prepare(saved, menus, repository.catalog()))
        assertEquals("Notes plus", ivy.modelMenus().modelName("orchard", "sprout"))
        assertEquals("Quick notes", SampleWorkspace().modelsFor("ivy").modelMenus().modelName("orchard", "sprout"))
    }
}
