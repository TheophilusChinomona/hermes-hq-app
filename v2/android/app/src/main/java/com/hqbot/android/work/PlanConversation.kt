package com.hqbot.android.work

import androidx.compose.runtime.staticCompositionLocalOf
import com.hqbot.android.GatewayError
import com.hqbot.android.ThreadRef
import java.text.BreakIterator
import java.util.Locale
import org.json.JSONObject

internal const val LOCAL_PLAN_CHATS = "planningChats"

internal class PlanChatHost(
    val profiles: List<String>, val local: JSONObject, val returning: PlanConversation?,
    val returned: () -> Unit, val open: (PlanConversation, String, WorkFile?) -> Boolean,
)
internal val LocalPlanChats = staticCompositionLocalOf<PlanChatHost?> { null }

private fun reviewAgain(): Nothing = throw GatewayError("The assignment or chat changed. Refresh the item and review it again.")
private fun eligibleSession(id: String) = id.isNotBlank() && id.length <= 512 && id == id.trim() &&
    id.none { it.isWhitespace() || it.isISOControl() || it in "/\\?#" } && id !in listOf(".", "..")

/** A link to a shared item has its own draft identity, even before Hermes assigns a stored chat.
 * Only a task or goal response may supply the binding. A source conversation isn't a task chat. */
internal data class PlanConversation(
    val account: String, val kind: PlanKind, val item: String, val rev: Long, val profile: String, val sid: String,
    val title: String, val localOnly: Boolean = false,
) {
    val key get() = kind.key + "." + item
    val display get() = kind.key.human()
    val sessionTitle get(): String {
        // The native clients use the same title to coalesce a concurrent first send.
        val iterator = BreakIterator.getCharacterInstance(Locale.ROOT)
        iterator.setText(title)
        val cut = iterator.next(69)
        val short = if (cut != BreakIterator.DONE && iterator.next() != BreakIterator.DONE &&
            iterator.next() != BreakIterator.DONE) title.substring(0, cut) + "…" else title
        return "$display: $short · " + item.take(6)
    }

    fun thread() = ThreadRef(profile, sid, title, hidden = true, planChat = this)
    fun link(stored: String) = obj("session_id" to stored, "profile" to profile)
    override fun toString() = "$display chat"

    companion object {
        fun read(account: String, kind: PlanKind, row: JSONObject, profiles: List<String>,
                 local: JSONObject = JSONObject()): PlanConversation {
            val id = row.id
            if (id.isBlank() || row.rev < 0 || row.title.isBlank() || row.title.any(Char::isISOControl) ||
                id.length > 180 || id.any { it.isWhitespace() || it.isISOControl() || it in "/\\?#" }) reviewAgain()
            // A newly created record can carry an explicit empty object. That is an
            // authoritative empty binding, unlike an omitted field on a legacy gateway.
            val remote = if (row.isNull("chat")) null else (row.optJSONObject("chat") ?: reviewAgain())
                .takeUnless { it.length() == 0 }
            val cached = local.optJSONObject(kind.key + "." + id)?.takeIf {
                !row.has("chat") && !row.optBoolean("chat_known")
            }
            if (kind == PlanKind.TASK && (!row.isNull("who") && row.opt("who") !is String ||
                !row.isNull("bot") && row.opt("bot") !is String)) reviewAgain()
            if (kind == PlanKind.GOAL && row.opt("lead") !is String) reviewAgain()
            val lead = when (kind) {
                PlanKind.GOAL -> row.str("lead").ifEmpty { throw GatewayError("Choose a lead before starting a goal chat.") }
                PlanKind.TASK -> when (row.str("who", "me")) {
                    "me" -> ""
                    "bot", "together" -> row.str("bot").ifEmpty { "default" }
                    else -> reviewAgain()
                }
            }
            val owner = if (lead.isNotBlank()) lead else remote?.str("profile") ?: listOfNotNull(
                row.optJSONObject("source")?.str("profile"), row.str("created_by"), "default"
            ).firstOrNull { it in profiles } ?: profiles.firstOrNull() ?: reviewAgain()
            if (!validOwner(owner) || owner !in profiles) reviewAgain()
            val binding = remote ?: cached?.takeIf { it.str("profile") == owner }
            val sid = if (binding == null) "" else {
                if (binding.opt("profile") != owner) reviewAgain()
                (binding.opt("session_id") as? String)?.takeIf(::eligibleSession) ?: reviewAgain()
            }
            return PlanConversation(account, kind, id, row.rev, owner, sid, row.title.trim(), remote == null && binding != null)
        }
    }
}

