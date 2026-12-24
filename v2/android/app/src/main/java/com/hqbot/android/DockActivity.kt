package com.hqbot.android

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject

internal const val DOCK_COUNTS = "alwaysShowCounts"

internal data class DockBadge(val count: Int, val needsReply: Boolean = false) {
    fun label(always: Boolean): String? = when {
        count <= 0 || !always && !needsReply -> null
        count > 99 -> "99+"
        else -> count.toString()
    }

    fun description(jobs: Boolean = false): String = when {
        count <= 0 -> ""
        needsReply -> if (count == 1) "1 conversation needs your reply" else "$count conversations need your reply"
        jobs -> if (count == 1) "1 needs attention" else "$count need attention"
        else -> "$count new"
    }
}

internal data class DockActivity(val bots: DockBadge, val sessions: DockBadge, val recheckAt: Long?)

/** Match the iPhone tab totals. An approval counts once per conversation even
 * when there are several questions, or the same conversation is also unread. */
internal fun dockActivity(
    bots: List<Bot>, threads: List<ThreadRef>, chats: Map<String, ChatSnapshot>,
    deleting: Set<String>, prefs: JSONObject, combined: Boolean, now: Long,
): DockActivity {
    val hidden = hiddenBots(bots, prefs).toSet()
    val primary = bots.associate { it.key to it.primaryChat }
    val muted = prefs.namesOf("muted").toSet()
    val until = prefs.child("muteUntil")
    val counted = mutableSetOf<String>()
    var botUnread = 0
    var sessionsUnread = 0
    var requests = 0
    var combinedTotal = 0
    var recheck: Long? = null
    fun revisit(at: Long) {
        if (at > now && at < (recheck ?: Long.MAX_VALUE)) recheck = at
    }
    for (row in threads) {
        if (row.archived || row.profile in hidden || row.planChat != null || row.sid.startsWith("cron_")) continue
        val key = row.key
        if (key in deleting || !counted.add(key)) continue
        val chat = chats[key]
        val waiting = if (chat != null) chat.questions.any { question ->
            revisit(question.deadline)
            question.deadline <= 0 || question.deadline > now
        } else row.activity == "needs-input"
        val botChat = row.hidden || row.sid.isNotEmpty() && primary[row.profile] == row.sid
        val unread = row.unread && row.profile !in muted && (!botChat || !row.working(chat)) &&
            until.optLong(row.profile).also(::revisit) <= now
        // An explicit request still needs attention when reply notifications are muted.
        if (waiting) requests++
        if (unread || waiting) combinedTotal++
        if (unread) {
            if (botChat) botUnread++ else sessionsUnread++
        }
    }
    return DockActivity(
        bots = if (combined && requests > 0) DockBadge(requests, true)
            else DockBadge(if (combined) combinedTotal else botUnread),
        sessions = if (requests > 0) DockBadge(requests, true) else DockBadge(sessionsUnread),
        recheckAt = recheck,
    )
}

@Composable
internal fun rememberDockActivity(m: HqModel): DockActivity {
    val clock = LocalMuteClock.current
    var elapsed by remember(clock) { mutableIntStateOf(0) }
    val activity by remember(m, clock, elapsed) {
        derivedStateOf {
            dockActivity(m.bots, m.ordinaryThreads, m.chats, m.deletingKeys, m.prefs,
                "sessions" !in m.pins, clock.now())
        }
    }
    val deadline = activity.recheckAt
    LaunchedEffect(clock, deadline, m.inForeground) {
        if (deadline != null && m.inForeground) {
            clock.await(deadline)
            elapsed++
        }
    }
    return activity
}
