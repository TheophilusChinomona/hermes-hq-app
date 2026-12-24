package com.hqbot.android

import android.content.Context

/** Unknown registrations must not displace an earlier wake in either queue. */
internal fun fixtureWake(app: Context, device: String) {
    for (urgent in listOf(false, true)) {
        InboxJobs.wake(app, device, urgent)
        InboxJobs.wake(app, "a".repeat(32), urgent)
    }
}
