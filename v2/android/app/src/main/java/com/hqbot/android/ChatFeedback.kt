package com.hqbot.android

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.SoundPool
import androidx.compose.runtime.*
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback

internal val soundFiles = intArrayOf(
    R.raw.hq_cue_1,
    R.raw.hq_cue_2,
    R.raw.hq_cue_3,
    R.raw.hq_cue_4,
    R.raw.hq_cue_5,
    R.raw.hq_cue_6,
    R.raw.hq_cue_7,
    R.raw.hq_cue_8,
    R.raw.hq_cue_9,
    R.raw.hq_cue_10,
    R.raw.hq_cue_11,
    R.raw.hq_cue_12,
    R.raw.hq_cue_13,
    R.raw.hq_cue_14,
)

/** Only the newest request can play. Stop a pending cue on account change, app exit or recording. */
private class CuePlayer(private val context: Context) {
    private val audio = context.getSystemService(AudioManager::class.java)
    private var pool: SoundPool? = null
    private var sample = 0
    private var current = 0
    private var ready = false
    private var requested = false

    fun silent() = audio.ringerMode != AudioManager.RINGER_MODE_NORMAL || audio.isMusicActive ||
        audio.mode != AudioManager.MODE_NORMAL

    fun play(variant: Int) {
        if (silent() || variant !in 1..soundFiles.size) return
        if (pool == null || current != variant) {
            close()
            val next = SoundPool.Builder().setMaxStreams(1)
                .setAudioAttributes(AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                .build()
            pool = next
            current = variant
            requested = true
            next.setOnLoadCompleteListener { loaded, id, status ->
                if (pool === loaded && id == sample) {
                    ready = status == 0
                    if (!ready) close()
                    else if (requested && !silent()) playSample()
                }
            }
            sample = next.load(context, soundFiles[variant - 1], 1)
            if (sample == 0) close()
        } else if (ready) playSample() else requested = true
    }

    private fun playSample() {
        requested = false
        pool?.play(sample, 1f, 1f, 1, 0, 1f)
    }

    fun close() {
        val previous = pool
        pool = null
        current = 0
        ready = false
        requested = false
        previous?.setOnLoadCompleteListener(null)
        previous?.release()
    }
}

@Composable internal fun ChatFeedback(m: HqModel) {
    if (!m.inForeground || m.account == null || m.activeMemo != null || m.dictating || m.switching ||
        m.nav.page !in setOf("conversation", "sounds")) return
    val context = LocalContext.current.applicationContext
    val haptic = LocalHapticFeedback.current
    val player = remember(context, m.account?.key, m.nav.page, m.selected?.key, m.prefs.optBoolean("replySound", true)) {
        CuePlayer(context)
    }
    DisposableEffect(player) { onDispose { player.close() } }
    LaunchedEffect(player, haptic) {
        m.feedback.collect { signal ->
            if (signal.owner != m.account?.key || !m.inForeground || m.activeMemo != null || m.dictating || m.switching ||
                m.pendingPicker?.kind == "dictate" || m.nav.page != signal.route || signal.conversation != m.selected?.key) return@collect
            if (m.prefs.optBoolean("haptics", true) && !signal.preview)
                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
            runCatching {
                if (!signal.preview && !m.prefs.optBoolean(if (signal.reply) "replySound" else "sendSound", signal.reply))
                    return@runCatching
                if (signal.reply) player.play(signal.variant)
                else if (!player.silent()) context.getSystemService(AudioManager::class.java)
                    .playSoundEffect(AudioManager.FX_KEY_CLICK)
            }.onFailure { player.close() }
        }
    }
}
