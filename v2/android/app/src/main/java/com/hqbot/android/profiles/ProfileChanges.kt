package com.hqbot.android.profiles

import java.util.concurrent.atomic.AtomicBoolean

/** Only local, fixed copy. No existing Bot's instructions are read to produce a template. */
internal enum class ProfileTemplate(val title: String, val about: String, val instructions: String) {
    Planner(
        "Planner", "Breaks projects into manageable steps.",
        "Turn a goal into a short plan. Ask about missing constraints, list dependencies and suggest a first step. Wait for approval before acting.",
    ),
    Editor(
        "Editor", "Helps draft and revise text.",
        "Ask who the reader is and what they need. Preserve the writer’s meaning, identify unclear wording and explain significant revisions.",
    ),
    Reviewer(
        "Reviewer", "Checks a proposal for gaps and trade-offs.",
        "Separate facts from assumptions. Identify the most consequential risks first and suggest a way to check each one.",
    ),
    Blank("No starter instructions", "", ""),
}

internal sealed interface ProfileChange {
    val source: ManagedBot? get() = null
    val target: ManagedBot? get() = null

    data class Create(
        val handle: String,
        val template: ProfileTemplate,
        override val source: ManagedBot? = null,
        val description: String? = null,
        val duplicate: Boolean = false,
    ) : ProfileChange {
        val about get() = (description ?: template.about).trim()
    }

    data class Edit(
        override val target: ManagedBot,
        val title: String = target.title,
        val description: String = target.description,
    ) : ProfileChange {
        val titleChanged get() = title.trim() != target.title
        val descriptionChanged get() = description.trim() != target.description
    }

    data class Transfer(override val source: ManagedBot, override val target: ManagedBot? = null) : ProfileChange
    data class Rename(override val target: ManagedBot, val next: String = "") : ProfileChange
    data class Delete(override val target: ManagedBot) : ProfileChange
}

internal val ProfileChange.resultId: String?
    get() = when (this) {
        is ProfileChange.Create -> handle
        is ProfileChange.Rename -> next
        is ProfileChange.Delete -> null
        else -> target?.id
    }

internal val ProfileChange.confirmation: String?
    get() {
        val bot = if (this is ProfileChange.Create && duplicate) source ?: return null
            else target ?: return null
        if (this is ProfileChange.Edit && (!descriptionChanged || description.isNotBlank())) return null
        return bot.title + " @" + bot.id
    }

internal const val STALE_BOT = "This Bot changed since you opened it. Refresh the directory and review the latest details."

// Invoked only by the editor's explicit refresh action. Carry forward typed fields,
// keep other clients' changes to untouched fields, and require a new review and CAS.
internal fun ProfileChange.Edit.refreshFrom(
    opened: ProfileDirectory,
    latest: ProfileDirectory,
    policy: ProfilePolicy,
): ProfileChange.Edit {
    val now = latest.find(target.id) ?: throw ProfileIssue(STALE_BOT)
    val originalVersion = target.revision
    val latestVersion = now.revision
    if (opened.installation != latest.installation || now.path != target.path || now.chatId != target.chatId ||
        (now.chatId == null && now.title != target.title) || now.editableMeta == null ||
        originalVersion == null || latestVersion == null || latestVersion < originalVersion) {
        throw ProfileIssue("The gateway couldn’t verify the same Bot. Your draft is still here. Check the directory before editing again.")
    }
    latest.lock(now, policy)?.let { throw ProfileIssue(it) }
    return ProfileChange.Edit(
        now,
        title = if (titleChanged) title else now.title,
        description = if (descriptionChanged) description else now.description,
    )
}

internal fun ProfileChange.problem(directory: ProfileDirectory, policy: ProfilePolicy): String? {
    directory.readOnlyReason?.let { return it }
    source?.let { bot ->
        if (directory.find(bot.id) != bot || bot.identityIssue != null ||
            directory.unfinished.any { it.equals(bot.id, true) }) return STALE_BOT
        if (this is ProfileChange.Create && duplicate) {
            if (bot.path.isNullOrBlank() || bot.working || template != ProfileTemplate.Blank)
                return "Check the source Bot and finish its work before duplicating."
        } else if (bot.choice == null) return "This Bot doesn’t have a model and provider that can be copied."
    }
    target?.let { bot ->
        if (directory.find(bot.id) != bot) return STALE_BOT
        directory.lock(bot, policy)?.let { return it }
    }
    return when (this) {
        is ProfileChange.Create -> if (duplicate && source == null) STALE_BOT
            else handleProblem(handle, directory.taken(policy))
            ?: descriptionProblem(about)
        is ProfileChange.Rename -> handleProblem(next, directory.taken(policy))
        is ProfileChange.Edit -> when {
            target.revision == null || target.editableMeta == null ->
                "This Bot’s display settings can’t be safely edited here."
            !titleChanged && !descriptionChanged -> "Change the display name or description to continue."
            title.trim().length !in 1..80 || title.hasUnsafeText() || '\n' in title || '\t' in title ->
                "Enter a display name between 1 and 80 characters on one line."
            else -> descriptionProblem(description.trim())
        }
        is ProfileChange.Transfer -> {
            val receiver = target ?: return "Choose a Bot to receive these settings."
            when {
                source.id.equals(receiver.id, true) -> "Choose a different Bot."
                receiver.choice == source.choice -> "This Bot already uses that model and provider."
                else -> null
            }
        }
        is ProfileChange.Delete -> null
    }
}

