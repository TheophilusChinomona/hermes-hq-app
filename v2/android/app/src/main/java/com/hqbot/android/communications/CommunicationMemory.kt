package com.hqbot.android.communications

internal fun communicationAddress(scope: CommunicationScope, key: String) = sha256(
    listOf(scope.accountId, scope.profile, scope.sessionId, scope.demo.toString(), key).joinToString("\n"),
)

/**
 * Share across the account's chat owners. Drop it at sign-out. Pending and uncertain
 * submissions outlive a screen, subscription or runtime. Only the words of an
 * amended draft may be restored. Every selection and confirmation starts fresh.
 */
class CommunicationMemory internal constructor(private val onEdit: (CommunicationCard, String?) -> Unit) {
    constructor() : this({ _, _ -> })
    private class Attempt(val revision: String?, val receipt: CommunicationReceipt)
    private val attempts = mutableMapOf<String, Attempt>()
    private val drafts = linkedMapOf<String, Edit>()
    private val dismissed = mutableSetOf<String>()
    private val refusals = mutableSetOf<String>()
    private var epoch = 0L

    internal data class Edit(
        val selected: String? = null,
        val entries: Map<String, String> = emptyMap(),
        val invalid: Boolean = false,
    ) {
        fun matches(choice: CommunicationChoice, words: String) =
            selected == choice.verb && !invalid && (entries[choice.verb] ?: choice.initial).trim() == words

        override fun toString() = "Edit"
    }

    @Synchronized
    internal fun generation() = epoch

    @Synchronized
    fun clear() {
        epoch++
        drafts.clear()
        attempts.clear()
        dismissed.clear()
        refusals.clear()
    }

    /** Restore a parent recovery marker before enabling the chat, without restoring any private text. */
    @Synchronized
    fun markUnconfirmed(scope: CommunicationScope, key: String) {
        if (scope.valid() && key.matches(Regex("[0-9a-f]{64}"))) {
            attempts.putIfAbsent(communicationAddress(scope, key), Attempt(null, unknown()))
        }
    }

    @Synchronized
    internal fun update(card: CommunicationCard, ownerEpoch: Long, change: (Edit) -> Edit): Boolean {
        if (epoch != ownerEpoch || card.dismissalKey in dismissed || card.address in attempts) return false
        if (card.editKey !in drafts && drafts.size >= 100) drafts.remove(drafts.keys.first())
        val previous = drafts[card.editKey] ?: Edit()
        val next = change(previous)
        drafts[card.editKey] = next
        if (card.kind == CommunicationKind.DRAFT && previous.entries["send"] != next.entries["send"]) {
            onEdit(card, next.entries["send"]?.takeUnless { it.isBlank() || it == card.content.body })
        }
        return true
    }

    @Synchronized
    internal fun restoreEdit(card: CommunicationCard, text: String) {
        if (card.kind != CommunicationKind.DRAFT || card.scope.demo || card.editKey in drafts ||
            card.dismissalKey in dismissed || card.address in attempts || card.restriction != null ||
            !text.validEntry() || text == card.content.body) return
        if (drafts.size >= 100) drafts.remove(drafts.keys.first())
        drafts[card.editKey] = Edit(entries = mapOf("send" to text))
    }

    private fun forget(card: CommunicationCard) {
        val prior = drafts.remove(card.editKey)
        if (card.kind == CommunicationKind.DRAFT && prior?.entries?.get("send") != null) onEdit(card, null)
    }

    @Synchronized
    internal fun saved(card: CommunicationCard): Edit? = drafts[card.editKey]

    @Synchronized
    internal fun dismiss(card: CommunicationCard, ownerEpoch: Long) {
        if (epoch != ownerEpoch || card.address in attempts) return
        dismissed.add(card.dismissalKey)
        refusals.remove(card.editKey)
        forget(card)
    }

    @Synchronized
    internal fun dismissed(card: CommunicationCard) = card.dismissalKey in dismissed

    @Synchronized
    internal fun refused(card: CommunicationCard) = card.editKey in refusals

    @Synchronized
    internal fun receipt(card: CommunicationCard): CommunicationReceipt? {
        val prior = attempts[card.address] ?: return null
        return if (prior.revision == card.revision) prior.receipt else unknown()
    }

    @Synchronized
    internal fun observe(card: CommunicationCard, receipt: CommunicationReceipt, ownerEpoch: Long) {
        if (epoch != ownerEpoch) return
        val existing = attempts[card.address]
        if (existing != null && existing.revision != null && existing.revision != card.revision) return
        if (existing?.receipt?.status in settled) return
        refusals.remove(card.editKey)
        if (receipt.status in settled) forget(card)
        if (receipt.status != CommunicationStatus.REFUSED) attempts[card.address] = Attempt(card.revision, receipt)
    }

    /** This gate also protects against two simultaneously mounted copies of the same chat. */
    @Synchronized
    internal fun reserve(ticket: CommunicationReview, receipt: CommunicationReceipt, ownerEpoch: Long): Boolean {
        val card = ticket.card
        if (saved(card)?.matches(ticket.choice, ticket.words) != true) return false
        if (epoch != ownerEpoch || card.dismissalKey in dismissed || attempts.containsKey(card.address)) return false
        refusals.remove(card.editKey)
        attempts[card.address] = Attempt(card.revision, receipt)
        return true
    }

    @Synchronized
    internal fun complete(card: CommunicationCard, started: CommunicationReceipt, outcome: CommunicationReceipt, ownerEpoch: Long) {
        if (epoch != ownerEpoch) return
        val current = attempts[card.address] ?: return
        if (current.receipt.status in settled || current.revision != card.revision) return
        if (outcome.status == CommunicationStatus.REFUSED) {
            if (current.receipt === started) {
                attempts.remove(card.address)
                refusals.add(card.editKey)
            }
        } else if (current.receipt === started || outcome.status in settled) {
            attempts[card.address] = Attempt(card.revision, outcome)
            if (outcome.status in settled) forget(card)
        }
    }

    private fun unknown() = CommunicationReceipt("", "", CommunicationStatus.UNCONFIRMED, "Delivery unconfirmed")
    private val settled = setOf(CommunicationStatus.ACCEPTED, CommunicationStatus.DECLINED)
}
