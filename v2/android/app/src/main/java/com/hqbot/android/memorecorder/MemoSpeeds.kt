package com.hqbot.android.memorecorder

import android.content.Context
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext

/** The recorder, draft chip and replay controls share one device preference.
 * A fictional session must never change a live account's playback speed. */
internal class MemoSpeeds(initial: MemoSpeed, private val write: (MemoSpeed) -> Unit) {
    var value by mutableStateOf(initial)
        private set

    fun select(speed: MemoSpeed) {
        if (value == speed) return
        value = speed
        write(speed)
    }
}

internal val LocalMemoSpeeds = staticCompositionLocalOf { MemoSpeeds(MemoSpeed.Normal) {} }

@Composable
internal fun rememberMemoSpeeds(demo: Boolean, account: String?): MemoSpeeds {
    val context = LocalContext.current.applicationContext
    return remember(context, demo, account) {
        if (demo || account == null) return@remember MemoSpeeds(MemoSpeed.Normal) {}
        val preferences = context.getSharedPreferences("hq.memo", Context.MODE_PRIVATE)
        val rate = preferences.getFloat("speed", 1f)
        MemoSpeeds(MemoSpeed.entries.firstOrNull { it.rate == rate } ?: MemoSpeed.Normal) {
            preferences.edit().putFloat("speed", it.rate).apply()
        }
    }
}
