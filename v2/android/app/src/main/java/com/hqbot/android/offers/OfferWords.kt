package com.hqbot.android.offers

import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

internal fun whenDue(value: String): String = runCatching {
    if (value.length == 10) LocalDate.parse(value).format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM))
    else OffsetDateTime.parse(value).atZoneSameInstant(ZoneId.systemDefault())
        .format(DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT))
}.getOrDefault(value)

internal fun Measure.words(): String {
    fun number(value: Double) = value.toBigDecimal().stripTrailingZeros().toPlainString()
    return listOfNotNull(number(start) + " → " + number(target), unit).joinToString(" ")
}

internal fun countItems(count: Int, item: String) = "$count $item" + if (count == 1) "" else "s"

internal fun OfferCardState.changePrompt(): String {
    val subject = when (source.kind) {
        OfferKind.LIST -> "list"
        OfferKind.GOAL -> "goal"
        OfferKind.PLAN -> "plan"
        OfferKind.CHECK_IN -> "check-in"
        OfferKind.GOAL_TASKS -> "tasks"
        OfferKind.CLOSE -> return ""
    }
    val name = title.replace(Regex("""\s+"""), " ").trim()
    return "Please revise the proposed $subject for “$name” and show me the changes before adding anything."
}

internal fun OfferCardState.statusLine(): String? = when (status) {
    OfferStatus.UNCHECKED -> "Checking Tasks…"
    OfferStatus.ACCEPTED -> {
        val proposal = item?.proposal
        val count = proposal?.added?.size ?: 0
        when {
            proposal?.listed == false -> "Added without a list"
            proposal?.moveState == "new" -> "Accepted · Choose whether to move the existing tasks"
            proposal?.moveState == "moved" -> "Accepted · Tasks moved"
            proposal?.moveState == "left" -> "Accepted · Existing tasks left in place"
            proposal?.inGoal == false -> "Added without a goal"
            proposal?.plan == false -> "Goal added without a plan"
            source.kind == OfferKind.CHECK_IN && count == 0 -> "Check-in reviewed"
            count > 0 -> "Accepted · Added " + countItems(count, "task")
            else -> "Accepted"
        }
    }
    OfferStatus.DECLINED -> "Declined"
    OfferStatus.UNDONE -> if (item?.proposal?.kept.isNullOrEmpty()) "Acceptance undone" else "Undone · Kept items you changed"
    OfferStatus.DONE -> "Marked done"
    OfferStatus.KEPT_OPEN -> "Kept open"
    OfferStatus.REOPENED -> "Back on the list"
    else -> null
}

internal fun OfferCardState.primaryLabel(action: OfferAction, confirmation: Boolean = false): String {
    if (action != OfferAction.ACCEPT) return action.label
    val details = item?.proposal?.details
    return when (source.kind) {
        OfferKind.LIST -> if (confirmation) {
            if (details?.newList == true) "Create list" else "Accept proposal"
        } else "Review list"
        OfferKind.GOAL -> if (confirmation) "Create goal" else "Review goal"
        OfferKind.PLAN -> if (confirmation) "Use this plan" else "Review plan"
        OfferKind.CHECK_IN -> if (!confirmation) "Review check-in" else if (details?.tasks.isNullOrEmpty()) "Got it" else "Add tasks"
        OfferKind.GOAL_TASKS -> if (confirmation) "Add to goal" else "Review tasks"
        OfferKind.CLOSE -> action.label
    }
}

internal fun OfferReview.effect(botName: (String) -> String): String {
    val details = card.item?.proposal?.details
    val bot = botName(card.source.scope.profile)
    return when (action) {
        OfferAction.ACCEPT -> when (card.source.kind) {
            OfferKind.LIST -> when {
                details?.newList == true && details.tasks.isEmpty() -> "Create a shared list kept by $bot."
                details?.newList == true -> "Create a shared list kept by $bot and add the proposed tasks."
                details?.tasks.isNullOrEmpty() -> "Accept the list proposal. Review moving existing tasks separately."
                else -> "Add the proposed tasks to this shared list."
            }
            OfferKind.GOAL -> {
                val plan = if (details?.tasks.isNullOrEmpty() && details?.milestones.isNullOrEmpty()) ""
                    else " Include the proposed plan."
                "Create a shared goal with $bot as lead and a weekly check-in on Monday at 08:00.$plan"
            }
            OfferKind.PLAN -> "Apply these changes to the existing goal. Check the milestones and assignments."
            OfferKind.CHECK_IN -> if (details?.tasks.isNullOrEmpty()) "Acknowledge this check-in."
                else "Accept this check-in and add the proposed tasks to the goal."
            OfferKind.GOAL_TASKS -> "Add these tasks to the existing goal."
            OfferKind.CLOSE -> ""
        }
        OfferAction.WITHOUT_LIST -> "Add the proposed tasks without making a list or moving existing tasks."
        OfferAction.GOAL_ONLY -> "Create the goal with $bot as lead and a weekly check-in on Monday at 08:00. Skip the milestones and tasks."
        OfferAction.JUST_TASKS -> "Add these tasks without linking them to the goal or its milestones."
        OfferAction.DECLINE -> when (card.source.kind) {
            OfferKind.PLAN -> "Keep the goal without this plan. Ask $bot if you want a new one later."
            OfferKind.CHECK_IN -> "Decline this week’s check-in without adding any tasks."
            else -> "Dismiss this proposal across Bots. Nothing will be added."
        }
        OfferAction.MOVE -> "Move the existing tasks shown below into this shared list."
        OfferAction.LEAVE -> "Keep the existing tasks in their current lists."
        OfferAction.UNDO_ACCEPTANCE -> when {
            card.item?.proposal?.moveState == "moved" ->
                "Remove the tasks this proposal added. Move the existing tasks back to their previous lists where possible."
            card.source.kind == OfferKind.CHECK_IN && details?.tasks.isNullOrEmpty() ->
                "Undo the acknowledgement of this check-in."
            else -> "Take back what this proposal added to shared Tasks. HQ may keep items edited since acceptance."
        }
        OfferAction.MARK_DONE -> "Mark this task done in shared Tasks. You can undo this completion until the task changes."
        OfferAction.KEEP_OPEN -> "Leave the task open and dismiss this request on every device."
        OfferAction.UNDO_COMPLETION -> "Reopen this task in shared Tasks."
    }
}
