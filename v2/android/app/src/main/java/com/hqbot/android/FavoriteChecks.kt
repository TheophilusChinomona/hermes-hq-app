package com.hqbot.android

import com.hqbot.android.library.LibraryClient
import com.hqbot.android.library.board
import com.hqbot.android.quick.*
import com.hqbot.android.work.JobRepository
import com.hqbot.android.work.WorkClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeoutOrNull

/**
 * All steps have passed the local parser. Resolve remote identities before exposing
 * the first handoff. Only existing directory reads are permitted during review.
 */
internal suspend fun checkFavoriteTargets(
    api: HqApi, tile: QuickTile, plan: ReviewPlan, position: Int,
    visible: List<String>, current: () -> Boolean, validBot: (String) -> Boolean,
): ReviewPlan {
    val routine = tile.kind == "routine"
    if (plan.error != null || !routine && tile.kind != "run-job") return plan
    val steps = if (routine) tile.steps.map(::QuickTile) else listOf(tile)
    fun stale() = ReviewPlan(error = "This action changed. Review the latest version.")
    if (steps.size != plan.rows.size || position !in 0..steps.size || !current()) return stale()
    val rows = plan.rows.toMutableList()
    for (i in position until steps.size) {
        currentCoroutineContext().ensureActive()
        if (!current()) return stale()
        val part = steps[i]
        val prefix = if (routine) "Step " + (i + 1) + " · " else ""
        fun unavailable(reason: String) = ReviewPlan(error = prefix + reason)
        val bot = part.targetBot()
        // A scheduled job is profile-scoped. An unrelated pending Bot Chat turn does not own the job.
        val needsChat = rows[i].handoff is Handoff.Draft
        if (bot.isNotEmpty() && (visible.count { it == bot } != 1 || needsChat && !validBot(bot)))
            return unavailable("The Bot is unavailable. Choose it again in Edit.")
        if (api.demo) continue // Demo identities are checked by the complete, in-memory feed.
        var problem = "Check the connection and review this step again."
        try {
            when (part.kind) {
                "run-job" -> {
                    problem = "The schedule could not be verified. Check its Bot and name in Jobs."
                    val target = part.workPreset(visible) ?: return unavailable(problem)
                    val repo = JobRepository(WorkClient(api) { check(current()); api })
                    val review = withTimeoutOrNull(10_000) { repo.review(target.owner, target.id) } ?: return unavailable(problem)
                    if (!current()) return stale()
                    val job = review.row
                    val value = job.favoriteJob(!review.readOnly && !api.readOnly)
                    if (value.owner != target.owner || value.id != target.id ||
                        target.jobName.isNotBlank() && target.jobName != job.text("name", "title"))
                        return unavailable(problem)
                    rows[i] = rows[i].copy(job = value, note = value.label + " · @" + value.owner +
                        value.schedule.takeIf { it.isNotEmpty() }?.let { "\n" + it }.orEmpty() +
                        if (review.readOnly || api.readOnly) "\nRead-only · Open Jobs to view this schedule." else "")
                }
                "open-tile" -> {
                    problem = "The Tile could not be verified. Choose it again in Edit."
                    val target = FavoriteTileTarget(false, part.target(), part["pinName"])
                    val board = withTimeoutOrNull(10_000) { LibraryClient(api).board() } ?: return unavailable(problem)
                    if (target.resolve(board) == null) return unavailable(problem)
                }
            }
        } catch (cancel: CancellationException) { throw cancel }
        catch (_: Exception) { return unavailable(problem) }
    }
    currentCoroutineContext().ensureActive()
    return if (current()) plan.copy(rows = rows) else stale()
}

internal suspend fun FavoriteRowHost.verify(
    tile: QuickTile, plan: ReviewPlan, position: Int, current: () -> Boolean
) = checkFavoriteTargets(api, tile, plan, position,
    shortcutRoster(model.bots, model.prefs).map { it.key }, { current() && active() }) { id ->
    val bot = shortcutRoster(model.bots, model.prefs).singleOrNull { it.key == id } ?: return@checkFavoriteTargets false
    bot.primaryChat.isBlank() || botConversation(bot, model.threads)?.let {
        it.key !in model.deletingKeys && it.key !in model.transfers &&
            model.unconfirmed.values.none { pending -> pending.thread.key == it.key }
    } == true
}

/** Opening a draft must target the exact Bot Chat, even when a named chat on this Bot is selected. */
internal fun FavoriteRowHost.openRoutineChat(step: RoutineStep, draft: Handoff.Draft): Boolean {
    if (!active()) return false
    val bot = shortcutRoster(model.bots, model.prefs).singleOrNull { it.key == draft.profile } ?: return false
    val target = if (bot.primaryChat.isBlank()) ThreadRef(bot.key, "", "Bot Chat", hidden = true)
        else botConversation(bot, model.threads) ?: return false
    if (target.key in model.deletingKeys || model.sending[target.key] == true ||
        target.key in model.transfers || model.unconfirmed.values.any { it.thread.key == target.key }) return false
    model.open(target)
    if (model.selected?.key != target.key) return false
    if (draft.text.isEmpty()) step.report(model, RoutineResult.Opened)
    else model.appendReviewed("", draft.text) { step.report(model, RoutineResult.Draft) }
    return true
}

internal class RoutineStep(val source: MobileGateway, val tile: QuickTile, val index: Int) {
    fun report(model: HqModel, result: RoutineResult) {
        if (model.account?.key != source.accountId || !model.currentGateway(source)) return
        val board = readBoard(model.prefs.quickState(), QuickScope.from(source))
        val next = board.recordStep(tile, index, result) ?: return
        model.saveFavorites(next.state())
    }
}
