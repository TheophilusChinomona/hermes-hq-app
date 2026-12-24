package com.hqbot.android.clawcatalog

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CatalogTrustTest {
    @Test fun onlyExactReleasesAndQualifiedCatalogIdentifiersCanBeIssued() {
        assertEquals("ivy", refOwner("@ivy/press"))
        assertEquals("ivy", refOwner("ivy/press"))
        assertEquals("@ivy/press", pluginPackage("@ivy/press"))
        assertEquals("catalog:press", catalogId("catalog:press"))
        for (unsafe in listOf("@ivy/../press", "skills-sh:ivy/press", "ivy/press@latest", "/press",
            "@ivy/press;run", "@ivy\\press", "https://example.com", " @ivy/press", "ivy/press#1",
            "@ivy/press\n", "@ivy/press%20", "@ivy/\u202Epress")) {
            assertNull(unsafe, skillReference(unsafe))
            assertNull(unsafe, pluginPackage(unsafe))
        }
        for (unsafe in listOf("latest", "next", "*", "1.x", "^2.1.0", "2.1.0 ", "3.0;run", "../1", "-f", "2..0"))
            assertNull(unsafe, validVersion(unsafe))
        assertEquals("2.0.0-rc.1", validVersion("2.0.0-rc.1"))
        assertEquals("2026.10.2", validVersion("2026.10.2"))
    }

    @Test fun warningTrustSourceAndVersionAreCheckedOnBothSkillReads(): Unit = runBlocking {
        for (case in listOf("owner", "publisher", "slug", "registry", "version", "security", "missing", "warnings",
            "wrong-flag", "moderation", "unscanned", "foreign-source", "install-only", "private", "ambiguous")) {
            val fixture = CatalogFixture()
            val review = fixture.stage(fixture.skill())
            fixture.intercept = { method, data ->
                if (method == "skills.search") {
                    val list = data.getJSONArray("results")
                    val result = list.getJSONObject(0)
                    when (case) {
                        "unscanned" -> result.put("trustState", "not-scanned-by-clawhub")
                        "foreign-source" -> result.put("registry", "external")
                        "install-only" -> result.put("installOnly", true)
                        "ambiguous" -> list.put(result)
                    }
                }
                if (method == "skills.detail") {
                    when (case) {
                        "owner" -> data.put("installRef", "@wren/star-chart")
                        "publisher" -> data.getJSONObject("owner").put("handle", "wren")
                        "slug" -> data.getJSONObject("skill").put("slug", "sound-map")
                        "registry" -> data.put("registry", "external")
                        "version" -> data.getJSONObject("selectedRelease").put("version", "2.2.0")
                        "security" -> data.getJSONObject("security").put("status", "blocked")
                        "missing" -> data.remove("security")
                        "warnings" -> data.put("warnings", JSONArray().put("More review needed"))
                        "wrong-flag" -> data.put("installOnly", "false")
                        "moderation" -> data.put("moderation", JSONObject().put("status", "pending"))
                        "private" -> data.put("sensitive", true)
                    }
                }
            }
            assertEquals(case, CatalogOutcome.Changed, fixture.reviewer.confirm(review))
            assertNull(case, fixture.retained)
        }
    }

    @Test fun olderSkillReleaseNeedsItsOwnCleanAudit(): Unit = runBlocking {
        val fixture = CatalogFixture()
        fixture.intercept = { method, reply ->
            if (method == "skills.detail") reply.getJSONObject("security").remove("version")
        }
        assertNull(fixture.skill(version = "2.0.0").change)
        assertNotNull(fixture.skill(version = "2.1.0").change)
        fixture.intercept = { method, reply ->
            if (method == "skills.detail") {
                reply.remove("security")
                reply.getJSONObject("selectedRelease").put("security", JSONObject().put("status", "clean"))
            }
        }
        val reviewed = fixture.stage(fixture.skill(version = "2.0.0"))
        fixture.intercept = { method, reply ->
            if (method == "skills.detail") {
                reply.remove("security")
                reply.getJSONObject("selectedRelease").put("security", JSONObject().put("status", "clean"))
                reply.put("versions", JSONArray().put("2.1.0").put(JSONObject()
                    .put("version", "2.0.0").put("revoked", true)))
            }
        }
        assertEquals(CatalogOutcome.Changed, fixture.reviewer.confirm(reviewed))
        assertNull(fixture.retained)
    }

    @Test fun pluginCatalogRequiresConsistentListDetailInspectionAndPermissions(): Unit = runBlocking {
        for (case in listOf("author", "id", "source", "unavailable", "installed", "tier", "package", "audit",
            "consent", "wider", "new-tool", "trust", "version", "permission", "missing-permission",
            "remote", "warning", "inventory", "mixed-agent", "override", "conflict", "unknown-method",
            "inspect-installed", "inspect-enabled", "registry", "selector")) {
            val fixture = CatalogFixture()
            val review = fixture.stage(fixture.plugin("bird-calls"))
            fixture.intercept = { method, data ->
                when (method) {
                    "plugins.catalog.browse" -> {
                        val row = data.getJSONArray("items").getJSONObject(1)
                        val local = row.getJSONObject("local")
                        when (case) {
                            "source" -> local.getJSONObject("install").put("source", "custom")
                            "unavailable" -> local.put("action", "unavailable")
                            "installed" -> local.put("installed", true)
                            "package" -> local.getJSONObject("install").put("packageName", "@other/bird-calls")
                            "remote" -> data.put("remoteError", "Catalog offline")
                            "unknown-method" -> fixture.denied.add("plugins.catalog.get")
                        }
                    }
                    "plugins.catalog.get" -> {
                        val detail = data.getJSONObject("detail")
                        when (case) {
                            "author" -> detail.put("author", "another")
                            "tier" -> detail.getJSONObject("verification").put("tier", "unknown")
                            "audit" -> detail.getJSONObject("security").put("verdict", "unknown")
                            "warning" -> detail.put("warnings", JSONArray().put("Review needed"))
                            "mixed-agent" -> detail.put("agentId", "ivy")
                            "selector" -> detail.put("local", JSONObject().put("install",
                                JSONObject().put("registry", "external")))
                        }
                    }
                    "plugins.inspect" -> when (case) {
                        "id" -> data.getJSONObject("plugin").put("id", "different")
                        "version" -> data.getJSONObject("plugin").put("version", "1.5.3")
                        "consent" -> data.put("requiresConsent", true)
                        "wider" -> data.put("widened", true)
                        "new-tool" -> data.getJSONObject("declared").getJSONArray("tools").put("another_tool")
                        "inspect-installed" -> data.getJSONObject("plugin").put("installed", true)
                        "inspect-enabled" -> data.getJSONObject("plugin").put("enabled", true)
                        "registry" -> data.getJSONObject("plugin").put("registry", "external")
                        "trust" -> data.getJSONObject("trust").put("disposition", "review-recommended")
                        "override" -> data.getJSONObject("grants").getJSONObject("llm").put("allowModelOverride", true)
                    }
                    "plugins.list" -> when (case) {
                        "permission" -> data.put("mutationAllowed", false)
                        "missing-permission" -> data.remove("mutationAllowed")
                        "inventory" -> data.getJSONArray("plugins").getJSONObject(1).put("installed", true)
                        "conflict" -> data.put("truncated", true)
                    }
                }
            }
            assertEquals(case, CatalogOutcome.Changed, fixture.reviewer.confirm(review))
            assertNull(case, fixture.retained)
        }
    }

    @Test fun noToggleForChangesToCurrentStateOrRequirements(): Unit = runBlocking {
        for (case in listOf("state", "missing", "origin", "key", "blocked", "version", "audit", "duplicate")) {
            val fixture = CatalogFixture()
            val review = fixture.stage(fixture.installedSkill())
            fixture.intercept = { method, data ->
                if (method == "skills.status") {
                    val rows = data.getJSONArray("skills")
                    val item = rows.getJSONObject(0)
                    when (case) {
                        "state" -> item.put("disabled", true)
                        "missing" -> item.put("missing", JSONObject().put("bins", JSONArray().put("ink")))
                        "origin" -> item.put("source", "untrusted")
                        "key" -> item.put("skillKey", "second")
                        "blocked" -> item.put("blockedByAgentFilter", true)
                        "version" -> item.put("version", "1.3.0")
                        "duplicate" -> rows.put(item)
                    }
                }
                if (method == "skills.securityVerdicts" && case == "audit")
                    data.getJSONArray("items").getJSONObject(0).put("securityPassed", false)
            }
            assertEquals(case, CatalogOutcome.Changed, fixture.reviewer.confirm(review))
            assertNull(case, fixture.retained)
        }

        val fixture = CatalogFixture()
        val review = fixture.stage(fixture.installedPlugin())
        fixture.intercept = { method, data ->
            if (method == "plugins.list") data.getJSONArray("plugins").getJSONObject(3).put("enabled", false)
        }
        assertEquals(CatalogOutcome.Changed, fixture.reviewer.confirm(review))
        assertNull(fixture.retained)
    }

    @Test fun partialReadsAndUnavailableMethodsAllowBrowsingWithoutApprovals(): Unit = runBlocking {
        val fixture = CatalogFixture()
        fixture.denied += setOf("plugins.inspect", "skills.detail")
        assertNull(fixture.skill().change)
        assertNull(fixture.plugin().change)
        assertNull(fixture.installedPlugin().change)
        assertFalse(fixture.reads.any { it.first in fixture.denied })
        fixture.denied.clear()
        fixture.intercept = { method, data ->
            if (method == "skills.status") data.put("hasMore", true)
            if (method == "plugins.catalog.get") data.put("ok", false)
        }
        assertNull(fixture.skill().change)
        assertNull(fixture.plugin().change)
        assertNull(fixture.retained)
    }
}
