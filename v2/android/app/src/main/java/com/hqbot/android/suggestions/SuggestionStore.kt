package com.hqbot.android.suggestions

import kotlinx.coroutines.sync.Mutex

/**
 * Share one store across chat sessions. Supply a private, device-only storage adapter.
 * The key is opaque. The bounded value has only an owner digest, card IDs and decisions.
 * save must commit the replacement atomically or throw. There is no outgoing work queue.
 * The defaults are memory only, useful for previews and the fictional demo.
 */
class SuggestionStore(
    private val load: (key: String) -> String? = { null },
    private val save: (key: String, value: String) -> Unit = { _, _ -> },
) {
    private val owners = mutableMapOf<String, SuggestionLedger>()

    @Synchronized
    internal fun ledger(scope: SuggestionScope): SuggestionLedger {
        val key = storageKey(scope)
        return owners.getOrPut(key) {
            if (scope.demo) SuggestionLedger(key, { null }, { _, _ -> })
            else SuggestionLedger(key, load, save)
        }
    }

    /** Only after a matching terminal prompt.cancel receipt, even when the UI is reloading. */
    internal suspend fun cancelled(scope: SuggestionScope, id: String) = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
        val state = ledger(scope)
        state.operation.lock()
        try {
            if (state[id] == SuggestionStatus.QUEUED) state.set(id, SuggestionStatus.PENDING)
        } finally { state.operation.unlock() }
    }

    companion object {
        fun storageKey(scope: SuggestionScope): String {
            val account = scope.accountId
            val owner = "${scope.demo}/${account.length}/$account/${scope.profile}"
            return "suggestions-v1-" + digest(owner, 32)
        }
    }
}

internal class SuggestionLedger(
    private val key: String,
    load: (String) -> String?,
    private val save: (String, String) -> Unit,
) {
    // Serialize a decision across all bubbles and runtimes of this account/Bot. A second
    // tap never waits to become a new decision after the first one finishes.
    val operation = Mutex()
    var announced = false
    @Volatile var storageFailed = false
        private set

    @Volatile private var decisions: Map<String, SuggestionStatus> = try {
        load(key)?.let { decode(it) } ?: emptyMap()
    } catch (_: Exception) {
        storageFailed = true
        emptyMap()
    }

    operator fun get(id: String): SuggestionStatus? = decisions[id]

    private fun decode(text: String): Map<String, SuggestionStatus> {
        require(text.length <= 160_000)
        val lines = text.lines()
        require(lines.first() == key && lines.size <= LIMIT + 1)
        return buildMap {
            for (line in lines.drop(1)) {
                val id = line.substringAfter(' ', "")
                val status = SuggestionStatus.valueOf(line.substringBefore(' '))
                require(validCardId(id) && status != SuggestionStatus.PENDING && !containsKey(id))
                put(id, status)
            }
        }
    }

    /** Update the entire snapshot once. A storage failure must stop a Start before dispatch. */
    fun update(changes: Map<String, SuggestionStatus>) {
        check(!storageFailed)
        val next = LinkedHashMap(decisions)
        for ((id, status) in changes) {
            require(validCardId(id))
            if (next[id] == status) continue
            next.remove(id)
            if (status != SuggestionStatus.PENDING) next[id] = status
        }
        if (next == decisions) return
        if (next.size > LIMIT) {
            val entries = next.entries.iterator()
            while (entries.hasNext() && next.size > LIMIT) {
                val e = entries.next()
                if (e.key !in changes && e.value in prunable) entries.remove()
            }
            check(next.size <= LIMIT)
        }
        val encoded = buildString {
            append(key)
            for ((id, status) in next) append('\n').append(status.name).append(' ').append(id)
        }
        try {
            save(key, encoded)
            decisions = next
        } catch (error: Exception) {
            storageFailed = true
            throw error
        }
    }

    fun set(id: String, status: SuggestionStatus) = update(mapOf(id to status))

    private companion object {
        const val LIMIT = 1500
        val prunable = setOf(
            SuggestionStatus.HIDDEN, SuggestionStatus.EXPIRED, SuggestionStatus.WITHDRAWN,
            SuggestionStatus.COMPLETED, SuggestionStatus.STARTED,
        )
    }
}

internal data class RemoteSuggestions(
    val states: Map<String, SuggestionStatus>,
    val complete: Boolean,
    val locked: Boolean,
    val unreadable: Set<String>,
) {
    fun pending(id: String): Boolean = states[id] == SuggestionStatus.PENDING || (complete && id !in states)
}

/** An accepted start is final. Absence is never evidence that an uncertain send failed.
 * An unsent local Hide remains local even after a complete refresh of the shared list. */
internal fun reconcile(
    id: String,
    local: SuggestionStatus,
    remote: RemoteSuggestions,
    canUnhide: Boolean,
): SuggestionStatus {
    val other = remote.states[id]
    return when {
        local == SuggestionStatus.COMPLETED || other == SuggestionStatus.COMPLETED -> SuggestionStatus.COMPLETED
        local == SuggestionStatus.STARTED || other == SuggestionStatus.STARTED -> SuggestionStatus.STARTED
        local == SuggestionStatus.WITHDRAWN || other == SuggestionStatus.WITHDRAWN -> SuggestionStatus.WITHDRAWN
        local == SuggestionStatus.EXPIRED || other == SuggestionStatus.EXPIRED -> SuggestionStatus.EXPIRED
        local == SuggestionStatus.UNCONFIRMED || local == SuggestionStatus.QUEUED -> local
        other == SuggestionStatus.HIDDEN -> SuggestionStatus.HIDDEN
        local == SuggestionStatus.HIDE_UNCONFIRMED && remote.pending(id) -> SuggestionStatus.HIDDEN_HERE
        local == SuggestionStatus.HIDDEN && canUnhide && remote.pending(id) -> SuggestionStatus.PENDING
        else -> local
    }
}
