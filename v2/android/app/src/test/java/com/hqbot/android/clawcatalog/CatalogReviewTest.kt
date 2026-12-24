package com.hqbot.android.clawcatalog

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CatalogReviewTest {
    @Test fun skillInstallUsesTheSelectedReleaseAndAuthoritativeReferenceOnly(): Unit = runBlocking {
        val fixture = CatalogFixture()
        val detail = fixture.skill(version = "2.0.0")
        assertNull(fixture.reviewer.stage(detail, null))
        assertNull(fixture.reviewer.stage(detail, "2.1.0"))
        val review = fixture.stage(detail)
        assertNull(fixture.reviewer.stage(detail, "2.0.0"))
        fixture.capture()
        fixture.reads.clear()
        assertEquals(CatalogOutcome.Unknown, fixture.reviewer.confirm(review))
        assertEquals(listOf("skills.search", "skills.detail", "skills.status", "skills.status"),
            fixture.reads.map { it.first })
        val (method, params) = fixture.writes.single()
        assertEquals("skills.install", method)
        params.assertFields("source" to "clawhub", "agentId" to "otto", "slug" to "@ivy/star-chart",
            "version" to "2.0.0", "timeoutMs" to 90_000)
        assertConsumed(requireNotNull(fixture.retained))
        assertEquals(CatalogOutcome.Expired, fixture.reviewer.confirm(review))
        assertEquals(1, fixture.writes.size)
        assertTrue(fixture.reviewer.uncertain)
        assertNull(fixture.reviewer.stage(detail, "2.0.0"))
    }

    @Test fun pluginSelectorsAreExclusiveAndNeverInventAVersionParameter(): Unit = runBlocking {
        for (id in listOf("paper-atlas", "bird-calls")) {
            val fixture = CatalogFixture()
            val detail = fixture.plugin(id)
            assertTrue(detail.change is CatalogChange.InstallPlugin)
            assertEquals(detail.versions.single(), detail.activeVersion)
            fixture.capture()
            fixture.reads.clear()
            assertEquals(CatalogOutcome.Unknown, fixture.approve(detail))
            assertEquals(listOf("plugins.catalog.browse", "plugins.catalog.get", "plugins.inspect",
                "plugins.list", "plugins.list"), fixture.reads.map { it.first })
            val (method, params) = fixture.writes.single()
            assertEquals("plugins.install", method)
            if (id == "paper-atlas") {
                params.assertFields("source" to "official", "pluginId" to id, "mode" to "install", "enable" to true)
            } else {
                params.assertFields("source" to "clawhub", "packageName" to "@wren/bird-calls",
                    "mode" to "install", "enable" to true)
            }
        }
    }

    @Test fun togglesUseOnlyGatewayWideBooleanConfig(): Unit = runBlocking {
        val skill = CatalogFixture()
        skill.capture()
        assertEquals(CatalogOutcome.Unknown, skill.approve(skill.installedSkill()))
        assertEquals("skills.update", skill.writes.single().first)
        skill.writes.single().second.assertFields("skillKey" to "field-notes", "enabled" to false)
        val plugin = CatalogFixture()
        plugin.capture()
        assertEquals(CatalogOutcome.Unknown, plugin.approve(plugin.installedPlugin("sound-book")))
        assertEquals("plugins.setEnabled", plugin.writes.single().first)
        plugin.writes.single().second.assertFields("pluginId" to "sound-book", "enabled" to true)
    }

    @Test fun interactiveSampleConfirmsActualReadbackAndKeepsItLocal(): Unit = runBlocking {
        val fixture = CatalogFixture()
        assertEquals(CatalogOutcome.Verified, fixture.approve(fixture.skill(version = "2.0.0")))
        val installed = fixture.installedSkill("star-chart")
        assertEquals("2.0.0", installed.activeVersion)
        assertEquals("@ivy", installed.card.publisher)
        assertNull(fixture.skill().change)
        assertEquals(CatalogOutcome.Verified, fixture.approve(installed))
        assertEquals("Disabled", fixture.installedSkill("star-chart").card.state)
        assertEquals(CatalogOutcome.Verified, fixture.approve(fixture.installedSkill("star-chart")))
        assertEquals("Ready", fixture.installedSkill("star-chart").card.state)
        for (id in listOf("paper-atlas", "bird-calls")) {
            assertEquals(CatalogOutcome.Verified, fixture.approve(fixture.plugin(id)))
            assertNull(fixture.plugin(id).change)
            assertEquals("Enabled", fixture.installedPlugin(id).card.state)
            assertEquals(CatalogOutcome.Verified, fixture.approve(fixture.installedPlugin(id)))
            assertEquals("Disabled", fixture.installedPlugin(id).card.state)
        }
        val next = CatalogFixture()
        assertNotNull(next.skill().change)
        assertNotNull(next.plugin().change)
        assertFalse(next.reader.skills().rows.any { it.card.id == "star-chart" })
    }

    @Test fun dismissalExpiryAndBackgroundInvalidateApprovalWithoutResubmission(): Unit = runBlocking {
        val fixture = CatalogFixture()
        val detail = fixture.skill()
        val cancelled = fixture.stage(detail)
        fixture.reviewer.cancel(cancelled)
        assertEquals(CatalogOutcome.Expired, fixture.reviewer.confirm(cancelled))
        val expired = fixture.stage(detail)
        fixture.time += 120_001
        assertEquals(CatalogOutcome.Expired, fixture.reviewer.confirm(expired))
        val paused = fixture.stage(detail)
        fixture.reviewer.foreground(false)
        assertNull(fixture.reviewer.stage(detail, detail.activeVersion))
        fixture.reviewer.foreground(true)
        assertEquals(CatalogOutcome.Expired, fixture.reviewer.confirm(paused))
        val closed = fixture.stage(detail)
        fixture.reviewer.close()
        assertEquals(CatalogOutcome.Expired, fixture.reviewer.confirm(closed))
        assertNull(fixture.retained)
    }

    @Test fun everyRequiredPermissionAndOwnerAreCheckedAgainBeforeIssue(): Unit = runBlocking {
        for (method in listOf("plugins.list", "plugins.catalog.browse", "plugins.catalog.get", "plugins.inspect",
            "plugins.install")) {
            val fixture = CatalogFixture()
            val review = fixture.stage(fixture.plugin())
            fixture.denied.add(method)
            assertEquals(CatalogOutcome.Expired, fixture.reviewer.confirm(review))
            assertNull(fixture.retained)
        }
        val fixture = CatalogFixture()
        val review = fixture.stage(fixture.installedSkill())
        fixture.active = false
        assertEquals(CatalogOutcome.Expired, fixture.reviewer.confirm(review))
        assertNull(fixture.retained)

        for (owner in listOf(fixture.source.owner.copy(readOnly = true), fixture.source.owner.copy(profiles = listOf("ivy")))) {
            val locked = CatalogFixture(owner)
            val detail = locked.plugin()
            assertNotNull(detail.change)
            assertNull(locked.reviewer.stage(detail, detail.activeVersion))
            assertNull(locked.retained)
        }
    }

    @Test fun lossOfForegroundDuringValidationOrConsumptionStopsTheWrite(): Unit = runBlocking {
        val fixture = CatalogFixture()
        val review = fixture.stage(fixture.plugin())
        fixture.intercept = { method, _ ->
            if (method == "plugins.inspect") {
                fixture.reviewer.foreground(false)
                fixture.reviewer.foreground(true)
            }
        }
        assertEquals(CatalogOutcome.Changed, fixture.reviewer.confirm(review))
        assertNull(fixture.retained)

        val late = CatalogFixture()
        late.beforeConsume = {
            late.reviewer.foreground(false)
            late.reviewer.foreground(true)
        }
        late.capture()
        assertEquals(CatalogOutcome.Expired, late.approve(late.skill()))
        assertTrue(late.writes.isEmpty())
        assertConsumed(requireNotNull(late.retained))
    }

    @Test fun aHostCannotQueueAnUnconsumedRequest(): Unit = runBlocking {
        val fixture = CatalogFixture()
        fixture.dispatch = { JSONObject().put("ok", true) }
        assertEquals(CatalogOutcome.Expired, fixture.approve(fixture.plugin()))
        assertConsumed(requireNotNull(fixture.retained))
        assertFalse(fixture.reviewer.uncertain)
    }

    @Test fun aFreshConnectionWithIdenticalDataCannotUseAnOldDetail(): Unit = runBlocking {
        val old = CatalogFixture()
        val next = CatalogFixture()
        val previous = old.skill()
        val current = next.skill()
        assertEquals(previous.card, current.card)
        assertNull(next.reviewer.stage(previous, previous.activeVersion))
        val stale = old.stage(previous)
        assertEquals(CatalogOutcome.Expired, next.reviewer.confirm(stale))
        assertNull(next.retained)
        val review = next.stage(current)
        next.beforeConsume = { next.denied += it.method }
        next.capture()
        assertEquals(CatalogOutcome.Expired, next.reviewer.confirm(review))
        assertTrue(next.writes.isEmpty())
    }

    @Test fun twoConcurrentConfirmationsOnlyReachOneSubmit(): Unit = runBlocking {
        val fixture = CatalogFixture()
        val review = fixture.stage(fixture.skill())
        val entered = CompletableDeferred<Unit>()
        val proceed = CompletableDeferred<Unit>()
        val reader = fixture.reader
        val gate = ReviewedCatalogAction.Reviewer(reader, { action ->
            entered.complete(Unit)
            proceed.await()
            fixture.source.submit(action)
        }).apply { foreground(true) }
        val selected = requireNotNull(gate.stage(review.detail, review.detail.activeVersion))
        val pending = async { gate.confirm(selected) }
        try {
            withTimeout(5_000L) { entered.await() }
            assertEquals(CatalogOutcome.Expired, gate.confirm(selected))
            assertNull(gate.stage(review.detail, review.detail.activeVersion))
        } finally {
            proceed.complete(Unit)
        }
        assertEquals(CatalogOutcome.Verified, pending.await())
    }

    @Test fun lostOrContradictoryReceiptNeverRetriesEvenIfInventoryChanged(): Unit = runBlocking {
        for (kind in listOf("lost", "denied", "consent", "warning", "wrong-version", "wrong-owner",
            "wrong-status", "not-installed", "wrong-publisher", "empty", "nested-id", "nested-warning")) {
            val fixture = CatalogFixture()
            var calls = 0
            fixture.dispatch = { action ->
                calls++
                val reply = fixture.source.submit(action)
                when (kind) {
                    "lost" -> error("Do not display this failure")
                    "denied" -> reply.put("ok", false)
                    "consent" -> reply.put("capabilityConsentCode", "PLUGIN_CAPABILITY_CONSENT_REQUIRED")
                    "warning" -> reply.put("installPolicyCode", "INSTALL_POLICY_WARNING_ACKNOWLEDGEMENT_REQUIRED")
                    "wrong-version" -> reply.put("version", "7.0.0")
                    "wrong-owner" -> reply.put("accountId", "elsewhere")
                    "wrong-status" -> reply.put("status", "disabled")
                    "not-installed" -> reply.put("installed", false)
                    "wrong-publisher" -> reply.put("author", "another")
                    "empty" -> JSONObject()
                    "nested-id" -> reply.put("plugin", JSONObject().put("id", "other"))
                    else -> reply.put("result", JSONObject().put("requiresApproval", true))
                }
            }
            val review = fixture.stage(fixture.plugin())
            assertEquals(CatalogOutcome.Unknown, fixture.reviewer.confirm(review))
            assertTrue(fixture.reviewer.uncertain)
            assertEquals(CatalogOutcome.Expired, fixture.reviewer.confirm(review))
            assertEquals(1, calls)
            assertEquals("plugins.list", fixture.reads.last().first)
        }
    }

    @Test fun gatewayReceiptMustMatchTheToggleAndItsVersion(): Unit = runBlocking {
        for (field in listOf("version", "status", "applied", "pluginId", "packageName", "disabled")) {
            val fixture = CatalogFixture()
            fixture.dispatch = { action ->
                val receipt = fixture.source.submit(action)
                when (field) {
                    "version" -> receipt.put("version", "1.8.1")
                    "status" -> receipt.put("status", "enabled")
                    "applied" -> receipt.put("applied", false)
                    "pluginId" -> receipt.put("pluginId", "other")
                    "packageName" -> receipt.put("packageName", "@other/gallery")
                    else -> receipt.put("disabled", false)
                }
            }
            assertEquals(field, CatalogOutcome.Unknown, fixture.approve(fixture.installedPlugin()))
            assertTrue(fixture.reviewer.uncertain)
        }
        val confirmed = CatalogFixture()
        confirmed.dispatch = { action ->
            confirmed.source.submit(action).put("status", "disabled").put("restartRequired", true)
        }
        assertEquals(CatalogOutcome.Restart, confirmed.approve(confirmed.installedPlugin()))
    }

    @Test fun mismatchedReadbackOrMissingPublisherCannotConfirmASuccess(): Unit = runBlocking {
        for (field in listOf("version", "source", "publisher", "state")) {
            val fixture = CatalogFixture()
            fixture.dispatch = { action ->
                val receipt = fixture.source.submit(action)
                fixture.intercept = { method, response ->
                    if (method == "plugins.list") {
                        val row = response.getJSONArray("plugins").getJSONObject(0)
                        when (field) {
                            "version" -> row.put("version", "9.0.0")
                            "source" -> row.put("origin", "clawhub")
                            "publisher" -> row.put("author", "another")
                            "state" -> row.put("enabled", false)
                        }
                    }
                }
                receipt
            }
            assertEquals(CatalogOutcome.Unknown, fixture.approve(fixture.plugin()))
        }
        val fixture = CatalogFixture()
        fixture.dispatch = { action ->
            val receipt = fixture.source.submit(action)
            fixture.intercept = { method, response ->
                if (method == "skills.status") {
                    val hub = response.getJSONArray("skills").getJSONObject(3).getJSONObject("clawhub")
                    hub.remove("ownerHandle")
                    hub.remove("installRef")
                }
            }
            receipt
        }
        assertEquals(CatalogOutcome.Unknown, fixture.approve(fixture.skill()))
    }
}
