package com.hqbot.android

import android.app.Service
import android.content.Context
import android.content.Intent

/** The standalone distribution uses authenticated polling and does not link any Firebase SDK. */
internal object InboxChannel {
    fun project(@Suppress("UNUSED_PARAMETER") context: Context) = ""
    suspend fun token(@Suppress("UNUSED_PARAMETER") context: Context): String? = null
}

/** Manifest entry disabled by default in the standalone build. */
class InboxMessagingService : Service() {
    override fun onBind(intent: Intent?) = null
}
