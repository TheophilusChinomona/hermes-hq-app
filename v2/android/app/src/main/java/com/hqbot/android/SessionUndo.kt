package com.hqbot.android

/** Kept only while the current process and gateway are active. A dismissal on another
 * account or after a disconnect can never authorize deletion. */
internal class SessionUndo(
    val service: MobileGateway,
    val thread: ThreadRef,
    val delete: Boolean = false,
    val revision: Revision? = null,
    val draft: Draft? = null,
) {
    fun stillMatches(now: ThreadRef?, current: Boolean, foreground: Boolean, idle: Boolean): Boolean {
        if (!current || !foreground || !idle || thread.profile != service.profile) return false
        if (now == null) return !delete || thread.archived
        return now.key == thread.key && now.title == thread.title && now.updated == thread.updated &&
            now.archived == thread.archived && !now.protected && !now.hidden
    }
}

/** Replacing the batch restarts the Undo interval. A stale timeout cannot expire its successor. */
internal class SessionBatch private constructor(val items: List<SessionUndo>) {
    constructor(first: SessionUndo) : this(listOf(first))

    val delete = items.first().delete
    val keys = if (delete) items.map { it.thread.key }.toSet() else emptySet()
    val label get() = when {
        !delete -> "Chat archived"
        items.size == 1 -> "Deleting chat…"
        else -> "Deleting ${items.size} chats…"
    }

    fun append(next: SessionUndo): SessionBatch? {
        if (!delete || !next.delete || next.thread.key in keys ||
            items.first().service.accountId != next.service.accountId ||
            items.first().service.demo != next.service.demo) return null
        return SessionBatch(items + next)
    }
}
