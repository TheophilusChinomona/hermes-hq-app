package com.hqbot.android

import com.hqbot.android.quick.QuickScope
import com.hqbot.android.quick.QuickReply
import com.hqbot.android.quick.QuickReplyState
import com.hqbot.android.quick.QuickTile
import com.hqbot.android.quick.asks
import com.hqbot.android.quick.flag
import com.hqbot.android.quick.readable
import com.hqbot.android.quick.reviewPosition
import com.hqbot.android.quick.template
import com.hqbot.android.quick.RoutineResult

/** Resolve a Bot's canonical conversation using the roster's ID, never its title or list position. */
internal fun botConversation(bot: Bot, chats: List<ThreadRef>): ThreadRef? {
    val sid = bot.primaryChat.takeIf { it.isNotBlank() } ?: return null
    val matching = chats.filter { it.profile == bot.key && it.sid == sid }
    if (matching.isEmpty()) return ThreadRef(bot.key, sid, "Bot Chat", hidden = true)
    return matching.singleOrNull()?.takeUnless {
        it.archived || it.protected || it.origin != null || it.planChat != null
    }
}

/** A background question cannot implicitly enter a project's context. */
internal fun favoriteChat(bot: Bot, chats: List<ThreadRef>): ThreadRef? =
    botConversation(bot, chats)?.takeIf { it.project.isEmpty() && it.projectId.isEmpty() }

internal class FavoriteSend(
    val source: MobileGateway,
    val target: ThreadRef,
    val tile: QuickTile,
    val draft: Draft,
    val step: RoutineStep? = null,
    val onResult: (Boolean) -> Unit = {},
    private val sourcePrompt: String? = null
) {
    private val sourceTile get() = step?.tile ?: tile
    private fun ownsAction(m: HqModel): Boolean {
        if (step != null) {
            if (step.source !== source || sourceTile.kind != "routine" || tile.kind != "send" ||
                sourceTile.steps.getOrNull(step.index)?.toString() != tile.signature || !tile.data.readable(true)) return false
            val board = com.hqbot.android.quick.readBoard(m.prefs.quickState(), QuickScope.from(source))
            if (board.reviewPosition(sourceTile) != step.index) return false
        } else if (tile.kind in asks) return true
        if (tile.kind == "prompt") {
            val board = com.hqbot.android.quick.readBoard(m.prefs.quickState(), QuickScope.from(source))
            if (sourcePrompt.isNullOrEmpty() || tile.template(board.prompts) != sourcePrompt) return false
        }
        return tile.kind in setOf("send", "prompt") && !tile.data.flag("draftOnly") && !tile.data.flag("flag")
    }

    fun confirmed(model: HqModel, queued: Boolean) {
        step?.report(model, if (queued) RoutineResult.Queued else RoutineResult.Accepted)
        onResult(true)
    }
    fun allowed(m: HqModel, snapshot: ChatSnapshot? = m.chats[target.key]): Boolean {
        if (m.account?.key != source.accountId || m.api !== source || !m.currentGateway(source) ||
            m.engine != Engine.HERMES || !m.inForeground || m.nav.page != "quick-actions" ||
            m.credentialsForm || m.switching || m.readOnly || source.readOnly || tile.bot != target.profile ||
            !sourceTile.supported || !ownsAction(m) || !sourceTile.belongsTo(QuickScope.from(source))) return false
        val chosen = shortcutRoster(m.bots, m.prefs).singleOrNull { it.key == tile.bot } ?: return false
        if (favoriteChat(chosen, m.threads)?.key != target.key || target.key in m.deletingKeys ||
            target.key in m.transfers || m.loading[target.key] == true ||
            m.unconfirmed.values.any { it.thread.key == target.key && it.id != draft.input }) return false
        val current = m.prefs.child("quickBoard").rows("tiles").singleOrNull { it.text("id") == sourceTile.id }
        if (current?.toString() != sourceTile.signature || m.threadLinks().any { it.key == target.key }) return false
        return snapshot == null || (snapshot.thread.key == target.key && !snapshot.thread.archived &&
            !snapshot.thread.protected && snapshot.thread.project.isBlank() && snapshot.thread.projectId.isBlank() &&
            snapshot.thread.origin == null && snapshot.thread.planChat == null && !snapshot.running && snapshot.queue.isEmpty() &&
            !snapshot.held && snapshot.questions.isEmpty())
    }
}

internal fun FavoriteRowHost.question(
    tile: QuickTile, text: String, step: RoutineStep? = null, onResult: (Boolean) -> Unit = {}
): FavoriteSend? {
    val words = text.trim()
    if (!active() || words.isBlank() || words.startsWith("/") || words.reservedReply() ||
        words.length > com.hqbot.android.quick.TEXT_LIMIT) return null
    val bot = shortcutRoster(model.bots, model.prefs).singleOrNull { it.key == tile.bot } ?: return null
    val target = favoriteChat(bot, model.threads) ?: return null
    if (model.sending[target.key] == true) return null
    val prompt = if (tile.kind == "prompt")
        tile.template(com.hqbot.android.quick.readBoard(model.prefs.quickState(), QuickScope.from(api)).prompts) else null
    return FavoriteSend(api, target, tile, Draft(words), step, onResult, prompt).takeIf { it.allowed(model) }
}

internal fun FavoriteRowHost.openAnswer(tile: QuickTile, answer: QuickReply) {
    if (!active()) return
    val origin = model.favoriteQuestions[tile.id]
    val snapshot = origin?.let { model.chats[it.thread] }
    val ref = snapshot?.thread
    val visible = shortcutRoster(model.bots, model.prefs).singleOrNull { it.key == tile.bot }
    if (origin == null || ref == null || visible == null || ref.profile != tile.bot || ref.archived ||
        ref.key in model.deletingKeys || origin.words != answer.question || origin.profile != tile.bot ||
        (answer.state == QuickReplyState.Answer && origin.reply(snapshot) != answer)) {
        model.notice = "This conversation changed. Check Sessions."
        return
    }
    model.open(ref)
}
