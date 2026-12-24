package com.hqbot.android.calls

/**
 * One explicit grant for the current standard call. The opaque notification actions
 * are scoped to this grant, never to an account or a reusable conversation ID.
 * No operation on the lock screen can acquire or unmute the microphone.
 */
internal enum class VoiceAction { MUTE, HOLD, END }

internal data class VoiceProgress(val label: String, val canMute: Boolean) {
    companion object {
        fun from(state: CallTurn): VoiceProgress? {
            if (!state.inForegroundCall || state.options.grokLive || state.blocked) return null
            val phase = when (state.stage) {
                CallStage.Listening -> "Listening"
                CallStage.Transcribing -> "Transcribing"
                CallStage.Speaking -> "Speaking"
                CallStage.Waiting -> "Waiting for a reply"
                CallStage.Review -> "Review in HQ"
                CallStage.Muted -> "Microphone muted"
                else -> return null
            }
            val label = if (state.muted && state.stage != CallStage.Muted) "$phase · Muted" else phase
            return VoiceProgress(label, !state.muted && state.stage != CallStage.Muted)
        }
    }
}

internal class VoiceGrant(
    val owner: CallOwner,
    val connection: Any,
    val token: String,
    val started: Long,
    private val turn: () -> CallTurn,
    private val valid: () -> Boolean,
    private val refresh: () -> Unit,
    private val act: (VoiceAction) -> Unit,
) {
    private var attached = false
    private var retired = false
    private val expires = started + 60 * 60_000L
    private fun current(now: Long) =
        !retired && owner.valid && !owner.demo && token.isNotBlank() && now in started until expires && valid()

    fun attach(id: String, now: Long): Boolean {
        if (id != token || attached || !current(now) || VoiceProgress.from(turn()) == null) return false
        attached = true
        return true
    }

    fun allows(now: Long): Boolean = attached && current(now) && VoiceProgress.from(turn()) != null

    fun allowsDelivery(api: Any, session: String, now: Long): Boolean {
        if (connection !== api || owner.session != session || !allows(now)) return false
        val state = turn()
        return state.stage == CallStage.Waiting && !state.muted
    }

    fun pulse(now: Long): VoiceProgress? {
        if (!allows(now)) return null
        refresh()
        return if (allows(now)) VoiceProgress.from(turn()) else null
    }

    fun command(id: String, action: VoiceAction, now: Long): Boolean {
        if (token != id || !allows(now)) return false
        if (action == VoiceAction.MUTE && VoiceProgress.from(turn())?.canMute != true) return false
        if (action != VoiceAction.MUTE) retired = true
        act(action)
        return true
    }

    fun retire(hold: Boolean) {
        if (retired) return
        retired = true
        if (hold) act(VoiceAction.HOLD)
    }
}

/** Owned by the main looper. A fresh process always starts with an empty registry. */
internal object OngoingVoice {
    var active: VoiceGrant? = null
        private set

    fun acquire(grant: VoiceGrant): Boolean {
        if (active != null) return false
        active = grant
        return true
    }

    fun release(grant: VoiceGrant, hold: Boolean = false) {
        if (active !== grant) return
        active = null
        grant.retire(hold)
    }
}
