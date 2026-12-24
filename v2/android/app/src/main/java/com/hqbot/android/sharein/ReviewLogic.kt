package com.hqbot.android.sharein

/** An empty chat selects Bot Chat. All other chat IDs are opaque, including their case. */
data class Recipient(
    val profile: String,
    val name: String,
    val chat: String = "",
    val title: String = "",
    val hasDraft: Boolean = false,
)

data class SharedFile(val name: String, val mime: String)

/** Indexes refer to the original, ordered list supplied to ShareReview. */
data class ShareSelection(val recipient: Recipient, val text: String, val fileIndexes: List<Int>)

internal const val MAX_FILES = com.hqbot.android.CHAT_FILE_COUNT
internal const val MAX_TEXT = 200_000

private val wordBreak = Regex("\\s+")

internal data class Destination(
    val index: Int,
    val recipient: Recipient,
    val heading: String,
    val detail: String,
) {
    fun matches(words: List<String>): Boolean = words.all { word ->
        heading.contains(word, ignoreCase = true) || detail.contains(word, ignoreCase = true) ||
            recipient.profile.contains(word.removePrefix("@"), ignoreCase = true) ||
            recipient.chat.contains(word, ignoreCase = true)
    }
}

/** Keep the parent's ordering and original indexes even when filtering. */
internal class Destinations(recipients: List<Recipient>) {
    private val rows: List<Destination>

    init {
        val routes = recipients.groupingBy { it.profile to it.chat }.eachCount()
        val titles = recipients.groupingBy { it.profile to it.title }.eachCount()
        rows = recipients.mapIndexedNotNull { index, target ->
            // Conflicting draft flags for the same route cannot be reviewed safely.
            if (routes[target.profile to target.chat] != 1) return@mapIndexedNotNull null
            val bot = target.name.ifBlank { target.profile }
            val handle = if (bot.equals(target.profile, ignoreCase = true)) "" else " · @${target.profile}"
            if (target.chat.isEmpty()) {
                // A visible named conversation can also be the Bot Chat. List it once
                // and make both names discoverable without exposing hidden chats.
                val title = target.title.takeIf { it.isNotBlank() && it != bot }
                Destination(index, target, bot, "Bot Chat$handle" + title?.let { " · $it" }.orEmpty())
            } else {
                val distinguish = target.title.isNotBlank() && titles[target.profile to target.title] != 1
                val detail = bot + handle + if (distinguish) " · ${target.chat}" else ""
                Destination(index, target, target.title.ifBlank { target.chat }, detail)
            }
        }
    }

    fun find(target: Recipient?): Destination? = rows.firstOrNull { it.recipient == target }

    fun search(query: String): List<Destination> {
        if (query.isBlank()) return rows
        val words = query.trim().split(wordBreak)
        return rows.filter { it.matches(words) }
    }
}

internal enum class ReviewError {
    TextLimit, DestinationChanged, Expired, Rejected, Unconfirmed,
}

internal data class ReviewState(
    val text: String,
    val fileCount: Int,
    val included: List<Int> = if (fileCount in 0..MAX_FILES) (0 until fileCount).toList() else emptyList(),
    val recipient: Recipient? = null,
    val query: String = "",
    val error: ReviewError? = null,
    val revision: Long = 0,
) {
    val blocked: Boolean
        get() = error == ReviewError.Expired || error == ReviewError.Unconfirmed || fileCount !in 0..MAX_FILES

    val hasContent: Boolean get() = included.isNotEmpty() || text.isNotBlank()

    val ready: Boolean
        get() = !blocked && recipient != null && hasContent && text.length <= MAX_TEXT
}

/**
 * One in-memory review, confined to the UI thread. A click carries the revision the user saw,
 * including the draft flag. A rejected attempt gets a new revision so queued clicks cannot retry.
 */
internal class ReviewSession(initial: ReviewState, private val publish: (ReviewState) -> Unit = {}) {
    var state = initial
        private set

    private enum class Phase { Open, Checking, Inserting, Closed }
    private var phase = Phase.Open

    private fun change(next: ReviewState) {
        if (phase == Phase.Closed || phase == Phase.Inserting || state.blocked) return
        state = next.copy(revision = state.revision + 1)
        publish(state)
    }

    fun edit(text: String) {
        if (text.length > MAX_TEXT && text.length >= state.text.length) {
            change(state.copy(error = ReviewError.TextLimit))
        } else {
            change(state.copy(text = text, error = null))
        }
    }

    fun include(index: Int, checked: Boolean) {
        if (index !in 0 until state.fileCount || (index in state.included) == checked) return
        val included = if (checked) (state.included + index).sorted() else state.included - index
        change(state.copy(included = included, error = null))
    }

    fun search(query: String, destinations: Destinations) {
        if (query == state.query) return
        val kept = state.recipient?.takeIf { choice ->
            destinations.search(query).any { it.recipient == choice }
        }
        change(state.copy(query = query, recipient = kept, error = null))
    }

    fun choose(target: Recipient, destinations: Destinations) {
        if (destinations.search(state.query).any { it.recipient == target }) {
            change(state.copy(recipient = target, error = null))
        }
    }

    fun refresh(destinations: Destinations) {
        if (state.recipient != null && destinations.find(state.recipient) == null) {
            change(state.copy(recipient = null, error = ReviewError.DestinationChanged))
        }
    }

    fun begin(
        revision: Long,
        recipients: () -> List<Recipient>,
        current: () -> Boolean,
    ): ShareSelection? {
        val reviewed = state
        val target = reviewed.recipient ?: return null
        if (phase != Phase.Open || reviewed.revision != revision || !reviewed.ready) return null
        phase = Phase.Checking
        try {
            val active = try { current() } catch (_: Exception) { false }
            if (phase != Phase.Checking || state.revision != revision) return null
            if (!active) {
                change(reviewed.copy(error = ReviewError.Expired))
                return null
            }
            val latest = recipients().singleOrNull { it.profile == target.profile && it.chat == target.chat }
            if (phase != Phase.Checking || state.revision != revision) return null
            if (latest != target) {
                change(reviewed.copy(recipient = null, error = ReviewError.DestinationChanged))
                return null
            }
            phase = Phase.Inserting
            return ShareSelection(target, reviewed.text, reviewed.included.toList())
        } finally {
            if (phase == Phase.Checking) phase = Phase.Open
        }
    }

    fun complete(revision: Long, accepted: Boolean?) {
        if (phase != Phase.Inserting || state.revision != revision) return
        if (accepted == true) {
            phase = Phase.Closed
        } else {
            phase = Phase.Open
            val error = if (accepted == null) ReviewError.Unconfirmed else ReviewError.Rejected
            change(state.copy(error = error))
        }
    }

    fun insert(
        revision: Long,
        recipients: () -> List<Recipient>,
        current: () -> Boolean,
        onInsert: (ShareSelection) -> Boolean,
    ) {
        val selection = begin(revision, recipients, current) ?: return
        complete(revision, try { onInsert(selection) } catch (_: Exception) { null })
    }

    fun cancel(onCancel: () -> Unit) {
        if (phase == Phase.Inserting || phase == Phase.Closed) return
        close()
        onCancel()
    }

    fun close() {
        phase = Phase.Closed
    }
}
