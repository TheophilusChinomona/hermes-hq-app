package com.hqbot.android.services

import com.hqbot.android.HqApi
import com.hqbot.android.KnowledgeNeed
import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class KnowledgePluginTest {
    private class Fixture : HqApi {
        override val accountId = "sample-account"
        override val profile = "ivy"
        override val profiles = listOf("default", profile)
        override val demo = false
        override var readOnly = false
        var current = true
        var enabled: Boolean? = null
        var duplicates = false
        var restricted = false
        var truncated = false
        var isValid = true
        var sha = "a".repeat(40)
        var after = sha
        var hash = "review-one"
        var writes = 0
        var reads = 0
        var interrupt = false
        val plugin = KnowledgePlugin(this) { current }
        private fun row() = obj("name" to KNOWLEDGE_ADDON, "key" to "sample-addon",
            "source" to "git", "enabled" to enabled, "installed_sha" to after, "managed" to restricted)
        override suspend fun rpc(method: String, params: JSONObject): JSONObject {
            assertEquals("plugins.manage", method)
            assertEquals(profile, params.get("profile"))
            return when (params.getString("action")) {
                "list" -> {
                    reads++
                    obj("plugins" to when {
                        duplicates -> listOf(row(), row())
                        enabled == null -> emptyList()
                        else -> listOf(row())
                    }, "truncated" to truncated)
                }
                "inspect" -> {
                    reads++
                    assertEquals("https://github.com/mrcharlesiv/hermes-hq-plugins#hermes-hq-gbrain", params.get("identifier"))
                    obj("ok" to isValid, "agent" to true, "sha" to sha, "capabilities" to
                        obj("declared" to listOf("read"), "hash" to hash))
                }
                "install", "toggle" -> {
                    assertTrue(params.getBoolean("enable"))
                    if (params.getString("action") == "install") {
                        assertNull(enabled)
                        assertEquals(KNOWLEDGE_SOURCE, params.get("identifier"))
                        assertEquals(sha, params.get("inspected_sha"))
                        assertEquals(hash, params.getJSONObject("capability_consent").get("hash"))
                    } else {
                        assertEquals(false, enabled)
                        assertEquals("sample-addon", params.get("key"))
                    }
                    enabled = true
                    writes++
                    if (interrupt) error("No reply")
                    obj("ok" to true, "restart_required" to true)
                }
                else -> error("Unexpected plugin action")
            }
        }
        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject = error("HTTP")
        override suspend fun download(path: String, profile: String): ByteArray = error("Download")
        override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject = error("Upload")
    }

    @Test fun inspectionShowsPermissionsAndInstallationVerifiesTheSameRevision() = runTest {
        val f = Fixture()
        val review = f.plugin.inspect()
        assertTrue(review.description.contains("@ivy"))
        assertTrue(review.description.contains("read"))
        assertTrue(review.description.contains(f.sha))
        assertEquals(0, f.writes)
        assertTrue(review.apply().contains("Restart"))
        assertEquals(5, f.reads)
        assertTrue(runCatching { review.apply() }.isFailure)
        assertEquals(1, f.writes)
    }

    @Test fun disabledPluginIsEnabledByExactKeyWithoutReinstallingIt() = runTest {
        val f = Fixture().apply { enabled = false }
        val change = f.plugin.inspect()
        assertEquals("Enable GBrain", change.action)
        change.apply()
        assertEquals(3, f.reads)
        val ready = f.plugin.inspect()
        assertTrue(ready.enabled)
        assertTrue(runCatching { ready.apply() }.isFailure)
        assertEquals(1, f.writes)
    }

    @Test fun changingTheOwnerPermissionOrCommitVoidsTheReview() = runTest {
        val changes = listOf<Fixture.() -> Unit>({ readOnly = true }, { current = false },
            { enabled = true }, { sha = "b".repeat(40) }, { hash = "changed" }, { truncated = true })
        for (change in changes) {
            val f = Fixture()
            val review = f.plugin.inspect()
            f.change()
            assertTrue(runCatching { review.apply() }.isFailure)
            assertEquals(0, f.writes)
        }
    }

    @Test fun missingReplyAndUnexpectedReadbackCannotReplayOrClaimSuccess() = runTest {
        for (lost in listOf(false, true)) {
            val f = Fixture().apply { interrupt = lost; after = "c".repeat(40) }
            val change = f.plugin.inspect()
            repeat(2) { assertTrue(runCatching { change.apply() }.isFailure) }
            assertEquals(1, f.writes)
        }
    }

    @Test fun protectedOrUnverifiablePluginsOfferNoAction() = runTest {
        val conditions = listOf<Fixture.() -> Unit>({ duplicates = true }, { enabled = false; restricted = true },
            { truncated = true }, { isValid = false }, { hash = "" }, { sha = "invalid" })
        for (condition in conditions) {
            val f = Fixture().apply(condition)
            assertTrue(runCatching { f.plugin.inspect() }.isFailure)
            assertEquals(0, f.writes)
        }
    }

    @Test fun readOnlyGuidanceDoesNotRequestThePluginRegistry() = runTest {
        val f = Fixture().apply { readOnly = true }
        assertTrue(runCatching { f.plugin.inspect() }.isFailure)
        assertEquals(0, f.reads)
        assertEquals(0, f.writes)
        assertTrue(KnowledgeNeed.entries.all { it.guidance(true).contains("gateway owner") })
        assertEquals(3, KnowledgeNeed.entries.map { it.guidance(false) }.distinct().size)
    }
}
