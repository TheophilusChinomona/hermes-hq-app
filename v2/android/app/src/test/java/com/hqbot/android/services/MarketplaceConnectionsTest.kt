package com.hqbot.android.services

import java.io.ByteArrayInputStream
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class MarketplaceConnectionsTest {
    @Test fun serializedMarketplaceChunksAndStreamedRowsAreReadAsData() {
        val record = """{"name":"Workshop","description":"Write a brief","source":"NVIDIA","tags":["notes"],"installIdentifier":"garden/workshop"}"""
        val page = record.chunked(17).joinToString("") { "<script>self.__next_f.push([1,${JSONObject.quote(it)}])</script>" }
        val item = PublicCatalog.skillsInPage(page).single()
        assertEquals("garden/workshop", item.identifier)
        val example = record.replace("Write a brief", """Include {\"example\": \"}\"} in a note""")
        assertEquals("""Include {"example": "}"} in a note""", PublicCatalog.skillsInPage(example).single().description)
        assertTrue(item.score("Workshop notes") > item.score("brief"))
        assertEquals(0, item.score("absent"))
        val json = "[$record,$record,${record.replace("NVIDIA", "unknown")}]"
        val listed = PublicCatalog.readArray(json.byteInputStream(), AddonKind.Skill, 1024)
        assertEquals(listOf(item), listed)
        refused { PublicCatalog.readArray(json.byteInputStream(), AddonKind.Skill, 12) }
        refused { PublicCatalog.readArray("[$record".byteInputStream(), AddonKind.Skill, 1024) }
        refused { ByteArrayInputStream(ByteArray(64)).limitedText(63) }
    }

    @Test fun pluginTargetsAndCredentialsAreBoundToTheReviewedCommit() {
        val listing = obj("name" to "garden", "repo" to "https://github.com/studio/garden", "tier" to "verified",
            "capabilities" to obj("providesTools" to listOf("find"), "requiresEnv" to listOf("GARDEN_KEY")))
        assertEquals("Certified", PublicCatalog.parse(listing, AddonKind.Plugin)?.tier)
        assertEquals(listOf("GARDEN_KEY"), PublicCatalog.parse(listing, AddonKind.Plugin)?.needs)
        for (bad in listOf("http://studio.example.test", "https://user@studio.example.test", "https://studio.example.test?key=value")) {
            assertNull(PublicCatalog.parse(listing.put("repo", bad), AddonKind.Plugin))
        }
        assertNull(pluginOrigin("../garden"))
        assertNull(pluginOrigin("studio/garden#latest"))
        assertEquals("studio/garden", pluginOrigin("https://github.com/studio/garden/"))
        val revision = "a".repeat(40)
        val permissions = obj("declared" to listOf("files"), "hash" to "reviewed")
        val result = obj("agent" to true, "ok" to true, "sha" to revision, "capabilities" to permissions)
        val payload = PluginReview.read(result).install("garden", true)
        assertEquals(revision, payload.getString("inspected_sha"))
        assertEquals(revision, payload.nested("capability_consent").id("sha"))
        assertEquals("reviewed", payload.nested("capability_consent").id("hash"))
        assertFalse(payload.has("force"))
        refused { PluginReview.read(result.put("scan_blocked", true)) }
        refused { PluginReview.read(result.put("scan_blocked", false).put("sha", "trunk")) }
        permissions.remove("hash")
        refused { PluginReview.read(result.put("sha", revision)) }
        refused { pluginOutcome(obj("ok" to true, "consent_required" to true)) }
    }

    @Test fun pluginSettingsOnlyExposeTypedNonSecretFields() {
        val hidden = "private-fixture-marker"
        val fields = listOf(obj("type" to "secret", "env" to "GARDEN_KEY", "value" to hidden),
            obj("type" to "string", "key" to "apiKey", "value" to hidden),
            obj("type" to "string", "key" to "webhook_token", "value" to hidden),
            obj("type" to "boolean", "key" to "compact", "value" to false))
        val sample = obj("name" to "garden", "key" to "garden", "settings_schema" to fields)
        val plugin = parsePlugins(obj("plugins" to listOf(sample))).single()
        assertFalse(plugin.toString().contains(hidden))
        assertEquals(listOf("GARDEN_KEY"), plugin.keys)
        assertEquals("compact", plugin.fields.single().key)
        assertFalse(parsePlugins(obj("plugins" to listOf(sample, sample))).any { it.editable })
    }

    @Test fun gatewayProjectRequiresMatchingSessionOwnerAndTrustedHost() {
        val url = "https://backend.composio.dev/tool_router/v3/trs_garden/mcp"
        assertEquals("trs_garden", composioSessionId(url))
        assertNull(composioSessionId("$url?code=private"))
        for (bad in listOf("https://evilcomposio.dev", "https://user@composio.dev", "https://composio.dev.example.test",
            "http://backend.composio.dev", "https://backend.composio.dev:81/")) assertFalse(trustedComposio(bad))
        val record = ProjectRecord("garden", "trs_garden", false)
        val reply = obj("session_id" to "trs_garden", "mcp" to obj("url" to url), "config" to obj("user_id" to "garden"))
        assertEquals(record, verifiedProject(reply, "garden", record).record)
        refused { verifiedProject(reply, "different", record) }
        refused { verifiedProject(reply.put("session_id", "other"), "garden", record) }
        val home = obj("name" to "default", "ui_meta" to obj("dispatch-composio" to record.wire()),
            "ui_meta_revisions" to obj("dispatch-composio" to 7))
        val state = projectFrom(obj("profiles" to listOf(home), "install_id" to "workshop"))
        assertEquals(record, state.record)
        assertEquals(7L, state.revision)
        refused { projectFrom(obj("profiles" to listOf(home, home))) }
        refused { projectFrom(obj("profiles" to listOf(obj("name" to "garden")))) }
    }

    @Test fun toolRestrictionsPreserveOtherRulesAndRespectTheGateway() {
        val data = obj("source" to "config", "tools" to obj("exclude" to listOf("remove"), "permissions" to obj("share" to "needs_approval")))
        val policy = readFilter(data, obj("toolPermissions" to true, "toolPermissionsAsk" to true))
        assertEquals("blocked", policy.level("remove"))
        assertEquals("needs_approval", policy.level("share"))
        val change = policy.change("add", "auto_review")
        assertEquals(listOf("remove"), change.strings("exclude"))
        assertEquals("auto_review", change.nested("permissions").id("add"))
        assertFalse(change.nested("permissions").has("share"))
        refused { readFilter(data, null).change("add", "needs_approval") }
        refused { readFilter(obj("source" to "config", "tools" to obj("include" to listOf("*"))), null) }
        refused { readFilter(obj("source" to "config", "tools" to obj("include" to listOf("a"), "exclude" to listOf("b"))), null) }
        assertFalse(McpDraft(name = "composio", address = "https://studio.example.test").valid)
        assertFalse(McpDraft(name = "garden", address = "https://studio.example.test", extraNames = "Authorization").valid)
        assertFalse(McpDraft(name = "garden", web = false, command = "worker", extraNames = "PATH").valid)
        assertTrue(McpDraft(name = "garden", web = false, command = "worker", arguments = "serve\nnotes").valid)
    }

    @Test fun batchedRulesRetainUndiscoveredToolsAndStoredApprovalPolicies() {
        val base = ToolFilter(null, setOf("retired", "read"), mapOf(
            "write" to "needs_approval", "old" to "auto_review", "read" to "auto_review"), true, true)
        val changes = linkedMapOf("write" to "blocked", "read" to "needs_approval")
        val patch = base.patch(changes)
        assertEquals(listOf("retired", "write"), patch.strings("exclude"))
        assertEquals(listOf("read"), patch.nested("permissions").namesList().toList())
        assertEquals("needs_approval", patch.nested("permissions").id("read"))
        val saved = base.revised(changes)
        assertEquals("needs_approval", saved.permissions.getValue("write"))
        assertEquals("blocked", saved.level("write"))
        assertEquals("auto_review", saved.level("old"))
        assertTrue(saved.verifiedBy(saved))
        assertFalse(saved.verifiedBy(saved.copy(permissions = saved.permissions - "old")))
        assertFalse(saved.verifiedBy(saved.copy(exclude = setOf("write"))))
        assertFalse(saved.verifiedBy(saved.copy(asks = false)))
        assertEquals("blocked", base.level("read"))
        assertEquals("needs_approval", base.level("write"))
    }

    @Test fun batchedRulesRetainTheScopeOfOlderIncludeLists() {
        val old = ToolFilter(linkedSetOf("hidden", "read"), emptySet(), emptyMap(), false, false)
        val patch = old.patch(mapOf("read" to "blocked", "lookup" to "always_allow"))
        assertEquals(listOf("hidden", "lookup"), patch.strings("include"))
        assertFalse(patch.has("permissions") || patch.has("exclude"))
        refused { old.patch(mapOf("lookup" to "always_allow", "read" to "needs_approval")) }
        refused { old.patch(mapOf("read" to "blocked", "*" to "always_allow")) }
        refused { old.patch(emptyMap()) }
        val restricted = old.copy(enforced = true, asks = false)
        assertEquals(listOf("always_allow", "blocked"), restricted.choices("lookup"))
        refused { restricted.patch(mapOf("read" to "auto_review")) }
    }

    @Test fun managedRulesRespectOrganizationLayerAndMemberRevision() {
        val member = obj("kind" to "member", "revision" to "v7", "body" to obj("mode" to "deny", "tools" to obj("garden" to listOf("edit"))))
        val company = obj("kind" to "org", "body" to obj("mode" to "unrestricted", "tags" to obj("disable" to listOf("external"))))
        val inventory = obj("connector" to "garden", "tools" to listOf(obj("slug" to "find"),
            obj("slug" to "share", "hints" to listOf("external")), obj("slug" to "edit")))
        val rules = readRules("garden", obj("layers" to listOf(member, company)), inventory)
        assertTrue(rules.enabled)
        assertTrue(rules.tools.single { it.slug == "share" }.locked)
        refused { rules.change("garden", true, "share") }
        val saved = rules.change("garden", false, "find")
        assertEquals("v7", saved.id("expected_revision"))
        assertEquals(setOf("edit", "find"), saved.nested("change").strings("disabled_tools").toSet())
        refused { rules.copy(stale = true).change("garden", true, "edit") }
        refused { rules.copy(locked = true).change("garden", false) }
        assertEquals("editor-desk", normalizedAlias(" Editor Desk "))
        assertNull(normalizedAlias("two/accounts"))
        val target = obj("name" to "garden", "state" to "pending", "connect_url" to "https://example.test/login")
        val flow = accountFlow(obj("targets" to listOf(target), "op_id" to "first"), "garden", "")
        refused { accountFlow(obj("targets" to listOf(target), "op_id" to "other"), "garden", "", flow) }
        val success = obj("targets" to listOf(obj("name" to "garden", "state" to "connected")), "settled" to true)
        assertNull(accountFlow(success, "garden", ""))
        refused { accountFlow(success, "garden", "", flow) }
        refused { accountFlow(success, "other", "") }
        refused { accountFlow(obj("targets" to listOf(target)), "garden", "") }
    }
}
