package com.hqbot.android.clawtheme

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private class ThemeFixture(val owner: ThemeOwner = exampleOwner) {
    var identity = owner
    var connected = true
    var local = exampleLocal
    var gateway = exampleList()
    var clock = 100L
    val calls = mutableListOf<String>()
    val applied = mutableListOf<ThemeLocal>()
    val payloads = mutableListOf<JSONObject>()
    val reviews = mutableListOf<ReviewedTheme>()
    var onList: suspend () -> Unit = {}
    var onSubmit: suspend (ReviewedTheme) -> JSONObject = { save(it) }

    private val link = ThemeLink(
        owner, { connected && owner == identity }, { local },
        apply = { skin, mode, follow ->
            local = local.copy(skin = skin, mode = mode, follow = follow)
            applied.add(local)
        },
        list = {
            calls.add("themes.list")
            onList()
            gateway
        },
        submit = {
            calls.add(it.method)
            reviews.add(it)
            onSubmit(it)
        },
    )
    val session = ReviewedTheme.Session(link) { clock }
    val view get() = session.state.value

    fun save(request: ReviewedTheme): JSONObject {
        val params = request.consume()
        payloads.add(params)
        val current = gateway.getJSONObject("current")
        current.put("id", params.getString("id")).put("mode", params.getString("mode"))
        return JSONObject().put("current", JSONObject(current.toString()))
    }

    suspend fun open() {
        session.resume()
        session.refresh(ThemeRead.Open)
    }

    fun review(): ThemeReview {
        session.review(checkNotNull(view.catalog), local)
        return checkNotNull(view.review)
    }
}

class ThemeSessionTest {
    @Test fun pullAlwaysReadsFreshAndDoesNotChangeFollowOrWrite() = runBlocking<Unit> {
        val f = ThemeFixture()
        f.open()
        assertTrue(f.applied.isEmpty())
        f.gateway = exampleList("beacon", "dark")
        f.session.refresh(ThemeRead.Pull)
        assertEquals(listOf(exampleLocal.copy(skin = "oc-beacon", mode = "dark")), f.applied)
        assertEquals(ThemeNotice.Applied, f.view.notice)
        f.onList = { error("offline") }
        f.session.refresh(ThemeRead.Pull)
        assertEquals(ThemeNotice.Failed, f.view.notice)
        f.onList = {}
        f.gateway = exampleList("user/tide", "light")
        f.session.refresh(ThemeRead.Pull)
        assertEquals(1, f.applied.size)
        assertNull(f.view.catalog?.skin)
        assertEquals(List(4) { "themes.list" }, f.calls)
    }

    @Test fun followOnlyTracksChangesWhileResumedAndNeverEchoes() = runBlocking<Unit> {
        val f = ThemeFixture(exampleOwner.copy(readOnly = true, canSet = false))
        f.open()
        f.session.follow(f.local, true)
        assertEquals(exampleLocal.copy(follow = true), f.local)
        f.open()
        assertEquals("oc-tide", f.local.skin)
        f.local = f.local.copy(skin = "oc-rose")
        f.session.refresh(ThemeRead.Change)
        assertEquals("oc-rose", f.local.skin)
        f.gateway = exampleList("tide", "dark", "gateway")
        f.session.refresh(ThemeRead.Change)
        assertEquals("oc-tide", f.local.skin)
        assertEquals("dark", f.local.mode)
        f.session.pause()
        f.gateway = exampleList("dash")
        f.session.refresh(ThemeRead.Change)
        assertEquals("oc-tide", f.local.skin)
        f.open()
        assertEquals("oc-dash", f.local.skin)
        f.session.follow(f.local, false)
        f.gateway = exampleList("claw")
        f.session.refresh(ThemeRead.Change)
        assertEquals("oc-dash", f.local.skin)
        assertFalse(f.local.follow)
        assertTrue(f.calls.all { it == "themes.list" })
    }

    @Test fun stalePullDoesNotReplaceANewerLocalChoiceOrAnotherConnection() = runBlocking<Unit> {
        val f = ThemeFixture()
        f.open()
        f.onList = { f.local = f.local.copy(mode = "dark") }
        f.session.refresh(ThemeRead.Pull)
        assertEquals(ThemeNotice.Kept, f.view.notice)
        f.onList = { f.connected = false }
        f.session.refresh(ThemeRead.Pull)
        assertEquals(ThemeNotice.Access, f.view.notice)
        assertNull(f.view.catalog)
        assertTrue(f.applied.isEmpty())
    }

    @Test fun turningOffFollowInvalidatesPendingReadAndConcurrentRefreshIsSkipped() = runBlocking<Unit> {
        val f = ThemeFixture()
        f.local = f.local.copy(follow = true)
        f.open()
        val release = CompletableDeferred<Unit>()
        f.onList = { release.await() }
        f.gateway = exampleList("dash", "dark")
        val poll = launch(start = CoroutineStart.UNDISPATCHED) { f.session.refresh(ThemeRead.Change) }
        assertTrue(f.view.busy)
        f.session.refresh(ThemeRead.Pull)
        f.session.follow(f.local, false)
        release.complete(Unit)
        poll.join()
        assertFalse(f.view.busy)
        assertFalse(f.local.follow)
        assertEquals("oc-tide", f.local.skin)
        assertEquals(2, f.calls.size)
    }

