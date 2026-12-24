package com.hqbot.android.offers

import com.hqbot.android.HqApi
import org.json.JSONObject

// TasksAPI in HermesKit/Pages/Tasks/TasksStore.swift. Offers have no client revision
// parameter. The service rejects already-answered IDs. Task edits carry the exact rev.
internal suspend fun HqApi.readOffers(): OfferBoard =
    OfferBoard(request(TASKS_PATH, "GET", null, SHARED_PROFILE))

internal suspend fun HqApi.writeDecision(review: OfferReview): JSONObject {
    val source = review.card.source
    val action = review.action
    require(action in review.card.actions)
    return when (source) {
        is Closure -> {
            val task = requireNotNull(review.card.item?.task)
            val body = JSONObject().put("rev", task.rev)
            when (action) {
                OfferAction.MARK_DONE -> body.put("status", "done")
                OfferAction.KEEP_OPEN -> body.put("keep_open", true)
                OfferAction.UNDO_COMPLETION -> body.put("status", "open")
                else -> throw IllegalArgumentException()
            }
            request("$TASKS_PATH/${task.id}", "PATCH", body, SHARED_PROFILE)
        }
        is Proposed -> {
            val verb = when (action) {
                OfferAction.ACCEPT, OfferAction.WITHOUT_LIST, OfferAction.GOAL_ONLY, OfferAction.JUST_TASKS -> "accept"
                OfferAction.DECLINE -> "decline"
                OfferAction.UNDO_ACCEPTANCE -> "undo"
                OfferAction.MOVE -> "move"
                OfferAction.LEAVE -> "leave"
                else -> throw IllegalArgumentException()
            }
            val body = JSONObject().put("action", verb).put("list", action != OfferAction.WITHOUT_LIST)
            if (source.kind != OfferKind.LIST) {
                body.put("plan", action != OfferAction.GOAL_ONLY).put("in_goal", action != OfferAction.JUST_TASKS)
            }
            request("$TASKS_PATH/offers/${source.id}", "POST", body, SHARED_PROFILE)
        }
    }
}

internal sealed interface Answer {
    data object Lost : Answer
    data object Rejected : Answer
    data object Invalid : Answer
    data class SavedTask(val task: TaskStamp) : Answer
    data class SavedProposal(val proposal: Proposal, val revision: Long) : Answer
}

internal class Attempt(review: OfferReview, private val boardRev: Long) {
    private val source = review.card.source
    private val before = requireNotNull(review.card.item)
    val action = review.action
    var answer: Answer = Answer.Lost
        private set

    fun received(raw: JSONObject) {
        answer = try {
            when {
                raw.failed() || raw.valueOf("detail") != null -> Answer.Rejected
                source is Closure -> {
                    val task = (raw.objectAt("task") ?: raw).taskStamp()
                    if (matchesTask(task)) Answer.SavedTask(task) else Answer.Invalid
                }
                else -> {
                    val saved = requireNotNull(raw.objectAt("offer")).proposal()
                    require(raw.optJSONArray("sections") != null && raw.revision() > boardRev)
                    require(source.kind == OfferKind.LIST || raw.optJSONArray("goals") != null)
                    if (matchesProposal(saved)) Answer.SavedProposal(saved, raw.revision()) else Answer.Invalid
                }
            }
        } catch (_: Exception) {
            Answer.Invalid
        }
    }

    private fun matchesTask(task: TaskStamp): Boolean {
        val prior = requireNotNull(before.task)
        if (task.id != prior.id || task.rev <= prior.rev || task.title != prior.title || task.who != prior.who ||
            !task.belongsTo(source.scope) || task.bot != prior.bot || task.chatSession != prior.chatSession ||
            task.due != prior.due || task.repeat != prior.repeat || task.edited != prior.edited ||
            task.section != prior.section || task.goal != prior.goal || task.milestone != prior.milestone) return false
        return when (action) {
            OfferAction.MARK_DONE -> task.status == "done" && task.reason == null
            OfferAction.KEEP_OPEN -> task.status == prior.status && task.reason?.kept == true &&
                task.reason == prior.reason?.copy(kept = true)
            OfferAction.UNDO_COMPLETION -> task.status == "open" && task.reason == null
            else -> false
        }
    }

    private fun matchesProposal(saved: Proposal): Boolean {
        val prior = requireNotNull(before.proposal)
        if (saved.details != prior.details) return false
        return when (action) {
            OfferAction.ACCEPT -> saved.state == "accepted" && saved.listed != false && saved.plan != false && saved.inGoal != false
            OfferAction.WITHOUT_LIST -> saved.state == "accepted" && saved.listed == false
            OfferAction.JUST_TASKS -> saved.state == "accepted" && saved.inGoal == false
            OfferAction.GOAL_ONLY -> saved.state == "accepted" && saved.plan == false
            OfferAction.DECLINE -> saved.state == "declined"
            OfferAction.UNDO_ACCEPTANCE -> saved.state == "undone"
            OfferAction.MOVE, OfferAction.LEAVE -> saved.state == "accepted" && saved.added == prior.added &&
                saved.moveState == (if (action == OfferAction.MOVE) "moved" else "left")
            else -> false
        }
    }

    /** A response alone never marks a card saved. Check the authoritative read, including links. */
    fun verified(board: OfferBoard, current: OfferCardState): Boolean {
        val now = current.item ?: return false
        if (board.revision <= boardRev || current.status == OfferStatus.CHANGED) return false
        val response = answer
        if (response == Answer.Rejected) return false
        return when (source) {
            is Closure -> {
                val task = now.task ?: return false
                matchesTask(task) && (response !is Answer.SavedTask || response.task == task)
            }
            is Proposed -> {
                val saved = now.proposal ?: return false
                if (!matchesProposal(saved)) return false
                if (response is Answer.SavedProposal &&
                    (response.proposal != saved || response.revision > board.revision)) return false
                val setup = saved.details.setup
                if (action == OfferAction.ACCEPT && setup?.name != null && setup.why == null &&
                    before.goal?.why == null && now.goal?.why != saved.details.title.take(300)) return false
                when (action) {
                    OfferAction.UNDO_ACCEPTANCE -> board.undoVerified(before, saved)
                    OfferAction.DECLINE -> true
                    OfferAction.LEAVE -> now.matchesAddedItems() && before.moving.all { board.unchanged(it) }
                    else -> now.matchesAddedItems()
                }
            }
        }
    }
}