private fun descriptionProblem(text: String) = when {
    text.length > 1000 -> "Keep the description within 1,000 characters."
    text.hasUnsafeText() -> "Remove control characters from the description."
    else -> null
}

internal class ProfileIssue(val explanation: String) : Exception(explanation)

/** A local, one-use review. A second tap, stale callback or lost response cannot reuse it. */
internal class ProfileReview(
    val change: ProfileChange,
    val installation: String?,
    private val owner: Any,
    val approveModelCost: Boolean = false,
) {
    private val spent = AtomicBoolean(false)

    fun consume(typed: String, session: Any) {
        if (owner !== session) throw ProfileIssue("Open this change in the original account.")
        if (change.confirmation != null && typed != change.confirmation) {
            throw ProfileIssue("Enter the Bot’s exact name and handle.")
        }
        if (!spent.compareAndSet(false, true)) throw ProfileIssue("Review this change again before continuing.")
    }
}

/** The parent can mirror these events in a fictional roster. A null handle means deletion.
 * A new Bot has no previousHandle. No event is emitted for a cancelled or failed review. */
data class DemoProfileChange(
    val previousHandle: String?,
    val handle: String?,
    val displayName: String,
    val description: String,
    val model: String?,
    val provider: String?,
    val starterInstructions: String? = null,
    val duplicateOf: String? = null,
)

/** Optional state for a parent that reopens this detail during the same demo session.
 * Keep one instance per demo account in memory. Never hydrate it from a real gateway. */
class ProfileDemoState {
    private fun sample(id: String, name: String, about: String, model: String, provider: String, skills: Int) =
        ManagedBot(
            id, name, about, model, provider, skills, primary = id == "default",
            path = "demo/$id", revision = 1, editableMeta = mapOf("title" to name),
        )

    internal var directory = ProfileDirectory(
        listOf(
            sample("default", "Otto", "Helps organize the day.", "hermes-4", "nous", 12),
            sample("ivy", "Ivy", "Edits field notes.", "gpt-5", "openai", 7),
            sample("wren", "Wren", "Plans garden projects.", "claude-sonnet-4-5", "anthropic", 4),
            sample("herald", "Herald", "Prepares the weekly digest.", "hermes-4-mini", "nous", 3),
            sample("juno", "Juno", "Reviews project proposals.", "gpt-5-mini", "openai", 0),
        ),
        installation = "demo",
    )
        private set

    internal fun bind(bots: List<com.hqbot.android.Bot>) {
        directory = directory.copy(rows = bots.map { bot ->
            val previous = directory.find(bot.key)
            ManagedBot(bot.key, bot.name, bot.description, bot.model.ifBlank { null }, bot.provider.ifBlank { null },
                primary = bot.key == "default", path = "demo/" + bot.key, hidden = bot.hidden, pinned = bot.pinned,
                previousNames = previous?.previousNames.orEmpty(), revision = previous?.revision ?: 0L,
                editableMeta = previous?.editableMeta ?: mapOf("title" to bot.name))
        })
    }

    internal fun apply(change: ProfileChange): DemoProfileChange {
        val old = change.target
        val model = change.source?.choice
        val updated = when (change) {
            is ProfileChange.Create -> ManagedBot(
                id = change.handle, title = if (change.duplicate) requireNotNull(change.source).copyTitle() else displayTitle(change.handle),
                description = change.about, model = model?.model, provider = model?.provider,
                skills = if (change.duplicate) change.source?.skills else 0,
                path = "demo/${change.handle}", revision = 0, editableMeta = emptyMap(),
            )
            is ProfileChange.Edit -> change.target.copy(
                title = change.title.trim(), description = change.description.trim(),
                revision = (change.target.revision ?: 0L) + 1L,
                editableMeta = change.target.editableMeta.orEmpty().toMutableMap().apply {
                    if (change.titleChanged) put("title", change.title.trim())
                    if (change.descriptionChanged) put("description", change.description.trim())
                },
            )
            is ProfileChange.Transfer -> requireNotNull(change.target).copy(model = model?.model, provider = model?.provider)
            is ProfileChange.Rename -> change.target.copy(
                id = change.next, path = "demo/${change.next}",
                title = if (change.target.editableMeta?.containsKey("title") == true) change.target.title else displayTitle(change.next),
                previousNames = change.target.previousNames + change.target.id,
            )
            is ProfileChange.Delete -> null
        }
        val rows = if (old == null) directory.rows + requireNotNull(updated)
        else directory.rows.mapNotNull { if (it.id == old.id) updated else it }
        directory = directory.copy(rows = rows)
        val bot = updated ?: requireNotNull(old)
        return DemoProfileChange(
            old?.id, updated?.id, bot.title, bot.description, bot.model, bot.provider,
            (change as? ProfileChange.Create)?.template?.instructions?.takeIf(String::isNotEmpty),
            (change as? ProfileChange.Create)?.takeIf { it.duplicate }?.source?.id,
        )
    }
}