    @Test fun reviewUsesBareIdAndModeExactlyOnceWithFreshPreflightAndReadback() = runBlocking<Unit> {
        for (scope in listOf("profile", "user")) {
            val f = ThemeFixture()
            f.gateway = exampleList(scope = scope)
            f.open()
            val review = f.review()
            assertEquals(listOf("themes.list"), f.calls)
            f.onSubmit = { request ->
                assertEquals("themes.set", request.method)
                f.session.confirm(review)
                val response = f.save(request)
                assertThrows(IllegalStateException::class.java) { request.consume() }
                response
            }
            f.session.confirm(review)
            f.session.confirm(review)
            assertEquals(listOf("themes.list", "themes.list", "themes.set", "themes.list"), f.calls)
            assertEquals(ThemeNotice.Saved, f.view.notice)
            assertEquals(exampleLocal.selected(), f.view.catalog?.current)
            val payload = f.payloads.single()
            assertEquals(2, payload.length())
            assertEquals("claw", payload.getString("id"))
            assertEquals("system", payload.getString("mode"))
            assertTrue(f.applied.isEmpty())
            assertThrows(IllegalStateException::class.java) { f.reviews.single().consume() }
        }
    }

    @Test fun identicalRefreshKeepsTheDrawnChoiceUsableButChangedValuesRequireNewReview() = runBlocking<Unit> {
        val f = ThemeFixture()
        f.open()
        val drawn = checkNotNull(f.view.catalog)
        f.session.refresh(ThemeRead.Check)
        f.session.review(drawn, f.local)
        val first = checkNotNull(f.view.review)
        f.session.dismiss(first)
        f.gateway = exampleList("knot")
        f.session.refresh(ThemeRead.Check)
        f.session.review(drawn, f.local)
        assertNull(f.view.review)
        f.session.confirm(first)
        assertTrue(f.reviews.isEmpty())
    }

    @Test fun cancelledExpiredOrReplacedReviewCannotBeReplayed() = runBlocking<Unit> {
        val f = ThemeFixture()
        f.open()
        val cancelled = f.review()
        f.session.dismiss(cancelled)
        val expired = f.review()
        f.session.confirm(cancelled)
        f.clock += ReviewedTheme.Session.REVIEW_MS + 1
        f.session.confirm(expired)
        assertEquals(ThemeNotice.Expired, f.view.notice)
        val localChanged = f.review()
        f.local = f.local.copy(mode = "light")
        f.session.confirm(localChanged)
        assertEquals(ThemeNotice.Changed, f.view.notice)
        val paused = f.review()
        f.session.pause()
        f.session.resume()
        f.session.confirm(paused)
        assertNull(f.view.review)
        assertEquals(listOf("themes.list"), f.calls)
    }

    @Test fun browsingWithoutVerifiedWriteAccessNeverOpensAReview() = runBlocking<Unit> {
        for (limited in listOf(exampleOwner.copy(canSet = false), exampleOwner.copy(readOnly = true),
            exampleOwner.copy(profiles = emptyList()))) {
            val f = ThemeFixture(limited)
            f.open()
            f.session.review(checkNotNull(f.view.catalog), f.local)
            assertNull(f.view.review)
            assertEquals(listOf("themes.list"), f.calls)
        }
        val unavailable = ThemeFixture(exampleOwner.copy(canList = false))
        unavailable.open()
        assertTrue(unavailable.calls.isEmpty())
    }

    @Test fun preflightRefusesScopeSelectionOrCatalogDrift() = runBlocking<Unit> {
        val unlisted = exampleList()
        unlisted.getJSONArray("themes").getJSONObject(ClawSkin.Claw.ordinal).put("source", "user")
        for (fresh in listOf(exampleList(scope = "gateway"), exampleList(scope = "user"),
            exampleList(scope = "unknown"), exampleList("beacon"), exampleList(mode = "dark"), unlisted)) {
            val f = ThemeFixture()
            f.open()
            val review = f.review()
            f.gateway = fresh
            f.session.confirm(review)
            assertEquals(ThemeNotice.Changed, f.view.notice)
            assertEquals(listOf("themes.list", "themes.list"), f.calls)
            assertTrue(f.payloads.isEmpty())
        }
    }

