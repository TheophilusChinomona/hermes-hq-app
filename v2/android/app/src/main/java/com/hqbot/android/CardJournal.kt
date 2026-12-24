package com.hqbot.android

import com.hqbot.android.communications.*
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * A single encrypted, atomic record for each submitted card. No response body, recipient,
 * prompt, title or address is stored. A missing receipt blocks replay until the transcript
 * confirms it. A definite refusal releases exactly that attempt.
 */
internal class CardJournal(private val store: LocalStore, private val io: CoroutineDispatcher) {
    private fun path(scope: CommunicationScope, key: String): String =
        scope.accountId + "/decisions/" + communicationAddress(scope, key)

    fun memory(writes: CoroutineScope, onFailure: (String) -> Unit): CommunicationMemory {
        // Coalesce rapid changes to the same field while the ordered vault is busy.
        val pending = mutableMapOf<String, Pair<CommunicationCard, String?>>()
        return CommunicationMemory { card, text ->
            if (card.scope.demo || !card.scope.valid()) return@CommunicationMemory
            val first = synchronized(pending) { pending.put(card.address, card to text) == null }
            if (first) writes.launch(io) {
                val (current, words) = synchronized(pending) { pending.remove(card.address) } ?: return@launch
                val owner = current.scope.accountId
                try { store.updateCardEdits(owner) { it.change(current, words) } }
                catch (_: Exception) { onFailure(owner) }
            }
        }
    }

    suspend fun restore(cards: List<CommunicationCard>, memory: CommunicationMemory) {
        val (recorded, edits) = withContext(io) {
            val drafts = cards.filter { it.kind == CommunicationKind.DRAFT && !it.scope.demo }
                .groupBy { it.scope.accountId }.flatMap { (owner, group) ->
                    val changes = CardEdits.decode(store.read("$owner/card-edits"))
                    group.mapNotNull { card -> changes.read(card)?.let { card to it } }
                }
            cards.filter { store.read(path(it.scope, it.key)) != null } to drafts
        }
        for ((card, words) in edits) memory.restoreEdit(card, words)
        for (card in recorded) memory.markUnconfirmed(card.scope, card.key)
    }

    suspend fun reserve(card: CommunicationCard, input: String, valid: () -> Boolean): Boolean = withContext(io) {
        val key = path(card.scope, card.key)
        if (!valid() || store.read(key) != null) return@withContext false
        store.write(key, obj("attempt" to digest(input)))
        true
    }

    suspend fun outcome(receipt: CommunicationOutcome) {
        if (receipt.status != CommunicationStatus.REFUSED) return
        withContext(io) {
            val key = path(receipt.scope, receipt.key)
            if (store.read(key)?.text("attempt") == digest(receipt.inputId)) store.remove(key)
        }
    }
}
