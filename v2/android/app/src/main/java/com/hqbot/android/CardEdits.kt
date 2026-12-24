package com.hqbot.android

import com.hqbot.android.communications.*
import org.json.JSONArray
import org.json.JSONObject

/**
 * Private, encrypted amendments to outbound drafts. Bind the saved words to the
 * stored conversation, assistant call and complete reviewed revision, including
 * the destination. Never save an active selection, approval or a gateway target.
 */
internal class CardEdits private constructor(private val entries: LinkedHashMap<String, Change>) {
    private class Change(val profile: String, val chat: String, val revision: String, val text: String)
    private fun eligible(card: CommunicationCard) = card.kind == CommunicationKind.DRAFT &&
        !card.scope.demo && card.scope.valid() && card.restriction == null &&
        card.options.singleOrNull { it.action == CommunicationAction.SEND } != null

    fun read(card: CommunicationCard): String? {
        if (!eligible(card)) return null
        val change = entries[card.address] ?: return null
        return change.text.takeIf {
            change.profile == digest(card.scope.profile) && change.revision == card.revision &&
                change.chat == digest(threadKey(card.scope.profile, card.scope.sessionId)) && it != card.content.body
        }
    }

    fun change(card: CommunicationCard, words: String?): Boolean {
        if (card.scope.demo || card.kind != CommunicationKind.DRAFT) return false
        val address = card.address
        val prior = entries[address]
        if (words == null || words.isBlank() || words == card.content.body) {
            if (prior?.revision != card.revision) return false
            entries.remove(address)
            return true
        }
        if (!eligible(card) || !words.validEntry()) return false
        if (prior?.revision == card.revision && prior.text == words) return false
        entries.remove(address)
        entries[address] = Change(digest(card.scope.profile), digest(threadKey(card.scope.profile, card.scope.sessionId)),
            card.revision, words)
        while (entries.size > LIMIT) entries.remove(entries.keys.first())
        return true
    }

    fun removeProfile(profile: String): Boolean {
        val fingerprint = digest(profile)
        return entries.values.removeAll { it.profile == fingerprint }
    }

    fun removeChat(key: String): Boolean {
        val fingerprint = digest(key)
        return entries.values.removeAll { it.chat == fingerprint }
    }

    fun json(): JSONObject? {
        if (entries.isEmpty()) return null
        return obj("edits" to JSONArray(entries.map { (address, value) ->
            obj("id" to address, "bot" to value.profile, "chat" to value.chat, "revision" to value.revision, "words" to value.text)
        }))
    }

    companion object {
        private const val LIMIT = 100
        private val hash = Regex("[0-9a-f]{64}")
        fun decode(data: JSONObject?): CardEdits {
            val entries = linkedMapOf<String, Change>()
            for (row in data?.rows("edits").orEmpty().takeLast(LIMIT)) {
                val identity = listOf("id", "bot", "chat", "revision").map { row.opt(it) as? String ?: "" }
                if (!identity.all { it.matches(hash) }) continue
                val words = row.opt("words") as? String ?: continue
                if (words.validEntry()) entries[identity.first()] = Change(identity[1], identity[2], identity[3], words)
            }
            return CardEdits(entries)
        }
    }
}

/** Run all read-modify-write operations on storeDispatcher, including linked chat owners. */
internal fun LocalStore.updateCardEdits(owner: String, edit: (CardEdits) -> Boolean) {
    val path = "$owner/card-edits"
    val book = CardEdits.decode(read(path))
    if (edit(book)) saveChatRecord(path, book.json())
}