internal fun PlanSnapshot.item(chat: PlanConversation) =
    (if (chat.kind == PlanKind.TASK) task(chat.item) else goal(chat.item)) ?: reviewAgain()

/** Validate before opening a reviewed draft and again before a first session or a send. */
internal suspend fun PlanRepository.verifyChat(
    chat: PlanConversation, profiles: List<String>, local: JSONObject, exact: Boolean, write: Boolean
): JSONObject {
    val plan = fetch()
    if (!plan.enabled || write && !plan.canWrite) reviewAgain()
    val row = plan.item(chat)
    val latest = PlanConversation.read(chat.account, chat.kind, row, profiles, local)
    if (latest.profile != chat.profile || latest.sid != chat.sid || exact && latest != chat) reviewAgain()
    return row
}

/** Attach only a newly created session. A stale revision can never override another client's choice. */
internal suspend fun PlanRepository.attachChat(chat: PlanConversation, stored: String): Boolean {
    if (chat.sid.isNotEmpty() || !eligibleSession(stored)) reviewAgain()
    val plan = fetch()
    if (!plan.canWrite) reviewAgain()
    val base = plan.item(chat)
    val latest = PlanConversation.read(chat.account, chat.kind, base, listOf(chat.profile))
    if (latest.profile != chat.profile) reviewAgain()
    if (latest.sid == stored) return true
    if (latest != chat) reviewAgain()
    if (chat.kind == PlanKind.TASK && !base.has("chat") && !base.optBoolean("chat_known")) return false
    val result = save(chat.kind, base, obj("chat" to chat.link(stored))).item
    val confirmed = PlanConversation.read(chat.account, chat.kind, result, listOf(chat.profile))
    if (confirmed.profile != chat.profile || confirmed.sid != stored) reviewAgain()
    return true
}

/** Include the native first-turn context in the editable review. Never hide extra text in the payload. */
internal fun PlanConversation.draft(row: JSONObject, text: String, planRequest: Boolean = false): String {
    if (sid.isNotEmpty() && !planRequest) return text
    val facts = buildList {
        add(if (kind == PlanKind.TASK) "About my task “$title”" else "Goal: “$title”")
        if (kind == PlanKind.TASK) {
            if (row.str("notes").isNotEmpty()) add("Notes: " + row.str("notes"))
            val steps = row.rows("steps")
            if (steps.isNotEmpty()) add("Steps:")
            for (step in steps) {
                val mark = if (step.optBoolean("done")) "x" else " "
                val assigned = if (step.str("who") == "bot") "you" else "me"
                add("- [$mark] ${step.title} ($assigned)")
            }
            if (row.str("status_note").isNotEmpty()) add("Status: " + row.str("status_note"))
        } else {
            if (row.str("why").isNotEmpty()) add("Why: " + row.str("why"))
            if (row.str("due").isNotEmpty()) add("Due: " + row.str("due"))
            row.optJSONObject("measure")?.let { measure ->
                add("Number: " + measure.str("now") + " of " + measure.str("target") + " " + measure.str("unit"))
            }
            val milestones = row.rows("milestones")
            if (milestones.isNotEmpty()) add("Milestones: " + milestones.joinToString("; ") { it.title })
        }
        add("($display id $item)")
        if (planRequest) add("Ask me about any missing context. Propose a plan for review before adding tasks.")
    }
    return text.trimEnd() + "\n\n" + facts.joinToString("\n")
}
