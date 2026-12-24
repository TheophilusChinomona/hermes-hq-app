package com.hqbot.android.viewer

import com.hqbot.android.HqApi
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ViewerSessionTest {
    private class MemoryGateway : HqApi {
        override var accountId = "studio"
        override var profile = "default"
        override var profiles = listOf("default", "ivy", "herald")
        override val demo = false
        override var readOnly = false
        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
            error("Unexpected request")
        override suspend fun rpc(method: String, params: JSONObject): JSONObject = error("Unexpected RPC")
        override suspend fun download(path: String, profile: String): ByteArray = error("Unexpected download")
        override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
            error("Unexpected upload")
    }

    // Exercise the same foreground, release and command gates as the real viewers, with an explicitly
    // controlled grant and no Android clock, activity, network or bitmap.
    private class Visit(gateway: MemoryGateway, profile: String = gateway.profile, browser: Boolean = true) : ViewerSession(
        gateway,
        ViewerTarget(gateway.accountId, gateway.profile, profile, "print-room", browser = browser, demo = false),
        Dispatchers.Unconfined,
    ) {
        val id = "b".repeat(24)
        val grant = CompletableDeferred<Unit>()
        var opens = 0
        var closes = 0
        var handoffs = 0
        var inputs = 0
        var requests = 0

        override suspend fun checkSetup() {
            opens++
            state = ViewerState(ViewerStep.Ready, rows = listOf(BrowserRow(id, "studio.example", true, true)))
        }

        override suspend fun connect(row: BrowserRow?) {
            check(row?.id == id)
            val watch = WatchState(Studio.tabs, "proofs", true, Holder.Bot, false, 3, false, false)
            state = ViewerState(
                ViewerStep.Live, watch = watch, studio = Studio("Otto", true, 0), control = ControlGate().observe(watch),
            )
        }

        override suspend fun requestInput() {
            requests++
            grant.await()
            val owned = state.watch!!.copy(holder = Holder.Person, mine = true, epoch = 4)
            state = state.copy(watch = owned, control = state.control.observe(owned))
        }

        override suspend fun releaseInput() {
            handoffs++
            val back = state.watch!!.copy(holder = Holder.Bot, mine = false, epoch = 5)
            state = state.copy(watch = back, control = state.control.observe(back))
        }

        override fun closeViewer() {
            closes++
            if (state.control.phase.needsRelease) handoffs++
        }

        override fun sendInput(action: ManualAction, point: Fraction, stamp: InputTarget) {
            inputs++
        }

        override fun pressKeys(keys: DisplayKeys): Boolean {
            inputs++
            return true
        }
        fun showDesk(epoch: Long) {
            state = ViewerState(ViewerStep.Live, control = ControlGate(Control.Held, epoch),
                studio = Studio("Otto", false, 0))
        }

        fun loseConnection() = disconnected("Screen disconnected.")
        fun open() {
            foreground(true)
            join(id)
            take()
        }

        fun click(stamp: InputTarget) = command(ManualAction.Click, Fraction(.5f, .5f), stamp)
    }

    @Test fun keyboardRequiresFreshControlAndClosesOnBackgrounding() {
        val api = MemoryGateway()
        val visit = Visit(api, browser = false)
        val keys = DisplayKeys.named("Tab", setOf(HoldKey.Shift))!!
        visit.foreground(true)
        visit.showDesk(1)
        val first = visit.state.inputTarget!!
        assertTrue(visit.keyboard(keys, first))
        visit.showDesk(2)
        assertFalse(visit.keyboard(keys, first))
        val second = visit.state.inputTarget!!
        api.readOnly = true
        assertFalse(visit.keyboard(keys, second))
        api.readOnly = false
        assertTrue(visit.keyboard(keys, second))
        visit.foreground(false)
        assertFalse(visit.keyboard(keys, second))
        assertEquals(2, visit.inputs)
    }

    @Test fun keyboardNeverForwardsToWatchBrowser() {
        val visit = Visit(MemoryGateway())
        visit.open()
        visit.grant.complete(Unit)
        assertFalse(visit.keyboard(DisplayKeys.named("Enter", emptySet())!!, visit.state.inputTarget!!))
        assertEquals(0, visit.inputs)
        visit.stop()
    }

    @Test fun openingNeedsFocusAndAnExplicitListedTarget() {
        val visit = Visit(MemoryGateway())
        visit.foreground(false)
        assertEquals(0, visit.opens)
        visit.foreground(true)
        visit.join("a".repeat(24))
        visit.take()
        assertEquals(ViewerStep.Ready, visit.state.step)
        assertEquals(0, visit.requests)
        visit.join(visit.id)
        assertEquals(ViewerStep.Live, visit.state.step)
        assertNull(visit.state.inputTarget)
        visit.stop()
        assertEquals(0, visit.handoffs)
    }

    @Test fun leavingDuringAcquisitionRetiresTheRequestAndCannotReviveIt() {
        val visit = Visit(MemoryGateway())
        visit.open()
        visit.take()
        assertEquals(1, visit.requests)
        assertEquals(Control.Requesting, visit.state.control.phase)
        visit.stop()
        visit.grant.complete(Unit)
        visit.stop()
        assertEquals(1, visit.handoffs)
        assertEquals(1, visit.closes)
        assertFalse(visit.state.hasPicture)
        assertNull(visit.state.inputTarget)
    }

    @Test fun losingFocusClearsTheFrameAndReturningNeverReopensOrReplays() {
        val visit = Visit(MemoryGateway())
        visit.open()
        visit.grant.complete(Unit)
        val stamp = visit.state.inputTarget!!
        visit.click(stamp.copy(epoch = 1))
        visit.click(stamp.copy(tab = "brief"))
        visit.click(stamp.copy(width = 300))
        assertEquals(0, visit.inputs)
        visit.click(stamp)
        visit.foreground(false)
        visit.foreground(true)
        visit.click(stamp)
        assertEquals(1, visit.opens)
        assertEquals(1, visit.inputs)
        assertEquals(1, visit.handoffs)
        assertEquals(ViewerStep.Stopped, visit.state.step)
        assertFalse(visit.state.hasPicture)
    }

    @Test fun accountOrBotChangeRetiresTheOriginalViewerBeforeAnotherAction() {
        val changes = listOf<(MemoryGateway) -> Unit>(
            { it.accountId = "other-studio" },
            { it.profile = "herald" },
            { it.profiles = listOf("default") },
        )
        for (change in changes) {
            val api = MemoryGateway()
            val visit = Visit(api, "ivy")
            visit.open()
            visit.grant.complete(Unit)
            val old = visit.state.inputTarget!!
            change(api)
            visit.click(old)
            assertEquals(0, visit.inputs)
            assertEquals(1, visit.handoffs)
            assertFalse(visit.state.hasPicture)
            assertEquals(ViewerStep.Stopped, visit.state.step)
        }
    }

    @Test fun disconnectAndDisposeHandBackOnceAndDisableFurtherActions() {
        val visit = Visit(MemoryGateway())
        visit.open()
        visit.grant.complete(Unit)
        val stamp = visit.state.inputTarget!!
        visit.loseConnection()
        visit.stop()
        visit.click(stamp)
        assertEquals(0, visit.inputs)
        assertEquals(1, visit.handoffs)
        assertEquals(1, visit.closes)
        assertEquals(ViewerStep.Error, visit.state.step)
        assertNull(visit.state.inputTarget)
    }

    @Test fun explicitHandBackKeepsThePictureAndDoesNotRepeatOnClose() {
        val visit = Visit(MemoryGateway())
        visit.open()
        visit.grant.complete(Unit)
        val stamp = visit.state.inputTarget!!
        visit.give()
        visit.click(stamp)
        assertTrue(visit.state.hasPicture)
        assertNull(visit.state.inputTarget)
        assertEquals(0, visit.inputs)
        visit.stop()
        assertEquals(1, visit.handoffs)
    }
}
