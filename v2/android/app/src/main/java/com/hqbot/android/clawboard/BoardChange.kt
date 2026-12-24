package com.hqbot.android.clawboard

import org.json.JSONObject

internal data class BoardForm(
    val operation: BoardOperation,
    val snapshot: BoardSnapshot,
    val initial: BoardDraft,
    val draft: BoardDraft = initial,
) {
    val dirty get() = draft != initial
    val destinations get() = snapshot.statuses.filterNot { operation == BoardOperation.Move && it == initial.status }
    val canReview get() = when (operation) {
        BoardOperation.Create -> draft.title.isNotBlank() && draft.status in destinations
        BoardOperation.Edit -> dirty && draft.title.isNotBlank()
        BoardOperation.Move -> draft.status in destinations
        BoardOperation.Archive -> true
    }

    fun validationError(owner: BoardOwner): String? {
        if (!owner.permits(operation)) return BoardProblem.Access.explanation
        val card = snapshot.card
        if (snapshot.board(draft.boardId) == null) return "Choose an active card board."
        if (operation == BoardOperation.Create) {
            if (card != null) return BoardProblem.Changed.explanation
        } else {
            if (card == null || card.boardId != draft.boardId) return BoardProblem.Changed.explanation
            if (operation == BoardOperation.Archive) return if (dirty) BoardProblem.Changed.explanation else null
            if (operation == BoardOperation.Move) {
                if (card.archived) return BoardProblem.Archived.explanation
                if (draft.copy(status = initial.status) != initial || draft.status !in destinations)
                    return "Choose a different status."
                return null
            }
            if (draft.status != initial.status || draft.template != null || draft.chatKey.isNotEmpty())
                return BoardProblem.Changed.explanation
        }
        if (operation == BoardOperation.Create && draft.status !in destinations) return "Choose a status."
        if (draft.title.isBlank()) return "Enter a title."
        if (draft.title.length > 2048 || draft.labels.length > 2048) return "Use at most 2,048 characters each for the title and labels."
        val notesLimit = if (operation == BoardOperation.Create) 20_000 else 128_000
        if (draft.notes.length > notesLimit) return "Shorten the notes to $notesLimit characters."
        if (!boardText(draft.title, 2048) || !boardText(draft.notes, notesLimit, multiline = true) ||
            !boardText(draft.labels, 2048)) return "Remove credentials or hidden characters before sharing this card."
        if (draft.labelList.size > 512 || draft.normalized(false).labels.length > 2048) return "Use fewer or shorter labels."
        if (draft.priority !in boardPriorities) return "Choose a priority."
        if (draft.agent.isNotEmpty() && (!validAgent(draft.agent) ||
                draft.agent !in owner.profiles && draft.agent != card?.agent)) return "Choose a Bot from this gateway."
        if (draft.chatKey.isNotEmpty()) {
            if (CHAT_LIST !in owner.grants || snapshot.chat(draft.chatKey) == null)
                return "Choose an available chat or remove the link."
            if (draft.agent.isNotEmpty() && draft.agent != owner.profile)
                return "Link a chat with your current Bot or remove the chat link before assigning another Bot."
        }
        if (operation == BoardOperation.Edit && draft.normalized(false) == initial)
            return "Make a change before reviewing."
        return null
    }

    fun proposal() = BoardChange(
        operation, checkNotNull(snapshot.board(draft.boardId)), snapshot.card,
        draft.normalized(operation == BoardOperation.Create), snapshot.chat(draft.chatKey),
    )
}

/** Both the review and the closed wire builder consume this same immutable selection. */
internal class BoardChange(
    val operation: BoardOperation,
    val board: BoardTarget,
    val before: BoardCard?,
    val draft: BoardDraft,
    val chat: BoardChat?,
) {
    val restore get() = operation == BoardOperation.Archive && before?.archived == true
    val verb get() = when (operation) {
        BoardOperation.Create -> "Create card"
        BoardOperation.Edit -> "Save changes"
        BoardOperation.Move -> "Move card"
        BoardOperation.Archive -> if (restore) "Restore card" else "Archive card"
    }

    val effect get() = when {
        operation == BoardOperation.Archive && !restore ->
            "This hides the card from active lists. Its history stays on the board. Work already in progress may continue."
        before?.agent?.isNotEmpty() == true && draft.agent.isEmpty() ->
            "This removes the assignment. Any work already in progress may continue."
        draft.agent.isNotEmpty() ->
            "The assigned Bot may receive the card and start work automatically under this board’s rules. That can use paid resources."
        chat != null ->
            "This links the card to the selected chat. The gateway may route work to that Bot automatically and use paid resources."
        else -> "This changes a shared board. Gateway automation may pick up eligible cards and use paid resources."
    }

    fun stillMatches(fresh: BoardSnapshot): Boolean {
        if (fresh.board(board.id) != board || fresh.card != before) return false
        if (operation == BoardOperation.Move || operation == BoardOperation.Create) {
            if (draft.status !in fresh.statuses) return false
        }
        if (chat != null && fresh.chat(chat.key) != chat) return false
        return operation != BoardOperation.Create || fresh.additions.none { it.matchesFields() }
    }

    private fun BoardCard.matchesFields() = boardId == board.id && title == draft.title &&
        notes == draft.notes && labels == draft.labelList && agent == draft.agent &&
        priority == draft.priority && status == draft.status

    /** An acknowledgement and an independent read must agree. An ambiguous create is never retried. */
    fun confirmed(reply: JSONObject?, fresh: BoardSnapshot): Boolean {
        if (reply == null || !reply.cleanReply() || fresh.board(board.id) == null) return false
        val card = when (operation) {
            BoardOperation.Create -> {
                val candidates = fresh.additions.filter { next ->
                    next.matchesFields() && !next.archived &&
                        (chat == null || next.linkedChat == chat.key) &&
                        (draft.template == null || next.template == draft.template.id)
                }
                candidates.singleOrNull { reply.agreesWith(it.id) } ?: return false
            }
            else -> fresh.card ?: return false
        }
        if (!reply.agreesWith(card.id) || card.boardId != board.id) return false
        if (before != null && (card.id != before.id ||
                before.updatedAt != null && (card.updatedAt ?: -1L) < before.updatedAt)) return false
        return when (operation) {
            BoardOperation.Create -> true
            BoardOperation.Edit -> card.matchesFields() && card.archived == before?.archived
            BoardOperation.Move -> card.status == draft.status && !card.archived
            BoardOperation.Archive -> card.archived == !restore
        }
    }

    private fun JSONObject.agreesWith(id: String): Boolean {
        val embedded = optJSONObject("card")
        if (!isNull("card") && (embedded == null || !embedded.cleanReply() || embedded.opt("id") != id)) return false
        if (listOf("id", "cardId").any { !isNull(it) && opt(it) != id }) return false
        if (!isNull("boardId") && opt("boardId") != board.id) return false
        if ((opt("status") as? String)?.lowercase() in setOf("failed", "rejected", "pending", "denied", "error", "conflict")) return false
        return opt("ok") == true || opt("applied") == true || opt("success") == true ||
            embedded != null || opt("id") == id || opt("cardId") == id
    }
}
