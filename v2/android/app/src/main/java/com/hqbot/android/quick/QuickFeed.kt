package com.hqbot.android.quick

/**
 * Optional in-memory data from the host, scoped to one signed-in account. Wrap QuickPage with
 * CompositionLocalProvider(LocalQuickFeed provides feed) to show already loaded summaries.
 * Replace the value on updates. Omit the feed for a fully offline workspace. Supplying routes
 * narrows the built-in iOS allowlist. A complete catalog makes a missing specific target unavailable.
 * For example, set completeKinds to setOf("job-card") only after loading all job owners.
 * A run-job references a job-card, new-chat references a project and open-tile references a
 * dashboard-tile. Include the profile and column on every scoped record. Use an empty list
 * without completeKinds while a catalog is loading. Duplicates are treated as ambiguous.
 * No feed data, answers, approvals or form inputs are written into the Favorites document.
 */
data class QuickFeed(
    val accountId: String,
    val cards: List<QuickCardSummary> = emptyList(),
    val replies: List<QuickReply> = emptyList(),
    val completeKinds: Set<String> = emptySet(),
    val routes: Set<String>? = null
)

/**
 * Supply only display-safe text, never request bodies, credentials or hidden session fields.
 * Use the iOS kind and exact target: taskView, goalId, roomKey, sessionId, job ("owner|id"),
 * boardSlug, pin, dashboardPageId, usage days as a string, project key ("project") or "" for
 * an overview. A column-filtered board needs its own columnStatus. Profile "" is account-wide.
 * For job cards use the job owner as profile. Values are literal text, with no HTML or links.
 */
data class QuickCardSummary(
    val kind: String,
    val target: String = "",
    val profile: String = "",
    val name: String = "",
    val summary: String = "",
    val lines: List<String> = emptyList(),
    val count: Int? = null,
    val progress: Float? = null,
    val trend: List<Float> = emptyList(),
    val columnStatus: String = "",
    val available: Boolean = true,
    val entries: List<FavoriteEntry> = emptyList()
)

/** Trusted host entries. These are never parsed from the shared Favorites layout. */
sealed interface FavoriteEntry {
    val label: String
    data class Task(val id: String, override val label: String, val revision: Long, val status: String,
                    val repeating: Boolean, val writable: Boolean) : FavoriteEntry
    data class Job(val owner: String, val id: String, override val label: String, val stamp: String,
                   val schedule: String, val delivery: String, val runnable: Boolean) : FavoriteEntry
    data class Conversation(val owner: String, val id: String, override val label: String,
                           val question: Boolean) : FavoriteEntry
}

enum class QuickReplyState { Waiting, Answer, Error, Saved }

internal data class AskKey(val id: String, val bot: String, val kind: String)
internal val QuickTile.askKey get() = AskKey(id, bot, kind)

/**
 * Only supply a reply explicitly associated with this card and Bot in the source account.
 * Replace a single Waiting record with Answer or Error as the host's reviewed chat progresses.
 * Pass the actual message ID for a bookmarkable answer. If the host cannot establish card
 * identity from its own chat context, omit the reply and let the user pick a saved answer.
 */
data class QuickReply(
    val tileId: String,
    val profile: String,
    val question: String,
    val text: String,
    val messageId: String = "",
    val state: QuickReplyState = QuickReplyState.Answer
)

internal fun QuickReply.canDisplay(saved: Map<String, String>): Boolean =
    state != QuickReplyState.Saved || (messageId.isNotBlank() && saved[messageId] == text)

internal fun QuickFeed?.forScope(scope: QuickScope): QuickFeed =
    this?.takeIf { it.accountId.isNotBlank() && it.accountId == scope.account } ?: QuickFeed(scope.account)

internal fun QuickTile.feedKind(): String = when (kind) {
    "run-job" -> "job-card"
    "open-tile" -> "dashboard-tile"
    "new-chat" -> "project"
    else -> kind
}

internal fun QuickTile.target(): String = when (feedKind()) {
    "project" -> this["project"]
    "tasks" -> this["taskView"].ifBlank { "today" }
    "goal" -> this["goalId"]
    "group-chat" -> this["roomKey"]
    "chat-session" -> this["sessionId"]
    "job-card" -> this["job"]
    "kanban" -> this["boardSlug"]
    "dashboard-tile" -> this["pin"]
    "dashboard-page" -> this["dashboardPageId"].ifBlank { HOME }
    "usage" -> data.optInt("days", 7).toString()
    else -> ""
}

internal fun QuickTile.targetBot(): String = when {
    feedKind() == "job-card" && this["job"].isNotEmpty() -> this["job"].substringBefore('|')
    feedKind() in setOf("dashboard-tile", "dashboard-page", "group-chat", "goal") -> ""
    else -> bot
}

internal fun QuickFeed.matches(tile: QuickTile): List<QuickCardSummary> = cards.filter {
    it.kind == tile.feedKind() && it.profile == tile.targetBot() &&
        it.target == tile.target() && it.columnStatus == tile["columnStatus"]
}

internal fun QuickFeed.summary(tile: QuickTile, scope: QuickScope): QuickCardSummary? {
    if (accountId != scope.account || !tile.belongsTo(scope) || !tile.supported) return null
    val bot = tile.targetBot()
    if (bot.isNotEmpty() && !scope.knows(bot)) return null
    return matches(tile).singleOrNull()?.takeIf { it.available }
}

/** Only an unchanged, unambiguous card from this account can keep its review open.
 * Other lists on the page finish loading independently. */
internal fun QuickFeed.sameCard(previous: QuickFeed, tile: QuickTile, scope: QuickScope): Boolean {
    val shown = previous.summary(tile, scope) ?: return false
    val kind = tile.feedKind()
    return routes == previous.routes && (kind in completeKinds) == (kind in previous.completeKinds) &&
        summary(tile, scope) == shown
}

internal fun QuickFeed.reply(tile: QuickTile, scope: QuickScope): QuickReply? {
    if (accountId != scope.account || !tile.supported || tile.kind !in asks ||
        !tile.belongsTo(scope) || !scope.knows(tile.bot)) return null
    return replies.singleOrNull { it.tileId == tile.id && it.profile == tile.bot && it.question.isNotBlank() }
}