    @Test fun rechecksLiveOwnershipAndGrantsBeforeDispatchAndAgainAtConsumption() = runBlocking<Unit> {
        val changes: List<(ThemeFixture) -> Unit> = listOf(
            { it.connected = false },
            { it.identity = it.owner.copy(account = "different") },
            { it.identity = it.owner.copy(profile = "Other") },
            { it.identity = it.owner.copy(profiles = emptyList()) },
            { it.identity = it.owner.copy(readOnly = true) },
            { it.identity = it.owner.copy(canSet = false) },
            { it.identity = it.owner.copy(canList = false) },
            { it.local = it.local.copy(skin = "oc-rose") },
            { it.local = it.local.copy(available = setOf("oc-tide")) },
            { it.clock += ReviewedTheme.Session.REVIEW_MS + 1 },
            { it.session.pause() },
        )
        for (change in changes) {
            val checking = ThemeFixture()
            checking.open()
            checking.onList = { change(checking) }
            checking.session.confirm(checking.review())
            assertTrue(checking.reviews.isEmpty())

            val sending = ThemeFixture()
            sending.open()
            sending.onSubmit = { request ->
                change(sending)
                sending.save(request)
            }
            sending.session.confirm(sending.review())
            assertTrue(sending.payloads.isEmpty())
            assertThrows(IllegalStateException::class.java) { sending.reviews.single().consume() }
        }
    }

    @Test fun anAckAloneOrMatchingReadbackAloneCannotProveASave() = runBlocking<Unit> {
        for (variant in 0..5) {
            val f = ThemeFixture()
            f.open()
            val review = f.review()
            f.onSubmit = { request ->
                val ack = f.save(request)
                when (variant) {
                    0 -> f.gateway = exampleList()
                    1 -> f.gateway = exampleList("claw", "system", "gateway")
                    2 -> ack.getJSONObject("current").put("mode", "dark")
                    3 -> ack.remove("current")
                    4 -> f.onList = { error("offline") }
                    5 -> error("response lost")
                }
                ack
            }
            f.session.confirm(review)
            assertEquals(ThemeNotice.Unconfirmed, f.view.notice)
            assertNull(f.view.catalog)
            f.session.confirm(review)
            f.session.refresh(ThemeRead.Open)
            assertEquals(ThemeNotice.Unconfirmed, f.view.notice)
            f.onList = {}
            f.session.refresh(ThemeRead.Check)
            assertEquals(1, f.reviews.size)
            assertEquals(1, f.payloads.size)
            assertTrue(f.applied.isEmpty())
        }
    }

    @Test fun checkingAnUncertainSaveDoesNotApplyItOverANewerLocalChoice() = runBlocking<Unit> {
        val f = ThemeFixture()
        f.local = f.local.copy(follow = true)
        f.open()
        f.local = f.local.copy(skin = "oc-knot")
        f.onSubmit = {
            f.save(it)
            error("reply lost")
        }
        f.session.confirm(f.review())
        assertEquals(ThemeNotice.Unconfirmed, f.view.notice)
        f.local = f.local.copy(skin = "oc-rose")
        f.session.refresh(ThemeRead.Check)
        f.session.refresh(ThemeRead.Change)
        assertEquals("oc-rose", f.local.skin)
        assertEquals(ClawSkin.Knot, f.view.catalog?.skin)
        assertEquals(1, f.reviews.size)
    }

    @Test fun returningFromSubmitWithoutConsumptionClosesTheRequest() = runBlocking<Unit> {
        val f = ThemeFixture()
        f.open()
        f.onSubmit = { exampleList("claw", "system") }
        f.session.confirm(f.review())
        assertEquals(ThemeNotice.Unconfirmed, f.view.notice)
        assertThrows(IllegalStateException::class.java) { f.reviews.single().consume() }
    }

    @Test fun pausingDuringSubmitBlocksLateApprovalEvenAfterResume() = runBlocking<Unit> {
        val f = ThemeFixture()
        f.open()
        val release = CompletableDeferred<Unit>()
        f.onSubmit = { request ->
            release.await()
            f.save(request)
        }
        val save = launch(start = CoroutineStart.UNDISPATCHED) { f.session.confirm(f.review()) }
        assertEquals(ThemeWork.Saving, f.view.work)
        f.session.pause()
        f.session.resume()
        release.complete(Unit)
        save.join()
        assertEquals(ThemeNotice.Unconfirmed, f.view.notice)
        assertTrue(f.payloads.isEmpty())
    }

    @Test fun fictionalGatewaySupportsReviewPullAndSimulatedChangesInMemory() = runBlocking<Unit> {
        var local = exampleLocal
        val sample = ThemeSample(local)
        val owner = exampleOwner.copy(demo = true, canList = false, canSet = false)
        val link = ThemeLink(owner, { true }, { local },
            apply = { id, mode, follow -> local = local.copy(skin = id, mode = mode, follow = follow) },
            list = { sample.list() }, submit = { sample.submit(it) })
        val session = ReviewedTheme.Session(link)
        session.resume()
        session.refresh(ThemeRead.Open)
        session.review(checkNotNull(session.state.value.catalog), local)
        session.confirm(checkNotNull(session.state.value.review))
        assertEquals(ThemeNotice.SampleSaved, session.state.value.notice)
        sample.change()
        session.refresh(ThemeRead.Pull)
        val pulled = local
        assertFalse(pulled == exampleLocal)
        session.follow(local, true)
        sample.change()
        session.refresh(ThemeRead.Change)
        assertTrue(local.follow)
        assertFalse(pulled.selected() == local.selected())
    }
}
