package com.hqbot.android.services

import org.junit.Assert.*
import org.junit.Test

class PluginActivationTest {
    private val before = parsePlugins(obj("plugins" to listOf(obj("name" to "folio", "source" to "catalog",
        "key" to "local-folio", "enabled" to true, "version" to "1.0", "catalog_sha" to "a".repeat(40),
        "catalog_version" to "2.0", "installed_sha" to "b".repeat(40), "update_available" to true)))).single()
    private val after = before.copy(currentSha = before.targetSha, update = false, version = "2.0")

    @Test fun freshReadMustMatchTheSameProfilePluginAndEnabledState() {
        assertEquals(after, verifiedPluginRevision(before, listOf(after)))
        for (bad in listOf(after.copy(name = "other"), after.copy(key = "another"),
            after.copy(enabled = false), after.copy(source = "different"),
            after.copy(currentSha = before.currentSha))) {
            assertThrows(ServiceProblem::class.java) { verifiedPluginRevision(before, listOf(bad)) }
        }
        assertThrows(ServiceProblem::class.java) { verifiedPluginRevision(before, listOf(after, after)) }
    }

    @Test fun versionOnlyContractsRequireAnObservableChange() {
        val older = before.copy(targetSha = "")
        assertEquals(after, verifiedPluginRevision(older, listOf(after)))
        assertThrows(ServiceProblem::class.java) { verifiedPluginRevision(older, listOf(before)) }
        assertThrows(ServiceProblem::class.java) { verifiedPluginRevision(older.copy(target = "1.0"), listOf(before)) }
    }

    @Test fun aReloadCanStillRequireDependenciesAndRestart() {
        val result = obj("ok" to true, "gateway_reloaded" to true, "restart_required" to true,
            "activation" to obj("missing_dependencies" to listOf("paper-index"),
                "load_error" to "internal private failure", "activated_now" to obj("skills" to listOf("paper"))))
        val shown = pluginOutcome(result)
        assertTrue(shown.contains("Restart"))
        assertTrue(shown.contains("dependency is missing"))
        assertTrue(shown.contains("couldn’t load"))
        assertFalse(shown.contains("private"))
        assertFalse(shown.contains("active components"))
    }

    @Test fun immediateAndDeferredPartsAreShownSeparatelyOnlyIfReported() {
        val receipt = obj("gateway_reloaded" to true, "activation" to obj("load_error" to "",
            "activated_now" to obj("skills" to listOf("paper")), "deferred" to obj("tools" to listOf("import"))))
        val message = pluginActivation(receipt).orEmpty()
        assertTrue(message.contains("active components"))
        assertTrue(message.contains("new chat"))
        assertFalse(message.contains("couldn’t load"))
        assertNull(pluginActivation(obj("gateway_reloaded" to true)))
    }
}
