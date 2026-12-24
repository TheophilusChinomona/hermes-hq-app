package com.hqbot.android

import org.json.JSONObject

internal enum class ChatsUnder(val key: String, val title: String, val recent: Int = 0) {
    OFF("off", "Off"), ACTIVE("active", "Active"), PINNED("pinned", "Pinned Only"),
    ONE("recent:1", "Pinned + 1 recent", 1), TWO("recent:2", "Pinned + 2 recent", 2),
    THREE("recent:3", "Pinned + 3 recent", 3), FIVE("recent:5", "Pinned + 5 recent", 5);

    companion object {
        fun all(prefs: JSONObject) = entries.find { it.key == prefs.text("chatsUnder") } ?: OFF
        fun own(prefs: JSONObject, bot: String) = entries.find { it.key == prefs.child("chatsUnderBots").text(bot) }
        fun forBot(prefs: JSONObject, bot: String) = own(prefs, bot) ?: all(prefs)
    }
}

internal enum class ChatConnector(val title: String) {
    BRANCH("Branches"), ARROWS("Arrows"), SPLINES("Curves"), QUILL("Quill"), DOTS("Dots"),
    RAIL("Rail"), LINE("Line"), DIVIDERS("Dividers"), NONE("None");
    companion object {
        fun selected(prefs: JSONObject) = entries.find { it.name.equals(prefs.text("chatsUnderStyle"), true) } ?: BRANCH
    }
}

internal fun ThreadRef.needsAnswer(snapshot: ChatSnapshot?) =
    if (snapshot == null) activity == "needs-input" else snapshot.questions.any { !it.expired() }

internal fun ThreadRef.working(snapshot: ChatSnapshot?) = snapshot?.running ?: (activity == "working")

internal data class ChatsUnderRows(val shown: List<ThreadRef>, val more: Int)

internal fun botChatRows(
    bot: String, candidates: List<ThreadRef>, mode: ChatsUnder, shortcuts: Set<String>, pinned: (ThreadRef) -> Boolean,
    activity: (ThreadRef) -> ChatSnapshot?, inProject: (ThreadRef) -> Boolean,
): ChatsUnderRows {
    val eligible = candidates.filter { it.profile == bot && !it.archived && !it.hidden && !it.fresh }
        .distinctBy(ThreadRef::key).sortedByDescending(ThreadRef::updated)
    val manual = eligible.filter { it.key in shortcuts }
    if (mode == ChatsUnder.OFF) return ChatsUnderRows(manual, 0)
    val others = eligible.filter { it.key !in shortcuts && !inProject(it) }
    val automatic = if (mode == ChatsUnder.ACTIVE) {
        others.mapNotNull { row ->
            val live = activity(row)
            val rank = when {
                row.needsAnswer(live) -> 0
                row.working(live) -> 1
                row.unread -> 2
                else -> return@mapNotNull null
            }
            rank to row
        }.sortedBy { it.first }.take(5).map { it.second }
    } else {
        val (fixed, recent) = others.partition(pinned)
        fixed.take(5) + recent.take(mode.recent)
    }
    val shown = manual + automatic
    return ChatsUnderRows(shown, if (shown.isEmpty()) 0 else others.size - automatic.size)
}

/** Explicit links are independent of the automatic recent-chat preference. Show every
 * unread task reply and fill out the first three places with the most recent others. */
internal fun ChatsUnderRows.withTasks(owner: String, linked: List<ThreadRef>): ChatsUnderRows {
    val tasks = linked.filter { it.profile == owner && it.planChat?.kind == com.hqbot.android.work.PlanKind.TASK }
        .distinctBy(ThreadRef::key)
        .sortedWith(compareByDescending<ThreadRef> { it.unread }.thenByDescending { it.updated })
    if (tasks.isEmpty()) return this
    val visible = tasks.take(maxOf(3, tasks.count { it.unread }))
    val keys = tasks.mapTo(hashSetOf(), ThreadRef::key)
    return ChatsUnderRows(shown.filterNot { it.key in keys } + visible, more + tasks.size - visible.size)
}

internal fun JSONObject.migrateChatRows(previous: String, new: String?): JSONObject {
    if (has("botChatShortcuts")) {
        val ordered = namesOf("botChatShortcuts").mapNotNull { key ->
            if (key.threadOwner() != previous) key
            else if (new != null) threadKey(new, key.removePrefix(threadKey(previous, ""))) else null
        }.distinct()
        put("botChatShortcuts", org.json.JSONArray(ordered))
    }
    return this
}
