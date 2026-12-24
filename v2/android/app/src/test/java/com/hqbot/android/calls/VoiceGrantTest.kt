package com.hqbot.android.calls

import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class VoiceGrantTest {
    private val owner = CallOwner("hq", "maple", "studio", false)
    private val connection = Any()
    private val start = 500L
    private var current = true
    private var state = CallTurn().start(CallOptions(), start)
    private val actions = mutableListOf<VoiceAction>()
    private fun grant(
        subject: CallOwner = owner, id: String = "one", update: () -> Unit = {}
    ) = VoiceGrant(subject, connection, id, start, { state }, { current }, update) {
        actions += it
        state = when (it) {
            VoiceAction.MUTE -> state.toggleMic(start)
            VoiceAction.END -> state.end()
            VoiceAction.HOLD -> state.hold()
        }
    }

    @After fun release() { OngoingVoice.active?.let { OngoingVoice.release(it) } }

    @Test fun noBackgroundControlBeforePromotionOrFromAnOldNotification() {
        val session = grant()
        assertFalse(session.allows(start))
        assertFalse(session.attach("old", start))
        assertFalse(session.command("one", VoiceAction.END, start))
        assertTrue(session.attach("one", start))
        assertFalse(session.attach("one", start))
        assertFalse(session.command("old", VoiceAction.MUTE, start))
        assertTrue(actions.isEmpty())
    }

    @Test fun aSecondMuteCannotUnmuteOrStartAnotherTake() {
        val session = grant()
        assertTrue(session.attach("one", start))
        val old = state.ticket
        assertTrue(session.command("one", VoiceAction.MUTE, start))
        assertFalse(session.command("one", VoiceAction.MUTE, start))
        assertTrue(state.muted)
        assertEquals(CallStage.Muted, state.stage)
        assertEquals(state, state.heard(old, "Prepare studio notes", start))
        assertEquals(false, session.pulse(start)?.canMute)
        assertTrue(session.command("one", VoiceAction.END, start))
        assertFalse(session.command("one", VoiceAction.END, start))
        assertEquals(listOf(VoiceAction.MUTE, VoiceAction.END), actions)
    }

    @Test fun retirementRevokesLaterCallbacksAndEndsOnlyItsOwnGrant() {
        val original = grant()
        val newer = grant(id = "two")
        assertTrue(OngoingVoice.acquire(original))
        assertTrue(original.attach("one", start))
        assertFalse(OngoingVoice.acquire(newer))
        OngoingVoice.release(original)
        assertFalse(original.command("one", VoiceAction.HOLD, start))
        assertTrue(OngoingVoice.acquire(newer))
        assertTrue(newer.attach("two", start))
        OngoingVoice.release(original, hold = true)
        assertSame(newer, OngoingVoice.active)
        assertTrue(newer.allows(start))
        OngoingVoice.release(newer, hold = true)
        OngoingVoice.release(newer, hold = true)
        assertEquals(listOf(VoiceAction.HOLD), actions)
        assertEquals(CallStage.Held, state.stage)
    }

    @Test fun onlyThisConnectionAndItsWaitingTurnCanContinueDelivery() {
        val session = grant()
        assertTrue(session.attach("one", start))
        assertFalse(session.allowsDelivery(connection, "studio", start))
        state = state.heard(state.ticket, "Prepare studio notes", start)
        assertTrue(session.allowsDelivery(connection, "studio", start))
        assertFalse(session.allowsDelivery(Any(), "studio", start))
        assertFalse(session.allowsDelivery(connection, "other", start))
        current = false
        assertFalse(session.allowsDelivery(connection, "studio", start))
        assertNull(session.pulse(start))
        assertFalse(session.command("one", VoiceAction.END, start))
    }

    @Test fun revokedPermissionAndEndDuringRefreshCannotLeaveAnActiveNotice() {
        val revoked = grant { current = false }
        assertTrue(revoked.attach("one", start))
        assertNull(revoked.pulse(start))
        current = true
        val ended = grant { state = state.end() }
        assertTrue(ended.attach("one", start))
        assertNull(ended.pulse(start))
        assertFalse(ended.allows(start))
    }

    @Test fun aPendingRequestStopsBackgroundDeliveryWithoutReviewingIt() {
        val grant = grant { state = state.chat(ChatUpdate(blocked = true), start) }
        assertTrue(grant.attach("one", start))
        state = state.heard(state.ticket, "Check studio hours", start)
        assertNull(grant.pulse(start))
        assertEquals(CallStage.Held, state.stage)
        assertFalse(grant.allowsDelivery(connection, "studio", start))
    }

    @Test fun onlyExplicitStandardCallsCanContinueWithAHardTimeLimit() {
        assertFalse(grant(owner.copy(demo = true)).attach("one", start))
        assertFalse(grant(owner.copy(session = "")).attach("one", start))
        assertFalse(grant().attach("one", start - 1))
        val token = grant()
        assertTrue(token.attach("one", start))
        assertTrue(token.allows(start + 3_599_999))
        assertFalse(token.allows(start + 3_600_000))
        state = state.copy(options = state.options.copy(grokLive = true))
        assertFalse(grant().attach("one", start))
        assertNull(VoiceProgress.from(state))
    }

    @Test fun notificationNeverContainsSpeechOrAccountDetails() {
        for (stage in CallStage.entries) {
            val privateText = "Private Fictional Schedule"
            val value = state.copy(stage = stage, draft = privateText, spokenRequest = privateText,
                reason = privateText, lastAudio = privateText, lines = listOf(CallLine(true, privateText)))
            val progress = VoiceProgress.from(value)
            if (!value.inForegroundCall) assertNull(progress)
            else assertNotNull(progress)
            for (needle in listOf(privateText, owner.account, owner.profile, owner.session))
                assertFalse(progress.toString().contains(needle))
        }
    }
}
