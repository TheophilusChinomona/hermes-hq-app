package com.hqbot.android.clawchannels

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ChannelSessionTest {
    private class Fixture(adjust: (ChannelOwner) -> ChannelOwner = { it }) {
        val sample = ChannelSample(1_800_000_000_000L)
        val owner = adjust(sample.owner)
        var current = true
        var clock = 1_000L
        val reads = mutableListOf<ChannelRead>()
        val requests = mutableListOf<ReviewedChannelCheck>()
        var respond: suspend (ChannelRead, JSONObject) -> JSONObject = { op, params -> sample.read(op, params) }
        var submit: suspend (ReviewedChannelCheck) -> JSONObject = sample.link.submit
        val session = ReviewedChannelCheck.Session(ChannelLink(
            owner, { current },
            rpc = { op, params ->
                reads.add(op)
                if (op == ChannelRead.Status) {
                    assertEquals(1, params.length())
                    assertEquals(false, params.opt("probe"))
                }
                respond(op, params)
            },
            submit = { check ->
                requests.add(check)
                submit(check)
            },
        )) { clock }
        val view get() = session.state.value

        suspend fun load(id: String? = null) {
            session.resume()
            session.refresh()
            if (id != null) open(id)
        }

        fun open(id: String) = session.openChannel(checkNotNull(view.snapshot?.get(id)))
        fun review(): ChannelReview {
            session.review(checkNotNull(view.snapshot), view.channel)
            return checkNotNull(view.review)
        }
    }

    @Test fun automaticReadsAndRetriesHaveOnlyPassiveStatusParameters() = runBlocking<Unit> {
        val f = Fixture()
        f.session.refresh()
        assertTrue(f.reads.isEmpty())
        f.load()
        f.open("telegram")
        val original = checkNotNull(f.view.channel)
        f.session.openAccount(original.accounts.last())
        assertEquals("alerts", f.view.account?.id)
        f.session.refresh()
        assertEquals("alerts", f.view.account?.id)
        f.session.pause()
        f.session.resume()
        f.session.refresh()
        assertEquals(List(3) { ChannelRead.Status }, f.reads)
        assertTrue(f.requests.isEmpty())
        assertTrue(f.session.back())
        assertEquals("telegram", f.view.channel?.id)
        assertTrue(f.session.back())
        assertTrue(f.view.atRoot)
        assertFalse(f.session.back())
    }

    @Test fun readOnlyAndMissingGrantsNeverMintChecksOrReadPrivilegedSettings() = runBlocking<Unit> {
        val statusOnly = Fixture { it.copy(reads = setOf(ChannelRead.Status), checkGranted = false) }
        statusOnly.load("slack")
        statusOnly.session.inspect(checkNotNull(statusOnly.view.selection))
        statusOnly.session.review(statusOnly.view.snapshot!!, statusOnly.view.channel)
        assertNull(statusOnly.view.review)
        assertEquals(listOf(ChannelRead.Status), statusOnly.reads)
        assertTrue(statusOnly.requests.isEmpty())
        for (adjust in listOf<(ChannelOwner) -> ChannelOwner>(
            { it.copy(readOnly = true) }, { it.copy(checkGranted = false) }, { it.copy(profiles = emptyList()) },
        )) {
            val f = Fixture(adjust)
            f.load()
            f.session.review(f.view.snapshot!!, null)
            assertNull(f.view.review)
            f.open("telegram")
            f.session.review(f.view.snapshot!!, f.view.channel)
            assertNull(f.view.review)
            assertTrue(f.requests.isEmpty())
        }
        for (adjust in listOf<(ChannelOwner) -> ChannelOwner>(
            { it.copy(reads = setOf(ChannelRead.Config)) }, { it.copy(account = "") },
            { it.copy(profile = "") }, { it.copy(profiles = listOf("Ivy")) },
            { it.copy(profiles = listOf(it.profile, it.profile)) },
        )) {
            val f = Fixture(adjust)
            f.load()
            assertNull(f.view.snapshot)
            assertTrue(f.reads.isEmpty())
            assertEquals(ChannelNotice.Access, f.view.notice)
        }
    }

    @Test fun selectionUsesChannelAndAccountIdentityAndNeverSubstitutesADefault() = runBlocking<Unit> {
        val f = Fixture()
        f.load("telegram")
        val other = f.view.snapshot!!["slack"]!!.accounts.single()
        f.session.openAccount(other)
        assertNull(f.view.account)
        f.session.openAccount(f.view.channel!!.accounts.first())
        assertEquals("Desk", f.view.account?.name)
        f.session.review(f.view.snapshot!!, f.view.channel)
        assertNull(f.view.review)
        f.respond = { _, _ -> f.sample.status().also {
            val rows = it.getJSONObject("channelAccounts").getJSONArray("telegram")
            rows.remove(0)
        } }
        f.session.refresh()
        assertEquals(ChannelNotice.MissingAccount, f.view.notice)
        assertEquals("telegram", f.view.channel?.id)
        assertNull(f.view.account)
        assertNull(f.view.selection?.accountId)
        f.respond = { _, _ -> JSONObject().put("channels", JSONObject().put("slack", JSONObject())) }
        f.session.refresh()
        assertTrue(f.view.atRoot)
        assertEquals(ChannelNotice.MissingChannel, f.view.notice)
        f.session.openAccount(other)
        assertNull(f.view.account)
    }

    @Test fun configurationIsExplicitScopedAndIndependentlyRecoverable() = runBlocking<Unit> {
        val f = Fixture { it.copy(readOnly = true) }
        f.load("telegram")
        f.session.openAccount(f.view.channel!!.accounts.first())
        val selection = f.view.selection!!
        assertEquals(listOf(ChannelRead.Status), f.reads)
        f.respond = { op, params ->
            if (op == ChannelRead.Schema) {
                assertEquals("channels.telegram", params.getString("path"))
                throw IllegalStateException("excluded-marker")
            }
            f.sample.read(op, params)
        }
        f.session.inspect(selection)
        assertEquals(listOf(ChannelRead.Status, ChannelRead.Schema, ChannelRead.Config), f.reads)
        assertEquals(true, f.view.settings?.schemaUnavailable)
        assertEquals(listOf(ChannelFact("Link previews", "Off")), f.view.settings?.overrides)
        assertTrue(f.session.back())
        assertEquals("desk", f.view.account?.id)
        assertNull(f.view.settings)
        f.respond = { _, _ -> throw IllegalStateException("excluded-marker") }
        f.session.inspect(selection)
        assertEquals(ChannelNotice.Settings, f.view.notice)
        assertTrue(f.view.inspecting)
        assertFalse(f.view.toString().contains("excluded-marker"))
        f.respond = { op, params -> f.sample.read(op, params) }
        f.session.inspect(selection)
        assertNotNull(f.view.settings)
        assertNull(f.view.notice)
        assertTrue(f.session.back())
        f.open("slack")
        val calls = f.reads.size
        f.session.inspect(selection)
        assertEquals(calls, f.reads.size)
        assertFalse(f.view.inspecting)
        assertTrue(f.requests.isEmpty())
    }

    @Test fun missingSchemaPermissionNeverFallsBackToAnotherMethod() = runBlocking<Unit> {
        val f = Fixture { it.copy(reads = it.reads - ChannelRead.Schema) }
        f.load("discord")
        f.session.inspect(f.view.selection!!)
        assertTrue(f.view.settings!!.channel.isEmpty())
        assertEquals(listOf(ChannelRead.Status, ChannelRead.Config), f.reads)
        assertTrue(f.session.back())
        f.session.pause()
        assertNull(f.view.settings)
        assertTrue(f.requests.isEmpty())
    }

    @Test fun onlyTheForegroundReviewCanBeConfirmedOnceForTheSelectedChannel() = runBlocking<Unit> {
        val f = Fixture()
        f.load("slack")
        f.session.review(f.view.snapshot!!, null)
        f.session.review(f.view.snapshot!!, f.view.snapshot!!["telegram"])
        assertNull(f.view.review)
        val review = f.review()
        f.session.confirm(ChannelReview(review.snapshot, review.target, review.openedAt))
        assertTrue(f.requests.isEmpty())
        f.submit = { request ->
            assertEquals("channels.status", request.method)
            assertEquals(listOf(ChannelRead.Status, ChannelRead.Status), f.reads)
            val params = request.consume()
            assertEquals(3, params.length())
            assertEquals(true, params.opt("probe"))
            assertEquals(30_000, params.getInt("timeoutMs"))
            assertEquals("slack", params.getString("channel"))
            assertThrows(IllegalStateException::class.java) { request.consume() }
            // An over-broad reply must not alter any other channel.
            JSONObject().put("channels", JSONObject()
                .put("slack", JSONObject().put("connected", true).put("probe", JSONObject().put("ok", true)))
                .put("telegram", JSONObject().put("enabled", false)))
                .put("channelAccounts", JSONObject().put("slack", JSONArray().put(
                    JSONObject().put("accountId", "desk").put("connected", true))))
        }
        f.session.confirm(review)
        f.session.confirm(review)
        assertEquals(1, f.requests.size)
        assertNull(f.view.review)
        assertEquals(ChannelNotice.Passed, f.view.notice)
        assertEquals("Running", f.view.channel?.state)
        assertEquals("Running", f.view.snapshot!!["telegram"]?.state)
        assertEquals(2, f.view.snapshot!!["telegram"]?.accounts?.size)
        assertThrows(IllegalStateException::class.java) { f.requests.single().consume() }
    }

    @Test fun allChannelReviewNeverAddsAnAccountOrProviderParameter() = runBlocking<Unit> {
        val f = Fixture()
        f.load()
        val review = f.review()
        assertNull(review.target)
        assertEquals(listOf("telegram", "slack", "signal"), review.rows.map { it.id })
        f.submit = { check ->
            val params = check.consume()
            assertEquals(2, params.length())
            assertEquals(true, params.opt("probe"))
            assertEquals(30_000, params.getInt("timeoutMs"))
            f.sample.status()
        }
        f.session.confirm(review)
        assertEquals(ChannelNotice.Attention, f.view.notice)
        assertEquals(1, f.requests.size)
        assertTrue(f.view.atRoot)
        f.session.refresh()
        assertEquals(1, f.requests.size)
    }

    @Test fun staleClicksDismissalTimeoutBackgroundAndDisposalRevokeReview() = runBlocking<Unit> {
        val f = Fixture()
        f.load("telegram")
        val oldSnapshot = f.view.snapshot!!
        f.session.refresh()
        assertEquals(oldSnapshot.channels, f.view.snapshot!!.channels)
        assertNotEquals(oldSnapshot, f.view.snapshot)
        f.session.review(oldSnapshot, oldSnapshot["telegram"])
        assertNull(f.view.review)
        val dismissed = f.review()
        assertTrue(f.session.back())
        f.session.confirm(dismissed)
        val expired = f.review()
        f.clock += ReviewedChannelCheck.Session.REVIEW_MS
        f.session.confirm(expired)
        assertEquals(ChannelNotice.Expired, f.view.notice)
        val background = f.review()
        f.session.pause()
        f.session.resume()
        f.session.confirm(background)
        assertNull(f.view.review)
        f.session.refresh()
        val closed = f.review()
        f.session.close()
        f.session.resume()
        f.session.confirm(closed)
        assertNull(f.view.snapshot)
        assertTrue(f.requests.isEmpty())
    }

    @Test fun freshComparisonRejectsAccountAndChannelChangesAndAccessLoss() = runBlocking<Unit> {
        val f = Fixture()
        f.load("telegram")
        val approval = f.review()
        f.respond = { _, _ -> f.sample.status().also {
            it.getJSONObject("channelAccounts").getJSONArray("telegram").put(JSONObject().put("accountId", "new"))
        } }
        f.session.confirm(approval)
        assertEquals(ChannelNotice.Changed, f.view.notice)
        assertEquals(3, f.view.channel?.accounts?.size)
        assertTrue(f.requests.isEmpty())
        f.session.back()
        val all = f.review()
        f.respond = { _, _ -> f.sample.status().also {
            it.getJSONObject("channels").getJSONObject("discord").put("configured", true)
        } }
        f.session.confirm(all)
        assertEquals(ChannelNotice.Changed, f.view.notice)
        assertTrue(f.requests.isEmpty())
        val revoked = f.review()
        f.respond = { _, _ -> f.current = false; f.sample.status() }
        f.session.confirm(revoked)
        assertEquals(ChannelNotice.Access, f.view.notice)
        assertNull(f.view.snapshot)
        assertTrue(f.requests.isEmpty())
    }

    @Test fun callbackCannotDelayOrReplayAnUnconsumedCheck() = runBlocking<Unit> {
        val f = Fixture()
        f.load("telegram")
        f.submit = { f.sample.status() }
        f.session.confirm(f.review())
        assertEquals(ChannelNotice.Unconfirmed, f.view.notice)
        assertTrue(f.view.stale)
        assertThrows(IllegalStateException::class.java) { f.requests.single().consume() }
        f.session.refresh()
        f.submit = { request ->
            f.current = false
            assertThrows(IllegalStateException::class.java) { request.consume() }
            f.sample.status()
        }
        f.session.confirm(f.review())
        assertNull(f.view.snapshot)
        assertEquals(ChannelNotice.Access, f.view.notice)
    }

    @Test fun duplicateConfirmationAndBackgroundCannotRaceAnInFlightCheck() = runBlocking<Unit> {
        val f = Fixture()
        f.load("telegram")
        val pending = CompletableDeferred<ReviewedChannelCheck>()
        val review = f.review()
        f.submit = { request -> pending.complete(request); awaitCancellation() }
        val operation = launch { f.session.confirm(review) }
        val request = withTimeout(5_000L) { pending.await() }
        f.session.confirm(review)
        f.session.refresh()
        assertEquals(1, f.requests.size)
        f.session.pause()
        assertThrows(IllegalStateException::class.java) { request.consume() }
        operation.cancelAndJoin()
        f.session.resume()
        f.session.refresh()
        assertEquals(1, f.requests.size)
        assertNull(f.view.review)
        assertFalse(f.view.busy)
    }

    @Test fun failedReadRetainsStaleStatusAndRecoversWithoutContactingProviders() = runBlocking<Unit> {
        val f = Fixture()
        f.respond = { _, _ -> error("excluded-marker") }
        f.load()
        assertEquals(ChannelNotice.Offline, f.view.notice)
        assertNull(f.view.snapshot)
        f.respond = { _, _ -> f.sample.status() }
        f.session.refresh()
        f.open("telegram")
        val before = f.view.channel
        f.respond = { _, _ -> JSONObject().put("error", "excluded-marker") }
        f.session.refresh()
        assertSame(before, f.view.channel)
        assertTrue(f.view.stale)
        assertFalse(f.view.toString().contains("excluded-marker"))
        f.session.review(f.view.snapshot!!, f.view.channel)
        assertNull(f.view.review)
        f.respond = { _, _ -> f.sample.status() }
        f.session.refresh()
        assertFalse(f.view.stale)
        assertNull(f.view.notice)
        assertTrue(f.requests.isEmpty())
    }

    @Test fun missingTargetsFailedAndPartialChecksNeverReplayOrInventSuccess() = runBlocking<Unit> {
        val f = Fixture()
        f.load("telegram")
        f.submit = {
            it.consume()
            JSONObject().put("channels", JSONObject().put("slack", JSONObject().put("connected", true)))
        }
        f.session.confirm(f.review())
        assertEquals(ChannelNotice.Unconfirmed, f.view.notice)
        assertEquals("telegram", f.view.channel?.id)
        f.session.refresh()
        f.submit = { it.consume(); error("excluded-marker") }
        f.session.confirm(f.review())
        assertEquals(ChannelNotice.Unconfirmed, f.view.notice)
        assertFalse(f.view.toString().contains("excluded-marker"))
        f.session.refresh()
        assertEquals(2, f.requests.size)
        f.submit = {
            it.consume()
            f.sample.status().also { response ->
                response.getJSONObject("channelAccounts").getJSONArray("telegram").remove(1)
            }
        }
        f.session.confirm(f.review())
        assertEquals(ChannelNotice.PartialCheck, f.view.notice)
        f.session.refresh()
        f.submit = { it.consume(); f.sample.status().put("accountId", "other") }
        f.session.confirm(f.review())
        assertEquals(ChannelNotice.Access, f.view.notice)
        assertNull(f.view.snapshot)
        assertEquals(4, f.requests.size)
    }

    @Test fun checksRevalidateTheWriteGrantAtConsumption() = runBlocking<Unit> {
        var write = true
        val grants = ChannelGrants({ it == CHANNEL_STATUS }, { write && it == CHANNEL_STATUS })
        fun captured() = channelOwner("sample", "Otto", listOf("Otto"), false, grants)
        val owner = captured()
        val sample = ChannelSample(1_800_000_000_000L)
        var attempted = false
        val session = ReviewedChannelCheck.Session(ChannelLink(
            owner, { owner == captured() }, { op, params -> sample.read(op, params) },
            submit = { request ->
                attempted = true
                write = false
                assertThrows(IllegalStateException::class.java) { request.consume() }
                write = true
                assertThrows(IllegalStateException::class.java) { request.consume() }
                sample.status()
            },
        ))
        session.resume()
        session.refresh()
        session.review(session.state.value.snapshot!!, null)
        session.confirm(session.state.value.review!!)
        assertTrue(attempted)
        assertEquals(ChannelNotice.Unconfirmed, session.state.value.notice)
        assertNull(session.state.value.review)
    }

    @Test fun changingOwnerDuringConfigurationClearsDetailsAndSkipsTheNextRead() = runBlocking<Unit> {
        val f = Fixture()
        f.load("telegram")
        f.respond = { op, params ->
            f.current = false
            f.sample.read(op, params)
        }
        f.session.inspect(f.view.selection!!)
        assertEquals(listOf(ChannelRead.Status, ChannelRead.Schema), f.reads)
        assertNull(f.view.selection)
        assertNull(f.view.snapshot)
        assertNull(f.view.settings)
        assertEquals(ChannelNotice.Access, f.view.notice)
        assertTrue(f.requests.isEmpty())
    }

    @Test fun backCancelsAWaitingConfigurationReadWithoutChangingTheSelectedAccount() = runBlocking<Unit> {
        val f = Fixture()
        f.load("telegram")
        f.session.openAccount(f.view.channel!!.accounts.last())
        val started = CompletableDeferred<Unit>()
        f.respond = { op, params ->
            if (op == ChannelRead.Config) {
                started.complete(Unit)
                awaitCancellation()
            }
            f.sample.read(op, params)
        }
        val load = launch { f.session.inspect(f.view.selection!!) }
        withTimeout(5_000L) { started.await() }
        assertTrue(f.session.back())
        load.cancelAndJoin()
        assertNull(f.view.settings)
        assertEquals("alerts", f.view.account?.id)
        assertFalse(f.view.busy)
        assertFalse(f.view.inspecting)
    }

    @Test fun reviewIsBoundToEnabledAndConfiguredAccountsButAllowsUpdatedActivity() = runBlocking<Unit> {
        val f = Fixture()
        f.load("telegram")
        val review = f.review()
        f.respond = { _, _ -> f.sample.status().also {
            it.getJSONObject("channelAccounts").getJSONArray("telegram").getJSONObject(0).put("enabled", false)
        } }
        f.session.confirm(review)
        assertTrue(f.requests.isEmpty())
        assertEquals(ChannelNotice.Changed, f.view.notice)
        f.respond = { _, _ -> f.sample.status() }
        f.session.refresh()
        val next = f.review()
        f.respond = { _, _ -> f.sample.status().also {
            it.getJSONObject("channelAccounts").getJSONArray("telegram").getJSONObject(0)
                .put("lastInboundAt", 1_800_000_001_000L)
        } }
        f.session.confirm(next)
        assertEquals(1, f.requests.size)
        assertEquals(ChannelNotice.Passed, f.view.notice)
    }

    @Test fun partialSnapshotsAllowPassiveRecoveryAndNoBlindAllChannelCheck() = runBlocking<Unit> {
        val f = Fixture()
        f.respond = { _, _ -> f.sample.status().put("partial", true) }
        f.load()
        f.session.review(f.view.snapshot!!, null)
        assertNull(f.view.review)
        f.respond = { _, _ -> f.sample.status() }
        f.session.refresh()
        f.open("discord")
        f.submit = { request ->
            assertEquals("discord", request.consume().getString("channel"))
            JSONObject().put("channels", JSONObject().put("discord", JSONObject().put("configured", false)))
        }
        f.session.confirm(f.review())
        assertEquals(ChannelNotice.NoResult, f.view.notice)
        assertEquals("Not set up", f.view.channel?.state)
        assertEquals(1, f.requests.size)
    }
}
