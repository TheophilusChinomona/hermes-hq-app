package com.hqbot.android

import android.content.Context
import com.google.firebase.messaging.RemoteMessage

/** No Google account, Firebase project, token, or provider connection. */
internal fun fixtureWake(app: Context, device: String) {
    check(BuildConfig.HQ_FIREBASE && InboxChannel.project(app).isEmpty())
    fun wake() = RemoteMessage.Builder("fixture-only").addData("hqInbox", device)
    check(!receiveInboxWake(app, wake().addData("session", "studio-room").build()))
    check(receiveInboxWake(app, wake().build()))
    check(receiveInboxWake(app, RemoteMessage.Builder("fixture-only").addData("hqInbox", "a".repeat(32)).build()))
}
