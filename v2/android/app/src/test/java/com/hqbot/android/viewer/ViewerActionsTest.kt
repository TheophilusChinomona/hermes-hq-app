package com.hqbot.android.viewer

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ViewerActionsTest {
    private val viewer = "aabbccddeeff"
    private val bot = ScreenLease(false, null, 11)
    private val ours = ScreenLease(true, viewer, 12)
    private val other = ScreenLease(true, "012345abcdef", 13)
    private val tab = WatchState(
        listOf(BrowserTab("a", "Studio")), "a", true, Holder.Bot, false, 2, false, false,
    )
    private val waiting = tab.copy(holder = Holder.Waiting, mine = true)
    private val held = waiting.copy(holder = Holder.Person, epoch = 3)

    private fun rejects(action: () -> Any?) {
        assertTrue(runCatching(action).exceptionOrNull() is ViewerProblem)
    }

    @Test fun everyFreshConnectionIsViewOnlyEvenIfTheServerReportsOwnership() {
        val gate = ControlGate()
        assertEquals(Control.ViewOnly, gate.phase)
        rejects { gate.observe(ours, viewer, true) }
        rejects { gate.observe(held) }
        rejects { gate.observe(waiting) }
        assertEquals(Control.Other, gate.observe(other, viewer, true).phase)
        assertEquals(Control.Other, gate.observe(held.copy(mine = false)).phase)
        assertEquals(Control.ViewOnly, gate.observe(bot, null, true).phase)
        assertEquals(Control.ViewOnly, gate.observe(bot, "malformed", true).phase)
        assertEquals(Control.ViewOnly, gate.observe(bot, viewer, false).phase)
        assertEquals(Control.ViewOnly, gate.observe(null, viewer, true).phase)
        assertEquals(Control.ViewOnly, gate.observe(tab.copy(inputBlocked = true)).phase)
    }

    @Test fun browserWaitCancelAndLateGrantNeverReopenTheGate() {
        val available = ControlGate().observe(tab)
        val requested = available.request()
        assertEquals(Control.Requesting, requested.observe(tab).phase)
        val pending = requested.observe(waiting)
        assertTrue(pending.phase.needsRelease)
        val canceled = pending.release()
        assertEquals(Control.Releasing, canceled.observe(held).phase)
        val released = canceled.observe(tab.copy(epoch = 4))
        assertEquals(Control.Available, released.phase)
        assertFalse(released.phase.needsRelease)
        rejects { released.observe(held.copy(epoch = 5)) }
        rejects { requested.observe(held.copy(epoch = null)) }
        rejects { requested.observe(held.copy(mine = false)) }
    }

    @Test fun browserLossStaleEpochAndProtectedFieldsStopInput() {
        val controlling = ControlGate().observe(tab).request().observe(waiting).observe(held)
        assertEquals(Control.Held, controlling.phase)
        assertEquals(3L, controlling.epoch)
        rejects { controlling.observe(tab.copy(epoch = 4)) }
        rejects { controlling.observe(held.copy(epoch = 4)) }
        rejects { controlling.observe(held.copy(epoch = 2)) }
        rejects { controlling.observe(held.copy(mine = false)) }
        rejects { controlling.observe(held.copy(inputBlocked = true)) }
        assertEquals(Control.Available, controlling.release().observe(tab.copy(epoch = 4)).phase)
    }

    @Test fun displayGrantMustAdvanceTheEpochAndMatchThePublicHash() {
        val request = ControlGate().observe(bot, viewer, true).request()
        rejects { request.observe(ours.copy(epoch = 11), viewer, true) }
        rejects { request.observe(ours.copy(hash = null), viewer, true) }
        rejects { request.observe(ours, viewer, false) }
        rejects { request.observe(other, viewer, true) }
        rejects { request.observe(null, viewer, true) }
        val controlling = request.observe(ours, viewer, true)
        assertEquals(Control.Held, controlling.phase)
        assertEquals(controlling, controlling.observe(ours, viewer, true))
        rejects { controlling.observe(other, viewer, true) }
        rejects { controlling.observe(ours.copy(epoch = 13), viewer, true) }
        rejects { controlling.observe(ours, viewer, false) }
        rejects { controlling.observe(null, viewer, true) }
        val giving = controlling.release()
        assertTrue(giving.phase.needsRelease)
        rejects { giving.observe(ours, viewer, true) }
        assertEquals(Control.Available, giving.observe(bot.copy(epoch = 13), viewer, true).phase)
        assertEquals(Control.Other, giving.observe(other, viewer, true).phase)
    }

    @Test fun displayInputIsAnExplicitPressReleasePairAtTheCurrentEpoch() {
        val gate = ControlGate(Control.Held, 12)
        val corner = Fraction(1f, 1f)
        fun packets(phase: ControlGate, command: ManualAction, at: Fraction = corner) =
            phase.screenInput(12, command, at, 640, 480)
        for (phase in Control.entries.filter { it != Control.Held }) {
            assertTrue(packets(ControlGate(phase, 12), ManualAction.Click).isEmpty())
        }
        assertTrue(packets(gate.copy(epoch = 11), ManualAction.Enter).isEmpty())
        assertTrue(packets(gate, ManualAction.Click, Fraction(-.1f, 1f)).isEmpty())
        assertTrue(packets(gate, ManualAction.Click, Fraction(.5f, Float.NaN)).isEmpty())
        assertTrue(packets(gate, ManualAction.Reload).isEmpty())
        val click = packets(gate, ManualAction.Click)
        assertEquals(2, click.size)
        assertArrayEquals(byteArrayOf(5, 1, 2, 127, 1, -33), click[0])
        assertArrayEquals(byteArrayOf(5, 0, 2, 127, 1, -33), click[1])
        val key = packets(gate, ManualAction.Enter)
        assertArrayEquals(byteArrayOf(4, 1, 0, 0, 0, 0, -1, 13), key[0])
        assertArrayEquals(byteArrayOf(4, 0, 0, 0, 0, 0, -1, 13), key[1])
        assertEquals(16, packets(gate, ManualAction.Down)[0][1].toInt())
        assertEquals(8, packets(gate, ManualAction.Up)[0][1].toInt())
    }

    @Test fun letterboxesAreInertAndPinchKeepsTheAnchorInPlace() {
        val fit = ViewPlacement(400, 400, 1600, 800, ViewTransform())
        assertNull(fit.hit(200f, 99f))
        assertNull(fit.hit(200f, 301f))
        assertNull(fit.hit(Float.NaN, 200f))
        assertEquals(Fraction(.25f, .5f), fit.hit(100f, 200f))
        val next = fit.change(factor = 2f, anchorX = 100f, anchorY = 200f)
        val zoomed = ViewPlacement(400, 400, 1600, 800, next)
        assertEquals(fit.hit(100f, 200f), zoomed.hit(100f, 200f))
        assertNull(zoomed.hit(-1f, 200f))
        assertEquals(200f, zoomed.change(dx = 900f).panX, .001f)
        assertEquals(0f, zoomed.change(dy = 500f).panY, .001f)
        assertEquals(ViewTransform(), zoomed.change(.5f))
        assertEquals(4f, zoomed.change(100f).zoom, .001f)
    }

    @Test fun viewRequestsUsePointsAndBoundZoomDensityAndDimensions() {
        assertEquals(ViewSize(360, 560, 3.0), ViewSize.forStage(1080, 1680, 3f, 1f))
        assertEquals(ViewSize(720, 1120, 3.0), ViewSize.forStage(1080, 1680, 3f, 2f))
        assertEquals(ViewSize(64, 2048, 1.0), ViewSize.forStage(0, 5000, Float.NaN, Float.NaN))
        assertEquals(ViewSize(2048, 64, 3.0), ViewSize.forStage(5000, 0, 4f, 4f))
    }

    @Test fun fictionalProofsAreInteractiveAndScopedToOneVisit() {
        assertEquals(listOf("Otto", "Ivy", "Herald"), studioProfiles.map(::studioName))
        val first = Studio(studioName("default"), true, 0)
        val second = first.apply(ManualAction.Click, Fraction(.2f, .5f))
        assertEquals(1, second.selected)
        val reviewed = second.apply(ManualAction.Click, Fraction(.7f, .8f))
        assertTrue(reviewed.done)
        assertFalse(first.done)
        assertFalse(reviewed.apply(ManualAction.Enter, Fraction(.5f, .5f)).done)
        assertEquals(2, reviewed.apply(ManualAction.Forward, Fraction(.5f, .5f)).selected)
        assertEquals(reviewed, reviewed.apply(ManualAction.Click, Fraction(-1f, -1f)))
        assertTrue(Studio("Ivy", false, 1).reviewed.isEmpty())
    }
}
