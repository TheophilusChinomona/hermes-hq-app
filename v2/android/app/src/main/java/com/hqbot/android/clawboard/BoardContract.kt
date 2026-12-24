package com.hqbot.android.clawboard

import org.json.JSONObject

internal const val CARD_LIST = "workboard.cards.list"
internal const val CHAT_LIST = "sessions.list"

internal enum class BoardOperation(val method: String, val label: String) {
    Create("workboard.cards.create", "New card"),
    Edit("workboard.cards.update", "Edit card"),
    Move("workboard.cards.move", "Move card"),
    Archive("workboard.cards.archive", "Archive or restore"),
}

internal val boardReadScopes: Map<String, String> = buildMap {
    put(CARD_LIST, "operator.read")
    put(CHAT_LIST, "operator.sessions.read")
}
internal val boardWriteScopes: Map<String, String> = buildMap {
    BoardOperation.entries.forEach { put(it.method, "operator.write") }
}

internal data class BoardOwner(
    val account: String,
    val profile: String,
    val profiles: Set<String>,
    val readOnly: Boolean,
    val grants: Set<String>,
    val demo: Boolean = false,
) {
    fun permits(operation: BoardOperation): Boolean = !readOnly && account.isNotBlank() &&
        profile in profiles && validAgent(profile) && CARD_LIST in grants && operation.method in grants

    override fun toString() = "BoardOwner"
}

internal class BoardLink(
    val owner: BoardOwner,
    val current: () -> Boolean,
    val read: suspend (String, JSONObject) -> JSONObject,
    val submit: suspend (ReviewedBoardAction) -> JSONObject,
    val onChanged: () -> Unit,
)

internal data class BoardTarget(val id: String, val name: String, val revision: String) {
    val label get() = if (name == id) name else "$name · $id"
}

internal data class BoardChat(val key: String, val title: String, val revision: String) {
    override fun toString() = "BoardChat"
}

internal data class BoardCard(
    val id: String,
    val boardId: String,
    val title: String,
    val notes: String,
    val labels: List<String>,
    val status: String,
    val priority: String,
    val agent: String,
    val updatedAt: Long?,
    val archived: Boolean,
    val revision: String,
    val linkedChat: String?,
    val template: String?,
) {
    override fun toString() = "BoardCard"
}

/** Keep only the selected card, counts for label suggestions and IDs for create reconciliation. */
internal data class BoardSnapshot(
    val boards: List<BoardTarget>,
    val statuses: List<String>,
    val card: BoardCard?,
    val ids: Set<String>,
    val suggestions: List<String>,
    val additions: List<BoardCard> = emptyList(),
    val chats: List<BoardChat> = emptyList(),
    val chatsUnavailable: Boolean = false,
) {
    fun board(id: String) = boards.singleOrNull { it.id == id }
    fun chat(key: String) = chats.singleOrNull { it.key == key }
    override fun toString() = "BoardSnapshot"
}

internal val boardPriorities = listOf("low", "normal", "high", "urgent")
internal val boardStatuses = listOf("triage", "backlog", "todo", "scheduled", "ready", "running", "review", "blocked", "done")

internal fun boardLabel(value: String): String = when (value) {
    "todo" -> "To do"
    else -> value.replace('_', ' ').replace('-', ' ').replaceFirstChar { it.uppercase() }
}

internal enum class BoardTemplate(val id: String, val nameLabel: String, val title: String, val notes: String) {
    Bug("bugfix", "Bugfix", "Fix: ", "Symptom:\nCause:\nAcceptance:\nProof:"),
    Docs("docs", "Docs", "Docs: ", "Page:\nChange:\nSource proof:"),
    Release("release", "Release", "Release: ", "Scope:\nVerification:\nCloseout:"),
    Review("pr_review", "PR review", "Review PR ", "Surface:\nRisks:\nProof:"),
    Plugin("plugin", "Plugin", "Plugin: ", "Boundary:\nConfig/docs:\nTests:"),
}

internal data class BoardDraft(
    val boardId: String,
    val status: String,
    val title: String = "",
    val notes: String = "",
    val priority: String = "normal",
    val agent: String = "",
    val labels: String = "",
    val template: BoardTemplate? = null,
    val chatKey: String = "",
) {
    val labelList get() = labels.split(',').map { it.trim() }.filter { it.isNotEmpty() }

    fun pick(next: BoardTemplate?): BoardDraft = copy(
        template = next,
        title = if (title.isEmpty() || title == template?.title) next?.title.orEmpty() else title,
        notes = if (notes.isEmpty() || notes == template?.notes) next?.notes.orEmpty() else notes,
    )

    fun normalized(create: Boolean) = copy(
        title = title.trim(),
        notes = if (create) notes.trim() else notes,
        labels = labelList.joinToString(", "),
    )

    override fun toString() = "BoardDraft"
}

internal fun BoardSnapshot.initial(operation: BoardOperation, boardId: String?): BoardDraft {
    val selected = boardId?.takeUnless { it == "__all__" }
    if (selected != null && board(selected) == null) throw BoardProblem.Target
    if (operation == BoardOperation.Create) {
        val target = selected ?: boards.firstOrNull()?.id ?: throw BoardProblem.Target
        return BoardDraft(target, "todo".takeIf { it in statuses }.orEmpty())
    }
    val existing = card ?: throw BoardProblem.Target
    if (board(existing.boardId) == null || selected != null && existing.boardId != selected) throw BoardProblem.Target
    if (operation == BoardOperation.Move && existing.archived) throw BoardProblem.Archived
    return BoardDraft(
        existing.boardId, existing.status, existing.title, existing.notes, existing.priority,
        existing.agent, existing.labels.joinToString(", "),
    )
}

/** Rebase only fields the person actually changed. The result always needs a new review. */
internal fun BoardDraft.rebase(original: BoardDraft, latest: BoardDraft) = latest.copy(
    title = if (title == original.title) latest.title else title,
    notes = if (notes == original.notes) latest.notes else notes,
    priority = if (priority == original.priority) latest.priority else priority,
    labels = if (labels == original.labels) latest.labels else labels,
    agent = if (agent == original.agent) latest.agent else agent,
    status = if (status == original.status) latest.status else status,
    boardId = boardId,
    chatKey = chatKey,
    template = template,
)

internal class BoardProblem private constructor(val explanation: String) : Exception(explanation) {
    companion object {
        val Target = BoardProblem("This card or board is unavailable. Check the selection in Workboard.")
        val Archived = BoardProblem("Restore this card before moving it.")
        val Incomplete = BoardProblem("OpenClaw returned incomplete Workboard data. Refresh to try again.")
        val Protected = BoardProblem("This card contains private or unsupported fields. It can’t be safely reviewed here.")
        val Changed = BoardProblem("Workboard changed. Load the latest version and review your draft again.")
        val Expired = BoardProblem("This review expired. Review your changes again.")
        val Access = BoardProblem("The gateway or your access changed. Reopen Workboard.")
    }
}
