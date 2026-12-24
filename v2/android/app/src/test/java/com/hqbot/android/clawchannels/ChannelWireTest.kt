package com.hqbot.android.clawchannels

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ChannelWireTest {
    private val sample = ChannelSample(1_800_000_000_000L)
    private val owner = sample.owner

    @Test fun exactMethodsAndSeparateGrants() {
        assertEquals(mapOf(
            "channels.status" to "operator.read",
            "config.get" to "operator.admin",
            "config.schema.lookup" to "operator.admin",
        ), channelReadScopes)
        assertEquals(mapOf("channels.status" to "operator.write"), channelCheckScopes)
        val status = ChannelRead.Status.params()
        assertEquals(1, status.length())
        assertEquals(false, status.opt("probe"))
        assertEquals(0, ChannelRead.Config.params().length())
        val schema = ChannelRead.Schema.params("telegram")
        assertEquals(1, schema.length())
        assertEquals("channels.telegram", schema.getString("path"))
        assertThrows(IllegalArgumentException::class.java) { ChannelRead.Status.params("telegram") }
        for (bad in listOf("a.b", "a/b", "a b", " a", "..", "constructor", "__proto__", "a\nb", "a".repeat(100))) {
            assertThrows(IllegalArgumentException::class.java) { ChannelRead.Schema.params(bad) }
        }
        val attempted = mutableSetOf<String>()
        var write = false
        val grants = ChannelGrants({ attempted.add(it); it == CHANNEL_STATUS }, { write && it == CHANNEL_STATUS })
        fun snapshot(readOnly: Boolean = false) = channelOwner("sample", "Otto", listOf("Otto"), readOnly, grants)
        assertTrue(snapshot().available)
        assertFalse(snapshot().mayCheck)
        assertFalse(snapshot().mayInspect)
        write = true
        assertTrue(snapshot().mayCheck)
        assertFalse(snapshot(readOnly = true).mayCheck)
        assertEquals(channelReadScopes.keys, attempted)
        assertFalse(grants("channels.status.extra"))
        val justMethods = channelOwner("sample", "Otto", listOf("Otto"), false) { it == CHANNEL_STATUS }
        assertTrue(justMethods.available)
        assertFalse(justMethods.mayCheck)
        assertFalse(channelOwner("sample", "Otto", listOf("Otto"), false) { it.startsWith("config.") }.available)
    }

    @Test fun orderedUnionAndAccountFallbackMatchNativeStatus() {
        val payload = JSONObject().put("channelOrder", JSONArray().put("telegram").put("telegram"))
            .put("channelLabels", JSONObject().put("telegram", "Desk Bot"))
            .put("channelMeta", JSONArray().put(JSONObject().put("id", "bridge").put("label", "Bridge")))
            .put("channels", JSONObject().put("slack", JSONObject().put("configured", false)))
            .put("channelAccounts", JSONObject().put("telegram", JSONArray()
                .put(JSONObject().put("id", "desk").put("configured", true).put("connected", true)
                    .put("mode", "polling").put("dmPolicy", "pairing").put("lastInboundAt", 1_800_000_000L))
                .put(JSONObject().put("accountId", "lab").put("configured", true).put("running", false)
                    .put("lastInboundAt", 1_800_000_030_000L))))
            .put("channelDefaultAccountId", JSONObject().put("telegram", "lab"))
        val directory = owner.status(payload)
        assertEquals(listOf("telegram", "bridge", "slack"), directory.channels.map { it.id })
        val row = directory.connected.single()
        assertEquals("Desk Bot", row.name)
        assertEquals("lab", row.defaultId)
        assertEquals("Running", row.state)
        assertEquals(true, row.facts.connected)
        assertEquals(1_800_000_030_000L, row.facts.lastInbound)
        assertEquals(1_800_000_000_000L, row.accounts.first().facts.lastInbound)
        assertEquals("Polling", row.accounts.first().facts.mode)
        assertEquals("Pairing required", row.accounts.first().facts.dmPolicy)
        assertEquals(listOf("Connected", "Stopped"), row.accounts.map { it.state })
        assertTrue(row.matches("LAB"))
        assertEquals("Bridge", directory["bridge"]?.name)
        assertEquals(listOf("Status unavailable", "Not set up"), directory.available.map { it.state })
    }

    @Test fun privateFieldsAndFreeTextNeverBecomeDiagnosticsOrRecovery() {
        val marker = "excluded-marker"
        val account = JSONObject().put("accountId", "desk").put("name", "Private $marker")
            .put("phoneNumber", marker).put("selfE164", marker).put("e164", marker)
            .put("botUsername", marker).put("rawJSON", marker).put("credentials", marker)
            .put("lastError", marker).put("healthState", marker).put("mode", marker).put("dmPolicy", marker)
            .put("probe", JSONObject().put("ok", false).put("message", marker).put("status", marker)
                .put("error", marker).put("bot", JSONObject().put("username", marker)))
        val payload = JSONObject().put("channelAccounts", JSONObject().put("telegram", JSONArray()
            .put(account).put(JSONObject().put("accountId", marker).put("private", true))))
            .put("channelLabels", JSONObject().put("telegram", "Bearer $marker"))
            .put("channelDetailLabels", JSONObject().put("telegram", marker))
            .put("channelDefaultAccountId", JSONObject().put("telegram", marker))
            .put("warnings", JSONArray().put(marker)).put("partial", true)
            .put("statusIssues", JSONArray().put(JSONObject().put("channel", "telegram").put("accountId", "desk")
                .put("kind", "timeout").put("message", marker).put("fix", marker))
                .put(JSONObject().put("message", marker).put("kind", marker)))
        val directory = owner.status(payload)
        val row = directory.channels.single()
        assertFalse(directory.channels.toString().contains(marker))
        assertFalse(row.matches(marker))
        assertTrue(directory.partial)
        assertEquals(1, directory.warnings)
        assertEquals(setOf(ChannelIssue.Service), directory.issues)
        assertEquals("Telegram", row.name)
        assertNull(row.defaultId)
        assertTrue(row.incomplete)
        assertEquals("Needs attention", row.state)
        assertEquals("desk", row.accounts.single().name)
        assertEquals(setOf(ChannelIssue.Timeout, ChannelIssue.Check), row.accounts.single().issues)
        assertEquals(false, row.accounts.single().facts.probePassed)
        assertFalse(directory.canCheckAll)
    }

    @Test fun unavailableAndInvalidDetailsDoNotBecomeNegativeReadingsOrAnotherAccount() {
        val payload = JSONObject().put("channels", JSONObject()
            .put("signal", JSONObject().put("configured", "true").put("running", 1).put("lastInboundAt", -1))
            .put("slack", JSONObject().put("configured", true).put("enabled", false))
            .put("excluded", JSONObject().put("isSensitive", true)))
            .put("channelAccounts", JSONObject().put("signal", JSONArray()
                .put(JSONObject().put("accountId", "a")).put(JSONObject().put("accountId", "a"))
                .put(JSONObject().put("accountId", "other").put("channel", "slack"))
                .put(JSONObject().put("accountId", "b").put("id", "different"))
                .put(JSONObject().put("accountId", "hidden").put("visible", false))
                .put(JSONObject().put("id", "abc").put("probe", JSONObject().put("ok", "true")))))
        val status = owner.status(payload)
        val signal = checkNotNull(status["signal"])
        assertNull(status["excluded"])
        assertTrue(status.partial)
        assertTrue(signal.incomplete)
        assertEquals("abc", signal.accounts.single().id)
        assertNull(signal.accounts.single().facts.probePassed)
        assertNull(signal.facts.configured)
        assertNull(signal.facts.lastInbound)
        assertEquals("Status unavailable", signal.state)
        assertEquals("Disabled", status["slack"]?.state)
        assertTrue(owner.status(JSONObject().put("channels", JSONObject())).channels.isEmpty())
        for (invalid in listOf(JSONObject(), JSONObject().put("channelOrder", "telegram"),
            sample.status().put("ok", false), sample.status().put("stale", true),
            sample.status().put("private", true), sample.status().put("error", "excluded-marker"),
            sample.status().put("warnings", JSONObject()), sample.status().put("channelOrder",
                JSONArray().apply { repeat(257) { put("desk") } }))) {
            assertThrows(BadChannelReply::class.java) { owner.status(invalid) }
        }
    }

    @Test fun ownerChecksDistinguishGatewayAndChannelAccounts() {
        val valid = sample.status().put("accountId", owner.account).put("agentId", owner.profile)
        val parsed = owner.status(valid)
        assertEquals("desk", parsed["telegram"]?.accounts?.first()?.id)
        assertEquals("desk", parsed["slack"]?.accounts?.single()?.id)
        assertTrue(parsed["telegram"]!!.accounts.first().issues.isEmpty())
        assertTrue(ChannelIssue.Offline in parsed["slack"]!!.accounts.single().issues)
        for (key in listOf("accountId", "gatewayAccountId", "profile", "profileId", "agentId",
            "effectiveAgentId", "requestedAgentId")) {
            assertThrows(ChannelAccessChanged::class.java) { owner.status(sample.status().put(key, "other")) }
        }
        val other = sample.status()
        other.getJSONObject("channelAccounts").getJSONArray("telegram").getJSONObject(0).put("agentId", "other")
        assertThrows(ChannelAccessChanged::class.java) { owner.status(other) }
        assertFalse(owner.toString().contains(owner.account))
    }

    @Test fun settingsUseFirstPresentLayerAndOnlySelectedPublicFields() {
        val marker = "excluded-marker"
        val account = JSONObject().put("enabled", false).put("dmPolicy", "allowlist")
            .put("webhookUrl", marker).put("allowFrom", JSONArray().put(marker))
        val channel = JSONObject().put("enabled", true).put("groupPolicy", "open").put("mode", marker)
            .put("raw", marker).put("historyLimit", 5).put("botToken", marker)
            .put("accounts", JSONObject().put("desk", account).put("lab", JSONObject().put("historyLimit", 89)))
        val layer = JSONObject().put("channels", JSONObject().put("telegram", channel)
            .put("slack", JSONObject().put("historyLimit", 72)))
        val reply = JSONObject().put("sourceConfig", layer).put("config", JSONObject()).put("hash", marker)
            .put("raw", marker).put("valid", false)
        val props = JSONObject().put("enabled", JSONObject()).put("historyLimit", JSONObject().put("sensitive", true))
            .put("streaming", JSONObject()).put("botToken", JSONObject().put("description", marker))
        val schema = owner.schema(JSONObject().put("path", "channels.telegram")
            .put("hint", JSONObject().put("help", marker)).put("schema", JSONObject().put("properties", props)),
            "telegram")
        val settings = owner.configuration(reply, "telegram", "desk", schema)
        assertFalse(settings.toString().contains(marker))
        assertFalse(schema.toString().contains(marker))
        assertEquals(listOf(ChannelFact("Enabled", "On"), ChannelFact("Groups", "Open")), settings.channel)
        assertEquals(listOf(ChannelFact("Enabled", "Off"), ChannelFact("Direct messages", "Allowlist")), settings.overrides)
        assertEquals(listOf("Streaming"), settings.available)
        assertEquals(false, settings.valid)
        assertTrue(owner.configuration(reply, "telegram", null).overrides.isEmpty())
        val fallback = JSONObject().put("sourceConfig", JSONObject.NULL).put("resolved", layer).put("config", JSONObject())
        assertEquals(3, owner.configuration(fallback, "telegram", null).channel.size)
        fallback.put("sourceConfig", JSONObject().put("protected", true))
        assertThrows(BadChannelReply::class.java) { owner.configuration(fallback, "telegram", null) }
        assertThrows(BadChannelReply::class.java) { owner.schema(JSONObject().put("path", "channels.slack"), "telegram") }
        assertThrows(BadChannelReply::class.java) { owner.configuration(JSONObject().put("raw", marker), "telegram", null) }
        assertThrows(ChannelAccessChanged::class.java) { owner.configuration(reply.put("agentId", "other"), "telegram", null) }
    }

    @Test fun hiddenAccountOverridesAndConflictingIdsStayOutOfTheSettingsView() {
        val reply = sample.read(ChannelRead.Config, JSONObject())
        val properties = JSONObject().put("linkPreview", JSONObject().put("writeOnly", true))
        val rules = JSONObject().put("additionalProperties", JSONObject().put("properties", properties))
        val schema = owner.schema(JSONObject().put("schema", JSONObject().put("properties",
            JSONObject().put("accounts", rules))), "telegram")
        val settings = owner.configuration(reply, "telegram", "desk", schema)
        assertTrue(settings.overrides.isEmpty())
        assertTrue(settings.channel.isNotEmpty())
        reply.getJSONObject("sourceConfig").getJSONObject("channels").getJSONObject("telegram")
            .getJSONObject("accounts").getJSONObject("desk").put("id", "alerts")
        assertThrows(BadChannelReply::class.java) { owner.configuration(reply, "telegram", "desk") }
    }

    @Test fun oneAccountCannotVouchForAnotherAccountsMissingCheck() {
        val before = owner.status(sample.status())
        val review = ChannelReview(before, before["telegram"], 0)
        val reply = sample.status()
        reply.getJSONObject("channelAccounts").getJSONArray("telegram").getJSONObject(1).remove("probe")
        assertEquals(ChannelNotice.PartialCheck, owner.status(reply).outcome(review))
        val account = reply.getJSONObject("channelAccounts").getJSONArray("telegram").getJSONObject(0)
        account.remove("probe")
        assertEquals(ChannelNotice.NoResult, owner.status(reply).outcome(review))
    }
}
